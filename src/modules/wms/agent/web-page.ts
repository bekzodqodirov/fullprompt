import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import {
  agentAutoVerdicts,
  agentDrafts,
  agentOutbox,
  agentRuns,
  calcRequests,
  clients,
  kbFacts,
  leads,
  tgAccountGuard,
  tgAccounts,
  users,
} from '../../platform/db/schema';
import { isUuidShaped } from '../../platform/audit/fields';
import { canLogInSql } from '../../platform/users/login';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { openRequests } from '../calc/service';
import { openCalcCapFor } from '../../platform/settings/calc-cap';
import type { AviaDays } from '../../platform/settings/service';
import { guardForUser } from '../crm/account-guard';
import { seesAllTg } from '../crm/conversations';
import { cardDigest, cardDrawsSend, cardTeaches, digestBody, joinedBody, lessonRewritingNow } from './card';
import { answeredNow, cardReadsFor, deedsOf, renderDraftCardFull, takenBackByOf } from './card-io';
import { answerHead, doerFor, personNames, soleReader } from './card-reader';
import { autoCountingDown } from './auto-card';
import { autoCardStatesFor, readAutoConfig, type AutoCardState, type AutoConfig } from './auto-send';
import { agentAutoReady, agentFullP1Ready, agentFullP2Ready, agentOwnerConnected, agentTablesReady, type AgentConfig } from './config';
import { AGENT_LIMITS } from './limits';
import { agentStats, type AgentStats } from './stats';
import { readSendCaps } from './send-caps';
import { OUTBOX_WAITING, outboxTurnRowsFor, promisedHour, turnReachedSql, turnStatusSql, wordsOnlySql, type OutboxTurnRow } from './outbox-parts';
import { dayRunCounts, sendsToday } from './today';
import { versionOfPolicy } from './versions';
import type { ComposedAction } from './types';
import { redraftable } from './lessons';
import { digestTells, editHidesPrice, priceWordsFor } from './seat-cards';
import {
  cardSightFor,
  mayApprove,
  maySpeak,
  seatFacts,
  seatSpeaksFor,
  speakersOf,
  type CardSight,
  type SeatFacts,
} from './speakers';

/**
 * What `/suhbatlar/ai` reads (spec §17.12). One module so the page stays a
 * layout and every number on it is a query a test can call.
 *
 * The card a draft shows here is the card the bot shows — `renderDraftCard`
 * over the STORED row — so the two doors read the same words, and the ✅ here
 * carries the digest `decideDraft` compares (leak-3): the digest of the body
 * and actions the page drew, computed exactly as the decision recomputes it.
 */

export interface WebDraft {
  id: string;
  managerUserId: string;
  holderName: string;
  /** What the AI knew when it wrote it (stage 9 P4, versions.ts) — null when no model did, or before 0166. */
  version: number | null;
  status: string;
  kind: string;
  needsOwner: boolean;
  /** No ✅: the policy blocked it, or the card cannot show the whole reply (card-io `renderDraftCardFull`). */
  blocked: boolean;
  /** He wrote his own words for it — an `editing` draft WITHOUT them still sends the machine's on ✅ (decide). */
  ownText: boolean;
  /**
   * The text a ✏️ box opens with — his own, or the machine's. Empty where the box does not open for this reader
   * (`canEdit`): the page must not carry to his browser the figure his card masks.
   */
  body: string;
  /** `decideDraft`'s digest of what this card shows. */
  digest: string;
  cardText: string;
  /** Where the conversation is read: the thread, or the lead card's chat. */
  chatHref: string | null;
  createdAt: Date;
  /** `promised`: the next step is an hour the reply was held to, not only the next look at it (`promisedHour`). */
  outbox: { id: string; status: string; nextStepAt: Date; promised: boolean; readDone: boolean; step: string } | null;
  /** The «remember this answer» question is open (spec §7.1.4) — and armed for a general fact. */
  kbAsk: boolean;
  kbArmed: boolean;
  /**
   * The arm's token while the general-fact question stands (`kbPress`): the
   * page's «📌 Ha, barcha mijozlar uchun» is the yes ON that question, as the
   * bot's «📌 Ha, hammaga» carries it in its callback. Null while not armed —
   * so a page drawn before the 📌 can never be the yes.
   */
  kbArmToken: string | null;
  /**
   * Approved replies of this draft's chat still waiting to leave — what its 🙋
   * would take back with it (ident fix F10): the page asks before the press,
   * because a card the press retires is gone from the page with the note.
   */
  waitingInChat: number;
  /**
   * «O'zi yuborish» counts down on this card (auto-card `autoCountingDown`):
   * the page draws ⏸ beside ✅, as the bot's keyboard does (payload `autoAt`).
   */
  autoWaiting: boolean;
  /**
   * The row offers «📝 Tuzatish» (card `cardTeaches`, the bot card's own `teach`): its words are the machine's.
   * `lessonRewrites`: a lesson saved by THIS reader also rewrites the reply — where `queueLessonRedraft` takes it
   * (lessons `teachesOn`): the reply is the machine's and still waiting, on the agent's own account, and the reader
   * may write to its knowledge (`knows`). The box says so before he types (spec SPEC-P1-v2 §3.4); anybody else's
   * lesson is kept and the reply stays as it is.
   */
  teach: boolean;
  lessonRewrites: boolean;
  /**
   * The AI is rewriting this reply from a lesson (card `lessonRewritingNow` — the card's own «📝 Saboq saqlandi…»
   * line). `teach` is false then (no second 📝), and the page still keeps the 📝's place mounted: the save's answer —
   * what became of the card, and which older lesson fell out of the prompt (spec §3.3) — is shown there, and the
   * save's own revalidation must not take it away (review of 0148 as built).
   */
  lessonRewriting: boolean;
  /**
   * The reader decides this card — ✅ ❌ 🙋 ✏️ and his own words, ⏸, the cancel (stage 1b P3, speakers
   * `maySpeakForSeat`, which `decideDraft` asks): the account holder, and on the AI number its pair — the head and the
   * deputy of «Kim javob beradi». The page asks the press's own predicate over the same facts, so a button is drawn
   * exactly where the press would be taken.
   */
  speaks: boolean;
  /**
   * The reader writes to the knowledge from this card — «📌/👤 Eslab qolish», a lesson that rewrites the reply
   * (speakers `mayApproveKnowledge`, the bot door's own): the account holder, and on the AI number its head alone —
   * never the deputy.
   */
  knows: boolean;
  /**
   * The ✏️ box opens: the reader sees every figure of the reply (`cardSightFor`, law 4). A reader a price of it is
   * hidden from gets ✅ ❌ 🙋 only — `decideDraft` refuses his ✏️ (`price_hidden`), and a box would open on the figure
   * his card masks.
   */
  canEdit: boolean;
  /**
   * Who decides where the reader does not: on the AI number (`onSeat`) its pair by name, the head first (`names`
   * empty: nobody is set yet in «Kim javob beradi»); elsewhere the account holder, `holderName`.
   */
  deciders: { onSeat: boolean; names: readonly string[] };
}

type DraftRow = typeof agentDrafts.$inferSelect;

/**
 * Who reads the page, as every card of it needs him (stage 1b P3): his sight (law 4 — `cardSightFor`, the bot's
 * per-copy rule), the AI number's facts its pair is read from (one read for the whole list — speakers `seatFacts`),
 * and the pair's names for the sentence a card says where he does not decide.
 */
interface PageReader {
  id: string;
  sight: CardSight;
  facts: SeatFacts;
  pairNames: readonly string[];
}

async function pageReader(viewerId: string): Promise<PageReader> {
  const [sight, facts] = await Promise.all([cardSightFor(viewerId), seatFacts()]);
  const pair = facts.seat === null ? null : speakersOf(facts.seat, facts);
  const ids = pair ? [pair.supervisor, pair.deputy].filter((x): x is string => x !== null) : [];
  const named = ids.length ? await db.select({ id: users.id, name: users.fullName }).from(users).where(inArray(users.id, ids)) : [];
  const byId = new Map(named.map((n) => [n.id.toLowerCase(), n.name]));
  return { id: viewerId, sight, facts, pairNames: ids.map((id) => byId.get(id) ?? '—') };
}

/** The ✅'s digest, exactly as `decideDraft` recomputes it — `digestBody` (the parts with their separator), stored actions. */
export function webDigest(d: Pick<DraftRow, 'finalBody' | 'proposedBody' | 'policy' | 'actions'>): string {
  return cardDigest(digestBody(d), (d.actions ?? []) as ComposedAction[]);
}

/**
 * Does the page draw ✅ for this draft — the bot's own rule (card
 * `cardDrawsSend`, which the bot's keyboard is drawn by too): not blocked
 * (the policy, or a card too long to show), and live — `editing` included
 * while he has written nothing for it, because ✅ then sends the machine's
 * words exactly as the bot's does (decide `decideDraft`, C7).
 */
export function pageDrawsSend(d: Pick<WebDraft, 'blocked' | 'status' | 'ownText'>): boolean {
  return cardDrawsSend(d);
}

export function chatHrefOf(d: Pick<DraftRow, 'clientId' | 'leadId'>): string | null {
  if (d.clientId) return `/suhbatlar/${d.clientId}`;
  if (d.leadId) return `/crm/leads/${d.leadId}#tg-thread`;
  return null;
}

function toWeb(
  d: DraftRow,
  /** The draft's turn as one row (outbox-parts `outboxTurnRowFor`) — its head, with the turn's status and counts. */
  o: OutboxTurnRow | null,
  holderName: string,
  reader: PageReader,
  waitingInChat = 0,
  auto: AutoCardState | null = null,
  reads: { openCalcCap: number | null; landedLabel: string | null } = { openCalcCap: null, landedLabel: null },
  /** Who did what these cards tell — names by id, and who took a reply back by its outbox row (card-reader.ts). */
  deeds: { names: ReadonlyMap<string, string>; takenBack: ReadonlyMap<string, string> } = { names: new Map(), takenBack: new Map() },
): WebDraft {
  const { kb, kbToken, ownerAnswer } = (d.policy ?? {}) as { kb?: string; kbToken?: string; ownerAnswer?: { text?: unknown; by?: string } };
  // His ✍️ answer (spec SPEC-P1-v2 §2.3): the fact the «remember» buttons save, shown on the card they sit under.
  const answered = typeof ownerAnswer?.text === 'string' && ownerAnswer.text.trim() !== '' ? ownerAnswer.text : null;
  // The page lists live and approved drafts only, so no line here names his own reply's pause.
  // The cap and the landed card the bot's copy names too (card-io `cardReadsFor`) — one figure on both surfaces.
  // Who decides it, by the presses' own predicates over the facts read once for the page (`pageReader`).
  const speakers = speakersOf(d.managerUserId, reader.facts);
  // …and «siz» only where the reader did the thing himself (review OWN-1) — a super_admin supervising is told by name.
  const cardReader = { id: reader.id, sole: soleReader(speakers, reader.id), names: deeds.names };
  const speaks = maySpeak(reader.id, speakers);
  // Drawn in the reader's own sight (stage 1b P3, law 4): the bot's copy of this card to him says the same words.
  const card = renderDraftCardFull(d, o, [], {
    surface: 'web',
    auto,
    openCalcCap: reads.openCalcCap,
    landedLabel: reads.landedLabel,
    reader: cardReader,
    takenBackBy: o ? (deeds.takenBack.get(o.id) ?? null) : null,
    decides: speaks,
    sight: reader.sight,
  });
  // A ✅ whose digest would tell this reader the figure his card hides is not drawn (review LEAK-2, no server key).
  const tells = digestTells(reader.sight, joinedBody(d), (d.actions ?? []) as unknown[]);
  const blocked = d.blocked || card.tooLong || tells;
  const sendable = cardDrawsSend({ blocked, status: d.status, ownText: d.finalBody !== null });
  const knows = mayApprove(reader.id, speakers);
  const onSeat = seatSpeaksFor(d.managerUserId, reader.facts);
  // `decideDraft` and `submitOwnText` ask exactly this before a ✏️ (`price_hidden`).
  const canEdit = !editHidesPrice(reader.sight, reader.id, d);
  return {
    id: d.id,
    managerUserId: d.managerUserId,
    holderName,
    version: versionOfPolicy(d.policy),
    status: d.status,
    kind: d.kind,
    needsOwner: d.needsOwner,
    blocked,
    ownText: d.finalBody !== null,
    // The ✏️ box's prefill: the turn as ONE text (card `joinedBody`) — his words go as one message, and the card's
    // separator pasted back would reach the customer as text (stage 1b P1).
    body: canEdit ? joinedBody(d) : '',
    // Keyed (card `cardDigest`): a reader the price is hidden from presses ✅ on it (his q7 a) and cannot read the
    // figure back out of the digest.
    digest: tells ? '' : webDigest(d),
    cardText: answered ? `${card.text}\n\n✍️ ${answerHead(doerFor(ownerAnswer?.by, cardReader))}: «${priceWordsFor(reader.sight, answered)}»` : card.text,
    chatHref: chatHrefOf(d),
    createdAt: d.createdAt,
    outbox: o
      ? { id: o.id, status: o.status, nextStepAt: o.nextStepAt, promised: promisedHour(o) !== null, readDone: o.readDone, step: o.step }
      : null,
    // The «remember» question writes to the knowledge, so it is drawn for whoever may (`knows` — the page's buttons
    // press through the bot door's own `mayApproveKnowledge`), and its arm's token travels to nobody else.
    kbAsk:
      knows &&
      ((d.status === 'approved' && d.needsOwner && d.finalBody !== null) || answered !== null) &&
      kb !== 'saved' &&
      kb !== 'skipped',
    kbArmed: knows && kb === 'general_armed',
    kbArmToken: knows && kb === 'general_armed' && typeof kbToken === 'string' ? kbToken : null,
    waitingInChat,
    autoWaiting: autoCountingDown(auto, d, sendable),
    teach: cardTeaches(d) && !answeredNow(d),
    lessonRewrites: redraftable(d) && knows && reader.facts.holder !== null && reader.facts.holder === d.managerUserId.toLowerCase(),
    lessonRewriting: lessonRewritingNow(d),
    speaks,
    knows,
    canEdit,
    deciders: { onSeat, names: onSeat ? reader.pairNames : [] },
  };
}

const LIST_CAP = 60;

/**
 * Who is reading the page — the drafts and the per-customer facts it may
 * list are a property of the reader (final review K10).
 */
export interface WebViewer {
  id: string;
  roles?: readonly string[];
  permissions?: ReadonlySet<string>;
}

/**
 * Whose drafts a reader sees: every account's for the Telegram supervision
 * view (`seesAllTg` — super_admin, admin, ved.docs: rounds 20/33), his own
 * account's for anybody else. `mayRunAgent` admits a configured owner who is
 * none of those — a seller the super_admin made the agent's account — and a
 * draft card carries the customer's lines, the reply and our last message: a
 * previous owner's personal chats are not his to read here (K10).
 */
export function draftsSeenBy(viewer: WebViewer) {
  return seesAllTg(viewer) ? undefined : eq(agentDrafts.managerUserId, viewer.id);
}

/**
 * A per-customer fact is the chat it was learned in (`source_ref.draftId`,
 * kept through every edit — web-kb `editKbFact`), so it is seen by whoever
 * may read that chat's drafts. A general fact is the company's, seen by
 * everybody the page admits. A per-customer fact with no draft to trace is
 * seen by the supervision view only — fail closed.
 *
 * And by the agent's CURRENT owner, every one (ident fix F13): the knowledge
 * search serves a per-customer fact by its CLIENT, whichever account learned
 * it (kb `kbSearch`), so after the owner moves to another account that
 * account's drafts may state a fact the previous one was taught. What his
 * runs may say, he must be able to read, correct and retire — never only a
 * super_admin. It is a distilled sentence he approved for the customer, not
 * the chat it came from: the drafts (the customer's lines, our last message)
 * stay behind `draftsSeenBy`.
 */
export function factSeenBySql(viewer: WebViewer) {
  if (seesAllTg(viewer)) return sql`true`;
  return sql`(${kbFacts}.scope = 'general' OR EXISTS (
    SELECT 1 FROM agent_drafts fd
     WHERE fd.id::text = ${kbFacts}.source_ref->>'draftId' AND fd.manager_user_id = ${viewer.id}::uuid)
    OR EXISTS (SELECT 1 FROM agent_config ac WHERE ac.id = 1 AND ac.owner_user_id = ${viewer.id}::uuid))`;
}

/** A draft nobody has decided yet: what a card with ✅ ✏️ ❌ 🙋 is drawn from. */
const LIVE_DRAFT = ['pending', 'editing'] as const;

/**
 * The card still stands on the page with its buttons. A press redraws the page only while it does (web-actions `run`):
 * redrawn without it, the page would take the card away together with what the press had just said on it.
 */
export async function draftStillLive(draftId: string): Promise<boolean> {
  if (!isUuidShaped(draftId)) return false;
  const [d] = await db.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, draftId));
  return d !== undefined && (LIVE_DRAFT as readonly string[]).includes(d.status);
}

/**
 * The page's three draft lists. «Kutilmoqda» = live drafts that are not a
 * question to him; «Savollar» = live drafts that ARE one (`needs_owner`), plus
 * answered ones whose «remember this?» is still open; the approved replies
 * still waiting to leave sit under «Kutilmoqda» with their cancel.
 */
export async function webDrafts(viewer: WebViewer, now = new Date()): Promise<{
  pending: WebDraft[];
  questions: WebDraft[];
  remember: WebDraft[];
  waiting: WebDraft[];
}> {
  const seen = draftsSeenBy(viewer);
  const reader = await pageReader(viewer.id);
  // The drafts alone, and each one's reply as ONE row read after (outbox-parts `outboxTurnRowsFor`): since 0159 a
  // reply is a row per PART, so a join on `draft_id` would list a turn of three three times (stage 1b P1).
  const drafts = () =>
    db
      .select({ d: agentDrafts, holder: users.fullName })
      .from(agentDrafts)
      .innerJoin(users, eq(users.id, agentDrafts.managerUserId));
  // A turn still on its way: some row of it waiting or in Telegram's hands — its head first, a part released after
  // the one before it went included. Ordered by when it moves next: the row on its way (`agent`/`sending`), else the
  // parked one (a part an older listener left behind, which the sweep's net releases). The draft is named as
  // `${agentDrafts}.id`, the house rule (#128): drizzle writes a column bare in a single-table select's FIELDS, and
  // there `draft_id = id` would bind to the subquery's own row. In this WHERE and ORDER BY it is qualified either way
  // — the rule is for wherever the fragment moves next.
  const onItsWay = sql`EXISTS (SELECT 1 FROM agent_outbox w
     WHERE w.draft_id = ${agentDrafts}.id AND w.status IN ('agent', 'sending', 'parked') AND ${wordsOnlySql(sql.raw('w'))})`;
  const movesAt = sql`(SELECT coalesce(min(w.next_step_at) FILTER (WHERE w.status <> 'parked'), min(w.next_step_at))
      FROM agent_outbox w WHERE w.draft_id = ${agentDrafts}.id AND w.status IN ('agent', 'sending', 'parked') AND ${wordsOnlySql(sql.raw('w'))})`;
  const [liveRows, waitingRows, rememberRows] = await Promise.all([
    drafts()
      .where(and(seen, inArray(agentDrafts.status, [...LIVE_DRAFT])))
      .orderBy(desc(agentDrafts.createdAt))
      .limit(LIST_CAP),
    drafts()
      .where(and(seen, eq(agentDrafts.status, 'approved'), onItsWay))
      .orderBy(asc(movesAt))
      .limit(LIST_CAP),
    drafts()
      .where(
        and(
          seen,
          // An answer of his own the customer got — or his ✍️ answer to the AI's question, whatever became of the
          // question since (spec SPEC-P1-v2 §2.3: the bot offers the same three under its acknowledgement).
          or(
            and(eq(agentDrafts.status, 'approved'), eq(agentDrafts.needsOwner, true), sql`${agentDrafts.finalBody} IS NOT NULL`),
            sql`coalesce(${agentDrafts.policy}->'ownerAnswer'->>'text', '') <> ''`,
          ),
          sql`coalesce(${agentDrafts.policy}->>'kb', '') NOT IN ('saved', 'skipped')`,
          gte(agentDrafts.updatedAt, new Date(now.getTime() - 7 * 86_400_000)),
        ),
      )
      .orderBy(desc(agentDrafts.updatedAt))
      .limit(20),
  ]);
  const turns = await outboxTurnRowsFor([...liveRows, ...waitingRows, ...rememberRows].map((r) => r.d.id));
  const o = (id: string) => turns.get(id) ?? null;
  // What each live draft's 🙋 would take back with it: the chat's approved replies still waiting (F10) — counted by
  // REPLY, the rows `takeChatInTx` cancels (every part still waiting, `OUTBOX_WAITING`) one per draft.
  const peers = [...new Set(liveRows.map((r) => r.d.peerId))];
  const waitingCounts = peers.length
    ? await db
        .select({
          managerUserId: agentOutbox.managerUserId,
          peerId: agentOutbox.peerId,
          n: sql<number>`count(DISTINCT ${agentOutbox.draftId})::int`,
        })
        .from(agentOutbox)
        .where(and(inArray(agentOutbox.status, [...OUTBOX_WAITING]), inArray(agentOutbox.peerId, peers), wordsOnlySql()))
        .groupBy(agentOutbox.managerUserId, agentOutbox.peerId)
    : [];
  const waitingIn = new Map(waitingCounts.map((w) => [`${w.managerUserId}:${String(w.peerId)}`, Number(w.n)]));
  // Each card's «o'zi yuborish» state in one query — the bot's card and this one say the same line.
  const autos = await autoCardStatesFor([...liveRows, ...waitingRows].map((r) => r.d.id));
  // The lines a card reads for itself — only the drafts whose refusal names a figure or a card (card-io `cardReadsFor`).
  const reads = new Map(
    await Promise.all(
      [...liveRows, ...waitingRows, ...rememberRows]
        .filter((r) => r.d.actionError !== null)
        .map(async (r) => [r.d.id, await cardReadsFor(r.d)] as const),
    ),
  );
  // Whose deeds the cards tell, in one read for the page — none when nothing on it names a person (review OWN-1).
  const takenBack = await takenBackByOf([...turns.values()]);
  const names = await personNames([...[...liveRows, ...waitingRows, ...rememberRows].flatMap((r) => deedsOf(r.d)), ...takenBack.values()]);
  const deeds = { names, takenBack };
  const live = liveRows.map((r) =>
    toWeb(
      r.d,
      o(r.d.id),
      r.holder,
      reader,
      waitingIn.get(`${r.d.managerUserId}:${String(r.d.peerId)}`) ?? 0,
      autos.get(r.d.id) ?? null,
      reads.get(r.d.id),
      deeds,
    ),
  );
  return {
    pending: live.filter((d) => !d.needsOwner),
    questions: live.filter((d) => d.needsOwner),
    remember: rememberRows.map((r) => toWeb(r.d, o(r.d.id), r.holder, reader, 0, null, reads.get(r.d.id), deeds)),
    waiting: waitingRows.map((r) => toWeb(r.d, o(r.d.id), r.holder, reader, 0, autos.get(r.d.id) ?? null, reads.get(r.d.id), deeds)),
  };
}

export interface WebKbFact {
  id: string;
  scope: 'general' | 'client' | 'lead';
  /** «GS777 · Ali» / «Lid: Bobur» — whose fact a per-customer one is. */
  owner: string | null;
  question: string | null;
  answer: string;
  source: string;
  usesCount: number;
  createdAt: Date;
}

/** The knowledge the agent may state: every live fact the reader may see (`factSeenBySql`), general first, then each customer's. */
export async function webKbFacts(viewer: WebViewer): Promise<{ facts: WebKbFact[]; retired: number }> {
  const [rows, [retired]] = await Promise.all([
    db
      .select({
        id: kbFacts.id,
        scope: kbFacts.scope,
        question: kbFacts.question,
        answer: kbFacts.answer,
        source: kbFacts.source,
        usesCount: kbFacts.usesCount,
        createdAt: kbFacts.createdAt,
        clientCode: clients.clientCode,
        clientName: clients.name,
        leadName: leads.name,
      })
      .from(kbFacts)
      .leftJoin(clients, eq(clients.id, kbFacts.clientId))
      .leftJoin(leads, eq(leads.id, kbFacts.leadId))
      .where(and(isNull(kbFacts.retiredAt), factSeenBySql(viewer)))
      .orderBy(sql`CASE ${kbFacts.scope} WHEN 'general' THEN 0 ELSE 1 END`, asc(kbFacts.createdAt))
      .limit(300),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(kbFacts)
      .where(and(sql`${kbFacts.retiredAt} IS NOT NULL`, factSeenBySql(viewer))),
  ]);
  return {
    facts: rows.map((r) => ({
      id: r.id,
      scope: r.scope as WebKbFact['scope'],
      owner:
        r.scope === 'client'
          ? [r.clientCode, r.clientName].filter(Boolean).join(' · ')
          : r.scope === 'lead'
            ? `Lid: ${r.leadName ?? '—'}`
            : null,
      question: r.question,
      answer: r.answer,
      source: r.source,
      usesCount: r.usesCount,
      createdAt: r.createdAt,
    })),
    retired: Number(retired?.n ?? 0),
  };
}

/** Who may be the agent's account: a colleague who can sign in and holds a live Telegram connection here. */
export async function ownerCandidates(): Promise<{ id: string; name: string; tgPhone: string }[]> {
  const rows = await db
    .select({ id: users.id, name: users.fullName, tgPhone: tgAccounts.tgPhone })
    .from(tgAccounts)
    .innerJoin(users, eq(users.id, tgAccounts.managerUserId))
    .where(and(sql`${tgAccounts.status} <> 'signed_out'`, sql`${tgAccounts.sessionEnc} IS NOT NULL`, canLogInSql()))
    .orderBy(asc(users.fullName));
  return rows;
}

export interface AgentToday {
  /** Inbound runs today — what `daily_draft_cap` counts (run.ts `reserve`). */
  runs: number;
  drafts: number;
  errors: number;
  /** input + output + cache-write tokens today — what `daily_token_cap` counts. */
  tokens: number;
  /** AI sends today on the owner's account, against the day's ceiling (decide.ts's budget). */
  sends: number;
  sendCeiling: number;
}

/**
 * Today's usage — the reservation's own counts and the ✅'s own budget, read
 * from the ONE module both caps ask (today.ts, #513): what the page prints is
 * what the next run and the next ✅ are refused by.
 */
export async function agentToday(config: AgentConfig, now = new Date()): Promise<AgentToday> {
  const dayStart = tashkentDayStart(tashkentDay(now)).toISOString();
  const caps = await readSendCaps();
  const [counts, budget] = await Promise.all([
    dayRunCounts(dayStart, null),
    config.ownerUserId ? sendsToday(config.ownerUserId, config.startedAt, now, caps.dayCap) : Promise.resolve({ used: 0, ceiling: 0 }),
  ]);
  return {
    runs: counts.runs,
    drafts: counts.drafts,
    errors: counts.errors,
    tokens: counts.tokens,
    sends: budget.used,
    sendCeiling: budget.ceiling,
  };
}

/**
 * «AI qoidalari» on the Bilimlar tab (§17.14 e): what the agent follows that
 * is not a fact — each number read from where the agent reads it
 * (`AGENT_LIMITS`, `agent_config`, the flight's days from the one reader of
 * `agent_avia_days` — settings `aviaDays`, stage 1a P7), never typed twice.
 */
export interface AgentRules {
  truckMin: { m3: number; kg: number };
  avia: { minKg: number; daysMin: number; daysMax: number; usdPerKg: number | null; setAt: Date | null };
}

export function agentRules(config: Pick<AgentConfig, 'aviaUsdPerKg' | 'aviaRateSetAt'>, days: AviaDays): AgentRules {
  return {
    truckMin: { m3: AGENT_LIMITS.minShipment.m3, kg: AGENT_LIMITS.minShipment.kg },
    avia: {
      minKg: AGENT_LIMITS.avia.minKg,
      daysMin: days.min,
      daysMax: days.max,
      usdPerKg: config.aviaUsdPerKg,
      setAt: config.aviaRateSetAt,
    },
  };
}

/**
 * The AI seat as the page says it (SPEC-P2-v2 K4): nobody named, the seat IS the account the AI speaks from, or it
 * names somebody else since the holder was re-pointed — then every seat-only act is stopped until he names it again.
 */
export interface SeatPanel {
  state: 'none' | 'holds' | 'elsewhere';
  seatName: string | null;
  /** The seat's open-calc cap as stored (`agent_calc_open_limit`) — the number the super_admin's box shows. */
  openLimit: number | null;
}

export async function seatPanel(): Promise<SeatPanel> {
  const { seatAndHolder } = await import('../../platform/settings/agent-seat');
  const { readOpenCalcLimit } = await import('../../platform/settings/calc-cap');
  const { getSetting } = await import('../../platform/settings/service');
  const { seat, holder } = await seatAndHolder();
  const openLimit = readOpenCalcLimit(await getSetting('agent_calc_open_limit'));
  if (seat === null) return { state: 'none', seatName: null, openLimit };
  return { state: seat === holder ? 'holds' : 'elsewhere', seatName: await userName(seat), openLimit };
}

/**
 * «Ochiq hisoblar N/cap» — the owner's open calculation requests against the queue's per-requester cap (his Q10 ⭐):
 * the AI seat's own number while it holds, else 20 (`openCalcCapFor`, SPEC-P2-v2 §1.3 — the figure the queue
 * refuses at and the card and the bot print).
 */
export async function openCalcsFor(ownerUserId: string | null): Promise<{ open: number; cap: number }> {
  const cap = await openCalcCapFor(ownerUserId);
  if (!ownerUserId) return { open: 0, cap };
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(calcRequests)
    .where(and(eq(calcRequests.requestedBy, ownerUserId), openRequests));
  return { open: Number(row?.n ?? 0), cap };
}

/**
 * «Sayt va /admin/tarif farq qiladi» (review money-3, his Q7 ⭐): a run in the
 * last seven days had its yo'lkira estimate refused because the website's
 * band and the table he edits disagree. The tool writes that sentence into
 * `tool_calls` (tools.ts `refuse`); this asks for it.
 */
export async function tariffMismatchSeen(now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const [row] = await db.execute<{ seen: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM agent_runs r, jsonb_array_elements(r.tool_calls) AS c
       WHERE r.created_at >= ${since}::timestamptz
         AND jsonb_typeof(r.tool_calls) = 'array'
         AND c->>'text' LIKE '%farq qiladi%') AS seen`);
  return row?.seen === true;
}

/** The last 30 days of drafts, counted by `agentStats`. */
export async function webStats(now = new Date()): Promise<AgentStats> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  // The machine's own presses are counted apart (stats `autoSent`) — read only once 0145 is there.
  const autoSent = (await agentAutoReady())
    ? sql<boolean>`EXISTS (SELECT 1 FROM agent_auto_verdicts v WHERE v.draft_id = ${agentDrafts}.id AND v.state = 'pressed')`
    : sql<boolean>`false`;
  const rows = await db
    .select({
      status: agentDrafts.status,
      kind: agentDrafts.kind,
      edited: sql<boolean>`${agentDrafts.finalBody} IS NOT NULL`,
      // The reply's status as ONE turn (outbox-parts `turnStatusSql`) — a join on `draft_id` counts a turn of three
      // parts three times since 0159 (stage 1b P1).
      outboxStatus: turnStatusSql(sql`${agentDrafts}.id`),
      category: agentDrafts.category,
      autoSent,
      // A draft an owner-started run wrote — his ✍️ answer's reply, his lesson's rewrite, a hand-back's question —
      // is counted apart (stats `ownerTriggered`, spec §3.7). A draft with no run (his 💵 price) is not one.
      ownerTriggered: sql<boolean>`coalesce(${agentRuns.trigger}, 'inbound') <> 'inbound'`,
      // A holding line the code sent with nobody's press (stats `systemBorn`, stage 1b P2).
      systemBorn: sql<boolean>`(${agentDrafts.policy} ->> 'system') IN ('holding', 'closing')`,
    })
    .from(agentDrafts)
    .leftJoin(agentRuns, eq(agentRuns.id, agentDrafts.runId))
    .where(gte(agentDrafts.createdAt, since));
  return agentStats(
    rows.map((r) => ({
      ...r,
      edited: r.edited === true,
      autoSent: r.autoSent === true,
      ownerTriggered: r.ownerTriggered === true,
      systemBorn: r.systemBorn === true,
    })),
  );
}

export interface OwnerAccountState {
  accountId: string;
  pausedAt: Date | null;
  pausedKind: string | null;
  pauseReason: string | null;
  floodUntil: Date | null;
  /** Telegram's wait is still in force now. */
  floodActive: boolean;
  /** The listener's agent pump has not stamped within `pumpFreshMs` — ✅ is refused (`listener_behind`). */
  listenerBehind: boolean;
  agentPumpAt: Date | null;
  /**
   * The owner's Telegram is connected (not signed out, a session stored). False: the agent drafts NOTHING — the
   * listener runs only on connected accounts — and that, not a stale listener, is what the page says.
   */
  connected: boolean;
}

export async function ownerAccountState(ownerUserId: string | null, now = new Date()): Promise<OwnerAccountState | null> {
  if (!ownerUserId) return null;
  const g = await guardForUser(ownerUserId);
  if (!g) return null;
  const connected = await agentOwnerConnected(ownerUserId);
  return {
    connected,
    accountId: g.accountId,
    pausedAt: g.pausedAt,
    pausedKind: g.pausedKind,
    pauseReason: g.pauseReason,
    floodUntil: g.floodUntil,
    floodActive: g.floodUntil !== null && g.floodUntil.getTime() > now.getTime(),
    agentPumpAt: g.agentPumpAt,
    listenerBehind: !g.agentPumpAt || now.getTime() - g.agentPumpAt.getTime() > AGENT_LIMITS.pumpFreshMs,
  };
}

export interface PausedAccount {
  pausedAt: Date;
  pausedKind: string | null;
  pauseReason: string | null;
}

/**
 * Every paused Telegram account, by account id — for the /suhbatlar bridge
 * panel (review regression-11). A pause is a property of the ACCOUNT, any
 * manager's (his Q13 ⭐), so this reads them all; who may clear one is the
 * panel's and the service's question. Empty when 0138 has not landed, and on
 * a read that fails — the bridge panel must render regardless.
 */
export async function pausedAccounts(): Promise<Map<string, PausedAccount>> {
  if (!(await agentTablesReady())) return new Map();
  try {
    const rows = await db
      .select({
        accountId: tgAccountGuard.accountId,
        pausedAt: tgAccountGuard.pausedAt,
        pausedKind: tgAccountGuard.pausedKind,
        pauseReason: tgAccountGuard.pauseReason,
      })
      .from(tgAccountGuard)
      .where(sql`${tgAccountGuard.pausedAt} IS NOT NULL`);
    return new Map(
      rows.map((r) => [r.accountId, { pausedAt: r.pausedAt!, pausedKind: r.pausedKind, pauseReason: r.pauseReason }]),
    );
  } catch {
    return new Map();
  }
}

/** A person's name for the settings card — the owner may have disconnected and left the candidates list. */
export async function userName(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [row] = await db.select({ name: users.fullName }).from(users).where(eq(users.id, userId));
  return row?.name ?? null;
}

/**
 * Where a reply the machine approved is (fix pass B, C6) — read from its outbox
 * row, the card's own fact: Telegram took it ('sent'), still on its way
 * ('going': with the pump, or being sent), or Telegram's answer was lost
 * ('unclear': it may well be in the chat, and is never re-sent). A reply that
 * never left — taken back, expired, refused — is not one of them: it is his.
 */
export type AutoDelivery = 'sent' | 'going' | 'unclear';

/** One reply the machine approved by itself — the panel's list, each with where it is. */
export interface AutoSentRow {
  draftId: string;
  managerUserId: string;
  /** «GS777 · Ali Valiyev» — the card's own label for the customer. */
  customerLabel: string;
  pressedAt: Date;
  /**
   * The words it approved, as the card drew them (`digestBody` — a turn's parts with the separator between them), in
   * the reader's sight (law 4 — a figure his cards mask, this list masks too).
   */
  text: string;
  delivery: AutoDelivery;
  /** When Telegram took it — 'sent' only. */
  sentAt: Date | null;
  /** He said «👎 Xato edi» on it. */
  bad: boolean;
  /** What the AI knew when it wrote it (versions.ts). */
  version: number | null;
  /** Where the conversation is read. */
  chatHref: string | null;
}

/** The «🤖 O‘zi yuborish» panel on the settings tab (§18.3, his answer of 2026-11-11). */
export interface AutoPanel {
  config: AutoConfig;
  armedByName: string | null;
  /**
   * Is the agent's account marked «Ish raqami» (fix pass B, C9)? While it is
   * not, nothing goes by itself whatever the switch says — the gate refuses
   * every reply — and arming is refused: the panel says so BEFORE he presses.
   */
  workAccount: boolean;
  /**
   * Today (Tashkent) on the agent's account, by the reply drafts its runs wrote:
   * approved by the machine and gone to the customer (`sent`), on its way
   * (`going`), Telegram's answer lost (`unclear`), stopped by his ⏸, still
   * counting down, and every other one — left to him (not eligible, refused
   * at the press, decided by him before the timer, a machine-approved reply
   * that never left). «O‘zi yubordi» counts only what went (fix pass B, C6).
   */
  today: { sent: number; going: number; unclear: number; paused: number; waiting: number; left: number };
  sent: AutoSentRow[];
  /** 0148 has landed: the «Narx» box and the daily count's own field are offered (one migration behind they are not). */
  fullReady: boolean;
  /** 0149 has landed: the «Hisoblatish» and «VED narxi» boxes are offered (SPEC-P2-v2 §4.2). */
  p2Ready: boolean;
}

/**
 * A turn's status as the panel's delivery — null: the reply never left (or, one migration behind, nothing). `partsSent`:
 * a turn that ended unsent after some of its parts went (stage 1b P1 — a newer line of the customer's, a door) reached
 * the customer with the machine's words, and is 'sent', as its card's «🤖 O‘zi yuborildi» says (auto-card
 * `autoPressedPrefix`). Its 'sent' in SQL is outbox-parts `turnReachedSql` — the counts below and the morning line ask
 * that one, and `tests/integration/agent-parts.integration.test.ts` holds the two against each other.
 */
export function deliveryOf(status: string | null, partsSent = 0): AutoDelivery | null {
  if (status === 'sent') return 'sent';
  if (status === 'unknown') return 'unclear';
  // No outbox row under a machine approval is a reply the ✅ queued and nobody has read since: on its way.
  if (status === null || status === 'agent' || status === 'sending') return 'going';
  if (partsSent > 0) return 'sent';
  return null;
}

const AUTO_SENT_SHOWN = 20;

/**
 * What the panel reads — null when 0145 has not landed (the page is then
 * exactly today's). The counts are the AGENT's account's, the one the layer
 * speaks from; the sent replies are listed only where the reader may read the
 * chat (`draftsSeenBy`, K10).
 */
export async function autoPanel(viewer: WebViewer, ownerUserId: string | null, now = new Date()): Promise<AutoPanel | null> {
  const config = await readAutoConfig();
  if (!config) return null;
  const dayStart = tashkentDayStart(tashkentDay(now));
  // The machine's approvals by where their reply is (fix pass B, C6) — read as ONE turn per draft (`turnStatusSql`):
  // since 0159 a reply is an outbox row per PART, and a join on `draft_id` would count a turn of three three times
  // (stage 1b P1). `deliveryOf`'s rule in SQL. A reply that never left (❌ «Bekor qilish», 🙋, a disarm, Telegram's
  // refusal — fix pass A) is his decision: counted with what was left to him, never listed.
  const pressed = eq(agentAutoVerdicts.state, 'pressed');
  const turn = turnStatusSql(sql`${agentAutoVerdicts}.draft_id`);
  const sent = sql`${pressed} AND ${turnReachedSql(sql`${agentAutoVerdicts}.draft_id`)}`;
  const going = sql`${pressed} AND (${turn} IS NULL OR ${turn} IN ('agent', 'sending'))`;
  const unclear = sql`${pressed} AND ${turn} = 'unknown'`;
  const [counts, rows, armedByName, account, sight] = await Promise.all([
    ownerUserId
      ? db
          .select({
            sent: sql<number>`count(*) FILTER (WHERE ${sent})::int`,
            going: sql<number>`count(*) FILTER (WHERE ${going})::int`,
            unclear: sql<number>`count(*) FILTER (WHERE ${unclear})::int`,
            paused: sql<number>`count(*) FILTER (WHERE ${agentAutoVerdicts.state} = 'stopped' AND ${agentAutoVerdicts.outcome} = 'pause')::int`,
            // Counting down means a LIVE reply: a row whose draft the chat retired waits only for the sweep to
            // call it gone (auto-send `pressOne`), and is his already.
            waiting: sql<number>`count(*) FILTER (WHERE ${agentAutoVerdicts.state} IN ('waiting', 'pressing') AND ${agentDrafts.status} = 'pending')::int`,
            total: sql<number>`count(*)::int`,
          })
          .from(agentAutoVerdicts)
          .innerJoin(agentDrafts, eq(agentDrafts.id, agentAutoVerdicts.draftId))
          .where(and(eq(agentAutoVerdicts.managerUserId, ownerUserId), gte(agentAutoVerdicts.createdAt, dayStart)))
      : Promise.resolve([]),
    db
      .select({ v: agentAutoVerdicts, d: agentDrafts })
      .from(agentAutoVerdicts)
      .innerJoin(agentDrafts, eq(agentDrafts.id, agentAutoVerdicts.draftId))
      .where(and(sql`(${sent} OR ${going} OR ${unclear})`, draftsSeenBy(viewer)))
      .orderBy(desc(agentAutoVerdicts.pressedAt))
      .limit(AUTO_SENT_SHOWN),
    userName(config.armedBy),
    ownerUserId
      ? db.select({ work: tgAccounts.workAccount }).from(tgAccounts).where(eq(tgAccounts.managerUserId, ownerUserId))
      : Promise.resolve([]),
    cardSightFor(viewer.id),
  ]);
  const c = counts[0];
  // Each listed reply's turn as one row — its delivery and the moment Telegram took the turn's last part.
  const turns = await outboxTurnRowsFor(rows.map((r) => r.d.id));
  const fullReady = await agentFullP1Ready();
  const p2Ready = fullReady && (await agentFullP2Ready());
  const n = (x: number | undefined) => Number(x ?? 0);
  const today = { sent: n(c?.sent), going: n(c?.going), unclear: n(c?.unclear), paused: n(c?.paused), waiting: n(c?.waiting) };
  return {
    config,
    armedByName,
    workAccount: account[0]?.work === true,
    fullReady,
    p2Ready,
    today: {
      ...today,
      left: Math.max(0, n(c?.total) - today.sent - today.going - today.unclear - today.paused - today.waiting),
    },
    sent: rows.flatMap(({ v, d }) => {
      const t = turns.get(d.id) ?? null;
      const delivery = deliveryOf(t?.status ?? null, t?.partsSent ?? 0);
      if (!delivery) return [];
      return [
        {
          draftId: d.id,
          managerUserId: d.managerUserId,
          customerLabel: ((d.policy ?? {}) as { card?: { customerLabel?: string } }).card?.customerLabel ?? '—',
          pressedAt: v.pressedAt ?? v.createdAt,
          text: priceWordsFor(sight, digestBody(d)),
          delivery,
          sentAt: delivery === 'sent' ? (t?.lastSentAt ?? null) : null,
          bad: v.feedback === 'bad',
          version: versionOfPolicy(d.policy),
          chatHref: chatHrefOf(d),
        },
      ];
    }),
  };
}
