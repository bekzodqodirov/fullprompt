import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * «Topshirish» (stage 3a P3) over real rows and one clock: «call me» becomes ONE task of ONE person, the customer is
 * told only once somebody holds it, the case ends with the task by either door — and none of the doors that end a
 * QUESTION ends a hand-over.
 */
const { queued } = vi.hoisted(() => ({ queued: { jobs: [] as { name: string; data: unknown }[] } }));
vi.mock('@/modules/platform/jobs/boss', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enqueue: async (name: string, data: unknown) => {
    queued.jobs.push({ name, data });
  },
}));

import { db } from '@/modules/platform/db/client';
import { agentActs, agentActionRights, agentCaseRoutes, notifications, tasks, users } from '@/modules/platform/db/schema';
import { cancelTask, cancelTasksFor, completeTask } from '@/modules/platform/tasks/service';
import { setActionRight } from '@/modules/wms/agent/acts';
import { expireWeekOldCases } from '@/modules/wms/agent/case-answer-job';
import { settleCasesAnsweredByHand } from '@/modules/wms/agent/case-by-hand';
import { takeCaseChat } from '@/modules/wms/agent/decide';
import { handoverAllowed, recordHandovers, repairHandovers } from '@/modules/wms/agent/handover';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { HAND_OVER_REFUSED } from '@/modules/wms/agent/tools';
import { agentStory, compose, silent, storyAt, storyDay, type Step } from '../fixtures/agent-story';

const s = agentStory(queued, 'HV');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const TOLD = /menejerimizga berdim/u;
const people = { ali: '', vali: '' };

const mine = () => [s.ids.seat, s.ids.boss, s.ids.deputy, people.ali, people.vali];
const dropTasks = () => db.delete(tasks).where(inArray(tasks.createdBy, mine()));

beforeAll(async () => {
  await s.setup();
  people.ali = await s.colleague('Ali', 'sales_manager');
  people.vali = await s.colleague('Vali', 'sales_manager');
}, 60_000);
afterEach(async () => {
  await s.end();
  await dropTasks();
});
afterAll(() => s.teardown(), 60_000);

const handOver = (kind: string, refs: Record<string, string>): Step => ({ name: 'hand_over', input: { kind, ...refs } });
const calls = (refs: Record<string, string> = { number_ref: '#1' }, kind = 'callback') => s.model([[handOver(kind, refs)], [silent()]]);
const myTasks = () => db.select().from(tasks).where(eq(tasks.createdBy, s.ids.seat)).orderBy(tasks.createdAt);
const handovers = async () => (await s.cases()).filter((c) => c.kind === 'handover');
const told = () => s.sent.filter((m) => TOLD.test(m.body));
const chat = () => ({ managerUserId: s.ids.seat, peerId: s.peer });
const by = (id: string) => ({ actorId: id, actor: { id, permissions: new Set<string>() } });
/** What the model was answered by the last tool. */
const toolSaid = () => s.request();
const signals = async (userId: string) =>
  (await db.select({ p: notifications.payload }).from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentSignal')))).map((r) => String((r.p as { text?: string }).text ?? ''));

async function begin(clock = '10:00', callback: (string | string[])[] = [people.ali, people.vali]) {
  await s.begin(T(clock), { routing: 'topics' });
  await s.designate('callback', callback);
}
async function asksForCall(clock = '10:00', text = `Menga telefon qiling: 90 123 45 67 ${s.tag}`) {
  await s.customer(T(clock), text, calls());
  await s.passes(storyAt(DAY, clock.replace(/\d$/u, '3')));
  return (await handovers())[0]!;
}

describe('a call-back', () => {
  it('is one task of the person picked for it, in the seat’s name with origin «agent»; the customer is told once, after it', async () => {
    await begin();
    const c = await asksForCall();
    const [t, ...rest] = await myTasks();
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ origin: 'agent', assigneeId: people.ali, status: 'open', entityType: 'client', entityId: s.ids.client, priority: 1 });
    expect(t!.title).toContain('📞 Qo‘ng‘iroq');
    expect(t!.note).toContain('90 123 45 67');
    expect(c).toMatchObject({ status: 'open', topic: 'callback', question: 'Mijoz telefon qilishimizni so‘radi' });
    const [r] = await s.routes(c.id);
    expect(r).toMatchObject({ userId: people.ali, taskId: t!.id });
    expect(told()).toHaveLength(1);
    // The colleague rings once, for the task; the case has no card of its own beside it.
    expect(s.rings.filter((x) => x.to === people.ali).map((x) => x.type)).toEqual(['TaskAssigned']);
    expect(await s.casePhone(c.id, people.ali)).toBeNull();
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();
    expect(await recordHandovers(chat(), T('10:05'))).toMatchObject([{ kind: 'callback', state: 'given' }]);
  }, 60_000);

  it('without a number the model is told to ask, and nothing is opened', async () => {
    await begin();
    await s.presents(false);
    await s.customer(T('10:00'), `Menga telefon qiling ${s.tag}`, s.model([[handOver('callback', {})], [compose(`Raqamingizni yozib yuboring ${s.tag}`)]]));
    expect(toolSaid()).toContain('mijozning telefon raqami');
    expect(await s.cases()).toEqual([]);
    expect(await myTasks()).toEqual([]);
  }, 60_000);

  it('the card’s number is confirmed by him and stands in the task as its last four digits; an unproven chat has none', async () => {
    await begin();
    await s.customer(T('10:00'), `Telefon qiling, shu raqamimga ${s.tag}`, calls({ number_ok_ref: '#1' }));
    const [t] = await myTasks();
    expect(t!.note).toMatch(/kartadagi raqami: ••• \d\d21\b/u);
    expect(t!.note).not.toMatch(/\d{7}/u);
    expect(toolSaid()).not.toMatch(/\+?99897\d{7}/u);
    await s.end();
    await dropTasks();

    await begin();
    await s.presents(false);
    await s.customer(T('10:00'), `Telefon qiling, shu raqamimga ${s.tag}`, calls({ number_ok_ref: '#1' }));
    expect(await myTasks()).toEqual([]);
  }, 60_000);

  it('somebody who cannot hold a task is passed over; with nobody at all the pair gets the card and the customer hears nothing', async () => {
    await begin();
    await db.update(users).set({ loginEnabled: false, passwordHash: null }).where(eq(users.id, people.ali));
    try {
      await asksForCall();
      expect((await myTasks()).map((t) => t.assigneeId)).toEqual([people.vali]);
    } finally {
      await db.update(users).set({ loginEnabled: true, passwordHash: 'x' }).where(eq(users.id, people.ali));
    }
    await s.end();
    await dropTasks();

    await begin('10:00', []);
    const c = await asksForCall();
    expect(await myTasks()).toEqual([]);
    expect(told()).toEqual([]);
    expect(await s.casePhone(c.id, s.ids.boss)).toMatchObject({ status: 'sent', payload: { closable: true } });
    expect(await recordHandovers(chat(), T('10:05'))).toMatchObject([{ state: 'untasked' }]);
    // The pair did it by hand; nobody else may say so.
    expect((await inboxPress(people.ali, 'cx', c.id, undefined, T('10:10')))?.toast).toContain('rahbar');
    expect((await handovers())[0]!.status).toBe('open');
    expect((await inboxPress(s.ids.boss, 'cx', c.id, undefined, T('10:10')))?.toast).toBe('✅ Yopildi');
    expect((await handovers())[0]!.status).not.toBe('open');
  }, 90_000);

  it('asked again while the task is open: a line on it, one task, one sentence; after it is done — a new one', async () => {
    await begin();
    const c = await asksForCall();
    await s.customer(T('10:30'), `Kechroq soat 15 dan keyin qiling ${s.tag}, raqam 93 555 44 33`, calls({ number_ref: '#3', time_ref: '#3' }));
    await s.passes(T('10:33'));
    const [t, ...rest] = await myTasks();
    expect(rest).toEqual([]);
    expect(t!.note).toContain('➕ Mijoz qo‘shdi:');
    expect(t!.note).toContain('soat 15 dan keyin');
    expect(await handovers()).toHaveLength(1);
    expect(told()).toHaveLength(1);
    await s.does(T('10:40'), () => completeTask(t!.id, 'gaplashdik', by(people.ali)));
    expect((await handovers()).find((x) => x.id === c.id)!.status).not.toBe('open');
    await s.customer(T('11:00'), `Yana telefon qiling 90 123 45 67 ${s.tag}`, calls({ number_ref: '#4' }));
    expect(await myTasks()).toHaveLength(2);
  }, 90_000);
});

describe('the case ends with its task', () => {
  it('done: closed, the record says so, the customer is written nothing', async () => {
    await begin();
    const c = await asksForCall();
    const before = s.sent.length;
    await s.does(T('10:20'), async () => completeTask((await myTasks())[0]!.id, '', by(people.ali)));
    await s.passes(T('10:30'));
    const [after] = await handovers();
    expect(after).toMatchObject({ id: c.id });
    expect(after!.status).not.toBe('open');
    expect((await s.routes(c.id))[0]!.answeredAt).not.toBeNull();
    expect(s.sent).toHaveLength(before);
    expect(await recordHandovers(chat(), T('10:30'))).toMatchObject([{ state: 'done' }]);
    expect((await signals(s.ids.boss)).join()).not.toContain('bekor qilindi');
  }, 60_000);

  it.each<[string, (taskId: string) => Promise<unknown>]>([
    ['its own door', (id) => cancelTask(id, 'kerak emas', by(s.ids.seat))],
    ['a door that tells nobody — the sweep hears it', () => cancelTasksFor(db, 'client', [s.ids.client])],
  ])('cancelled by %s: closed, and the pair hears that nobody will call', async (_n, cancel) => {
    await begin();
    await asksForCall();
    await s.does(T('10:20'), async () => cancel((await myTasks())[0]!.id));
    await s.passes(T('10:24'));
    expect((await handovers())[0]!.status).not.toBe('open');
    expect((await signals(s.ids.boss)).filter((t) => t.includes('bekor qilindi'))).toHaveLength(1);
    expect(await recordHandovers(chat(), T('10:24'))).toEqual([]);
  }, 60_000);

  it.each<[string, (c: { id: string; peerId: bigint }) => Promise<unknown>]>([
    ['🙋 on the chat', (c) => takeCaseChat(s.boss, c.id, { actorId: s.ids.boss })],
    [
      'a person wrote to the customer by hand',
      async (c) => {
        await s.byHand(`Hozir qilamiz ${s.tag}`, T('10:20'));
        await settleCasesAnsweredByHand({ managerUserId: s.ids.seat, peerId: c.peerId });
      },
    ],
    ['a week', () => expireWeekOldCases(new Date(T('10:20').getTime() + 8 * 86_400_000))],
  ])('%s leaves it standing: the call is still owed', async (_n, end) => {
    await begin();
    const c = await asksForCall();
    await end(c);
    expect((await handovers())[0]!.status).toBe('open');
    expect((await myTasks())[0]!.status).toBe('open');
    expect((await s.routes(c.id))[0]!.closedAt).toBeNull();
  }, 60_000);
});

describe('a crash between the case and its task', () => {
  it('the sweep binds the task already written — never a second one — and writes one where none was', async () => {
    await begin();
    const c = await asksForCall();
    const [t] = await myTasks();
    await db.update(agentCaseRoutes).set({ taskId: null }).where(eq(agentCaseRoutes.caseId, c.id));
    await repairHandovers(T('10:10'));
    expect((await myTasks()).map((x) => x.id)).toEqual([t!.id]);
    expect((await s.routes(c.id))[0]!.taskId).toBe(t!.id);

    await db.update(agentCaseRoutes).set({ taskId: null }).where(eq(agentCaseRoutes.caseId, c.id));
    await db.delete(tasks).where(eq(tasks.id, t!.id));
    await repairHandovers(T('10:11'));
    const [again] = await myTasks();
    expect(again).toMatchObject({ assigneeId: people.ali, title: t!.title, note: t!.note });
    expect((await s.routes(c.id))[0]!.taskId).toBe(again!.id);
    // Two sweeps at once: one task stands.
    await db.update(agentCaseRoutes).set({ taskId: null }).where(eq(agentCaseRoutes.caseId, c.id));
    await db.delete(tasks).where(eq(tasks.id, again!.id));
    await Promise.all([repairHandovers(T('10:12')), repairHandovers(T('10:12'))]);
    expect((await myTasks()).filter((x) => x.status === 'open')).toHaveLength(1);
    expect(told()).toHaveLength(1);
  }, 60_000);

  it('the customer is told by the sweep when the run died before saying it', async () => {
    await begin('10:00', []);
    const c = await asksForCall();
    expect(told()).toEqual([]);
    // Somebody is picked and the place opened, as a run that died right after its commit leaves it.
    await db.insert(agentCaseRoutes).values({ caseId: c.id, userId: people.vali, step: 'first', notifyAfter: T('10:05') });
    await s.passes(T('10:12'));
    expect((await myTasks()).map((t) => t.assigneeId)).toEqual([people.vali]);
    expect(told()).toHaveLength(1);
  }, 60_000);
});

describe('when nothing is handed over', () => {
  it('a complaint stands: neither a case nor a task, and the act keeps no «done» row', async () => {
    await begin();
    await s.customer(T('10:00'), `Shikoyatim bor, yukim yo‘qoldi ${s.tag}!`, s.model([[compose(`Tushunaman ${s.tag}`, { category: 'complaint' })]]));
    expect((await s.cases()).map((c) => c.kind)).toEqual(['complaint']);
    await s.customer(T('10:05'), `Telefon qiling 90 123 45 67 ${s.tag}`, calls({ number_ref: '#3' }));
    // The act's own refusal, not a missing number: the same words would otherwise open nothing for another reason.
    expect(await handoverAllowed(chat(), db)).toEqual({ ok: false, refusal: 'complaint' });
    expect(toolSaid()).toContain(HAND_OVER_REFUSED.complaint!);
    expect(await handovers()).toEqual([]);
    expect(await myTasks()).toEqual([]);
    expect(await db.select().from(agentActs).where(and(eq(agentActs.managerUserId, s.ids.seat), eq(agentActs.act, 'hand_over'), eq(agentActs.status, 'done')))).toEqual([]);
  }, 60_000);

  it('«Huquqlar» says «Faqat odam»: refused, and the model is sent to ask instead', async () => {
    await begin();
    const before = await db.select().from(agentActionRights).where(eq(agentActionRights.action, 'hand_over'));
    try {
      await setActionRight(s.boss as never, 'hand_over', 'odam', { actorId: s.ids.boss });
      await s.customer(T('10:00'), `Telefon qiling 90 123 45 67 ${s.tag}`, calls());
      expect(await handovers()).toEqual([]);
      expect(await myTasks()).toEqual([]);
      expect(told()).toEqual([]);
    } finally {
      await db.delete(agentActionRights).where(eq(agentActionRights.action, 'hand_over'));
      if (before.length) await db.insert(agentActionRights).values(before);
    }
  }, 60_000);

  it('under the shipped routing the act is not offered at all', async () => {
    await s.begin(T('10:00'));
    await s.customer(T('10:00'), `Telefon qiling 90 123 45 67 ${s.tag}`, calls());
    expect(s.seen[0]!.tools.map((t) => t.name)).not.toContain('hand_over');
    expect(await handovers()).toEqual([]);
  }, 60_000);
});

it('a purchase: the budget he named is in the task as his words, no other price is; at night nobody’s phone rings', async () => {
  await s.begin(T('21:30'), { routing: 'topics' });
  await s.designate('buying', [people.vali]);
  await s.customer(T('21:30'), `Menga 200 ta krossovka olib bering, 3000 dollarga ${s.tag}`, calls({ goods_ref: '#1', amount_ref: '#1', budget_ref: '#1' }, 'buying'));
  await s.passes(T('21:34'));
  const [t] = await myTasks();
  expect(t).toMatchObject({ assigneeId: people.vali });
  expect(t!.note).toContain('💵 Mo‘ljallagan puli (mijoz aytgan): «Menga 200 ta krossovka olib bering, 3000 dollarga');
  expect(t!.dueAt!.toISOString()).toBe(T('19:00', 1).toISOString());
  expect(s.rings.filter((r) => r.to === people.vali)).toMatchObject([{ type: 'TaskAssigned', silent: true }]);
  expect(s.sent.map((m) => m.body).join()).toContain('mutaxassisimizga berdim');
  expect(await db.select().from(agentCaseRoutes).where(and(eq(agentCaseRoutes.taskId, t!.id), isNull(agentCaseRoutes.closedAt)))).toHaveLength(1);
}, 60_000);
