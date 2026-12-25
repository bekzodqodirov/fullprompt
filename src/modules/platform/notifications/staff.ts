import { eq, inArray, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../db/client';
import { notifications, users } from '../db/schema';
import { enqueue, JOB_SEND_TELEGRAM } from '../jobs/boss';
import { isTelegramMuted } from './mutes';
import { readdress } from './seat-mail';
import { canLogInSql } from '../users/login';
import { claimOnce, type OnceKey } from '../telegram/once';

/** What one staff Telegram message is — named, so the keyed and the plain sender take the same thing. */
export interface StaffTelegramInput {
  userIds: string[];
  /** For the per-user mute check and the notifications screen. */
  type: string;
  text: string;
  /** Excluded from delivery — normally the person who did the thing. */
  exceptUserId?: string | null;
  /**
   * Extra payload fields beside the text — e.g. the taskId that lets the
   * send worker attach the «Bajarildi» button (round 35 staff bot).
   */
  extra?: Record<string, unknown>;
  /**
   * Deliver to a recipient who muted the type — the answer to a re-run the
   * seller himself started (docs/SAKKIZ-R3.md, his ⭐ of Question 7). The row
   * is still the drain's, queued `pending` and marked `direct: true`, so it
   * is sent with the drain's pauses and its `payload.tg` written like any
   * other; a person who cannot log in still gets no row. Set only by
   * `sayOnce`'s `direct`.
   */
  ignoreMute?: boolean;
}

/**
 * A message written LATER than this after it was typed says so on the copy
 * («🕒 Yozilgan: …», Q5 a) — the one home both the customer's forward and the
 * task question/answer read.
 */
export const LATE_FORWARD_MS = 5 * 60_000;

/**
 * The per-recipient rows of one staff message, on a db OR a transaction —
 * the body of `notifyStaffTelegram`, and the half of `notifyStaffTelegramOnce`
 * that rides the claim's transaction. No kick: the drain is woken after the
 * commit, never from inside it.
 */
export async function queueStaffTelegram(dbOrTx: Db | Tx, input: StaffTelegramInput): Promise<number> {
  const named = [...new Set(input.userIds)].filter((id) => id && id !== input.exceptUserId);
  if (named.length === 0) return 0;
  // The AI seat's post goes to its pair (1c). The presser is left out AGAIN: they may be one of the two.
  const ids = (await readdress(dbOrTx, named, input.type)).filter((id) => id !== input.exceptUserId);
  if (ids.length === 0) return 0;

  const rows = await dbOrTx
    .select({ id: users.id, muted: users.mutedNotificationTypes, live: canLogInSql() })
    .from(users)
    .where(inArray(users.id, ids));

  let queued = 0;
  for (const person of rows) {
    // A colleague NOW (`canLogIn`, 0120): a leaver, or a person who never
    // signs in, gets no queued row at all.
    if (!person.live) continue;
    const mutedByUser = isTelegramMuted(person.muted, input.type);
    const direct = mutedByUser && input.ignoreMute === true;
    const muted = mutedByUser && !direct;
    await dbOrTx.insert(notifications).values({
      userId: person.id,
      channel: 'telegram',
      type: input.type,
      payload: { ...(input.extra ?? {}), text: input.text, ...(direct ? { direct: true } : {}) },
      status: muted ? 'muted' : 'pending',
      error: muted ? 'muted by user' : null,
    });
    if (!muted) queued += 1;
  }
  return queued;
}

/**
 * Kick the drain now rather than waiting for its minute tick: a colleague
 * answering "kim gaplashadi bu mijoz bilan?" a minute late has already been
 * answered by somebody walking over to ask.
 */
export async function kickTelegramDrain(): Promise<void> {
  await enqueue(JOB_SEND_TELEGRAM, {}).catch(() => {});
}

/**
 * One instant Telegram message to named colleagues.
 *
 * This is the piece that lets the internal conversation LIVE in Telegram, the
 * way the owner wants ("ichki chatni telegramda olib borishni belgila"): the
 * record stays on the card, and the ping — with a link back to that card —
 * lands where everybody already is. The bot and the linking flow have existed
 * since M0; what was missing was anything person-to-person and immediate.
 *
 * Pre-rendered text (DECISIONS #164): the message is composed where the
 * context is, stored whole, and `renderTelegramText` passes it through. That
 * also keeps this module free of per-type cases.
 *
 * Mutes are honoured per recipient, inactive users are skipped, and the
 * author never pings themselves — a notification about your own note is how
 * people learn to mute the type entirely.
 */
export async function notifyStaffTelegram(input: StaffTelegramInput): Promise<number> {
  const queued = await queueStaffTelegram(db, input);
  if (queued > 0) await kickTelegramDrain();
  return queued;
}

/**
 * The same message, written AT MOST ONCE per Telegram identity (Q5 a): the
 * claim and the rows in ONE transaction, then the kick. `duplicate` = this
 * exact incoming message or press already sent it. A null key is
 * `notifyStaffTelegram`.
 */
export async function notifyStaffTelegramOnce(
  key: OnceKey | null,
  input: StaffTelegramInput,
): Promise<{ queued: number; duplicate: boolean }> {
  if (!key) return { queued: await notifyStaffTelegram(input), duplicate: false };
  const out = await db.transaction(async (tx) => {
    if (!(await claimOnce(tx, key))) return { queued: 0, duplicate: true };
    return { queued: await queueStaffTelegram(tx, input), duplicate: false };
  });
  if (out.queued > 0) await kickTelegramDrain();
  return out;
}

/**
 * Can the bot reach this person with this kind of message right now?
 *
 * 'no_chat' — no linked staff chat (or no longer a colleague); 'muted' — the
 * person silenced the type on /profile. ONE answer for the three readers that
 * must agree (docs/TELEGRAM-TOPSHIRIQ.md §3-4): the «📵» in the draft's
 * «Kimga?» list (which shows ONLY 'no_chat' — a mute is a personal setting,
 * and the list is read by every colleague, review access-money-24), the
 * author's «⚠ … topshiriqni faqat saytda ko'radi» after a pick, and the
 * sentence a 💬 sender is told when the other side will not hear it.
 * One query for the lot.
 *
 * Asked about the AI seat it answers for the pair that reads the seat's post (1c), under the id it was ASKED about:
 * the best of the two, because one of them hearing it is the message heard.
 */
export type Reach = 'ok' | 'no_chat' | 'muted';

const REACH_ORDER: readonly Reach[] = ['ok', 'muted', 'no_chat'];

export async function reachOf(userIds: string[], type: string): Promise<Map<string, Reach>> {
  const asked = [...new Set(userIds)].filter(Boolean);
  const out = new Map<string, Reach>();
  if (asked.length === 0) return out;
  const ids = await readdress(db, asked, type);
  const rows = await db
    .select({
      id: users.id,
      muted: users.mutedNotificationTypes,
      live: canLogInSql(),
      // `${users}.id`, never `${users.id}`: a single-table select renders the
      // column bare, and a bare "id" inside this subquery is the LINK's own id
      // — every colleague read «📵 not linked» (#128, caught by its test).
      linked: sql<boolean>`EXISTS (SELECT 1 FROM telegram_links l
        WHERE l.user_id = ${users}.id AND l.status = 'linked' AND l.telegram_chat_id IS NOT NULL)`,
    })
    .from(users)
    .where(inArray(users.id, ids));
  for (const row of rows) {
    out.set(row.id, !row.live || !row.linked ? 'no_chat' : isTelegramMuted(row.muted, type) ? 'muted' : 'ok');
  }
  for (const id of ids) if (!out.has(id)) out.set(id, 'no_chat');
  for (const seat of new Set(asked.filter((id) => !ids.includes(id)))) {
    const pair = await readdress(db, [seat], type);
    out.set(seat, REACH_ORDER.find((reach) => pair.some((id) => out.get(id) === reach)) ?? 'no_chat');
  }
  return out;
}

/** The sentence an author or a sender reads when the other side will not hear (spec §4). */
export function reachLine(name: string, reach: Reach): string | null {
  if (reach === 'no_chat') return `⚠ ${name} Telegramga ulanmagan — topshiriqni faqat saytda ko‘radi`;
  if (reach === 'muted') return `⚠ ${name} topshiriq xabarlarini o‘chirgan — faqat saytda ko‘radi`;
  return null;
}

/** The user rows behind a set of ids — for building "who to tell" lists. */
export async function activeUserIds(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, [...new Set(ids)]));
  return rows.map((r) => r.id);
}

export async function userName(id: string): Promise<string> {
  const row = await db.query.users.findFirst({ where: eq(users.id, id) });
  return row?.fullName ?? '—';
}
