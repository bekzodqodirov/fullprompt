import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import {
  agentCalcLinks,
  agentConversations,
  agentDrafts,
  agentOutbox,
  calcRequests,
  notifications,
  tgMessageFlags,
  tgMessages,
} from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { clipText } from '../../platform/telegram/format';
import { parseTypedMoney } from '../calc/money-input';
import { clientCardLineOf } from './calc-markup';
import { agentRunning, readAgentConfig } from './config';
import { chatIdentity, identityLabel } from './context';
import { calcAnswerOverLive, calcAnswerSourceKey, createDraft, requestRecalculated, type CalcChainOver, type DraftPolicyJson } from './drafts';
import { AGENT_LOCALES, detectLocale, type AgentLocale } from './locale';
import { WAREHOUSE_SENTENCES } from './policy';
import { ownerPolicyFor } from './policy-input';
import { concessionReplyText, priceReplyText } from './price-reply';
import { editAgentCopies } from './purge';
import { JOB_AGENT_CALC_ANSWER, JOB_AGENT_HAND_BACK, type AgentCalcAnswerJob, type AgentHandBackJob } from './queues';
import { handRanOut, heldByOther, type DraftHand } from './hand';
import { calcFromOurWarehouse } from './types';
import { anchorAgeWords, anchorMaxAgeMsForTrigger } from './anchor-clock';
import { isTashkentNight, nextTashkentMorning } from './send-step';
import { AGENT_LIMITS } from './limits';
import { cancelDraftRows, draftsOf, OUTBOX_WAITING, outboxTurnsFor, partNoSql, turnPartSentSql, turnStatusSql } from './outbox-parts';
import { PART_JOIN } from './turn';
import { AUTO_REFUSAL_WORDS } from './auto-gate';
import type { Ineligible } from './eligibility';
import type { RunDeps, RunResult } from './run';
import { notifySeatCard, priceWordsFor } from './seat-cards';
import { cardReaders, maySpeakForSeat, type CardSight } from './speakers';
import { sightWords } from './sight-words';

/**
 * The calculation loop (his 8, regression-5, money-4, money-7).
 *
 * The agent sends a job to the VED queue through the bot's own door; when the
 * VED answers — «Готово», a seal, a hand-back, a recalculation, and the AI-VED
 * pre-pass's estimate labelled «rasmiy emas» (his Q5 ⭐ c) — the AGENT OWNER
 * hears it as `AgentCalcAnswered`: its own type, so a «vazifalar» mute never
 * swallows the one message decision 8 exists for, and with NO exceptUserId, so
 * pressing Готово himself still gives him the door (his Q15 ⭐). Resolved through
 * the CHAIN ROOT: a correction is a new request, and its answer still belongs
 * to the chat that asked.
 *
 * The answer's figure is HIS to read (he is the owner) and is never a source
 * the machine may quote (leak-10): «💵 Narx yozaman» turns the dollars HE
 * types into one deterministic sentence for the customer (`priceReplyText`)
 * — no model call between his number and the customer, and, by his 6 b
 * (2026-10-24), nothing written on the deal card: no offer row, no floor
 * approval, no upsale. The price goes to the customer only.
 */

export type CalcEvent = 'done' | 'sealed' | 'returned' | 'recalc' | 'estimate';

const SECTION_WORDS: Record<string, string> = { yolkira: "yo'lkira", rastamojka: 'rastamojka', podklyuch: 'podklyuch' };

/** A card's words for one reader's sight (`announceAgentCalc`); `same` when no figure in them is sight-bound. */
type SightText = (sight: CardSight) => string;
const same = (text: string): SightText => () => text;

/** The requests a correction replaces, nearest first: walk `supersedes_request_id` up (#923). */
export async function chainAncestors(requestId: string): Promise<string[]> {
  const up: string[] = [];
  let id = requestId;
  for (let i = 0; i < 20; i++) {
    const [row] = await db
      .select({ parent: calcRequests.supersedesRequestId })
      .from(calcRequests)
      .where(eq(calcRequests.id, id));
    if (!row?.parent) break;
    id = row.parent;
    up.push(id);
  }
  return up;
}

/** The chain's root (a correction is a new request, #923). */
export async function chainRoot(requestId: string): Promise<string> {
  return (await chainAncestors(requestId)).at(-1) ?? requestId;
}

async function linkFor(requestId: string) {
  const root = await chainRoot(requestId);
  const [link] = await db
    .select()
    .from(agentCalcLinks)
    .where(or(eq(agentCalcLinks.requestId, root), eq(agentCalcLinks.rootRequestId, root), eq(agentCalcLinks.requestId, requestId)))
    .orderBy(desc(agentCalcLinks.createdAt))
    .limit(1);
  return link ?? null;
}

/**
 * How the reply that SUBMITTED this request's chain reached the customer (SPEC-P2-v2 §1.2) — calc-price
 * `submitReplyOf`, the ONE rule the tool and every re-price ask too. Read through the link's draft and its turn:
 * the link is written by the landing, before the approval, so a press that lost after landing leaves a link whose
 * reply never went; and his ✏️ text in its place promised whatever he wrote, never the machine's price.
 */
async function linkReplyOf(requestId: string) {
  const link = await linkFor(requestId);
  const { submitReplyOf } = await import('./calc-price');
  return submitReplyOf(link?.draftId ?? null);
}

/**
 * Did the reply that SUBMITTED this request's chain reach the customer in the machine's own words? A VED answer is
 * priced to the customer (§2.3) only on such a chain: «javob kelishi bilan aytaman» was said there and nowhere else.
 */
export async function calcLinkReplySent(requestId: string): Promise<boolean> {
  return (await linkReplyOf(requestId)) === 'sent';
}

/**
 * The link the agent speaks through for this request's chain — or null when it does not: no link (the job is not one
 * the agent sent), or the chat is not on the agent owner's account. ONE test for both its readers: the announcement
 * below, and `agentSpeaksForCalc`, which the calc pings ask before they add the card's owner (R13).
 */
async function speakingLink(requestId: string, config: { ownerUserId: string | null }) {
  const link = await linkFor(requestId);
  if (!link || config.ownerUserId !== link.managerUserId) return null;
  return link;
}

/**
 * Does the AI sotuvchi speak for this job — will its owner hear the VED's answer as the agent's own card
 * (`AgentCalcAnswered`)? Resolved through the chain ROOT, so a correction of an agent job counts. The calc pings ask it
 * before they tell the card's owner too: beside the machine's pending price a plain «💵 X USD» invites a second, manual
 * quote (R13). The requester's own ping never asks it.
 */
export async function agentSpeaksForCalc(requestId: string): Promise<boolean> {
  const config = await readAgentConfig();
  if (!config) return false;
  return (await speakingLink(requestId, config)) !== null;
}

export interface AnnounceDeps {
  /** Tests: the hand-back's and the VED answer's job sender (pg-boss's `enqueue` otherwise). */
  enqueue?: (name: string, data: AgentHandBackJob | AgentCalcAnswerJob, options: { retryLimit: number; startAfter?: number }) => Promise<void>;
  /** Tests: the moment the VED answered — the night rule's clock (SPEC-P2-v2 §2.3). */
  now?: Date;
}

/**
 * Tell the agent owner a linked calculation moved. Best-effort: every caller
 * wraps this in its own catch, after its own push — the existing messages
 * must not wait on, or fail with, this one.
 */
export async function announceAgentCalc(
  requestId: string,
  event: CalcEvent,
  detail: { amountText?: string | null; reason?: string | null } = {},
  deps: AnnounceDeps = {},
): Promise<boolean> {
  const config = await readAgentConfig();
  if (!config) return false;
  const link = await speakingLink(requestId, config);
  if (!link) return false;
  const identity = await chatIdentity(link.managerUserId, link.peerId);
  const [req] = await db.select({ section: calcRequests.section }).from(calcRequests).where(eq(calcRequests.id, requestId));
  const section = SECTION_WORDS[req?.section ?? ''] ?? req?.section ?? '';
  const who = identityLabel(identity);
  // A retirement that fails must not cost him the message itself — which
  // already says the old price no longer stands.
  const held =
    event === 'recalc'
      ? await retirePricesOf(link, requestId).catch((err: unknown) => {
          logger.error({ err, requestId }, '[agent] price drafts not retired on recalc');
          return [];
        })
      : [];
  // The VED's answer priced for the customer by the machine (SPEC-P2-v2 §2.3) — on «Готово» and a seal only, never the
  // AI-VED estimate («rasmiy emas»), a recalculation or a hand-back. The line says what the AI will say, or why not;
  // the job is QUEUED, never run inside the VED's request.
  // A failure here must not cost him the announcement itself: he still gets the figure and the 💵 door.
  const price =
    event === 'done' || event === 'sealed'
      ? await queueCalcAnswer(link, requestId, config, deps).catch((err: unknown) => {
          logger.error({ err, requestId }, '[agent] calc answer not priced');
          return null;
        })
      : null;
  const priceLine = price ?? same("Narx bersangiz bo'ladi.");
  // One text per reader's sight (stage 1b P3, law 4 — his answer 17 a): the VED's figure (the answer, the seal, the
  // AI-VED estimate) is read by the owner and by the VED's sight, never by a seller's; the client price on the price
  // line the other way round (`queueCalcAnswer`); the two together by the owner alone. `vedFigure` is the sight that
  // may read the VED's figure.
  const vedFigure = (s: CardSight) => s !== 'own';
  const figureLine = (s: CardSight) => (vedFigure(s) ? `${section}: ${detail.amountText ?? '—'}` : section);
  const joinLines = (...ls: string[]) => ls.filter((l) => l !== '').join('\n');
  const lines: Record<CalcEvent, SightText> = {
    done: (s) => joinLines(`💵 Hisob javobi keldi — ${who}`, figureLine(s), priceLine(s)),
    sealed: (s) => joinLines(`💵 Hisob muhrlandi — ${who}`, figureLine(s), priceLine(s)),
    estimate: (s) =>
      joinLines(
        `🤖 AI-VED taxmini (rasmiy emas) — ${who}`,
        figureLine(s),
        vedFigure(s) ? 'VED javobini kuting yoki shu bilan narx bering.' : 'VED javobini kuting.',
      ),
    returned: same(`🔁 VED hisobni qaytardi — ${who}\n${detail.reason ?? ''}`),
    recalc: (s) =>
      `🔄 Qayta hisoblanmoqda — ${who}\n${section}: eski narx endi amal qilmaydi.` +
      held.map((h) => heldPriceLine(h, s)).join(''),
  };
  // The pair's card (stage 1b P3): the holder on a personal account, the supervisor (and later the deputy) on the AI
  // seat — each its own row, each in its own sight.
  await notifySeatCard({
    managerUserId: link.managerUserId,
    type: 'AgentCalcAnswered',
    text: lines[event],
    extra: { requestId, priceable: event === 'done' || event === 'sealed' || event === 'estimate', event },
  });
  await db
    .update(agentCalcLinks)
    .set({ lastNotifiedKind: event, lastNotifiedAt: new Date() })
    .where(eq(agentCalcLinks.requestId, link.requestId));
  if (event === 'returned' && agentRunning(config)) {
    // The hand-back's question goes to the CUSTOMER as a draft he approves —
    // the seller-facing reason is the model's instruction, never the reply.
    // QUEUED, never run here (review regression-3): this is called from the
    // VED's «Qaytarish», and a model run inline made the VED's button — and
    // the seller's «↩️ Ma'lumot to'ldiring» task behind it — wait on the
    // model for as long as the model took. The worker runs it; retryLimit 0
    // because a re-delivered model call is a second bill, and the run's own
    // source_key UNIQUE keeps one hand-back one draft.
    const job: AgentHandBackJob = {
      managerUserId: link.managerUserId,
      peerId: String(link.peerId),
      requestId,
      // By code points (review P2F-5): a UTF-16 `slice` halves an emoji the
      // hand-back's own clip let through, and the job's jsonb refuses the
      // lone surrogate.
      reason: clipText(detail.reason ?? '', 500),
    };
    const send = deps.enqueue ?? (async (name, data, options) => (await import('../../platform/jobs/boss')).enqueue(name, data, options));
    await send(JOB_AGENT_HAND_BACK, job, { retryLimit: 0 }).catch((err: unknown) =>
      logger.error({ err, requestId }, '[agent] hand-back not queued'),
    );
  }
  return true;
}

/** What a replaced answer's card says once its «💵 Narx yozaman» is gone (`retirePricesOf`). */
export const REPLACED_ANSWER_LINE = '🔄 VED qayta hisoblayapti — bu javobga endi narx yozilmaydi. Yangi javob kelganda narx bering.';

/**
 * A recalculation started on the chain a 💵 price was typed on (review A1).
 * Every PENDING price draft of this chat priced on a request the correction
 * replaces is retired — `superseded`, its card saying why — so a ✅ on the old
 * card is refused as «not live», never sent. And a price he already APPROVED
 * that is still waiting to go (the night hold, the gaps) does not go either
 * (answers review): the figure answers a request that no longer stands, the
 * send step refuses it as `offer_gone` (drafts `draftOfferStands`), and it is
 * cancelled HERE already — the compare-and-set on 'agent' that every withdraw
 * uses (config's `agent_off`), so a row the listener has claimed is the one
 * in flight and is let finish — so its card says so now rather than reading
 * «08:30 da ketadi» until the morning it would have been refused. Returns
 * those, as the ping names them.
 *
 * And the answer cards of the requests it replaces lose their «💵 Narx
 * yozaman» (`priceable` — what `agentButtons` draws the door from, and what a
 * swipe-reply to the card is resolved by, bot-door `agentCardFor`): the door
 * refuses a figure typed on a replaced answer (`recalculated`), and a button
 * that can only be refused is a button that lies. The card says why, on the
 * row a copy not yet sent goes out with (it is not sent — the recalculation's
 * own ping says it all) and on the copies already sent.
 */
async function retirePricesOf(
  link: { managerUserId: string; peerId: bigint },
  requestId: string,
): Promise<HeldPrice[]> {
  const replaced = await chainAncestors(requestId);
  if (replaced.length === 0) return [];
  const ids = sql.join(replaced.map((id) => sql`${id}`), sql`, `);
  // His 💵 (`priceRequestId`) and the machine's VED price (`memory.calcPrices`, SPEC-P2-v2 §2.5) — whatever the
  // draft's kind: a reply that quoted a request the correction replaces is retired as his figure is.
  const priced = sql`(${agentDrafts.policy}->>'priceRequestId' IN (${ids})
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${agentDrafts.policy}->'memory'->'calcPrices') = 'array'
                                                       THEN ${agentDrafts.policy}->'memory'->'calcPrices' ELSE '[]'::jsonb END) e
                WHERE e->>'requestId' IN (${ids})))`;
  const mine = and(eq(agentDrafts.managerUserId, link.managerUserId), eq(agentDrafts.peerId, link.peerId), priced);
  const retired = await db
    .update(agentDrafts)
    .set({ status: 'superseded', policy: sql`${agentDrafts.policy} || ${JSON.stringify({ stale: 'recalc' })}::jsonb`, updatedAt: new Date() })
    .where(and(mine, eq(agentDrafts.status, 'pending')))
    .returning({ id: agentDrafts.id });
  // The whole waiting turn (stage 1b P1): its head and every part still parked behind it — a part already in Telegram's
  // hands (`sending`) goes, as the one row in flight always did.
  const withdrawn = await db
    .update(agentOutbox)
    .set({ status: 'cancelled', lastError: 'offer_gone: the priced request was recalculated' })
    .where(
      and(
        inArray(agentOutbox.status, [...OUTBOX_WAITING]),
        inArray(
          agentOutbox.draftId,
          db.select({ id: agentDrafts.id }).from(agentDrafts).where(and(mine, eq(agentDrafts.status, 'approved'))),
        ),
      ),
    )
    .returning({ draftId: agentOutbox.draftId, body: agentOutbox.body, partNo: partNoSql() });
  const stopped = draftsOf(withdrawn);
  const kinds = stopped.length
    ? await db.select({ id: agentDrafts.id, kind: agentDrafts.kind }).from(agentDrafts).where(inArray(agentDrafts.id, stopped))
    : [];
  // How many parts each stopped turn has — a turn whose earlier parts went is said so (`heldPriceLine`).
  const turns = await outboxTurnsFor(stopped);
  const { refreshAgentCard } = await import('./card-io');
  for (const id of new Set([...retired.map((r) => r.id), ...stopped])) {
    await refreshAgentCard(id).catch((err: unknown) => logger.warn({ err, draftId: id }, '[agent] card not refreshed'));
  }
  // Only a card still offering the door: one closed by an earlier correction
  // of the same chain says so once. Every reader's copy (stage 1b P3, `cardReaders`): the holder's and the pair's —
  // the deputy's too, whether or not this card ever reached him (a row he never got is simply not found). A supervisor
  // replaced on the screen after the answer came keeps his copy's button — pressed, it is refused `recalculated` in
  // words (the door re-reads the chain).
  const readers = await cardReaders(link.managerUserId);
  const closed = await db
    .update(notifications)
    .set({
      payload: sql`${notifications.payload} || jsonb_build_object('priceable', false, 'text', coalesce(${notifications.payload}->>'text', '') || ${`\n\n${REPLACED_ANSWER_LINE}`}::text)`,
      status: sql`CASE WHEN ${notifications.status} = 'pending' THEN 'muted' ELSE ${notifications.status} END`,
      error: sql`CASE WHEN ${notifications.status} = 'pending' THEN 'recalculated before it was sent' ELSE ${notifications.error} END`,
    })
    .where(
      and(
        inArray(notifications.userId, readers),
        eq(notifications.type, 'AgentCalcAnswered'),
        sql`${notifications.payload}->>'requestId' IN (${sql.join(replaced.map((id) => sql`${id}`), sql`, `)})`,
        sql`(${notifications.payload}->>'priceable') = 'true'`,
      ),
    )
    // The payload as written — a `tg` the drain merged after any read of ours is in it (bot-door `closeRuleCards`).
    .returning({ id: notifications.id, type: notifications.type, payload: notifications.payload, userId: notifications.userId });
  await editAgentCopies(closed.map((c) => ({ ...c, payload: c.payload as Record<string, unknown> }))).catch((err: unknown) =>
    logger.warn({ err, requestId }, '[agent] replaced answer cards not edited'),
  );
  return stopped.map((id) => {
    const held = withdrawn.filter((w) => w.draftId === id).sort((a, b) => a.partNo - b.partNo);
    return {
      body: held.map((w) => w.body.trim()).filter((b) => b !== '').join(PART_JOIN),
      ai: kinds.find((k) => k.id === id)?.kind !== 'price',
      held: held.length,
      of: Math.max(turns.get(id)?.of ?? held.length, held.length),
    };
  });
}

/**
 * A price reply the recalculation stopped before the customer had all of it (`retirePricesOf`): the words that will not
 * go now — the turn's parts still waiting, in order, joined — whose figure it was, and how many of the turn's `of`
 * messages it stopped. `held < of`: the turn's first messages already went (or are going) — the price may be among them.
 */
export interface HeldPrice {
  body: string;
  ai: boolean;
  held: number;
  of: number;
}

/**
 * The recalculation message's line for one held price (`announceAgentCalc`) — whose figure, and how much of it went.
 * The held words are a reply to the customer, a client price in them: the VED's sight reads them masked (law 4,
 * `priceWordsFor`); the owner and a seller read them whole.
 */
export function heldPriceLine(held: HeldPrice, sight: CardSight = 'all'): string {
  const h = { ...held, body: priceWordsFor(sight, held.body) };
  const next = h.ai ? 'Yangi javob kelganda narx yana yoziladi.' : 'Yangi javob kelganda narx bering.';
  if (h.held < h.of) {
    // A turn of parts (stage 1b P1) stopped part-way: the customer already has its first messages.
    const whose = h.ai ? 'AI aytgan narxli javobning' : 'Siz bergan narxli javobning';
    return `\n⚠️ ${whose} ${h.of - h.held}/${h.of} xabari ketgan edi — qolgani endi yuborilmaydi: «${h.body}». Narx ketgan xabarda bo'lsa, mijozga aniqlab yozing. ${next}`;
  }
  return h.ai
    ? `\n⚠️ AI aytgan narx hali ketmagan edi — endi yuborilmaydi: «${h.body}». ${next}`
    : `\n⚠️ Siz bergan narx hali ketmagan edi — endi yuborilmaydi: «${h.body}». ${next}`;
}

/** The hand-back run's instruction — the VED's reason is for the model, never for the customer word for word. */
export function handBackInstruction(reason: string): string {
  return `VED hisobni qaytardi, sababi (ichki, mijozga so'zma-so'z aytma): «${reason}». Mijozdan yetishmayotganini qisqa so'ra.`;
}

/** How long the one retry of a hand-back waits — a tg-listen rebuild is minutes. */
export const HAND_BACK_RETRY_S = 300;

/** Why the AI wrote no question — the 🔁 follow-up's words, one per refusal (exhaustive); his ✍️ answer's too (owner-answer-job). */
export const NO_DRAFT_WORDS: Record<Ineligible, string> = {
  agent_off: "AI o'chirilgan",
  session_not_confirmed: 'eski serverdagi sessiya tasdiqlanmagan',
  listener_behind: "Telegram tinglovchisi (tg-listen) yangilanmagan",
  account_paused: "Telegram akkaunti to'xtatilgan (cheklov)",
  not_private_user: 'bu shaxsiy chat emas',
  no_owner: "chat mijoz yoki lidga bog'lanmagan",
  excluded: 'chat shaxsiy deb belgilangan',
  staff_peer: 'bu raqam hodimniki',
  muted: "bu chatda AI o'chirilgan",
  // The pair reads it, and nothing here says which of them is writing (review OWN-1).
  human_active: 'bu chatda odam yozishyapti',
  not_newest: 'mijoz yangi xabar yozdi',
  // The ordinary run's clock; a run on another clock says ITS age (`noQuestionWhy`'s `maxAgeMs`, SPEC-P2-v2 K2).
  too_old: tooOldWords(AGENT_LIMITS.anchorMaxAgeMs),
  auto_sent: 'mijozning avto-javobi',
  echo: 'aks-sado',
  // A stored refusal from before stage 1a — `eligibleForRun` says `loop` now.
  repeat: 'takror xabar',
  // J33: the one word for the one loop — the card's own (auto-gate `AUTO_REFUSAL_WORDS`).
  loop: AUTO_REFUSAL_WORDS.loop,
};

export interface HandBackDeps extends RunDeps {
  /** Tests: the retry's sender (pg-boss's `enqueue` otherwise). */
  requeue?: (job: AgentHandBackJob, startAfterS: number) => Promise<void>;
}

/**
 * The worker's side of `JOB_AGENT_HAND_BACK`: the owner-triggered run, keyed
 * by the request. A refusal is never silent (review A9): one that passes by
 * itself — the listener rebuilding — is tried once more a few minutes later,
 * and every run that ends without a question tells him so in words, beside
 * the 🔁 he already has, so the customer's missing answer does not wait on a
 * draft that is never coming.
 */
export async function handleHandBack(job: AgentHandBackJob, deps: HandBackDeps = {}) {
  const { passesByItself, runOwnerTriggered } = await import('./run');
  const out = await runOwnerTriggered(
    {
      trigger: 'hand_back',
      managerUserId: job.managerUserId,
      peerId: BigInt(job.peerId),
      sourceKey: `${job.requestId}:returned`,
      instruction: handBackInstruction(job.reason),
    },
    deps,
  );
  if (out.outcome === 'refused' && passesByItself(out.reason) && (job.attempt ?? 0) < 1) {
    const next: AgentHandBackJob = { ...job, attempt: (job.attempt ?? 0) + 1 };
    const send =
      deps.requeue ??
      (async (data: AgentHandBackJob, startAfterS: number) =>
        (await import('../../platform/jobs/boss')).enqueue(JOB_AGENT_HAND_BACK, data, { startAfter: startAfterS, retryLimit: 0 }));
    await send(next, HAND_BACK_RETRY_S);
    return out;
  }
  const why = noQuestionWhy(out, anchorMaxAgeMsForTrigger('hand_back'));
  if (why) await tellNoQuestion(job, why);
  return out;
}

/** «mijozning oxirgi xabari 24 soatdan eski» — in the age the run's own clock used (SPEC-P2-v2 K2). */
export function tooOldWords(maxAgeMs: number): string {
  return `mijozning oxirgi xabari ${anchorAgeWords(maxAgeMs)} eski`;
}

/**
 * Why a hand-back run left no question for the customer, in his words — or
 * null when there is nothing to tell: a draft, a duplicate delivery, the agent
 * switched off or not configured (no 🔁 reaches him then either). `maxAgeMs`:
 * the clock the run kept (`anchorMaxAgeMsForTrigger`) — «too old» says its age.
 */
export function noQuestionWhy(out: RunResult, maxAgeMs: number = AGENT_LIMITS.anchorMaxAgeMs): string | null {
  switch (out.outcome) {
    case 'refused':
      return out.reason === 'too_old' ? tooOldWords(maxAgeMs) : NO_DRAFT_WORDS[out.reason];
    case 'capped':
      // A cap is a guard against a runaway loop, never a money stop (stage 1a §4.6, his 10 c) — not «the budget».
      return 'bugungi AI chegarasi tugadi (xato halqasidan himoya, pul chegarasi emas)';
    case 'error':
      return 'AI xato qildi';
    case 'no_reply':
      return 'AI savol kerak emas deb topdi';
    case 'skipped':
      return out.reason === 'no_fresh_inbound' ? tooOldWords(maxAgeMs) : null;
    case 'draft':
    case 'stood_down':
    case 'rescheduled':
    case 'notice':
      return null;
  }
}

/** The 🔁's follow-up: no question was drafted, and why. */
async function tellNoQuestion(job: AgentHandBackJob, why: string): Promise<void> {
  const identity = await chatIdentity(job.managerUserId, BigInt(job.peerId));
  await notifySeatCard({
    managerUserId: job.managerUserId,
    type: 'AgentCalcAnswered',
    text: `🔁 AI mijozga savol yozmadi — ${identityLabel(identity)}\nSabab: ${why}.\nVED sababi: ${job.reason}\nMijozdan o'zingiz so'rang.`,
    extra: { requestId: job.requestId, priceable: false, event: 'returned' },
  });
}

/**
 * The VED answered a job the AI submitted (SPEC-P2-v2 §2.3): queue the customer's price — the VED figure plus his
 * markup, computed by code (calc-price) and said by the model through `calc_price` — and return the line his
 * announcement carries. Null: the announcement keeps today's «Narx bersangiz bo'ladi».
 *
 * Only when the markup can be read (an EMPTY one is «no markup», his §00 A1; garbage in the row is said and nothing is
 * queued), the agent runs from this account, and the chain's SUBMITTING reply went (`calcLinkReplySent`, §1.2): «javob
 * kelishi bilan aytaman» was said there and nowhere else. The «💵 Narx yozaman» door stays on the card whatever this
 * says (judge regress 4). An answer in the night is queued for the next 08:30 Tashkent (judge regress 15): the run
 * and its scheduling happen in the day.
 */
async function queueCalcAnswer(
  link: { managerUserId: string; peerId: bigint },
  requestId: string,
  config: Awaited<ReturnType<typeof readAgentConfig>>,
  deps: AnnounceDeps,
): Promise<SightText | null> {
  const { CALC_PRICE_REFUSAL_WORDS, calcPriceFor, readMarkupRule } = await import('./calc-price');
  // Both refusals in each reader's words (law 4, review LEAK-1): below the owner they say the price stopped, never that
  // the price is the VED's figure with a markup on it (sight-words `sightWords`). The VED's own note stays as he typed it.
  if ((await readMarkupRule()) === null) {
    return (sight) => `⚠️ AI narx aytmaydi: ${sightWords(CALC_PRICE_REFUSAL_WORDS.markup_unreadable, sight, { inline: true })}. Narx bersangiz bo'ladi.`;
  }
  if (!agentRunning(config) || config.ownerUserId !== link.managerUserId) return null;
  // The submitting reply never went: the customer was promised nothing — the announcement alone. His ✏️ words went in
  // its place: the price below refuses `owner_words`, said in words with the 💵 door.
  if ((await linkReplyOf(requestId)) === 'unsent') return null;
  const now = deps.now ?? new Date();
  const priced = await calcPriceFor({ managerUserId: link.managerUserId, peerId: link.peerId, requestId, now });
  if (!priced.ok) {
    // The VED's note to the seller is what stopped the machine (fix pass 4): printed for HIM here, beside the refusal.
    const note = priced.reason === 'answer_noted' ? await answerNoteOf(requestId) : null;
    const reason = priced.reason;
    return (sight) =>
      `🤖 AI narx aytmaydi: ${sightWords(CALC_PRICE_REFUSAL_WORDS[reason], sight, { inline: true })}.${note ? `\n📝 VED izohi: «${note}»\n` : ' '}Narx bersangiz bo'ladi.`;
  }
  const mark = priced.prices.find((p) => p.requestId === requestId) ?? priced.prices[0]!;
  const job: AgentCalcAnswerJob = {
    managerUserId: link.managerUserId,
    peerId: String(link.peerId),
    requestId: mark.requestId,
    sourceKey: calcAnswerSourceKey(mark),
  };
  const startAfter = isTashkentNight(now) ? Math.max(1, Math.round((nextTashkentMorning(now).getTime() - now.getTime()) / 1000)) : undefined;
  const send = deps.enqueue ?? (async (name, data, options) => (await import('../../platform/jobs/boss')).enqueue(name, data, options));
  try {
    await send(JOB_AGENT_CALC_ANSWER, job, { retryLimit: 0, ...(startAfter !== undefined ? { startAfter } : {}) });
  } catch (err) {
    logger.error({ err, requestId }, '[agent] calc answer not queued');
    return same("Narx bersangiz bo'ladi.");
  }
  const { compareTold, toldAnnouncement } = await import('./told-low');
  const told = await compareTold(link, mark, now);
  if (told && told.verdict !== 'lower') return (sight) => toldAnnouncement(told, sight)!;
  const when = startAfter !== undefined ? ' (ertalab 08:30 dan keyin)' : '';
  // His §00 words: with the markup EMPTY nothing is added, and the line he reads before his ✅ says so (fix pass 4).
  const head = priced.prices.every((p) => p.rule === 'none') ? 'VED narxini (ustamasiz) aytadi' : 'ustama bilan narx aytadi';
  // Law 4 per reader (stage 1b P3, his answer 17 a «VED narxi va mijoz narxi birga — faqat sizda»): the owner reads the
  // card line (the VED figure, the rule, the client price); a seller the client price alone (`clientCardLineOf`); the
  // VED's sight neither. The head is the owner's too: «VED narxini (ustamasiz)» tells a seller the price IS the floor
  // and the VED what the customer is told — both read the neutral «narx aytadi».
  const clientLines = priced.prices.map((p) => clientCardLineOf(BigInt(p.total), SECTION_WORDS[p.section] ?? p.section)).join('\n');
  return (sight) => {
    if (sight === 'all') return `🤖 AI mijozga ${head}${when}:\n${priced.cardLine}\nO‘zingiz bermoqchi bo‘lsangiz — 💵.`;
    if (sight === 'own') return `🤖 AI mijozga narx aytadi${when}:\n${clientLines}\nO‘zingiz bermoqchi bo‘lsangiz — 💵.`;
    return `🤖 AI mijozga narx aytadi${when}. O‘zingiz bermoqchi bo‘lsangiz — 💵.`;
  };
}

/** The VED's note to the seller on its «Готово» answer, as typed (trimmed, capped) — or null. */
async function answerNoteOf(requestId: string): Promise<string | null> {
  const [r] = await db.select({ note: calcRequests.answerNote }).from(calcRequests).where(eq(calcRequests.id, requestId));
  const note = (r?.note ?? '').trim();
  // `clipText`, never `slice`: a halved emoji is a lone surrogate jsonb refuses — the whole announcement (his 💵 door
  // with it) was lost with an error (the check of fix pass 4; #1115's rule).
  return note === '' ? null : clipText(note, 300);
}

// The run's key for one standing anchor of a chain (§2.3) — drafts.ts holds it, so the draft's own transaction can ask
// whether a live reply already states that anchor's price (fix pass 5).
export { calcAnswerSourceKey };

/** The VED answer run's instruction (§2.3) — the price is the tool's; the model adds no figure of its own. */
export function calcAnswerInstruction(section: string | null): string {
  return `VED javob berdi (${SECTION_WORDS[section ?? ''] ?? section ?? 'hisob'}). calc_price vositasini chaqir va mijozga shu narxni ayt; boshqa raqam qo'shma.`;
}

/**
 * …when the run takes the place of the machine's own waiting reply (fix pass 5, `takes_over`): that reply answered the
 * customer's lines, so this one must too — the same burst, now with the price.
 */
export const CALC_TAKES_OVER_INSTRUCTION = 'Kutayotgan javob o‘rniga shu javob yuboriladi: mijozning javobsiz xabarlariga ham javob ber (boshqa narx yozma).';

/**
 * His own figure outranks the machine's (judge money 11, hands 5): the chat holds a 💵 draft for this chain — live,
 * approved, or sent — or his «💵 Narx yozaman» is armed for one of its requests. The VED answer's run then stands down.
 * ONE predicate (calc-price `ownerPricedChain`): the `calc_price` tool, the press and every send step ask the same.
 */
export async function ownerPriceOnChain(managerUserId: string, peerId: bigint, memberIds: readonly string[]): Promise<boolean> {
  const { ownerPricedChain } = await import('./calc-price');
  return ownerPricedChain(managerUserId, peerId, memberIds);
}

export interface CalcAnswerDeps extends RunDeps {
  /** Tests: the retry's sender (pg-boss's `enqueue` otherwise). */
  requeue?: (job: AgentCalcAnswerJob, startAfterS: number) => Promise<void>;
}

/**
 * How often a price held behind another live reply asks again whether that reply was decided (fix pass 5) — his ✅,
 * ❌ or 🙋, its 24-hour expiry, a newer reply in its place. A recheck reads two rows and pays no model.
 */
export const CALC_HELD_RECHECK_S = 300;

/**
 * The worker's side of `JOB_AGENT_CALC_ANSWER` (§2.3): the owner-triggered run, keyed by the standing anchor, marked
 * `policy.calcAnswer` (K2's week, K1's forgiven head) and carrying an «o'zi yuborish» plan. His own 💵 on the chain
 * stands it down; a refusal that passes by itself is tried once more; every outcome that leaves no draft is said to
 * him beside the announcement, with the 💵 door.
 *
 * The chat's live reply is asked `calcAnswerOverLive` (fix pass 5): the machine's own earlier card or its ordinary
 * reply drafted before the answer is taken over (the run answers the same burst); a reply already stating this
 * anchor's price stands the run down in silence; any other reply HOLDS the price — re-queued every
 * `CALC_HELD_RECHECK_S` until that reply is decided (said to him once, with the 💵 door), never dropped for good as fix
 * pass 4 left it. A recheck moves to 08:30 in the night and gives up, in words, after K2's week.
 */
export async function handleCalcAnswer(job: AgentCalcAnswerJob, deps: CalcAnswerDeps = {}): Promise<RunResult> {
  const peerId = BigInt(job.peerId);
  const now = (deps.now ?? (() => new Date()))();
  if (job.heldSince) {
    // A recheck: the agent may have stopped speaking from this account meanwhile — nothing more to wait for.
    const config = await readAgentConfig();
    if (!agentRunning(config) || config.ownerUserId !== job.managerUserId) return { outcome: 'skipped', reason: 'agent_off' };
    // A recheck in the night reads nothing and runs nothing: the run and its scheduling happen in the day (§2.3).
    if (isTashkentNight(now)) return requeueHeld(job, now, deps, secondsToMorning(now), { outcome: 'rescheduled', reason: 'night' });
  }
  const { chatCalcChains } = await import('./context');
  const chain = (await chatCalcChains(job.managerUserId, peerId)).find((c) => c.memberIds.includes(job.requestId)) ?? null;
  const members = chain?.memberIds ?? [job.requestId];
  if (await ownerPriceOnChain(job.managerUserId, peerId, members)) {
    await tellCalcAnswer(job, 'bu ishga narx 💵 bilan berilgan — o‘sha narx ustun', null);
    return { outcome: 'stood_down', reason: 'owner_price' };
  }
  // Stage 4 P4: this customer was told a price on this chain already — the same sum or a small rise is not said again.
  const { calcPriceFor } = await import('./calc-price');
  const { CORRECTION_INSTRUCTION, carrySame, compareTold, honourTold, signalToldLow } = await import('./told-low');
  const chat = { managerUserId: job.managerUserId, peerId };
  const priced = await calcPriceFor({ ...chat, requestId: job.requestId, now });
  const told = priced.ok ? await compareTold(chat, priced.prices[0]!, now) : null;
  if (told?.verdict === 'same') {
    await carrySame(chat, told);
    return { outcome: 'stood_down', reason: 'told_same' };
  }
  if (told?.verdict === 'honour') {
    await honourTold(chat, told);
    return { outcome: 'stood_down', reason: 'told_kept' };
  }
  const corrects = told?.verdict === 'correct' ? told : null;
  const over: CalcChainOver = { members, anchorKey: job.sourceKey, answeredAt: await answeredAtOf(job.requestId) };
  // The chat's live reply, asked before the model is paid; the draft's own transaction asks the same under the chat's
  // lock (drafts `NewDraft.calcChain`), for a reply drafted while the model worked.
  const live = await liveReplyOver(job.managerUserId, peerId, over, now);
  if (live === 'already_priced') return { outcome: 'stood_down', reason: 'already_priced' };
  if (live === 'held') return holdCalcAnswer(job, now, deps);
  if (live === 'editing') {
    await tellCalcAnswer(job, calcAnswerWhy({ outcome: 'stood_down', reason: 'editing' })!);
    return { outcome: 'stood_down', reason: 'editing' };
  }
  const { passesByItself, runOwnerTriggered } = await import('./run');
  const instruction = corrects ? CORRECTION_INSTRUCTION : calcAnswerInstruction(chain?.section ?? null);
  const out = await runOwnerTriggered(
    {
      trigger: 'calc_answer',
      managerUserId: job.managerUserId,
      peerId,
      sourceKey: job.sourceKey,
      instruction: live === 'takes_over' ? `${instruction} ${CALC_TAKES_OVER_INSTRUCTION}` : instruction,
      calcAnswer: { requestId: job.requestId, ...(corrects ? { corrects: corrects.quote.id } : {}) },
      calcChain: over,
    },
    deps,
  );
  if (corrects && out.outcome === 'draft') await signalToldLow(chat, corrects, { outcome: 'corrected' });
  // A reply drafted while the model worked: written over by nothing, the run's key handed back (run.ts) — held.
  if (out.outcome === 'stood_down' && out.reason === 'other_live') return holdCalcAnswer(job, now, deps);
  if (out.outcome === 'refused' && passesByItself(out.reason) && (job.attempt ?? 0) < 1) {
    const next: AgentCalcAnswerJob = { ...job, attempt: (job.attempt ?? 0) + 1 };
    const send =
      deps.requeue ??
      (async (data: AgentCalcAnswerJob, startAfterS: number) =>
        (await import('../../platform/jobs/boss')).enqueue(JOB_AGENT_CALC_ANSWER, data, { startAfter: startAfterS, retryLimit: 0 }));
    await send(next, HAND_BACK_RETRY_S);
    return out;
  }
  const why = calcAnswerWhy(out);
  if (why) await tellCalcAnswer(job, why);
  return out;
}

/** When the VED answered or sealed this request (`completed_at` — a seal closes the request it seals), or null. */
async function answeredAtOf(requestId: string): Promise<Date | null> {
  const [r] = await db.select({ at: calcRequests.completedAt }).from(calcRequests).where(eq(calcRequests.id, requestId));
  return r?.at ?? null;
}

/**
 * The chat's live reply, as the VED answer's run reads it (fix passes 4-5): `editing` (somebody is typing it — a ✏️
 * whose half hour is over is a waiting reply again, hand.ts, so the price waits behind it instead of being dropped), or
 * `calcAnswerOverLive`'s answer for a reply waiting for his ✅; null = none.
 */
async function liveReplyOver(
  managerUserId: string,
  peerId: bigint,
  over: CalcChainOver,
  now: Date,
): Promise<'editing' | ReturnType<typeof calcAnswerOverLive> | null> {
  const [live] = await db
    .select({
      status: agentDrafts.status,
      kind: agentDrafts.kind,
      policy: agentDrafts.policy,
      finalBody: agentDrafts.finalBody,
      actions: agentDrafts.actions,
      needsOwner: agentDrafts.needsOwner,
      offerId: agentDrafts.offerId,
      createdAt: agentDrafts.createdAt,
    })
    .from(agentDrafts)
    .where(and(eq(agentDrafts.managerUserId, managerUserId), eq(agentDrafts.peerId, peerId), inArray(agentDrafts.status, ['pending', 'editing'])))
    .limit(1);
  if (!live) return null;
  if (live.status === 'editing' && !handRanOut(live, now)) return 'editing';
  return calcAnswerOverLive(live, over);
}

/** Seconds from `now` to 08:30 Tashkent — at least one. */
function secondsToMorning(now: Date): number {
  return Math.max(1, Math.round((nextTashkentMorning(now).getTime() - now.getTime()) / 1000));
}

/**
 * The price waits behind another live reply (fix pass 5): re-queued with the SAME source key — the run that met the
 * reply under the lock gave its key back — so the anchor still drafts once, whenever that reply is decided. Said to
 * him on the first hold only, with the 💵 door; after K2's week (or a queue that refuses the job) he is told it was
 * not written.
 */
async function holdCalcAnswer(job: AgentCalcAnswerJob, now: Date, deps: CalcAnswerDeps): Promise<RunResult> {
  const out: RunResult = { outcome: 'stood_down', reason: 'other_live' };
  const since = job.heldSince ? new Date(job.heldSince) : now;
  if (now.getTime() - since.getTime() > AGENT_LIMITS.calcAnswerMaxAgeMs) {
    await tellCalcAnswer(job, OTHER_LIVE_GAVE_UP_WORDS);
    return out;
  }
  const delay = isTashkentNight(now) ? secondsToMorning(now) : CALC_HELD_RECHECK_S;
  const requeued = await requeueHeld({ ...job, heldSince: since.toISOString() }, now, deps, delay, out);
  if (requeued === out && !job.heldSince) await tellCalcAnswerHeld(job);
  return requeued;
}

/** Queue the next look at a held price; a queue that refuses it is said to him as a price not written. */
async function requeueHeld(job: AgentCalcAnswerJob, now: Date, deps: CalcAnswerDeps, startAfterS: number, out: RunResult): Promise<RunResult> {
  const send =
    deps.requeue ??
    (async (data: AgentCalcAnswerJob, s: number) =>
      (await import('../../platform/jobs/boss')).enqueue(JOB_AGENT_CALC_ANSWER, data, { startAfter: s, retryLimit: 0 }));
  try {
    await send(job, startAfterS);
    return out;
  } catch (err) {
    logger.error({ err, requestId: job.requestId, at: now.toISOString() }, '[agent] held calc answer not re-queued');
    await tellCalcAnswer(job, OTHER_LIVE_WORDS);
    return { outcome: 'error', reason: 'requeue_failed' };
  }
}

/** Another reply waits for his ✅ in the chat — the VED answer's price is not written over it (fix pass 4). */
export const OTHER_LIVE_WORDS = 'bu chatda ✅ kutayotgan boshqa javob bor — u yo‘qolmasin deb narx uning o‘rniga yozilmadi';

/** …and it was still waiting a week on (fix pass 5): the price is not written at all. */
export const OTHER_LIVE_GAVE_UP_WORDS = 'bu chatdagi ✅ kutayotgan boshqa javob bir hafta hal bo‘lmadi — narx yozilmadi';

/**
 * Why the VED answer's run left no price for the customer, in his words — or null when there is nothing to tell: a
 * draft (its card says the rest), a duplicate delivery, a waiting reply that already states the price, the agent
 * switched off. The «too old» age is the run's own clock (K2: a week).
 */
export function calcAnswerWhy(out: RunResult): string | null {
  if (out.outcome === 'stood_down') {
    if (out.reason === 'editing') return 'bu chatdagi javob hozir ✏️ bilan yozilyapti';
    if (out.reason === 'other_live') return OTHER_LIVE_WORDS;
    return null;
  }
  if (out.outcome === 'no_reply') return 'AI javob kerak emas deb topdi';
  return noQuestionWhy(out, anchorMaxAgeMsForTrigger('calc_answer'));
}

/** The price is held behind another waiting reply (fix pass 5): said once, with when it comes and the 💵 door. */
async function tellCalcAnswerHeld(job: AgentCalcAnswerJob): Promise<void> {
  const identity = await chatIdentity(job.managerUserId, BigInt(job.peerId));
  const label = identityLabel(identity);
  await notifySeatCard({
    managerUserId: job.managerUserId,
    type: 'AgentCalcAnswered',
    // The server's sentence in each reader's words (law 4, review LEAK-1); the customer's label is never reworded.
    text: (sight) =>
      `${sightWords('⏳ AI mijozga VED narxini hali yozmadi', sight)} — ${label}\nSabab: ${OTHER_LIVE_WORDS}.\n` +
      'U hal bo‘lgach AI narxni o‘zi yozadi (✅, ❌ yoki muddati o‘tgach). O‘zingiz bermoqchi bo‘lsangiz — 💵.',
    extra: { requestId: job.requestId, priceable: true, event: 'done' },
  });
}

/**
 * The VED answer's follow-up: no price was drafted for the customer, and why — with the 💵 door (`priceable`). `close`:
 * what to do about it — nothing, where the price was given already.
 */
async function tellCalcAnswer(job: AgentCalcAnswerJob, why: string, close: string | null = 'Narxni o‘zingiz bering: 💵.'): Promise<void> {
  const identity = await chatIdentity(job.managerUserId, BigInt(job.peerId));
  const label = identityLabel(identity);
  await notifySeatCard({
    managerUserId: job.managerUserId,
    type: 'AgentCalcAnswered',
    // As the held notice above: the server's words per reader, the customer's label as it is.
    text: (sight) =>
      `${sightWords('🤖 AI mijozga VED narxini yozmadi', sight)} — ${label}\nSabab: ${sightWords(why, sight, { inline: true })}.${close ? `\n${close}` : ''}`,
    extra: { requestId: job.requestId, priceable: true, event: 'done' },
  });
}

/** `announceAgentCalc`, never throwing — the shape every calc hook calls. */
export async function announceAgentCalcSafe(
  requestId: string,
  event: CalcEvent,
  detail: { amountText?: string | null; reason?: string | null } = {},
): Promise<void> {
  try {
    await announceAgentCalc(requestId, event, detail);
  } catch (err) {
    logger.error({ err, requestId, event }, '[agent] calc announce failed');
  }
}

/**
 * Why «💵 Narx yozaman» wrote nothing — each its own code, so the bot and the
 * page each say it in their own words (bot-door `PRICE_WORDS`, the page's
 * `ERROR_KEYS`) and neither prints a reason the machine composed. There is no
 * floor approval to wait for now that nothing reaches the deal card (his 6 b):
 *
 *   not_linked        — the request is not one the agent sent, or is gone;
 *   bad_number        — not a price at all;
 *   ambiguous_number  — «1.250»: a thousand times apart by who typed it (the
 *                       two readings ride beside the code, `readings`);
 *   editing_open      — a reply to this chat is being typed (an 'editing'
 *                       draft is superseded only once its half hour is over,
 *                       drafts.ts); a colleague's says whose (`hand`);
 *   no_anchor         — the chat holds no customer message to answer;
 *   recalculated      — a VED correction replaced the request (drafts
 *                       `requestRecalculated`): the card he pressed 💵 on
 *                       answers a figure that no longer stands, and a draft
 *                       on it would be cancelled at its first send step.
 */
export type PriceRefusal =
  | 'not_linked'
  | 'not_account_holder'
  | 'bad_number'
  | 'ambiguous_number'
  | 'editing_open'
  | 'no_anchor'
  | 'recalculated'
  /**
   * The AI already SENT the customer its price for this chain (SPEC-P2-v2 §2.3): asked first — «Mijozga AI narxi
   * (1 359 $) ketgan; sizning narxingiz yuborilsinmi?» — and his figure drafts only on the next 💵 (`total` = the AI's).
   */
  | 'ai_price_sent';

/** The two ways an ambiguous figure reads — `decimal` null when that reading is more than cents (no price). */
export interface PriceReadings {
  thousands: number;
  /** «1,25» as he would retype it; null when the decimal reading is no price at all. */
  decimal: string | null;
}

export type PriceDraftResult =
  | { ok: true; draftId: string }
  | { ok: false; code: Exclude<PriceRefusal, 'ambiguous_number' | 'ai_price_sent' | 'editing_open'> }
  /** `hand` only when it is the OTHER speaker's: whose the reply is and until when (hand.ts). */
  | { ok: false; code: 'editing_open'; hand?: DraftHand }
  | { ok: false; code: 'ambiguous_number'; readings: PriceReadings }
  | { ok: false; code: 'ai_price_sent'; total: number; by: 'ai' | 'owner' };

/** Above this a typed «price» is a slip, not a quote — and past it the grouping would print an exponent. */
const PRICE_MAX_USD = 1_000_000_000;

const PRICE_NOISE = /\$|usd|dollar/giu;

/**
 * «1.250» and «1,250» — one separator before exactly three digits — are a
 * thousand times apart depending on who typed them: a dot groups thousands
 * where many in Uzbekistan write prices, `parseTypedMoney` reads it as a
 * decimal, and a comma it reads the other way. His B4 a (number-cell.ts): such
 * a number is ASKED about, never guessed. Both readings, or null.
 */
export function ambiguousPrice(text: string): { thousands: number; decimal: number } | null {
  const t = text.replace(PRICE_NOISE, '').replace(/[\s\u00a0\u202f']/gu, '');
  const m = /^([1-9]\d{0,2})[.,](\d{3})$/u.exec(t);
  return m ? { thousands: Number(`${m[1]}${m[2]}`), decimal: Number(`${m[1]}.${m[2]}`) } : null;
}

/**
 * His typed dollars, or null: positive, at most cents, below the cap, and not
 * `ambiguousPrice`. Never rounded — a figure he did not type is not his.
 */
export function typedPriceUsd(text: string): number | null {
  if (ambiguousPrice(text)) return null;
  const amount = parseTypedMoney(text.replace(PRICE_NOISE, ''));
  if (amount === null || !(amount > 0) || amount >= PRICE_MAX_USD) return null;
  if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) return null;
  return amount;
}

/** How long his first 💵 after the AI's sent price counts as asked (§2.3): the next one within it drafts. */
export const OWNER_PRICE_ASK_MS = 30 * 60_000;

function askedRecently(at: string | null): boolean {
  if (!at) return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && Date.now() - t <= OWNER_PRICE_ASK_MS;
}

/**
 * The prices already approved for this chain (§2.3) — the machine's VED-price replies and his own 💵 — each read as
 * its TURN (stage 1b P1: one outbox row per part): where the turn stands (`turnStatusSql`), whether any part of it
 * reached the customer (`partSent`) and whether any still waits to go (`waiting`), the Telegram id its last sent part
 * went out under, and the client total each quoted (the AI's figure or his, never the floor). Newest send first.
 * Before parts this was a JOIN on `draft_id`, which on a turn of three answered three times.
 */
export async function aiPricesOnChain(
  managerUserId: string,
  peerId: bigint,
  requestId: string,
): Promise<
  { draftId: string; outbox: string | null; partSent: boolean; waiting: boolean; tgId: bigint | null; total: number; asked: string | null; by: 'ai' | 'owner' }[]
> {
  const { chatCalcChains } = await import('./context');
  const members = (await chatCalcChains(managerUserId, peerId)).find((c) => c.memberIds.includes(requestId))?.memberIds ?? [requestId];
  const ids = sql.join(members.map((id) => sql`${id}`), sql`, `);
  const draft = sql.raw('d.id');
  const rows = (await db.execute(sql`
    SELECT d.id::text AS draft_id, ${turnStatusSql(draft)} AS outbox, ${turnPartSentSql(draft)} AS part_sent,
           EXISTS (SELECT 1 FROM agent_outbox w WHERE w.draft_id = d.id AND w.status IN ('agent', 'parked')) AS waiting,
           (SELECT s.tg_message_id::text FROM agent_outbox s
             WHERE s.draft_id = d.id AND s.status = 'sent' AND s.tg_message_id IS NOT NULL
             ORDER BY s.tg_message_id DESC LIMIT 1) AS tg_id,
           (SELECT max(s.sent_at) FROM agent_outbox s WHERE s.draft_id = d.id AND s.status = 'sent') AS last_sent_at,
           d.policy->>'ownerPriceAsked' AS asked, d.kind,
           CASE WHEN d.kind = 'price' THEN (d.policy->'memory'->'sources'->0->>'value')::numeric
                ELSE (SELECT (e->>'total')::numeric FROM jsonb_array_elements(d.policy->'memory'->'calcPrices') e
                       WHERE e->>'requestId' IN (${ids}) LIMIT 1) END AS total
      FROM agent_drafts d
     WHERE d.manager_user_id = ${managerUserId}::uuid AND d.peer_id = ${String(peerId)}::bigint
       AND d.status = 'approved'
       AND (
         (d.kind = 'price' AND d.policy->>'priceRequestId' IN (${ids}))
         OR (d.final_body IS NULL AND jsonb_typeof(d.policy->'memory'->'calcPrices') = 'array'
             AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.policy->'memory'->'calcPrices') e WHERE e->>'requestId' IN (${ids})))
       )
     ORDER BY last_sent_at DESC NULLS LAST
  `)) as unknown as {
    draft_id: string;
    outbox: string | null;
    part_sent: boolean;
    waiting: boolean;
    tg_id: string | null;
    asked: string | null;
    total: string | null;
    kind: string;
  }[];
  return [...rows].map((r) => ({
    draftId: r.draft_id,
    outbox: r.outbox,
    partSent: r.part_sent === true,
    waiting: r.waiting === true,
    tgId: r.tg_id === null ? null : BigInt(r.tg_id),
    total: Number(r.total ?? 0),
    asked: r.asked,
    by: r.kind === 'price' ? ('owner' as const) : ('ai' as const),
  }));
}

/** The customer wrote in this chat after our message `tgId` went (a line he did not delete) — a new turn to answer. */
async function customerWroteAfter(managerUserId: string, peerId: bigint, tgId: bigint | null): Promise<boolean> {
  if (tgId === null) return false;
  const [row] = await db
    .select({ id: tgMessages.id })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(
      and(
        eq(tgMessages.managerUserId, managerUserId),
        eq(tgMessages.peerId, peerId),
        eq(tgMessages.direction, 'in'),
        isNull(tgMessageFlags.deletedAt),
        sql`${tgMessages.tgMessageId} > ${String(tgId)}::bigint`,
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * «💵 Narx yozaman»: his typed dollars → a price draft whose body is ONE
 * deterministic sentence in the customer's language carrying exactly his
 * figure (`priceReplyText`). Nothing else is written — no offer row, no deal
 * card, no floor approval (his 6 b) — so it works the same on an AI-VED
 * «taxmin» card, which has no seal and no Готово to anchor an offer on.
 *
 * Every refusal is decided BEFORE anything is written: not linked, not one who
 * speaks for the account (the pair, stage 1b P3 — speakers.ts
 * `maySpeakForSeat`), a request a correction replaced, a number that is not a
 * price or reads two ways, no customer message to answer, a reply to this
 * chat being typed.
 */
export async function priceDraftFromText(staffId: string, requestId: string, text: string): Promise<PriceDraftResult> {
  const link = await linkFor(requestId);
  if (!link) return { ok: false, code: 'not_linked' };
  if (!(await maySpeakForSeat(staffId, link.managerUserId))) return { ok: false, code: 'not_account_holder' };
  const [req] = await db
    .select({ section: calcRequests.section })
    .from(calcRequests)
    .where(eq(calcRequests.id, requestId));
  // The link outlived its request (a request is never deleted in use): there is nothing to price.
  if (!req) return { ok: false, code: 'not_linked' };
  // The question the send step asks of an approved 💵 (`draftOfferStands`),
  // asked first: a figure typed on a replaced answer — an older card's 💵, a
  // wait armed before the recalculation — would be drafted, approved, and
  // then cancelled as offer_gone, after the bot had told him it was ready.
  // Before the figure, too: whatever he typed, this answer takes none.
  if (await requestRecalculated(requestId)) return { ok: false, code: 'recalculated' };
  const both = ambiguousPrice(text);
  if (both) {
    // Each way to retype it is one this reader takes without asking again:
    // the whole dollars bare, the cents with two digits («1,25»). A decimal
    // reading with more than cents is no price at all, so it is not offered.
    const cents = Math.abs(Math.round(both.decimal * 100) - both.decimal * 100) < 1e-6;
    return {
      ok: false,
      code: 'ambiguous_number',
      readings: { thousands: both.thousands, decimal: cents ? String(both.decimal).replace('.', ',') : null },
    };
  }
  const amount = typedPriceUsd(text);
  if (amount === null) return { ok: false, code: 'bad_number' };
  // The prices already given for this chain (SPEC-P2-v2 §2.3) — the AI's, and his own earlier 💵. His new figure
  // outranks them: a live one is superseded by the draft below (one live draft per chat), an approved one still
  // waiting is taken back; one already on its way or SENT is asked about first, and his figure drafts on the next press.
  const ai = await aiPricesOnChain(link.managerUserId, link.peerId, requestId);
  // The newest price the customer has, or is being sent this moment (the pump claimed it — it cannot be taken back):
  //  - the AI's, always asked about (§2.3: «Mijozga AI narxi ketgan; sizning narxingiz yuborilsinmi?»);
  //  - his own, asked about only while it is the chat's last word — no line of the customer's came after it (fix pass
  //    1, finding 11): a second 💵 then follows on the same line, and the live head forgives our own sends for an
  //    owner-started reply (K1), so both would go. Once the customer answered it — «qimmat ekan» — his next figure is
  //    the ordinary bargaining reply, drafted on the first press.
  // A turn of parts (stage 1b P1) reached the customer once ANY of its parts went — the price may be in the first.
  const went = ai.find((x) => x.outbox === 'sending') ?? ai.find((x) => x.partSent);
  const askFirst =
    went !== undefined &&
    !askedRecently(went.asked) &&
    (went.by === 'ai' || went.outbox === 'sending' || !(await customerWroteAfter(link.managerUserId, link.peerId, went.tgId)));
  if (askFirst) {
    await db
      .update(agentDrafts)
      .set({ policy: sql`${agentDrafts.policy} || ${JSON.stringify({ ownerPriceAsked: new Date().toISOString() })}::jsonb` })
      .where(eq(agentDrafts.id, went.draftId));
    return { ok: false, code: 'ai_price_sent', total: went.total, by: went.by };
  }
  return composeOwnerPriceDraft({
    managerUserId: link.managerUserId,
    peerId: link.peerId,
    staffId,
    amount,
    section: req.section,
    requestId,
    linkDraftId: link.draftId,
    aiPrices: ai,
  });
}

/**
 * The writing half of 💵 — the one sentence with a person's figure, as a `price` draft of this chat. Two doors reach it:
 * a typed figure (`priceDraftFromText`) and a percent tapped on a «💸 chegirma» card (stage 6, `concession-press.ts`), and
 * both are the same act: a person decided a price, the code wrote the sentence.
 */
export async function composeOwnerPriceDraft(link: {
  managerUserId: string;
  peerId: bigint;
  staffId: string;
  amount: number;
  section: string | null;
  /** The calculation the figure answers; null = a price off the tariff table, which has no request. */
  requestId: string | null;
  linkDraftId: string | null;
  aiPrices: Awaited<ReturnType<typeof aiPricesOnChain>>;
  /** The percent he tapped — kept on the draft, and settled on its row once the price reached the customer. */
  concession?: { id: string; quoteId: string };
}): Promise<PriceDraftResult> {
  const { staffId, amount, section, requestId, aiPrices: ai } = link;
  // A reply somebody opened and left is not being typed once its half hour is over: `createDraft` takes its place.
  const editing = await editingReplyOf(link.managerUserId, link.peerId);
  if (editing && !handRanOut(editing, new Date())) return editingOpen(editing, staffId);

  // The draft answers the chat's newest live inbound.
  const [anchor] = await db
    .select({ tgMessageId: tgMessages.tgMessageId, editedAt: tgMessages.editedAt, body: tgMessages.body })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(
      and(
        eq(tgMessages.managerUserId, link.managerUserId),
        eq(tgMessages.peerId, link.peerId),
        eq(tgMessages.direction, 'in'),
        isNull(tgMessageFlags.deletedAt),
      ),
    )
    .orderBy(desc(tgMessages.sentAt))
    .limit(1);
  if (!anchor) return { ok: false, code: 'no_anchor' };
  // The AI's price approved and still WAITING to go is taken back the moment he types his (SPEC-P2-v2 §2.3 — his figure
  // outranks the machine's), by the compare-and-set every withdraw uses: a row the listener already claimed is the one in
  // flight, asked above. Only once every refusal is behind (his reply being typed, no line to answer): a 💵 that drafts
  // nothing takes back nothing. His OWN earlier 💵 still waiting is NOT taken back here (fix pass 3): a draft is not his
  // decision — he may ❌ it, it may expire, the customer's next line may supersede it — and taken back at the drafting,
  // the customer then had neither figure. It is taken back when THIS one is approved (decide `decideDraft`, inside the
  // approval), so exactly one of his figures goes (fix pass 1, finding 4: K1 forgives our own sends for an owner-started
  // reply, so his first 💵 no longer cancels his second at the live head).
  // The whole waiting turn (stage 1b P1): every part of the AI's price still waiting — its head and the parts parked
  // behind it, also behind a part already in flight; that one goes, as the one row in flight always did.
  for (const w of ai.filter((x) => x.waiting && x.by === 'ai')) {
    const gone = await cancelDraftRows(db, [w.draftId], 'owner_price: his 💵 on the request the AI priced');
    if (gone.length > 0) {
      const { refreshAgentCard } = await import('./card-io');
      await refreshAgentCard(w.draftId).catch((err: unknown) => logger.warn({ err, draftId: w.draftId }, '[agent] card not refreshed'));
    }
  }
  // The language of the message it answers — the rule a run uses (run.ts):
  // the stored one is the LAST run's, and a customer who switched language in
  // messages no run read (a cap, an «ok») reads his price in the old one.
  const [conv] = await db
    .select({ locale: agentConversations.locale })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, link.managerUserId), eq(agentConversations.peerId, link.peerId)));
  const said = AGENT_LOCALES.find((l) => l === conv?.locale) ?? null;
  const locale: AgentLocale = detectLocale(anchor.body ?? '', said).locale ?? said ?? 'uz';
  const identity = await chatIdentity(link.managerUserId, link.peerId);
  // A job priced from our Chinese warehouses (his third set, «3») carries
  // both of its sentences to the customer with his figure too — the job's
  // own landing said so (calc_submit.fromOurWarehouse on the draft that sent
  // it); the sentences carry no digit, so the one-figure rule holds.
  const [sent] = link.linkDraftId
    ? await db.select({ actions: agentDrafts.actions }).from(agentDrafts).where(eq(agentDrafts.id, link.linkDraftId))
    : [];
  const sentence = link.concession ? concessionReplyText(locale, amount) : priceReplyText(locale, section, amount);
  const fromOurs = calcFromOurWarehouse(sent?.actions);
  const body = fromOurs
    ? `${sentence} ${WAREHOUSE_SENTENCES[locale].condition} ${WAREHOUSE_SENTENCES[locale].factory}`
    : sentence;
  // The 💵 sentence is one template for every customer: the same-text count
  // (G10, review K3) rides on the card as a warning — a block at three peers
  // would stop ordinary daily quoting.
  const codes = identity.codes.map((c) => c.clientCode);
  const policy = await ownerPolicyFor(body, codes, {
    managerUserId: link.managerUserId,
    peerId: link.peerId,
    strip: [...codes, ...(identity.customerName ? identity.customerName.split(/\s+/u) : [])],
  });
  // The request his figure answers rides on the draft (review A1): a
  // recalculation of its chain retires the draft (`retirePricesOf`), and the
  // send step asks the same of it before an approved one goes
  // (`draftOfferStands`).
  const stored: DraftPolicyJson & { priceRequestId?: string; pricedBy: string; concession?: { id: string; quoteId: string } } = {
    blocks: policy.blocks,
    warnings: policy.warnings,
    ledger: [],
    memory: {
      language: locale,
      customerScript: null,
      sources: [{ value: amount, kind: 'money', label: '💵 bilan berilgan narx', origin: 'tool' }],
      allowedPhones: [],
      allowedUrls: [],
      mapUrls: [],
      askedLocation: false,
      hasEstimate: false,
      ownCodes: identity.codes.map((c) => c.clientCode),
      managerName: identity.managerName,
      canary: '',
    },
    card: { customerLabel: identityLabel(identity), lastOut: null, customerLines: [] },
    // Stage 4 reverses 6 b: his figure is the price the customer was told, so it stands on the card once it has gone.
    notes: ['Narx mijozga yetgach kartaga ham yoziladi.'],
    noteCodes: ['price_only_customer'],
    ownText: { by: staffId, at: new Date().toISOString() },
    ...(requestId ? { priceRequestId: requestId } : {}),
    ...(link.concession ? { concession: link.concession } : {}),
    // Who gave the FIGURE: `ownText.by` becomes whoever last edited the words, and the below-floor right is asked of him.
    pricedBy: staffId,
  };
  const written = await createDraft({
    runId: null,
    managerUserId: link.managerUserId,
    peerId: link.peerId,
    clientId: identity.clientId,
    leadId: identity.leadId,
    identityStrength: identity.strength,
    anchorTgMessageId: anchor.tgMessageId,
    anchorEditedAt: anchor.editedAt,
    kind: 'price',
    body,
    glossUz: null,
    language: locale,
    category: 'price',
    confidence: null,
    nextStep: 'quote',
    policy: stored,
    blocked: !policy.ok,
    needsOwner: false,
    ownerQuestion: null,
    actions: [],
    citedMessageIds: [],
    offerId: null,
    // The reply his 💵 takes the place of was not overtaken by the customer — its card says he priced it (fix pass 4).
    supersedeStale: 'owner_price',
  });
  // The check above ran before the write; a ✏️ pressed in between still lands
  // here, and createDraft wrote nothing for it.
  if (written.kind === 'editing') return editingOpen(await editingReplyOf(link.managerUserId, link.peerId), staffId);
  return { ok: true, draftId: written.draftId };
}

/** The chat's reply that is open for somebody's words — what 💵 never writes over. */
async function editingReplyOf(managerUserId: string, peerId: bigint): Promise<{ status: string; policy: unknown } | undefined> {
  const [d] = await db
    .select({ status: agentDrafts.status, policy: agentDrafts.policy })
    .from(agentDrafts)
    .where(and(eq(agentDrafts.managerUserId, managerUserId), eq(agentDrafts.peerId, peerId), eq(agentDrafts.status, 'editing')));
  return d;
}

/** 💵's refusal over it — naming the hand when it is not the presser's own (review of the fixes, F4). */
function editingOpen(d: { status: string; policy: unknown } | undefined, staffId: string): PriceDraftResult {
  const hand = d ? heldByOther(d, staffId, new Date()) : null;
  return { ok: false, code: 'editing_open', ...(hand ? { hand } : {}) };
}
