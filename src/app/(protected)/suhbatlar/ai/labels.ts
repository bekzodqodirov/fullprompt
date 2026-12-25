import type { InboxKind } from '@/modules/wms/agent/inbox';
import type { AccountState } from '@/modules/wms/agent/account-state';
import type { AccountsRefusal, SwitchRefusal } from '@/modules/wms/agent/accounts';
import type { AutoDisarmKind } from '@/modules/wms/agent/auto-card';
import { forcedKindOf } from '@/modules/wms/agent/forced-off';
import type { AutoConfigRefusal, AutoFeedbackRefusal, StopAutoRefusal } from '@/modules/wms/agent/auto-send';
import type { PriceRefusal } from '@/modules/wms/agent/calc-loop';
import type { CaseAnswerRefusal } from '@/modules/wms/agent/case-answer';
import type { AgentConfigRefusal } from '@/modules/wms/agent/config';
import type { DecideRefusal } from '@/modules/wms/agent/decide';
import type { FridayRefusal } from '@/modules/wms/agent/friday';
import type { KbRefusal } from '@/modules/wms/agent/kb';
import type { LessonRefusal } from '@/modules/wms/agent/lessons';
import type { CancelRefusal } from '@/modules/wms/agent/web-thread';
import type { RetireRefusal } from '@/modules/wms/agent/web-kb';
import type { TariffConfirmRefusal } from '@/modules/wms/agent/tariff-watch';
import type { ClearRefusal } from '@/modules/wms/crm/account-guard';
import type { AgentNightPrices } from '@/modules/platform/settings/service';
import type { PauseKind } from '@/modules/wms/crm/telegram-guard';

/**
 * Every label `/suhbatlar/ai` builds from a value at RENDER time, as maps
 * typed by the unions they translate (review build-13 (2), #163): a key built
 * at runtime is invisible to `i18n-keys.test.ts`, and a missing one throws in
 * every locale. The compiler makes each map complete over its union, and
 * `tests/unit/agent-web-labels.test.ts` makes every value exist in all four
 * bundles under `agentAi`.
 */

export const AGENT_SECTIONS = ['kutilmoqda', 'quti', 'tekshiruv', 'bilimlar', 'saboqlar', 'kimga', 'sozlamalar'] as const;
export type AgentSection = (typeof AGENT_SECTIONS)[number];

export const SECTION_KEYS: Record<AgentSection, string> = {
  kutilmoqda: 'section.kutilmoqda',
  quti: 'section.quti',
  bilimlar: 'section.bilimlar',
  // «📝 Tuzatish» — what he taught the AI (0148, spec SPEC-P1-v2 §3.6).
  saboqlar: 'section.saboqlar',
  // Stage 1a (§4.5): the evening sample to mark, and who the machine tells.
  tekshiruv: 'section.tekshiruv',
  kimga: 'section.kimga',
  sozlamalar: 'section.sozlamalar',
};

export function sectionOf(raw: string | undefined): AgentSection {
  // «Savollar» until stage 3a: its address stands in messages already delivered.
  if (raw === 'savollar') return 'quti';
  return (AGENT_SECTIONS as readonly string[]).includes(raw ?? '') ? (raw as AgentSection) : 'kutilmoqda';
}

/** «AI qutisi»'s five kinds — the chips and the headings. */
export const INBOX_KEYS: Record<InboxKind, string> = {
  savol: 'quti.kind.savol',
  ruxsat: 'quti.kind.ruxsat',
  shikoyat: 'quti.kind.shikoyat',
  tekshiruv: 'quti.kind.tekshiruv',
  signal: 'quti.kind.signal',
};

/** `?tur=` — a kind, or all five for anything else. */
export function kindOf(raw: string | undefined): InboxKind | null {
  return raw !== undefined && Object.hasOwn(INBOX_KEYS, raw) ? (raw as InboxKind) : null;
}

/** «Raqam holati» and «Zaxira raqam» (stage 7): the state, what to do about it, and what still stands before a move. */
export const ACCOUNT_STATE_KEYS: Record<AccountState, string> = {
  ok: 'account.state.ok',
  signed_out: 'account.state.signed_out',
  limited: 'account.state.limited',
  frozen: 'account.state.frozen',
  banned: 'account.state.banned',
};
export const ACCOUNT_STEP_KEYS: Record<Exclude<AccountState, 'ok'>, string> = {
  signed_out: 'account.step.signed_out',
  limited: 'account.step.limited',
  frozen: 'account.step.frozen',
  banned: 'account.step.banned',
};
export const RESERVE_NEED_KEYS: Record<SwitchRefusal, string> = {
  no_reserve: 'reserve.need.no_reserve',
  reserve_signed_out: 'reserve.need.signed_out',
  reserve_quiet: 'reserve.need.quiet',
  reserve_paused: 'reserve.need.paused',
  reserve_not_work: 'reserve.need.not_work',
  reserve_no_handle: 'reserve.need.no_handle',
};

/** Every refusal code an action on the page can return. */
export type AgentErrorCode =
  // Stage 1a's «Kim javob beradi» and «Kunlik tekshiruv» (signal-actions.ts) — their own codes, each its words.
  | 'designation_unknown_topic'
  | 'designation_too_many'
  | 'designation_not_staff'
  | 'bad_big_cargo'
  | 'bad_liveness'
  // Stage 1b's tuning boxes (signal-settings.ts) — the deputy's minutes, the working time, the turn cap.
  | 'bad_escalate'
  | 'bad_ownership'
  | 'bad_big_customer'
  | 'bad_work_hours'
  | 'bad_work_days'
  | 'bad_turn_parts'
  // Stage 3a's (signal-settings.ts setAskSettings).
  | 'bad_routing'
  | 'bad_open_cap'
  | 'bad_complaint_remind'
  | 'bad_seller_days'
  | 'bad_quote_days'
  | 'bad_quote_keep'
  | 'bad_code_per_day'
  | 'bad_code_watch'
  | 'bad_code_idle'
  | 'bad_discount_buttons'
  | 'bad_quote_pdf'
  | 'bad_read_limit'
  | 'bad_read_tier'
  // «AI qutisi»'s two presses and «Sinov kartasi».
  | 'complaint_not_allowed'
  | 'signal_not_yours'
  | 'topic_unreachable'
  | 'test_nobody'
  | 'test_no_chat'
  | 'sample_not_found'
  | 'sample_already'
  | 'sample_forbidden'
  // Stage 3b's «Huquqlar» (rights-actions.ts).
  | 'right_unknown'
  | 'right_fixed'
  | 'right_not_allowed'
  | 'text_changed'
  | DecideRefusal
  | AgentConfigRefusal
  | KbRefusal
  | ClearRefusal
  | CancelRefusal
  | RetireRefusal
  | PriceRefusal
  // «✅ Tarif to'g'ri» (0148, tariff-watch `confirmTariff`).
  | TariffConfirmRefusal
  // `not_live` about a reply approved a moment ago and still on its way (web-actions `overAs`).
  | 'not_live_going'
  // `superseded` as the press found it (decide `redraftNewest`) — web-actions `SUPERSEDED_ERROR`.
  | 'superseded_no_draft'
  | 'superseded_capped'
  | 'superseded_edited'
  | 'superseded_edited_no_draft'
  | 'superseded_edited_capped'
  | 'superseded_answered'
  // «O'zi yuborish»'s doors (web-actions `agentAuto…`): their OWN codes, because the services share
  // words like `not_found` with the draft decisions and a switch is not a draft.
  | `auto_${AutoConfigRefusal}`
  // A number out of bounds in the daily-count box and in the account-limit boxes (web-actions): each its own
  // sentence, naming its bounds — `auto_bad_value` is the kinds form's own. Stage 1a's two holds and the night choice
  // (web-actions `agentAutoTalkHoldAction`, `…PriceHoldAction`, `…NightAction`) likewise.
  | 'auto_bad_per_day'
  | 'auto_bad_caps'
  | 'auto_bad_talk_hold'
  | 'auto_bad_price_hold'
  | 'auto_bad_night'
  // The AI seat's open-calc cap (SPEC-P2-v2 §1.3, web-actions `agentOpenLimitAction`): a whole number 1..200.
  | 'bad_open_limit'
  // His markup on the VED's answer (SPEC-P2-v2 §2.1, web-actions `agentMarkupAction`): a rule out of its bounds.
  | 'bad_markup'
  // The persona's name (stage 1a P3, web-actions `agentPersonaAction`): not letters and single spaces, or too long.
  | 'bad_persona'
  // The flight's days (stage 1a P7, web-actions `agentAviaDaysAction`): not «N-M» whole days, N below M, M up to 60.
  | 'bad_avia_days'
  | `auto_stop_${Exclude<StopAutoRefusal, 'not_ready'>}`
  | `auto_fb_${Exclude<AutoFeedbackRefusal, 'not_ready'>}`
  // «📝 Tuzatish» (web-actions `agentLesson…`, lessons.ts): their own codes too — «empty» and «too long» there
  // speak of a lesson, not of a reply or a fact.
  | `lesson_${LessonRefusal}`
  // «Savollar»'s ✍️ (stage 1b P2, web-actions `agentCaseAnswerAction`): an answer to the AI's question, its own codes —
  // «empty» there is an answer's, and a question already answered is its own sentence, never «not live».
  | `case_${CaseAnswerRefusal}`
  | 'case_answered'
  // Its 🙋 on a question that is over (web-actions `agentCaseTakeAction`) — the ✍️'s own words end with «javobingiz».
  | 'case_over'
  // «Raqam holati» and «Zaxira raqam» (stage 7, account-actions.ts).
  | 'account_not_paused'
  | 'account_bad_date'
  // «O‘zi yozishi» (stage 8, first-actions.ts).
  | Exclude<FridayRefusal, 'forbidden' | 'not_ready'>
  | Exclude<AccountsRefusal, 'forbidden' | 'not_ready'>
  | 'unknown';

export const ERROR_KEYS: Record<AgentErrorCode, string> = {
  // stage 7 (account-actions.ts)
  account_not_paused: 'errors.account_not_paused',
  account_bad_date: 'errors.account_bad_date',
  greeting_empty: 'errors.greeting_empty',
  greeting_long: 'errors.greeting_long',
  greeting_figure: 'errors.greeting_figure',
  greeting_link: 'errors.greeting_link',
  greeting_none: 'errors.greeting_none',
  not_candidate: 'errors.not_candidate',
  bad_ramp: 'errors.bad_ramp',
  // What stands before a move is one list of sentences, on the panel and in a refusal alike.
  no_reserve: 'reserve.need.no_reserve',
  reserve_signed_out: 'reserve.need.signed_out',
  reserve_quiet: 'reserve.need.quiet',
  reserve_paused: 'reserve.need.paused',
  reserve_not_work: 'reserve.need.not_work',
  reserve_no_handle: 'reserve.need.no_handle',
  // stage 1a (signal-actions.ts)
  designation_unknown_topic: 'errors.designation_unknown_topic',
  designation_too_many: 'errors.designation_too_many',
  designation_not_staff: 'errors.designation_not_staff',
  bad_big_cargo: 'errors.bad_big_cargo',
  bad_liveness: 'errors.bad_liveness',
  // stage 1b (signal-settings.ts)
  bad_escalate: 'errors.bad_escalate',
  bad_ownership: 'errors.bad_ownership',
  bad_big_customer: 'errors.bad_big_customer',
  bad_work_hours: 'errors.bad_work_hours',
  bad_work_days: 'errors.bad_work_days',
  bad_turn_parts: 'errors.bad_turn_parts',
  bad_routing: 'errors.bad_routing',
  bad_open_cap: 'errors.bad_open_cap',
  bad_complaint_remind: 'errors.bad_complaint_remind',
  bad_seller_days: 'errors.bad_seller_days',
  bad_quote_days: 'errors.bad_quote_days',
  bad_quote_keep: 'errors.bad_quote_keep',
  bad_code_per_day: 'errors.bad_code_per_day',
  bad_code_watch: 'errors.bad_code_watch',
  bad_code_idle: 'errors.bad_code_idle',
  bad_discount_buttons: 'errors.bad_discount_buttons',
  bad_quote_pdf: 'errors.bad_quote_pdf',
  bad_read_limit: 'errors.bad_read_limit',
  bad_read_tier: 'errors.bad_read_tier',
  complaint_not_allowed: 'errors.complaint_not_allowed',
  signal_not_yours: 'errors.signal_not_yours',
  topic_unreachable: 'errors.topic_unreachable',
  test_nobody: 'errors.test_nobody',
  test_no_chat: 'errors.test_no_chat',
  sample_not_found: 'errors.sample_not_found',
  sample_already: 'errors.sample_already',
  sample_forbidden: 'errors.sample_forbidden',
  // stage 3b (rights-actions.ts)
  right_unknown: 'errors.right_unknown',
  right_fixed: 'errors.right_fixed',
  right_not_allowed: 'errors.right_not_allowed',
  text_changed: 'errors.text_changed',
  // decideDraft / submitOwnText
  not_found: 'errors.not_found',
  not_account_holder: 'errors.not_account_holder',
  agent_off: 'errors.agent_off',
  not_live: 'errors.not_live',
  not_live_going: 'errors.not_live_going',
  editing: 'errors.editing',
  stale_card: 'errors.stale_card',
  policy_block: 'errors.policy_block',
  listener_behind: 'errors.listener_behind',
  sending_disabled: 'errors.sending_disabled',
  superseded: 'errors.superseded',
  superseded_no_draft: 'errors.superseded_no_draft',
  superseded_capped: 'errors.superseded_capped',
  superseded_edited: 'errors.superseded_edited',
  superseded_edited_no_draft: 'errors.superseded_edited_no_draft',
  superseded_edited_capped: 'errors.superseded_edited_capped',
  superseded_answered: 'errors.superseded_answered',
  taken_over: 'errors.taken_over',
  budget_spent: 'errors.budget_spent',
  budget_spent_then: 'errors.budget_spent_then',
  calc_not_queued: 'errors.calc_not_queued',
  calc_in_flight: 'errors.calc_in_flight',
  identity_changed: 'errors.identity_changed',
  window_closed: 'errors.window_closed',
  too_old_by_then: 'errors.too_old_by_then',
  auto_warning: 'errors.auto_warning',
  auto_stopped: 'errors.auto_stopped',
  auto_disarmed: 'errors.auto_disarmed',
  auto_pressed: 'errors.auto_pressed',
  auto_sending: 'errors.auto_sending',
  auto_sent: 'errors.auto_sent',
  estimate_moved: 'errors.estimate_moved',
  offer_gone: 'errors.offer_gone',
  calc_price_moved: 'errors.calc_price_moved',
  calc_owner_priced: 'errors.calc_owner_priced',
  calc_person_offer: 'errors.calc_person_offer',
  price_hidden: 'errors.price_hidden',
  held_by_other: 'errors.held_by_other',
  colleague_words: 'errors.colleague_words',
  being_read: 'errors.being_read',
  empty: 'errors.empty',
  // the config's writers
  not_ready: 'errors.not_ready',
  forbidden: 'errors.forbidden',
  auto_not_in_phase1: 'errors.auto_not_in_phase1',
  no_owner: 'errors.no_owner',
  session_not_confirmed: 'errors.session_not_confirmed',
  owner_not_connected: 'errors.owner_not_connected',
  turn_off_first: 'errors.turn_off_first',
  bad_value: 'errors.bad_value',
  // «Bu akkaunt — AI sotuvchi» names the account the AI speaks from (SPEC-P2-v2 K4, config `setAgentSeat`).
  seat_not_holder: 'errors.seat_not_holder',
  bad_open_limit: 'errors.bad_open_limit',
  bad_markup: 'errors.bad_markup',
  bad_persona: 'errors.bad_persona',
  bad_avia_days: 'errors.bad_avia_days',
  markup_changed: 'errors.markup_changed',
  // «✅ Tarif to'g'ri»: the column changed since the page was drawn (tariff-watch `confirmTariff`).
  tariff_changed: 'errors.tariff_changed',
  // The pre-vouch's day is today, past or not a day (stage 4 «Sana»).
  tariff_day: 'errors.tariff_day',
  // writeKbFact
  money: 'errors.money',
  money_context: 'errors.money_context',
  personal: 'errors.personal',
  too_long: 'errors.too_long',
  scope: 'errors.scope',
  // the pause clear, the cancel, the retire
  not_paused: 'errors.not_paused',
  too_late: 'errors.too_late',
  already_retired: 'errors.already_retired',
  // «💵 Narx yozaman» (calc-loop `priceDraftFromText`) — the bot's refusals,
  // in the page's words, so a price door here can never print a raw code.
  not_linked: 'errors.not_linked',
  bad_number: 'errors.bad_number',
  ambiguous_number: 'errors.ambiguous_number',
  editing_open: 'errors.editing_open',
  no_anchor: 'errors.no_anchor',
  recalculated: 'errors.recalculated',
  ai_price_sent: 'errors.ai_price_sent',
  // «O'zi yuborish» (web-actions `agentAuto…`)
  auto_not_ready: 'errors.auto_not_ready',
  auto_forbidden: 'errors.auto_forbidden',
  auto_not_account_holder: 'errors.auto_not_account_holder',
  auto_agent_off: 'errors.auto_agent_off',
  auto_not_work_account: 'errors.auto_not_work_account',
  auto_bad_value: 'errors.auto_bad_value',
  auto_bad_per_day: 'errors.auto_bad_per_day',
  auto_bad_caps: 'errors.auto_bad_caps',
  auto_bad_talk_hold: 'errors.auto_bad_talk_hold',
  auto_bad_price_hold: 'errors.auto_bad_price_hold',
  auto_bad_night: 'errors.auto_bad_night',
  auto_stop_not_found: 'errors.auto_stop_not_found',
  auto_stop_not_account_holder: 'errors.auto_stop_not_account_holder',
  auto_stop_pressed: 'errors.auto_stop_pressed',
  auto_stop_sending: 'errors.auto_stop_sending',
  auto_stop_sent: 'errors.auto_stop_sent',
  auto_stop_not_waiting: 'errors.auto_stop_not_waiting',
  auto_fb_not_found: 'errors.auto_fb_not_found',
  auto_fb_not_account_holder: 'errors.auto_fb_not_account_holder',
  auto_fb_not_sent: 'errors.auto_fb_not_sent',
  auto_fb_already: 'errors.auto_fb_already',
  // «📝 Tuzatish» (web-actions `agentLesson…`)
  lesson_not_ready: 'errors.not_ready',
  lesson_forbidden: 'errors.forbidden',
  lesson_not_found: 'errors.lesson_not_found',
  lesson_not_teachable: 'errors.lesson_not_teachable',
  lesson_empty: 'errors.lesson_empty',
  lesson_too_long: 'errors.lesson_too_long',
  lesson_money: 'errors.lesson_money',
  lesson_personal: 'errors.lesson_personal',
  lesson_already: 'errors.lesson_already',
  lesson_confirmed: 'errors.lesson_confirmed',
  // «Savollar»'s ✍️ (stage 1b P2)
  case_not_ready: 'errors.not_ready',
  case_not_found: 'errors.not_found',
  case_agent_off: 'errors.agent_off',
  case_not_live: 'errors.case_not_live',
  case_not_question: 'errors.case_not_question',
  case_empty: 'errors.case_empty',
  case_too_long: 'errors.case_too_long',
  case_contact: 'errors.case_contact',
  case_masked: 'errors.case_masked',
  case_colleague_money: 'errors.case_colleague_money',
  case_colleague_long: 'errors.case_colleague_long',
  case_verbatim_shape: 'errors.case_verbatim_shape',
  case_answered: 'errors.case_answered',
  case_over: 'errors.case_over',
  unknown: 'errors.unknown',
};

/** The key for any code an action returned — an unknown one reads «unknown», never the raw code. */
export function errorKey(code: string | undefined): string {
  return (ERROR_KEYS as Record<string, string>)[code ?? 'unknown'] ?? ERROR_KEYS.unknown;
}

export const PAUSE_KIND_KEYS: Record<PauseKind, string> = {
  peer_flood: 'pause.peer_flood',
  restricted: 'pause.restricted',
  frozen: 'pause.frozen',
  flood_repeat: 'pause.flood_repeat',
  blocks: 'pause.blocks',
};

/**
 * The 0138 category CHECK, verbatim — and the two kinds 0149 adds to the auto layer's boxes (SPEC-P2-v2 §4.4): a
 * calculation sent to the VED (`calc`) and the VED's answer with his markup (`calc_price`), never a model's label.
 */
export const CATEGORY_KEYS: Record<
  'greeting' | 'status' | 'faq' | 'qualification' | 'price' | 'complaint' | 'other' | 'calc' | 'calc_price',
  string
> = {
  greeting: 'category.greeting',
  status: 'category.status',
  faq: 'category.faq',
  qualification: 'category.qualification',
  price: 'category.price',
  complaint: 'category.complaint',
  other: 'category.other',
  calc: 'category.calc',
  calc_price: 'category.calc_price',
};

export function categoryKey(category: string): string {
  return (CATEGORY_KEYS as Record<string, string>)[category] ?? CATEGORY_KEYS.other;
}

/** The 0138 kb scope and source CHECKs, verbatim. */
export const SCOPE_KEYS: Record<'general' | 'client' | 'lead', string> = {
  general: 'scope.general',
  client: 'scope.client',
  lead: 'scope.lead',
};

export const SOURCE_KEYS: Record<'owner' | 'site' | 'seed' | 'manual', string> = {
  owner: 'source.owner',
  site: 'source.site',
  seed: 'source.seed',
  manual: 'source.manual',
};

export function sourceKey(source: string): string {
  return (SOURCE_KEYS as Record<string, string>)[source] ?? SOURCE_KEYS.manual;
}

/**
 * Why «o'zi yuborish» was last switched off (config `AutoDisarmReason`, the
 * stored `disarm_reason`) — `forced: blocks` is its own kind, each forced
 * reason worded apart (fix pass B, C10), and a tail no list knows is plain
 * `forced`. Restated here and not imported: this file is read by the page's
 * client buttons, and auto-card's value side reaches the database modules
 * (forced-off is pure, and is the one list both read).
 */
export const AUTO_DISARM_KEYS: Record<AutoDisarmKind, string> = {
  manual: 'autoOff.manual',
  agent_off: 'autoOff.agent_off',
  owner_changed: 'autoOff.owner_changed',
  feedback: 'autoOff.feedback',
  blocked: 'autoOff.blocked',
  bot_question: 'autoOff.bot_question',
  forced_account_paused: 'autoOff.forced_account_paused',
  forced_flood_repeat: 'autoOff.forced_flood_repeat',
  forced_blocks: 'autoOff.forced_blocks',
  forced_telegram_notice: 'autoOff.forced_telegram_notice',
  forced: 'autoOff.forced',
  not_work_account: 'autoOff.not_work_account',
};

export function autoDisarmKey(reason: string | null): string | null {
  if (!reason) return null;
  if (reason.startsWith('forced:')) return AUTO_DISARM_KEYS[forcedKindOf(reason)];
  return (AUTO_DISARM_KEYS as Record<string, string>)[reason] ?? 'autoOff.unknown';
}

/** Which prices go by themselves at night (stage 1a, `agent_night_prices`) — each choice in his words. */
export const NIGHT_PRICE_KEYS: Record<AgentNightPrices, string> = {
  none: 'autoNight.none',
  table: 'autoNight.table',
  all: 'autoNight.all',
};
