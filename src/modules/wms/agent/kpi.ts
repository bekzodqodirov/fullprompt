import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { withoutJit } from '../../platform/db/no-jit';
import { logger } from '../../platform/logger';
import { agentSeatUserId, machineHands, seatUserIds } from '../../platform/settings/agent-seat';
import { addDays, tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { firstContactBySeller } from '../crm/analytics';
import { compareQuote, worthAlerting } from '../deals/deviation';
import { paidCargo } from '../finance/paid-cartons';
import type { CompanyMoneySight } from '../finance/scope';
import { aiSpend } from '../reports/ai-spend';
import { stampedCargo, type StampedCargo } from '../staff/cargo';
import { agentAutoReady, agentEngineReady, agentQuotesReady, agentToliq1aReady, readAgentConfig } from './config';
import { actionUses, among, at, filesRead, handedWork, toldPrices, type ActionUse, type FilesRead, type HandedWork, type Span, type ToldPrices } from './kpi-figures';

/**
 * The AI as an employee (stage 9 P1): what it did, what came of it, what was wrong and what it cost — over one period.
 *
 * Two people stand behind the numbers and they need not be the same. The CHATS are the agent's account
 * (`config.ownerUserId`, the `manager_user_id` of every chat, draft and case); the CARGO and the leads are the SEAT's
 * (`agent_seat_user_id`), because that is whose name a prixod is stamped with. A figure about cargo is read by the
 * reader a seller's own row is read by (`stampedCargo`), so the AI and a person can never be counted by two rules.
 * After a move to the reserve number both are SETS: every number the AI has worked on is one employee here.
 *
 * Every share and every median says how many it was made of, and is not a number at all under `MIN_N`: a week of nine
 * replies has no percent. A block that could not be read is `null` — said on the page, never a zero.
 */

/** Under this many, a share or a median is noise: the count is shown and the figure is not. */
export const MIN_N = 20;
/** A conversion between two steps of the funnel is said only from this many in the step it is measured from. */
export const FUNNEL_MIN_N = 30;
/** «Answered at once»: the first answer within two minutes. */
export const FAST_ANSWER_SEC = 120;

/** A figure and what it was made of; `value` is null while `n` is too small to mean anything. */
export interface Measured {
  n: number;
  value: number | null;
}

/** Pure: the one door a share or a median passes. `value` is a function, so a thin figure is never even worked out. */
export function measured(n: number, value: () => number, least: number = MIN_N): Measured {
  return { n, value: n >= least ? value() : null };
}

/** Pure: whole percent. */
const pct = (part: number, whole: number) => Math.round((part * 100) / whole);

/** Pure: the median of an unsorted list; the middle two are averaged. */
export function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** One chat on one Tashkent day. */
export interface ChatDay {
  /** The customer's lines that day. */
  inbound: number;
  /** Messages the AI's queue sent that day. */
  sent: number;
  /** A person of ours wrote there that day, or was asked a question about it. */
  person: boolean;
  /** Every reply that went that day was pressed by the machine itself. */
  machine: boolean;
  /** Seconds from the line the first reply answers to that reply; null when it answers nobody (a reminder). */
  waitSec: number | null;
}

export interface Conversations {
  /** Chat-days on which the customer wrote AND we answered. */
  n: number;
  /** …of them, the ones no person had a hand in. */
  alone: number;
  aloneShare: Measured;
}

/** Pure: a day on which only we wrote is a reminder, and a day on which only he wrote is no conversation yet. */
const isConversation = (day: ChatDay) => day.inbound > 0 && day.sent > 0;

export function conversationsOf(days: readonly ChatDay[]): Conversations {
  const held = days.filter(isConversation);
  const alone = held.filter((day) => day.machine && !day.person).length;
  return { n: held.length, alone, aloneShare: measured(held.length, () => pct(alone, held.length)) };
}

export interface FirstAnswer {
  /** Median minutes, one decimal. */
  medianMinutes: Measured;
  /** Percent answered within two minutes. */
  fast: Measured;
}

export function firstAnswerOf(days: readonly ChatDay[]): FirstAnswer {
  const waits = days.filter(isConversation).flatMap((day) => (day.waitSec === null ? [] : [day.waitSec]));
  return {
    medianMinutes: measured(waits.length, () => oneDecimal(medianOf(waits) / 60)),
    fast: measured(waits.length, () => pct(waits.filter((sec) => sec <= FAST_ANSWER_SEC).length, waits.length)),
  };
}

export interface AskedPeople {
  n: number;
  answered: number;
  /** Median minutes to a person's answer, one decimal. */
  answerMinutes: Measured;
}

/** Pure: `minutes` holds one entry per question, null while nobody has answered it. */
export function askedPeopleOf(minutes: readonly (number | null)[]): AskedPeople {
  const answered = minutes.flatMap((one) => (one === null ? [] : [one]));
  return { n: minutes.length, answered: answered.length, answerMinutes: measured(answered.length, () => oneDecimal(medianOf(answered))) };
}

export const FUNNEL_STEPS = ['lead', 'sized', 'quoted', 'code', 'cargo', 'paid'] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/** What is known of one lead of the period. */
export type FunnelLead = Record<Exclude<FunnelStep, 'lead'>, boolean>;

export interface Funnel {
  step: FunnelStep;
  n: number;
  /** Percent of the step before that came this far — from thirty in the step before. */
  fromPrevious: Measured | null;
}

/**
 * Pure: a lead stands at the FURTHEST step it is known to have reached, and has passed every step before it. A customer
 * whose cargo is in the warehouse was priced whether or not anybody wrote the price on the card, so a step can never
 * hold more than the one before it.
 */
export function funnelOf(leads: readonly FunnelLead[]): Funnel[] {
  const reached = leads.map((lead) => FUNNEL_STEPS.reduce((far, step, i) => (step === 'lead' || lead[step] ? i : far), 0));
  const counts = FUNNEL_STEPS.map((_, i) => reached.filter((at) => at >= i).length);
  return FUNNEL_STEPS.map((step, i) => {
    const before = i === 0 ? null : counts[i - 1]!;
    return { step, n: counts[i]!, fromPrevious: before === null ? null : measured(before, () => pct(counts[i]!, before), FUNNEL_MIN_N) };
  });
}

export interface QualityFacts {
  good: number;
  bad: number;
  unmarked: number;
  /** Calculations the AI submitted in the period, and how many the VED handed back. */
  calcs: number;
  calcsReturned: number;
  /** Deals whose cargo came in the period and could be held against its quote, and how many came out bigger. */
  compared: number;
  bigger: number;
}

export interface Quality extends QualityFacts {
  /** 👍 percent over the MARKED samples only — an unmarked one is counted apart, never as good. */
  goodShare: Measured;
}

export function qualityOf(facts: QualityFacts): Quality {
  const marked = facts.good + facts.bad;
  return { ...facts, goodShare: measured(marked, () => pct(facts.good, marked)) };
}

export interface CostFacts {
  calls: number;
  usd: number;
  /** Calls that could not be priced — never a silent zero. */
  unpriced: number;
}

export interface Cost extends CostFacts {
  /** Dollars per conversation. */
  perConversation: Measured;
  /** Leads of the seat won in the period: printed as «$ ÷ N», never divided into a price of a customer. */
  won: number;
}

export function costOf(facts: CostFacts, conversations: number, won: number): Cost {
  return {
    ...facts,
    perConversation: measured(conversations, () => Math.round((facts.usd / conversations) * 1000) / 1000),
    won,
  };
}

export interface CargoFigure {
  receipts: number;
  kg: number;
  m3: number;
}

export interface Results {
  ltl: CargoFigure;
  ftl: CargoFigure;
  /** Minutes to the first contact with a lead handed to the seat, the clock every seller is on. */
  firstContactMinutes: Measured;
}

/** The AI beside the median person — a line only where BOTH sides stand on twenty. */
export interface BesidePeople {
  people: number;
  /** Cubic metres of LTL received. */
  m3: { ai: number; people: number; sellers: number } | null;
  firstContactMinutes: { ai: number; people: number; sellers: number } | null;
}

export function besidePeopleOf(
  seat: { cargo: CargoFigure; contact: Measured },
  people: { cargo: readonly CargoFigure[]; contact: readonly Measured[] },
): BesidePeople {
  const cargo = people.cargo.filter((one) => one.receipts >= MIN_N);
  const contact = people.contact.flatMap((one) => (one.n >= MIN_N && one.value !== null ? [one.value] : []));
  return {
    people: Math.max(people.cargo.length, people.contact.length),
    m3:
      seat.cargo.receipts >= MIN_N && cargo.length > 0
        ? { ai: seat.cargo.m3, people: oneDecimal(medianOf(cargo.map((one) => one.m3))), sellers: cargo.length }
        : null,
    firstContactMinutes:
      seat.contact.value !== null && seat.contact.n >= MIN_N && contact.length > 0
        ? { ai: seat.contact.value, people: Math.round(medianOf(contact)), sellers: contact.length }
        : null,
  };
}

/** Everything of one period. `null` = could not be read, or cannot exist yet on this server; `seat` says who. */
export interface AgentKpi {
  /** Tashkent days, both ends inside. */
  from: string;
  to: string;
  /** The day the AI first spoke to a customer; null while it never has — then there is nothing to measure. */
  since: string | null;
  seatId: string | null;
  conversations: Conversations | null;
  firstAnswer: FirstAnswer | null;
  asked: AskedPeople | null;
  /** Null too while no seat is named: a lead and a prixod are the seat's. */
  funnel: Funnel[] | null;
  results: Results | null;
  beside: BesidePeople | null;
  quality: Quality | null;
  /**
   * What the later stages gave it (kpi-figures.ts). A key is absent where this server does not keep it yet — and in
   * every weekly report stored before the figure existed.
   */
  told?: ToldPrices | null;
  files?: FilesRead | null;
  handed?: HandedWork | null;
  uses?: ActionUse[] | null;
  /** The KEY is absent without the company's money sight — not a null, not a masked figure. */
  cost?: Cost | null;
}

/** The first day the machine's queue put anything into a customer's chat. */
async function firstSpokeOn(holders: readonly string[]): Promise<string | null> {
  const [row] = await db.execute<{ ms: number | null }>(sql`
    SELECT (extract(epoch FROM min(sent_at)) * 1000)::float8 AS ms
      FROM agent_outbox WHERE manager_user_id IN ${among(holders)} AND status = 'sent'`);
  return row?.ms == null ? null : tashkentDay(new Date(Number(row.ms)));
}

/**
 * One row per chat and Tashkent day the machine sent something on. The wait is measured to the day's first message from
 * the OLDEST customer line nobody of ours had written after — a second answer in an afternoon is not eight hours late
 * because the customer first wrote in the morning. Telegram's own message numbers order the chat: its clock is in whole
 * seconds, so by time the echo of a reply can stand before the reply itself.
 */
async function chatDays(holders: readonly string[], span: Span): Promise<ChatDay[]> {
  const [autoReady, engineReady] = await Promise.all([agentAutoReady(), agentEngineReady()]);
  const machine = autoReady
    ? sql`bool_and(EXISTS (SELECT 1 FROM agent_auto_verdicts v WHERE v.draft_id = o.draft_id AND v.state = 'pressed'))`
    : sql`false`;
  const asked = engineReady
    ? sql`OR EXISTS (SELECT 1 FROM agent_cases c
             WHERE c.manager_user_id = d.manager_user_id AND c.peer_id = d.peer_id AND c.asked_at >= d.since AND c.asked_at < d.until)`
    : sql``;
  const rows = await db.execute<{ inbound: number; sent: number; person: boolean; machine: boolean; wait_sec: number | null }>(sql`
    WITH d AS (
      SELECT o.manager_user_id, o.peer_id,
             (o.sent_at AT TIME ZONE 'Asia/Tashkent')::date::timestamp AT TIME ZONE 'Asia/Tashkent' AS since,
             ((o.sent_at AT TIME ZONE 'Asia/Tashkent')::date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent' AS until,
             count(*)::int AS sent,
             ${machine} AS machine,
             min(o.sent_at) AS first_at,
             min(o.tg_message_id) AS first_tg
        FROM agent_outbox o
       WHERE o.manager_user_id IN ${among(holders)} AND o.status = 'sent'
         AND o.sent_at >= ${at(span.from)} AND o.sent_at < ${at(span.to)}
       GROUP BY 1, 2, 3, 4
    )
    SELECT d.sent, d.machine, said.inbound,
           (said.person ${asked}) AS person,
           (SELECT extract(epoch FROM greatest(interval '0', d.first_at - min(q.sent_at)))::float8
              FROM tg_messages q
             WHERE q.manager_user_id = d.manager_user_id AND q.peer_id = d.peer_id AND q.direction = 'in'
               AND q.tg_message_id < d.first_tg
               AND q.tg_message_id > greatest(
                 coalesce((SELECT max(p.tg_message_id) FROM tg_messages p
                            WHERE p.manager_user_id = d.manager_user_id AND p.peer_id = d.peer_id AND p.direction = 'out'
                              AND p.tg_message_id < d.first_tg), 0),
                 coalesce((SELECT max(p.tg_message_id) FROM agent_outbox p
                            WHERE p.manager_user_id = d.manager_user_id AND p.peer_id = d.peer_id
                              AND p.tg_message_id < d.first_tg), 0))) AS wait_sec
      FROM d
      CROSS JOIN LATERAL (
        SELECT (count(*) FILTER (WHERE m.direction = 'in'))::int AS inbound,
               coalesce(bool_or(
                 m.direction = 'out'
                 AND NOT EXISTS (SELECT 1 FROM agent_outbox po
                                  WHERE po.manager_user_id = m.manager_user_id AND po.peer_id = m.peer_id
                                    AND po.tg_message_id = m.tg_message_id)
                 AND NOT EXISTS (SELECT 1 FROM tg_message_flags pf
                                  WHERE pf.message_id = m.id AND (pf.deleted_at IS NOT NULL OR pf.auto_sent))), false) AS person
          FROM tg_messages m
         WHERE m.manager_user_id = d.manager_user_id AND m.peer_id = d.peer_id
           AND m.sent_at >= d.since AND m.sent_at < d.until
      ) said`);
  return [...rows].map((row) => ({
    inbound: Number(row.inbound),
    sent: Number(row.sent),
    person: row.person === true,
    machine: row.machine === true,
    waitSec: row.wait_sec === null ? null : Number(row.wait_sec),
  }));
}

async function askedPeople(holders: readonly string[], span: Span): Promise<AskedPeople | null> {
  if (!(await agentEngineReady())) return null;
  const rows = await db.execute<{ minutes: number | null }>(sql`
    SELECT (extract(epoch FROM answered_at - asked_at) / 60)::float8 AS minutes
      FROM agent_cases
     WHERE manager_user_id IN ${among(holders)} AND asked_at >= ${at(span.from)} AND asked_at < ${at(span.to)}`);
  return askedPeopleOf([...rows].map((row) => (row.minutes === null ? null : Number(row.minutes))));
}

/**
 * The seat's leads born in the period, and how far each has come BY NOW. The price is the card's, or the figure a reply
 * that REACHED the customer named; the prixod is the customer's first one after the lead; paid is the paid rule's own
 * answer (`paidCargo`) about every carton of it.
 */
async function funnel(seats: readonly string[], holders: readonly string[], span: Span): Promise<Funnel[]> {
  // The ledger of told prices, where the server has it: a price a person approved in his own words is told too.
  const ledger = (await agentQuotesReady())
    ? sql`EXISTS (SELECT 1 FROM agent_quotes q WHERE q.entity_type = 'lead' AND q.entity_id = l.id AND q.manager_user_id IN ${among(holders)})`
    : sql`false`;
  const rows = [
    ...(await db.execute<{ sized: boolean; quoted: boolean; code: boolean; receipt_id: string | null }>(sql`
      SELECT (l.quoted_volume_m3 IS NOT NULL AND l.quoted_weight_kg IS NOT NULL)
               OR EXISTS (SELECT 1 FROM calc_requests cr
                           WHERE cr.entity_type = 'lead' AND cr.entity_id = l.id
                             AND cr.volume_m3 IS NOT NULL AND cr.weight_kg IS NOT NULL) AS sized,
             l.quoted_amount IS NOT NULL OR ${ledger}
               OR EXISTS (SELECT 1 FROM agent_drafts d
                           WHERE d.lead_id = l.id AND d.manager_user_id IN ${among(holders)}
                             AND jsonb_typeof(d.policy->'memory'->'estimates') = 'array'
                             AND d.policy->'memory'->'estimates' <> '[]'::jsonb
                             AND EXISTS (SELECT 1 FROM agent_outbox o WHERE o.draft_id = d.id AND o.status = 'sent')) AS quoted,
             l.client_id IS NOT NULL AS code,
             first.id::text AS receipt_id
        FROM leads l
        LEFT JOIN LATERAL (
          SELECT r.id FROM receipts r
           WHERE r.client_id = l.client_id AND r.status = 'confirmed' AND r.received_at >= l.created_at
           ORDER BY r.received_at, r.id LIMIT 1
        ) first ON true
       WHERE l.owner_id IN ${among(seats)} AND l.created_at >= ${at(span.from)} AND l.created_at < ${at(span.to)}`)),
  ];
  const receiptIds = [...new Set(rows.flatMap((row) => (row.receipt_id ? [row.receipt_id] : [])))];
  const paid = new Map<string, boolean>();
  if (receiptIds.length > 0) {
    const { cartons } = await withoutJit((exec) => paidCargo(exec, { kind: 'receipts', receiptIds }, { elsewhere: false }), {
      deadlineMs: 6_000,
    });
    for (const carton of cartons) paid.set(carton.receiptId, (paid.get(carton.receiptId) ?? true) && carton.paid);
  }
  return funnelOf(
    rows.map((row) => ({
      sized: row.sized,
      quoted: row.quoted,
      code: row.code,
      cargo: row.receipt_id !== null,
      paid: row.receipt_id !== null && paid.get(row.receipt_id) === true,
    })),
  );
}

const figureOf = (row: StampedCargo): CargoFigure => ({ receipts: row.receipts, kg: row.kg, m3: row.m3 });

/** Several numbers' cargo as one employee's; the reader's own rounding (kg 2, m³ 3) kept over the sum. */
export function cargoOf(rows: readonly StampedCargo[], ids: readonly string[]): CargoFigure {
  const own = rows.filter((row) => row.sellerId !== null && ids.includes(row.sellerId));
  const sum = (of: (row: StampedCargo) => number, scale: number) => Math.round(own.reduce((total, row) => total + of(row), 0) * scale) / scale;
  return { receipts: sum((row) => row.receipts, 1), kg: sum((row) => row.kg, 100), m3: sum((row) => row.m3, 1000) };
}

async function resultsAndPeople(seats: readonly string[], span: Span): Promise<{ results: Results; beside: BesidePeople }> {
  const [ltl, ftl, contacts] = await Promise.all([
    stampedCargo(db, span, { kind: 'all' }, 'ltl'),
    stampedCargo(db, span, { kind: 'all' }, 'ftl'),
    firstContactBySeller(span, {}, new Date(), seats),
  ]);
  const contactOf = (one: { medianMinutes: number | null; measured: number } | undefined): Measured =>
    measured(one?.measured ?? 0, () => one!.medianMinutes ?? 0);
  const own = cargoOf(ltl, seats);
  const firstContactMinutes = contactOf(contacts.get(seats[0]!));
  return {
    results: { ltl: own, ftl: cargoOf(ftl, seats), firstContactMinutes },
    beside: besidePeopleOf(
      { cargo: own, contact: firstContactMinutes },
      {
        cargo: ltl.filter((row) => row.sellerId === null || !seats.includes(row.sellerId)).map(figureOf),
        contact: [...contacts].flatMap(([id, one]) => (id === null || seats.includes(id) ? [] : [contactOf(one)])),
      },
    ),
  };
}

async function quality(holders: readonly string[], seats: readonly string[], span: Span, from: string, to: string): Promise<Quality> {
  const samples = (await agentToliq1aReady())
    ? await db.execute<{ good: number; bad: number; unmarked: number }>(sql`
        SELECT (count(*) FILTER (WHERE s.mark = 'good'))::int AS good,
               (count(*) FILTER (WHERE s.mark = 'bad' OR (s.mark IS NULL AND v.feedback = 'bad')))::int AS bad,
               (count(*) FILTER (WHERE s.mark IS NULL AND v.feedback IS DISTINCT FROM 'bad'))::int AS unmarked
          FROM agent_samples s
          LEFT JOIN agent_auto_verdicts v ON v.draft_id = s.draft_id
         WHERE s.manager_user_id IN ${among(holders)} AND s.day BETWEEN ${from}::date AND ${to}::date`)
    : [];
  const [calcs] = await db.execute<{ n: number; returned: number }>(sql`
    SELECT count(*)::int AS n, (count(*) FILTER (WHERE cr.completed_via = 'returned'))::int AS returned
      FROM agent_calc_links l JOIN calc_requests cr ON cr.id = l.request_id
     WHERE l.manager_user_id IN ${among(holders)} AND cr.requested_at >= ${at(span.from)} AND cr.requested_at < ${at(span.to)}`);
  const deviations = seats.length > 0 ? await deviationsOf(seats, span) : { compared: 0, bigger: 0 };
  const row = [...samples][0];
  return qualityOf({
    good: Number(row?.good ?? 0),
    bad: Number(row?.bad ?? 0),
    unmarked: Number(row?.unmarked ?? 0),
    calcs: Number(calcs?.n ?? 0),
    calcsReturned: Number(calcs?.returned ?? 0),
    ...deviations,
  });
}

/** The seat's deals whose cargo came in the period, held against their quote by the deal card's own rule. */
async function deviationsOf(seats: readonly string[], span: Span): Promise<{ compared: number; bigger: number }> {
  const { dealRealitiesFor, deviationThreshold } = await import('../deals/service');
  const deals = [
    ...(await db.execute<{ id: string; m3: string | null; kg: string | null }>(sql`
      SELECT d.id::text AS id, d.quoted_volume_m3 AS m3, d.quoted_weight_kg AS kg
        FROM deals d
       WHERE EXISTS (SELECT 1 FROM receipts r
                      WHERE r.deal_id = d.id AND r.sales_manager_id IN ${among(seats)} AND r.status = 'confirmed'
                        AND r.received_at >= ${at(span.from)} AND r.received_at < ${at(span.to)})`)),
  ];
  const [threshold, realities] = await Promise.all([deviationThreshold(), dealRealitiesFor(deals.map((deal) => deal.id))]);
  const judged = deals.flatMap((deal) => {
    const reality = realities.get(deal.id);
    if (!reality) return [];
    const quote = { volumeM3: deal.m3 === null ? null : Number(deal.m3), weightKg: deal.kg === null ? null : Number(deal.kg), amount: null };
    const deviation = compareQuote(quote, reality, threshold);
    return deviation.incomparable ? [] : [worthAlerting(deviation)];
  });
  return { compared: judged.length, bigger: judged.filter(Boolean).length };
}

async function cost(seats: readonly string[], span: Span, conversations: number): Promise<Cost | null> {
  const [spend, [won]] = await Promise.all([
    aiSpend(span.from, span.to),
    seats.length > 0
      ? db.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM leads l JOIN lead_stages s ON s.id = l.stage_id
           WHERE l.owner_id IN ${among(seats)} AND s.kind = 'won' AND l.closed_at >= ${at(span.from)} AND l.closed_at < ${at(span.to)}`)
      : Promise.resolve([{ n: 0 }]),
  ]);
  if (spend.unread.includes('agent')) return null;
  return costOf(spend.agent, conversations, Number(won?.n ?? 0));
}

/** One block that cannot be read says so on its own; the others still stand. */
async function soft<T>(what: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    logger.error({ err, what }, '[agent] a figure of the AI could not be read');
    return null;
  }
}

async function readKpi(period: { dan: string; gacha: string }, withMoney: boolean): Promise<AgentKpi> {
  const [config, seatId] = await Promise.all([readAgentConfig(), agentSeatUserId()]);
  const holderId = config?.ownerUserId ?? null;
  // An employee who changed numbers is still one: the retired seats' chats, leads and cargo are counted with this one's.
  const [holders, seats] = await Promise.all([holderId ? machineHands(holderId) : [], seatId ? seatUserIds() : []]);
  const since = holders.length > 0 ? await firstSpokeOn(holders) : null;
  const empty: AgentKpi = {
    from: period.dan,
    to: period.gacha,
    since,
    seatId,
    conversations: null,
    firstAnswer: null,
    asked: null,
    funnel: null,
    results: null,
    beside: null,
    quality: null,
  };
  // Nothing before its first word is the AI's: the seat may have been a person's before it.
  const from = since && since > period.dan ? since : period.dan;
  if (!holderId || !since || from > period.gacha) return empty;
  const span: Span = { from: tashkentDayStart(from), to: tashkentDayStart(addDays(period.gacha, 1)) };
  const [days, asked, steps, cargo, quals, told, files, handed, uses] = await Promise.all([
    soft('chats', () => chatDays(holders, span)),
    soft('cases', () => askedPeople(holders, span)),
    seatId ? soft('funnel', () => funnel(seats, holders, span)) : null,
    seatId ? soft('cargo', () => resultsAndPeople(seats, span)) : null,
    soft('quality', () => quality(holders, seats, span, from, period.gacha)),
    soft('told', () => toldPrices(holders, span)),
    soft('files', () => filesRead(holders, span)),
    soft('handed', () => handedWork(holders, span)),
    soft('uses', () => actionUses(holders, span)),
  ]);
  const conversations = days && conversationsOf(days);
  return {
    ...empty,
    from,
    conversations,
    firstAnswer: days && firstAnswerOf(days),
    asked,
    funnel: steps,
    results: cargo?.results ?? null,
    beside: cargo?.beside ?? null,
    quality: quals,
    told,
    files,
    handed,
    uses,
    ...(withMoney ? { cost: conversations ? await soft('cost', () => cost(seats, span, conversations.n)) : null } : {}),
  };
}

/** The page's read. Without the sight the cost is not read at all, and the answer has no such key. */
export function agentKpi(period: { dan: string; gacha: string }, sight: CompanyMoneySight | null): Promise<AgentKpi> {
  return readKpi(period, sight !== null);
}

/** The weekly report's read: the facts are built once and STORED whole; who sees the cost is asked per reader there. */
export function agentKpiForReport(period: { dan: string; gacha: string }): Promise<AgentKpi> {
  return readKpi(period, true);
}

/** What a reader without the company's money is handed of stored facts: the same facts with no cost key. */
export function withoutMoney(kpi: AgentKpi): AgentKpi {
  const rest = { ...kpi };
  delete rest.cost;
  return rest;
}
