'use server';

import { revalidatePath } from 'next/cache';
import { getActor, type Actor } from '@/modules/platform/rbac/authorize';
import { requestMeta } from '@/modules/platform/auth/session';
import { logger } from '@/modules/platform/logger';
import { isServerBehind } from '@/modules/platform/db/errors';
import { GuardError, clearAccountPause } from '../crm/account-guard';
import { agentPress } from './bot-door';
import { stoppableReply } from './card-io';
import {
  AgentConfigError,
  confirmCalcMarkup,
  confirmSessionExclusive,
  mayRunAgent,
  readAgentConfig,
  setAgentMode,
  setAgentNumbers,
  setAgentOwner,
  setAgentPersonaName,
  setAgentSeat,
  setAviaDays,
  setAviaRate,
  setCalcMarkup,
  setCalcOpenLimit,
} from './config';
import { personNames } from './card-reader';
import { storeCaseAnswer } from './case-answer';
import { closePageEdit, decideDraft, openPageEdit, submitOwnText, takeCaseChat, type DraftDecision, type SupersededDetail } from './decide';
import { KbError } from './kb';
import { approveStyleGuide } from './style';
import { AgentCancelError, cancelAgentReply } from './web-thread';
import { caseStillDrawn } from './web-cases';
import { RetireError, addGeneralFact, assertFactSeen, editKbFact, retireKbFact } from './web-kb';
import { AGENT_PAGE } from './web-door';
import { draftStillLive } from './web-page';
import {
  AutoConfigError,
  STOP_AUTO_WORDS,
  autoFeedback,
  setAutoArmed,
  setAutoCategories,
  setAutoNightPrices,
  setAutoPerDay,
  setAutoPriceHold,
  setAutoTalkHold,
  stopAuto,
  stopAutoForEdit,
} from './auto-send';
import { deleteLesson, editLesson, lessonFromPage, lessonSavedWords, openLesson, setLessonActive, type LessonResult } from './lessons';
import { SendCapsError, setSendCaps } from './send-caps';
import { setClientAiContact } from './seat-contact';
import { confirmTariff, TariffConfirmError } from './tariff-watch';

/**
 * The web half of the AI sotuvchi's decisions (spec §17.7 «Web: the same
 * decisions on /suhbatlar/ai, one function»). Every action here asks the
 * page's own door first — `mayRunAgent`, the configured owner or the
 * super_admin role (fit-11) — and then calls the ONE function the bot calls,
 * which asks its own narrower question (a draft is decided by whoever its
 * press would take — a personal account's holder alone, leak-5; on the AI
 * number its pair, stage 1b P3 — speakers `maySpeakForSeat`, and the
 * knowledge by the head alone, `mayApproveKnowledge`). A refusal comes back as
 * a CODE the page turns into words; nothing here prints a sentence of its own.
 *
 * The pause clear and the cancel of a waiting reply are not behind the page's
 * door: a pause is any connected account's (his Q13 ⭐ — the account's own
 * manager or the super_admin role), and a waiting reply is cancelled from the
 * conversation, by whoever decides its card (its holder; on the AI number its
 * pair, stage 1b P3).
 */

export interface AgentActionResult {
  ok: boolean;
  error?: string;
  /** A sentence the bot's own door answered with (the «remember this» presses). */
  message?: string;
  /** The figure a knowledge refusal read as money (`KbError` money / money_context, ident fix F7). */
  detail?: string;
  /** For a ✅: when the reply will leave, ISO. */
  sendAt?: string;
  /** Whom a refusal is about, for the sentence that has room for a name (`colleague_words`). */
  name?: string;
  /** ✏️ opened: the card's words as they stand now — what the box opens on. */
  text?: string;
}

type Gate = { actor: Actor; ctx: { actorId: string; ip: string | null; userAgent: string | null } };

async function gate(): Promise<Gate | { error: string }> {
  const actor = await getActor();
  if (!actor) return { error: 'forbidden' };
  let config;
  try {
    config = await readAgentConfig();
  } catch (err) {
    if (isServerBehind(err)) return { error: 'not_ready' };
    throw err;
  }
  if (!mayRunAgent(actor, config)) return { error: 'forbidden' };
  const meta = await requestMeta();
  return { actor, ctx: { actorId: actor.id, ...meta } };
}

function refreshPage(): void {
  revalidatePath(AGENT_PAGE);
}

/** The figure a money refusal names — the page says WHICH number it read as a price (F7). */
function detailOf(err: unknown): { detail?: string } {
  return err instanceof KbError && (err.code === 'money' || err.code === 'money_context') && err.detail ? { detail: err.detail } : {};
}

/** Errors the services raise as a code, and the server one migration behind; anything else is a real fault. */
function codeOf(err: unknown): string | null {
  if (err instanceof AgentConfigError || err instanceof KbError || err instanceof GuardError) return err.code;
  if (err instanceof RetireError || err instanceof AgentCancelError) return err.code;
  if (isServerBehind(err)) return 'not_ready';
  return null;
}

/**
 * One press of the page: the door, the work, its answer — and the page redrawn with it, unless `redraw` says the card
 * it was pressed on is over (third check, P4). A refresh inside an action hands back the open page drawn anew in the
 * SAME answer (#1865), and a card the lists no longer hold is unmounted with everything it held: «bu javob ketmaydi»,
 * «savol endi faol emas» and the words typed under them were on nobody's screen, and what he saw was the empty list a ✅
 * that went leaves too. Without the refresh the card stands with its sentence until he leaves it — another section, a
 * reload, or his next press that does refresh.
 */
async function run(
  work: (g: Gate) => Promise<AgentActionResult | void>,
  redraw: (out: AgentActionResult) => Promise<boolean> = async () => true,
): Promise<AgentActionResult> {
  const g = await gate();
  if ('error' in g) return { ok: false, error: g.error };
  try {
    const out = (await work(g)) ?? { ok: true };
    // The press is done by now: whether its card still stands may fail to be read, never turn it into a failure.
    if (await redraw(out).catch(() => true)) refreshPage();
    return out;
  } catch (err) {
    const code = codeOf(err);
    if (code) return { ok: false, error: code, ...detailOf(err) };
    logger.error({ err }, '[agent] web action failed');
    throw err;
  }
}

/**
 * A press about ONE draft redraws the page when it did what it says — the card going is then the outcome — or while the
 * card still stands, whose sentence stays above it. A refusal, or a sentence of its own, on a card that is over does not.
 */
const unlessOver = (draftId: string) => async (out: AgentActionResult) => (out.ok && out.message === undefined) || (await draftStillLive(draftId));

/**
 * A refusal of a card that is over, as this page says it. «Faol emas» is true only of a reply that is with the customer
 * or never went; one a colleague approved a moment ago is still on its way, and is stopped from another list of this
 * page — said, with the list and its button named, because the card he pressed on carries neither.
 */
async function overAs(draftId: string, code: string): Promise<string> {
  return code === 'not_live' && (await stoppableReply(draftId)) !== null ? 'not_live_going' : code;
}

/**
 * A `superseded` ✅ in the page's own labels (`/suhbatlar/ai` labels.ts), by
 * what the press found (decide `SUPERSEDED_AS`) — the bot says the same in its
 * words (bot-door `SUPERSEDED_WORDS`): «a new draft is coming» only when one
 * is, an edit said as an edit, an approved line as answered.
 */
const SUPERSEDED_ERROR: Record<SupersededDetail, string> = {
  redrafting: 'superseded',
  no_draft: 'superseded_no_draft',
  capped: 'superseded_capped',
  edited_redrafting: 'superseded_edited',
  edited_no_draft: 'superseded_edited_no_draft',
  edited_capped: 'superseded_edited_capped',
  answered: 'superseded_answered',
};

/** ✅ / ❌ / 🙋 on a draft card. The ✅ posts the digest of what the page SHOWED (leak-3). */
export async function agentDecideAction(
  draftId: string,
  decision: Exclude<DraftDecision, 'edit'>,
  digest: string | null,
): Promise<AgentActionResult> {
  if (decision !== 'send' && decision !== 'reject' && decision !== 'human') return { ok: false, error: 'bad_value' };
  return run(async ({ actor, ctx }) => {
    const r = await decideDraft(actor, draftId, decision, { digest: decision === 'send' ? digest : undefined }, ctx);
    // The chat moved: «a new draft is coming» only when one is (`SUPERSEDED_ERROR`).
    if (!r.ok) return { ok: false, error: r.code === 'superseded' ? (SUPERSEDED_ERROR[r.detail as SupersededDetail] ?? r.code) : await overAs(draftId, r.code) };
    revalidatePath('/suhbatlar', 'layout');
    return { ok: true, sendAt: r.sendAt?.toISOString() };
  }, unlessOver(draftId));
}

/**
 * ✍️ on a question the AI put to a person (stage 1b P2), from the page's «Savollar» — the bot's own door (case-answer
 * `storeCaseAnswer`, with no Telegram message to point at: its audit row says `via: 'page'`): the account's speakers
 * alone, asked again here, a live question only, his words checked as the bot checks them. A question answered
 * already is its own sentence (`case_answered`), never «not live».
 */
export async function agentCaseAnswerAction(caseId: string, text: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const r = await storeCaseAnswer(actor, caseId, text, null, ctx);
    if (!r.ok) return { ok: false, error: r.code === 'not_live' && r.status === 'answered' ? 'case_answered' : `case_${r.code}` };
    revalidatePath('/suhbatlar', 'layout');
    return { ok: true };
  }, () => caseStillDrawn(caseId));
}

/**
 * 🙋 on a question — the chat is his, the bot's own press (decide `takeCaseChat`): the question closes with it. So the
 * page is NOT redrawn: how long the chat is his (`caseTaken`) is said on the card he pressed, and a page without that
 * card had never once shown it.
 */
export async function agentCaseTakeAction(caseId: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const r = await takeCaseChat(actor, caseId, ctx);
    if (r.ok) return { ok: true };
    if (r.code !== 'not_live') return { ok: false, error: r.code };
    // «Bu qoralama…» is a draft's word: what is over here is the question. One still standing only lost a race.
    return { ok: false, error: r.detail === 'open' || r.detail === 'answered' ? 'unknown' : 'case_over' };
  }, () => caseStillDrawn(caseId));
}

/**
 * ✏️ pressed — BEFORE the box opens (fix pass B, C1): a reply counting down to
 * the machine's press stops here, on the server, as his ✏️ (auto-send
 * `stopAutoForEdit`), so the AI's own text cannot go while he types his
 * correction. «Kech» once the machine pressed; the box opens only on `ok`.
 * Then the bot's own ✏️ (decide `openPageEdit`): the reply is in this person's
 * hands for half an hour, so nobody sends or opens the text being corrected,
 * and one a colleague has open keeps the box shut (review OWN-1) — said before
 * he writes a word, never at «Saqlash».
 */
export async function agentEditOpenAction(draftId: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const auto = await stopAutoForEdit(actor.id, draftId);
    if (!auto.ok) return { ok: false, error: `auto_stop_${auto.code}` };
    const r = await openPageEdit(actor, draftId, ctx);
    if (!r.ok) return { ok: false, error: await overAs(draftId, r.code) };
    if (auto.stopped) revalidatePath('/suhbatlar', 'layout');
    return { ok: true, text: r.text };
  }, unlessOver(draftId));
}

/** ✏️ pressed again: the box is shut and the reply given back at once — a colleague need not wait the half hour out. */
export async function agentEditCloseAction(draftId: string): Promise<AgentActionResult> {
  return run(async ({ actor }) => closePageEdit(draftId, actor.id));
}

/** ✏️ — his own words become the body; the card comes back with ✅ (never sent on its own). */
export async function agentOwnTextAction(draftId: string, text: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const r = await submitOwnText(actor, draftId, text, ctx);
    if (!r.ok && r.wordsBy) return { ok: false, error: r.code, name: (await personNames([r.wordsBy])).get(r.wordsBy) ?? '—' };
    if (!r.ok) return { ok: false, error: await overAs(draftId, r.code) };
    return { ok: true };
  }, unlessOver(draftId));
}

/**
 * «Bilimga yozaymi?» after he answered the agent's question himself — the
 * bot's own press (`agentPress` 'g' | 'u' | 'z'), so the two-press general
 * fact, the money refusal and the «faqat shu mijoz» scope are one code path.
 *
 * The general fact's yes carries the arm's token the page DREW
 * (`WebDraft.kbArmToken`), exactly as the bot's «📌 Ha, hammaga» carries it in
 * its callback: without it every page press only asked again, so 📌 could
 * never save from the page (found while writing his guide, 2026-11-10).
 */
export async function agentRememberAction(
  draftId: string,
  op: 'g' | 'u' | 'z',
  armToken?: string,
): Promise<AgentActionResult> {
  if (op !== 'g' && op !== 'u' && op !== 'z') return { ok: false, error: 'bad_value' };
  if (armToken !== undefined && (op !== 'g' || !/^[0-9a-f]{8}$/.test(armToken))) return { ok: false, error: 'bad_value' };
  return run(async ({ actor }) => {
    const answer = await agentPress(actor.id, op, draftId, armToken);
    // The arming answer names the BOT's button; the page draws its own yes.
    if (answer.buttons) return { ok: true, message: PAGE_ARM_SENTENCE };
    return { ok: true, message: answer.reply ?? answer.toast };
  });
}

const PAGE_ARM_SENTENCE =
  "📌 Bu javob BARCHA mijozlarga qo'llanadi. Rozi bo'lsangiz, «📌 Ha, barcha mijozlar uchun» tugmasini bosing.";

/** A general fact typed on the page — through `writeKbFact` (money and personal refusals). */
export async function agentAddFactAction(question: string, answer: string): Promise<AgentActionResult> {
  return run(async ({ ctx }) => {
    await addGeneralFact({ question: question.trim() || null, answer }, ctx);
  });
}

/** A fact's words corrected — the old row retired, a new approved one written (web-kb `editKbFact`). */
export async function agentEditFactAction(factId: string, question: string, answer: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    // The fact must be one the page lists to him (K10) — a posted id is no wider than the list.
    await assertFactSeen(actor, factId);
    await editKbFact(factId, { question: question.trim() || null, answer }, ctx);
  });
}

/**
 * His avia rate, $/kg. An empty box means «avia is not quoted» (the tool then
 * refuses and the model asks him); anything else must read as dollars with at
 * most cents — refused, never rounded.
 */
export async function agentAviaRateAction(raw: string): Promise<AgentActionResult> {
  const text = raw.trim();
  const value = text === '' ? null : /^\d{1,3}(?:[.,]\d{1,2})?$/u.test(text) ? Number(text.replace(',', '.')) : Number.NaN;
  return run(async ({ actor, ctx }) => {
    await setAviaRate(actor, value, ctx);
  });
}

/**
 * The flight's days (stage 1a P7, `agent_avia_days`, his 2 b «3-5 kun») — the avia rate's door (the service asks
 * `mayRunAgent`); a value the setting's shape refuses is this box's own code, naming the bound.
 */
export async function agentAviaDaysAction(raw: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setAviaDays(actor, typeof raw === 'string' ? raw : '', ctx);
    } catch (err) {
      if (err instanceof AgentConfigError && err.code === 'bad_value') return { ok: false, error: 'bad_avia_days' };
      throw err;
    }
  });
}

export async function agentRetireFactAction(factId: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await assertFactSeen(actor, factId);
    await retireKbFact(factId, ctx);
  });
}

/** On (shadow) or off. «Off» expires every live draft and cancels every waiting reply — their cards say so. */
export async function agentModeAction(mode: 'off' | 'shadow'): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const change = await setAgentMode(actor, mode, ctx);
    if (change.expiredDraftIds.length > 0 || change.cancelledOutboxIds.length > 0) {
      const { refreshAgentCard } = await import('./card-io');
      const { refreshCardForOutbox } = await import('./drafts');
      for (const id of change.expiredDraftIds) await refreshAgentCard(id).catch(() => {});
      for (const id of change.cancelledOutboxIds) await refreshCardForOutbox(id).catch(() => {});
    }
    revalidatePath('/suhbatlar', 'layout');
  });
}

/** The account the agent speaks from — a super_admin's choice (the service refuses anybody else). */
export async function agentOwnerAction(userId: string | null): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await setAgentOwner(actor, userId && /^[0-9a-f-]{36}$/iu.test(userId) ? userId : null, ctx);
    revalidatePath('/', 'layout');
  });
}

/**
 * «Bu akkaunt — AI sotuvchi (alohida hodim)» (SPEC-P2-v2 K4) — a super_admin names the account the AI speaks from as
 * the AI's own seat, or clears it (`null`). The service asks the role and that the user IS the holder at the press.
 */
export async function agentSeatAction(userId: string | null): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await setAgentSeat(actor, userId && /^[0-9a-f-]{36}$/iu.test(userId) ? userId : null, ctx);
  });
}

/**
 * «AI raqamini ko'rsatish» (stage 1a «Hajm», his 7 b) — a super_admin's tick (the service asks `mayGovernAgent`):
 * clients with no seller of their own are shown the AI's @handle in the bot and the Mini App.
 */
export async function agentClientContactAction(on: boolean): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await setClientAiContact(actor, on === true, ctx);
  });
}

/**
 * The AI seat's open-calc cap (SPEC-P2-v2 §1.3, his §7 Q11 ⭐ a) — a super_admin's alone (the service asks); a value
 * out of 1..200 is this box's own code, never the generic «noto'g'ri qiymat».
 */
export async function agentOpenLimitAction(raw: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setCalcOpenLimit(actor, typeof raw === 'string' ? raw : '', ctx);
    } catch (err) {
      if (err instanceof AgentConfigError && err.code === 'bad_value') return { ok: false, error: 'bad_open_limit' };
      throw err;
    }
  });
}

/**
 * The persona's name (stage 1a P3, `agent_persona_name`) — the super_admin role's (the service asks `mayGovernAgent`); a
 * value the setting's shape refuses is this box's own code, naming the bound.
 */
export async function agentPersonaAction(raw: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setAgentPersonaName(actor, typeof raw === 'string' ? raw : '', ctx);
    } catch (err) {
      if (err instanceof AgentConfigError && err.code === 'bad_value') return { ok: false, error: 'bad_persona' };
      throw err;
    }
  });
}

/**
 * His markup on the VED's answer (SPEC-P2-v2 §2.1): a percent or a fixed sum, or EMPTY — «no markup», the AI quotes the
 * VED's own figure (his §00 A1). The service asks the door (`mayRunAgent`) and the whole rule; a value it refuses is
 * this box's own code, naming the bounds.
 */
export async function agentMarkupAction(kind: string, value: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setCalcMarkup(actor, { kind: typeof kind === 'string' ? kind : '', value: typeof value === 'string' ? value : '' }, ctx);
    } catch (err) {
      if (err instanceof AgentConfigError && err.code === 'bad_value') return { ok: false, error: 'bad_markup' };
      throw err;
    }
  });
}

/** «✅ Ustama to'g'ri» (§2.1, his §7 Q5 ⭐): he vouches for the rule his page showed (`seen`, its canonical string). */
export async function agentMarkupConfirmAction(seen: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await confirmCalcMarkup(actor, typeof seen === 'string' ? seen : '', ctx);
    } catch (err) {
      if (err instanceof AgentConfigError && err.code === 'bad_value') return { ok: false, error: 'bad_markup' };
      throw err;
    }
  });
}

/** «Eski serverda Telegram sessiyasi yo'q qilindi» (ban-9). */
export async function agentSessionAction(): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await confirmSessionExclusive(actor, ctx);
  });
}

/** The three numbers — bounded by the 0138 CHECKs; a non-integer is refused, never rounded. */
export async function agentNumbersAction(values: {
  humanPauseMin: string;
  dailyDraftCap: string;
  dailyTokenCap: string;
}): Promise<AgentActionResult> {
  const num = (raw: string) => (/^\d{1,9}$/u.test(raw.trim()) ? Number(raw.trim()) : Number.NaN);
  return run(async ({ actor, ctx }) => {
    await setAgentNumbers(
      actor,
      {
        humanPauseMin: num(values.humanPauseMin),
        dailyDraftCap: num(values.dailyDraftCap),
        dailyTokenCap: num(values.dailyTokenCap),
      },
      ctx,
    );
  });
}

/** «Uslubni tasdiqlash» — the proposal becomes the guide every draft reads. */
export async function agentApproveStyleAction(): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await approveStyleGuide(actor, ctx);
  });
}

/**
 * «Tekshirdim, qayta yoqish» on a paused account (regression-11) — on the
 * bridge panel and on the agent's page. `clearAccountPause` asks the door:
 * the account's own manager or the super_admin role.
 */
export async function clearPauseAction(accountId: string): Promise<AgentActionResult> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  const meta = await requestMeta();
  try {
    await clearAccountPause(actor, accountId, { actorId: actor.id, ...meta });
  } catch (err) {
    const code = codeOf(err);
    if (code) return { ok: false, error: code };
    throw err;
  }
  revalidatePath('/suhbatlar', 'layout');
  return { ok: true };
}

/**
 * Take back an approved AI reply that has not left yet — whoever decides its
 * card (the account holder; on the AI number its pair, stage 1b P3 — web-thread
 * `cancelAgentReply` asks `maySpeakForSeat`), from the conversation it would
 * have gone to. Every surface that
 * draws that conversation is revalidated (reply-actions' rule: a lead card's
 * path is the screen the person is on).
 */
export async function cancelAgentReplyAction(outboxId: string, path: string | null): Promise<AgentActionResult> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  const meta = await requestMeta();
  let done;
  try {
    done = await cancelAgentReply(actor, outboxId, { actorId: actor.id, ...meta });
  } catch (err) {
    const code = codeOf(err);
    if (code) return { ok: false, error: code };
    throw err;
  }
  revalidatePath('/suhbatlar', 'layout');
  if (done.clientId) revalidatePath(`/admin/clients/${done.clientId}`);
  if (path && path.startsWith('/') && !path.startsWith('//')) revalidatePath(path);
  return { ok: true };
}

/**
 * «🤖 O‘zi yuborish» on the page (§18.3) — the same functions the bot's
 * «/agent auto», ⏸ and 👎 call, which ask their own narrower question (arm:
 * the account holder; disarm: he or a super_admin; ⏸: whoever decides the
 * card — its holder, on the AI number its pair, stage 1b P3; 👎: they, or
 * whoever may arm the layer). Each refusal comes back as its OWN page code
 * (`auto_…`): the services share words like `not_found` and
 * `not_account_holder` with the draft decisions, and the page must not say
 * «qoralama topilmadi» about a switch.
 */
export async function agentAutoArmAction(armed: boolean): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setAutoArmed(actor, armed === true, ctx);
    } catch (err) {
      if (err instanceof AutoConfigError) return { ok: false, error: `auto_${err.code}` };
      throw err;
    }
    revalidatePath('/suhbatlar', 'layout');
  });
}

/** Which kinds of reply may go by themselves — the four boxes, replace-all (none disabled, #171). */
export async function agentAutoCategoriesAction(categories: string[]): Promise<AgentActionResult> {
  if (!Array.isArray(categories) || categories.some((c) => typeof c !== 'string')) return { ok: false, error: 'auto_bad_value' };
  return run(async ({ actor, ctx }) => {
    try {
      await setAutoCategories(actor, categories, ctx);
    } catch (err) {
      if (err instanceof AutoConfigError) return { ok: false, error: `auto_${err.code}` };
      throw err;
    }
  });
}

/** A box's whole number, null for an empty one, NaN for anything else — the service refuses NaN as `bad_value`. */
function capOf(raw: unknown): number | null {
  if (typeof raw !== 'string') return Number.NaN;
  const s = raw.trim();
  if (s === '') return null;
  return /^\d{1,9}$/u.test(s) ? Number(s) : Number.NaN;
}

/**
 * The layer's daily count (0148): an empty box is «no cap». The holder's — the service asks. A number out of its
 * bounds is THIS box's own code: the services share `bad_value` with the kinds form, whose words («kamida bitta
 * turni belgilang») told a person who had typed a number to tick a box (review of 0148 as built).
 */
export async function agentAutoPerDayAction(raw: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setAutoPerDay(actor, capOf(raw), ctx);
    } catch (err) {
      if (err instanceof AutoConfigError) return { ok: false, error: err.code === 'bad_value' ? 'auto_bad_per_day' : `auto_${err.code}` };
      throw err;
    }
  });
}

/**
 * How long ordinary talk waits on its card (stage 1a, «Oddiy javob kutishi (soniya)», 0-600; 0 = at once) and how
 * long a price does («Narx kutishi», 30-600). The holder's or a super_admin's — the services ask. An empty box is no
 * number here (`capOf` null → NaN): each box has a value, and a number out of its bounds is that box's own code.
 */
export async function agentAutoTalkHoldAction(raw: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setAutoTalkHold(actor, capOf(raw) ?? Number.NaN, ctx);
    } catch (err) {
      if (err instanceof AutoConfigError) return { ok: false, error: err.code === 'bad_value' ? 'auto_bad_talk_hold' : `auto_${err.code}` };
      throw err;
    }
  });
}

export async function agentAutoPriceHoldAction(raw: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setAutoPriceHold(actor, capOf(raw) ?? Number.NaN, ctx);
    } catch (err) {
      if (err instanceof AutoConfigError) return { ok: false, error: err.code === 'bad_value' ? 'auto_bad_price_hold' : `auto_${err.code}` };
      throw err;
    }
  });
}

/** Which prices go by themselves at night (stage 1a, his 4 a): `none`, `table` or `all`. The holder's or a super_admin's. */
export async function agentAutoNightAction(value: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setAutoNightPrices(actor, typeof value === 'string' ? value : '', ctx);
    } catch (err) {
      if (err instanceof AutoConfigError) return { ok: false, error: err.code === 'bad_value' ? 'auto_bad_night' : `auto_${err.code}` };
      throw err;
    }
  });
}

/**
 * The account-protection limits (0148): empty boxes are today's defaults. The holder's or a super_admin's — the
 * service asks; its refusals are the arming doors' own words (`auto_…`), a number out of bounds its own.
 */
export async function agentSendCapsAction(values: { dayCap: string; hourCap: string }): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setSendCaps(actor, { dayCap: capOf(values?.dayCap), hourCap: capOf(values?.hourCap) }, ctx);
    } catch (err) {
      if (err instanceof SendCapsError) return { ok: false, error: err.code === 'bad_value' ? 'auto_bad_caps' : `auto_${err.code}` };
      throw err;
    }
  });
}

/**
 * «✅ Tarif to'g'ri» on the page (0148, spec SPEC-P1-v2 §1.6): vouches for the China column the page SHOWED (`seen`,
 * its stamp) — a column written since is refused in words, never confirmed unseen. The holder's or a super_admin's.
 */
export async function agentConfirmTariffAction(seen: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    if (typeof seen !== 'string' || !/^[0-9a-f]{8}$/u.test(seen)) return { ok: false, error: 'tariff_changed' };
    try {
      await confirmTariff(actor, seen, ctx);
    } catch (err) {
      if (err instanceof TariffConfirmError) return { ok: false, error: err.code };
      throw err;
    }
  });
}

/**
 * «✅ 01.01 dagi tarif to'g'ri» on the page (stage 4 «Sana», DECISIONS #1880): vouches AHEAD for the China column as
 * it will stand on `forDay` — the stamp the page SHOWED for that day. Same door and same «only what was shown» as
 * today's ✅ (`confirmTariff`'s `forDay`).
 */
export async function agentPrevouchTariffAction(seen: string, forDay: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    if (typeof seen !== 'string' || !/^[0-9a-f]{8}$/u.test(seen)) return { ok: false, error: 'tariff_changed' };
    if (typeof forDay !== 'string') return { ok: false, error: 'tariff_day' };
    try {
      await confirmTariff(actor, seen, ctx, { forDay });
    } catch (err) {
      if (err instanceof TariffConfirmError) return { ok: false, error: err.code };
      throw err;
    }
  });
}

/** ⏸ on a card counting down — the bot's op `a`. */
export async function agentAutoStopAction(draftId: string): Promise<AgentActionResult> {
  return run(async ({ actor }) => {
    const r = await stopAuto(actor.id, draftId);
    if (!r.ok) return { ok: false, error: r.code === 'not_ready' ? 'auto_not_ready' : `auto_stop_${r.code}` };
    revalidatePath('/suhbatlar', 'layout');
  }, unlessOver(draftId));
}

/** 👎 «Xato edi» on a reply the machine sent — the bot's op `f`. */
export async function agentAutoFeedbackAction(draftId: string): Promise<AgentActionResult> {
  return run(async ({ actor }) => {
    const r = await autoFeedback(actor, draftId);
    // Said by the page itself: the row reads «👎», and a step-down shows as the panel's «o‘chiq» with its reason.
    if (!r.ok) return { ok: false, error: r.code === 'not_ready' ? 'auto_not_ready' : `auto_fb_${r.code}` };
  });
}

/**
 * «📝 Tuzatish» on the page (spec SPEC-P1-v2 §3) — the bot's own writer (`lessons.ts`), behind the page's door:
 * whoever it admits may teach, and a lesson rewrites a card only where the service takes it (lessons `teachesOn`:
 * the agent's own account, by its holder — on the AI number by the head of «Kim javob beradi», never the deputy,
 * stage 1b P3). Each
 * refusal comes back as its OWN page code (`lesson_…`); a saved lesson answers with the bot's own sentence.
 */

/** A lesson's refusal as the page's code — with the figure a money refusal read as a price. */
function lessonRefused(r: Exclude<LessonResult, { ok: true }>): AgentActionResult {
  return { ok: false, error: `lesson_${r.code}`, ...(r.code === 'money' && r.detail ? { detail: r.detail } : {}) };
}

/**
 * 📝 pressed — BEFORE the box opens (§3.1, the `agentEditOpenAction` precedent): a press whose lesson would rewrite
 * the reply (lessons `teachesOn`) stops a countdown on the server, so the AI's own text cannot go while he types why
 * it is wrong. «Kech» once the machine pressed — said, and the box opens all the same: the lesson still teaches. The
 * box opens ON the card pressed, so a card that is over is left where it stands.
 */
export async function agentLessonOpenAction(draftId: string): Promise<AgentActionResult> {
  return run(async ({ actor }) => {
    const r = await openLesson(actor, draftId, 'web');
    if (!r.ok) return { ok: false, error: `lesson_${r.code}` };
    // The chat's own screens draw the countdown this press stops; on a card that is over there was none.
    if (r.holder && (await draftStillLive(draftId))) revalidatePath('/suhbatlar', 'layout');
    if (r.after === 'pressed' || r.after === 'sending') return { ok: true, message: STOP_AUTO_WORDS[r.after] };
  }, () => draftStillLive(draftId));
}

/**
 * The box's save — itself the confirmation (§3.2). A lesson on a card still waiting rewrites it where `teachesOn`
 * takes it (§3.4; on the AI number the head's, never the deputy's).
 */
export async function agentLessonSaveAction(draftId: string, text: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const r = await lessonFromPage(actor, { draftId, text: typeof text === 'string' ? text : '' }, ctx);
    if (!r.ok) return lessonRefused(r);
    if (r.redraft === 'queued') revalidatePath('/suhbatlar', 'layout');
    return { ok: true, message: lessonSavedWords(r) };
  }, unlessOver(draftId));
}

/** «Saboqlar»: a lesson's words corrected — the same refusals as a new one; saving an unconfirmed one confirms it. */
export async function agentLessonEditAction(lessonId: string, text: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const r = await editLesson(actor, lessonId, typeof text === 'string' ? text : '', ctx);
    if (!r.ok) return lessonRefused(r);
    return { ok: true, message: lessonSavedWords(r) };
  });
}

/** «Saboqlar»: a lesson switched off (it leaves the prompt and stays on the page) or back on. */
export async function agentLessonActiveAction(lessonId: string, active: boolean): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const r = await setLessonActive(actor, lessonId, active === true, ctx);
    if (!r.ok) return lessonRefused(r);
    // Switched on, it is said whether the prompt has room for it — and what it pushed out.
    if (active === true && (!r.fits || r.dropped.length > 0)) return { ok: true, message: lessonSavedWords(r) };
  });
}

export async function agentLessonDeleteAction(lessonId: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const r = await deleteLesson(actor, lessonId, ctx);
    if (!r.ok) return { ok: false, error: `lesson_${r.code}` };
  });
}
