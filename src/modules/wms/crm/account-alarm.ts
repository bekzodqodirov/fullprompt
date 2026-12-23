import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { usersWithRoles } from '../../platform/notifications/service';
import type { UnmutableType } from '../../platform/notifications/mutes';
import { agentRunning, forceAgentOff, readAgentConfig } from '../agent/config';
import type { ForcedOffReason } from '../agent/forced-off';
import { ACCOUNT_STATE_STEPS, isAgentNumber, numberGone, stateOfPause, tellAccountState } from '../agent/account-state';
import { AGENT_LIMITS } from '../agent/limits';
import type { TelegramNoticeKind } from '../agent/listener-hooks';
import { onAgentDraftsRetired, onAgentOutboxSettled } from '../agent/settle-hooks';
import { pauseAccount, recordFlood, sendFloodsSince } from './account-guard';
import type { PauseKind } from './telegram-guard';

/**
 * What the listener does when Telegram says the ACCOUNT is in trouble —
 * the one home for the human pump and the agent pump (review ban-1, ban-2,
 * ban-10), so the two cannot disagree about what a PEER_FLOOD means.
 *
 * The alarms ride the BOT, never the account (round 49's rule: an alarm
 * about a component must not depend on it), and they go to the account's
 * manager AND every other super_admin (ban-10): the bot's chat with the
 * owner lives on the same personal account, and a banned account is exactly
 * the one whose own person may never read the message.
 */

export interface AlarmAccount {
  id: string;
  managerUserId: string;
  managerName: string;
}

/** The words a person reads for each pause (his Q13 ⭐ — every manager's account). */
const PAUSE_WORDS: Record<PauseKind, string> = {
  peer_flood: 'spam cheklovi',
  restricted: 'akkaunt cheklangan',
  frozen: 'akkaunt muzlatilgan',
  flood_repeat: '24 soat ichida ikki marta «kuting» buyrug‘i',
  blocks: 'mijozlar bloklagan',
};

/** Pure: the restriction alarm, naming whose account and what to press. */
export function pausedAlarmText(input: {
  managerName: string;
  pause: PauseKind;
  code: string;
  agentOff: boolean;
  /** The AI's own number: what to do beyond the button (`ACCOUNT_STATE_STEPS`), in the same message. */
  steps?: string;
}): string {
  return (
    `⚠️ Telegram ${input.managerName} akkauntini chekladi: ${PAUSE_WORDS[input.pause]} (${input.code}).\n` +
    `Bu akkauntdan xabar yuborish to‘xtatildi — CRM javoblari ham` +
    (input.agentOff ? ', AI sotuvchi ham o‘chirildi.\n' : '.\n') +
    // The button's own words (`crm.pauseClear`), and where it is: the red
    // «⛔ To‘xtatilgan» line on «Suhbatlar» opens to it.
    `Telegram ilovasida akkaunt holatini tekshiring, so‘ng saytda «Suhbatlar» bo‘limida qizil ` +
    `«⛔ To‘xtatilgan» qatorini oching va «Tekshirdim, qayta yoqish» tugmasini bosing.` +
    (input.steps ? `\n${input.steps}` : '')
  );
}

export type AgentOffReason = Extract<ForcedOffReason, 'flood_repeat' | 'blocks' | 'telegram_notice'>;

/**
 * Why the machine switched itself off, in his words — every forced reason (a Record over the closed list, so a new
 * reason does not compile until somebody words it). The alarm says it once (`agentOffAlarmText`; a restriction has
 * its own, `pausedAlarmText`), and the reminders while it stays off say it again (agent `off-reminder.ts`).
 */
const AGENT_OFF_WORDS: Record<ForcedOffReason, string> = {
  account_paused: 'Telegram bu akkauntni chekladi (spam yoki boshqa cheklov)',
  flood_repeat: '24 soat ichida Telegram ikki marta yuborishni kutishga buyurdi (FLOOD_WAIT)',
  blocks: '7 kun ichida AI javob yubormoqchi bo‘lgan ikki mijoz akkauntni bloklagan bo‘lib chiqdi',
  // Never the notice's own words: 777000 also sends login codes, and a code copied into a bot message is a
  // code handed to whoever reads that chat. He reads the notice where Telegram put it.
  telegram_notice:
    'Telegramning o‘z xizmat akkaunti (777000) bu akkauntga xabar yubordi — uni Telegram ilovasida o‘qing',
};

/** Pure: a forced reason in words — the one home for them (`AGENT_OFF_WORDS`). */
export function agentOffWords(reason: ForcedOffReason): string {
  return AGENT_OFF_WORDS[reason];
}

/** Pure: the machine switched itself off to keep the account — said once, with the reason. */
export function agentOffAlarmText(input: { managerName: string; reason: AgentOffReason }): string {
  return (
    `⚠️ AI sotuvchi o‘chirildi — ${input.managerName} akkauntini asrash uchun.\n` +
    `Sabab: ${AGENT_OFF_WORDS[input.reason]}.\n` +
    `Odamlar yozgan javoblar odatdagidek ketadi. AI'ni qayta yoqish — saytda «Suhbatlar → AI» sahifasida.`
  );
}

/** Pure: the session-dead alarm as the account's own MANAGER reads it. A number Telegram closed cannot be re-connected. */
export function sessionDeadOwnText(input: { reason: string }): string {
  return (
    `⚠️ Telegram seansingiz tugatilgan (${input.reason}).\n` +
    (numberGone(input.reason)
      ? `Bu raqam Telegram tomonidan yopilgan — undan mijozlarga javob yuborib bo‘lmaydi.`
      : `Mijozlarga javob yuborib bo‘lmaydi. Saytda «Suhbatlar → Ulash» orqali qayta ulaning.`)
  );
}

/** Pure: the session-dead alarm as a COLLEAGUE reads it — the manager keeps his own sentence. */
export function sessionDeadOthersText(input: { managerName: string; reason: string }): string {
  return (
    `⚠️ ${input.managerName} ning Telegram seansi tugatilgan (${input.reason}).\n` +
    (numberGone(input.reason)
      ? `Bu raqam Telegram tomonidan yopilgan — uning mijozlariga undan javob yuborib bo‘lmaydi.`
      : `Uning mijozlariga javob yuborib bo‘lmaydi — u saytda «Suhbatlar → Ulash» orqali qayta ulanishi kerak.`)
  );
}

/** The manager plus every live super_admin; `notifyStaffTelegram` drops the duplicates. */
// Typed by the unmutable list: an alarm about the account is never a /profile tick away from silence.
async function alarm(
  account: AlarmAccount,
  type: Extract<UnmutableType, 'TgAccountPaused' | 'AgentForcedOff'>,
  text: string,
): Promise<string[]> {
  const userIds = [account.managerUserId, ...(await usersWithRoles(['super_admin']))];
  await notifyStaffTelegram({ userIds, type, text });
  return userIds;
}

/**
 * The session-dead alarm, to the OTHER super_admins (ban-10). The manager's
 * own message is the listener's existing one, unchanged; this is the copy
 * for the people who can still reach him when his Telegram cannot.
 */
export async function announceSessionDeadToOthers(account: AlarmAccount, reason: string): Promise<void> {
  const others = (await usersWithRoles(['super_admin'])).filter((id) => id !== account.managerUserId);
  if (others.length > 0) {
    await notifyStaffTelegram({
      userIds: others,
      type: 'TelegramSessionEnded',
      text: sessionDeadOthersText({ managerName: account.managerName, reason }),
    });
  }
  // The AI's own number: whoever holds its phone is told too, unless one of the two messages above reached him.
  if (await isAgentNumber(account.managerUserId)) {
    await tellAccountState(numberGone(reason) ? 'banned' : 'signed_out', [account.managerUserId, ...others]);
  }
}

/**
 * Switch the agent off — only when THIS account is the one it speaks from.
 * `forceAgentOff` is idempotent (null when already off), so a second error
 * on the same account switches nothing and returns false. The approved
 * replies it cancelled have cards that must say so.
 */
async function agentOffFor(account: AlarmAccount, reason: ForcedOffReason): Promise<boolean> {
  const config = await readAgentConfig();
  if (!agentRunning(config) || config.ownerUserId !== account.managerUserId) return false;
  const change = await forceAgentOff(reason);
  if (!change) return false;
  for (const id of change.cancelledOutboxIds) {
    await onAgentOutboxSettled(id).catch(() => undefined);
  }
  await onAgentDraftsRetired(change.expiredDraftIds).catch(() => undefined);
  return true;
}

/**
 * PEER_FLOOD / USER_RESTRICTED / FROZEN_*: the account is already limited,
 * so every further send — a person's or the machine's — is evidence against
 * it. The pause is written FIRST (the pump reads it before its next claim),
 * then the agent goes off when it speaks from here, then ONE alarm: only the
 * call whose pause was fresh raises it, so a second refused row is silent.
 */
export async function accountRestricted(
  account: AlarmAccount,
  kind: { pause: Extract<PauseKind, 'peer_flood' | 'restricted' | 'frozen'>; code: string },
): Promise<{ fresh: boolean; agentOff: boolean }> {
  const fresh = await pauseAccount(account.id, kind.pause, kind.code);
  const agentOff = await agentOffFor(account, 'account_paused');
  if (fresh) {
    const state = stateOfPause(kind.pause);
    const agents = await isAgentNumber(account.managerUserId);
    const told = await alarm(
      account,
      'TgAccountPaused',
      pausedAlarmText({ managerName: account.managerName, pause: kind.pause, code: kind.code, agentOff, steps: agents ? ACCOUNT_STATE_STEPS[state] : undefined }),
    );
    // One message a person: the holder of the phone who is neither the manager nor a super_admin gets his own.
    if (agents) await tellAccountState(state, told);
  }
  return { fresh, agentOff };
}

/**
 * A flood wait on this account — slept through by gramjs ('sleep') or raised
 * to the pump ('raise'). Always a ledger row; a raised one on a SEND method
 * moves the guard's `flood_until`, uncapped (`recordFlood`) — a wait on a
 * read or a cosmetic call holds the agent's own calls and never a person's
 * reply (review S9). Then «two send-path floods in 24 h» (`sendFloodsSince`
 * counts the send methods only) switches the agent off — the person's own
 * replies keep going, obeying every wait.
 *
 * `now` is the wait's own instant and the ledger's key: a caller replaying a
 * held outcome passes the instant it first saw, and the replay records
 * nothing twice (S7).
 */
export async function accountFlooded(
  account: AlarmAccount,
  flood: { method: string; seconds: number; source: 'sleep' | 'raise' },
  now: Date = new Date(),
): Promise<{ agentOff: boolean }> {
  await recordFlood({ accountId: account.id, method: flood.method, seconds: flood.seconds, source: flood.source, now });
  const since = new Date(now.getTime() - AGENT_LIMITS.floodRepeatWindowMs);
  if ((await sendFloodsSince(account.id, since)) < 2) return { agentOff: false };
  const agentOff = await agentOffFor(account, 'flood_repeat');
  if (agentOff) {
    await alarm(account, 'AgentForcedOff', agentOffAlarmText({ managerName: account.managerName, reason: 'flood_repeat' }));
  }
  return { agentOff };
}

/** Two customers turned out to have blocked the account inside the window (map P13): the agent goes off. */
export async function agentBlocked(account: AlarmAccount): Promise<{ agentOff: boolean }> {
  const agentOff = await agentOffFor(account, 'blocks');
  if (agentOff) {
    await alarm(account, 'AgentForcedOff', agentOffAlarmText({ managerName: account.managerName, reason: 'blocks' }));
  }
  return { agentOff };
}

/**
 * Telegram's own service account (777000) wrote to the account the agent
 * speaks from (his ⭐2 «AI off at once on any official notice», final review
 * K33): the agent goes off at once, with the approved replies and the live
 * drafts, and ONE alarm says so in words.
 *
 * Any NOTICE, not a guess at which ones are serious: a notice about the API
 * terms or a limitation is the warning his account gets before a ban, and
 * Telegram words it differently every time — so a line of a shape nobody
 * knows is a notice too. What is NOT a notice is his own login traffic
 * (`telegramNoticeKind` 'login'): the code Telegram sends for every new
 * sign-in and the «new login» alert after it. The same account sends them,
 * and an «off» on them cost real work for nothing — every approved reply
 * still waiting (the night-held ✅s he gave the evening before) cancelled and
 * every live draft expired, the one he was editing too, none of them back
 * when he switches it on again — each time he signed in on Telegram Desktop
 * or re-connected his account here. His «session exclusive» confirmation
 * promised nothing about that: it says the OLD server holds no copy of the
 * session (spec §17.14 row 1), not that he never logs in anywhere else.
 * Telegram shows him the login itself on every device he has.
 *
 * Nothing of the message is kept here — not its text, not a row — and only
 * the account the agent speaks from is touched (`agentOffFor`); every other
 * account, and this one with the agent off, does nothing at all.
 */
export async function agentTelegramNotice(account: AlarmAccount, kind: TelegramNoticeKind): Promise<{ agentOff: boolean }> {
  if (kind === 'login') return { agentOff: false };
  const agentOff = await agentOffFor(account, 'telegram_notice');
  if (agentOff) {
    await alarm(
      account,
      'AgentForcedOff',
      agentOffAlarmText({ managerName: account.managerName, reason: 'telegram_notice' }),
    );
  }
  return { agentOff };
}
