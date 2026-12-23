import { eq, sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { tgAccounts, users } from '../../platform/db/schema';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { addDays, tashkentDay } from '../../platform/time/tashkent';
import { readGuard, type GuardState } from '../crm/account-guard';
import type { PauseKind } from '../crm/telegram-guard';
import { agentAccountsReady, readAgentConfig } from './config';

/**
 * The state of the AI's Telegram number, and what to do about it (stage 7 P3).
 *
 * Telegram tells the listener that something is wrong, never how long it lasts: a limitation's last day is read by a
 * person from Telegram's own spam bot, on the phone with the SIM. So a state is the machine's fact (a pause, a dead
 * session) refined by a person's word — and the word counts only while it still describes that fact. Otherwise
 * «Cheklangan» typed in May would describe the pause of September.
 */

export const STATED = ['limited', 'frozen', 'banned'] as const;
export type StatedAccount = (typeof STATED)[number];
export type AccountState = 'ok' | 'signed_out' | StatedAccount;

export function isStatedAccount(raw: string): raw is StatedAccount {
  return (STATED as readonly string[]).includes(raw);
}

export interface AccountFacts {
  signedOut: boolean;
  /** Why the session ended, as the listener stored it. */
  lastError: string | null;
  pausedAt: Date | null;
  pausedKind: PauseKind | null;
  stated: { state: StatedAccount; at: Date } | null;
}

/** Telegram's words for «this account itself is gone». `INPUT_USER_…` is about a RECIPIENT, never about us. */
export function numberGone(reason: string | null): boolean {
  return reason !== null && /(?<!INPUT_)USER_DEACTIVATED|PHONE_NUMBER_BANNED/u.test(reason);
}

/** Pure: the state the page and the alarms speak of. */
export function accountStateOf(f: AccountFacts): AccountState {
  if (f.signedOut) {
    return f.stated?.state === 'banned' || numberGone(f.lastError) ? 'banned' : 'signed_out';
  }
  if (!f.pausedAt) return 'ok';
  // A person's word about THIS pause; one given before it began was about an earlier trouble.
  if (f.stated && f.stated.at.getTime() >= f.pausedAt.getTime()) return f.stated.state;
  return stateOfPause(f.pausedKind);
}

/** What a pause alone says. Every kind but a freeze is a limitation the number can come back from. */
export function stateOfPause(kind: PauseKind | null): 'limited' | 'frozen' {
  return kind === 'frozen' ? 'frozen' : 'limited';
}

/** What to do, in the order a person does it — the bot's words (Uzbek, as every staff alarm). */
export const ACCOUNT_STATE_STEPS: Record<Exclude<AccountState, 'ok'>, string> = {
  limited:
    'Nima qilish kerak: SIM turgan telefonda Telegram’dagi @SpamBot’ga yozing va cheklov qachon tugashini ko‘ring. ' +
    'So‘ng saytda «Suhbatlar → AI sotuvchi → Sozlamalar»dagi «Raqam holati»da «Cheklangan»ni tanlab, sanani yozing. ' +
    'Tekshirib bo‘lgach «Tekshirdim, qayta yoqish»ni bosing: shundan keyin AI’ni o‘sha sahifada qayta yoqing.',
  frozen:
    'Nima qilish kerak: raqam muzlatilgan, undan yozib bo‘lmaydi. SIM turgan telefonda Telegram ilovasini oching va ' +
    '«Appeal» (shikoyat) orqali murojaat qiling. Telegram muzlatishni olib tashlamaguncha qayta yoqmang.',
  banned:
    'Bu raqam Telegram tomonidan yopilgan, qayta ulab bo‘lmaydi. Mijozlarga sotuvchilar o‘z raqamidan yozishi kerak. ' +
    'AI’ni boshqa raqamga o‘tkazish haqida rahbar qaror qiladi.',
  signed_out:
    'Nima qilish kerak: SIM turgan telefon yoqilganini tekshiring va saytda «Suhbatlar → Ulash» orqali raqamni qayta ulang.',
};

const STATE_HEAD: Record<Exclude<AccountState, 'ok'>, string> = {
  limited: '⚠️ Telegram AI raqamini CHEKLADI. Hozir bu raqamdan hech narsa ketmayapti.',
  frozen: '⛔ Telegram AI raqamini MUZLATDI.',
  banned: '🚫 AI raqami YOPILGAN.',
  signed_out: '⚠️ AI raqamining Telegram seansi uzildi. Hozir bu raqamdan hech narsa ketmayapti.',
};

export function accountStateText(state: Exclude<AccountState, 'ok'>): string {
  return `${STATE_HEAD[state]}\n${ACCOUNT_STATE_STEPS[state]}`;
}

/**
 * Is this the number the AI speaks from, on a server that has the panel these words point at? Never throws: it stands
 * between a pause already written and the alarm about it, and an alarm without the steps beats no alarm.
 */
export async function isAgentNumber(managerUserId: string): Promise<boolean> {
  try {
    if (!(await agentAccountsReady())) return false;
    return (await readAgentConfig())?.ownerUserId === managerUserId;
  } catch (err) {
    console.error('[agent] AI raqami aniqlanmadi:', err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * Tell the people who hold the number: whoever has the phone and the SIM, and the pair that answers for the AI; a
 * number that is gone also reaches whoever holds the reserve's phone. `except` are the people who are reading about
 * the same trouble in a message of their own — nobody gets two. Never throws: the alarm beside it must stand.
 */
export async function tellAccountState(state: Exclude<AccountState, 'ok'>, except: readonly string[]): Promise<number> {
  try {
    // Behind a dynamic import: the listener's bundle carries this file, and the topics bring the whole layer.
    const { designated, designatedRows } = await import('./designations');
    const people = new Set([...(await designated('seat_phone')), ...(await designated('supervisor'))]);
    if (state === 'banned') for (const r of await designatedRows('reserve_phone', db)) people.add(r.userId);
    for (const id of except) people.delete(id);
    if (people.size === 0) return 0;
    return await notifyStaffTelegram({ userIds: [...people], type: 'AgentAccountState', text: accountStateText(state) });
  } catch (err) {
    console.error('[agent] raqam holati xabari ketmadi:', err instanceof Error ? err.message : err);
    return 0;
  }
}

export interface AccountPanel {
  accountId: string;
  managerUserId: string;
  name: string;
  phone: string;
  state: AccountState;
  signedOut: boolean;
  pausedAt: Date | null;
  /** The person's word, only while it stands. */
  stated: StatedAccount | null;
  /** `YYYY-MM-DD`: no first messages from this number before this day. Null once it has passed. */
  writeFirstOffUntil: string | null;
}

interface PanelRow extends Record<string, unknown> {
  account_id: string;
  manager_user_id: string;
  name: string;
  phone: string;
  status: string;
  last_error: string | null;
  state: string | null;
  state_set_at: string | Date | null;
  write_first_off_until: string | null;
}

function factsOf(r: PanelRow, guard: Pick<GuardState, 'pausedAt' | 'pausedKind'>): AccountFacts {
  return {
    signedOut: r.status === 'signed_out',
    lastError: r.last_error,
    pausedAt: guard.pausedAt,
    pausedKind: guard.pausedKind,
    stated:
      r.state !== null && isStatedAccount(r.state) && r.state_set_at !== null
        ? { state: r.state, at: new Date(r.state_set_at) }
        : null,
  };
}

/** The panel of one person's number; null = no connection at all, or one migration behind. */
export async function accountPanel(managerUserId: string | null, now: Date = new Date()): Promise<AccountPanel | null> {
  if (!managerUserId || !(await agentAccountsReady())) return null;
  const [r] = await db.execute<PanelRow>(sql`
    SELECT t.id::text AS account_id, t.manager_user_id::text, u.full_name AS name, t.tg_phone AS phone, t.status,
           t.last_error, aa.state, aa.state_set_at, aa.write_first_off_until::text
      FROM tg_accounts t
      JOIN users u ON u.id = t.manager_user_id
      LEFT JOIN agent_accounts aa ON aa.manager_user_id = t.manager_user_id
     WHERE t.manager_user_id = ${managerUserId}::uuid`);
  if (!r) return null;
  const guard = await readGuard(r.account_id);
  const facts = factsOf(r, guard);
  const state = accountStateOf(facts);
  const until = r.write_first_off_until;
  return {
    accountId: r.account_id,
    managerUserId: r.manager_user_id,
    name: r.name,
    phone: r.phone,
    state,
    signedOut: facts.signedOut,
    pausedAt: guard.pausedAt,
    stated: facts.stated && facts.stated.state === state ? state : null,
    writeFirstOffUntil: until && until > tashkentDay(now) ? until : null,
  };
}

export type AccountStateRefusal = 'forbidden' | 'not_ready' | 'not_paused' | 'bad_date';
export class AccountStateError extends Error {
  constructor(public readonly code: AccountStateRefusal) {
    super(code);
  }
}

/** After a limitation ends the number stays quiet towards strangers for a week more. */
export const WRITE_FIRST_REST_DAYS = 7;
/** A limitation longer than this is a typo in the year, not a limitation. */
export const LIMIT_MAX_DAYS = 366;

/**
 * A person's word about the number — the pause's own door (`clearAccountPause`): the account's manager or a
 * super_admin. It never pauses, never clears a pause and never sends: «Cheklangan» on a number nothing is wrong with
 * is refused rather than stored for a later trouble to inherit. `until` (the limitation's last day) also sets the
 * day before which this number starts no conversation.
 */
export async function setAccountState(
  actor: { id: string; roles: readonly string[] },
  accountId: string,
  state: StatedAccount | null,
  until: string | null,
  ctx: AuditContext,
  now: Date = new Date(),
): Promise<void> {
  if (!(await agentAccountsReady())) throw new AccountStateError('not_ready');
  const today = tashkentDay(now);
  if (until !== null && (state !== 'limited' || !realDay(until) || until < today || until > addDays(today, LIMIT_MAX_DAYS))) {
    throw new AccountStateError('bad_date');
  }
  const told = await db.transaction(async (tx) => {
    // Row alone first, joined facts after (#1585).
    const [acc] = await tx
      .select({ managerUserId: tgAccounts.managerUserId, status: tgAccounts.status, lastError: tgAccounts.lastError })
      .from(tgAccounts)
      .where(eq(tgAccounts.id, accountId))
      .for('share');
    if (!acc || (acc.managerUserId !== actor.id && !actor.roles.includes('super_admin'))) {
      throw new AccountStateError('forbidden');
    }
    const guard = await readGuard(accountId, tx);
    const signedOut = acc.status === 'signed_out';
    if (state === 'banned' ? !signedOut && !guard.pausedAt : state !== null && (signedOut || !guard.pausedAt)) {
      throw new AccountStateError('not_paused');
    }
    // One writer at a time per number, whether or not it has a row yet.
    await tx.execute(sql`SELECT 1 FROM ${users} WHERE id = ${acc.managerUserId}::uuid FOR NO KEY UPDATE`);
    const [before] = await tx.execute<{ state: string | null; state_set_at: string | Date | null; off: string | null }>(sql`
      SELECT state, state_set_at, write_first_off_until::text AS off FROM agent_accounts
       WHERE manager_user_id = ${acc.managerUserId}::uuid`);
    const wasState = accountStateOf({
      signedOut,
      lastError: acc.lastError,
      pausedAt: guard.pausedAt,
      pausedKind: guard.pausedKind,
      stated:
        before?.state && isStatedAccount(before.state) && before.state_set_at
          ? { state: before.state, at: new Date(before.state_set_at) }
          : null,
    });
    const off = until === null ? (before?.off ?? null) : addDays(until, WRITE_FIRST_REST_DAYS);
    // The database's clock, as the pause's own stamp is: the two are compared.
    await tx.execute(sql`
      INSERT INTO agent_accounts (manager_user_id, state, state_set_by, state_set_at, write_first_off_until)
      VALUES (${acc.managerUserId}::uuid, ${state}, ${state === null ? null : actor.id}::uuid,
              ${state === null ? sql`NULL::timestamptz` : sql`clock_timestamp()`}, ${off}::date)
      ON CONFLICT (manager_user_id) DO UPDATE
        SET state = EXCLUDED.state, state_set_by = EXCLUDED.state_set_by, state_set_at = EXCLUDED.state_set_at,
            write_first_off_until = EXCLUDED.write_first_off_until, updated_at = now()`);
    await writeAudit(tx, ctx, {
      entityType: 'tg_account',
      entityId: accountId,
      action: 'update',
      before: { state: before?.state ?? null, writeFirstOffUntil: before?.off ?? null },
      after: { state, writeFirstOffUntil: off },
    });
    return state !== null && state !== wasState ? { state, managerUserId: acc.managerUserId } : null;
  });
  // Only a word that says something new, and only about the AI's own number.
  if (told && (await isAgentNumber(told.managerUserId))) {
    await tellAccountState(told.state, [actor.id]);
  }
}

/** `2026-02-30` is refused, not rolled to March (round 99). */
function realDay(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(raw)) return false;
  const d = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === raw;
}
