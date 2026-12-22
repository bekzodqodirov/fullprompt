import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * `ops/backup.sh`, RUN — by /bin/sh with a pg_dump, a clock and a disk that are
 * ours. It is the only thing that takes a dump of the company, it is mounted
 * into a container no test reaches, and nothing on any screen says it is wrong
 * until the day of the restore.
 */

const SCRIPT = path.join(__dirname, '../../ops/backup.sh');
let root: string;
let dir: string;
let bin: string;

function tool(name: string, body: string): void {
  const file = path.join(bin, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}
/** A pg_dump that writes `bytes` to the file after `-f`, and exits with `code`. */
const pgDump = (bytes: number, code = 0, seconds = 0) =>
  tool(
    'pg_dump',
    `while [ "$1" != "-f" ]; do shift; done\nhead -c ${bytes} /dev/zero > "$2"\n[ -n "$CLOCK" ] && cat "$CLOCK" >> "$DUMPED_AT" && echo $(($(cat "$CLOCK") + ${seconds})) > "$CLOCK"\nexit ${code}`,
  );
const run = (args: string[] = [], env: Record<string, string> = {}) =>
  spawnSync('/bin/sh', [SCRIPT, ...args], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BACKUP_DIR: dir, ...env } as NodeJS.ProcessEnv,
    encoding: 'utf8',
    timeout: 20_000,
  });
const files = () => readdirSync(dir).sort();
const old = (name: string, bytes: number, days: number) => {
  const file = path.join(dir, name);
  writeFileSync(file, Buffer.alloc(bytes));
  const at = new Date(Date.now() - days * 86_400_000);
  utimesSync(file, at, at);
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gsr-backup-sh-'));
  dir = path.join(root, 'dumps');
  bin = path.join(root, 'bin');
  mkdirSync(dir);
  mkdirSync(bin);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('one dump', () => {
  it('a whole one lands under its own name, and only then are the month-old ones pruned', () => {
    old('gsr-20250101-160000.dump', 9000, 40);
    old('gsr-20260101-160000.dump', 9000, 3);
    pgDump(9000);
    const out = run();
    expect(out.status, out.stderr).toBe(0);
    const now = files();
    expect(now).toHaveLength(2);
    expect(now[0]).toBe('gsr-20260101-160000.dump');
    expect(now[1]).toMatch(/^gsr-\d{8}-\d{6}\.dump$/);
    expect(out.stdout).toMatch(/backup\.sh: .*gsr-\d{8}-\d{6}\.dump \(9000 bytes\)/);
  });

  it.each([
    ['died half-way', 9000, 1],
    ['«succeeded» and wrote nothing', 800, 0],
  ])('a dump that %s leaves no file anybody could take for one, and deletes none of the old', (_, bytes, code) => {
    old('gsr-20250101-160000.dump', 9000, 40);
    pgDump(bytes, code);
    expect(run().status).not.toBe(0);
    expect(files()).toEqual(['gsr-20250101-160000.dump']);
  });

  it('while it is being written it has another name', () => {
    pgDump(9000);
    tool('wc', `ls "$BACKUP_DIR" > "${path.join(root, 'seen')}"; exec /usr/bin/wc "$@"`);
    expect(run().status).toBe(0);
    expect(readFileSync(path.join(root, 'seen'), 'utf8').trim()).toMatch(/^gsr-\d{8}-\d{6}\.dump\.part$/);
  });

  it('a prune that fails is not a failed dump — the loop would take another every ten minutes', () => {
    pgDump(9000);
    tool('find', 'exit 1');
    const out = run();
    expect(out.status).toBe(0);
    expect(files()).toHaveLength(1);
  });

  it('a disk with no room for it is refused before the first byte, and what a killed container left is cleared first', () => {
    old('gsr-20260101-160000.dump', 4096 * 1024, 1);
    old('gsr-20260101-160001.dump.part', 9000, 1);
    pgDump(9000);
    // 4 MB last time → 8 MB asked for; 5 MB free.
    tool('df', 'echo header; echo "/dev/x 9 9 5120 9% /backups"');
    const out = run();
    expect(out.status).not.toBe(0);
    expect(out.stderr).toMatch(/only 5120 KB free, a dump may need 8192/);
    expect(files()).toEqual(['gsr-20260101-160000.dump']);
    tool('df', 'echo header; echo "/dev/x 9 9 8192 9% /backups"');
    expect(run().status).toBe(0);
  });
});

describe('the clock', () => {
  /**
   * A `date` and a `sleep` over one file: sleeping moves the clock, and the nap
   * after dump number `dumps` ends the script. A minute's nap far from 16:00 UTC
   * is stretched to an hour, or a day of the loop is 1,440 processes.
   */
  function clock(startIso: string, dumps: number): { dumpedAt: () => string[]; slept: () => string[] } {
    const now = path.join(root, 'now');
    const dumped = path.join(root, 'dumped');
    const slept = path.join(root, 'slept');
    writeFileSync(now, `${Math.floor(Date.parse(startIso) / 1000)}\n`);
    tool(
      'date',
      `[ "$2" = "+%s" ] && exec cat "${now}"\nexec /bin/date -u -d "@$(cat "${now}")" "$2"`,
    );
    tool(
      'sleep',
      [
        `echo "$1" >> "${slept}"`,
        `[ $(wc -l < "${dumped}") -ge ${dumps} ] && kill $PPID && exit 0`,
        `n=$(cat "${now}"); left=$(((57600 - n % 86400 + 86400) % 86400)); step=$1`,
        `[ "$1" = 60 ] && { [ $left -gt 7200 ] || [ $left -eq 0 ]; } && step=3600`,
        `echo $((n + step)) > "${now}"`,
      ].join('\n'),
    );
    const lines = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []);
    return {
      dumpedAt: () => lines(dumped).map((s) => new Date(Number(s) * 1000).toISOString()),
      slept: () => lines(slept),
    };
  }
  const env = () => ({ CLOCK: path.join(root, 'now'), DUMPED_AT: path.join(root, 'dumped') });

  it('a dump when the container starts, then one at 21:00 Tashkent (16:00 UTC) — today’s, then tomorrow’s', () => {
    pgDump(9000);
    const c = clock('2026-12-22T15:57:30Z', 3);
    run(['loop'], env());
    expect(c.dumpedAt()).toEqual([
      '2026-12-22T15:57:30.000Z',
      '2026-12-22T16:00:30.000Z',
      '2026-12-23T16:00:30.000Z',
    ]);
  });

  it('started just after the hour it waits for tomorrow, not for a minute that has passed', () => {
    pgDump(9000);
    const c = clock('2026-12-22T16:00:00Z', 2);
    run(['loop'], env());
    expect(c.dumpedAt()).toEqual(['2026-12-22T16:00:00.000Z', '2026-12-23T16:00:00.000Z']);
  });

  it('a dump that begins ten seconds before the hour does not cost the evening its own', () => {
    pgDump(9000, 0, 20);
    const c = clock('2026-12-22T15:59:50Z', 3);
    run(['loop'], env());
    expect(c.dumpedAt().map((iso) => iso.slice(0, 16))).toEqual(['2026-12-22T15:59', '2026-12-22T16:00', '2026-12-23T16:00']);
  });

  it('a failed night is tried again in ten minutes', () => {
    pgDump(9000, 1);
    const c = clock('2026-12-22T16:00:00Z', 3);
    const out = run(['loop'], env());
    expect(c.slept()).toEqual(['600', '600', '600']);
    expect(c.dumpedAt()).toEqual(['2026-12-22T16:00:00.000Z', '2026-12-22T16:10:00.000Z', '2026-12-22T16:20:00.000Z']);
    expect(out.stderr).toContain('trying again in 10 minutes');
    expect(files()).toEqual([]);
  });
});
