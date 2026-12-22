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

/**
 * WHAT went wrong — the ending of the signal's key, the alarm's headline and the
 * home's word all follow it, so none of them can say «it did not reach Telegram»
 * about an evening the server took no dump at all, seconds after an older file
 * did arrive.
 */
export type BackupFault =
  /** There is no whole dump of the evening on the server. */
  | 'missing'
  /** It was taken and did not go. */
  | 'unsent'
  /** It went, and is less than half of the one before: an emptied database makes a perfectly valid dump. */
  | 'small'
  /** «Hozir yuborish» failed — about the button, not about an evening. */
  | 'press';
const ending = (fault: BackupFault) => `:${fault}`;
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

/** A dump that went, off the ledger. */
export interface SentDump {
  sentAt: Date;
  bytes: number;
  /** The chat it went to. */
  chat: string;
}

export type DumpChoice =
  /**
   * Against the last one that went: `before` = its size, set only when this one
   * is under half of it; `grew` when this one is more than twice it.
   */
  | { kind: 'send'; dump: DumpFile; late: boolean; before: number | null; grew: boolean }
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
 * Unless the earliest has suddenly halved: a server being restored dumps its own
 * empty database first, and the whole one stands right behind it.
 */
export function pickDump(
  dumps: DumpFile[],
  sent: ReadonlyMap<string, Pick<SentDump, 'bytes'>>,
  now: Date,
  force: boolean,
): DumpChoice {
  const names = [...sent.keys()].sort();
  const lastBytes = (d: DumpFile): number => {
    const last = names.filter((name) => name < d.name).at(-1);
    return last ? sent.get(last)!.bytes : 0;
  };
  const halvedFrom = (d: DumpFile): number | null => (d.bytes < lastBytes(d) / 2 ? lastBytes(d) : null);
  const send = (d: DumpFile, late: boolean): DumpChoice => ({
    kind: 'send',
    dump: d,
    late,
    before: halvedFrom(d),
    grew: lastBytes(d) > 0 && d.bytes > lastBytes(d) * 2,
  });

  const whole = dumps.filter((d) => now.getTime() - d.finished.getTime() >= SETTLED_MS);
  const latest = whole.at(-1) ?? null;
  if (force) return latest ? send(latest, false) : { kind: 'missing', latest };

  const due = lastDue(now).getTime();
  const evening = whole.filter((d) => d.at.getTime() >= due);
  if (evening.some((d) => sent.has(d.name))) return { kind: 'done' };
  if (evening[0]) return send(evening.find((d) => halvedFrom(d) === null) ?? evening[0], false);
  if (now.getTime() - due < COMPLAIN_AFTER_MS) return { kind: 'wait' };
  // Finished this very minute: not «missing», and no reason to send an older one.
  if (dumps.some((d) => d.at.getTime() >= due)) return { kind: 'wait' };
  // The evening's own never came. The one before it is still worth having in
  // the person's phone — once, and with the hour it was really taken.
  if (latest && !sent.has(latest.name) && now.getTime() - latest.at.getTime() <= STILL_USEFUL_MS) {
    return send(latest, true);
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
  opts: { partBytes?: number; before?: number | null } = {},
): DumpPart[] {
  const partBytes = opts.partBytes ?? PART_BYTES;
  const total = Math.ceil(dump.bytes / partBytes);
  const oldDays = Math.floor((now.getTime() - dump.at.getTime()) / (24 * 3_600_000));
  const stale = now.getTime() - dump.at.getTime() > STILL_USEFUL_MS;
  const stem = `gsr-baza-${tashkentMinute(dump.at).replace(' ', '-').replace(':', '')}.dump`;
  const parts: DumpPart[] = [];
  for (let i = 0; i < total; i += 1) {
    const lines = [`<b>🗄 Baza zaxirasi</b>`, h(`${takenAt(dump.at)} · ${formatBytes(dump.bytes)}`)];
    if (total > 1) lines.push(h(`${i + 1}/${total}-qism — tiklash uchun ${total} tasi ham kerak`));
    if (stale) lines.push(h(`⚠️ Yangi emas — ${oldDays} kun oldin olingan`));
    if (opts.before) lines.push(h(`⚠️ Juda kichik — oldingisi ${formatBytes(opts.before)} edi. Bazani tekshiring`));
    // Said once a night, under the last file: what is in it, what is not. Never
    // «shu faylda» under a third of a dump — that third is the one he would keep.
    if (i === total - 1) {
      lines.push(
        h(
          total > 1
            ? `Butun baza shu ${total} ta faylda birga (rasmlar kirmaydi). Birortasini ham o‘chirmang, hech kimga yubormang.`
            : 'Butun baza shu faylda (rasmlar kirmaydi). Hech kimga yubormang.',
        ),
      );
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

async function sentDumps(): Promise<Map<string, SentDump>> {
  const rows = await db
    .select({
      key: backupObjects.storageKey,
      sentAt: backupObjects.uploadedAt,
      bytes: backupObjects.sizeBytes,
      ref: backupObjects.remoteRef,
    })
    .from(backupObjects)
    .where(eq(backupObjects.destination, 'telegram'));
  return new Map(
    rows.map((r) => [
      r.key.slice('dump/'.length),
      { sentAt: r.sentAt, bytes: Number(r.bytes), chat: r.ref.split(':')[0]! },
    ]),
  );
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
  parts: DumpPart[],
  chatId: bigint,
  force: boolean,
  now: Date,
): Promise<Delivery> {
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

/** One look, and what it has learnt so far. */
interface Run {
  now: Date;
  force: boolean;
  alert: Alert;
  /** This evening has no dump, that is said, and an OLDER file is being tried in its place. */
  late: boolean;
}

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
/** The sweep before this one threw as well. */
let threwLast = false;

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
  const run: Run = { now, force, alert, late: false };
  try {
    const result = await sweep(run, opts.dir ?? backupDir(), opts.partBytes ?? PART_BYTES);
    threwLast = false;
    return result;
  } catch (err) {
    // pg-boss files a thrown job away in its own table and says nothing, so an
    // error nobody foresaw would be an evening with no file and no word.
    logger.error({ err }, 'telegram backup: the sweep threw');
    const error = `kutilmagan xato: ${cleanWords(String((err as Error)?.message ?? err))}`;
    // One connection dropped at noon is not «the file did not go» about a file
    // that went last evening. Twice in a row is a fault.
    if (!force && !threwLast) {
      threwLast = true;
      return { state: 'retrying', error };
    }
    return await failed(error, false, run);
  } finally {
    running = false;
  }
}

function backupDir(): string {
  return path.resolve(process.env.BACKUP_DIR ?? '.data/backups');
}

/**
 * One word an evening about each fault, and one a day about the button — a press
 * that failed at noon must not use up the evening's. `at` is the hour the fault
 * is ABOUT: a dump that halved belongs to the evening it was taken, whenever it
 * is sent and however often.
 */
async function complain(error: string, fault: BackupFault, at: Date, alert: Alert): Promise<BackupSweep> {
  logger.error({ error, fault }, 'telegram backup FAILED');
  const key = `${SIGNAL_PREFIX}${tashkentDay(fault === 'press' ? at : lastDue(at))}${ending(fault)}`;
  if (await raiseSignal(key, error)) await alert('BackupFailed', { error, copy: fault });
  return { state: 'complained', error };
}

/** It did not go: said at once when trying again cannot help or a person is waiting, else from 21:45. */
async function failed(error: string, permanent: boolean, run: Run): Promise<BackupSweep> {
  const { now, force, alert } = run;
  if (run.late) {
    // In an evening's place, and that evening has been said already.
    logger.warn({ error }, 'telegram backup: the older file did not go either');
    return { state: 'complained', error };
  }
  if (!force && !permanent && now.getTime() - lastDue(now).getTime() < COMPLAIN_AFTER_MS) {
    logger.warn({ error }, 'telegram backup: will try again');
    return { state: 'retrying', error };
  }
  return complain(error, force ? 'press' : 'unsent', now, alert);
}

async function sweep(run: Run, dir: string, partBytes: number): Promise<BackupSweep> {
  const { now, force, alert } = run;
  const say = (error: string, fault: BackupFault) => complain(error, force ? 'press' : fault, now, alert);
  const target = targetOf(await storedTarget(), await backupCandidates());
  if (target.state === 'off') {
    await clearSignals(SIGNAL_PREFIX);
    return { state: 'off' };
  }

  const sent = await sentDumps();
  const pick = pickDump(dumpsOnDisk(dir), sent, now, force);
  if (pick.kind === 'wait') return { state: 'wait' };
  if (pick.kind === 'done') {
    // The evening's file went, so nothing about it is missing or unsent. A failed
    // press of the button and a dump that halved stand: ten minutes later nothing
    // about them has changed.
    await clearSignals(SIGNAL_PREFIX, ending('missing'));
    await clearSignals(SIGNAL_PREFIX, ending('unsent'));
    return { state: 'done' };
  }

  // An evening the server took no dump of is said FIRST, whatever becomes of the
  // older file: that one is better than nothing, and while it could not go the
  // only word used to be «Telegramga bormadi» — about the half that works.
  if (pick.kind === 'missing' || pick.late) {
    const latest = pick.kind === 'send' ? pick.dump : pick.latest;
    const said = await say(
      latest ? `21:00 dagi zaxira olinmadi (oxirgisi: ${takenAt(latest.at)})` : 'serverda bitta ham zaxira fayli yo‘q',
      'missing',
    );
    if (pick.kind === 'missing') return said;
    run.late = true;
  } else if (!force && hasDumpMagic(pick.dump.file)) {
    // Taken after all (by hand in the morning): whatever becomes of the sending,
    // «olinmadi» is over, and it would stand in front of the real reason.
    await clearSignals(SIGNAL_PREFIX, ending('missing'));
  }

  if (target.state !== 'ready') {
    return failed(
      target.state === 'gone'
        ? 'zaxira yuboriladigan odam endi super admin emas — Boshqaruv sahifasida boshqasini tanlang'
        : 'zaxira kimga yuborilishi tanlanmagan — Boshqaruv sahifasida tanlang',
      true,
      run,
    );
  }
  if (!target.chosen && !(await pinTarget(target.person))) return { state: 'wait' };
  if (target.person.chatId === null) {
    return failed(`${target.person.name}: Telegram boti ulanmagan — botni ochib /start bosing`, true, run);
  }

  // A second press of the button inside two minutes is the same press — of the
  // same PERSON: the wrong name corrected and pressed again is a new one.
  const last = sent.get(pick.dump.name);
  const again = last?.chat === String(target.person.chatId) && now.getTime() - last.sentAt.getTime() < 120_000;
  if (force && again) return { state: 'done' };

  if (!hasDumpMagic(pick.dump.file)) return say(`zaxira fayli buzuq: ${pick.dump.name}`, 'missing');

  const parts = dumpParts(pick.dump, now, { partBytes, before: pick.before });
  const result = await deliver(pick.dump, parts, target.person.chatId, force, now);
  if (!result.ok) return failed(`${target.person.name}ga yuborilmadi — ${result.error}`, result.permanent, run);

  await recordDumpUpload({
    name: pick.dump.name,
    destination: 'telegram',
    bytes: pick.dump.bytes,
    // Who was handed the company's database, and which messages to look for.
    remoteRef: `${target.person.chatId}:${result.messageIds.join(',')}`,
  });
  await forgetParts();
  logger.info({ dump: pick.dump.name, bytes: pick.dump.bytes, parts: parts.length }, 'telegram backup sent');
  // The button proves the road works — every failed press, whatever its day, is
  // over — and nothing about the evening: a press on the day the dumps stopped
  // would otherwise turn the red line green.
  if (force) await clearSignals(SIGNAL_PREFIX, ending('press'));
  else if (!pick.late) await clearSignals(SIGNAL_PREFIX);
  // Whichever road it took: this size is what the next dump is measured against,
  // so a halved one that went by the button unsaid would never be said at all.
  if (pick.before) {
    const error = `zaxira ${formatBytes(pick.dump.bytes)}, oldingisi ${formatBytes(pick.before)} edi — fayl yuborildi`;
    await complain(error, 'small', pick.dump.at, alert);
  } else if (pick.grew) {
    // The company is back in it. «Not half of the last one» is no such proof:
    // the last one IS the halved file, and a second empty dump equals it.
    await clearSignals(SIGNAL_PREFIX, ending('small'));
  }
  return { state: 'sent', dump: pick.dump.name, parts: parts.length, late: pick.late };
}

// ------------------------------------------------------------------ screens

export interface TelegramBackupView {
  target: BackupTarget;
  candidates: BackupCandidate[];
  /** The newest dump that reached the chat, dated by when it was TAKEN. */
  last: { takenAt: Date; bytes: number } | null;
  /** The standing complaint about an EVENING: of the latest one, the worst. */
  trouble: { fault: BackupFault; detail: string; since: Date } | null;
  /** «Hozir yuborish» failed — said on the panel, and never a backup that was not taken. */
  pressTrouble: { fault: BackupFault; detail: string; since: Date } | null;
}

const WORST_FIRST: readonly BackupFault[] = ['missing', 'unsent', 'small', 'press'];

/**
 * Of several complaints the one to show. The latest EVENING's, and in one evening
 * the gravest — never the last one written: yesterday's halved file sent again by
 * the button tonight would paint over «tonight's was not taken».
 */
export function worstOf(
  complaints: readonly { day: string; fault: BackupFault; detail: string; since: Date }[],
): { fault: BackupFault; detail: string; since: Date } | null {
  const [first] = [...complaints].sort(
    (a, b) => b.day.localeCompare(a.day) || WORST_FIRST.indexOf(a.fault) - WORST_FIRST.indexOf(b.fault),
  );
  return first ? { fault: first.fault, detail: first.detail, since: first.since } : null;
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
  const complaints = standing.map((row) => {
    const [day, fault] = row.key.slice(SIGNAL_PREFIX.length).split(':') as [string, BackupFault];
    return { day, fault, detail: row.detail ?? '', since: row.since };
  });
  const said = (press: boolean) => worstOf(complaints.filter((c) => (c.fault === 'press') === press));
  return {
    target: targetOf(stored, candidates),
    candidates,
    last: last
      ? {
          takenAt: takenFromName(last.key.slice('dump/'.length)) ?? last.at,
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
  /** It went and is suspiciously small: the database itself wants looking at. */
  | 'check'
  /** Not TAKEN: no dump of the evening, or a configured bucket / Drive nothing has reached for a day. */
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
    // The sweep's own order: a dump that was not taken outranks whoever it would have gone to.
    if (telegram.trouble?.fault === 'missing') return 'stale';
    if (telegram.target.state !== 'ready' || telegram.target.person.chatId === null) return 'unsent';
    const word = { missing: 'stale', unsent: 'unsent', small: 'check', press: 'unsent' } as const;
    if (telegram.trouble) return word[telegram.trouble.fault];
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
