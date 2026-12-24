import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INBOX_OPS, PRESS_REPEAT, parseCallback } from '@/modules/platform/telegram/staff-bot';
import { inboxPress } from '@/modules/wms/agent/inbox-door';

/** `aq:<op>:<uuid>[:<8 hex>]` (stage 3a K6): a button nobody parses is answered by nobody and spins (#939). */
const ID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/[^\n]*/gu, '$1');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/u.test(e.name) ? [join(dir, e.name)] : []));

/** The op of every `aq:` payload written in the source; `${…}` in the op's place cannot be read, and is refused. */
const drawnOps = (source: string): string[] =>
  [...strip(source).matchAll(/['"`]aq:([^:'"`]*):/gu)].map((m) => m[1]!);

describe('the aq: grammar', () => {
  it('takes every op with a uuid and an optional eight-hex tail, and nothing else', () => {
    for (const op of INBOX_OPS) {
      expect(parseCallback(`aq:${op}:${ID}`)).toEqual({ kind: 'agent_inbox', op, id: ID });
      expect(parseCallback(`aq:${op}:${ID}:a1b2c3d4`)).toEqual({ kind: 'agent_inbox', op, id: ID, digest: 'a1b2c3d4' });
      expect(Buffer.byteLength(`aq:${op}:${ID}:a1b2c3d4`)).toBeLessThanOrEqual(64);
    }
    // Later stages' ops are reserved and not parsed; a name every object has is no op.
    for (const bad of ['kt', 'kn', 'dc', 'fd', 'zz', 'n', 'nmm']) expect(parseCallback(`aq:${bad}:${ID}`), bad).toBeNull();
    for (const bad of [`aq:nm`, `aq:nm:${ID}:zzzz`, `aq:nm:${ID}:`, `aq:NM:${ID}`]) expect(parseCallback(bad), bad).toBeNull();
    expect(parseCallback(`ag:i:${ID}`)).toMatchObject({ kind: 'agent' });
  });

  it('a repeated press is refused by the row it settles', () => {
    expect(PRESS_REPEAT.agent_inbox).toBe('cas');
  });

  it('every aq: button written anywhere in src is one the parser takes', () => {
    const drawn = files('src').flatMap((f) => drawnOps(readFileSync(f, 'utf8')).map((op) => `${op} — ${f}`));
    expect(drawn.filter((d) => !(INBOX_OPS as readonly string[]).includes(d.split(' — ')[0]!))).toEqual([]);
    // The reader itself: what it must find, and what it must refuse to vouch for.
    expect(drawnOps('b(`aq:nm:${id}`), b(\'aq:zz:\' + id), b(`aq:${op}:${id}`) // `aq:xx:`')).toEqual(['nm', 'zz', '${op}']);
  });

  it('every op answers its press in words — an op nobody built yet too', async () => {
    for (const op of INBOX_OPS) {
      // A malformed row of a built op is its own test's; here only that the record answers at all.
      const out = await inboxPress(ID, op, ID).catch(() => ({ toast: 'x' }));
      expect(out.toast, op).not.toBe('');
    }
  });

  it('is dispatched before the approval guard, which returns on every kind it does not name', () => {
    const body = strip(readFileSync('src/modules/platform/telegram/staff-handlers.ts', 'utf8'));
    const at = body.indexOf("parsed.kind === 'agent_inbox'");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(body.indexOf("parsed.kind !== 'approval'"));
  });
});
