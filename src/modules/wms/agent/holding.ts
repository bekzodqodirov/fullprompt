import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { writeAudit } from '../../platform/audit/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentCases, agentConversations, agentDrafts, agentOutbox, tgMessages } from '../../platform/db/schema';
import { getSetting, readAgentHoldingOn } from '../../platform/settings/service';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { autoPressStandsInTx, readAutoConfig, workAccountOf } from './auto-send';
import { caseLineDiedSql, caseLineWentSql, lockCases, pointCaseHolding } from './cases';
import { agentEngineReady, agentRunning, readAgentConfig } from './config';
import { AGENT_LIMITS } from './limits';
import type { AgentLocale } from './locale';
import { draftsOf, insertTurnRows, loneHoldingSql, mintRandomId, OUTBOX_WAITING, partKindSql } from './outbox-parts';
import { releaseAt } from './send-step';
import { sendWindowFor } from './send-window';
import { OUTBOX_GOING } from './today';
import type { TurnPart } from './turn';

/**
 * The HOLDING line — the ONE writer (stage 1b P2, `docs/ai-toliq/qurish/STAGE-1B-1C.md` §4.2, his 12 ⭐ a): when the
 * AI has put a question to a person (a case, `ask_owner`) or a rule forced the reply to a person (rail's price, the
 * flight's address), the customer is told so in a FIXED sentence of the code's — «Savolingizni aniqlashtiryapman —
 * javobini shu yerga yozaman» — never the model's words, and never a time: «bir daqiqa», «tez orada» are promises.
 *
 * Two forms, one decision (`holdingFor`) and one map of sentences (`HOLDING_LINES`):
 *  - WITH a reply in the same turn — the run puts the sentence in as that turn's LAST part (`part_kind 'holding'`,
 *    turn `composeTurn`; the order prose → block → holding is fixed for every stage), and it goes when the reply goes;
 *  - ALONE (`queueHoldingLine`) — a draft of its own, born `approved` with ONE outbox row in one transaction, the
 *    holder as `decided_by` and the audit row `via: 'system'`: a run that asked and has nothing else to say, a draft
 *    held for his ✏️ (a forced question). It rides the ordinary send step — the night rule, the caps, the live head.
 * Only while «o‘zi yuborish» is armed on a work number (`autoPressStandsInTx`, asked again inside the write): in shadow
 * nothing is sent by itself, and the case card says the customer was told nothing. At most `holdingPerChatPerDay` a
 * chat a day, one per case.
 *
 * Built for the stages after it: the input is a small union (`{case}` · `{draft}`; stage 2 adds `{wait}`, a reading in
 * flight) and the sentence a KEY into ONE map (`question`; 1c adds `code`, stage 2 `reading`) — a later stage adds a
 * member and a sentence, never a second writer. `tests/unit/agent-holding-lines.test.ts` is derived over the map.
 *
 * The draft is marked `policy.system = 'holding'` — ⟨1a⟩'s field, widened (types `SystemReplyReason`): the gate reads
 * `systemAck` for ⟨1a⟩'s three ACK reasons only, the 20:10 sample leaves every `system` draft out, and the «80 %»
 * record counts a system-born draft apart (stats `systemBorn`) — nobody decided it.
 */

/** The sentences' keys. 1b writes `question`; 1c adds `code`, stage 2 `reading`. */
export const HOLDING_KEYS = ['question', 'reading'] as const;
export type HoldingKey = (typeof HOLDING_KEYS)[number];

/**
 * The sentence per key and per language, as he approved them (his 12 ⭐ a, §6.3). No time, no figure, no day. Persian
 * and Chinese are absent ON PURPOSE: their wording is written by the builder and approved by him once with an Uzbek
 * gloss (§6.3) — until then such a chat gets no holding line (`locale`), and the case card says so.
 */
export const HOLDING_LINES: Readonly<Record<HoldingKey, Readonly<Partial<Record<AgentLocale, string>>>>> = {
  question: {
    uz: 'Savolingizni aniqlashtiryapman — javobini shu yerga yozaman.',
    uz_cyrl: 'Саволингизни аниқлаштиряпман — жавобини шу ерга ёзаман.',
    ru: 'Уточняю ваш вопрос — ответ напишу сюда.',
    en: "I'm checking this for you — I'll write the answer here.",
  },
  // Stage 2a: the customer's file is still being read. Neutral («получен», never «получил»: the persona may be a woman).
  reading: {
    uz: 'Faylingizni oldim, ko‘rib chiqyapman — javobini shu yerga yozaman.',
    uz_cyrl: 'Файлингизни олдим, кўриб чиқяпман — жавобини шу ерга ёзаман.',
    ru: 'Файл получен, смотрю — ответ напишу сюда.',
    en: "I got your file and I'm going through it — I'll write the answer here.",
  },
};

/** The sentence for a key in a chat's language — null where no approved wording exists. */
export function holdingSentence(key: HoldingKey, locale: AgentLocale): string | null {
  return HOLDING_LINES[key][locale] ?? null;
}

/** Why no holding line went — each said on the case card in his words (`HOLDING_REFUSAL_WORDS`). */
export type HoldingRefusal =
  | 'server_behind'
  | 'off'
  | 'agent_off'
  | 'not_armed'
  | 'sending_off'
  | 'taken_over'
  | 'muted'
  | 'locale'
  | 'fuse';

/** The card's reason, after «Mijozga kutish xabari ketmadi —». */
export const HOLDING_REFUSAL_WORDS: Record<HoldingRefusal, string> = {
  server_behind: 'server hali yangilanmagan',
  off: '«Kutish xabari» o‘chirilgan',
  agent_off: 'AI sotuvchi o‘chiq',
  not_armed: '«o‘zi yuborish» yoqilmagan (shu holatda AI o‘zi hech narsa yubormaydi)',
  sending_off: 'yuborish o‘chirilgan',
  taken_over: 'suhbatni odam olgan',
  muted: 'AI bu suhbatda o‘chirilgan',
  locale: 'bu tilda kutish xabari hali yo‘q',
  fuse: `bugun bu mijozga ${AGENT_LIMITS.holdingPerChatPerDay} ta kutish xabari ketdi`,
};

export interface HoldingAsk {
  key: HoldingKey;
  locale: AgentLocale;
  managerUserId: string;
  peerId: bigint;
  now: Date;
}

export type HoldingDecision = { ok: true; text: string } | { ok: false; refusal: HoldingRefusal };

/**
 * May a holding line go in this chat now, and in which words? Asked before either form is written — by the run for
 * the turn's last part, by `queueHoldingLine` for one alone. The machine's own conditions, all of them: the engine's
 * tables, his switch (`agent_holding_on`), the AI running on this account, «o‘zi yuborish» armed on a work number, the
 * send switch, the chat not his (🙋) nor muted, an approved wording in the chat's language, and the day's fuse.
 */
export async function holdingFor(ask: HoldingAsk): Promise<HoldingDecision> {
  const no = (refusal: HoldingRefusal): HoldingDecision => ({ ok: false, refusal });
  if (!(await agentEngineReady())) return no('server_behind');
  // The page's own reader (ONE reading of the switch, #513): the box he sees ticked is the switch this gate obeys.
  if (!(await readAgentHoldingOn())) return no('off');
  const config = await readAgentConfig();
  if (!agentRunning(config) || config!.ownerUserId !== ask.managerUserId) return no('agent_off');
  const auto = await readAutoConfig();
  if (!auto?.armed || !(await workAccountOf(ask.managerUserId))) return no('not_armed');
  if ((await getSetting('tg_sending_enabled')) !== true) return no('sending_off');
  const [conv] = await db
    .select({ humanUntil: agentConversations.humanUntil, mutedAt: agentConversations.mutedAt })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, ask.managerUserId), eq(agentConversations.peerId, ask.peerId)));
  if (conv?.mutedAt) return no('muted');
  if (conv?.humanUntil && conv.humanUntil.getTime() > ask.now.getTime()) return no('taken_over');
  const text = holdingSentence(ask.key, ask.locale);
  if (text === null) return no('locale');
  if ((await holdingLinesToday(ask.managerUserId, ask.peerId, ask.now)) >= AGENT_LIMITS.holdingPerChatPerDay) return no('fuse');
  return { ok: true, text };
}

/** The chat's holding lines of the Tashkent day that went or are going — an approved turn's part counts, a cancelled one not. */
export async function holdingLinesToday(managerUserId: string, peerId: bigint, now: Date): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int`.mapWith(Number) })
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, managerUserId),
        eq(agentOutbox.peerId, peerId),
        sql`${partKindSql()} = 'holding'`,
        inArray(agentOutbox.status, [...OUTBOX_GOING]),
        sql`${agentOutbox.queuedAt} >= ${tashkentDayStart(tashkentDay(now)).toISOString()}::timestamptz`,
      ),
    );
  return Number(row?.n ?? 0);
}

/**
 * Did a draft's holding line GO (or is it on its way)? Its outbox row whose part is `holding` stands in a going state.
 * A turn he rewrote with ✏️ (his words are one part), one superseded before it went, or one cancelled, carried none —
 * so the case is still owed a line.
 */
async function holdingWent(draftId: string, handle: Db | Tx = db): Promise<boolean> {
  // The turn's parts (three at most), not «one row of the draft»: whichever of them is the holding part.
  const rows = await handle
    .select({ id: agentOutbox.id })
    .from(agentOutbox)
    .where(and(eq(agentOutbox.draftId, draftId), sql`${partKindSql()} = 'holding'`, inArray(agentOutbox.status, [...OUTBOX_GOING])));
  return rows.length > 0;
}

/**
 * What a holding line is written FOR. 1b: a case — with the chat's other open cases the same sentence answers for
 * (`others`: one line tells the customer «I am checking», however many questions wait) — or a draft a rule held for his
 * ✏️ — or (stage 2a) a customer line whose file is still being read (`wait`: no case and no draft stands behind it, only
 * the line; its once-only mark is the draft written for it).
 */
export interface HoldingWait {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
  anchorTgMessageId: bigint;
}
export type HoldingFor =
  | { case: { id: string; others?: readonly string[] } }
  | { draft: { id: string } }
  | { wait: HoldingWait };

/** A draft that may still carry a line: the chat's one live reply, waiting for a ✅ or under his ✏️. */
const LIVE_DRAFT = ['pending', 'editing'] as const;

/** One open case of a chat as the run weighs its line (`chatOpenCases`). */
export interface OpenCaseLine {
  id: string;
  askedAt: Date;
  /** The draft the case points at — the one its line rode or went in — and that draft's status; null = none yet. */
  holdingDraftId: string | null;
  holdingStatus: string | null;
  /** Its line is on its way or out (`caseLineWentSql`) — one line per case. */
  went: boolean;
  /** Its line was written and died before it reached the customer (`caseLineDiedSql`) — he was told nothing. */
  died: boolean;
}

/**
 * The chat's OPEN cases, newest question first, each with where its holding line stands — what the run reads before
 * it writes the reply (does a line ride it?) and again after (is a line still owed, alone?). Pooled: called outside
 * every transaction. Empty one migration behind (the caller asks `agentEngineReady` first).
 */
export async function chatOpenCases(managerUserId: string, peerId: bigint): Promise<OpenCaseLine[]> {
  const rows = await db
    .select({
      id: agentCases.id,
      askedAt: agentCases.askedAt,
      holdingDraftId: agentCases.holdingDraftId,
      holdingStatus: agentDrafts.status,
      went: sql<boolean>`${caseLineWentSql}`,
      died: sql<boolean>`${caseLineDiedSql}`,
    })
    .from(agentCases)
    .leftJoin(agentDrafts, eq(agentDrafts.id, agentCases.holdingDraftId))
    .where(and(eq(agentCases.managerUserId, managerUserId), eq(agentCases.peerId, peerId), eq(agentCases.status, 'open')))
    .orderBy(desc(agentCases.askedAt), desc(agentCases.id));
  return rows.map((r) => ({ ...r, went: r.went === true, died: r.died === true }));
}

/**
 * The case points at a reply nobody has decided yet — that reply carries its line, if anything does: a pending reply
 * waiting for his ✅ (a later reply that replaces it carries the line on, `run.ts holdingOwed`), or one under his ✏️
 * (whose own words go in its place — the line is his to keep or drop).
 */
export function liveHolding(status: string | null): boolean {
  return status !== null && (LIVE_DRAFT as readonly string[]).includes(status);
}

export type HoldingWriteRefusal = HoldingRefusal | 'held' | 'gone';

export type HoldingWrite = { ok: true; draftId: string } | { ok: false; refusal: HoldingWriteRefusal };

/** The subject's chat and the customer's line the sentence answers — read once, re-checked under its lock. */
interface HoldingSubject {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
  anchorTgMessageId: bigint;
}

/**
 * A holding line ALONE — a draft of its own, born `approved` with ONE outbox row, in one transaction (§4.2): the
 * decision first (`holdingFor`), then, inside the write, «o‘zi yuborish» asked again (`autoPressStandsInTx` — a disarm
 * that landed meanwhile wins) and the subject locked and re-read: a case still open whose line has not gone, a draft
 * still waiting for his ✏️ with no line of its own yet. The holder is `decided_by` and `queued_by`; the audit row says
 * `via: 'system'` and names no actor — nobody pressed it. Returns the new draft, or why there is none.
 */
export async function queueHoldingLine(
  input: HoldingFor & { key: HoldingKey; locale: AgentLocale },
  // The RUN's own moment, required (review DATA-2): a 🙋 pressed while the run worked outranks what was queued before
  // the press (send-step `approvedBeforePress`), and a write stamped with its own later second would outrank the press.
  { now }: { now: Date },
): Promise<HoldingWrite> {
  const subject = await subjectOf(input);
  if ('refusal' in subject) return { ok: false, refusal: subject.refusal };
  const decision = await holdingFor({ key: input.key, locale: input.locale, managerUserId: subject.managerUserId, peerId: subject.peerId, now });
  if (!decision.ok) return decision;
  const sendAt = releaseAt(now, await lastInboundAt(subject), await sendWindowFor(subject));
  const parts: TurnPart[] = [{ kind: 'holding', body: decision.text }];
  const marker =
    'case' in input ? { caseId: input.case.id } : 'draft' in input ? { holdingFor: input.draft.id } : { waitFor: String(input.wait.anchorTgMessageId) };
  return db.transaction(async (tx): Promise<HoldingWrite> => {
    // «O‘zi yuborish» FIRST, as the machine's press takes it (the layer's row FOR SHARE): a disarm committed since the
    // decision wins, one that comes after waits for this write.
    if (await autoPressStandsInTx(tx, subject.managerUserId)) return { ok: false, refusal: 'not_armed' };
    // Every question the sentence answers for, in the one order all writers take them (cases `lockCases`).
    if ('case' in input) await lockCases(tx, [input.case.id, ...(input.case.others ?? [])]);
    const still = await subjectStands(input, tx);
    if (still !== null) return { ok: false, refusal: still };
    const [draft] = await tx
      .insert(agentDrafts)
      .values({
        runId: null,
        managerUserId: subject.managerUserId,
        peerId: subject.peerId,
        clientId: subject.clientId,
        leadId: subject.leadId,
        anchorTgMessageId: subject.anchorTgMessageId,
        kind: 'reply',
        proposedBody: decision.text,
        language: input.locale,
        // `other`: the category CHECK's seven labels, and the line claims nothing a label would ask a reading for.
        category: 'other',
        policy: { system: 'holding', parts, ...marker } as never,
        status: 'approved',
        decidedBy: subject.managerUserId,
        decidedAt: now,
      })
      .returning({ id: agentDrafts.id });
    const draftId = draft!.id;
    await insertTurnRows(
      tx,
      {
        draftId,
        managerUserId: subject.managerUserId,
        peerId: subject.peerId,
        clientId: subject.clientId,
        leadId: subject.clientId ? null : subject.leadId,
        answersTgMessageId: subject.anchorTgMessageId,
        queuedBy: subject.managerUserId,
        queuedAt: now,
        nextStepAt: sendAt,
        // The night rule's morning, as every approved reply carries it (decide.ts).
        releaseAt: sendAt.getTime() > now.getTime() ? sendAt : null,
      },
      parts,
      mintRandomId,
    );
    // The case was locked and re-read open above (`subjectStands`): its line is this draft — and so is every other
    // open case of the chat the same sentence answers for, where that one's line has not gone either.
    if ('case' in input) {
      await pointCaseHolding(tx, [input.case.id], draftId, { openOnly: false });
      const others = (input.case.others ?? []).filter((id) => id !== input.case.id);
      await pointCaseHolding(tx, others, draftId, { openOnly: true });
    }
    await writeAudit(tx, { actorId: null }, {
      entityType: 'agent_draft',
      entityId: draftId,
      action: 'status_change',
      before: null,
      after: { status: 'approved', via: 'system', system: 'holding', ...marker },
    });
    return { ok: true, draftId };
  });
}

/**
 * His switch turned off (`agent_holding_on`): the lines written ALONE and not yet gone are withdrawn with it (review
 * SEND-3) — «off» on the page and a sentence sent an hour later are two answers to one question. One riding a reply
 * goes or stays with its reply, which somebody decided. Returns the drafts, for their cases' cards.
 */
export async function withdrawLoneHoldingLines(handle: Db | Tx = db): Promise<string[]> {
  if (!(await agentEngineReady())) return [];
  const rows = await handle
    .update(agentOutbox)
    .set({ status: 'cancelled', lastError: 'holding_off' })
    .where(and(inArray(agentOutbox.status, [...OUTBOX_WAITING]), loneHoldingSql))
    .returning({ draftId: agentOutbox.draftId });
  return draftsOf(rows);
}

/** The subject as read before the write — or why it takes no holding line now. */
async function subjectOf(input: HoldingFor): Promise<HoldingSubject | { refusal: HoldingWriteRefusal }> {
  if ('wait' in input) {
    if (!input.wait.clientId && !input.wait.leadId) return { refusal: 'gone' };
    return (await waitHeld(input.wait)) ? { refusal: 'held' } : input.wait;
  }
  if ('case' in input) {
    const [c] = await db
      .select({
        managerUserId: agentCases.managerUserId,
        peerId: agentCases.peerId,
        clientId: agentCases.clientId,
        leadId: agentCases.leadId,
        anchorTgMessageId: agentCases.anchorTgMessageId,
        status: agentCases.status,
        holdingDraftId: agentCases.holdingDraftId,
      })
      .from(agentCases)
      .where(eq(agentCases.id, input.case.id));
    if (!c || c.status !== 'open' || (!c.clientId && !c.leadId)) return { refusal: 'gone' };
    if (c.holdingDraftId && (await caseHeldBy(c.holdingDraftId))) return { refusal: 'held' };
    return c;
  }
  const [d] = await db
    .select({
      managerUserId: agentDrafts.managerUserId,
      peerId: agentDrafts.peerId,
      clientId: agentDrafts.clientId,
      leadId: agentDrafts.leadId,
      anchorTgMessageId: agentDrafts.anchorTgMessageId,
      status: agentDrafts.status,
    })
    .from(agentDrafts)
    .where(eq(agentDrafts.id, input.draft.id));
  if (!d || (d.status !== 'pending' && d.status !== 'editing') || (!d.clientId && !d.leadId)) return { refusal: 'gone' };
  if (await draftHeldBy(input.draft.id)) return { refusal: 'held' };
  return d;
}

/**
 * The subject under its lock — `queueHoldingLine` asks it inside the write, on the write's handle: a case still `open`
 * whose line has neither gone nor rides a live reply; a draft still waiting with no holding line of its own. Two
 * writers at once — the run's and a retry — find one line between them. The rows are locked only inside a
 * transaction; on the pool it is the same reading with no lock.
 */
async function subjectStands(input: HoldingFor, handle: Db | Tx = db): Promise<HoldingWriteRefusal | null> {
  if ('wait' in input) {
    // No row of its own to lock: the chat is, so two runs over one line write one sentence.
    await handle.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`agent-wait:${input.wait.managerUserId}:${input.wait.peerId}`}))`);
    return (await waitHeld(input.wait, handle)) ? 'held' : null;
  }
  if ('case' in input) {
    const [c] = await handle
      .select({ status: agentCases.status, holdingDraftId: agentCases.holdingDraftId })
      .from(agentCases)
      .where(eq(agentCases.id, input.case.id))
      .for('update');
    if (!c || c.status !== 'open') return 'gone';
    if (c.holdingDraftId && (await caseHeldBy(c.holdingDraftId, handle))) return 'held';
    return null;
  }
  const [d] = await handle.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, input.draft.id)).for('update');
  if (!d || (d.status !== 'pending' && d.status !== 'editing')) return 'gone';
  return (await draftHeldBy(input.draft.id, handle)) ? 'held' : null;
}

/**
 * A case already has its line: the draft it points at sent it or is sending it (`holdingWent`), or is the chat's live
 * reply still waiting — that reply carries it as its last part, and a second line beside it would say the same twice.
 */
async function caseHeldBy(holdingDraftId: string, handle: Db | Tx = db): Promise<boolean> {
  const [d] = await handle.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, holdingDraftId));
  if (d && liveHolding(d.status)) return true;
  return holdingWent(holdingDraftId, handle);
}

/** A draft held for his ✏️ already has its holding line — one born for it whose row went or is going. */
async function draftHeldBy(draftId: string, handle: Db | Tx = db): Promise<boolean> {
  const rows = await handle.execute<{ held: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM agent_drafts h
       -- \`?\` first: the index is the few drafts that name one (0155 \`agent_drafts_holding_for_idx\`, review DATA-6).
       WHERE h.policy ? 'holdingFor' AND h.policy ->> 'holdingFor' = ${draftId} AND h.status = 'approved'
         AND EXISTS (
           SELECT 1 FROM agent_outbox o
            WHERE o.draft_id = h.id AND o.status IN (${sql.join(OUTBOX_GOING.map((s) => sql`${s}`), sql`, `)})
         )
    ) AS held`);
  return rows[0]?.held === true;
}

/**
 * «Ko‘rib chiqyapman» was already said in this silence: a waiting line of ours went out, or is on its way, after our
 * last answer. A second file of the same burst — or of the next one, before anything was answered — gets no second one.
 */
async function waitHeld(wait: HoldingWait, handle: Db | Tx = db): Promise<boolean> {
  const rows = await handle.execute<{ held: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM agent_outbox o
       WHERE o.manager_user_id = ${wait.managerUserId}::uuid AND o.peer_id = ${String(wait.peerId)}::bigint
         AND o.status IN (${sql.join(OUTBOX_GOING.map((s) => sql`${s}`), sql`, `)})
         AND o.draft_id IN (
           SELECT h.id FROM agent_drafts h
            WHERE h.manager_user_id = ${wait.managerUserId}::uuid AND h.peer_id = ${String(wait.peerId)}::bigint
              AND h.policy ? 'waitFor')
         AND NOT EXISTS (
           SELECT 1 FROM agent_outbox a
            WHERE a.manager_user_id = o.manager_user_id AND a.peer_id = o.peer_id AND a.status = 'sent'
              AND a.queued_at > o.queued_at AND coalesce(to_jsonb(a)->>'part_kind', 'prose') <> 'holding')
    ) AS held`);
  return rows[0]?.held === true;
}

/** The customer's newest line in the chat — the night rule's «he wrote just now» (send-step `releaseAt`). */
async function lastInboundAt(chat: { managerUserId: string; peerId: bigint }): Promise<Date | null> {
  const [row] = await db
    .select({ sentAt: tgMessages.sentAt })
    .from(tgMessages)
    .where(and(eq(tgMessages.managerUserId, chat.managerUserId), eq(tgMessages.peerId, chat.peerId), eq(tgMessages.direction, 'in')))
    .orderBy(desc(tgMessages.sentAt))
    .limit(1);
  return row?.sentAt ?? null;
}
