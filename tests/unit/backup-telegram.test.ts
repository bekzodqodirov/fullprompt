import { readFileSync } from 'node:fs';
import path from 'node:path';
import type PgBoss from 'pg-boss';
import { describe, expect, it } from 'vitest';
import {
  backupWord,
  buildInstant,
  dumpParts,
  lastDue,
  MAX_PARTS,
  mayGovernBackup,
  PART_BYTES,
  pickDump,
  takenFromName,
  targetOf,
  type BackupCandidate,
  type DumpFile,
  type TelegramBackupView,
} from '@/modules/platform/backup/telegram';
import { JOB_TELEGRAM_BACKUP, registerTelegramBackupWorker } from '@/modules/platform/jobs/backup';
import { WORKER_REGISTRATIONS } from '@/modules/platform/jobs/boss';
import { htmlToPlain } from '@/modules/platform/telegram/format';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';
import zh from '../../messages/zh-CN.json';

/** Every clock edge of the evening's file, off the pure half of backup/telegram.ts. Times are UTC: 16:00 = 21:00 Tashkent. */

const at = (iso: string) => new Date(iso);
function dump(taken: string, over: Partial<DumpFile> = {}): DumpFile {
  const when = at(taken);
  const name = `gsr-${taken.slice(0, 10).replace(/-/g, '')}-${taken.slice(11, 19).replace(/:/g, '')}.dump`;
  return { name, file: `/backups/${name}`, bytes: 10_000, at: when, finished: new Date(when.getTime() + 30_000), ...over };
}
const none = new Set<string>();

describe('the hour', () => {
  it.each([
    ['2026-12-22T15:59:59Z', '2026-12-21T16:00:00.000Z'],
    ['2026-12-22T16:00:00Z', '2026-12-22T16:00:00.000Z'],
    // Midnight in Tashkent, and 02:00 when an app that was down comes back.
    ['2026-12-22T19:00:00Z', '2026-12-22T16:00:00.000Z'],
    ['2026-12-22T21:00:00Z', '2026-12-22T16:00:00.000Z'],
  ])('at %s the evening is %s', (now, due) => {
    expect(lastDue(at(now)).toISOString()).toBe(due);
  });

  it('the app and ops/backup.sh name one hour', () => {
    const script = readFileSync(path.join(__dirname, '../../ops/backup.sh'), 'utf8');
    const seconds = Number(/now - now % 86400 \+ (\d+)/.exec(script)?.[1]);
    expect(seconds).toBe((lastDue(at('2026-12-22T20:00:00Z')).getTime() / 1000) % 86400);
  });

  it('a dump is dated by its name, which is when it was STARTED', () => {
    expect(takenFromName('gsr-20261222-160003.dump')?.toISOString()).toBe('2026-12-22T16:00:03.000Z');
    for (const name of ['gsr-2026-12-22.dump', 'gsr-20261222-160003.dump.part', 'gsr-20269922-160003.dump', 'x.dump']) {
      expect(takenFromName(name), name).toBeNull();
    }
  });
});

describe('which file goes', () => {
  const evening = dump('2026-12-22T16:00:03Z');
  const noon = dump('2026-12-22T09:00:00Z');

  it('this evening’s, once', () => {
    const now = at('2026-12-22T16:05:00Z');
    expect(pickDump([noon, evening], none, now, false)).toEqual({ kind: 'send', dump: evening, late: false });
    expect(pickDump([noon, evening], new Set([evening.name]), now, false)).toEqual({ kind: 'done' });
  });

  it('a dump taken by hand at 21:07 neither replaces it half-way nor makes a second file', () => {
    const byHand = dump('2026-12-22T16:07:00Z');
    const now = at('2026-12-22T16:15:00Z');
    expect(pickDump([evening, byHand], none, now, false)).toMatchObject({ kind: 'send', dump: evening });
    expect(pickDump([evening, byHand], new Set([evening.name]), now, false)).toEqual({ kind: 'done' });
    expect(pickDump([evening, byHand], new Set([byHand.name]), now, false)).toEqual({ kind: 'done' });
  });

  it('an app that was down all evening sends it at two in the morning', () => {
    expect(pickDump([noon, evening], none, at('2026-12-22T21:05:00Z'), false)).toMatchObject({ dump: evening, late: false });
  });

  it('until 21:45 a dump that is not there is waited for; after it the one before goes, once, as late', () => {
    expect(pickDump([noon], none, at('2026-12-22T16:44:59Z'), false)).toEqual({ kind: 'wait' });
    const now = at('2026-12-22T16:45:00Z');
    expect(pickDump([noon], none, now, false)).toEqual({ kind: 'send', dump: noon, late: true });
    expect(pickDump([noon], new Set([noon.name]), now, false)).toEqual({ kind: 'missing', latest: noon });
    expect(pickDump([], none, now, false)).toEqual({ kind: 'missing', latest: null });
  });

  it('a dump older than 26 hours is not sent in the evening’s place', () => {
    const old = dump('2026-12-21T14:00:00Z');
    expect(pickDump([old], none, at('2026-12-22T16:45:00Z'), false)).toEqual({ kind: 'missing', latest: old });
  });

  it('one finished this minute is waited for, never called missing', () => {
    const now = at('2026-12-22T17:55:20Z');
    const fresh = dump('2026-12-22T17:54:00Z', { finished: at('2026-12-22T17:54:40Z') });
    expect(pickDump([noon, fresh], none, now, false)).toEqual({ kind: 'wait' });
    expect(pickDump([noon, fresh], none, at('2026-12-22T17:55:40Z'), false)).toMatchObject({ dump: fresh, late: false });
  });

  it('«Hozir yuborish» takes the newest whole one, sent or not', () => {
    const now = at('2026-12-22T10:00:00Z');
    expect(pickDump([noon], new Set([noon.name]), now, true)).toEqual({ kind: 'send', dump: noon, late: false });
    expect(pickDump([], none, now, true)).toEqual({ kind: 'missing', latest: null });
  });
});

describe('the messages', () => {
  const now = at('2026-12-22T16:05:00Z');

  it('one file: plain name, day, hour and size on the office’s clock', () => {
    const parts = dumpParts({ bytes: 38_400_000, at: at('2026-12-22T16:00:03Z') }, now);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ start: 0, end: 38_400_000, filename: 'gsr-baza-2026-12-22-2100.dump' });
    const words = htmlToPlain(parts[0]!.captionHtml);
    expect(words).toContain('22.12.2026 21:00 · 37 MB');
    expect(words).toContain('Hech kimga yubormang');
    expect(words).not.toContain('qism');
    expect(words).not.toContain('Yangi emas');
  });

  it('a large one: under the Bot API’s 50 MB each, joined back byte for byte, in the names 7-Zip joins', () => {
    const bytes = PART_BYTES * 2 + 1;
    const parts = dumpParts({ bytes, at: at('2026-12-22T16:00:03Z') }, now);
    expect(parts.map((p) => p.filename)).toEqual([
      'gsr-baza-2026-12-22-2100.dump.001',
      'gsr-baza-2026-12-22-2100.dump.002',
      'gsr-baza-2026-12-22-2100.dump.003',
    ]);
    expect(parts[0]!.start).toBe(0);
    for (const [i, part] of parts.entries()) {
      expect(part.end - part.start).toBeLessThan(50_000_000);
      expect(part.end).toBe(parts[i + 1]?.start ?? bytes);
      expect(htmlToPlain(part.captionHtml)).toContain(`${i + 1}/3-qism — tiklash uchun 3 tasi ham kerak`);
      expect(htmlToPlain(part.captionHtml).length).toBeLessThan(1024);
    }
    // Said once a night, under the last of them.
    expect(parts.filter((p) => p.captionHtml.includes('Hech kimga'))).toHaveLength(1);
    expect(dumpParts({ bytes: PART_BYTES, at: now }, now)).toHaveLength(1);
    expect(MAX_PARTS * PART_BYTES).toBeGreaterThan(900_000_000);
  });

  it('an old file sent by the button says how old', () => {
    const [part] = dumpParts({ bytes: 5000, at: at('2026-12-17T16:00:00Z') }, now);
    expect(htmlToPlain(part!.captionHtml)).toContain('⚠️ Yangi emas — 5 kun oldin olingan');
  });
});

const person = (id: string, chatId: bigint | null = 5n): BackupCandidate => ({ id, name: id, chatId });

describe('who', () => {
  it('one person or nobody — never the next one', () => {
    const [a, b] = [person('a'), person('b')];
    expect(targetOf('a', [a, b])).toEqual({ state: 'ready', person: a, chosen: true });
    expect(targetOf('off', [a])).toEqual({ state: 'off' });
    // Lost the role, left, or was deactivated: nobody inherits it, not even the only one left.
    expect(targetOf('a', [b])).toEqual({ state: 'gone' });
    expect(targetOf(null, [a])).toEqual({ state: 'ready', person: a, chosen: false });
    expect(targetOf(null, [a, b])).toEqual({ state: 'choose' });
    expect(targetOf(null, [])).toEqual({ state: 'choose' });
  });

  it('chosen by the super admin alone', () => {
    expect(mayGovernBackup({ roles: ['super_admin'] })).toBe(true);
    expect(mayGovernBackup({ roles: ['admin', 'accountant'] })).toBe(false);
  });
});

describe('the home’s word', () => {
  const now = at('2026-12-22T17:00:00Z');
  const last = (iso: string) => ({ takenAt: at(iso), sentAt: now, bytes: 1 });
  const tg = (over: Partial<TelegramBackupView> = {}) => ({
    target: { state: 'ready', person: person('a'), chosen: true } as const,
    trouble: null,
    last: last('2026-12-22T16:00:00Z'),
    ...over,
  });
  const word = (over: Partial<Parameters<typeof backupWord>[0]> = {}) =>
    backupWord({ offsite: null, telegram: tg(), builtAt: null, now, ...over });

  it('covers every outlet that is on, and says what the file does not carry', () => {
    expect(word()).toBe('ok_db');
    expect(word({ offsite: { lastAt: at('2026-12-21T21:00:00Z') } })).toBe('ok');
    expect(word({ telegram: null })).toBe('off');
    expect(word({ telegram: tg({ target: { state: 'off' } }) })).toBe('off');
    // A file in his phone every evening must not hide a bucket that has been dead for a month.
    expect(word({ offsite: { lastAt: at('2026-11-20T21:00:00Z') } })).toBe('stale');
    expect(word({ offsite: { lastAt: null } })).toBe('stale');
  });

  it('is judged by when the dump was TAKEN, not by when it was sent', () => {
    expect(word({ telegram: tg({ last: last('2026-12-17T16:00:00Z') }) })).toBe('unsent');
  });

  it('nobody to send to is not «waiting», whatever the hour', () => {
    const builtAt = at('2026-12-22T16:30:00Z');
    expect(word({ builtAt, telegram: tg({ last: null }) })).toBe('wait');
    expect(word({ builtAt: at('2026-12-20T16:30:00Z'), telegram: tg({ last: null }) })).toBe('unsent');
    expect(word({ builtAt, telegram: tg({ last: null, target: { state: 'choose' } }) })).toBe('unsent');
    expect(word({ builtAt, telegram: tg({ last: null, target: { state: 'ready', person: person('a', null), chosen: true } }) })).toBe('unsent');
    expect(word({ telegram: tg({ trouble: { detail: 'x', since: now } }) })).toBe('unsent');
  });

  it('every word of it exists in the four languages', () => {
    const home = readFileSync(path.join(__dirname, '../../src/app/(protected)/admin-dashboard.tsx'), 'utf8');
    const words = [...home.slice(home.indexOf('const BACKUP_FACE')).matchAll(/word: '(backup\w+)'/g)].map((m) => m[1]!);
    expect(words).toHaveLength(6);
    for (const bundle of [uz, ru, en, zh] as unknown as { adminHome: Record<string, string> }[]) {
      for (const key of words) expect(bundle.adminHome[key], key).toBeTypeOf('string');
    }
  });

  it('reads the build’s own stamp', () => {
    expect(buildInstant('2026-12-22 17:52 UTC')?.toISOString()).toBe('2026-12-22T17:52:00.000Z');
    expect(buildInstant('')).toBeNull();
    const config = readFileSync(path.join(__dirname, '../../next.config.ts'), 'utf8');
    expect(config).toContain("new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'");
  });
});

describe('the worker', () => {
  it('sweeps all day, never retries by itself, and has an hour for a large file', async () => {
    const calls: unknown[][] = [];
    const boss = {
      createQueue: async (...a: unknown[]) => calls.push(['queue', ...a]),
      schedule: async (...a: unknown[]) => calls.push(['schedule', ...a]),
      work: async (...a: unknown[]) => calls.push(['work', a[0]]),
    } as unknown as PgBoss;
    await registerTelegramBackupWorker(boss);
    expect(calls).toEqual([
      ['queue', JOB_TELEGRAM_BACKUP],
      ['schedule', JOB_TELEGRAM_BACKUP, '5-59/10 * * * *', {}, { retryLimit: 0, expireInSeconds: 3600 }],
      ['work', JOB_TELEGRAM_BACKUP],
    ]);
    expect(WORKER_REGISTRATIONS.map(([name]) => name)).toContain('telegram-backup');
  });
});
