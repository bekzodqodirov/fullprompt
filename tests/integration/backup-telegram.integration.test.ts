import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import { auditLog, backupObjects, notifications, roles, systemSignals, telegramLinks, userRoles, users } from '@/modules/platform/db/schema';
import {
  BACKUP_TELEGRAM_KEY,
  setBackupTarget,
  sweepTelegramBackup,
  telegramBackupView,
} from '@/modules/platform/backup/telegram';
import { backupStatus } from '@/modules/platform/backup/objects';
import { clearSignals } from '@/modules/platform/diagnostics/signals';
import { htmlToPlain } from '@/modules/platform/telegram/format';
import { __setTelegramTransport } from '@/modules/platform/telegram/send';

/**
 * The evening's dump into one person's Telegram, against a real database, real
 * files and a recorded Bot API — the bytes that would leave are put back
 * together here and compared with the file.
 *
 * The clock is in 2041 (nobody else's year) wherever a name carries a date. The
 * setting and the signals are CONFIGURATION: read first, put back at the end.
 */
const SUFFIX = String(Date.now()).slice(-7);
const DAY = '2041-03-14';
const NAME = (hms: string, day = DAY) => `gsr-${day.replace(/-/g, '')}-${hms}.dump`;
const at = (hm: string, day = DAY) => new Date(`${day}T${hm}:00Z`);
const TOKEN = '900000001:TEST-Token_x';
const chatBase = 7_100_000_000 + Number(SUFFIX);
const people = { owner: '', other: '', plain: '' };
const chats = { owner: BigInt(chatBase), other: BigInt(chatBase + 1) };

let dir: string;
let settingBefore: string | null = null;
let signalsBefore: { key: string; level: number; detail: string | null }[] = [];
const envBefore = { token: process.env.TELEGRAM_BOT_TOKEN, on: process.env.BACKUP_TELEGRAM };

interface Sent {
  method: string;
  chat: string;
  filename: string;
  caption: string;
  bytes: Buffer;
  silent: boolean;
}
let sent: Sent[] = [];
/** Every call, refused ones too. */
let tried: string[] = [];
let alerts: { type: string; payload: Record<string, unknown> }[] = [];
let answer: (method: string, n: number) => { status: number; body: Record<string, unknown> } | null = () => null;

const files = () => sent.filter((s) => s.method === 'sendDocument');
const sweep = (now: Date, over: Parameters<typeof sweepTelegramBackup>[0] = {}) =>
  sweepTelegramBackup({
    now,
    dir,
    alert: async (type, payload) => void alerts.push({ type, payload }),
    ...over,
  });

function writeDump(name: string, bytes = 9000, finished?: Date): Buffer {
  const body = Buffer.concat([Buffer.from('PGDMP'), randomBytes(bytes - 5)]);
  const file = path.join(dir, name);
  writeFileSync(file, body);
  const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name)!;
  const when = finished ?? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  utimesSync(file, when, when);
  return body;
}
async function setTarget(value: string | null): Promise<void> {
  if (value === null) await db.execute(sql`DELETE FROM settings WHERE key = ${BACKUP_TELEGRAM_KEY}`);
  else {
    await db.execute(sql`INSERT INTO settings (key, value) VALUES (${BACKUP_TELEGRAM_KEY}, to_jsonb(${value}::text))
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  }
}
const target = async () =>
  ([...(await db.execute<{ v: string | null }>(sql`SELECT value #>> '{}' AS v FROM settings WHERE key = ${BACKUP_TELEGRAM_KEY}`))][0]?.v ?? null);
const standing = async () =>
  (await db.select({ key: systemSignals.key }).from(systemSignals).where(like(systemSignals.key, 'backup:telegram:%')))
    .map((r) => r.key)
    .sort();
const ledger = (destination: string) =>
  db
    .select()
    .from(backupObjects)
    .where(and(eq(backupObjects.destination, destination), like(backupObjects.storageKey, 'dump/gsr-2041%')))
    .orderBy(backupObjects.storageKey);

beforeAll(async () => {
  process.env.TELEGRAM_BOT_TOKEN = TOKEN;
  process.env.BACKUP_TELEGRAM = 'on';
  settingBefore = await target();
  signalsBefore = await db
    .select({ key: systemSignals.key, level: systemSignals.level, detail: systemSignals.detail })
    .from(systemSignals)
    .where(like(systemSignals.key, 'backup:telegram:%'));
  const [superRole] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'super_admin'));
  const [adminRole] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'admin'));
  for (const [i, key] of (['owner', 'other', 'plain'] as const).entries()) {
    const [row] = await db
      .insert(users)
      .values({ fullName: `ZZ Zaxira ${key} ${SUFFIX}`, phone: `+99893${SUFFIX}${i}`, passwordHash: 'x' })
      .returning({ id: users.id });
    people[key] = row!.id;
    await db.insert(userRoles).values({ userId: row!.id, roleId: key === 'plain' ? adminRole!.id : superRole!.id });
  }
  await db.insert(telegramLinks).values([
    { userId: people.owner, telegramChatId: chats.owner, status: 'linked' },
    { userId: people.other, telegramChatId: chats.other, status: 'linked' },
  ]);
  __setTelegramTransport(async (url, init) => {
    const method = url.split('/').pop()!;
    let entry: Sent;
    if (init.body instanceof FormData) {
      const doc = init.body.get('document') as File;
      entry = {
        method,
        chat: String(init.body.get('chat_id')),
        filename: doc.name,
        caption: String(init.body.get('caption') ?? ''),
        bytes: Buffer.from(await doc.arrayBuffer()),
        silent: init.body.get('disable_notification') === 'true',
      };
    } else {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      entry = { method, chat: String(body.chat_id), filename: '', caption: '', bytes: Buffer.alloc(0), silent: false };
    }
    const refusal = answer(method, files().length + (method === 'sendDocument' ? 1 : 0));
    tried.push(method);
    if (!refusal) sent.push(entry);
    return new Response(
      JSON.stringify(refusal ? { ok: false, ...refusal.body } : { ok: true, result: { message_id: 1000 + sent.length } }),
      { status: refusal?.status ?? 200 },
    );
  });
});

beforeEach(async () => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(path.join(tmpdir(), 'gsr-backup-tg-'));
  sent = [];
  tried = [];
  alerts = [];
  answer = () => null;
  await db.delete(backupObjects).where(like(backupObjects.storageKey, 'dump/gsr-2041%'));
  await db.delete(systemSignals).where(like(systemSignals.key, 'backup:telegram:%'));
  await setTarget(people.owner);
});

afterAll(async () => {
  __setTelegramTransport(null);
  if (envBefore.token === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = envBefore.token;
  if (envBefore.on === undefined) delete process.env.BACKUP_TELEGRAM;
  else process.env.BACKUP_TELEGRAM = envBefore.on;
  await setTarget(settingBefore);
  await db.delete(systemSignals).where(like(systemSignals.key, 'backup:telegram:%'));
  if (signalsBefore.length > 0) await db.insert(systemSignals).values(signalsBefore);
  await db.delete(backupObjects).where(like(backupObjects.storageKey, 'dump/gsr-2041%'));
  const ids = Object.values(people).filter(Boolean);
  await db.delete(telegramLinks).where(inArray(telegramLinks.userId, ids));
  await db.delete(userRoles).where(inArray(userRoles.userId, ids));
  await db.update(users).set({ active: false }).where(inArray(users.id, ids));
  rmSync(dir, { recursive: true, force: true });
});

describe('an ordinary evening', () => {
  it('the file goes to the one person, whole, once', async () => {
    const body = writeDump(NAME('160002'));
    expect(await sweep(at('16:05'))).toEqual({ state: 'sent', dump: NAME('160002'), parts: 1, late: false });
    expect(sent.map((s) => [s.method, s.chat])).toEqual([
      ['sendChatAction', String(chats.owner)],
      ['sendDocument', String(chats.owner)],
    ]);
    const [file] = files();
    expect(file!.bytes.equals(body)).toBe(true);
    expect(file!.filename).toBe('gsr-baza-2041-03-14-2100.dump');
    expect(htmlToPlain(file!.caption)).toContain('14.03.2041 21:00 · 1 MB');
    expect(file!.silent).toBe(false);
    expect(await sweep(at('16:15'))).toEqual({ state: 'done' });
    expect(await sweep(at('02:05', '2041-03-15'))).toEqual({ state: 'done' });
    expect(files()).toHaveLength(1);
    expect(alerts).toEqual([]);
    const [row] = await ledger('telegram');
    expect(row).toMatchObject({ sizeBytes: 9000, remoteRef: `${chats.owner}:1002` });
  });

  it('after 22:00 it makes no sound', async () => {
    writeDump(NAME('170500'));
    await sweep(at('17:15'));
    expect(files()[0]!.silent).toBe(true);
  });

  it('says nothing about the bucket: the off-site row is that outlet’s own', async () => {
    writeDump(NAME('160002'));
    await sweep(at('16:05'));
    expect((await backupStatus({})).lastDump?.name).not.toBe(NAME('160002'));
    const view = await telegramBackupView();
    expect(view!.last?.takenAt.toISOString()).toBe('2041-03-14T16:00:02.000Z');
    expect(view!.trouble).toBeNull();
  });
});

describe('a file over the Bot API’s limit', () => {
  it('goes in parts, resumes at the one that did not go, and joins back to the dump', async () => {
    const body = writeDump(NAME('160002'), 25_000);
    answer = (method, n) =>
      method === 'sendDocument' && n === 2
        ? { status: 429, body: { description: 'Too Many Requests', parameters: { retry_after: 3600 } } }
        : null;
    const first = await sweep(at('16:05'), { partBytes: 10_000 });
    expect(first).toMatchObject({ state: 'retrying' });
    expect(files().map((f) => f.filename.slice(-4))).toEqual(['.001']);
    expect(alerts).toEqual([]);
    expect(await ledger('telegram')).toEqual([]);

    answer = () => null;
    expect(await sweep(at('16:15'), { partBytes: 10_000 })).toMatchObject({ state: 'sent', parts: 3 });
    expect(files().map((f) => f.filename.slice(-4))).toEqual(['.001', '.002', '.003']);
    expect(Buffer.concat(files().map((f) => f.bytes)).equals(body)).toBe(true);
    expect(await ledger('telegram-part')).toEqual([]);
    expect((await ledger('telegram'))[0]!.sizeBytes).toBe(25_000);
  });

  it('another person in between gets the WHOLE file, not the rest of it', async () => {
    const body = writeDump(NAME('160002'), 25_000);
    answer = (method, n) => (method === 'sendDocument' && n === 2 ? { status: 502, body: { description: 'Bad Gateway' } } : null);
    await sweep(at('16:05'), { partBytes: 10_000 });
    answer = () => null;
    await setTarget(people.other);
    await sweep(at('16:15'), { partBytes: 10_000 });
    const theirs = files().filter((f) => f.chat === String(chats.other));
    expect(Buffer.concat(theirs.map((f) => f.bytes)).equals(body)).toBe(true);
  });
});

describe('an evening that goes wrong', () => {
  it('no dump: waited for until 21:45, then the one before goes and it is said ONCE — a press does not undo it', async () => {
    writeDump(NAME('090000'));
    expect(await sweep(at('16:35'))).toEqual({ state: 'wait' });
    expect(alerts).toEqual([]);
    expect(await sweep(at('16:45'))).toMatchObject({ state: 'sent', late: true });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toEqual({
      type: 'BackupFailed',
      payload: { error: '21:00 dagi zaxira olinmadi (oxirgisi: 14.03.2041 14:00)', copy: 'missing' },
    });
    await sweep(at('16:55'));
    // The natural reaction. The old file goes again; the evening is still missing.
    expect(await sweep(at('17:00'), { force: true })).toMatchObject({ state: 'sent' });
    await sweep(at('17:05'));
    expect(files()).toHaveLength(2);
    expect(alerts).toHaveLength(1);
    expect((await telegramBackupView())!.trouble).toMatchObject({
      fault: 'missing',
      detail: expect.stringContaining('21:00 dagi zaxira olinmadi'),
    });
    // The container came round: the evening's own goes too, and it is over.
    writeDump(NAME('171000'));
    expect(await sweep(at('17:15'))).toMatchObject({ state: 'sent', late: false });
    expect(await standing()).toEqual([]);
  });

  it('a folder with nothing in it is said too', async () => {
    expect(await sweep(at('16:45'))).toEqual({ state: 'complained', error: 'serverda bitta ham zaxira fayli yo‘q' });
    expect(alerts).toHaveLength(1);
  });

  it('a person who blocked the bot is said at once, before a megabyte is uploaded; Telegram’s own trouble waits', async () => {
    writeDump(NAME('160002'));
    answer = (method) => (method === 'sendChatAction' ? { status: 502, body: { description: 'Bad Gateway' } } : null);
    expect(await sweep(at('16:05'))).toMatchObject({ state: 'sent' });
    await db.delete(backupObjects).where(like(backupObjects.storageKey, 'dump/gsr-2041%'));
    tried = [];
    answer = () => ({ status: 403, body: { description: 'Forbidden: bot was blocked by the user' } });
    expect(await sweep(at('16:15'))).toMatchObject({ state: 'complained' });
    expect(tried).toEqual(['sendChatAction']);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.payload.error).toMatch(/^ZZ Zaxira owner \d+ga yuborilmadi — bot unga yozolmayapti/);
  });

  it('a failed press at noon does not use up the evening’s word, and is not «the backup is missing»', async () => {
    writeDump(NAME('060000'));
    answer = () => ({ status: 403, body: { description: 'Forbidden' } });
    expect(await sweep(at('07:00'), { force: true })).toMatchObject({ state: 'complained' });
    const view = await telegramBackupView();
    expect([view!.trouble, view!.pressTrouble?.detail]).toEqual([null, expect.stringContaining('yozolmayapti')]);
    expect(await standing()).toEqual([`backup:telegram:${DAY}:press`]);
    writeDump(NAME('160002'));
    await sweep(at('16:05'));
    expect(alerts).toHaveLength(2);
    expect(await standing()).toEqual([`backup:telegram:${DAY}:press`, `backup:telegram:${DAY}:unsent`]);
    answer = () => null;
    await sweep(at('16:15'));
    expect(await standing()).toEqual([]);
    // And one that fails after a good evening stays on the panel: the next look
    // finds nothing to send, which changes nothing about it.
    answer = () => ({ status: 403, body: { description: 'Forbidden' } });
    await sweep(at('18:00'), { force: true });
    expect(await sweep(at('18:05'))).toEqual({ state: 'done' });
    expect(await standing()).toEqual([`backup:telegram:${DAY}:press`]);
  });

  it('an error nobody foresaw is a word too, and never carries the token', async () => {
    writeDump(NAME('160002'));
    answer = (method) => {
      // The dump disappears between the look and the read.
      if (method === 'sendChatAction') unlinkSync(path.join(dir, NAME('160002')));
      return null;
    };
    expect(await sweep(at('16:05'))).toMatchObject({ state: 'retrying' });
    writeDump(NAME('160002'));
    const late = await sweep(at('16:50'));
    expect(late).toMatchObject({ state: 'complained' });
    expect(alerts).toHaveLength(1);
    writeDump(NAME('160002'));
    answer = () => ({ status: 418, body: { description: `https://api.telegram.org/bot${TOKEN}/x` } });
    const refused = await sweep(at('17:00'));
    expect(refused).toMatchObject({ error: expect.stringContaining('api.telegram.org/bot…') });
    expect(JSON.stringify([refused, await telegramBackupView()], (_, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain('TEST-Token');
  });

  it('one dropped connection at noon is not «the file did not go» about a file that went', async () => {
    writeDump(NAME('160002'));
    await sweep(at('16:05'));
    // A dump that vanishes under the sweep's hands is the throw we can cause from here.
    writeDump(NAME('163000', '2041-03-15'));
    const vanish = () => {
      answer = (method) => {
        if (method === 'sendChatAction') rmSync(path.join(dir, NAME('163000', '2041-03-15')), { force: true });
        return null;
      };
    };
    vanish();
    expect(await sweep(at('17:05', '2041-03-15'))).toMatchObject({ state: 'retrying' });
    expect(alerts).toEqual([]);
    // It went well in between, so the next one is a first one again.
    answer = () => null;
    writeDump(NAME('163000', '2041-03-15'));
    expect(await sweep(at('17:15', '2041-03-15'))).toMatchObject({ state: 'sent' });
    writeDump(NAME('163000', '2041-03-16'));
    answer = (method) => {
      if (method === 'sendChatAction') rmSync(path.join(dir, NAME('163000', '2041-03-16')), { force: true });
      return null;
    };
    expect(await sweep(at('17:05', '2041-03-16'))).toMatchObject({ state: 'retrying' });
    expect(alerts).toEqual([]);
  });

  it('a database that came up empty: the file goes with a warning on it, it is said once, and it stands until a good one', async () => {
    writeDump(NAME('160002'), 60_000);
    await sweep(at('16:05'));
    writeDump(NAME('160002', '2041-03-15'), 9000);
    expect(await sweep(at('16:05', '2041-03-15'))).toMatchObject({ state: 'sent' });
    expect(htmlToPlain(files().at(-1)!.caption)).toContain('⚠️ Juda kichik');
    expect(alerts).toEqual([{ type: 'BackupFailed', payload: { copy: 'small', error: expect.stringContaining('oldingisi') } }]);
    await sweep(at('16:15', '2041-03-15'));
    expect((await telegramBackupView())!.trouble?.fault).toBe('small');
    writeDump(NAME('160002', '2041-03-16'), 9100);
    await sweep(at('16:05', '2041-03-16'));
    expect([alerts.length, await standing()]).toEqual([1, []]);
  });

  it('a halved dump is said whichever road it takes, once, and a whole one by the button ends it', async () => {
    writeDump(NAME('160002'), 60_000);
    await sweep(at('16:05'));
    // Refused in the evening, then sent by the button: the next evening is measured against THIS one.
    writeDump(NAME('160002', '2041-03-15'), 9000);
    answer = () => ({ status: 403, body: { description: 'Forbidden' } });
    await sweep(at('16:05', '2041-03-15'));
    answer = () => null;
    await sweep(at('16:09', '2041-03-15'), { force: true });
    expect(alerts.map((a) => a.payload.copy)).toEqual(['unsent', 'small']);
    // The file went, so the evening is no longer «unsent»; that it halved still stands.
    expect(await sweep(at('16:15', '2041-03-15'))).toEqual({ state: 'done' });
    expect(await standing()).toEqual(['backup:telegram:2041-03-15:small']);
    writeDump(NAME('173000', '2041-03-15'), 60_000);
    await sweep(at('17:40', '2041-03-15'), { force: true });
    expect(await standing()).toEqual([]);
    expect(alerts).toHaveLength(2);
  });

  it('a second empty dump is no proof that the company is back', async () => {
    writeDump(NAME('160002'), 60_000);
    await sweep(at('16:05'));
    writeDump(NAME('160002', '2041-03-15'), 9000);
    await sweep(at('16:05', '2041-03-15'));
    writeDump(NAME('163000', '2041-03-15'), 9000);
    await sweep(at('16:40', '2041-03-15'), { force: true });
    expect(await standing()).toEqual(['backup:telegram:2041-03-15:small']);
    expect((await telegramBackupView())!.trouble?.fault).toBe('small');
    expect(alerts).toHaveLength(1);
  });

  it('yesterday’s halved file sent again tonight does not cover «tonight’s was not taken»', async () => {
    writeDump(NAME('160002'), 60_000);
    await sweep(at('16:05'));
    writeDump(NAME('160002', '2041-03-15'), 9000);
    await sweep(at('16:05', '2041-03-15'));
    // The next evening: no dump, said; then the button hands him yesterday's again.
    await sweep(at('16:45', '2041-03-16'));
    await sweep(at('16:50', '2041-03-16'), { force: true });
    expect(alerts.map((a) => a.payload.copy)).toEqual(['small', 'missing']);
    expect((await telegramBackupView())!.trouble?.fault).toBe('missing');
  });

  it('an older file that THROWS in an evening’s place is a line in the log too', async () => {
    writeDump(NAME('163000'));
    answer = (method) => {
      if (method === 'sendChatAction') rmSync(path.join(dir, NAME('163000')), { force: true });
      return null;
    };
    for (const hour of ['16:45', '16:55']) {
      writeDump(NAME('163000'));
      await sweep(at(hour, '2041-03-15'));
    }
    expect(alerts.map((a) => a.payload.copy)).toEqual(['missing']);
    expect(await standing()).toEqual(['backup:telegram:2041-03-15:missing']);
  });

  it('a refused evening, the bot unblocked, the button: the red line goes with the next look', async () => {
    writeDump(NAME('160002'));
    answer = () => ({ status: 403, body: { description: 'Forbidden' } });
    await sweep(at('16:05'));
    answer = () => null;
    await sweep(at('16:09'), { force: true });
    expect(await standing()).toEqual([`backup:telegram:${DAY}:unsent`]);
    await sweep(at('16:15'));
    expect(await standing()).toEqual([]);
  });

  it('no dump tonight and yesterday’s cannot go either: the word is about the dump, not about Telegram', async () => {
    writeDump(NAME('163000'));
    await db.update(telegramLinks).set({ status: 'revoked' }).where(eq(telegramLinks.userId, people.owner));
    try {
      await sweep(at('16:45', '2041-03-15'));
      await sweep(at('16:55', '2041-03-15'));
      expect(alerts.map((a) => a.payload.copy)).toEqual(['missing']);
    } finally {
      await db.update(telegramLinks).set({ status: 'linked' }).where(eq(telegramLinks.userId, people.owner));
    }
    // Linked again: the older file goes, and nothing new is said.
    expect(await sweep(at('17:05', '2041-03-15'))).toMatchObject({ state: 'sent', late: true });
    expect([alerts.length, await standing()]).toEqual([1, ['backup:telegram:2041-03-15:missing']]);
  });

  it('a dump taken by hand in the morning that cannot go: the reason is said, not «olinmadi»', async () => {
    await sweep(at('16:50'));
    writeDump(NAME('040000', '2041-03-15'));
    answer = () => ({ status: 403, body: { description: 'Forbidden' } });
    await sweep(at('04:10', '2041-03-15'));
    expect(alerts.map((a) => a.payload.copy)).toEqual(['missing', 'unsent']);
    expect((await telegramBackupView())!.trouble?.fault).toBe('unsent');
    // …and one that is broken is no dump: still one alarm, however often it is looked at.
    rmSync(path.join(dir, NAME('040000', '2041-03-15')));
    await clearSignals('backup:telegram:');
    alerts.length = 0;
    writeFileSync(path.join(dir, NAME('050000', '2041-03-15')), 'half a page of nothing'.repeat(400));
    const hour = at('05:00', '2041-03-15');
    utimesSync(path.join(dir, NAME('050000', '2041-03-15')), hour, hour);
    await sweep(at('05:10', '2041-03-15'));
    await sweep(at('05:20', '2041-03-15'));
    expect(alerts.map((a) => a.payload.copy)).toEqual(['missing']);
  });

  it('a press that throws is said at once — somebody is waiting for the file', async () => {
    writeDump(NAME('090000'));
    answer = (method) => {
      if (method === 'sendChatAction') rmSync(path.join(dir, NAME('090000')), { force: true });
      return null;
    };
    expect(await sweep(at('10:00'), { force: true })).toMatchObject({ state: 'complained' });
    expect(await standing()).toEqual([`backup:telegram:${DAY}:press`]);
    expect(alerts).toHaveLength(1);
  });

  it('a press that failed yesterday is over when one works today', async () => {
    writeDump(NAME('160002'));
    await sweep(at('16:05'));
    answer = () => ({ status: 403, body: { description: 'Forbidden' } });
    await sweep(at('17:00'), { force: true });
    answer = () => null;
    expect(await sweep(at('04:00', '2041-03-15'), { force: true })).toMatchObject({ state: 'sent' });
    expect(await standing()).toEqual([]);
  });

  it('with nobody listening for it here, the word lands in the admins’ Telegram queue', async () => {
    await db.delete(notifications).where(and(eq(notifications.type, 'BackupFailed'), inArray(notifications.userId, [people.owner, people.plain])));
    expect(await sweepTelegramBackup({ now: at('16:45'), dir })).toMatchObject({ state: 'complained' });
    const rows = await db
      .select({ userId: notifications.userId, channel: notifications.channel, status: notifications.status, payload: notifications.payload })
      .from(notifications)
      .where(and(eq(notifications.type, 'BackupFailed'), sql`${notifications.payload} ->> 'copy' = 'missing'`));
    const mine = rows.filter((r) => r.userId === people.owner || r.userId === people.plain);
    expect(mine.map((r) => [r.channel, r.status])).toEqual([
      ['telegram', 'pending'],
      ['telegram', 'pending'],
    ]);
    await db.delete(notifications).where(and(eq(notifications.type, 'BackupFailed'), sql`${notifications.payload} ->> 'copy' = 'missing'`));
  });

  it('a file that is no dump is not sent', async () => {
    writeFileSync(path.join(dir, NAME('160002')), randomBytes(9000));
    utimesSync(path.join(dir, NAME('160002')), at('16:01'), at('16:01'));
    expect(await sweep(at('16:05'))).toMatchObject({ state: 'complained', error: expect.stringContaining('buzuq') });
    expect(files()).toEqual([]);
    expect(alerts[0]!.payload.copy).toBe('missing');
  });
});

describe('who receives', () => {
  it('a Telegram GROUP linked as somebody’s chat is no chat for this', async () => {
    writeDump(NAME('160002'));
    await db.update(telegramLinks).set({ telegramChatId: -chats.owner }).where(eq(telegramLinks.userId, people.owner));
    try {
      expect(await sweep(at('16:05'))).toMatchObject({ state: 'complained', error: expect.stringContaining('ulanmagan') });
      expect(sent).toEqual([]);
      expect(alerts[0]!.payload.copy).toBe('unsent');
    } finally {
      await db.update(telegramLinks).set({ telegramChatId: chats.owner }).where(eq(telegramLinks.userId, people.owner));
    }
  });

  it('a person who left is replaced by nobody', async () => {
    writeDump(NAME('160002'));
    await db.update(users).set({ active: false }).where(eq(users.id, people.owner));
    try {
      expect(await sweep(at('16:05'))).toMatchObject({ state: 'complained' });
      expect(sent).toEqual([]);
      expect((await telegramBackupView())!.target).toEqual({ state: 'gone' });
    } finally {
      await db.update(users).set({ active: true }).where(eq(users.id, people.owner));
    }
  });

  it('nobody chosen: the only super admin is WRITTEN DOWN before the first file, and is not worked out again', async () => {
    writeDump(NAME('160002'));
    await setTarget(null);
    // Everybody else steps aside for the length of this test, whoever the suite left here.
    const others = await db.execute<{ id: string }>(sql`
      UPDATE users SET active = false WHERE active AND id <> ${people.owner}::uuid AND id IN (
        SELECT ur.user_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'super_admin') RETURNING id`);
    try {
      expect(await sweep(at('16:05'))).toMatchObject({ state: 'sent' });
      expect(await target()).toBe(people.owner);
      const [row] = await db
        .select()
        .from(auditLog)
        .where(sql`${auditLog.after} ->> ${BACKUP_TELEGRAM_KEY} = ${people.owner}`)
        .orderBy(sql`${auditLog.id} DESC`)
        .limit(1);
      expect(row!.actorId).toBeNull();
    } finally {
      const ids = [...others].map((r) => r.id);
      if (ids.length > 0) await db.update(users).set({ active: true }).where(inArray(users.id, ids));
    }
    // And with two of them and nobody chosen, no one gets it.
    await setTarget(null);
    sent = [];
    writeDump(NAME('160002', '2041-03-15'));
    expect(await sweep(at('16:05', '2041-03-15'))).toMatchObject({ state: 'complained', error: expect.stringContaining('tanlanmagan') });
    expect(sent).toEqual([]);
    expect(alerts.at(-1)!.payload.copy).toBe('unsent');
  });

  it('chosen by the super admin, among super admins, and written in the history', async () => {
    const boss = { id: people.other, roles: ['super_admin'] };
    const ctx = { actorId: people.other };
    expect(await setBackupTarget({ id: people.plain, roles: ['admin'] }, people.plain, ctx)).toBe('forbidden');
    expect(await setBackupTarget(boss, people.plain, ctx)).toBe('not_candidate');
    expect(await setBackupTarget(boss, randomUUID(), ctx)).toBe('not_candidate');
    expect(await setBackupTarget(boss, '', ctx)).toBe('not_candidate');
    expect(await target()).toBe(people.owner);
    expect(await setBackupTarget(boss, people.other, ctx)).toBe('ok');
    expect(await target()).toBe(people.other);
    const rows = await db.select().from(auditLog).where(eq(auditLog.actorId, people.other));
    expect(rows.at(-1)).toMatchObject({
      before: { [BACKUP_TELEGRAM_KEY]: people.owner },
      after: { [BACKUP_TELEGRAM_KEY]: people.other },
    });
  });

  it('switched off: nothing goes, nothing is said, and what stood is cleared', async () => {
    await sweep(at('16:45'));
    expect(await standing()).toHaveLength(1);
    await setBackupTarget({ id: people.other, roles: ['super_admin'] }, 'off', { actorId: people.other });
    writeDump(NAME('160002'));
    expect(await sweep(at('16:55'))).toEqual({ state: 'off' });
    expect(files()).toEqual([]);
    expect(await standing()).toEqual([]);
  });
});

describe('the switches', () => {
  it('no bot, or the tests’ own switch: it neither sends nor complains', async () => {
    writeDump(NAME('160002'));
    process.env.BACKUP_TELEGRAM = 'off';
    expect(await sweep(at('16:05'))).toEqual({ state: 'disabled' });
    process.env.BACKUP_TELEGRAM = 'on';
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(await sweep(at('16:05'))).toEqual({ state: 'disabled' });
    expect(await telegramBackupView()).toBeNull();
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    expect([sent, alerts, await standing()]).toEqual([[], [], []]);
  });

  it('the wrong person corrected and pressed again at once: the right one gets it', async () => {
    const now = new Date();
    const stamp = new Date(now.getTime() - 7_200_000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    writeDump(`gsr-${stamp}.dump`, 9000, new Date(now.getTime() - 7_100_000));
    try {
      await sweep(now, { force: true });
      await setTarget(people.other);
      expect(await sweep(new Date(now.getTime() + 40_000), { force: true })).toMatchObject({ state: 'sent' });
      expect(files().map((f) => f.chat)).toEqual([String(chats.owner), String(chats.other)]);
    } finally {
      await db.delete(backupObjects).where(eq(backupObjects.storageKey, `dump/gsr-${stamp}.dump`));
    }
  });

  it('«Hozir yuborish» pressed twice is one file', async () => {
    const now = new Date();
    const stamp = new Date(now.getTime() - 3_600_000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    writeDump(`gsr-${stamp}.dump`, 9000, new Date(now.getTime() - 3_500_000));
    try {
      expect(await sweep(now, { force: true })).toMatchObject({ state: 'sent' });
      expect(await sweep(new Date(now.getTime() + 60_000), { force: true })).toEqual({ state: 'done' });
      expect(await sweep(new Date(now.getTime() + 600_000), { force: true })).toMatchObject({ state: 'sent' });
      expect(files()).toHaveLength(2);
      expect(readFileSync(path.join(dir, `gsr-${stamp}.dump`)).equals(files()[1]!.bytes)).toBe(true);
    } finally {
      await db.delete(backupObjects).where(eq(backupObjects.storageKey, `dump/gsr-${stamp}.dump`));
    }
  });
});
