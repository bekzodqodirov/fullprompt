import { and, desc, eq, gte, inArray, not, notInArray, sql } from 'drizzle-orm';
import { writeAudit } from '../../platform/audit/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentCases, agentConversations, agentDrafts, agentOutbox, tgMessages } from '../../platform/db/schema';
import { getSetting, readAgentHoldingOn } from '../../platform/settings/service';
import { addDays, tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { autoPressStandsInTx, readAutoConfig, workAccountOf } from './auto-send';
import { caseLineDiedSql, caseLineToldSql, caseLineWaitingOnSql, casePersonWroteSql, lockCases, pointCaseHolding } from './cases';
import { agentEngineReady, agentRunning, readAgentConfig } from './config';
import { AGENT_LIMITS } from './limits';
import type { AgentLocale } from './locale';
import {
  answeredSinceSql,
  CANCELLED_BY_HOLDER,
  handoverLineSql,
  ownLineSql,
  type OwnLine,
  draftsOf,
  insertTurnRows,
  loneHoldingSql,
  mintRandomId,
  OUTBOX_TOLD,
  RULE_QUESTION_DAYS,
  OUTBOX_WAITING,
  partKindSql,
  withdrawWaitingLoneLines,
} from './outbox-parts';
import { personWroteSince } from './person-wrote';
import { readSendCaps } from './send-caps';
import { releaseAt } from './send-step';
import { sendWindowFor } from './send-window';
import { OUTBOX_GOING, sendsToday } from './today';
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
 * chat a day.
 *
 * ONE QUESTION decides who is owed it (the review of the fixes, cases.ts «told · by hand · otherwise yes»): a customer
 * who was told, or whom a person of ours has written to since he asked, is owed nothing; anybody else is owed it on his
 * NEWEST line, and a row that only waits on an older one is taken back by the write that puts it there. So the
 * sentence goes once per question, never after his answer, and never twice in one breath.
 *
 * Built for the stages after it: the input is a small union (`{case}` · `{draft}`; stage 2 adds `{wait}`, a reading in
 * flight) and the sentence a KEY into ONE map (`question`; 1c adds `code`, stage 2 `reading`) — a later stage adds a
 * member and a sentence, never a second writer. `tests/unit/agent-holding-lines.test.ts` is derived over the map.
 *
 * The draft is marked `policy.system = 'holding'` — ⟨1a⟩'s field, widened (types `SystemReplyReason`): the gate reads
 * `systemAck` for ⟨1a⟩'s three ACK reasons only, the 20:10 sample leaves every `system` draft out, and the «80 %»
 * record counts a system-born draft apart (stats `systemBorn`) — nobody decided it.
 */

/**
 * The sentences' keys. 1b writes `question`, 1c `code` (the customer decided; a person opens his code), 3a `complaint`,
 * 2a `reading`, 3a P3 the four of a hand-over.
 */
export const HOLDING_KEYS = ['question', 'code', 'complaint', 'reading', 'callback', 'callback_hour', 'handover', 'seller_calls'] as const;
export type HoldingKey = (typeof HOLDING_KEYS)[number];

/**
 * A hand-over's sentences (stage 3a P3/P4). Like the complaint's they are NEWS — somebody has the task already — said once
 * per hand-over: his switch of «aniqlashtiryapman» and its day's fuse are not theirs, and no other sentence speaks for them.
 */
const HANDOVER_KEYS: readonly HoldingKey[] = ['callback', 'callback_hour', 'handover', 'seller_calls'];
const ownLine = (key: HoldingKey): 'complaint' | 'handover' | null => (key === 'complaint' ? key : HANDOVER_KEYS.includes(key) ? 'handover' : null);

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
  // Said once per complaint, the moment it is raised (stage 3a §4.5). It says only that the words REACHED somebody:
  // no «javobini shu yerga yozaman» (L18) — what follows is that person's to decide, and the AI promises none of it.
  complaint: {
    uz: 'Noqulaylik uchun uzr so‘raymiz. Murojaatingizni rahbarimizga yetkazdim.',
    uz_cyrl: 'Ноқулайлик учун узр сўраймиз. Мурожаатингизни раҳбаримизга етказдим.',
    ru: 'Приносим извинения за неудобство. Передал ваше обращение руководителю.',
    en: "We apologise for the inconvenience. I've passed your message on to our manager.",
  },
  code: {
    uz: 'Buyurtmangizni rasmiylashtiryapman — kod va manzilni shu yerga yuboraman.',
    uz_cyrl: 'Буюртмангизни расмийлаштиряпман — код ва манзилни шу ерга юбораман.',
    ru: 'Оформляю ваш заказ — код и адрес отправлю сюда.',
    en: "I'm registering your order — I'll send the code and the address here.",
  },
  // Stage 2a: the customer's file is still being read. Neutral («получен», never «получил»: the persona may be a woman).
  reading: {
    uz: 'Faylingizni oldim, ko‘rib chiqyapman — javobini shu yerga yozaman.',
    uz_cyrl: 'Файлингизни олдим, кўриб чиқяпман — жавобини шу ерга ёзаман.',
    ru: 'Файл получен, смотрю — ответ напишу сюда.',
    en: "I got your file and I'm going through it — I'll write the answer here.",
  },
  // Stage 3a P3, §4.3: said only once the task IS somebody's (judged P3-1). Who calls and that he will — never when.
  callback: {
    uz: 'Raqamingizni menejerimizga berdim — sizga qo‘ng‘iroq qiladi.',
    uz_cyrl: 'Рақамингизни менежеримизга бердим — сизга қўнғироқ қилади.',
    ru: 'Передал ваш номер менеджеру — он вам позвонит.',
    en: "I've given your number to our manager — they will call you.",
  },
  callback_hour: {
    uz: 'Raqamingizni menejerimizga berdim — sizga qo‘ng‘iroq qiladi. Qulay vaqtingizni ham yozib qo‘ydim.',
    uz_cyrl: 'Рақамингизни менежеримизга бердим — сизга қўнғироқ қилади. Қулай вақтингизни ҳам ёзиб қўйдим.',
    ru: 'Передал ваш номер менеджеру — он вам позвонит. Удобное для вас время тоже записал.',
    en: "I've given your number to our manager — they will call you. I've also noted the time that suits you.",
  },
  handover: {
    uz: 'Ma’lumotlaringizni mutaxassisimizga berdim — u siz bilan bog‘lanadi.',
    uz_cyrl: 'Маълумотларингизни мутахассисимизга бердим — у сиз билан боғланади.',
    ru: 'Передал ваши данные нашему специалисту — он свяжется с вами.',
    en: "I've passed your details to our specialist — they will contact you.",
  },
  // P4: his own seller takes the talk, and is named — the customer knows him.
  seller_calls: {
    uz: 'Menejeringiz {ism} siz bilan o‘zi bog‘lanadi.',
    uz_cyrl: 'Менежерингиз {ism} сиз билан ўзи боғланади.',
    ru: 'Ваш менеджер {ism} сам свяжется с вами.',
    en: 'Your manager {ism} will contact you personally.',
  },
};

/** Which sentence the chat's open cases owe: one that waits for a code speaks of the code, any other of the question. */
export function holdingKeyFor(cases: readonly { kind: string }[]): HoldingKey {
  return cases.some((c) => c.kind === 'act') ? 'code' : 'question';
}

/** The sentence for a key in a chat's language — null where no approved wording exists. */
export function holdingSentence(key: HoldingKey, locale: AgentLocale, name: string | null = null): string | null {
  const line = HOLDING_LINES[key][locale] ?? null;
  if (line === null || !line.includes('{ism}')) return line;
  // A nameless «Menejeringiz  siz bilan…» is no sentence: without the name there is none.
  return name?.trim() ? line.replace('{ism}', name.trim()) : null;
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
  | 'fuse'
  | 'day_cap';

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
  // The words the ✅ door and «o‘zi yuborish» say of the same count (auto-gate `budget_spent`).
  day_cap: 'bugungi AI yuborish chegarasi tugagan',
};

export interface HoldingAsk {
  key: HoldingKey;
  locale: AgentLocale;
  /** Whom `seller_calls` names. */
  name?: string | null;
  managerUserId: string;
  peerId: bigint;
  now: Date;
  /** The messages of the reply this line would ride, sent before it — 0 for a line alone (`day_cap`). */
  beside: number;
}

export type HoldingDecision = { ok: true; text: string } | { ok: false; refusal: HoldingRefusal };

/**
 * May a holding line go in this chat now, and in which words? Asked before either form is written — by the run for
 * the turn's last part, by `queueHoldingLine` for one alone. The machine's own conditions, all of them: the engine's
 * tables, his switch (`agent_holding_on`), the AI running on this account, «o‘zi yuborish» armed on a work number, the
 * send switch, the chat not his (🙋) nor muted, an approved wording in the chat's language, the day's fuse, and a place
 * in the account's day.
 */
export async function holdingFor(ask: HoldingAsk): Promise<HoldingDecision> {
  const no = (refusal: HoldingRefusal): HoldingDecision => ({ ok: false, refusal });
  if (!(await agentEngineReady())) return no('server_behind');
  // The page's own reader (ONE reading of the switch, #513): the box he sees ticked is the switch this gate obeys.
  // It is the switch of «aniqlashtiryapman»; a complaint's sentence is another thing, and his answer on it was «darhol».
  if (!ownLine(ask.key) && !(await readAgentHoldingOn())) return no('off');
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
  const text = holdingSentence(ask.key, ask.locale, ask.name ?? null);
  if (text === null) return no('locale');
  // …and the fuse counts sentences that repeat: one that is news is said once (`subjectStands`).
  if (!ownLine(ask.key) && (await holdingLinesToday(ask.managerUserId, ask.peerId, ask.now)) >= AGENT_LIMITS.holdingPerChatPerDay) return no('fuse');
  // The account's day, counted as the ✅ door counts it (decide `budgetLeft`; review SEND-7). The send step counts it
  // again at the send, but a line queued past the day's last place could only wait there and die of age, while its
  // question's card promised it — and a reply already accepted may need that place for its second message.
  const { used, ceiling } = await sendsToday(ask.managerUserId, config!.startedAt, ask.now, (await readSendCaps()).dayCap);
  if (used - (await waitingLoneLines(ask)) + ask.beside + 1 > ceiling) return no('day_cap');
  return { ok: true, text };
}

/**
 * The chat's own lone lines still waiting for a place TODAY: the line being weighed is written in their stead
 * (`withdrawWaitingLoneLines`), so the day is counted without them. One held for another day's morning is not taken off:
 * whether today's count holds it at all is today.ts's to say, and taking off a row it never counted would find a place
 * that is not there.
 */
async function waitingLoneLines(ask: Pick<HoldingAsk, 'managerUserId' | 'peerId' | 'now'>): Promise<number> {
  const tomorrow = tashkentDayStart(addDays(tashkentDay(ask.now), 1)).toISOString();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int`.mapWith(Number) })
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, ask.managerUserId),
        eq(agentOutbox.peerId, ask.peerId),
        inArray(agentOutbox.status, [...OUTBOX_WAITING]),
        loneHoldingSql,
        sql`(${agentOutbox.releaseAt} IS NULL OR ${agentOutbox.releaseAt} < ${tomorrow}::timestamptz)`,
      ),
    );
  return Number(row?.n ?? 0);
}

/**
 * The chat's holding lines of the Tashkent day that went or are going — an approved turn's part counts, a cancelled one
 * not, nor a lone one that only waits: the next line is written in its place.
 */
export async function holdingLinesToday(managerUserId: string, peerId: bigint, now: Date): Promise<number> {
  const rows = await db
    .select({ status: agentOutbox.status, alone: sql<boolean>`${loneHoldingSql}` })
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, managerUserId),
        eq(agentOutbox.peerId, peerId),
        sql`${partKindSql()} = 'holding'`,
        not(handoverLineSql),
        inArray(agentOutbox.status, [...OUTBOX_GOING]),
        sql`${agentOutbox.queuedAt} >= ${tashkentDayStart(tashkentDay(now)).toISOString()}::timestamptz`,
      ),
    );
  return rows.filter((r) => !(r.alone && (OUTBOX_WAITING as readonly string[]).includes(r.status))).length;
}

/**
 * What a holding line is written FOR. 1b: a case — with the chat's other open cases the same sentence answers for
 * (`others`: one line tells the customer «I am checking», however many questions wait), and the reply the same run held
 * for a person beside it (`draftId`: its forced question has had its sentence too) — or, with no case, a draft a rule
 * held for his ✏️ — or (stage 2a) a customer line whose file is still being read (`wait`: no case and no draft stands
 * behind it, only the line; its once-only mark is the draft written for it).
 */
export interface HoldingWait {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
}
export type HoldingFor =
  | { case: { id: string; others?: readonly string[]; draftId?: string } }
  | { draft: { id: string } }
  | { wait: HoldingWait };

/** A draft that may still carry a line: the chat's one live reply, waiting for a ✅ or under his ✏️. */
const LIVE_DRAFT = ['pending', 'editing'] as const;

/** One open case of a chat as the run weighs its line (`chatOpenCases`). */
export interface OpenCaseLine {
  id: string;
  /** `question` · `act` (1c: a code to open) — which sentence it owes (`holdingKeyFor`). */
  kind: string;
  askedAt: Date;
  /** The draft the case points at — the one its line rode or went in — and that draft's status; null = none yet. */
  holdingDraftId: string | null;
  holdingStatus: string | null;
  /** That draft is the sentence ALONE (`queueHoldingLine`), not a reply that carries it as its last part. */
  alone: boolean;
  /** He has read the sentence, or is being given it this second (`caseLineToldSql`) — whichever question it was written for. */
  told: boolean;
  /** It only WAITS, to answer this line of his (`caseLineWaitingOnSql`); null = no row of its own waits. */
  waitingOn: bigint | null;
  /** It died in the queue and no person took it back (`caseLineDiedSql`) — he was told nothing. */
  died: boolean;
  /** A person of ours has written to him since he asked (`casePersonWroteSql`) — nothing is owed any more. */
  byHand: boolean;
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
      kind: agentCases.kind,
      askedAt: agentCases.askedAt,
      holdingDraftId: agentCases.holdingDraftId,
      holdingStatus: agentDrafts.status,
      alone: sql<boolean>`coalesce(${agentDrafts}.policy ->> 'system', '') = 'holding'`,
      told: caseLineToldSql,
      waitingOn: caseLineWaitingOnSql,
      died: caseLineDiedSql,
      byHand: casePersonWroteSql,
    })
    .from(agentCases)
    .leftJoin(agentDrafts, eq(agentDrafts.id, agentCases.holdingDraftId))
    .where(
      and(
        eq(agentCases.managerUserId, managerUserId),
        eq(agentCases.peerId, peerId),
        eq(agentCases.status, 'open'),
        // A complaint has a sentence of its own (complaint-case.ts) and is owed no «aniqlashtiryapman» (3a P3-5).
        // …while a code he waits for is owed its own sentence (1c), so only the complaint is left out.
        // A hand-over's sentence is its own too (handover.ts).
        notInArray(agentCases.kind, ['complaint', 'handover']),
      ),
    )
    .orderBy(desc(agentCases.askedAt), desc(agentCases.id));
  return rows.map((r) => ({
    ...r,
    alone: r.alone === true,
    told: r.told === true,
    waitingOn: r.waitingOn === null ? null : BigInt(r.waitingOn),
    died: r.died === true,
    byHand: r.byHand === true,
  }));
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

/** The chat the sentence goes to, and whom it is bound to. */
interface HoldingSubject {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
}

/**
 * A holding line ALONE — a draft of its own, born `approved` with ONE outbox row, in one transaction (§4.2): is it still
 * owed (`subjectStands`), may it go now (`holdingFor`), and then, inside the write, «o‘zi yuborish» asked again
 * (`autoPressStandsInTx` — a disarm that landed meanwhile wins), the subject locked and re-read, and the chat's lines
 * that only wait on an older message of his taken back (`withdrawWaitingLoneLines`): the sentence answers his NEWEST
 * line or nothing — the pump ends one written on an older line at its first look (review SEND-4). The holder is
 * `decided_by` and `queued_by`; the audit row says `via: 'system'` and names no actor — nobody pressed it. Returns the
 * new draft, or why there is none.
 */
export async function queueHoldingLine(
  input: HoldingFor & { key: HoldingKey; locale: AgentLocale; name?: string | null },
  run: {
    /**
     * The RUN's own moment, required (review DATA-2): a 🙋 pressed while the run worked outranks what was queued before
     * the press (send-step `approvedBeforePress`), and a write stamped with its own later second would outrank it.
     */
    now: Date;
    /** The customer's line the run answers, his newest — never the line his question was first asked on (SEND-4). */
    anchor: bigint;
  },
): Promise<HoldingWrite> {
  const { now, anchor } = run;
  const subject = await subjectOf(input);
  if (!subject) return { ok: false, refusal: 'gone' };
  // Before the decision: a customer who already has the sentence was not refused one («kutish xabari ketmadi»).
  const owed = await subjectStands(input, subject, anchor);
  if (owed !== null) return { ok: false, refusal: owed };
  const decision = await holdingFor({
    key: input.key,
    locale: input.locale,
    name: input.name,
    managerUserId: subject.managerUserId,
    peerId: subject.peerId,
    now,
    beside: 0,
  });
  if (!decision.ok) return decision;
  const sendAt = releaseAt(now, await lastInboundAt(subject), await sendWindowFor(subject));
  const parts: TurnPart[] = [{ kind: 'holding', body: decision.text }];
  const marker =
    'case' in input
      ? { caseId: input.case.id, ...(input.case.draftId ? { holdingFor: input.case.draftId } : {}) }
      : 'draft' in input
        ? { holdingFor: input.draft.id }
        : { waitFor: String(anchor) };
  const line = ownLine(input.key);
  const own: OwnLine | null = line === 'handover' && 'case' in input ? { line, caseId: input.case.id } : line === 'complaint' ? { line } : null;
  return db.transaction(async (tx): Promise<HoldingWrite> => {
    // «O‘zi yuborish» FIRST, as the machine's press takes it (the layer's row FOR SHARE): a disarm committed since the
    // decision wins, one that comes after waits for this write.
    if (await autoPressStandsInTx(tx, subject.managerUserId)) return { ok: false, refusal: 'not_armed' };
    // Every question the sentence answers for, in the one order all writers take them (cases `lockCases`).
    if ('case' in input) await lockCases(tx, [input.case.id, ...(input.case.others ?? [])]);
    const still = await subjectStands(input, subject, anchor, tx);
    if (still !== null) return { ok: false, refusal: still };
    await withdrawWaitingLoneLines(tx, subject, null, own);
    // Asked once more: a row the pump took a moment ago was not there to withdraw — he is being told this second.
    const told = await subjectStands(input, subject, anchor, tx);
    if (told !== null) return { ok: false, refusal: told };
    const [draft] = await tx
      .insert(agentDrafts)
      .values({
        runId: null,
        managerUserId: subject.managerUserId,
        peerId: subject.peerId,
        clientId: subject.clientId,
        leadId: subject.leadId,
        anchorTgMessageId: anchor,
        kind: 'reply',
        proposedBody: decision.text,
        language: input.locale,
        // `other`: the category CHECK's seven labels, and the line claims nothing a label would ask a reading for.
        category: 'other',
        policy: { system: 'holding', ...(line ? { line } : {}), parts, ...marker } as never,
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
        answersTgMessageId: anchor,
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
    // open case of the chat the same sentence answers for, where that one's own line has not told him.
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
    .where(and(inArray(agentOutbox.status, [...OUTBOX_WAITING]), loneHoldingSql, not(ownLineSql)))
    .returning({ draftId: agentOutbox.draftId });
  return draftsOf(rows);
}

/** The chat behind a question or a draft that may still take a line — null when it is over, or bound to nobody. */
async function subjectOf(input: HoldingFor): Promise<HoldingSubject | null> {
  if ('wait' in input) return input.wait.clientId || input.wait.leadId ? input.wait : null;
  if ('case' in input) {
    const [c] = await db
      .select({
        managerUserId: agentCases.managerUserId,
        peerId: agentCases.peerId,
        clientId: agentCases.clientId,
        leadId: agentCases.leadId,
        status: agentCases.status,
      })
      .from(agentCases)
      .where(eq(agentCases.id, input.case.id));
    return c && c.status === 'open' && (c.clientId || c.leadId) ? c : null;
  }
  const [d] = await db
    .select({
      managerUserId: agentDrafts.managerUserId,
      peerId: agentDrafts.peerId,
      clientId: agentDrafts.clientId,
      leadId: agentDrafts.leadId,
      status: agentDrafts.status,
    })
    .from(agentDrafts)
    .where(eq(agentDrafts.id, input.draft.id));
  return d && liveHolding(d.status) && (d.clientId || d.leadId) ? d : null;
}

/**
 * Is the sentence still owed? null = yes. `gone`: nobody owes it any more — the question is over, or a person of ours
 * has written to him since he asked (cases `casePersonWroteSql`). `held`: he has it, or it is on its way — told, riding
 * the chat's live reply as its last part, or already waiting on this very message of his. A row that only waits on an
 * OLDER message is neither: `queueHoldingLine` takes it back and writes the sentence here.
 *
 * Asked inside the write too, on the write's handle: two writers at once — the run's and a retry — find one line
 * between them. The rows are locked only inside a transaction; on the pool it is the same reading with no lock.
 */
async function subjectStands(
  input: HoldingFor & { key: HoldingKey },
  chat: { managerUserId: string; peerId: bigint },
  anchor: bigint,
  handle: Db | Tx = db,
): Promise<'held' | 'gone' | null> {
  if ('wait' in input) {
    // No row of its own to lock: the chat is, so two runs over one line write one sentence.
    await handle.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`agent-wait:${chat.managerUserId}:${chat.peerId}`}))`);
    if (await waitHeld(chat, anchor, handle)) return 'held';
  } else if ('case' in input) {
    const [c] = await handle
      .select({
        status: agentCases.status,
        holdingDraftId: agentCases.holdingDraftId,
        told: caseLineToldSql,
        byHand: casePersonWroteSql,
      })
      .from(agentCases)
      .where(eq(agentCases.id, input.case.id))
      .for('update');
    if (!c || c.status !== 'open' || c.byHand === true) return 'gone';
    // The complaint's sentence is told by ITS OWN row alone: «aniqlashtiryapman», read a minute earlier or waiting on this
    // very message, does not say that his words reached the boss. A hand-over's the same.
    const own = ownLine(input.key);
    if (own) return ownLineStands(own, c.holdingDraftId, anchor, handle);
    if (c.told === true) return 'held';
    if (c.holdingDraftId && (await draftLive(c.holdingDraftId, handle))) return 'held';
  } else {
    const [d] = await handle
      .select({ status: agentDrafts.status, anchor: agentDrafts.anchorTgMessageId, createdAt: agentDrafts.createdAt })
      .from(agentDrafts)
      .where(eq(agentDrafts.id, input.draft.id))
      .for('update');
    if (!d || !liveHolding(d.status)) return 'gone';
    if (await personWroteSince({ managerUserId: chat.managerUserId, peerId: chat.peerId, tgMessageId: d.anchor, at: d.createdAt }, handle)) {
      return 'gone';
    }
    if (await forcedLineTold(chat, handle)) return 'held';
  }
  // Whichever question it was written for, a line on this very message of his says the same.
  const beside = await handle
    .select({ id: agentOutbox.id })
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, chat.managerUserId),
        eq(agentOutbox.peerId, chat.peerId),
        sql`${partKindSql()} = 'holding'`,
        not(handoverLineSql),
        inArray(agentOutbox.status, [...OUTBOX_GOING]),
        gte(agentOutbox.answersTgMessageId, anchor),
      ),
    )
    .limit(1);
  return beside.length > 0 ? 'held' : null;
}

/** …for a sentence that is news: its one row went, is on its way on this line of his, or a person took it back — else it is owed. */
async function ownLineStands(line: 'complaint' | 'handover', draftId: string | null, anchor: bigint, handle: Db | Tx): Promise<'held' | null> {
  if (draftId === null) return null;
  const rows = await handle
    .select({ status: agentOutbox.status, answers: agentOutbox.answersTgMessageId, lastError: agentOutbox.lastError })
    .from(agentOutbox)
    // A seller's question turned into his call (3a P4) still points at its «aniqlashtiryapman»: another sentence, and
    // having read it the customer was not told that anybody will ring him.
    .where(and(eq(agentOutbox.draftId, draftId), sql`EXISTS (SELECT 1 FROM agent_drafts s WHERE s.id = ${agentOutbox.draftId} AND s.policy ->> 'line' = ${line})`));
  const stands = rows.some(
    (r) =>
      (OUTBOX_TOLD as readonly string[]).includes(r.status) ||
      r.lastError === CANCELLED_BY_HOLDER ||
      ((OUTBOX_GOING as readonly string[]).includes(r.status) && r.answers !== null && r.answers >= anchor),
  );
  return stands ? 'held' : null;
}

/** The chat's live reply — it carries the line as its last part, and a second one beside it would say the same twice. */
async function draftLive(draftId: string, handle: Db | Tx): Promise<boolean> {
  const [d] = await handle.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, draftId));
  return liveHolding(d?.status ?? null);
}

/**
 * The question a RULE keeps for a person (rail's price, the flight's address) has had its sentence in this chat: a line
 * written for ANY of the chat's held replies told him, and we have answered nothing since (outbox-parts
 * `answeredSinceSql`). The question stands on whichever draft is the newest — every message of his replaces it — so
 * asked of ONE draft's id the same question sent him the sentence with each message, up to the day's fuse (ENG-2).
 * As long as the question itself stands (`RULE_QUESTION_DAYS`): only a person's words answer it, and without the bound a
 * sentence said last spring would keep silent a customer who asks today.
 */
async function forcedLineTold(chat: { managerUserId: string; peerId: bigint }, handle: Db | Tx): Promise<boolean> {
  const rows = await handle.execute<{ told: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM agent_drafts h
       -- \`?\` first: the index is the few drafts that name one (0159 \`agent_drafts_holding_for_idx\`, review DATA-6).
       WHERE h.policy ? 'holdingFor' AND h.manager_user_id = ${chat.managerUserId}::uuid
         AND h.peer_id = ${chat.peerId.toString()}::bigint AND h.status = 'approved'
         AND h.created_at >= now() - make_interval(days => ${RULE_QUESTION_DAYS}::int)
         AND EXISTS (
           SELECT 1 FROM agent_outbox o
            WHERE o.draft_id = h.id AND o.status IN (${sql.join(OUTBOX_TOLD.map((s) => sql`${s}`), sql`, `)})
              AND NOT ${answeredSinceSql({
                manager: sql`h.manager_user_id`,
                peer: sql`h.peer_id`,
                afterTg: sql`coalesce(o.tg_message_id, o.answers_tg_message_id)`,
              })}
         )
    ) AS told`);
  return rows[0]?.told === true;
}

/**
 * «Ko‘rib chiqyapman» was already said in this silence: a waiting line of ours went out, or is on its way, after our
 * last answer. A second file of the same burst — or of the next one, before anything was answered — gets no second one.
 * One that only waits, on an older line of the customer's, holds nothing: the write takes it back and says it here.
 */
async function waitHeld(chat: { managerUserId: string; peerId: bigint }, anchor: bigint, handle: Db | Tx): Promise<boolean> {
  const rows = await handle.execute<{ held: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM agent_outbox o
       WHERE o.manager_user_id = ${chat.managerUserId}::uuid AND o.peer_id = ${String(chat.peerId)}::bigint
         AND o.status IN (${sql.join(OUTBOX_GOING.map((s) => sql`${s}`), sql`, `)})
         AND (o.status IN (${sql.join(OUTBOX_TOLD.map((s) => sql`${s}`), sql`, `)}) OR o.answers_tg_message_id >= ${String(anchor)}::bigint)
         AND o.draft_id IN (
           SELECT h.id FROM agent_drafts h
            WHERE h.manager_user_id = ${chat.managerUserId}::uuid AND h.peer_id = ${String(chat.peerId)}::bigint
              AND h.policy ? 'waitFor')
         AND NOT EXISTS (
           SELECT 1 FROM agent_outbox a
            WHERE a.manager_user_id = o.manager_user_id AND a.peer_id = o.peer_id AND a.status = 'sent'
              AND a.queued_at > o.queued_at AND coalesce(to_jsonb(a)->>'part_kind', 'prose') <> 'holding')
    ) AS held`);
  return rows[0]?.held === true;
}

/** The customer's newest line in the chat — the night rule's «he wrote just now» (send-step `releaseAt`). */
export async function lastInboundAt(chat: { managerUserId: string; peerId: bigint }): Promise<Date | null> {
  const [row] = await db
    .select({ sentAt: tgMessages.sentAt })
    .from(tgMessages)
    .where(and(eq(tgMessages.managerUserId, chat.managerUserId), eq(tgMessages.peerId, chat.peerId), eq(tgMessages.direction, 'in')))
    .orderBy(desc(tgMessages.sentAt))
    .limit(1);
  return row?.sentAt ?? null;
}
