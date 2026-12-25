import { eq, sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { db } from '../../platform/db/client';
import { agentDrafts, agentOutbox } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { machineHands, seatAndHolder } from '../../platform/settings/agent-seat';
import { moveLeadByMachine, type MachineMoveResult } from '../crm/service';
import { CalcError } from '../calc/service';
import { recordOffer } from '../calc/workspace';
import { CALC_PRICE_REFUSAL_WORDS, calcPriceFor, newestReleasedOfferOn, statedCalcMarks, storedMarksOf, type CalcPriceMark } from './calc-price';
import { statesEstimate } from './auto-money';
import { agentFullP2Ready, agentTablesReady } from './config';
import { chatCalcChains } from './context';
import { storedEstimatesOf } from './estimate';
import { machineMayTouch } from './machine-owner';
import { estimateQuotes, noteCalcQuote, ownerPriceStep } from './quote-card';
import { OFFER_REFUSAL_WORDS, OFFER_WORDS, offerLocaleOf, offerSkipped, offerWritten, type OfferLine } from './offer-words';
import { queueOfferFile } from './offer-file';
import { OUTBOX_UNSETTLED, outboxPartColumns, partNoOf, parsePartKind, wordsOnly, wordsOnlySql, type OutboxPartRow } from './outbox-parts';
import type { AgentAfterSentJob } from './queues';
import type { AfterSentMark, DraftPolicyJson } from './types';

export { OFFER_REFUSAL_WORDS, OFFER_WORDS, offerLocaleOf };

/**
 * What a reply settles on the card once it REACHED the customer (SPEC-P2-v2 §2.4, §3.2) — the `agent.after_sent`
 * job, queued from the listener's `sent` branch alone (settle-hooks `onAgentReplySent`, the job's id = the outbox
 * row's id) and by the minute sweep's net (`queueMissedAfterSent`) for a sent row whose outcome was never recorded.
 *
 * Two steps, each idempotent, each run in the app's worker — never in the listener, never inside a transaction:
 *
 *  (a) THE OFFER (§2.4): a VED price the MACHINE quoted (`memory.calcPrices`, its own words — `final_body` NULL) is
 *      written as the card's offer through the one door that writes a client price onto a card (`recordOffer`):
 *      only while the account it spoke from IS the AI seat (K4), only on a card the machine may touch (K3), only
 *      while the price still stands as quoted (asked once more through `calcPriceFor`), with its `agent_offers` mark
 *      in the offer's own transaction (no commission is ever paid on it, §2.4a) and no second «offer» pushed to the
 *      holder's chat. Every «no» is said on the card in his words, never silent.
 *  (b) THE STAGE (§3.2): an allowed kind's reply on a LEAD chat moves the lead — «AI narx aytdi» when it quoted a
 *      price (`quotedBy`), else «AI birinchi javob berdi» — on the machine's own layer (`moveLeadByMachine`: forward
 *      only, open stages only, the holder's or nobody's lead, the row locked). The holder is the OUTBOX row's
 *      account (crm 1): `setAgentOwner` may have moved the config since the reply went.
 *
 * Since stage 1b a reply is a TURN of parts, one outbox row each (outbox-parts.ts), and the job still runs once per row
 * that went — so the two steps split (plan §4.1, STAGE-1B-1C.md): the offer is asked of each PROSE part on its own (it
 * reads the part's own words, `statedCalcMarks`; a holding line or a block states no price of the machine's), and the
 * stage ONCE per draft, by the run that finds the turn SETTLED (no part still waiting or in Telegram's hands,
 * `OUTBOX_UNSETTLED`), over the parts that WENT (`turnWent`): a turn that stopped part-way quoted only what a part the
 * customer HAS states (`turnQuotedBy`), and a turn none of whose prose parts went answered nothing (`no_answer` — a
 * holding line is not «AI birinchi javob berdi»). `policy.afterSent` records per step (`AfterSentMark.parts`, `.stage`).
 *
 * It does NOT ask `agentRunning`: it records a reply that already went, so a forced «off» has nothing to cancel
 * (crm 9). A refusal by either step's own rules completes the job and is never retried; only a database error
 * throws (the queue retries it, `AFTER_SENT_RETRY_LIMIT`). The last write is the draft's `policy.afterSent` — a part
 * it does not record, or a settled turn with no stage in it, is what the sweep's net re-queues.
 */

/** The kinds whose sent reply moves a lead (§3.2 crm 6) — an ALLOW-list: part 3's greeting moves nothing until named. */
export const AFTER_SENT_STAGE_KINDS = ['reply', 'price', 'hand_back'] as const;

/** Which stored fact made a sent reply a quote — the first that holds (§3.2's «quoted», one stored-facts predicate). */
export type QuotedBy = 'price' | 'offer' | 'calc' | 'estimate';

/**
 * «Quoted» — ONE predicate over what the draft STORED (the `draftOfferStands` shape): his 💵 (kind `price`), a reply
 * carrying a recorded offer, or the machine's own words quoting a VED price (`memory.calcPrices`) or a truck/avia
 * estimate (`memory.estimates`). His ✏️ text carries none of the machine's figures, so its stored memory is no quote.
 * A VED price ranks before an estimate: a reply holding both is a calc price (it moves even while a VED job is open).
 */
export function quotedBy(d: { kind: string; offerId: string | null; finalBody: string | null; policy: unknown }): QuotedBy | null {
  if (d.kind === 'price') return 'price';
  if (d.offerId !== null) return 'offer';
  if (d.finalBody !== null) return null;
  const memory = ((d.policy ?? {}) as Partial<DraftPolicyJson>).memory as { calcPrices?: unknown; estimates?: unknown } | undefined;
  if (Array.isArray(memory?.calcPrices) && memory.calcPrices.length > 0) return 'calc';
  if (Array.isArray(memory?.estimates) && memory.estimates.length > 0) return 'estimate';
  return null;
}

/** What of a turn WENT (stage 1b): whether every part did, and the words of the PROSE parts that did — the customer HAS those. */
export interface TurnWent {
  whole: boolean;
  prose: string[];
}

/** Read off a turn's rows, in part order — pure. A holding line and a block are no prose: they answer nothing. */
export function turnWent(rows: readonly { partNo: number; partKind: string; status: string; body: string }[]): TurnWent {
  const ordered = [...rows].sort((a, b) => a.partNo - b.partNo);
  return {
    whole: ordered.length > 0 && ordered.every((r) => r.status === 'sent'),
    prose: ordered.filter((r) => r.status === 'sent' && parsePartKind(r.partKind) === 'prose').map((r) => r.body),
  };
}

/**
 * «Quoted» for a TURN (stage 1b): what the draft stored (`quotedBy`) while every part went — the turn as written. When a
 * part ended unsent, the customer has only the parts that went: the machine's own figure counts only where one of THOSE
 * states it — a VED price by `statedCalcMarks` (the offer step's own reading), a truck/avia estimate by `statesEstimate`;
 * his 💵 and a recorded offer stand as stored. A stored figure that cannot be read back states nothing (the lead then
 * takes «AI birinchi javob berdi», and a later price still moves it on — never the other way round). Pure.
 */
export function turnQuotedBy(
  d: { kind: string; offerId: string | null; finalBody: string | null; policy: unknown },
  went: TurnWent,
): QuotedBy | null {
  const stored = quotedBy(d);
  if (went.whole || stored === null || stored === 'price' || stored === 'offer') return stored;
  const memory = ((d.policy ?? {}) as Partial<DraftPolicyJson>).memory as { calcPrices?: unknown; estimates?: unknown } | undefined;
  const marks = storedMarksOf(memory?.calcPrices);
  if (marks !== null && went.prose.some((body) => statedCalcMarks(body, marks).length > 0)) return 'calc';
  const estimates = storedEstimatesOf(memory?.estimates) ?? [];
  if (went.prose.some((body) => statesEstimate(body, estimates))) return 'estimate';
  return null;
}

export type StageAsk =
  | { want: 'ai_quoted' | 'ai_contacted' }
  | {
      want: null;
      /** `kind` — not an allowed kind; `client_chat` — no lead on the row (a won lead's client chat moves nothing);
       *  `no_answer` — no prose part of the turn went: a holding line or a block alone is no answer (stage 1b);
       *  `open_calc` — a truck estimate while a VED job is open sits on the job in progress (his §7 Q12 ⭐ a). */
      reason: 'kind' | 'client_chat' | 'no_answer' | 'open_calc';
    };

/** Which stage a sent reply asks for (§3.2) — pure; the mover then decides on the locked row. `answered`: a prose part went. */
export function stageAskOf(f: {
  kind: string;
  leadId: string | null;
  quoted: QuotedBy | null;
  openCalc: boolean;
  answered: boolean;
}): StageAsk {
  if (!(AFTER_SENT_STAGE_KINDS as readonly string[]).includes(f.kind)) return { want: null, reason: 'kind' };
  if (f.leadId === null) return { want: null, reason: 'client_chat' };
  if (!f.answered) return { want: null, reason: 'no_answer' };
  if (f.quoted === 'estimate' && f.openCalc) return { want: null, reason: 'open_calc' };
  return { want: f.quoted === null ? 'ai_contacted' : 'ai_quoted' };
}

/**
 * A stored `policy.afterSent` read back — undefined when there is none. A mark written before stage 1b carries no
 * `parts`: that reply was ONE row and its mark recorded all of it, and a truthy value of any other shape reads the same
 * way (complete) — never a second offer off a mark this code cannot read.
 */
export function markOf(raw: unknown): AfterSentMark | undefined {
  if (!raw) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) return { at: '', offer: [] };
  const r = raw as Record<string, unknown>;
  const mark: AfterSentMark = {
    at: typeof r.at === 'string' ? r.at : '',
    offer: Array.isArray(r.offer) ? r.offer.filter((line): line is string => typeof line === 'string') : [],
  };
  if (typeof r.stage === 'string') mark.stage = r.stage;
  if (Array.isArray(r.parts)) mark.parts = r.parts.filter((n): n is number => Number.isInteger(n));
  return mark;
}

/** What a mark already recorded for part `part`: its own `sent` (the offer step's run), and the turn's stage. Pure. */
export function markRecords(mark: AfterSentMark | undefined, part: number): { part: boolean; stage: boolean } {
  if (mark === undefined) return { part: false, stage: false };
  if (mark.parts === undefined) return { part: true, stage: true };
  return { part: mark.parts.includes(part), stage: mark.stage !== undefined };
}

/**
 * One run merged into the draft's mark — pure: its part added, its offer lines appended (a line already there is not
 * said twice: a second part stating the same price answers «yozildi» again), the stage written by the first run that
 * decided it and never rewritten. A mark from before stage 1b is complete and stays as it is.
 */
export function mergeMark(
  before: AfterSentMark | undefined,
  add: { at: string; part: number; offer: readonly string[]; stage: string | null },
): AfterSentMark {
  if (before !== undefined && before.parts === undefined) return before;
  const parts = [...new Set([...(before?.parts ?? []), add.part])].sort((a, b) => a - b);
  const offer = [...(before?.offer ?? [])];
  offer.push(...add.offer.filter((line) => !offer.includes(line)));
  const stage = before?.stage ?? add.stage ?? undefined;
  return { at: before?.at || add.at, offer, ...(stage === undefined ? {} : { stage }), parts };
}

type OutboxRow = OutboxPartRow;
type DraftRow = typeof agentDrafts.$inferSelect;

/** The request's card and its owners — what K3 asks of it (no amount is read here: law 4, calc-price alone). */
async function requestCard(
  requestId: string,
): Promise<{ entityType: 'deal' | 'lead'; entityId: string; leadOwner: string | null; dealOwner: string | null; seller: string | null } | null> {
  const rows = (await db.execute(sql`
    SELECT r.entity_type, r.entity_id::text AS entity_id, l.owner_id::text AS lead_owner, d.owner_id::text AS deal_owner,
           c.sales_manager_id::text AS seller
      FROM calc_requests r
      LEFT JOIN leads l ON r.entity_type = 'lead' AND l.id = r.entity_id
      LEFT JOIN deals d ON r.entity_type = 'deal' AND d.id = r.entity_id
      LEFT JOIN clients c ON c.id = d.client_id
     WHERE r.id = ${requestId}::uuid
  `)) as unknown as { entity_type: string; entity_id: string; lead_owner: string | null; deal_owner: string | null; seller: string | null }[];
  const row = [...rows][0];
  if (!row || (row.entity_type !== 'lead' && row.entity_type !== 'deal')) return null;
  return { entityType: row.entity_type, entityId: row.entity_id, leadOwner: row.lead_owner, dealOwner: row.deal_owner, seller: row.seller };
}

/** This reply's mark already written for this request — a retry of the job, never a second offer. Its client price. */
async function markedBefore(draftId: string, requestId: string): Promise<{ price: number; offerId: string } | null> {
  const rows = (await db.execute(sql`
    SELECT o.client_price_usd::text AS price, o.id::text AS id
      FROM agent_offers a
      JOIN calc_offers o ON o.id = a.offer_id
     WHERE a.draft_id = ${draftId}::uuid AND a.request_id = ${requestId}::uuid
     LIMIT 1
  `)) as unknown as { price: string; id: string }[];
  const row = [...rows][0];
  return row ? { price: Number(row.price), offerId: row.id } : null;
}

/**
 * The card already carries this very promise (fix pass 1, finding 3): the card's offer on the mark's anchor is the AI's
 * own, at this price — a later reply that says the same figure again is no new promise, and a second row would only list
 * it twice. Where a person's offer is the card's instead, the re-price below refuses it (`person_offer`, review crm 1):
 * the machine never writes an older figure of its own back over a price a person gave. The card's offer is ONE reading
 * with the price's own (calc-price `newestReleasedOfferOn`, fix pass 3): a seller's promise still waiting for approval is
 * no price on the card, and one approved after the AI's figure is the card's newest word. A read is a read: never a
 * refusal.
 */
async function sameOfferStands(m: CalcPriceMark): Promise<boolean> {
  const card = await newestReleasedOfferOn(m.anchor === 'seal' ? { versionId: m.anchorId } : { requestId: m.requestId });
  return card !== null && card.ai && Math.abs(card.price - m.total) < 0.005;
}

/** One mark written as the card's offer — or the words why not. Throws only what is no refusal (a database error). */
async function offerOne(o: OutboxRow, d: DraftRow, m: CalcPriceMark): Promise<OfferLine> {
  const before = await markedBefore(d.id, m.requestId);
  if (before !== null) return offerWritten(before.price, before.offerId);
  if (await sameOfferStands(m)) return offerWritten(m.total, null);
  const again = await calcPriceFor({ managerUserId: o.managerUserId, peerId: o.peerId, requestId: m.requestId });
  if (!again.ok) return offerSkipped(CALC_PRICE_REFUSAL_WORDS[again.reason]);
  const same = again.prices.find((p) => p.requestId === m.requestId && p.anchorId === m.anchorId && p.rule === m.rule && Math.abs(p.total - m.total) < 0.005);
  if (!same) return offerSkipped(OFFER_WORDS.moved);
  const card = await requestCard(m.requestId);
  if (!card) return offerSkipped(OFFER_REFUSAL_WORDS.not_found!);
  const hands = await machineHands(o.managerUserId);
  const mayTouch =
    card.entityType === 'lead'
      ? machineMayTouch({ kind: 'lead', ownerId: card.leadOwner }, hands)
      : machineMayTouch({ kind: 'deal', ownerId: card.dealOwner, clientSellerId: card.seller }, hands);
  if (!mayTouch) return offerSkipped(OFFER_WORDS.foreign);
  let offerId: string;
  try {
    const offer = await recordOffer(
      m.anchor === 'seal' ? { versionId: m.anchorId } : { requestId: m.requestId },
      {
        clientPriceUsd: m.total,
        locale: offerLocaleOf(d.language),
        // A machine never allows a price below the floor (law 4) — such a price is refused, never queued for approval.
        mayApprove: false,
        expect: { entityType: card.entityType, entityId: card.entityId },
        push: false,
        machine: { draftId: d.id },
      },
      // `offered_by` is the seat the reply left from (K4 — checked by the caller).
      { actorId: o.managerUserId },
    );
    offerId = offer.id;
  } catch (err) {
    if (err instanceof CalcError) return offerSkipped(OFFER_REFUSAL_WORDS[err.code] ?? OFFER_WORDS.failed);
    throw err;
  }
  return offerWritten(m.total, offerId);
}

/**
 * Step (a), the offer (§2.4). The lines its card shows — none when the reply quoted no VED price. A refusal that
 * holds for every price (his own text, the seat, the server one migration behind) is said once. Asked of ONE part —
 * `o` is the row that went, its body the words that part carried (stage 1b): a price stated in part 2 is written when
 * part 2 goes, never off part 1's job.
 */
export async function offerStep(o: OutboxRow, d: DraftRow): Promise<string[]> {
  const memory = ((d.policy ?? {}) as Partial<DraftPolicyJson>).memory as { calcPrices?: unknown } | undefined;
  const stored = storedMarksOf(memory?.calcPrices);
  if (stored === null) return [];
  // Only a price the words that WENT state (fix pass 1, finding 3) — the card's offer is the figure the customer read,
  // never one the run was merely offered. The run keeps only those already (`settleCalcPrices`); asked again here of the
  // outbox body itself, the one text that reached the customer.
  const marks = statedCalcMarks(o.body, stored);
  const all = await refusalForAll(o, d);
  // Every stated price is TOLD, whatever became of its card: the ledger has it either way (stage 4).
  if (all !== null) {
    for (const m of marks) await noteCalcQuote(o, d, m, offerSkipped(all));
    // His ✏️ words are said whatever they state: the figure on the card would not be the one the customer read (money 6).
    return d.finalBody !== null || marks.length > 0 ? [OFFER_WORDS.notWritten(all)] : [];
  }
  const lines: string[] = [];
  for (const m of marks) {
    const out = await offerOne(o, d, m);
    await noteCalcQuote(o, d, m, out);
    lines.push(out.line);
    // The card carries it, so its paper may follow (stage 4, P3) — never a reason to lose the price's own line.
    if (out.skip === null && out.offerId !== null) await queueOfferFile(o, d, out.offerId);
  }
  return lines;
}

/** The refusal that holds for every VED price of this reply, or null. */
async function refusalForAll(o: OutboxRow, d: DraftRow): Promise<string | null> {
  if (d.finalBody !== null) return OFFER_WORDS.ownText;
  if (!(await agentFullP2Ready())) return OFFER_WORDS.behind;
  // Only while the account the reply left from IS the AI seat AND still the holder (K4, hands 2): «never an offer a
  // person would be paid for», and never one written in the name of an account the AI no longer speaks from.
  const { seat, holder } = await seatAndHolder();
  if (seat === null) return OFFER_WORDS.noSeat;
  if (seat !== holder || holder !== o.managerUserId.toLowerCase()) return OFFER_WORDS.seatMoved;
  return null;
}

/**
 * Every price this part told the customer (stage 4): the VED's (`offerStep`), the price table's or a flight's, and his
 * 💵 — each a row in the ledger, each settled on its card or skipped with the reason. The VED's goes first: a card it
 * locked is then read as locked by the others.
 */
export async function quoteStep(o: OutboxRow, d: DraftRow): Promise<string[]> {
  return [...(await offerStep(o, d)), ...(await ownerPriceStep(o, d)), ...(await estimateQuotes(o, d))];
}

/**
 * Step (b), the stage (§3.2), once per TURN — asked by the run that finds it settled, over what of it went (`went`).
 * The outcome's code — for the record and the log, never printed to the customer.
 */
export async function stageStep(o: OutboxRow, d: DraftRow, went: TurnWent): Promise<string> {
  const quoted = turnQuotedBy(d, went);
  // The chain's own status (§1.7): any member open = a VED job in progress. Read only where it can matter.
  const openCalc =
    quoted === 'estimate' && o.leadId !== null ? (await chatCalcChains(o.managerUserId, o.peerId)).some((c) => c.status === 'open') : false;
  const ask = stageAskOf({ kind: d.kind, leadId: o.leadId, quoted, openCalc, answered: went.prose.length > 0 });
  if (ask.want === null) return ask.reason;
  let moved: MachineMoveResult = await moveLeadByMachine(o.leadId!, ask.want, { holderId: o.managerUserId });
  // A quote is also a reply: with «AI narx aytdi» left empty, the lead still takes «AI birinchi javob berdi».
  if (!moved.moved && moved.reason === 'not_configured' && ask.want === 'ai_quoted') {
    moved = await moveLeadByMachine(o.leadId!, 'ai_contacted', { holderId: o.managerUserId });
    return moved.moved ? 'moved:ai_contacted' : moved.reason;
  }
  return moved.moved ? `moved:${ask.want}` : moved.reason;
}

export type AfterSentOutcome =
  | { outcome: 'not_ready' | 'gone' | 'recorded_before' }
  | { outcome: 'not_sent'; status: string }
  /** `stage` null: this run did not decide it — a later part of the turn is still on its way, or a run before decided it. */
  | { outcome: 'done'; offer: string[]; stage: string | null };

const policyOf = (d: { policy: unknown }) => (d.policy ?? {}) as Partial<DraftPolicyJson>;

/**
 * The run's record merged into the draft's mark — the last write, in a short transaction of its own that locks the draft
 * row, so a mark another run wrote meanwhile is merged with and never written over. A merge into the policy, never a
 * rewrite of it.
 */
async function recordMark(draftId: string, add: { at: string; part: number; offer: readonly string[]; stage: string | null }): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ policy: agentDrafts.policy }).from(agentDrafts).where(eq(agentDrafts.id, draftId)).for('update');
    if (!row) return;
    const mark = mergeMark(markOf(policyOf(row).afterSent), add);
    await tx
      .update(agentDrafts)
      .set({ policy: sql`${agentDrafts.policy} || ${JSON.stringify({ afterSent: mark })}::jsonb` })
      .where(eq(agentDrafts.id, draftId));
  });
}

/**
 * The job (§2.4, §3.2). Re-reads the row: only a part that is `sent` acts. Its offer step runs once per part (a prose
 * part only); the turn's stage once, by the first run that finds the turn settled — the last part's own job, or, where
 * that part ended unsent and so queued none, the sweep's net (`queueMissedAfterSent`).
 */
export async function handleAfterSent(job: AgentAfterSentJob, now: () => Date = () => new Date()): Promise<AfterSentOutcome> {
  if (!(await agentTablesReady())) return { outcome: 'not_ready' };
  const [o] = await db.select(outboxPartColumns).from(agentOutbox).where(eq(agentOutbox.id, job.outboxId));
  if (!o) return { outcome: 'gone' };
  if (o.status !== 'sent') return { outcome: 'not_sent', status: o.status };
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, o.draftId));
  if (!d) return { outcome: 'gone' };
  const recorded = markRecords(markOf(policyOf(d).afterSent), o.partNo);
  if (recorded.part && recorded.stage) return { outcome: 'recorded_before' };
  // The offer's PDF is no message of the reply: it tells no price and answers nothing, so its own run only records it.
  if (o.partKind === 'file') {
    await recordMark(d.id, { at: now().toISOString(), part: o.partNo, offer: [], stage: null });
    return { outcome: 'done', offer: [], stage: null };
  }
  const rows = wordsOnly(await db.select(outboxPartColumns).from(agentOutbox).where(eq(agentOutbox.draftId, d.id)));
  const settled = !rows.some((r) => (OUTBOX_UNSETTLED as readonly string[]).includes(r.status));
  if (recorded.part && !settled) return { outcome: 'recorded_before' };
  const offer = recorded.part || parsePartKind(o.partKind) !== 'prose' ? [] : await quoteStep(o, d);
  const stage = recorded.stage || !settled ? null : await stageStep(o, d, turnWent(rows));
  await recordMark(d.id, { at: now().toISOString(), part: o.partNo, offer, stage });
  if (offer.length > 0) {
    const { refreshAgentCard } = await import('./card-io');
    await refreshAgentCard(d.id).catch((err: unknown) => logger.warn({ err, draftId: d.id }, '[agent] after-sent card not refreshed'));
  }
  return { outcome: 'done', offer, stage };
}

/** How far back the sweep's net looks, and how long it leaves the listener's own enqueue to land first. */
export const AFTER_SENT_NET = { horizonMs: 24 * 3_600_000, graceMs: 2 * 60_000, perSweep: 50 } as const;

/** The namespace of the stage job's id — `afterSentStageJobId`. Fixed for ever: a new value doubles a queued job. */
const STAGE_JOB_NS = '7d3a5c2e-0155-4b8e-9f1a-3c6e2d4b8a1f';

/**
 * The job id the net queues a turn's STAGE under — one per draft, never a part's own (the part's job, under the row's
 * id, may exist completed: pg-boss would refuse a second one under it and the stage would wait for its archive).
 */
export function afterSentStageJobId(draftId: string): string {
  return uuidv5(`${draftId}:after-sent-stage`, STAGE_JOB_NS);
}

/**
 * The sweep's NET (§2.4, the `queueMissedPrices` shape), two halves (stage 1b):
 *
 *  - a PART sent in the last day that the draft's mark does not record — the listener's enqueue lost (a blip, a
 *    listener built before this round) — is queued again under the SAME job id (its row's), so a job that exists
 *    (waiting, running, failed) is not doubled. A mark from before 1b records its one row;
 *  - a turn that SETTLED with no stage recorded — its last part ended unsent, so no job of its own ran after the parts
 *    that went — is queued under its stage job id (`afterSentStageJobId`) on its newest sent part, once that part is
 *    past the grace (its own job decides the stage when the turn was whole).
 *
 * `enqueue(outboxId, jobId)`. Returns how many it queued.
 */
export async function queueMissedAfterSent(
  now: Date,
  enqueue: (outboxId: string, jobId: string) => Promise<string | null>,
): Promise<number> {
  const horizon = new Date(now.getTime() - AFTER_SENT_NET.horizonMs).toISOString();
  const grace = new Date(now.getTime() - AFTER_SENT_NET.graceMs).toISOString();
  const parts = (await db.execute(sql`
    SELECT o.id::text AS id
      FROM agent_outbox o
      JOIN agent_drafts d ON d.id = o.draft_id
     WHERE o.status = 'sent'
       AND o.sent_at > ${horizon}::timestamptz
       AND o.sent_at <= ${grace}::timestamptz
       AND (NOT (d.policy ? 'afterSent')
            OR (jsonb_typeof(d.policy -> 'afterSent' -> 'parts') = 'array'
                AND NOT ((d.policy -> 'afterSent' -> 'parts') @> to_jsonb(${partNoOf('o')}))))
     ORDER BY o.sent_at
     LIMIT ${AFTER_SENT_NET.perSweep}
  `)) as unknown as { id: string }[];
  const unsettled = sql.join(
    OUTBOX_UNSETTLED.map((status) => sql`${status}`),
    sql`, `,
  );
  const stages = (await db.execute(sql`
    SELECT t.id, t.draft_id
      FROM (SELECT DISTINCT ON (o.draft_id) o.id::text AS id, o.draft_id::text AS draft_id, o.sent_at
              FROM agent_outbox o
              JOIN agent_drafts d ON d.id = o.draft_id
             WHERE o.status = 'sent' AND ${wordsOnlySql(sql.raw('o'))}
               AND o.sent_at > ${horizon}::timestamptz
               AND jsonb_typeof(d.policy -> 'afterSent' -> 'parts') = 'array'
               AND NOT ((d.policy -> 'afterSent') ? 'stage')
               AND NOT EXISTS (SELECT 1 FROM agent_outbox u WHERE u.draft_id = o.draft_id AND u.status IN (${unsettled}) AND ${wordsOnlySql(sql.raw('u'))})
             ORDER BY o.draft_id, o.sent_at DESC) t
     WHERE t.sent_at <= ${grace}::timestamptz
     ORDER BY t.sent_at
     LIMIT ${AFTER_SENT_NET.perSweep}
  `)) as unknown as { id: string; draft_id: string }[];
  let queued = 0;
  for (const r of parts) if ((await enqueue(r.id, r.id)) !== null) queued += 1;
  for (const r of stages) if ((await enqueue(r.id, afterSentStageJobId(r.draft_id))) !== null) queued += 1;
  return queued;
}
