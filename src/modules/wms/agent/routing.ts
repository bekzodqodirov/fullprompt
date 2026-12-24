import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Tx } from '../../platform/db/client';
import { agentCaseRoutes, agentCases, boxes, calcRequests, receiptLots, receipts, roles, userRoles, users, userWarehouses } from '../../platform/db/schema';
import { reachOf } from '../../platform/notifications/staff';
import { readAgentCaseOpenCap, readAgentRouting, readAgentWorkTime, type AgentWorkTime } from '../../platform/settings/service';
import { canLogInSql } from '../../platform/users/login';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { ISSUABLE_STATUSES } from '../issue/shelf';
import { complaintIn } from './complaint';
import { agentInboxReady } from './config';
import type { ChatIdentity } from './context';
import { designatedRows, designation, topicSpec, type AgentTopic, type TopicRoute } from './designations';
import { namesMoney } from './numbers';
import { openRouteCounts, type NewRoute, type RouteStep } from './routes';
import { seatSpeakers } from './speakers';
import { nextWorkMoment } from './work-clock';

/**
 * WHOM a question of the machine goes to, and WHEN he may be called (stage 3a §4.1) — the only file that reads the
 * designations to address a case. `routePlan` is pure: every fact it judges is read by `routeFacts` first, on the pool,
 * BEFORE the transaction that opens the case (#714). The one choice left to the transaction is the calculators' turn
 * (`nextCaseAssigneeInTx`), because two questions landing together must see each other's.
 *
 * CODE OUTRANKS THE MODEL'S LABEL, in the order of `routePlan`'s own steps. `agent_routing = 'pair'` (as shipped) or a
 * server one migration behind → step 0: 1b's case to the pair, and not one rule below is asked.
 */

/**
 * What the model may say the question is about. `other`, and anything unread, is the head's; so is `complaint` — not a
 * topic of its own but the model's word that the customer is angry (judged L3: the closed list of `complaintIn` misses
 * a complaint worded another way, and the label of the REPLY is known only after the question has already gone).
 */
export const ROUTE_LABELS = ['customs', 'logistics', 'money', 'warehouse', 'card_number', 'complaint', 'other'] as const;
/** Never offered to the model as a label: only its own tool (`payment_claim`, `debt_request`) opens a case under one. */
export const TOOL_LABELS = ['payment_claims', 'debt_request'] as const;
export type RouteLabel = (typeof ROUTE_LABELS)[number] | (typeof TOOL_LABELS)[number];

export function topicOfLabel(raw: unknown): AgentTopic {
  return ([...ROUTE_LABELS, ...TOOL_LABELS] as unknown[]).includes(raw) && raw !== 'other' && raw !== 'complaint'
    ? (raw as Exclude<RouteLabel, 'other' | 'complaint'>)
    : 'supervisor';
}

/**
 * Does the question ask about THIS customer's own cargo or money — «yuki yetib keldimi», «to'lovi tushdimi», «qarzi
 * qancha»? The topic is the model's label, and a label «other» took such a question past the proof (judged L1). Read
 * over the model's OWN sentence — and over a colleague's ANSWER, which says «-ingiz» («Pulingiz tushdi»), often in
 * Cyrillic or Russian; a method of paying, a price or a warehouse's hours is nobody's own and is not here. A miss tells a
 * stranger about somebody's money; a false hit in an unproven chat hands one answer to the pair.
 */
const OWN_STATE = new RegExp(
  [
    // Uzbek, Latin: his cargo and where it is; a cargo that HAS come; his money and whether it came; his debt.
    "(?<!\\p{L})(?:yuk|cargo)(?:im|imiz|i|lari|larim|ingiz|laringiz)(?!\\p{L}).{0,60}?(?:qayer|qani|kel|yet|tayyor|chiq|holat|qachon|ombor|yo['‘’ʻ`]?lda)",
    "(?<!\\p{L})yuk(?:lar)?\\s+(?:\\p{L}+\\s+){0,2}?(?:kel(?:di|gan)|yet(?:di|gan)|chiq(?:di|gan)|tayyor)(?:mi)?(?!\\p{L})",
    "(?<!\\p{L})(?:pul|to['‘’ʻ`]?lov)(?:im|imiz|i|lari|ingiz)?(?:ni)?(?!\\p{L}).{0,40}?(?:tush(?:di|gan|ma)|kel(?:di|gan|ma)|o['‘’ʻ`]?t(?:di|gan)|yet(?:di|gan|ma)|qabul\\s+qilin(?:di|gan|ma)|ol(?:dik|ganmiz|madik))",
    "(?<!\\p{L})(?:qarz|balans)(?:im|imiz|i|lari|ingiz)?(?!\\p{L})",
    // Uzbek, Cyrillic.
    "(?<!\\p{L})юк(?:им|имиз|и|лари|ларим|ингиз|ларингиз)(?!\\p{L}).{0,60}?(?:қаер|каер|қани|кани|кел|ет|тайёр|чиқ|чик|ҳолат|қачон|качон|омбор|йўлда)",
    "(?<!\\p{L})юк(?:лар)?\\s+(?:\\p{L}+\\s+){0,2}?(?:кел(?:ди|ган)|ет(?:ди|ган)|чи[қк](?:ди|ган|қан|кан)|тайёр)(?:ми)?(?!\\p{L})",
    "(?<!\\p{L})(?:пул|т[ўу]лов)(?:им|имиз|и|лари|ингиз)?(?:ни)?(?!\\p{L}).{0,40}?(?:туш(?:ди|ган|ма)|кел(?:ди|ган|ма)|[ўу]т(?:ди|ган)|ет(?:ди|ган|ма)|[қк]абул\\s+[қк]илин|ол(?:дик|ганмиз|мадик))",
    "(?<!\\p{L})[қк]арз(?:им|имиз|и|лари|ингиз)?(?!\\p{L})",
    // Russian.
    "(?<!\\p{L})(?:мой|моего|его|их|наш|ваш|вашего)\\s+груз",
    "(?<!\\p{L})груз\\s+(?:\\p{L}+\\s+){0,2}?(?:приш[её]л|при(?:был|ехал)|готов|на\\s+складе|в\\s+пути)(?!\\p{L})",
    "(?<!\\p{L})(?:оплат|плат[её]ж|деньги).{0,30}?(?:дош|поступ|приш|получен[аоы]?(?!\\p{L})|получили)",
    "(?<!\\p{L})(?:долг|баланс)(?!\\p{L})",
    // English.
    "(?<!\\p{L})(?:my|your|his|her|their)\\s+(?:cargo|goods|shipment)(?!\\p{L}).{0,40}?(?:where|arriv|ready|came|warehouse|on\\s+the\\s+way)",
    "(?<!\\p{L})where\\s+(?:is|are)\\s+(?:my|his|her|their)\\s+(?:cargo|goods|shipment)",
    "(?<!\\p{L})(?:receiv|got)\\p{L}*\\s+(?:my|your|his|her|their)\\s+(?:payment|money)|(?:payment|money)\\s+(?:has\\s+|was\\s+|is\\s+)?(?:arriv|receiv|came)",
  ].join('|'),
  'iu',
);

export function asksOwnState(question: string): boolean {
  return OWN_STATE.test(question);
}

/** What a price, a tariff or a discount is called: whoever is asked for one, only the head may name it. */
const PRICE_ASKED =
  /(?<!\p{L})(?:narx|нарх|tarif|тариф|yo['‘’ʻ`]?lkira|йўлкира|chegirma|чегирма|skidka|скидк|arzon|арзон|цен[аеуыо]|стоим|дешевл|стоит|price|discount|rate|qancha\s+(?:turadi|bo['‘’ʻ`]?ladi)|kub(?:i)?ga|kilo(?:si)?ga|per\s+(?:kg|cbm|m3))|价格|价钱|报价|优惠|多少钱/iu;
/** What a payment is called — the cashiers' own work, which `namesMoney` reads as money like any price. */
const PAYMENT_NAMED =
  /(?<!\p{L})(?:to['‘’ʻ`]?l[aoi]|тўл[аои]|pul|пул|qarz|қарз|balans|баланс|karta|карт|hisob\s*raqam|o['‘’ʻ`]?tkaz|ўтказ|оплат|плат[её]ж|деньг|долг|перев[её]?[лд]|payment|paid|transfer|debt|balance)|付款|转账|欠/iu;

/**
 * Is this a question about a PRICE — which goes to the head whatever its label? Money named anywhere is one, except
 * under the cashiers' two topics when it is a PAYMENT that is named: «to'lovi tushdimi», «500 dollar o'tkazdim, keldimi»
 * name money as surely as «narxi qancha», and sending them to the head too would leave the cashiers with no question
 * they are ever asked (the plan's §4.1 reads the two alike; its own §7 asks the cashiers).
 */
export function asksPrice(topic: AgentTopic, question: string): boolean {
  // A cheque and a request for credit name a sum by nature, and neither asks what anything costs.
  if (topic === 'payment_claims' || topic === 'debt_request') return false;
  if (topic !== 'money' && topic !== 'card_number') return namesMoney(question);
  return PRICE_ASKED.test(question) || (namesMoney(question) && !PAYMENT_NAMED.test(question));
}

/**
 * Does a colleague's answer speak of THIS customer's cargo or money (judged L4)? By the question's topic, and by the
 * words of the question and of the answer: a question filed under another label («yukim qani?» as customs) is answered
 * all the same. Such an answer never goes to a chat nobody proved — «Pulingiz tushdi» holds no figure for a rule to see.
 */
export function speaksOfTheirs(topic: AgentTopic, question: string, answer: string): boolean {
  return topicSpec(topic).proof === 'cargo' || asksOwnState(question) || asksOwnState(answer);
}

export interface RoutePerson {
  userId: string;
  rank: number;
  /** Open cases he already holds a place in. */
  openRoutes: number;
  /** False: no linked staff chat — a card to him is a card nobody reads. */
  reachable: boolean;
  /** One of his warehouses holds this customer's cargo ready to hand out (asked for `warehouse` alone). */
  holdsReady: boolean;
  /** His role is tied to his own warehouses (`roles.warehouse_scoped`): another warehouse's cargo is not his to be told of. */
  scoped: boolean;
}

/** The people a topic could go to, and the clock — everything `peopleFor` judges (a hand-over, P3, asks it directly). */
export interface PeopleFacts {
  route: TopicRoute;
  /** The topic's own people (or the calculators'), those who can log in. Empty: nobody is designated. */
  people: readonly RoutePerson[];
  /** Whoever already calculates this chat's open request: a customs question about it is about HIS job. */
  calcAssignee: RoutePerson | null;
  /** The pair, head first — never empty in the seat's account, empty in a person's own. */
  pair: readonly string[];
  cap: number;
  /** `warehouse`: the question is about cargo standing somewhere, so the place decides before the rank does. */
  nearOnly: boolean;
  now: Date;
  work: AgentWorkTime;
}

export interface RouteFacts extends PeopleFacts {
  /** `agent_routing = 'topics'` AND 0165 is here. */
  on: boolean;
  topic: AgentTopic;
  question: string;
  /** The customer is complaining, in his own words (`complaintIn`) — whatever was asked. */
  complaint: boolean;
  /** The seller whose customer this is, when it is not the machine's own (P4 `colleagueOf`). */
  colleague: RoutePerson | null;
  /** The chat itself proves who the customer is (`ChatIdentity.cargoAllowed`). */
  cargoAllowed: boolean;
  /** Who already holds an open question of each topic in this chat (judged P1-3): a second one is the same person's. */
  holding: ReadonlyMap<string, readonly RoutePerson[]>;
}

export type RoutePlan =
  /** 1b's case: no route rows, the pair's card, the pair's clock. */
  | { kind: 'pair'; caseKind: 'question' | 'complaint'; topic: AgentTopic; allSkipped: boolean }
  /** Route rows. `rota` non-null: exactly ONE of `first` is called, chosen inside the transaction. */
  | { kind: 'routes'; topic: AgentTopic; step: RouteStep; first: NewRoute[]; rota: string[] | null; climbTo: string[] }
  /** No case at all: the tool's answer to the model. */
  | { kind: 'refused'; reason: 'identity'; words: string };

/** Is a NEW question sent to colleagues by its topic? The setting gates creation alone — what was sent lives by its rows. */
export async function askByTopic(): Promise<boolean> {
  return (await agentInboxReady()) && (await readAgentRouting()) !== 'pair';
}

export const IDENTITY_WORDS =
  'mijoz kimligi tasdiqlanmagan — yuk va pul haqida so‘rov yuborilmaydi; kabinet havolasini taklif qil';

export type PeoplePick =
  | { ok: true; userIds: string[]; rota: boolean }
  /** `none` — nobody is designated; `all_skipped` — somebody is, and nobody of them can be called. */
  | { ok: false; why: 'none' | 'all_skipped' };

/**
 * Pure: who of the topic's people is called. Skipped: whoever cannot be reached, and whoever holds `cap` open cases
 * already. Of the rest — `all`: everybody of the lowest rank LEFT (a first rank with no Telegram must not hide a second
 * who has it); `one`: the first by rank; `rota`: the calculator of the chat's open request, or the whole pool for the
 * transaction to choose from.
 */
export function peopleFor(f: PeopleFacts): PeoplePick {
  const free = (p: RoutePerson) => p.reachable && p.openRoutes < f.cap;
  if (f.route === 'rota' && f.calcAssignee && free(f.calcAssignee)) {
    return { ok: true, userIds: [f.calcAssignee.userId], rota: false };
  }
  if (f.people.length === 0) return { ok: false, why: 'none' };
  const left = f.people.filter(free);
  if (left.length === 0) return { ok: false, why: 'all_skipped' };
  if (f.route === 'rota') return { ok: true, userIds: left.map((p) => p.userId), rota: true };
  const from = f.nearOnly ? nearOf(left) : left;
  // Somebody could be called, and none of them may be told of THIS cargo: that is «nobody is designated for it».
  if (from.length === 0) return { ok: false, why: 'none' };
  const lowest = Math.min(...from.map((p) => p.rank));
  const first = from.filter((p) => p.rank === lowest).map((p) => p.userId);
  return { ok: true, userIds: f.route === 'one' ? first.slice(0, 1) : first, rota: false };
}

/**
 * The keepers a customer's cargo may be spoken of with: those of the warehouses that hold it ready — and when none of
 * them can be called, only people no warehouse limits (judged L2). A keeper of another city is not asked: the
 * customer's name and his question are not his warehouse's.
 */
function nearOf(left: readonly RoutePerson[]): readonly RoutePerson[] {
  const near = left.filter((p) => p.holdsReady);
  return near.length > 0 ? near : left.filter((p) => !p.scoped);
}

/**
 * Pure: when this person may be called. The pair: now, as in 1b (their night is the drain's to keep silent). Anybody
 * else: working time, or the next working moment (his 4 a — «hamkasblarga ertalab»).
 */
export function notifyAfterFor(userId: string, f: Pick<PeopleFacts, 'pair' | 'now' | 'work'>): Date {
  return f.pair.includes(userId) ? f.now : nextWorkMoment(f.now, f.work);
}

export function routePlan(f: RouteFacts): RoutePlan {
  const toPair = (topic: AgentTopic, allSkipped = false): RoutePlan => ({ kind: 'pair', caseKind: 'question', topic, allSkipped });
  // 0. As shipped, or one migration behind: 1b, word for word.
  if (!f.on) return toPair('supervisor');
  // 1. An angry customer is the head's, whatever the model thought it was asking about.
  if (f.complaint) return { kind: 'pair', caseKind: 'complaint', topic: 'supervisor', allSkipped: false };
  // 2. Cargo and money are spoken of only to a proven customer (judged L1): asked of the label AND of the question's own
  //    words, before anybody — the seller and the head included — is chosen. An answer has nowhere to go but this chat.
  if (!f.cargoAllowed && (topicSpec(f.topic).proof === 'cargo' || asksOwnState(f.question))) {
    return { kind: 'refused', reason: 'identity', words: IDENTITY_WORDS };
  }
  // 3. A price question is the head's: it never lands on a colleague by a label.
  const topic: AgentTopic = asksPrice(f.topic, f.question) ? 'supervisor' : f.topic;
  // 4. A colleague's own customer, and what would go to the head or the cashier: his seller first — his 8 b, a request
  //    to pay later among them. A payment CLAIM is not: only the ledger answers it, so it is the accountant's.
  if (f.colleague && (topic === 'supervisor' || topic === 'money' || topic === 'debt_request')) {
    if (f.pair.includes(f.colleague.userId)) return toPair('supervisor');
    const holds = (f.holding.get(topic) ?? []).some((p) => p.userId === f.colleague!.userId);
    if (!f.colleague.reachable || (!holds && f.colleague.openRoutes >= f.cap)) return toPair(topic, true);
    return {
      kind: 'routes',
      topic,
      step: 'seller',
      first: [{ userId: f.colleague.userId, step: 'seller', notifyAfter: notifyAfterFor(f.colleague.userId, f) }],
      rota: null,
      climbTo: [...f.pair],
    };
  }
  const spec = topicSpec(topic);
  if (spec.route === 'pair' || spec.route === 'signal') return toPair('supervisor');
  // 5. A second question of a topic already open goes to whoever holds the first, his load not counted (judged P1-3):
  //    he is on this customer now, and a refusal «already asked» would have left the new question with nobody. The SAME
  //    question never gets here twice — 1b's folded key finds the open case (`questionDedupeKey`).
  const same = (f.holding.get(topic) ?? []).filter((p) => p.reachable);
  const pick: PeoplePick =
    same.length > 0 ? { ok: true, userIds: same.map((p) => p.userId), rota: false } : peopleFor({ ...f, route: spec.route });
  if (!pick.ok) return toPair(topic, pick.why === 'all_skipped');
  return {
    kind: 'routes',
    topic,
    step: 'first',
    first: pick.userIds.map((userId) => ({ userId, step: 'first', notifyAfter: notifyAfterFor(userId, f) })),
    rota: pick.rota ? pick.userIds : null,
    climbTo: f.pair.filter((id) => !pick.userIds.includes(id) || pick.rota),
  };
}

export interface RouteQuestion {
  managerUserId: string;
  peerId: bigint;
  topic: AgentTopic;
  question: string;
  /** Every line a complaint is looked for in: the burst this run answers and the lines the question cites (L3). */
  burst: readonly (string | null)[];
  /** The model said the customer is complaining (`ROUTE_LABELS` `complaint`). */
  complaint?: boolean;
  identity: Pick<ChatIdentity, 'cargoAllowed' | 'codes'>;
  /** P4's `colleagueOf(identity, holderId)`; null until it is asked. */
  colleagueUserId: string | null;
}

/** Each person's load, reach, warehouses and scope — four grouped reads for the lot, in the order the rows were given. */
export async function peopleOf(
  rows: readonly { userId: string; rank: number }[],
  readyAt: ReadonlySet<string> = new Set(),
): Promise<RoutePerson[]> {
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((r) => r.userId))];
  const [reach, load, near, scoped] = await Promise.all([
    reachOf(ids, 'AgentCase'),
    openRouteCounts(ids, db),
    readyAt.size === 0
      ? Promise.resolve([])
      : db
          .select({ userId: userWarehouses.userId })
          .from(userWarehouses)
          .where(and(inArray(userWarehouses.userId, ids), inArray(userWarehouses.warehouseId, [...readyAt]))),
    db
      .selectDistinct({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(inArray(userRoles.userId, ids), eq(roles.warehouseScoped, true))),
  ]);
  const holds = new Set(near.map((r) => r.userId));
  const limited = new Set(scoped.map((r) => r.userId));
  return rows.map((r) => ({
    userId: r.userId,
    rank: r.rank,
    openRoutes: load.get(r.userId) ?? 0,
    // A mute is his own choice about noise; the card still stands in his chat and his inbox.
    reachable: reach.get(r.userId) !== 'no_chat',
    holdsReady: holds.has(r.userId),
    scoped: limited.has(r.userId),
  }));
}

/** The topic's people as the plan reads them: the stored rows, or — customs with nobody picked — the calculators. */
export async function topicPeople(topic: AgentTopic, readyAt?: ReadonlySet<string>): Promise<RoutePerson[]> {
  const own = await designatedRows(topic, db);
  if (own.length > 0) return peopleOf(own, readyAt);
  if (topic === 'payment_claims') return peopleOf(await designatedRows('money', db), readyAt);
  const told = await designation(topic);
  // The pair's and the alarm's answers are «nobody is designated» here: the plan sends those to the pair itself.
  return told.source === 'rota' ? peopleOf(told.userIds.map((userId) => ({ userId, rank: 1 }))) : [];
}

/** Warehouses where these customers' cartons stand ready to be handed out. */
async function readyWarehouses(clientIds: readonly string[]): Promise<Set<string>> {
  if (clientIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ id: boxes.currentWarehouseId })
    .from(boxes)
    .innerJoin(receiptLots, eq(receiptLots.id, boxes.lotId))
    .innerJoin(receipts, eq(receipts.id, receiptLots.receiptId))
    .where(and(inArray(receipts.clientId, [...clientIds]), inArray(boxes.status, [...ISSUABLE_STATUSES])));
  return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
}

/** The chat's newest OPEN calculation and who holds it — whose the customs question is, and whose thread keeps it. */
export async function openCalcOf(managerUserId: string, peerId: bigint): Promise<{ id: string; assigneeId: string | null } | null> {
  // Dynamic: context.ts is the run's weight, and it imports most of the agent.
  const { chatCalcChains } = await import('./context');
  const open = (await chatCalcChains(managerUserId, peerId)).filter((c) => c.status === 'open').flatMap((c) => c.memberIds);
  if (open.length === 0) return null;
  const [row] = await db
    .select({ id: calcRequests.id, assigneeId: calcRequests.assigneeId })
    .from(calcRequests)
    .where(and(inArray(calcRequests.id, open), isNull(calcRequests.completedAt)))
    .orderBy(desc(calcRequests.requestedAt), desc(calcRequests.id))
    .limit(1);
  return row ?? null;
}

const OFF = { people: [], calcAssignee: null, pair: [], colleague: null, holding: new Map<string, RoutePerson[]>() } as const;

/** Everything `routePlan` judges, read on the POOL — call it before the transaction that opens the case. */
export async function routeFacts(q: RouteQuestion, now: Date): Promise<RouteFacts> {
  const base = {
    topic: q.topic,
    question: q.question,
    complaint: q.complaint === true || complaintIn([...q.burst, q.question]),
    cargoAllowed: q.identity.cargoAllowed,
    route: topicSpec(q.topic).route,
    nearOnly: q.topic === 'warehouse',
    now,
  };
  const [ready, mode, cap, work] = await Promise.all([agentInboxReady(), readAgentRouting(), readAgentCaseOpenCap(), readAgentWorkTime()]);
  // As shipped nothing below is read: the routing costs an installation that has not switched it on two cached settings.
  if (!ready || mode !== 'topics') return { ...base, ...OFF, on: false, cap, work };
  const readyAt = q.topic === 'warehouse' && q.identity.cargoAllowed ? await readyWarehouses(q.identity.codes.map((c) => c.id)) : undefined;
  const [speakers, people, assignee, open] = await Promise.all([
    seatSpeakers(q.managerUserId),
    topicPeople(q.topic, readyAt),
    q.topic === 'customs' ? openCalcOf(q.managerUserId, q.peerId).then((c) => c?.assigneeId ?? null) : Promise.resolve(null),
    // Whoever was asked FIRST: a case that has climbed is still the topic's person's to answer, and the pair hears of
    // the second question by its own clock.
    db
      .selectDistinct({ topic: agentCases.topic, userId: agentCaseRoutes.userId })
      .from(agentCases)
      .innerJoin(agentCaseRoutes, eq(agentCaseRoutes.caseId, agentCases.id))
      .innerJoin(users, eq(users.id, agentCaseRoutes.userId))
      .where(
        and(
          eq(agentCases.managerUserId, q.managerUserId),
          eq(agentCases.peerId, q.peerId),
          eq(agentCases.status, 'open'),
          isNull(agentCaseRoutes.closedAt),
          inArray(agentCaseRoutes.step, ['first', 'seller']),
          canLogInSql(),
        ),
      ),
  ]);
  const holders = new Map((await peopleOf([...new Set(open.map((o) => o.userId))].map((userId) => ({ userId, rank: 1 })))).map((p) => [p.userId, p]));
  const holding = new Map<string, RoutePerson[]>();
  for (const o of open) holding.set(o.topic, [...(holding.get(o.topic) ?? []), holders.get(o.userId)!]);
  const one = async (userId: string | null) => (userId ? ((await peopleOf([{ userId, rank: 1 }]))[0] ?? null) : null);
  return {
    ...base,
    on: true,
    cap,
    work,
    people,
    calcAssignee: await one(assignee),
    colleague: await one(q.colleagueUserId),
    pair: speakers.supervisor ? [speakers.supervisor, ...(speakers.deputy ? [speakers.deputy] : [])] : [speakers.account],
    holding,
  };
}

/**
 * Whose turn it is among the calculators: fewest OPEN questions, then fewest handed today (the Tashkent day), then the
 * longest since the last, then the id. `nextVedAssigneeInTx`'s rule (calc/service.ts) over another count — that one
 * counts calculations, this one questions — so it is restated, under a lock of its own: a second question landing in
 * the same second waits, and then sees the first's route. The pool is the plan's, read before the transaction.
 */
export async function nextCaseAssigneeInTx(tx: Tx, pool: readonly string[]): Promise<string | null> {
  if (pool.length === 0) return null;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('agent-case-rota'))`);
  const dayStart = tashkentDayStart(tashkentDay()).toISOString();
  const rows = await tx.execute<{ id: string }>(sql`
    SELECT u.id::text AS id
      FROM users u
      LEFT JOIN agent_case_routes r ON r.user_id = u.id
      LEFT JOIN agent_cases c ON c.id = r.case_id
     WHERE u.id IN (${sql.join(pool.map((id) => sql`${id}::uuid`), sql`, `)})
     GROUP BY u.id
     ORDER BY count(r.id) FILTER (WHERE r.closed_at IS NULL AND c.status = 'open') ASC,
              count(r.id) FILTER (WHERE r.created_at >= ${dayStart}::timestamptz) ASC,
              max(r.created_at) ASC NULLS FIRST,
              u.id ASC
     LIMIT 1
  `);
  return [...rows][0]?.id ?? null;
}
