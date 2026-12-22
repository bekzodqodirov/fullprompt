import { openAsBlob, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { and, asc, desc, eq, gt, like, sql } from 'drizzle-orm';
import type { AuditContext } from '../audit/service';
import { writeAudit } from '../audit/service';
import { db } from '../db/client';
import { backupObjects, roles, telegramLinks, userRoles, users } from '../db/schema';
import { clearSignals, raiseSignal, standingSignals } from '../diagnostics/signals';
import { logger } from '../logger';
import { SETTINGS_AUDIT_ID } from '../settings/service';
import { h } from '../telegram/format';
import { botCall, isBotFailure, isPermanentFailure, quietHour, sendDocument, type SendResult } from '../telegram/send';
import { tashkentDay, tashkentDayStart, tashkentMinute } from '../time/tashkent';
import { canLogInSql } from '../users/login';
import { formatBytes } from './disk';
import { recordDumpUpload } from './objects';
import { hasDumpMagic } from './restore-test';
import { DUMP_NAME } from './run';

/**
 * The evening's database dump, sent by the bot as a FILE to one person (the
 * owner, 2026-12-22: «har kuni kechga backup olib uni telegramda adminga
 * tashlab qoyadgan»; his answers 1a — only him — and 2b — no password).
 *
 * Until this, every copy of the company's database lived on the server it was
 * meant to survive: the off-site halves (S3, Drive) have been built for months
 * and neither was ever switched on. A file in a person's Telegram needs no
 * account, no key and no bill, so it is the first copy that actually leaves.
 *
 * WHO TAKES THE DUMP is still the compose `backup` container — the app image
 * has no pg_dump — on a clock now, at 21:00 Tashkent (ops/backup.sh `loop`).
 * This module only carries the file.
 *
 * THE FILE HOLDS THE WHOLE COMPANY, open. So the recipient is one named super
 * admin and never «whoever is left»: a person who lost the role, left, or was
 * never chosen stops the sending with a complaint, and nobody inherits it.
 */

/**
 * Who receives: a user id, or `off`. NOT in `SETTING_DEFAULTS`, for the AI
 * seat's reason (settings/agent-seat.ts): /admin/settings draws every default
 * key for every `admin.settings.manage` holder, and who is handed the company's
 * database is the super admin's to say. No row = nobody was asked yet.
 */
export const BACKUP_TELEGRAM_KEY = 'backup_telegram_to';

/** The Bot API takes a file up to 50 MB; under it with room for the form. */
export const PART_BYTES = 45 * 1024 * 1024;
/** Past this the «file» is a queue of files nobody will ever join by hand. */
export const MAX_PARTS = 20;

/** Tashkent, on the hour — ops/backup.sh's own clock (57600 s = 16:00 UTC). */
export const DUMP_HOUR = 21;
/** A dump this quiet is finished — for a server still running the old script. */
const SETTLED_MS = 60_000;
/** Before this much of the evening has gone, «not there yet» is not a fault. */
export const COMPLAIN_AFTER_MS = 45 * 60_000;
/** How old a dump may be and still be better than nothing. */
const STILL_USEFUL_MS = 26 * 3_600_000;

const SIGNAL_PREFIX = 'backup:telegram:';
/** A complaint about the button rather than about an evening. */
const PRESS = ':qolda';
const PART_DESTINATION = 'telegram-part';
const SEND_TIMEOUT_MS = 5 * 60_000;
const BETWEEN_PARTS_MS = 1_200;
const LONGEST_WAIT_S = 60;

export interface DumpFile {
  name: string;
  file: string;
  bytes: number;
  /**
   * The moment the dump is a picture OF — its start, which ops/backup.sh writes
   * into the name (UTC). pg_dump shows the database as it stood then, however
   * long the writing took.
   */
  at: Date;
  /** When the last byte was written. */
  finished: Date;
}

/** `gsr-20261222-160003.dump` → that instant; the app's own `gsr-2026-12-22.dump` says no hour. */
export function takenFromName(name: string): Date | null {
  const m = /^gsr-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.dump$/.exec(name);
  if (!m) return null;
  const at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** Every non-empty dump in the folder, oldest first. */
export function dumpsOnDisk(dir: string): DumpFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: DumpFile[] = [];
  for (const name of names) {
    if (!DUMP_NAME.test(name)) continue;
    const file = path.join(dir, name);
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!stat || stat.size === 0) continue;
    out.push({ name, file, bytes: stat.size, at: takenFromName(name) ?? stat.mtime, finished: stat.mtime });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/**
 * The last 21:00 Tashkent that has passed. Not «today's»: the clock that runs
 * this belongs to the app, and an app that was down from 20:50 to 02:00 must
 * still find last evening's dump waiting for it.
 */
export function lastDue(now: Date): Date {
  const due = new Date(tashkentDayStart(tashkentDay(now)).getTime() + DUMP_HOUR * 3_600_000);
  return due.getTime() <= now.getTime() ? due : new Date(due.getTime() - 24 * 3_600_000);
}

export type DumpChoice =
  | { kind: 'send'; dump: DumpFile; late: boolean }
  /** This evening's went already. */
  | { kind: 'done' }
  /** The container is still writing, or has not started. */
  | { kind: 'wait' }
  | { kind: 'missing'; latest: DumpFile | null };

/**
 * Which file, if any, goes now. Pure — every clock edge of this feature is in
 * this one function.
 *
 * The EARLIEST dump of the evening and not the newest: somebody who takes one
 * by hand at 21:07 (the line in docs/UPDATE.md) must not make tonight's file a
 * different file half-way through its parts, and must not cause a second one.
 */
export function pickDump(dumps: DumpFile[], sent: ReadonlySet<string>, now: Date, force: boolean): DumpChoice {
  const whole = dumps.filter((d) => now.getTime() - d.finished.getTime() >= SETTLED_MS);
  const latest = whole.at(-1) ?? null;
  if (force) return latest ? { kind: 'send', dump: latest, late: false } : { kind: 'missing', latest };

  const due = lastDue(now).getTime();
  const evening = whole.filter((d) => d.at.getTime() >= due);
  if (evening.some((d) => sent.has(d.name))) return { kind: 'done' };
  if (evening[0]) return { kind: 'send', dump: evening[0], late: false };
  if (now.getTime() - due < COMPLAIN_AFTER_MS) return { kind: 'wait' };
  // Finished this very minute: not «missing», and no reason to send an older one.
  if (dumps.some((d) => d.at.getTime() >= due)) return { kind: 'wait' };
  // The evening's own never came. The one before it is still worth having in
  // the person's phone — once, and with the hour it was really taken.
  if (latest && !sent.has(latest.name) && now.getTime() - latest.at.getTime() <= STILL_USEFUL_MS) {
    return { kind: 'send', dump: latest, late: true };
  }
  return { kind: 'missing', latest };
}

export interface DumpPart {
  start: number;
  end: number;
  filename: string;
  captionHtml: string;
}

/** «22.12.2026 21:00», on the office's clock. */
function takenAt(at: Date): string {
  const [day, minute] = tashkentMinute(at).split(' ') as [string, string];
  return `${day.split('-').reverse().join('.')} ${minute}`;
}

/**
 * The messages one dump becomes. The names end in `.001`, `.002` because that
 * is what 7-Zip joins by itself on the computer of somebody who has never
 * heard of `cat`; one part keeps the plain name.
 */
export function dumpParts(
  dump: Pick<DumpFile, 'bytes' | 'at'>,
  now: Date,
  partBytes: number = PART_BYTES,
): DumpPart[] {
  const total = Math.ceil(dump.bytes / partBytes);
  const oldDays = Math.floor((now.getTime() - dump.at.getTime()) / (24 * 3_600_000));
  const stale = now.getTime() - dump.at.getTime() > STILL_USEFUL_MS;
  const stem = `gsr-baza-${tashkentMinute(dump.at).replace(' ', '-').replace(':', '')}.dump`;
  const parts: DumpPart[] = [];
  for (let i = 0; i < total; i += 1) {
    const lines = [`<b>🗄 Baza zaxirasi</b>`, h(`${takenAt(dump.at)} · ${formatBytes(dump.bytes)}`)];
    if (total > 1) lines.push(h(`${i + 1}/${total}-qism — tiklash uchun ${total} tasi ham kerak`));
    if (stale) lines.push(h(`⚠️ Yangi emas — ${oldDays} kun oldin olingan`));
    // Said once a night, under the last file: what is in it, what is not.
    if (i === total - 1) {
      lines.push(h('Butun baza shu faylda (rasmlar kirmaydi). Hech kimga yubormang.'));
    }
    parts.push({
      start: i * partBytes,
      end: Math.min(dump.bytes, (i + 1) * partBytes),
      filename: total > 1 ? `${stem}.${String(i + 1).padStart(3, '0')}` : stem,
      captionHtml: lines.join('\n'),
    });
  }
  return parts;
}

// ---------------------------------------------------------------- recipient

export interface BackupCandidate {
  id: string;
  name: string;
  /**
   * The PRIVATE staff chat they linked, or null. A Telegram group's id is
   * negative, and `/start <code>` typed in a group used to link the group
   * (stopped in 0134, the old rows were never cleaned): the company's database
   * is not posted into a room.
   */
  chatId: bigint | null;
}

export type BackupTarget =
  /** `chosen: false` = worked out, not said by anybody — written down before the first file (`pinTarget`). */
  | { state: 'ready'; person: BackupCandidate; chosen: boolean }
  | { state: 'off' }
  /** Several super admins and nobody chosen; or none at all. */
  | { state: 'choose' }
  /** The chosen person is no super admin any more, or no longer signs in. */
  | { state: 'gone' };

/** Whoever may be handed the file: people who hold the super_admin ROLE and can sign in. */
export async function backupCandidates(): Promise<BackupCandidate[]> {
  const rows = await db
    .selectDistinct({ id: users.id, name: users.fullName, chatId: telegramLinks.telegramChatId })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(users, eq(userRoles.userId, users.id))
    .leftJoin(
      telegramLinks,
      and(
        eq(telegramLinks.userId, users.id),
        eq(telegramLinks.status, 'linked'),
        gt(telegramLinks.telegramChatId, 0n),
      ),
    )
    .where(and(eq(roles.code, 'super_admin'), canLogInSql()))
    .orderBy(asc(users.fullName), asc(users.id));
  return rows;
}

async function storedTarget(): Promise<string | null> {
  const rows = (await db.execute(sql`
    SELECT value #>> '{}' AS v FROM settings WHERE key = ${BACKUP_TELEGRAM_KEY}
  `)) as unknown as { v: string | null }[];
  return [...rows][0]?.v ?? null;
}

/** The rule itself — one person or nobody, never «the next one». */
export function targetOf(stored: string | null, candidates: BackupCandidate[]): BackupTarget {
  if (stored === 'off') return { state: 'off' };
  if (stored) {
    const person = candidates.find((c) => c.id === stored);
    return person ? { state: 'ready', person, chosen: true } : { state: 'gone' };
  }
  // Nobody was asked yet. With one super admin there is nobody else it could
  // be; with two, guessing would hand the company's database to the wrong one.
  return candidates.length === 1
    ? { state: 'ready', person: candidates[0]!, chosen: false }
    : { state: 'choose' };
}

/**
 * The person worked out is WRITTEN DOWN before the first file goes. «The only
 * super admin» asked afresh every evening would hand the company's database to
 * whoever is the only one after the owner's account is replaced — silently, by
 * a rule nobody pressed. False: somebody chose in this very moment; look again
 * at the next sweep.
 */
async function pinTarget(person: BackupCandidate): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx.execute(sql`
      INSERT INTO settings (key, value, updated_at)
      VALUES (${BACKUP_TELEGRAM_KEY}, to_jsonb(${person.id}::text), now())
      ON CONFLICT (key) DO NOTHING RETURNING key`);
    if ([...rows].length === 0) return false;
    await writeAudit(tx, { actorId: null }, {
      entityType: 'settings',
      entityId: SETTINGS_AUDIT_ID,
      action: 'update',
      before: { [BACKUP_TELEGRAM_KEY]: null },
      after: { [BACKUP_TELEGRAM_KEY]: person.id },
    });
    return true;
  });
}

/** Who may choose the person and press «Hozir yuborish» — the role, like the broadcast. */
export function mayGovernBackup(actor: { roles: readonly string[] }): boolean {
  return actor.roles.includes('super_admin');
}

export type SetBackupTargetResult = 'ok' | 'forbidden' | 'not_candidate';

export async function setBackupTarget(
  actor: { id: string; roles: readonly string[] },
  value: string,
  ctx: AuditContext,
): Promise<SetBackupTargetResult> {
  if (!mayGovernBackup(actor)) return 'forbidden';
  if (value !== 'off' && !(await backupCandidates()).some((c) => c.id === value)) return 'not_candidate';
  const before = await storedTarget();
  if (before === value) return 'ok';
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO settings (key, value, updated_by, updated_at)
      VALUES (${BACKUP_TELEGRAM_KEY}, to_jsonb(${value}::text), ${actor.id}::uuid, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
    await writeAudit(tx, ctx, {
      entityType: 'settings',
      entityId: SETTINGS_AUDIT_ID,
      action: 'update',
      before: { [BACKUP_TELEGRAM_KEY]: before },
      after: { [BACKUP_TELEGRAM_KEY]: value },
    });
  });
  return 'ok';
}

// ------------------------------------------------------------------- ledger

async function sentDumps(): Promise<Map<string, Date>> {
  const rows = await db
    .select({ key: backupObjects.storageKey, at: backupObjects.uploadedAt })
    .from(backupObjects)
    .where(eq(backupObjects.destination, 'telegram'));
  return new Map(rows.map((r) => [r.key.slice('dump/'.length), r.at]));
}

const partKey = (dump: string, index: number) => `dump/${dump}.${String(index + 1).padStart(3, '0')}`;

/**
 * Parts of this very file that already went to this very CHAT — a night resumed,
 * not started over. The chat is in the row: a recipient changed between two
 * sweeps would otherwise leave one person with parts 1-2, another with part 3,
 * and nobody with a database.
 */
async function partsGone(dump: DumpFile, chatId: bigint): Promise<Set<string>> {
  const rows = await db
    .select({ key: backupObjects.storageKey })
    .from(backupObjects)
    .where(
      and(
        eq(backupObjects.destination, PART_DESTINATION),
        like(backupObjects.storageKey, `dump/${dump.name}.%`),
        like(backupObjects.remoteRef, `${chatId}:%`),
      ),
    );
  return new Set(rows.map((r) => r.key));
}

async function forgetParts(): Promise<void> {
  await db.delete(backupObjects).where(eq(backupObjects.destination, PART_DESTINATION));
}

// ------------------------------------------------------------------ sending

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What went wrong, for a person — the bot's token can never be in it. */
function cleanWords(text: string): string {
  return text.replace(/bot\d+:[\w-]+/g, 'bot…').slice(0, 160);
}

function refusalWords(res: Pick<SendResult, 'status' | 'description' | 'botDown'>): string {
  if (res.botDown) return 'bot ishlamayapti (token rad etildi)';
  if (res.status === 403) return 'bot unga yozolmayapti — botni ochib /start bosing';
  if (res.status === 400 && /chat not found/i.test(res.description)) return 'Telegram chati topilmadi — botni ochib /start bosing';
  if (res.status === 413) return 'Telegram faylni juda katta deb qaytardi';
  if (res.status === 429) return 'Telegram vaqtincha to‘xtatdi (juda ko‘p xabar)';
  if (res.status === 0) return 'Telegram bilan aloqa yo‘q';
  return `Telegram qabul qilmadi (${res.status}): ${cleanWords(res.description)}`;
}

type Delivery = { ok: true; messageIds: number[] } | { ok: false; error: string; permanent: boolean };

async function deliver(
  dump: DumpFile,
  chatId: bigint,
  force: boolean,
  now: Date,
  partBytes: number,
): Promise<Delivery> {
  const parts = dumpParts(dump, now, partBytes);
  if (parts.length > MAX_PARTS) {
    return { ok: false, permanent: true, error: `zaxira juda katta: ${formatBytes(dump.bytes)}` };
  }
  // Asked before 45 MB is uploaded to somebody who blocked the bot.
  const knock = await botCall('sendChatAction', { chat_id: Number(chatId), action: 'upload_document' });
  const botDown = isBotFailure(knock.status);
  if (!knock.ok && (botDown || isPermanentFailure(knock.status))) {
    return { ok: false, permanent: true, error: refusalWords({ ...knock, botDown }) };
  }

  const gone = force ? new Set<string>() : await partsGone(dump, chatId);
  // Backed by the FILE: a slice is read as it is sent, so the one process that
  // serves every screen never holds a 45 MB part in its memory.
  const blob = await openAsBlob(dump.file);
  const messageIds: number[] = [];
  for (const [index, part] of parts.entries()) {
    const key = partKey(dump.name, index);
    if (gone.has(key)) continue;
    if (messageIds.length > 0) await pause(BETWEEN_PARTS_MS);
    const send = () =>
      sendDocument({
        chatId,
        document: {
          blob: blob.slice(part.start, part.end, 'application/octet-stream'),
          filename: part.filename,
          contentType: 'application/octet-stream',
        },
        captionHtml: part.captionHtml,
        silent: quietHour(now),
        timeoutMs: SEND_TIMEOUT_MS,
      });
    let res = await send();
    if (!res.ok && res.retryAfter !== null && res.retryAfter <= LONGEST_WAIT_S) {
      await pause(res.retryAfter * 1000);
      res = await send();
    }
    // An answer lost on the way (a deadline) may mean the part DID arrive; it
    // goes again with the next sweep. The same file twice in a chat is a
    // nuisance, a part that never came is a dump that cannot be restored.
    if (!res.ok) {
      const where = parts.length > 1 ? `${index + 1}/${parts.length}-qism: ` : '';
      return { ok: false, permanent: res.permanent || res.botDown, error: `${where}${refusalWords(res)}` };
    }
    messageIds.push(res.messageId ?? 0);
    if (parts.length > 1 && !force) {
      const row = { sizeBytes: part.end - part.start, remoteRef: `${chatId}:${res.messageId ?? 0}` };
      await db
        .insert(backupObjects)
        .values({ storageKey: key, destination: PART_DESTINATION, ...row })
        .onConflictDoUpdate({ target: [backupObjects.storageKey, backupObjects.destination], set: row });
    }
  }
  return { ok: true, messageIds };
}

// -------------------------------------------------------------- the evening

export type BackupSweep =
  | { state: 'disabled' | 'off' | 'done' | 'wait' | 'busy' }
  | { state: 'sent'; dump: string; parts: number; late: boolean }
  | { state: 'complained'; error: string }
  /** Failed, and too early in the evening to wake anybody: the next sweep tries again. */
  | { state: 'retrying'; error: string };

type Alert = (type: string, payload: Record<string, unknown>) => Promise<void>;

async function defaultAlert(type: string, payload: Record<string, unknown>): Promise<void> {
  const { alertAdmins } = await import('../jobs/backup');
  await alertAdmins(type, payload);
}

/**
 * Tests only (`BACKUP_TELEGRAM=off`, playwright.config.ts and vitest.config.ts):
 * the browser suite's server HAS a bot token and has no dumps, so by the hour of
 * the run it would leave a red home row and an alarm for every later spec
 * (#183 — the AI liveness switch's reason).
 */
export function backupTelegramOn(): boolean {
  return process.env.BACKUP_TELEGRAM !== 'off';
}

let running = false;

/**
 * One look at the evening: is there a dump that should have gone and has not?
 *
 * A SWEEP and not a job at 21:05: pg-boss drops a cron tick that falls while
 * the app is down, and the owner deploys in the evening. Every ten minutes, all
 * day — an evening missed by a restart is found when the app comes back.
 */
export async function sweepTelegramBackup(
  opts: { now?: Date; force?: boolean; dir?: string; alert?: Alert; partBytes?: number } = {},
): Promise<BackupSweep> {
  const now = opts.now ?? new Date();
  const force = opts.force ?? false;
  const alert = opts.alert ?? defaultAlert;
  // No bot at all (a laptop, CI): nothing to send with and nobody to complain
  // to. A bot that DIED is a red row of its own on the home screen.
  if (!process.env.TELEGRAM_BOT_TOKEN || !backupTelegramOn()) return { state: 'disabled' };
  if (running) return { state: 'busy' };
  running = true;
  try {
    return await sweep(now, force, opts.dir ?? backupDir(), alert, opts.partBytes ?? PART_BYTES);
  } catch (err) {
    // pg-boss files a thrown job away in its own table and says nothing, so an
    // error nobody foresaw would be an evening with no file and no word.
    logger.error({ err }, 'telegram backup: the sweep threw');
    const error = `kutilmagan xato: ${cleanWords(String((err as Error)?.message ?? err))}`;
    return await failed(error, false, now, force, alert);
  } finally {
    running = false;
  }
}

function backupDir(): string {
  return path.resolve(process.env.BACKUP_DIR ?? '.data/backups');
}

/** One complaint an evening, and one a day about the button — a press that failed at noon must not use up the evening's. */
function signalKey(now: Date, force: boolean): string {
  return `${SIGNAL_PREFIX}${tashkentDay(force ? now : lastDue(now))}${force ? PRESS : ''}`;
}

async function complain(error: string, now: Date, force: boolean, alert: Alert): Promise<BackupSweep> {
  logger.error({ error }, 'telegram backup FAILED');
  if (await raiseSignal(signalKey(now, force), error)) await alert('BackupFailed', { error, copy: 'telegram' });
  return { state: 'complained', error };
}

/** It did not go: said at once when trying again cannot help or a person is waiting, else from 21:45. */
async function failed(error: string, permanent: boolean, now: Date, force: boolean, alert: Alert): Promise<BackupSweep> {
  if (!force && !permanent && now.getTime() - lastDue(now).getTime() < COMPLAIN_AFTER_MS) {
    logger.warn({ error }, 'telegram backup: will try again');
    return { state: 'retrying', error };
  }
  return complain(error, now, force, alert);
}

async function sweep(
  now: Date,
  force: boolean,
  dir: string,
  alert: Alert,
  partBytes: number,
): Promise<BackupSweep> {
  const say = (error: string) => complain(error, now, force, alert);
  const target = targetOf(await storedTarget(), await backupCandidates());
  if (target.state === 'off') {
    await clearSignals(SIGNAL_PREFIX);
    return { state: 'off' };
  }

  const sent = await sentDumps();
  const pick = pickDump(dumpsOnDisk(dir), new Set(sent.keys()), now, force);
  if (pick.kind === 'wait') return { state: 'wait' };
  if (pick.kind === 'done') {
    // The evening is fine; a failed press of the button is not, and ten minutes
    // later nothing about it has changed.
    await clearSignals(SIGNAL_PREFIX, { except: PRESS });
    return { state: 'done' };
  }

  if (pick.kind === 'missing') {
    return say(
      pick.latest
        ? `21:00 dagi zaxira olinmadi (oxirgisi: ${takenAt(pick.latest.at)})`
        : 'serverda bitta ham zaxira fayli yo‘q',
    );
  }
  if (target.state !== 'ready') {
    return say(
      target.state === 'gone'
        ? 'zaxira yuboriladigan odam endi super admin emas — Boshqaruv sahifasida boshqasini tanlang'
        : 'zaxira kimga yuborilishi tanlanmagan — Boshqaruv sahifasida tanlang',
    );
  }
  if (!target.chosen && !(await pinTarget(target.person))) return { state: 'wait' };
  if (target.person.chatId === null) {
    return say(`${target.person.name}: Telegram boti ulanmagan — botni ochib /start bosing`);
  }

  // A second press of the button inside two minutes is the same press.
  const lastSent = sent.get(pick.dump.name);
  if (force && lastSent && now.getTime() - lastSent.getTime() < 120_000) return { state: 'done' };

  if (!hasDumpMagic(pick.dump.file)) return say(`zaxira fayli buzuq: ${pick.dump.name}`);

  const result = await deliver(pick.dump, target.person.chatId, force, now, partBytes);
  if (!result.ok) {
    return failed(`${target.person.name}ga yuborilmadi — ${result.error}`, result.permanent, now, force, alert);
  }

  await recordDumpUpload({
    name: pick.dump.name,
    destination: 'telegram',
    bytes: pick.dump.bytes,
    // Who was handed the company's database, and which messages to look for.
    remoteRef: `${target.person.chatId}:${result.messageIds.join(',')}`,
  });
  await forgetParts();
  const parts = dumpParts(pick.dump, now, partBytes).length;
  logger.info({ dump: pick.dump.name, bytes: pick.dump.bytes, parts }, 'telegram backup sent');
  // An older dump sent in the evening's place is better than nothing and is
  // still a fault: the one he was promised was not taken.
  // The button proves the road works, and nothing about the evening: a press on
  // the day the dumps stopped would otherwise turn the red line green.
  if (force) await clearSignals(signalKey(now, true));
  else if (pick.late) await say(`21:00 dagi zaxira olinmadi — ${takenAt(pick.dump.at)} dagisi yuborildi`);
  else await clearSignals(SIGNAL_PREFIX);
  return { state: 'sent', dump: pick.dump.name, parts, late: pick.late };
}

// ------------------------------------------------------------------ screens

export interface TelegramBackupView {
  target: BackupTarget;
  candidates: BackupCandidate[];
  /** The newest dump that reached the chat: when it was TAKEN, when it went. */
  last: { takenAt: Date; sentAt: Date; bytes: number } | null;
  /** The newest standing complaint about an EVENING. */
  trouble: { detail: string; since: Date } | null;
  /** «Hozir yuborish» failed — said on the panel, and never a backup that was not taken. */
  pressTrouble: { detail: string; since: Date } | null;
}

/** For the /admin panel and the home row; null where there is no bot to send with. */
export async function telegramBackupView(): Promise<TelegramBackupView | null> {
  if (!process.env.TELEGRAM_BOT_TOKEN) return null;
  const [stored, candidates, sent, standing] = await Promise.all([
    storedTarget(),
    backupCandidates(),
    db
      .select({ key: backupObjects.storageKey, at: backupObjects.uploadedAt, bytes: backupObjects.sizeBytes })
      .from(backupObjects)
      .where(eq(backupObjects.destination, 'telegram'))
      // By NAME, which is the hour it was taken: an old file sent again by the
      // button is not the newest dump he holds.
      .orderBy(desc(backupObjects.storageKey))
      .limit(1),
    standingSignals(SIGNAL_PREFIX),
  ]);
  const last = sent[0];
  const said = (press: boolean) => {
    const row = standing.find((s) => s.key.endsWith(PRESS) === press);
    return row ? { detail: row.detail ?? '', since: row.since } : null;
  };
  return {
    target: targetOf(stored, candidates),
    candidates,
    last: last
      ? {
          takenAt: takenFromName(last.key.slice('dump/'.length)) ?? last.at,
          sentAt: last.at,
          bytes: Number(last.bytes),
        }
      : null,
    trouble: said(false),
    pressTrouble: said(true),
  };
}

export type BackupWord =
  /** No outlet at all: everything is on this one server. */
  | 'off'
  /** Telegram is on and the file is not getting there: nobody to send to, a refusal, an evening missed. */
  | 'unsent'
  /** Switched on, and the first file has not had its time to go yet. */
  | 'wait'
  | 'ok'
  /** The database leaves the server every evening; the photographs do not. */
  | 'ok_db'
  /** The bucket or the Drive is configured and nothing has reached it for a day. */
  | 'stale';

/** The home screen's one word about the backup. Pure. */
export function backupWord(input: {
  /** The S3 / Drive outlet and its last upload, or null when none is configured. */
  offsite: { lastAt: Date | null } | null;
  telegram: Pick<TelegramBackupView, 'target' | 'trouble' | 'last'> | null;
  /** When this build was made — «the first file» is waited for from here. */
  builtAt: Date | null;
  now: Date;
}): BackupWord {
  const { offsite, now, builtAt } = input;
  const telegram = input.telegram?.target.state === 'off' ? null : input.telegram;
  const fresh = (at: Date | null | undefined) =>
    Boolean(at) && now.getTime() - at!.getTime() < STILL_USEFUL_MS;
  if (!offsite && !telegram) return 'off';
  if (offsite && !fresh(offsite.lastAt)) return 'stale';
  if (telegram) {
    if (telegram.target.state !== 'ready' || telegram.target.person.chatId === null) return 'unsent';
    if (telegram.trouble) return 'unsent';
    // Judged by when the dump was TAKEN: a file from last week that went today
    // is last week's backup.
    if (!telegram.last) return fresh(builtAt) ? 'wait' : 'unsent';
    if (!fresh(telegram.last.takenAt)) return 'unsent';
  }
  return offsite ? 'ok' : 'ok_db';
}

/** When this build was compiled (`next.config.ts` writes «2026-12-22 17:52 UTC»), or null outside a build. */
export function buildInstant(stamp: string | undefined = process.env.NEXT_PUBLIC_BUILD_AT): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC$/.exec(stamp ?? '');
  return m ? new Date(`${m[1]}T${m[2]}:00Z`) : null;
}
