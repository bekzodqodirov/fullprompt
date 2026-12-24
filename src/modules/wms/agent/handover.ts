import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentActs, agentCaseRoutes, agentCases, agentConversations, clients, tasks, tgMessages } from '../../platform/db/schema';
import { writeAudit } from '../../platform/audit/service';
import { logger } from '../../platform/logger';
import { readAgentCaseOpenCap, readAgentWorkTime } from '../../platform/settings/service';
import type { ActChat, ActCheck, ActRun } from './acts';
import { refreshCaseCard, writeCaseCard } from './case-card';
import { closeHandoverInTx, questionToHandoverInTx, lockCases, noteToldRefusal, openCase, openComplaintOf, readCase } from './cases';
import { agentInboxReady, agentInboxReadyOn } from './config';
import type { AgentLocale } from './locale';
import { chatIdentity, identityLabel } from './context';
import {
  FROM_CHAT,
  HANDOVER_KINDS,
  HANDOVER_QUESTION,
  handoverDue,
  handoverNote,
  handoverTitle,
  isHandoverKind,
  readHandoverArgs,
  type HandoverArgs,
  type HandoverKind,
  type HandoverPart,
} from './handover-ask';
import { HOLDING_REFUSAL_WORDS, queueHoldingLine, type HoldingKey, type HoldingRefusal, type HoldingWrite } from './holding';
import type { InboxPressOut } from './inbox-door';
import { closeRoute, openRouteOf, openRoutes, openRoutesOf, routeHoldersOf, setRouteTask, type CaseRoute } from './routes';
import { peopleFor, topicPeople } from './routing';
import { maySpeakForSeat, seatSpeakers } from './speakers';
import { personName } from './takeover';
import { isWorkMoment } from './work-clock';

/**
 * «Topshirish» (stage 3a P3): a customer's «call me», «bring it from the factory», «buy it for me» becomes ONE task of
 * ONE person, and ends when that task does. The order is the round's rule (judged P3-1): the case and its place are
 * committed, THEN the task is written on its own, THEN the customer is told — a promise nobody holds is never said.
 * Every step after the first commit is one the minute sweep (`repairHandovers`) can take again.
 */
type Case = typeof agentCases.$inferSelect;
type Chat = { managerUserId: string; peerId: bigint };

/** «📞 O‘zim bog‘lanaman» turns the seller's question into a hand-over; its key stays the question's own. */
const ACT_KEY = /^h:[a-z]+:([0-9a-f-]{36})$/u;
/** `performAct` stores the arguments beside the chat they were asked in (`{ args, chat }`). */
const argsOfRow = (input: unknown): HandoverArgs | null => readHandoverArgs((input as { args?: unknown } | null | undefined)?.args);
const isSellerCase = (c: Pick<Case, 'dedupeKey'>) => !ACT_KEY.test(c.dedupeKey);
export const handoverKey = (kind: HandoverKind, actId: string) => `h:${kind}:${actId}`;

/** Asked before the ledger row and again at the press: a taken chat and a complaining one hand nothing over (P3-4, L15). */
export async function handoverAllowed(chat: Chat, handle: Db | Tx): Promise<ActCheck> {
  if (!(await agentInboxReadyOn(handle))) return { ok: false, refusal: 'server_behind' };
  const [conv] = await handle
    .select({ humanUntil: agentConversations.humanUntil })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, chat.managerUserId), eq(agentConversations.peerId, chat.peerId)));
  if (conv?.humanUntil != null && conv.humanUntil.getTime() > Date.now()) return { ok: false, refusal: 'taken_over' };
  if (await openComplaintOf(chat, handle)) return { ok: false, refusal: 'complaint' };
  return { ok: true };
}

/** The card's own number, where this chat may use it at all (L11: the chat has proved whose card it is). */
export async function cardPhoneOf(who: { clientId: string | null; cargoAllowed: boolean }): Promise<string | null> {
  if (!who.clientId || !who.cargoAllowed) return null;
  const [row] = await db.select({ phones: clients.phones }).from(clients).where(eq(clients.id, who.clientId));
  const first = Array.isArray(row?.phones) ? (row.phones as unknown[]).find((p) => typeof p === 'string' && p.replace(/\D/gu, '').length >= 7) : null;
  return typeof first === 'string' ? first : null;
}

const openHandovers = (chat: Chat, handle: Db | Tx = db) =>
  handle
    .select()
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, chat.managerUserId),
        eq(agentCases.peerId, chat.peerId),
        eq(agentCases.kind, 'handover'),
        eq(agentCases.status, 'open'),
      ),
    )
    .orderBy(asc(agentCases.askedAt), asc(agentCases.id));

/**
 * The act's body. A second request of the same kind while the first task is still open is a line on that task, whatever
 * the day (P3-3); once it is closed, the next request is a new one.
 */
export async function handOverChat(chat: ActChat, actId: string, args: HandoverArgs, now: Date = new Date()): Promise<ActRun> {
  if (!(await agentInboxReady())) return { ok: false, refusal: 'server_behind' };
  const dedupeKey = handoverKey(args.kind, actId);
  const standing = (await openHandovers(chat)).find((c) => c.topic === args.kind && !isSellerCase(c));
  if (standing && standing.dedupeKey !== dedupeKey) {
    await addToTask(standing, actId, now);
    return { ok: true, result: { caseId: standing.id, created: false }, caseId: standing.id };
  }

  const [people, cap, work, speakers] = await Promise.all([
    topicPeople(args.kind),
    readAgentCaseOpenCap(),
    readAgentWorkTime(),
    seatSpeakers(chat.managerUserId),
  ]);
  const pick = peopleFor({ people, route: 'one', cap, calcAssignee: null, nearOnly: false, pair: pairOf(speakers), now, work });
  const opened = await db.transaction(async (tx) => {
    const o = await openCase(
      {
        managerUserId: chat.managerUserId,
        peerId: chat.peerId,
        clientId: chat.clientId,
        leadId: chat.leadId,
        kind: 'handover',
        topic: args.kind,
        question: HANDOVER_QUESTION[args.kind],
        anchorTgMessageId: chat.anchorTgMessageId,
        burstSeenAt: chat.burstSeenAt,
        runId: chat.runId,
        dedupeKey,
      },
      tx,
    );
    if (o.ok && o.created && pick.ok) {
      await openRoutes(o.caseId, pick.userIds.map((userId) => ({ userId, step: 'first' as const, notifyAfter: now })), tx);
    }
    return o;
  });
  if (!opened.ok) return { ok: false, refusal: opened.refusal };
  if (!pick.ok && pick.why === 'all_skipped') {
    const { tellUnreachable } = await import('./case-open');
    await tellUnreachable(chat, args.kind, now);
  }
  // From here the act stands whatever fails: the sweep finishes it, and a refusal would have the model ask again.
  await finishHandover(opened.caseId, now).catch((err: unknown) =>
    logger.warn({ err, caseId: opened.caseId }, '[agent] hand-over not finished — the sweep takes it'),
  );
  return { ok: true, result: { caseId: opened.caseId, created: opened.created }, caseId: opened.caseId };
}

const pairOf = (s: { supervisor: string | null; deputy: string | null }) => [s.supervisor, s.deputy].filter((x): x is string => x !== null);

/** The task, or — where nobody can hold it — the pair's card. */
async function finishHandover(caseId: string, now: Date): Promise<boolean> {
  if (await giveTask(caseId, now)) return true;
  await writeCaseCard(caseId, { now });
  return false;
}

/** Person codes of `createTask`: this one cannot hold it, the next may. Anything else is a fault and is thrown. */
const PERSON_CODES = new Set(['no_assignee', 'assignee_no_login', 'assignee_inactive']);

/**
 * The person's task, written once. `true` — the case has one. The task is born outside every transaction (`createTask`
 * reads the pool) and bound by compare-and-set; one left behind by a crash between the two is found again by its own
 * shape, so a retry never rings a person twice.
 */
export async function giveTask(caseId: string, now: Date): Promise<boolean> {
  const { createTask, cancelTask, TaskError } = await import('../../platform/tasks/service');
  const work = await readAgentWorkTime();
  for (let i = 0; i < 5; i += 1) {
    const c = await readCase(caseId);
    if (!c || c.kind !== 'handover' || c.status !== 'open') return false;
    const routes = await openRoutesOf(caseId, db);
    if (routes.some((r) => r.taskId !== null)) return true;
    const route = routes[0];
    if (!route) return false;
    const { title, note } = await taskWords(c);
    const entity = c.clientId ? { entityType: 'client', entityId: c.clientId } : c.leadId ? { entityType: 'lead', entityId: c.leadId } : { entityType: null, entityId: null };
    let taskId = await orphanTask(c, route, title);
    if (!taskId) {
      try {
        const made = await createTask(
          {
            title,
            note,
            typeId: null,
            assigneeId: route.userId,
            dueAt: handoverDue(now, work),
            tzOffsetMin: -300,
            priority: 1,
            ...entity,
            repeatUnit: null,
            repeatEvery: 1,
          },
          { actorId: c.managerUserId },
          { origin: 'agent', silent: !isWorkMoment(now, work) },
        );
        taskId = made.id;
      } catch (err) {
        if (!(err instanceof TaskError) || !PERSON_CODES.has(err.code)) throw err;
        logger.info({ caseId, userId: route.userId, code: err.code }, '[agent] hand-over: this person cannot hold a task');
        if (!(await nextPerson(c, route, now, work))) return false;
        continue;
      }
    }
    if (await setRouteTask(route.id, taskId, now, db)) return true;
    // Two finishers at once: the other's task stands, ours is taken back before anybody works on it.
    const kept = (await openRoutesOf(caseId, db)).find((r) => r.id === route.id)?.taskId;
    if (kept !== taskId) await cancelTask(taskId, 'takror', { actorId: c.managerUserId, actor: { id: c.managerUserId, permissions: new Set<string>() } }).catch(() => undefined);
    if (kept) return true;
  }
  return false;
}

/** A task this case's crash left unbound: same person, same card, same words, written since it was asked, held by nobody. */
async function orphanTask(c: Case, route: CaseRoute, title: string): Promise<string | null> {
  const [row] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.origin, 'agent'),
        eq(tasks.status, 'open'),
        eq(tasks.assigneeId, route.userId),
        eq(tasks.title, title),
        c.clientId ? eq(tasks.entityId, c.clientId) : c.leadId ? eq(tasks.entityId, c.leadId) : isNull(tasks.entityId),
        gte(tasks.createdAt, c.askedAt),
        sql`NOT EXISTS (SELECT 1 FROM agent_case_routes r WHERE r.task_id = ${tasks}.id)`,
      ),
    )
    .orderBy(asc(tasks.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/** He cannot hold it: his place closes and the topic's next free person takes one. A seller's own case has no «next». */
async function nextPerson(c: Case, route: CaseRoute, now: Date, work: Awaited<ReturnType<typeof readAgentWorkTime>>): Promise<boolean> {
  const seller = isSellerCase(c) || !isHandoverKind(c.topic);
  const [people, holders, cap, speakers] = await Promise.all([
    seller ? [] : topicPeople(c.topic as HandoverKind),
    routeHoldersOf(c.id, db),
    readAgentCaseOpenCap(),
    seatSpeakers(c.managerUserId),
  ]);
  const asked = new Set(holders.map((h) => h.userId));
  const pick = peopleFor({
    people: people.filter((p) => !asked.has(p.userId)),
    route: 'one',
    cap,
    calcAssignee: null,
    nearOnly: false,
    pair: pairOf(speakers),
    now,
    work,
  });
  return db.transaction(async (tx) => {
    await lockCases(tx, [c.id]);
    await closeRoute(route.id, now, tx);
    if (!pick.ok) return false;
    return (await openRoutes(c.id, pick.userIds.map((userId) => ({ userId, step: 'first' as const, notifyAfter: now })), tx)).length > 0;
  });
}

/** What the task says — the title, and the customer's own lines behind the case's acts. */
async function taskWords(c: Case): Promise<{ title: string; note: string }> {
  const identity = await chatIdentity(c.managerUserId, c.peerId);
  const kind = isHandoverKind(c.topic) ? c.topic : 'callback';
  const own = ACT_KEY.exec(c.dedupeKey)?.[1] ?? null;
  const acts = await db
    .select({ input: agentActs.input })
    .from(agentActs)
    .where(and(eq(agentActs.act, 'hand_over'), own ? or(eq(agentActs.id, own), eq(agentActs.caseId, c.id)) : eq(agentActs.caseId, c.id)))
    .orderBy(asc(agentActs.createdAt), asc(agentActs.id));
  const args = acts.map((a) => argsOfRow(a.input)).filter((a): a is HandoverArgs => a !== null);
  const lines = args.length > 0 ? await citedLines(c, args) : await questionLine(c);
  const cardPhone = args.some((a) => a.cardPhone) ? await cardPhoneOf(identity) : null;
  return { title: handoverTitle(kind, identityLabel(identity)), note: handoverNote({ lines, cardPhone }) };
}

/** The lines the acts name, in the chat's order — each once, and only this chat's own incoming ones. */
async function citedLines(chat: Chat, args: readonly HandoverArgs[]): Promise<{ part: HandoverPart | null; text: string }[]> {
  const partOf = new Map<string, HandoverPart>();
  for (const a of args) {
    for (const [part, id] of Object.entries(a.lines) as [HandoverPart, string][]) {
      // One line may answer several parts; the budget's label is the one that changes how it is printed.
      if (!partOf.has(id) || part === 'budget') partOf.set(id, part);
    }
  }
  if (partOf.size === 0) return [];
  const rows = await db
    .select({ id: tgMessages.id, body: tgMessages.body })
    .from(tgMessages)
    .where(
      and(
        inArray(tgMessages.id, [...partOf.keys()]),
        eq(tgMessages.managerUserId, chat.managerUserId),
        eq(tgMessages.peerId, chat.peerId),
        eq(tgMessages.direction, 'in'),
      ),
    )
    .orderBy(asc(tgMessages.sentAt), asc(tgMessages.tgMessageId));
  return rows.map((r) => ({ part: partOf.get(r.id) ?? null, text: r.body ?? '' }));
}

/** A seller who will call his own customer is given the question's own line. */
async function questionLine(c: Case): Promise<{ part: null; text: string }[]> {
  const [row] = await db
    .select({ body: tgMessages.body })
    .from(tgMessages)
    .where(
      and(
        eq(tgMessages.managerUserId, c.managerUserId),
        eq(tgMessages.peerId, c.peerId),
        eq(tgMessages.direction, 'in'),
        eq(tgMessages.tgMessageId, c.anchorTgMessageId),
      ),
    )
    .limit(1);
  return row?.body ? [{ part: null, text: row.body }] : [];
}

/**
 * The same request again while its task is open: what he added goes under the task's note, compare-and-set on the note
 * as read — a colleague editing it meanwhile keeps his words. An untasked case needs nothing: its note reads every act.
 */
async function addToTask(c: Case, actId: string, now: Date): Promise<void> {
  const route = (await openRoutesOf(c.id, db)).find((r) => r.taskId !== null);
  if (!route) return;
  const [act] = await db.select({ input: agentActs.input }).from(agentActs).where(eq(agentActs.id, actId));
  const args = act ? argsOfRow(act.input) : null;
  if (!args) return;
  const added = handoverNote({ lines: await citedLines(c, [args]), cardPhone: null })
    .split('\n')
    .filter((l) => l !== FROM_CHAT);
  for (let i = 0; i < 3; i += 1) {
    const [task] = await db.select({ note: tasks.note, status: tasks.status }).from(tasks).where(eq(tasks.id, route.taskId!));
    if (!task || task.status !== 'open') return;
    const old = task.note ?? '';
    const fresh = added.filter((l) => !old.includes(l));
    // Nothing he had not said already — the person is not rung for a repeat.
    if (fresh.length === 0) return;
    const note = `${old}\n➕ Mijoz qo‘shdi:\n${fresh.join('\n')}`;
    if (note.length > 4000) return;
    const done = await db
      .update(tasks)
      .set({ note, updatedAt: now })
      .where(and(eq(tasks.id, route.taskId!), eq(tasks.status, 'open'), task.note === null ? isNull(tasks.note) : eq(tasks.note, task.note)))
      .returning({ id: tasks.id });
    if (done.length === 0) continue;
    const { noteAddedToTask } = await import('../../platform/tasks/service');
    await noteAddedToTask(route.taskId!, c.managerUserId, { silent: !isWorkMoment(now, await readAgentWorkTime()) });
    return;
  }
}

/** How long after the request its sentence may still be said: next week «a colleague will call» answers nothing he asked. */
const LINE_HOURS = 24;

/**
 * The customer's sentence for every hand-over of this chat that HAS a person — once each (holding.ts `ownLineStands`).
 * A refusal is kept for the card where the card has not gone; nobody promised anything meanwhile.
 */
export async function tendHandovers(chat: Chat, run: { now: Date; anchor: bigint; locale: AgentLocale }): Promise<void> {
  if (!(await agentInboxReady())) return;
  for (const c of await openHandovers(chat)) {
    if (run.now.getTime() - c.askedAt.getTime() > LINE_HOURS * 3_600_000) continue;
    const route = (await openRoutesOf(c.id, db)).find((r) => r.taskId !== null);
    if (route) await sayHandover(c, route, run);
  }
}

async function sayHandover(c: Case, route: CaseRoute, run: { now: Date; anchor: bigint; locale: AgentLocale }): Promise<HoldingWrite> {
  const name = isSellerCase(c) ? await personName(route.userId) : null;
  const key: HoldingKey = isSellerCase(c) ? (name ? 'seller_calls' : 'callback') : c.topic !== 'callback' ? 'handover' : (await askedHour(c)) ? 'callback_hour' : 'callback';
  const wrote = await queueHoldingLine({ case: { id: c.id }, key, locale: run.locale, name }, { now: run.now, anchor: run.anchor });
  if (!wrote.ok && wrote.refusal !== 'held' && wrote.refusal !== 'gone') await noteToldRefusal(c.id, wrote.refusal);
  return wrote;
}

async function askedHour(c: Case): Promise<boolean> {
  const own = ACT_KEY.exec(c.dedupeKey)?.[1];
  if (!own) return false;
  const [act] = await db.select({ input: agentActs.input }).from(agentActs).where(eq(agentActs.id, own));
  return argsOfRow(act?.input)?.lines.time !== undefined;
}

/** The chat's language and the customer's newest line — what a sentence written outside a run stands on. */
async function sayingTo(chat: Chat): Promise<{ locale: AgentLocale; anchor: bigint } | null> {
  const [conv] = await db
    .select({ locale: agentConversations.locale })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, chat.managerUserId), eq(agentConversations.peerId, chat.peerId)));
  const [last] = await db
    .select({ id: tgMessages.tgMessageId })
    .from(tgMessages)
    .where(and(eq(tgMessages.managerUserId, chat.managerUserId), eq(tgMessages.peerId, chat.peerId), eq(tgMessages.direction, 'in')))
    .orderBy(desc(tgMessages.tgMessageId))
    .limit(1);
  return last ? { locale: (conv?.locale as AgentLocale | null | undefined) ?? 'uz', anchor: last.id } : null;
}

/**
 * The task ended, so the case does (P3-2) — finished: the record says so and the customer is written nothing (the
 * person spoke to him); called off: the pair hears that nobody will call, because the customer was told somebody will.
 */
export async function settleHandoverTask(taskId: string, how: 'done' | 'cancelled', now: Date = new Date()): Promise<boolean> {
  if (!(await agentInboxReady())) return false;
  const [row] = await db
    .select({ caseId: agentCaseRoutes.caseId, userId: agentCaseRoutes.userId, title: tasks.title })
    .from(agentCaseRoutes)
    .innerJoin(tasks, eq(tasks.id, agentCaseRoutes.taskId))
    .where(eq(agentCaseRoutes.taskId, taskId));
  if (!row) return false;
  const c = await readCase(row.caseId);
  if (!c || c.kind !== 'handover') return false;
  const closed = await db.transaction(async (tx) => {
    await lockCases(tx, [c.id]);
    return closeHandoverInTx(tx, c.id, now, how === 'done' ? row.userId : null);
  });
  if (!closed) return false;
  if (how === 'cancelled') {
    const { sendSignal } = await import('./signals');
    await sendSignal(
      {
        topic: 'supervisor',
        managerUserId: c.managerUserId,
        peerId: c.peerId,
        leadId: c.leadId,
        clientId: c.clientId,
        facts: { caseId: c.id, topic: c.topic },
        dedupeKey: `handover_cancelled:${c.id}`,
      },
      () => `🗑 Topshiriq bekor qilindi: ${row.title}\nEndi mijozga hech kim qo‘ng‘iroq qilmaydi — bitta odamga bering yoki o‘zingiz yozing.`,
    );
  }
  await refreshCaseCard(c.id).catch((err: unknown) => logger.warn({ err, caseId: c.id }, '[agent] case card not redrawn'));
  return true;
}

/**
 * «📞 O‘zim bog‘lanaman» under a question about the seller's own customer (P4-1): the question becomes his task. A
 * compare-and-set under the case's lock — whoever answered first has it, and the press says who (P4-2).
 */
export async function sellerCalls(userIdRaw: string, caseId: string, _digest: string | undefined, now: Date): Promise<InboxPressOut> {
  const userId = userIdRaw.toLowerCase();
  if (!(await agentInboxReady())) return { toast: 'Server hali yangilanmagan — keyinroq bosing' };
  const won = await db.transaction(async (tx) => {
    await lockCases(tx, [caseId]);
    const c = await readCase(caseId, tx);
    const mine = await openRouteOf(caseId, userId, tx);
    if (!c || c.status !== 'open' || c.kind !== 'question' || mine?.step !== 'seller') return false;
    await questionToHandoverInTx(tx, caseId);
    for (const r of await openRoutesOf(caseId, tx)) if (r.id !== mine.id) await closeRoute(r.id, now, tx);
    await writeAudit(tx, { actorId: userId }, { entityType: 'agent_case', entityId: caseId, action: 'update', before: { kind: 'question', topic: c.topic }, after: { kind: 'handover', topic: 'callback', via: 'seller_calls' } });
    return true;
  });
  if (!won) return lostPress(userId, caseId);
  // His press stands from here: a fault below is the sweep's to finish, never a reason to press again.
  let told: HoldingWrite | null = null;
  try {
    if (await giveTask(caseId, now)) {
      const c = await readCase(caseId);
      const route = (await openRoutesOf(caseId, db)).find((r) => r.taskId !== null);
      const to = c ? await sayingTo(c) : null;
      if (c && route && to) told = await sayHandover(c, route, { now, ...to });
    } else await writeCaseCard(caseId, { now });
    await refreshCaseCard(caseId);
  } catch (err) {
    logger.warn({ err, caseId }, '[agent] seller hand-over not finished — the sweep takes it');
  }
  const said = told?.ok
    ? 'Mijozga «o‘zi bog‘lanadi» deb yozildi.'
    : `⚠️ Mijozga xabar ketmadi${told && !told.ok && told.refusal in HOLDING_REFUSAL_WORDS ? ` — ${HOLDING_REFUSAL_WORDS[told.refusal as HoldingRefusal]}` : ''}: o‘zingiz yozing.`;
  return { toast: '📞 Sizda', reply: `📞 Topshiriq sizga yozildi. ${said} Bog‘langach, topshiriqni «✅ Bajarildi» qiling.`, closeButtons: true };
}

async function lostPress(userId: string, caseId: string): Promise<InboxPressOut> {
  const c = await readCase(caseId);
  if (c?.kind === 'handover' && c.status === 'open' && (await openRouteOf(caseId, userId, db))) return { toast: 'Topshiriq allaqachon sizda', closeButtons: true };
  const name = c?.answeredBy ? await personName(c.answeredBy) : null;
  return { toast: name ? `Bu savolga ${name} javob berdi` : 'Bu savol endi sizda emas', closeButtons: true };
}

/** «✅ Yopildi» on a hand-over nobody could be given: the pair did it. One with a task is closed at the task. */
export async function closeHandover(userId: string, caseId: string, now: Date): Promise<'closed' | 'not_found' | 'not_yours' | 'has_task'> {
  if (!(await agentInboxReady())) return 'not_found';
  const c = await readCase(caseId);
  if (!c || c.kind !== 'handover') return 'not_found';
  if (!(await maySpeakForSeat(userId, c.managerUserId))) return 'not_yours';
  const done = await db.transaction(async (tx) => {
    await lockCases(tx, [caseId]);
    if ((await openRoutesOf(caseId, tx)).some((r) => r.taskId !== null)) return 'has_task' as const;
    const ok = await closeHandoverInTx(tx, caseId, now, userId.toLowerCase());
    if (ok) await writeAudit(tx, { actorId: userId.toLowerCase() }, { entityType: 'agent_case', entityId: caseId, action: 'status_change', before: { status: 'open' }, after: { status: 'closed', via: 'pair' } });
    return ok ? ('closed' as const) : ('not_found' as const);
  });
  if (done === 'closed') await refreshCaseCard(caseId).catch(() => undefined);
  return done;
}

/** A hand-over this young may still be in its own run's hands. */
const REPAIR_AFTER_MS = 2 * 60_000;
const REPAIR_BATCH = 20;

/**
 * The minute sweep's half (P3-1, P3-2): a case whose process died before its task gets one, and says so to the
 * customer; a case whose task was closed by a door that tells us nothing (`cancelTasksFor`, a merge) ends with it.
 */
export async function repairHandovers(now: Date = new Date()): Promise<number> {
  if (!(await agentInboxReady())) return 0;
  let n = 0;
  const ended = await db
    .select({ taskId: tasks.id, status: tasks.status })
    .from(agentCases)
    .innerJoin(agentCaseRoutes, and(eq(agentCaseRoutes.caseId, agentCases.id), isNull(agentCaseRoutes.closedAt)))
    .innerJoin(tasks, eq(tasks.id, agentCaseRoutes.taskId))
    .where(and(eq(agentCases.kind, 'handover'), eq(agentCases.status, 'open'), ne(tasks.status, 'open')))
    .limit(REPAIR_BATCH);
  for (const t of ended) if (await settleHandoverTask(t.taskId, t.status === 'done' ? 'done' : 'cancelled', now)) n += 1;

  const left = await db
    .select({ c: agentCases })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.kind, 'handover'),
        eq(agentCases.status, 'open'),
        lt(agentCases.askedAt, new Date(now.getTime() - REPAIR_AFTER_MS)),
        // Without a person and already carded = the pair's to close; nothing here is owed.
        sql`NOT EXISTS (SELECT 1 FROM agent_case_routes r WHERE r.case_id = ${agentCases}.id AND r.closed_at IS NULL AND r.task_id IS NOT NULL)`,
        sql`(${agentCases}.carded_at IS NULL OR EXISTS (SELECT 1 FROM agent_case_routes r WHERE r.case_id = ${agentCases}.id AND r.closed_at IS NULL))`,
      ),
    )
    .orderBy(asc(agentCases.askedAt))
    .limit(REPAIR_BATCH);
  for (const { c } of left) {
    try {
      if (await finishHandover(c.id, now)) {
        const to = await sayingTo(c);
        if (to) await tendHandovers(c, { now, ...to });
      }
      n += 1;
    } catch (err) {
      logger.warn({ err, caseId: c.id }, '[agent] hand-over not repaired');
    }
  }
  return n;
}

/** The hand-overs the chat's record speaks of: what stands, and what a colleague finished this week. */
export interface RecordHandover {
  kind: HandoverKind;
  askedAt: Date;
  state: 'given' | 'untasked' | 'done';
}
export async function recordHandovers(chat: Chat, now: Date): Promise<RecordHandover[]> {
  if (!(await agentInboxReady())) return [];
  const rows = await db
    .select({ topic: agentCases.topic, askedAt: agentCases.askedAt, status: agentCases.status, task: tasks.status })
    .from(agentCases)
    .leftJoin(agentCaseRoutes, and(eq(agentCaseRoutes.caseId, agentCases.id), sql`${agentCaseRoutes.taskId} IS NOT NULL`))
    .leftJoin(tasks, eq(tasks.id, agentCaseRoutes.taskId))
    .where(
      and(
        eq(agentCases.managerUserId, chat.managerUserId),
        eq(agentCases.peerId, chat.peerId),
        eq(agentCases.kind, 'handover'),
        inArray(agentCases.topic, [...HANDOVER_KINDS]),
        gte(agentCases.askedAt, new Date(now.getTime() - 7 * 86_400_000)),
      ),
    )
    .orderBy(desc(agentCases.askedAt))
    .limit(5);
  return rows.flatMap((r): RecordHandover[] => {
    const kind = r.topic as HandoverKind;
    if (r.status === 'open') return [{ kind, askedAt: r.askedAt, state: r.task ? 'given' : 'untasked' }];
    // Closed with no finished task was called off, or done by the pair by hand: neither is said to have been a call.
    return r.task === 'done' ? [{ kind, askedAt: r.askedAt, state: 'done' }] : [];
  });
}
