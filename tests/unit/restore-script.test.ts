import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * `ops/restore.sh`, RUN — by /bin/sh with a `docker` that is ours and writes
 * down what it was asked. The one thing asserted over and over: nothing drops
 * the database before the file is read to its end, a person has typed HA and
 * the company that stands there now is in a file of its own.
 */

let root: string;
let log: string;

/** What the fake server answers, by the words of the command. */
interface Server {
  /** Rows in `clients` today; null = there is no such table. */
  clients?: number | null;
  /** The dump in the server's own list. */
  own?: string;
  fails?: 'check' | 'dump' | 'drop' | 'restore' | 'migrate' | 'backup' | 'ready';
  toc?: string;
  running?: string;
}
const TOC = '; Archive created at 2026-12-22 16:00:02 UTC\n215; 1259 1 TABLE public clients gsr\n4; 0 1 TABLE DATA public receipts gsr';

function run(args: string[], answer: string, server: Server = {}) {
  const { clients = 412, own = '', fails, toc = TOC, running = 'app\npostgres\ntg-listen' } = server;
  writeFileSync(path.join(root, 'toc'), toc);
  const fail = (step: Server['fails']) => (fails === step ? 'exit 1' : 'exit 0');
  writeFileSync(
    path.join(root, 'bin/docker'),
    `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
case "$*" in
  *"count(*)"*) ${clients === null ? 'exit 1' : `echo ${clients}`} ;;
  *pg_isready*) ${fail('ready')} ;;
  *"test -f /backups/"*) [ "/backups/${own}" = "$(printf '%s' "$*" | sed 's/.*test -f //')" ] ;;
  *" cat /backups/"*) echo bytes ;;
  *"cat > /tmp"*) cat > /dev/null ;;
  *"pg_restore -f /dev/null"*) ${fail('check')} ;;
  *"pg_restore -l"*) cat "${root}/toc" ;;
  *"ps --services"*) printf '%s\\n' "${running}" ;;
  *pg_dump*) echo the-old-company; ${fail('dump')} ;;
  *"DROP DATABASE"*) ${fail('drop')} ;;
  *"pg_restore -U gsr"*) ${fail('restore')} ;;
  *migrate*) ${fail('migrate')} ;;
  *"backup /backup.sh"*) ${fail('backup')} ;;
esac
`,
  );
  chmodSync(path.join(root, 'bin/docker'), 0o755);
  const out = spawnSync('/bin/sh', [path.join(root, 'gsr/ops/restore.sh'), ...args], {
    cwd: path.join(root, 'gsr'),
    env: { ...process.env, PATH: `${path.join(root, 'bin')}:${process.env.PATH}` } as NodeJS.ProcessEnv,
    input: answer,
    encoding: 'utf8',
    timeout: 20_000,
  });
  const asked = existsSync(log) ? readFileSync(log, 'utf8') : '';
  return { ...out, asked, dropped: asked.includes('DROP DATABASE'), text: out.stdout + out.stderr };
}
const kept = () => readdirSync(path.join(root, 'gsr')).filter((name) => name.startsWith('tiklashdan-oldin-'));
const at = (asked: string, words: string) => {
  const i = asked.indexOf(words);
  expect(i, `never asked: ${words}\n${asked}`).toBeGreaterThanOrEqual(0);
  return i;
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gsr-restore-sh-'));
  log = path.join(root, 'asked');
  mkdirSync(path.join(root, 'bin'));
  mkdirSync(path.join(root, 'gsr/ops'), { recursive: true });
  copyFileSync(path.join(__dirname, '../../ops/restore.sh'), path.join(root, 'gsr/ops/restore.sh'));
  writeFileSync(path.join(root, 'gsr/good.dump'), 'bytes');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('nothing is touched', () => {
  it.each<[string, string[], string, Server]>([
    ['no name at all', [], 'HA\n', {}],
    ['a name that is nowhere', ['gsr-YYYYMMDD-HHMMSS.dump'], 'HA\n', { own: 'gsr-20261222-160002.dump' }],
    ['a part is missing', ['good.dump'], 'HA\n', { fails: 'check' }],
    ['a whole dump of something else', ['good.dump'], 'HA\n', { toc: '; Archive created at x\n1; 1 1 TABLE public songs me' }],
    ['the owner thinks again', ['good.dump'], "yo'q\n", {}],
    ['Enter alone', ['good.dump'], '\n', {}],
    ['the next pasted line instead of an answer', ['good.dump'], 'docker compose up -d\nHA\n', {}],
    ['nobody at the keyboard', ['good.dump'], '', {}],
    ['the database is down', ['good.dump'], 'HA\n', { fails: 'ready' }],
  ])('%s', (_, args, answer, server) => {
    const out = run(args, answer, server);
    expect(out.status, out.text).toBe(1);
    expect(out.dropped).toBe(false);
    expect(out.asked).not.toContain('stop app');
    expect(out.text).not.toContain('BAZA TIKLANDI');
  });

  it('what stands here cannot be saved first — the site is put back up and the database stays', () => {
    const out = run(['good.dump'], 'HA\n', { fails: 'dump' });
    expect([out.status, out.dropped]).toEqual([1, false]);
    expect(at(out.asked, 'stop app tg-listen')).toBeLessThan(at(out.asked, 'up -d app tg-listen'));
    expect(out.text).toContain('Bazaga TEGILMADI');
    // Half a dump under the name «what stood here before» would be believed one day.
    expect(kept()).toEqual([]);
  });
});

describe('put back', () => {
  it('in the only order that loses nothing', () => {
    const out = run(['good.dump'], 'HA\n');
    expect(out.status, out.text).toBe(0);
    const order = [
      'compose cp ',
      'pg_restore -f /dev/null',
      'stop app tg-listen',
      'pg_dump -U gsr',
      'DROP DATABASE',
      'pg_restore -U gsr -d gsr --no-owner',
      'run -T --rm migrate',
      'backup /backup.sh',
      'up -d app tg-listen',
    ].map((words) => at(out.asked, words));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(out.asked).toContain('CREATE ROLE gsr_ai_reader');
    expect(out.text).toContain('BAZA TIKLANDI: 412 mijoz');
    // What he decides by, each on a line of its own, and the hour in Tashkent.
    expect(out.stdout.split('\n')).toContain('Fayl butun. Olingan vaqti: 22.12.2026 21:00');
    expect(out.stdout).toMatch(/^Hozirgi baza: 412 mijoz, 412 prixod\. U O'CHADI/m);
    expect(kept()).toHaveLength(1);
    expect(readFileSync(path.join(root, 'gsr', kept()[0]!), 'utf8')).toContain('the-old-company');
  });

  it('from the server’s own list, by the name alone', () => {
    const out = run(['gsr-20261222-160002.dump'], 'ha\n', { own: 'gsr-20261222-160002.dump' });
    expect(out.status, out.text).toBe(0);
    expect(at(out.asked, 'cat /backups/gsr-20261222-160002.dump')).toBeLessThan(at(out.asked, 'DROP DATABASE'));
  });

  it('on a new server, or again after one that broke: nothing to save, and it is not asked for', () => {
    const out = run(['good.dump'], 'HA\n', { clients: null, running: 'postgres' });
    expect(out.asked).not.toContain('pg_dump');
    // The listener was not running, so it is not started either.
    expect(out.asked).toContain('up -d app\n');
    expect(kept()).toEqual([]);
  });

  it.each(['drop', 'restore', 'migrate'] as const)('%s fails: the site stays down and the way back is named', (step) => {
    const out = run(['good.dump'], 'HA\n', { fails: step });
    expect(out.status).toBe(1);
    expect(out.asked).not.toContain('up -d');
    expect(out.text).not.toContain('BAZA TIKLANDI');
    expect(out.text).toContain(`sh ops/restore.sh ${kept()[0]}`);
  });

  it('a fresh dump that could not be taken is said, and does not undo the restore', () => {
    const out = run(['good.dump'], 'HA\n', { fails: 'backup' });
    expect([out.status, out.text.includes('Yangi zaxira olinmadi')]).toEqual([0, true]);
  });
});
