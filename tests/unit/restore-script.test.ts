import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * `ops/restore.sh`, RUN — with a `docker` that is ours: it writes down what it
 * was asked and keeps a list of databases that can be created, renamed and
 * dropped. The one thing asserted over and over is where the LIVE company is
 * when the script has ended: under its own name after anything that failed, set
 * aside under another after a success, and never gone.
 */

let root: string;
const file = (name: string) => path.join(root, name);

interface Server {
  /** The server's own list holds this one. */
  own?: string;
  fails?: 'check' | 'create' | 'restore' | 'rename' | 'migrate' | 'backup' | 'ready' | 'count';
  toc?: string;
  /** Containers that exist. */
  services?: string;
  /** Free kilobytes over ten times the file. */
  room?: number;
  databases?: string[];
  env?: string;
}
const TOC = '; Archive created at 2026-12-22 16:00:02 UTC\n215; 1259 1 TABLE public clients gsr\n4; 0 1 TABLE DATA public receipts gsr';

function run(args: string[], answer: string, server: Server = {}, shell = '/bin/sh') {
  const { own = '', fails, toc = TOC, services = 'app\npostgres\ntg-listen\ncaddy', room = 1, databases = ['gsr=LIVE'] } = server;
  writeFileSync(file('toc'), toc);
  writeFileSync(file('dbs'), databases.join('\n') + '\n');
  if (server.env) writeFileSync(file('gsr/.env'), server.env);
  const step = (name: Server['fails'], ok = 'exit 0') => (fails === name ? 'exit 1' : ok);
  writeFileSync(
    file('bin/docker'),
    `#!/bin/sh
printf '%s\\n' "$*" >> "${file('asked')}"
last=$(printf '%s' "$*" | sed 's/.* //')
case "$*" in
  *"ALTER DATABASE"*)
    ${step('rename', ':')}
    printf '%s' "$*" | grep -o 'ALTER DATABASE [a-z0-9_]* RENAME TO [a-z0-9_]*' | while read -r _ _ a _ _ b; do
      sed -i "s/^$a=/$b=/" "${file('dbs')}"
    done ;;
  *"datname like"*"desc limit 1"*) grep -o '^gsr_oldin_[0-9_]*' "${file('dbs')}" | sort -r | head -n 1 ;;
  *"datname like"*) grep -o '^gsr_oldin_[0-9_]*' "${file('dbs')}" | sort | head -n 1 ;;
  *"from pg_database where datname = "*) grep -c "^$(printf '%s' "$*" | sed "s/.*datname = '//; s/'.*//")=" "${file('dbs')}"; exit 0 ;;
  *application_name*) echo 0 ;;
  *"count(*) from"*) ${step('count', 'echo 412')} ;;
  *pg_isready*) ${step('ready')} ;;
  *"test -f /backups/"*) [ "$last" = "/backups/${own}" ] ;;
  *" cat /backups/"*) echo bytes ;;
  *"cat > /tmp"*) cat > /dev/null ;;
  *"pg_restore -f /dev/null"*) ${step('check')} ;;
  *"pg_restore -l"*) cat "${file('toc')}" ;;
  *"df -Pk"*) echo ${room} ;;
  *"ps "*"--services"*) printf '%s\\n' "${services}" ;;
  *dropdb*) sed -i "/^$last=/d" "${file('dbs')}" ;;
  *"CREATE DATABASE gsr_yangi"*) ${step('create', ':')}; echo "gsr_yangi=FILE" >> "${file('dbs')}" ;;
  *"pg_restore -U gsr"*) ${step('restore')} ;;
  *"run -T --rm migrate"*) ${step('migrate')} ;;
  *"backup /backup.sh"*) ${step('backup')} ;;
esac
`,
  );
  chmodSync(file('bin/docker'), 0o755);
  const out = spawnSync(shell, [file('gsr/ops/restore.sh'), ...args], {
    cwd: file('gsr'),
    env: { ...process.env, PATH: `${file('bin')}:${process.env.PATH}` } as NodeJS.ProcessEnv,
    input: answer,
    encoding: 'utf8',
    timeout: 30_000,
  });
  const asked = existsSync(file('asked')) ? readFileSync(file('asked'), 'utf8') : '';
  const dbs = Object.fromEntries(
    readFileSync(file('dbs'), 'utf8').trim().split('\n').filter(Boolean).map((line) => line.split('=') as [string, string]),
  );
  return { status: out.status, stdout: out.stdout, asked, dbs, text: out.stdout + out.stderr };
}
const at = (asked: string, words: string) => {
  const i = asked.indexOf(words);
  expect(i, `never asked: ${words}\n${asked}`).toBeGreaterThanOrEqual(0);
  return i;
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gsr-restore-sh-'));
  mkdirSync(file('bin'));
  mkdirSync(file('gsr/ops'), { recursive: true });
  copyFileSync(path.join(__dirname, '../../ops/restore.sh'), file('gsr/ops/restore.sh'));
  writeFileSync(file('gsr/good.dump'), 'bytes');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('it ends where it began', () => {
  it.each<[string, string[], string, Server]>([
    ['no name at all', [], 'HA\n', {}],
    ['a name that is nowhere', ['gsr-YYYYMMDD-HHMMSS.dump'], 'HA\n', { own: 'gsr-20261222-160002.dump' }],
    ['a part is missing', ['good.dump'], 'HA\n', { fails: 'check' }],
    ['a whole dump of something else', ['good.dump'], 'HA\n', { toc: '; Archive created at x\n1; 1 1 TABLE public songs me' }],
    ['no room for two', ['good.dump'], 'HA\n', { room: -5 }],
    ['the owner thinks again', ['good.dump'], "yo'q\n", {}],
    ['the next pasted line instead of an answer', ['good.dump'], 'docker compose up -d\nHA\n', {}],
    ['nobody at the keyboard', ['good.dump'], '', {}],
    ['the database is down', ['good.dump'], 'HA\n', { fails: 'ready' }],
    ['nothing was ever set aside', ['--ortga'], 'HA\n', {}],
    ['the new one cannot be made', ['good.dump'], 'HA\n', { fails: 'create' }],
    ['the file does not go in to its end', ['good.dump'], 'HA\n', { fails: 'restore' }],
  ])('%s — and the site was never stopped', (_, args, answer, server) => {
    const out = run(args, answer, server);
    expect(out.status, out.text).toBe(1);
    expect(out.dbs).toEqual({ gsr: 'LIVE' });
    expect(out.asked).not.toContain('stop app');
    expect(out.text).not.toContain('BAZA TIKLANDI');
  });

  it.each(['rename', 'migrate'] as const)('%s fails with the site down: the old one is back and the site is up', (step) => {
    const out = run(['good.dump'], 'HA\n', { fails: step });
    expect(out.status, out.text).toBe(1);
    expect(out.dbs).toEqual({ gsr: 'LIVE' });
    expect(at(out.asked, 'stop app tg-listen')).toBeLessThan(at(out.asked, 'up -d --no-recreate app tg-listen'));
    expect(out.text).toContain('AVVALGIDEK');
  });

  it('back to an older one that fails leaves both where they were', () => {
    const databases = ['gsr=LIVE', 'gsr_oldin_20261222_210000=BEFORE'];
    const out = run(['--ortga'], 'HA\n', { databases, fails: 'migrate' });
    expect([out.status, out.dbs]).toEqual([1, { gsr: 'LIVE', gsr_oldin_20261222_210000: 'BEFORE' }]);
  });
});

describe('put back', () => {
  const aside = (dbs: Record<string, string>) => Object.entries(dbs).filter(([name]) => name.startsWith('gsr_oldin_'));

  it.each(['/bin/sh', '/bin/bash'])('%s: beside the live one, then the names — and the old one stays', (shell) => {
    const out = run(['good.dump'], 'HA\n', {}, shell);
    expect(out.status, out.text).toBe(0);
    expect(out.dbs.gsr).toBe('FILE');
    expect(aside(out.dbs)).toEqual([[expect.stringMatching(/^gsr_oldin_\d{8}_\d{6}$/), 'LIVE']]);
    const order = [
      'compose cp ',
      'pg_restore -f /dev/null',
      'CREATE DATABASE gsr_yangi',
      'pg_restore -U gsr -d gsr_yangi --no-owner',
      'stop app tg-listen',
      'ALTER DATABASE gsr RENAME',
      'run -T --rm migrate',
      'backup /backup.sh',
      'up -d --no-recreate app tg-listen',
    ].map((words) => at(out.asked, words));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(out.asked).toContain('CREATE ROLE gsr_ai_reader');
    // What he decides by, each on a line of its own, and the hour in Tashkent.
    expect(out.stdout.split('\n')).toContain('Fayl butun. Olingan vaqti: 22.12.2026 21:00');
    expect(out.stdout).toMatch(/^Hozirgi baza: 412 mijoz, 412 prixod\. U o'chmaydi/m);
    expect(out.text).toContain('BAZA TIKLANDI: 412 mijoz');
  });

  it('a live database that cannot be read is set aside all the same — the usual reason to be here', () => {
    const out = run(['good.dump'], 'HA\n', { fails: 'count' });
    expect(out.status, out.text).toBe(0);
    expect(out.stdout).toContain('Hozirgi baza: ? mijoz');
    expect([out.dbs.gsr, aside(out.dbs)[0]?.[1]]).toEqual(['FILE', 'LIVE']);
  });

  it('from the server’s own list, by the name alone', () => {
    const out = run(['gsr-20261222-160002.dump'], 'ha\n', { own: 'gsr-20261222-160002.dump' });
    expect(out.status, out.text).toBe(0);
    expect(at(out.asked, 'cat /backups/gsr-20261222-160002.dump')).toBeLessThan(at(out.asked, 'CREATE DATABASE'));
  });

  it('--ortga: the last one set aside comes back, and the present one takes its place', () => {
    const databases = ['gsr=LIVE', 'gsr_oldin_20261220_100000=OLDER', 'gsr_oldin_20261222_210000=BEFORE'];
    const out = run(['--ortga'], 'HA\n', { databases });
    expect(out.status, out.text).toBe(0);
    expect(out.dbs.gsr).toBe('BEFORE');
    expect(aside(out.dbs).map(([, is]) => is).sort()).toEqual(['LIVE', 'OLDER']);
  });

  it('a server with no listener is not given one; one with a DOMAIN and no caddy is told the line', () => {
    const out = run(['good.dump'], 'HA\n', { services: 'app\npostgres', env: 'DOMAIN=example.uz\n' });
    expect(out.status, out.text).toBe(0);
    expect(at(out.asked, 'up -d --no-recreate app\n')).toBeGreaterThan(0);
    expect(out.text).toContain('docker compose --profile https --profile telegram up -d');
  });

  it('a fresh dump that could not be taken is said, and does not undo the restore', () => {
    const out = run(['good.dump'], 'HA\n', { fails: 'backup' });
    expect([out.status, out.dbs.gsr, out.text.includes('Yangi zaxira olinmadi')]).toEqual([0, 'FILE', true]);
  });
});
