import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db, type Tx } from '../../platform/db/client';
import { logger } from '../../platform/logger';
import { kickTelegramDrain } from '../../platform/notifications/staff';
import { quietHour } from '../../platform/telegram/send';
import { tashkentDay } from '../../platform/time/tashkent';
import type { FreightBand } from '../calc/pricing';
import { tariffFor } from '../calc/tariff-read';
import { tariffColumnLockKey } from '../calc/tariff-rule';
import { agentFullP1Ready, mayRunAgent, readAgentConfig } from './config';
import { TRUCK_ZONE } from './estimate';
import { queueSeatCard } from './seat-cards';
import { readSendCaps, SEND_CAPS_AUDIT_ID } from './send-caps';
import { SITE_TARIFF } from './site-estimate';

/**
 * The China column he vouched for (spec SPEC-P1-v2 §1.6, ⭐ Q7 a): after the website's table runs out nothing
 * independent checks an /admin/tarif row — and with no daily count (his «7») a mistyped band (16 for 160) would
 * go by itself to every customer of that density, and the re-price at the send (§1.3) would agree with the same
 * wrong row. So an estimate reply waits for his ✅ while the column has CHANGED since he last vouched for it
 * (`tariff_unconfirmed`, a gate fact): one ✅ on an estimate card priced on that column, or «✅ Tarif to'g'ri» on
 * the 14-day notice or the page, clears it. Before the expiry too: it costs one ✅ per tariff edit.
 *
 * Stored on the 0148 side table (`agent_send_caps.tariff_confirmed_at`), never a column of agent_config.
 */

/** When the China column on `day` last changed, and when any of its rows was last WRITTEN (both null: no column). */
interface TariffStamps {
  changed: Date | null;
  written: Date | null;
}

/**
 * The two moments of the China column on `day`, in ONE read. `changed`: a row written — inserted, or re-priced by
 * the dictionary's upsert, which keeps `created_at` and is read off its audit row — or a dated row coming into
 * force at the start of its day, Tashkent's. `written`: the same without the coming into force — what a pre-vouch
 * (`confirmTariff(…, {forDay})`) is measured against, because the list it vouched for was ALREADY written when he
 * looked at it and only its date had not come. Every row in force on or before the day counts (an edit to a
 * superseded row counts too: failing closed costs one ✅).
 */
async function tariffStamps(day: string): Promise<TariffStamps> {
  const rows = await db.execute<{ changed_ms: number | null; written_ms: number | null }>(sql`
    SELECT (extract(epoch FROM max(greatest(
              t.created_at,
              coalesce(a.at, t.created_at),
              (t.effective_date::timestamp AT TIME ZONE 'Asia/Tashkent')
            ))) * 1000)::float8 AS changed_ms,
           (extract(epoch FROM max(greatest(t.created_at, coalesce(a.at, t.created_at)))) * 1000)::float8 AS written_ms
      FROM calc_freight_tariffs t
      LEFT JOIN LATERAL (SELECT max(l.created_at) AS at FROM audit_log l
                          WHERE l.entity_type = 'calc_tariff' AND l.entity_id = t.id) a ON true
     WHERE t.zone = ${TRUCK_ZONE} AND t.effective_date <= ${day}::date`);
  const at = (ms: number | null | undefined) => (ms === null || ms === undefined ? null : new Date(Number(ms)));
  return { changed: at(rows[0]?.changed_ms), written: at(rows[0]?.written_ms) };
}

/**
 * When the China column, as it stands on `day`, last CHANGED (`tariffStamps`). null: no China column at all — no
 * truck figure can be priced then (the tool refuses), so there is nothing to vouch for.
 */
export async function tariffChangedAt(day: string): Promise<Date | null> {
  return (await tariffStamps(day)).changed;
}

/** The audit verb of a pre-vouch — the row IS the record (stage 4 «Sana», DECISIONS #1880). */
export const PREVOUCH_VIA = 'tarif_oldindan';

/** How many of his newest pre-vouches are asked: one for each future list he looked at, with room to spare. */
const PREVOUCH_LOOKBACK = 20;

/** One «✅ … oldindan»: the column as it will stand on `forDay`, its stamp, and the moment it was read. */
export interface TariffPrevouch {
  forDay: string;
  fingerprint: string;
  readAt: Date;
}

/**
 * His newest pre-vouches, newest first. Kept as their AUDIT rows and nowhere else (DECISIONS #1880): a column on
 * `agent_send_caps` is a migration, and the record of a money vouch is exactly what the audit log is for — a row
 * that cannot be edited or deleted, read back by its verb. A row a reader cannot make sense of is no vouch.
 */
export async function tariffPrevouches(handle: Pick<typeof db, 'execute'> | Tx = db): Promise<TariffPrevouch[]> {
  const rows = await handle.execute<{ for_day: string | null; fingerprint: string | null; read_at: string | null }>(sql`
    SELECT after->>'forDay' AS for_day, after->>'fingerprint' AS fingerprint, after->>'readAt' AS read_at
      FROM audit_log
     WHERE entity_type = 'agent_send_caps' AND entity_id = ${SEND_CAPS_AUDIT_ID}::uuid AND after->>'via' = ${PREVOUCH_VIA}
     ORDER BY created_at DESC, id DESC
     LIMIT ${PREVOUCH_LOOKBACK}`);
  const out: TariffPrevouch[] = [];
  for (const r of rows) {
    const at = r.read_at === null ? NaN : Date.parse(r.read_at);
    if (!r.for_day || !/^\d{4}-\d{2}-\d{2}$/u.test(r.for_day) || !r.fingerprint || !/^[0-9a-f]{8}$/u.test(r.fingerprint) || !Number.isFinite(at)) continue;
    out.push({ forDay: r.for_day, fingerprint: r.fingerprint, readAt: new Date(at) });
  }
  return out;
}

/**
 * Does one of his pre-vouches stand for this column (pure)? It does when the column's content IS the one he was
 * shown (the stamp) and no row of it was written after he read it. Its date is not asked: a column whose bands
 * equal what he vouched for, untouched since, is what he vouched for — on 01.01 or on any other day. Every other
 * change (an edit, a list deleted or added in between) moves the stamp or the write time, and the reply waits.
 */
export function prevouchStands(
  column: { fingerprint: string; written: Date | null },
  prevouches: readonly TariffPrevouch[],
): boolean {
  if (column.written === null) return false;
  return prevouches.some((p) => p.fingerprint === column.fingerprint && column.written!.getTime() <= p.readAt.getTime());
}

/**
 * Has the China column changed since his last ✅ on it? A server one migration behind 0148 has nowhere to keep a
 * ✅ — unconfirmed (it cannot tick «Narx» either, so nothing priced goes by itself there anyway).
 */
export async function tariffUnconfirmed(now: Date): Promise<boolean> {
  const caps = await readSendCaps();
  if (!caps.ready) return true;
  const day = tashkentDay(now);
  const { changed, written } = await tariffStamps(day);
  if (changed === null) return false;
  if (caps.tariffConfirmedAt !== null && changed.getTime() <= caps.tariffConfirmedAt.getTime()) return false;
  // A list dated ahead that he looked at before its day (stage 4 «Sana»): its coming into force is no change to him.
  const prevouches = await tariffPrevouches();
  if (prevouches.length === 0) return true;
  return !prevouchStands({ fingerprint: tariffFingerprint(await tariffFor(day)), written }, prevouches);
}

/**
 * His ✅ on the column as it stood at `asOf` — inside the caller's transaction (decide's approval: the ✅ that sent
 * an estimate priced on today's table, spec §1.6). Never moves the mark BACK: a ✅ on an older card vouches for
 * no write after it. Not audited here — the approval's own audit row is the record.
 */
export async function confirmTariffInTx(tx: Tx, asOf: Date, actorId: string | null): Promise<void> {
  await tx.execute(sql`
    INSERT INTO agent_send_caps (id, tariff_confirmed_at, updated_by) VALUES (1, ${asOf.toISOString()}::timestamptz, ${actorId}::uuid)
    ON CONFLICT (id) DO UPDATE
       SET tariff_confirmed_at = greatest(coalesce(agent_send_caps.tariff_confirmed_at, excluded.tariff_confirmed_at), excluded.tariff_confirmed_at),
           updated_at = now(), updated_by = excluded.updated_by`);
}

/** The China column's bands, as a short stamp of their content — what «✅ Tarif to'g'ri» vouches for. */
export function tariffFingerprint(bands: readonly FreightBand[]): string {
  const cn = bands
    .filter((b) => b.zone === TRUCK_ZONE)
    .map((b) => [b.minDensity, b.maxDensity, b.priceUsd, b.perKg])
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  return createHash('sha256').update(JSON.stringify(cn)).digest('hex').slice(0, 8);
}

/** The stamp of the column in force today. */
export async function currentTariffFingerprint(now: Date = new Date()): Promise<string> {
  return tariffFingerprint(await tariffFor(tashkentDay(now)));
}

/** The stamp of the column as it will stand on `day` (YYYY-MM-DD) — what a pre-vouch is shown and vouches for. */
export async function tariffFingerprintFor(day: string): Promise<string> {
  return tariffFingerprint(await tariffFor(day));
}

export type TariffConfirmRefusal = 'not_ready' | 'forbidden' | 'tariff_changed' | 'tariff_day';

export class TariffConfirmError extends Error {
  constructor(public readonly code: TariffConfirmRefusal) {
    super(code);
  }
}

/** A real calendar day, YYYY-MM-DD (a «2027-02-30» is no day). */
function isCalendarDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/**
 * «✅ Tarif to'g'ri» — on the 14-day notice in the bot, or on the page. The holder's or a super_admin's (the
 * page's own door, `mayRunAgent` — he edits /admin/tarif himself). It vouches for the column it was SHOWN with
 * (`seen`, the stamp the button carries): a column written since is refused in words, never confirmed unseen. The
 * mark is the moment the column was read, so a write landing between the read and the stamp stays unconfirmed.
 * Audited.
 *
 * Says it ONCE (fix pass 3): a column already vouched for since its last change is `already` — no second mark, no
 * second audit row — so a press delivered again, or tapped again, answers with a toast and never a second message.
 *
 * `forDay` (stage 4 «Sana», DECISIONS #1880): the PRE-vouch — the column as it will stand on a day AHEAD (01.01.2027,
 * when the website's table ends and a list he typed for the new year comes into force). The same door, the same
 * lock and the same «only what was shown»; what it writes is an audit row (`PREVOUCH_VIA`) carrying the stamp and
 * the read moment, and `tariffUnconfirmed` reads it back (`prevouchStands`). Today's mark is not moved: the column
 * in force today is not what he looked at. A day that is today or past is `tariff_day` — that is the ordinary ✅.
 */
export async function confirmTariff(
  actor: { id: string; roles: readonly string[] },
  seen: string,
  ctx: AuditContext,
  opts: { forDay?: string } = {},
): Promise<'confirmed' | 'already'> {
  if (!(await agentFullP1Ready())) throw new TariffConfirmError('not_ready');
  if (!mayRunAgent(actor, await readAgentConfig())) throw new TariffConfirmError('forbidden');
  const forDay = opts.forDay;
  if (forDay !== undefined && (!isCalendarDay(forDay) || forDay <= tashkentDay(new Date()))) {
    throw new TariffConfirmError('tariff_day');
  }
  // A list save of the China column in flight holds its zone's lock until commit: wait for it (a shared lock taken
  // and released at once), so the column read below is never older than a write that commits after `readAt` —
  // that write's rows are stamped when they are inserted, after this wait (judge MR-8, docs/TARIF-ROYXAT.md). The
  // COLUMN's key: a follower's column is written by its source's saves (§9, review W2) — the same key for «cn».
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtext(${tariffColumnLockKey(TRUCK_ZONE)}))`);
  });
  const readAt = new Date();
  if (forDay !== undefined) return prevouchTariff(actor, seen, forDay, readAt, ctx);
  if ((await currentTariffFingerprint(readAt)) !== seen) throw new TariffConfirmError('tariff_changed');
  // On the pool, before the transaction (#714): when the column as it stands today last changed.
  const changed = await tariffChangedAt(tashkentDay(readAt));
  return db.transaction(async (tx) => {
    const before = await tx.execute<{ at_ms: number | null }>(
      sql`SELECT (extract(epoch FROM tariff_confirmed_at) * 1000)::float8 AS at_ms FROM agent_send_caps WHERE id = 1 FOR UPDATE`,
    );
    const was = before[0]?.at_ms;
    if (was !== null && was !== undefined && (changed === null || Number(was) >= changed.getTime())) return 'already';
    await confirmTariffInTx(tx, readAt, actor.id);
    await writeAudit(tx, ctx, {
      entityType: 'agent_send_caps',
      entityId: SEND_CAPS_AUDIT_ID,
      action: 'update',
      before: { tariffConfirmedAt: was === null || was === undefined ? null : new Date(Number(was)).toISOString() },
      after: { tariffConfirmedAt: readAt.toISOString(), via: 'tarif_togri', fingerprint: seen },
    });
    return 'confirmed';
  });
}

/**
 * The pre-vouch's write (after `confirmTariff`'s door, lock and read moment). Said ONCE like the ✅: a pre-vouch
 * that already stands for this very column is `already`. The singleton row is locked for the check-and-write, so
 * two presses write one row.
 */
async function prevouchTariff(
  actor: { id: string },
  seen: string,
  forDay: string,
  readAt: Date,
  ctx: AuditContext,
): Promise<'confirmed' | 'already'> {
  if ((await tariffFingerprintFor(forDay)) !== seen) throw new TariffConfirmError('tariff_changed');
  // On the pool, before the transaction (#714).
  const { written } = await tariffStamps(forDay);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM agent_send_caps WHERE id = 1 FOR UPDATE`);
    if (prevouchStands({ fingerprint: seen, written }, await tariffPrevouches(tx))) return 'already';
    await writeAudit(tx, { ...ctx, actorId: ctx.actorId ?? actor.id }, {
      entityType: 'agent_send_caps',
      entityId: SEND_CAPS_AUDIT_ID,
      action: 'update',
      before: null,
      after: { via: PREVOUCH_VIA, forDay, fingerprint: seen, readAt: readAt.toISOString() },
    });
    return 'confirmed';
  });
}

/**
 * The page's line about a list dated AHEAD of today (stage 4 «Sana»): the NEAREST future day on which the China
 * column changes, its stamp, and whether a pre-vouch already stands for it. null: no list is dated ahead — on
 * 01.01 the column in force today goes on, and today's ✅ covers it.
 */
export async function nextTariffPrevouch(now: Date = new Date()): Promise<{ day: string; fingerprint: string; vouched: boolean } | null> {
  const today = tashkentDay(now);
  const rows = await db.execute<{ day: string | null }>(sql`
    SELECT min(effective_date)::text AS day FROM calc_freight_tariffs WHERE zone = ${TRUCK_ZONE} AND effective_date > ${today}::date`);
  const day = rows[0]?.day ?? null;
  if (day === null) return null;
  const fingerprint = await tariffFingerprintFor(day);
  const { written } = await tariffStamps(day);
  return { day, fingerprint, vouched: prevouchStands({ fingerprint, written }, await tariffPrevouches()) };
}

/** How many days before the website's `validThrough` the notice goes (spec §1.6). */
export const TARIFF_NOTICE_DAYS = 14;

/** The first Tashkent day the notice may go for this `validThrough`. */
export function tariffNoticeFrom(validThrough: string): string {
  const d = new Date(`${validThrough}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - TARIFF_NOTICE_DAYS);
  return d.toISOString().slice(0, 10);
}

/** The notice's words — the column and the date, no customer anywhere. */
export function tariffNoticeText(validThrough: string, day: string): string {
  const [y, m, dd] = validThrough.split('-');
  const when = `${dd}.${m}.${y}`;
  const head =
    day > validThrough
      ? `📅 Saytdagi narx jadvali ${when} da tugadi.`
      : `📅 Saytdagi narx jadvali ${when} da tugaydi.`;
  return [
    head,
    "Shundan keyin AI mashina yo'lkirasini «/admin/tarif»dagi Xitoy ustunidan aytadi (muddat 15-25 kun).",
    "Ustunni tekshiring: to'g'ri bo'lsa «✅ Tarif to'g'ri» ni bosing. Ustun o'zgarsa, keyingi birinchi narxli javob sizning ✅ingizni kutadi.",
  ].join('\n');
}

/**
 * The suites' switch (`AGENT_TARIFF_NOTICE=off`, set by vitest.config and the Playwright server's env — the
 * `GEO_NETWORK` / `NAV_AUTO` precedent). The notice is ONE claim per table on the one database every test file and
 * the browser suite's own server share, and any sweep on or after `validThrough − 14 days` takes it: from 2026-12-17
 * every file that runs `agentSweep` — seven of them, and the e2e server's own minute sweep — would have left the
 * claim spent on a deactivated fixture holder with a card queued to him. Configuration left behind (#183), and a
 * suite whose behaviour changes by the calendar (review of 0148 as built). The notice's own tests switch it on.
 */
export function tariffNoticeOn(): boolean {
  return process.env.AGENT_TARIFF_NOTICE !== 'off';
}

/**
 * The 14-day notice (spec §1.6): ONCE per `validThrough` — the claim is `agent_send_caps.tariff_notice_for`, taken
 * by a compare-and-set so two sweeps send one — to whoever reads the agent's cards (`seat-cards.ts`: the holder, or
 * the rahbar while the holder is the AI seat — stage 1b P3), by day only (a claim taken at 03:00 would be its one
 * chance, delivered at night). A deploy after the date sends it too, worded as past. Returns whether it was sent.
 *
 * Its button's door is unchanged (`mayRunAgent`, a money vouch — STAGE-1B-1C.md §5): a reader of the pair who is
 * neither the holder nor a super_admin is told so in words (`TARIFF_CONFIRM_WORDS.forbidden`), never in silence.
 */
export async function tariffExpiryNotice(now: Date): Promise<boolean> {
  if (!tariffNoticeOn()) return false;
  const valid = SITE_TARIFF.validThrough;
  const day = tashkentDay(now);
  if (day < tariffNoticeFrom(valid) || quietHour(now)) return false;
  if (!(await agentFullP1Ready())) return false;
  // Said already for this table: the sweep runs every minute, and the column's read below is not free.
  const [said] = await db.execute<{ said: boolean }>(
    sql`SELECT coalesce(tariff_notice_for = ${valid}::date, false) AS said FROM agent_send_caps WHERE id = 1`,
  );
  if (said?.said === true) return false;
  const holder = (await readAgentConfig())?.ownerUserId ?? null;
  if (!holder) return false;
  const fingerprint = await currentTariffFingerprint(now);
  // The claim and the card in ONE transaction: a claim whose card was never written would be the notice lost.
  const sent = await db.transaction(async (tx) => {
    const claimed = await tx.execute<{ id: number }>(sql`
      UPDATE agent_send_caps SET tariff_notice_for = ${valid}::date, updated_at = now()
       WHERE id = 1 AND tariff_notice_for IS DISTINCT FROM ${valid}::date
      RETURNING id`);
    if (claimed.length === 0) return false;
    // The recipients on THIS transaction (#714). The claim stands whatever the readers' mutes did to their rows — a
    // muted notice is the reader's choice, as it always was for the holder's own row.
    await queueSeatCard(
      {
        managerUserId: holder,
        type: 'AgentTariffNotice',
        text: tariffNoticeText(valid, day),
        // The button vouches for THIS column, from the chat it went to (`ag:t:<recipient>:<stamp>`, `confirmTariff`):
        // each copy names its own reader, so a press is judged as the person who pressed it.
        extra: (userId) => ({ holderId: userId, fingerprint }),
      },
      tx,
    );
    return true;
  });
  if (!sent) return false;
  await kickTelegramDrain();
  logger.info({ validThrough: valid }, '[agent] tariff notice sent');
  return true;
}
