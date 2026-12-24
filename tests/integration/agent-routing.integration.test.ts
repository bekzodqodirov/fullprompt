import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * WHOSE QUESTION IT IS (stage 3a P1), over real rows and one clock: the calculator of the chat's open calculation, the
 * keeper of the warehouse that holds the cargo, the head when nobody is picked; an angry customer takes the open
 * questions away from colleagues; every way a question ends takes ✍️ from everybody; and each role's card shows what
 * that role may read — with the copy kept in the calculation's thread at the sight of whoever sees least (judged L5).
 */
const { queued } = vi.hoisted(() => ({ queued: { jobs: [] as { name: string; data: unknown }[] } }));
vi.mock('@/modules/platform/jobs/boss', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enqueue: async (name: string, data: unknown) => {
    queued.jobs.push({ name, data });
  },
}));

import { db } from '@/modules/platform/db/client';
import {
  agentCalcLinks,
  agentCases,
  agentDesignations,
  boxes,
  calcRequests,
  crmActivities,
  leadStages,
  notifications,
  leads,
  receiptLots,
  receipts,
  userWarehouses,
  warehouses,
} from '@/modules/platform/db/schema';
import { agentPress } from '@/modules/wms/agent/bot-door';
import { expireWeekOldCases } from '@/modules/wms/agent/case-answer-job';
import { settleCasesAnsweredByHand } from '@/modules/wms/agent/case-by-hand';
import { takeCaseChat } from '@/modules/wms/agent/decide';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { myOpenQuestionCount, myQuestions } from '@/modules/wms/agent/my-questions';
import { setActionRight } from '@/modules/wms/agent/acts';
import { agentStory, ask, compose, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queued, 'KY');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const ctx = (actorId: string) => ({ actorId, ip: null, userAgent: 'agent-routing.integration' });
const who = (id: string) => ({ id, roles: [], permissions: new Set<string>() });

const people = { ved1: '', ved2: '', till: '', logist: '', keeperA: '', keeperB: '', seller: '' };
const made = { lead: '', calcs: [] as string[], whA: '', whB: '', receipt: '' };

beforeAll(async () => {
  await s.setup();
  people.ved1 = await s.colleague('Bojxonachi Qulmat', 'ved_manager');
  people.ved2 = await s.colleague('Bojxonachi Sulmat', 'ved_manager');
  people.till = await s.colleague('Kassir', 'accountant');
  people.logist = await s.colleague('Logist', 'logist');
  people.keeperA = await s.colleague('Skladchi Hulmat', 'warehouse_operator');
  people.keeperB = await s.colleague('Skladchi Tulmat', 'warehouse_operator');
  people.seller = await s.colleague('Sotuvchi', 'sales_manager');
  const stage = await db.query.leadStages.findFirst({ where: eq(leadStages.kind, 'open') });
  const [lead] = await db.insert(leads).values({ name: `Yo‘naltirish ${s.tag}`, stageId: stage!.id, ownerId: s.ids.seat }).returning({ id: leads.id });
  made.lead = lead!.id;
  const code = String(Date.now()).slice(-6);
  const wh = await db
    .insert(warehouses)
    .values([
      { code: `KYA${code}`, name: `Yo‘l A ${code}`, country: 'UZ', type: 'distribution' as const, timezone: 'Asia/Tashkent', batchPrefix: `KYA${code}` },
      { code: `KYB${code}`, name: `Yo‘l B ${code}`, country: 'UZ', type: 'distribution' as const, timezone: 'Asia/Tashkent', batchPrefix: `KYB${code}` },
    ])
    .returning({ id: warehouses.id });
  [made.whA, made.whB] = [wh[0]!.id, wh[1]!.id];
  await db.insert(userWarehouses).values([
    { userId: people.keeperA, warehouseId: made.whA },
    { userId: people.keeperB, warehouseId: made.whB },
  ]);
  const [r] = await db.insert(receipts).values({ warehouseId: made.whA, clientId: s.ids.client, status: 'confirmed', createdBy: s.ids.boss }).returning({ id: receipts.id });
  made.receipt = r!.id;
  const [lot] = await db
    .insert(receiptLots)
    .values({ receiptId: r!.id, seq: 1, productNameZh: '货', boxCount: 1, dimsMode: 'mixed', totalWeightKg: '10', totalVolumeM3: '1' })
    .returning({ id: receiptLots.id });
  await db.insert(boxes).values({ lotId: lot!.id, shortCode: `KYX${code}`, seqInLot: 1, status: 'ready_for_pickup', currentWarehouseId: made.whA });
}, 60_000);
afterEach(async () => {
  await s.end();
  if (made.calcs.length) {
    await db.delete(crmActivities).where(eq(crmActivities.entityId, made.lead));
    await db.delete(agentCalcLinks).where(inArray(agentCalcLinks.requestId, made.calcs));
    await db.delete(calcRequests).where(inArray(calcRequests.id, made.calcs));
    made.calcs = [];
  }
});
afterAll(async () => {
  // The cargo stands on the story's customer, so it goes first; the configuration is given back whatever happens to it,
  // and nothing is swallowed — a teardown that failed in silence left its people active and the routing on (#183).
  try {
    if (made.receipt) {
      const lots = await db.select({ id: receiptLots.id }).from(receiptLots).where(eq(receiptLots.receiptId, made.receipt));
      await db.delete(boxes).where(inArray(boxes.lotId, lots.map((l) => l.id)));
      await db.delete(receiptLots).where(eq(receiptLots.receiptId, made.receipt));
      await db.delete(receipts).where(eq(receipts.id, made.receipt));
      await db.delete(userWarehouses).where(inArray(userWarehouses.warehouseId, [made.whA, made.whB]));
      await db.delete(warehouses).where(inArray(warehouses.id, [made.whA, made.whB]));
      await db.delete(leads).where(eq(leads.id, made.lead));
    }
  } finally {
    await s.teardown();
  }
}, 60_000);

async function begin(clock: string) {
  await s.begin(T(clock));
  await s.putSetting('agent_routing', 'topics');
  await s.designate('money', [people.till]);
  await s.designate('customs', []);
  await s.designate('logistics', [people.logist]);
  await s.designate('warehouse', [[people.keeperA, people.keeperB]]);
}
const asks = (question: string, topic: string) => s.model([[ask(question, '#1', topic)], [compose('Hozir bilib beraman.')]]);
const says = (text: string) => s.model([[compose(text)]]);
/** What the head was told outside any card: the «⚠️ …» signals. */
const told = async () =>
  (await db.select({ payload: notifications.payload }).from(notifications).where(and(eq(notifications.userId, s.ids.boss), eq(notifications.type, 'AgentSignal'))))
    .map((r) => String((r.payload as { text?: string }).text ?? ''))
    .join('\n');
const only = async () => (await s.cases())[0]!;
const asked = async (caseId: string) => (await s.routes(caseId)).filter((r) => r.step === 'first').map((r) => r.userId);
async function openCalc(assigneeId: string): Promise<string> {
  const [r] = await db
    .insert(calcRequests)
    .values({ entityType: 'lead', entityId: made.lead, requestedBy: s.ids.seat, assigneeId, itemCount: 1, section: 'rastamojka', dueAt: T('18:00') })
    .returning({ id: calcRequests.id });
  made.calcs.push(r!.id);
  await db.insert(agentCalcLinks).values({ requestId: r!.id, rootRequestId: r!.id, managerUserId: s.ids.seat, peerId: s.peer });
  return r!.id;
}
const threadOf = (calcId: string) =>
  db.query.crmActivities.findMany({ where: eq(crmActivities.entityId, made.lead) }).then((rows) => ({ rows, text: rows.map((r) => r.note).join('\n'), calcId }));

describe('the customs question', () => {
  it('goes to whoever holds this chat’s open calculation, whoever’s turn it is; both sides are kept in its thread with no money', async () => {
    for (const holder of [people.ved1, people.ved2]) {
      await begin('10:00');
      await s.designate('customs', [[people.ved1, people.ved2]]);
      const calcId = await openCalc(holder);
      await s.customer(T('10:00'), `Shu tovarga sertifikat kerakmi ${s.tag}?`, asks('Telefon chexoliga sertifikat kerakmi?', 'customs'));
      await s.passes(T('10:01'));
      const c = await only();
      expect(await asked(c.id)).toEqual([holder]);
      await s.answersCase(c.id, 'Yo‘q, sertifikat kerak emas', who(holder), T('10:03'), says(`Yo‘q, sertifikat kerak emas ${s.tag}.`));
      const t = await threadOf(calcId);
      expect(t.rows).toHaveLength(2);
      expect(t.text).toContain('AI so‘radi: Telefon chexoliga');
      expect(t.text).toContain('sertifikat kerak emas');
      await s.end();
      await db.delete(crmActivities).where(eq(crmActivities.entityId, made.lead));
      await db.delete(agentCalcLinks).where(eq(agentCalcLinks.requestId, calcId));
    }
  }, 120_000);

  it('an answer typed by somebody who reads the money stands in the thread with the money hidden, once however often it is kept', async () => {
    await begin('10:00');
    await s.designate('customs', [people.till]);
    const calcId = await openCalc(people.ved1);
    // The open calculation's own person is first even when another is picked; he gives it back, and the cashier — who reads every sum — answers.
    await s.customer(T('10:00'), `Sertifikat kerakmi ${s.tag}?`, asks('Mijozning tovariga sertifikat kerakmi?', 'customs'));
    await s.passes(T('10:01'));
    const c = await only();
    expect((await s.routes(c.id)).length).toBeGreaterThan(0);
    await inboxPress((await asked(c.id))[0]!, 'nm', c.id, undefined, T('10:02'));
    await s.passes(T('10:03'));
    await s.answersCase(c.id, 'Sertifikat kerak, boji 300 dollar bo‘ladi', who(people.till), T('10:05'), says(`Sertifikat kerak ${s.tag}.`));
    const t = await threadOf(calcId);
    expect(t.rows).toHaveLength(2);
    // The people's names end in the run's clock digits, and those may spell the sum too.
    expect(t.text.replaceAll(/\d{6}/gu, '')).not.toMatch(/300/);
    expect(t.text).toContain('Sertifikat kerak');
  }, 120_000);

  it('with nobody picked the calculators take turns; with nobody picked for money, the head is asked at once and nothing is said of unreachable people', async () => {
    await begin('10:00');
    await s.designate('money', []);
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const c = await only();
    expect(await s.routes(c.id)).toEqual([]);
    expect((await s.casePhone(c.id, s.ids.boss))?.status).toBe('sent');
    expect(await told()).not.toContain('xabar yetmayapti');
  }, 120_000);
});

describe('the warehouse question', () => {
  it('goes to the keeper of the warehouse that holds the cargo — never to another city’s, not even when he is alone', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Sklad nechagacha ishlaydi ${s.tag}?`, asks('Mijoz yukini bugun olib keta oladimi?', 'warehouse'));
    await s.passes(T('10:01'));
    expect(await asked((await only()).id)).toEqual([people.keeperA]);
    await s.end();

    await begin('10:00');
    await s.designate('warehouse', [people.keeperB]);
    await s.customer(T('10:00'), `Sklad nechagacha ishlaydi ${s.tag}?`, asks('Mijoz yukini bugun olib keta oladimi?', 'warehouse'));
    await s.passes(T('10:01'));
    const c = await only();
    expect(await s.routes(c.id)).toEqual([]);
    expect(await s.casePhone(c.id, people.keeperB)).toBeNull();
    expect(await s.casePhone(c.id, s.ids.boss)).not.toBeNull();
  }, 120_000);
});

describe('who is above the topic’s people (judged P1-2)', () => {
  const pairOnly = async (ids: string[]) => {
    await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
    if (ids.length) await db.insert(agentDesignations).values(ids.map((userId, i) => ({ topic: 'supervisor', userId, rank: i + 1 })));
  };
  it.each([
    ['a head and no deputy: he alone is climbed to', () => [s.ids.boss], () => [s.ids.boss], () => [s.ids.deputy, s.ids.seat]],
    ['neither is set: the account’s own person', () => [], () => [s.ids.seat], () => [s.ids.boss, s.ids.deputy]],
  ])('%s', async (_name, set, rung, quiet) => {
    await begin('10:00');
    await pairOnly(set());
    try {
      await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
      await s.passes(T('10:20'), { dense: 60 });
      const c = await only();
      expect(await asked(c.id)).toEqual([people.till]);
      for (const id of rung()) expect(await s.casePhone(c.id, id)).not.toBeNull();
      for (const id of quiet()) expect(await s.casePhone(c.id, id)).toBeNull();
      expect((await s.routes(c.id)).filter((r) => r.step === 'climb').map((r) => r.userId)).toEqual(rung());
    } finally {
      await pairOnly([s.ids.boss, s.ids.deputy]);
    }
  }, 120_000);
});

describe('a customer who complains is the head’s', () => {
  it('the question that stood with the cashier leaves him, the head has both, and the complaint is no cashier’s', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const first = await only();
    expect(await s.casePhone(first.id, s.ids.boss)).toBeNull();
    await s.customer(T('10:05'), `Bu qanaqa ish, bir haftadan beri javob yo‘q, shikoyat qilaman ${s.tag}!`, asks('Mijoz shikoyat qilyapti', 'complaint'));
    await s.passes(T('10:07'));
    const both = await s.cases();
    const complaint = both.find((c) => c.kind === 'complaint')!;
    expect(complaint).toMatchObject({ topic: 'supervisor' });
    expect(await s.casePhone(complaint.id, people.till)).toBeNull();
    expect((await s.routes(first.id)).find((r) => r.userId === people.till)?.closedAt).not.toBeNull();
    for (const id of [s.ids.boss, s.ids.deputy]) expect(await s.casePhone(first.id, id)).not.toBeNull();
    expect(JSON.stringify(await agentPress(people.till, 'i', first.id, undefined))).not.toContain('Javobni SHU BOTGA');
  }, 120_000);
});

describe('every way a question ends takes it from whoever it stood with (judged P2-1)', () => {
  it.each<[string, (c: { id: string; peerId: bigint }) => Promise<unknown>]>([
    ['🙋 on the chat', (c) => takeCaseChat(s.boss, c.id, ctx(s.ids.boss))],
    [
      'a person wrote to the customer by hand',
      async (c) => {
        await s.byHand(`Ha, tushgan ${s.tag}`, T('10:05'));
        await settleCasesAnsweredByHand({ managerUserId: s.ids.seat, peerId: c.peerId });
      },
    ],
    ['a week with no answer', () => expireWeekOldCases(new Date(T('10:05').getTime() + 8 * 86_400_000))],
  ])('%s', async (_way, end) => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const c = await only();
    expect(await myOpenQuestionCount(people.till)).toBe(1);
    await end(c);
    expect((await only()).status).not.toBe('open');
    expect((await s.routes(c.id)).filter((r) => r.closedAt === null)).toEqual([]);
    expect(await myOpenQuestionCount(people.till)).toBe(0);
    await s.passes(T('10:10'));
    expect((await s.casePhone(c.id, people.till))!.payload.live).toBe(false);
    expect(JSON.stringify(await agentPress(people.till, 'i', c.id, undefined))).not.toContain('Javobni SHU BOTGA');
  }, 120_000);
});

describe('what each of them reads', () => {
  it('the calculator, the logist, the keeper and the seller read the question without its sums; the cashier and the head with them', async () => {
    const reads: Record<string, boolean> = {};
    const roles: [string, () => string][] = [
      ['ved_manager', () => people.ved1],
      ['logist', () => people.logist],
      ['warehouse_operator', () => people.keeperA],
      ['sales_manager', () => people.seller],
      ['accountant', () => people.till],
    ];
    for (const [role, id] of roles) {
      await begin('10:00');
      await s.designate('logistics', [id()]);
      await s.customer(T('10:00'), `Men 500 dollar to‘ladim, 12 kub yuk jo‘nadimi ${s.tag}? +998901112233`, asks('Mijozning 12 kub yuki jo‘nadimi?', 'logistics'));
      await s.passes(T('10:01'));
      const card = await s.casePhone((await only()).id, id());
      reads[role] = /500/.test(card!.text);
      expect(card!.text).toContain('12 kub');
      // A phone is the cargo's people's business in no topic but a call-back.
      expect(card!.text).not.toContain('1112233');
      // …and his page says what his card says, no more.
      const mine = (await myQuestions(id())).open[0]!;
      expect(/500/.test([mine.question, ...mine.lines].join('\n'))).toBe(reads[role]);
      await s.end();
    }
    expect(reads).toEqual({ ved_manager: false, logist: false, warehouse_operator: false, sales_manager: false, accountant: true });
  }, 240_000);

  it('once it went on without him, the question’s words are gone from his page; his own answer stays his', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Yukim jo‘nadimi ${s.tag}?`, asks('Mijozning yuki jo‘nadimi?', 'logistics'));
    await s.passes(T('10:01'));
    const c = await only();
    await inboxPress(people.logist, 'nm', c.id, undefined, T('10:02'));
    expect((await myQuestions(people.logist)).closed.find((q) => q.caseId === c.id)).toMatchObject({ end: 'released', question: null, myAnswer: null, answeredBy: null });
    await s.end();

    await begin('10:00');
    await s.customer(T('10:00'), `Yukim jo‘nadimi ${s.tag}?`, asks('Mijozning yuki jo‘nadimi?', 'logistics'));
    await s.passes(T('10:01'));
    const d = await only();
    await s.answersCase(d.id, 'Ha, jo‘nadi', who(people.logist), T('10:03'), says(`Ha, yukingiz jo‘nadi ${s.tag}.`));
    expect((await myQuestions(people.logist)).closed.find((q) => q.caseId === d.id)).toMatchObject({ end: 'mine', myAnswer: 'Ha, jo‘nadi' });
  }, 120_000);
});

describe('the right «Hamkasb javobini yetkazish»', () => {
  it('on «So‘rab» an ordinary answer waits for the head’s ✅; as shipped it goes by itself; the knowledge is offered to the head alone', async () => {
    for (const [position, goes] of [['sorab', false], ['nazoratda', true]] as const) {
      await begin('10:00');
      await setActionRight(s.boss, 'relay_answer', position, ctx(s.ids.boss));
      try {
        await s.customer(T('10:00'), `Yukim jo‘nadimi ${s.tag}?`, asks('Mijozning yuki jo‘nadimi?', 'logistics'));
        // The head was called too: his copy is where the knowledge is offered.
        await s.passes(T('10:18'), { dense: 60 });
        const c = await only();
        await s.answersCase(c.id, 'Ha, jo‘nadi', who(people.logist), T('10:19'), says(`Ha, yukingiz jo‘nadi ${s.tag}.`));
        await s.passes(T('10:25'));
        const went = s.sent.some((m) => m.body.includes('yukingiz jo‘nadi'));
        expect(went).toBe(goes);
        if (!goes) {
          const d = (await s.live())!;
          expect((await s.verdict(d.id))?.reasons).toContain('colleague_relay');
          await s.presses('send', d.id, s.boss, T('10:26'));
          await s.passes(T('10:30'));
          expect(s.sent.some((m) => m.body.includes('yukingiz jo‘nadi'))).toBe(true);
        } else {
          expect((await s.casePhone(c.id, s.ids.boss))!.payload.kb).toBeTruthy();
          expect((await s.casePhone(c.id, people.logist))!.payload.kb ?? null).toBeNull();
        }
      } finally {
        await setActionRight(s.boss, 'relay_answer', 'nazoratda', ctx(s.ids.boss));
      }
      await s.end();
    }
  }, 180_000);
});

describe('what stays as it was with the routing on', () => {
  it('a question the CODE asks for the flight’s address is the head’s, whoever is picked (P1-6)', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Avia bilan yuboraman, qaysi manzilga jo‘nataman ${s.tag}?`, s.model([[{ name: 'avia_address', input: {} }], [compose('Avia manzilini so‘rab beraman.')]]));
    await s.passes(T('10:20'));
    for (const c of await s.cases()) expect(await s.routes(c.id)).toEqual([]);
    for (const id of Object.values(people)) expect(s.rings.filter((r) => r.to === id)).toEqual([]);
  }, 120_000);
});

/** The case table itself: no question left open with nobody to answer it (a place, or the pair’s own card). */
describe('nobody is left with a question nobody has', () => {
  it('a topic’s only person without Telegram: the head has it at once, and is told why', async () => {
    await begin('10:00');
    const mute = await s.colleague('Telegramsiz', 'accountant', { linked: false });
    await s.designate('money', [mute]);
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const [c] = await db.select().from(agentCases).where(and(eq(agentCases.managerUserId, s.ids.seat), eq(agentCases.peerId, s.peer)));
    expect(await s.casePhone(c!.id, s.ids.boss)).not.toBeNull();
    expect(await told()).toContain('xabar yetmayapti');
  }, 120_000);
});
