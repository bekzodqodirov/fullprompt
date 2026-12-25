import { sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db, type Tx } from '../../platform/db/client';
import { agentSeatUserId } from '../../platform/settings/agent-seat';
import { canLogInSql } from '../../platform/users/login';
import { bridgeState } from '../crm/telegram-live';
import { reachableAt } from '../crm/site-assign-rules';
import {
  AGENT_CONFIG_AUDIT_ID,
  agentAccountsReady,
  mayGovernAgent,
  readAgentConfig,
  setAgentMode,
  setAgentOwner,
  setAgentSeat,
  type ModeChange,
} from './config';

/**
 * The reserve number (stage 7 P4): a second Telegram account, connected and quiet, that the AI could speak from if
 * its own number is ever closed.
 *
 * Until somebody moves to it the reserve is only WATCHED — its session, its work-account box, its handle, and the day
 * a person last had its phone in his hand. It never answers and never writes first, and nothing moves to it by
 * itself: a machine that changes its own number after a ban would burn the second number the way it burned the first.
 */

/** 0161's own CHECK. */
export const RAMP_PER_DAY_MAX = 80;
export const RAMP_PER_DAY_DEFAULT = 20;

export type SwitchRefusal =
  | 'no_reserve'
  | 'reserve_signed_out'
  | 'reserve_quiet'
  | 'reserve_paused'
  | 'reserve_not_work'
  | 'reserve_no_handle';

export interface ReserveHealth {
  /** The listener's own word for the account: live, quiet, or signed out. */
  bridge: 'live' | 'quiet' | 'signed_out';
  paused: boolean;
  workAccount: boolean;
  /** Its @username, confirmed within the hour — what a customer would be told to write to. */
  handle: string | null;
}

/** Pure: everything that stands between the reserve and a move, all at once — a person mends them in one go. */
export function switchRefusals(reserve: ReserveHealth | null): SwitchRefusal[] {
  if (!reserve) return ['no_reserve'];
  const out: SwitchRefusal[] = [];
  if (reserve.bridge === 'signed_out') out.push('reserve_signed_out');
  else if (reserve.bridge === 'quiet') out.push('reserve_quiet');
  if (reserve.paused) out.push('reserve_paused');
  if (!reserve.workAccount) out.push('reserve_not_work');
  if (!reserve.handle) out.push('reserve_no_handle');
  return out;
}

export interface Reserve extends ReserveHealth {
  userId: string;
  name: string;
  phone: string | null;
  rampPerDay: number;
  phoneCheckedAt: Date | null;
}

/**
 * The reserve as it stands. The AI's own account is never its own reserve, whatever a row says: a move that stopped
 * half way leaves the row behind, and it must not be offered again.
 */
export async function readReserve(now: Date = new Date()): Promise<Reserve | null> {
  if (!(await agentAccountsReady())) return null;
  const [r] = await db.execute<{
    user_id: string;
    name: string;
    phone: string | null;
    status: string | null;
    last_seen_at: string | Date | null;
    work_account: boolean | null;
    username: string | null;
    checked_at: string | Date | null;
    paused: boolean;
    ramp_per_day: number;
    phone_checked_at: string | Date | null;
  }>(sql`
    SELECT aa.manager_user_id::text AS user_id, u.full_name AS name, t.tg_phone AS phone, t.status, t.last_seen_at,
           t.work_account, t.tg_username AS username, t.tg_username_checked_at AS checked_at,
           g.paused_at IS NOT NULL AS paused, aa.ramp_per_day, aa.phone_checked_at
      FROM agent_accounts aa
      JOIN users u ON u.id = aa.manager_user_id
      LEFT JOIN tg_accounts t ON t.manager_user_id = aa.manager_user_id
      LEFT JOIN tg_account_guard g ON g.account_id = t.id
     WHERE aa.role = 'reserve'
       AND aa.manager_user_id IS DISTINCT FROM (SELECT owner_user_id FROM agent_config WHERE id = 1)`);
  if (!r) return null;
  const when = (v: string | Date | null) => (v === null ? null : new Date(v));
  const account = r.status
    ? { status: r.status, lastSeenAt: when(r.last_seen_at), username: r.username, checkedAt: when(r.checked_at) }
    : null;
  const bridge = account ? bridgeState(account, now) : 'signed_out';
  const reach = reachableAt({ typedUsername: null, account }, now);
  return {
    userId: r.user_id,
    name: r.name,
    phone: r.phone,
    bridge: bridge === 'live' || bridge === 'signed_out' ? bridge : 'quiet',
    paused: r.paused,
    workAccount: r.work_account === true,
    handle: reach.ok ? reach.username : null,
    rampPerDay: Number(r.ramp_per_day),
    phoneCheckedAt: when(r.phone_checked_at),
  };
}

export interface ReserveCandidate {
  id: string;
  name: string;
  phone: string;
}

/** Who may be the reserve: a connected work account of a colleague, other than the AI's own number and its seat. */
function candidatesSql(seatId: string | null) {
  return sql`
    SELECT u.id::text AS id, u.full_name AS name, t.tg_phone AS phone
      FROM tg_accounts t
      JOIN users u ON u.id = t.manager_user_id
     WHERE t.status <> 'signed_out' AND t.session_enc IS NOT NULL AND t.work_account AND ${canLogInSql('u')}
       AND u.id IS DISTINCT FROM (SELECT owner_user_id FROM agent_config WHERE id = 1)
       AND u.id::text IS DISTINCT FROM ${seatId}::text`;
}

export async function reserveCandidates(): Promise<ReserveCandidate[]> {
  if (!(await agentAccountsReady())) return [];
  const seat = await agentSeatUserId(db);
  const rows = await db.execute<ReserveCandidate & Record<string, unknown>>(sql`${candidatesSql(seat)} ORDER BY u.full_name`);
  return [...rows].map((r) => ({ id: r.id, name: r.name, phone: r.phone }));
}

export type AccountsRefusal = 'forbidden' | 'not_ready' | 'not_candidate' | 'bad_ramp' | SwitchRefusal;
export class AccountsError extends Error {
  constructor(public readonly code: AccountsRefusal) {
    super(code);
  }
}

type Governor = { id: string; roles: readonly string[] };

async function door(actor: Governor): Promise<void> {
  if (!mayGovernAgent(actor)) throw new AccountsError('forbidden');
  if (!(await agentAccountsReady())) throw new AccountsError('not_ready');
}

/** One writer of the reserve at a time, and never beside a change of the AI's own account. */
async function lockReserve(tx: Tx): Promise<string | null> {
  await tx.execute(sql`SELECT 1 FROM agent_config WHERE id = 1 FOR UPDATE`);
  const [row] = await tx.execute<{ id: string }>(
    sql`SELECT manager_user_id::text AS id FROM agent_accounts WHERE role = 'reserve' FOR UPDATE`,
  );
  return row?.id ?? null;
}

function audit(tx: Tx, ctx: AuditContext, before: Record<string, unknown>, after: Record<string, unknown>) {
  return writeAudit(tx, ctx, {
    entityType: 'agent_config',
    entityId: AGENT_CONFIG_AUDIT_ID,
    action: 'update',
    before,
    after,
  });
}

/** Name the reserve, or nobody. The one it replaces simply stops being watched; its connection is not touched. */
export async function setReserve(actor: Governor, userId: string | null, ctx: AuditContext): Promise<void> {
  await door(actor);
  await db.transaction(async (tx) => {
    const before = await lockReserve(tx);
    if (before === userId) return;
    if (userId !== null) {
      const seat = await agentSeatUserId(tx);
      const [ok] = await tx.execute<{ id: string }>(sql`${candidatesSql(seat)} AND u.id = ${userId}::uuid`);
      if (!ok) throw new AccountsError('not_candidate');
    }
    // The row stays: it may hold a person's word about that number, or the ramp of a move that stopped half way.
    if (before !== null) {
      await tx.execute(
        sql`UPDATE agent_accounts SET role = 'main', updated_at = now() WHERE manager_user_id = ${before}::uuid`,
      );
    }
    // `retired_at` is never cleared: a number the AI spoke from once goes on owning what it won.
    if (userId !== null) {
      await tx.execute(sql`
        INSERT INTO agent_accounts (manager_user_id, role) VALUES (${userId}::uuid, 'reserve')
        ON CONFLICT (manager_user_id) DO UPDATE
          SET role = 'reserve', ramp_started_at = NULL, phone_checked_at = NULL, updated_at = now()`);
    }
    await audit(tx, ctx, { reserveUserId: before }, { reserveUserId: userId });
  });
}

/** How many replies a day the reserve may send in its first days at work. */
export async function setReserveRamp(actor: Governor, perDay: number, ctx: AuditContext): Promise<void> {
  await door(actor);
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > RAMP_PER_DAY_MAX) throw new AccountsError('bad_ramp');
  await db.transaction(async (tx) => {
    const id = await lockReserve(tx);
    if (id === null) throw new AccountsError('no_reserve');
    const [row] = await tx.execute<{ was: number }>(
      sql`SELECT ramp_per_day AS was FROM agent_accounts WHERE manager_user_id = ${id}::uuid`,
    );
    if (Number(row?.was) === perDay) return;
    await tx.execute(
      sql`UPDATE agent_accounts SET ramp_per_day = ${perDay}, updated_at = now() WHERE manager_user_id = ${id}::uuid`,
    );
    await audit(tx, ctx, { reserveRampPerDay: Number(row?.was) }, { reserveRampPerDay: perDay });
  });
}

/** «The phone is on and the SIM is paid» — the one fact about the reserve only a person can know. */
export async function markReserveChecked(actor: Governor, ctx: AuditContext): Promise<void> {
  await door(actor);
  await db.transaction(async (tx) => {
    const id = await lockReserve(tx);
    if (id === null) throw new AccountsError('no_reserve');
    await tx.execute(
      sql`UPDATE agent_accounts SET phone_checked_at = now(), updated_at = now() WHERE manager_user_id = ${id}::uuid`,
    );
    await audit(tx, ctx, { reservePhoneChecked: false }, { reservePhoneChecked: true });
  });
}

/**
 * Move the AI to the reserve, through the doors that already change its account — so everything they do comes with
 * them: the waiting replies are cancelled, «o'zi yuborish» is disarmed, and the AI stays OFF until the new number's
 * session is confirmed and somebody switches it on.
 *
 * What the old number WON stays the machine's: its row carries `retired_at`, and everything that asks «is this the
 * AI's» reads the whole set (`seatUserIds`). Nothing is rewritten — not an owner, not a prixod's stamp. A number that
 * was never named the AI's seat is somebody's own account the AI answered from; that person keeps it, and so do his
 * customers, so it is not retired.
 *
 * What must not be lost is written first and the roles last: a move that dies between leaves a number that is slower
 * than it could be and an old one that still owns its customers — never a number that starts at full speed, never a
 * customer nobody owns. (`retired_at` on the seat that is still in use changes nothing: the set holds it once.)
 */
export async function switchToReserve(actor: Governor, ctx: AuditContext): Promise<ModeChange> {
  await door(actor);
  const reserve = await readReserve();
  const refusal = switchRefusals(reserve)[0];
  if (refusal || !reserve) throw new AccountsError(refusal ?? 'no_reserve');
  const old = (await readAgentConfig())?.ownerUserId ?? null;
  const hadSeat = old !== null && (await agentSeatUserId(db)) === old;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      UPDATE agent_accounts SET ramp_started_at = now(), updated_at = now()
       WHERE manager_user_id = ${reserve.userId}::uuid AND role = 'reserve'`);
    if (old === null || !hadSeat) return;
    await tx.execute(sql`
      INSERT INTO agent_accounts (manager_user_id, role, retired_at) VALUES (${old}::uuid, 'main', now())
      ON CONFLICT (manager_user_id) DO UPDATE
        SET retired_at = coalesce(agent_accounts.retired_at, now()), updated_at = now()`);
    await carryNotes(tx, old, reserve.userId);
  });
  const change = await setAgentMode(actor, 'off', ctx);
  await setAgentOwner(actor, reserve.userId, ctx);
  if (hadSeat) await setAgentSeat(actor, reserve.userId, ctx);
  await db.transaction(async (tx) => {
    if (old !== null && hadSeat) {
      await tx.execute(
        sql`UPDATE agent_accounts SET role = 'retired', updated_at = now() WHERE manager_user_id = ${old}::uuid`,
      );
    }
    await tx.execute(
      sql`UPDATE agent_accounts SET role = 'main', updated_at = now() WHERE manager_user_id = ${reserve.userId}::uuid`,
    );
    await audit(tx, ctx, { reserveUserId: reserve.userId }, { reserveUserId: null });
  });
  return change;
}

/**
 * What the machine knew about each customer goes with it: his language, «do not write to him», and the note of what
 * he wanted and what was promised next. The chats themselves do not move — a person is the same number in Telegram
 * whoever he writes to, so the note finds him when he writes to the new one. Who he IS is not carried: the new chat
 * proves that by itself, or a wrong bind would follow him.
 */
async function carryNotes(tx: Tx, from: string, to: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO agent_conversations AS mine (manager_user_id, peer_id, locale, muted_at, mute_reason)
    SELECT ${to}::uuid, c.peer_id, c.locale, c.muted_at, c.mute_reason
      FROM agent_conversations c
     WHERE c.manager_user_id = ${from}::uuid AND (c.locale IS NOT NULL OR c.muted_at IS NOT NULL)
    ON CONFLICT (manager_user_id, peer_id) DO UPDATE
      SET locale = coalesce(mine.locale, excluded.locale),
          mute_reason = CASE WHEN mine.muted_at IS NULL THEN excluded.mute_reason ELSE mine.mute_reason END,
          muted_at = coalesce(mine.muted_at, excluded.muted_at),
          updated_at = now()`);
  await tx.execute(sql`
    INSERT INTO agent_conversation_record (manager_user_id, peer_id, goal, claims, next_step, next_step_at)
    SELECT ${to}::uuid, r.peer_id, r.goal, r.claims, r.next_step, r.next_step_at
      FROM agent_conversation_record r
     WHERE r.manager_user_id = ${from}::uuid
    ON CONFLICT (manager_user_id, peer_id) DO NOTHING`);
}
