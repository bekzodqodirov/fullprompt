import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The fences around «qarzga berish», DERIVED from the tree so a new file that
 * asks who may grant a debt, or prints an old release's reason where a
 * stranger reads it, turns this red on its first run. Comments are stripped
 * first, or a fence matches the sentence explaining itself (#725).
 *
 * Born with 0126 (the owner's D2-D7, 2026-10-07), whose counter tick and
 * reason he took away on 2026-12-22 (docs/YUK-BERISH.md, 1b). The reasons
 * already WRITTEN stay in the database and in the register, so who may read
 * them is still a question.
 *
 * A PDF-bytes search for the reason on the act would be vacuous — the act
 * draws CJK glyph ids, not text (handover-act.ts) — so the act is fenced here,
 * by source (#494's shape).
 */
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (path: string) => strip(readFileSync(path, 'utf8'));
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(dir, entry.name))
      : /\.(ts|tsx)$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );
const SRC = walk('src');
const referencing = (pattern: RegExp) => SRC.filter((file) => pattern.test(read(file))).sort();

describe('who may grant a debt is asked about WHEN it is due, never about whether cargo leaves', () => {
  it('exactly the deal’s «muddat» and the payment promise ask `mayGrantDebt`', () => {
    // The predicate's home; the two services that DECIDE and the two pages
    // that draw their controls. The counter is not here and may not come
    // back: his 1b is «taqiq yo'q», so a file under issue/ on this list is
    // the ban returning by another name.
    expect(referencing(/\bmayGrantDebt\(|\bdebtGrantScope\(/)).toEqual([
      'src/app/(protected)/bitimlar/[id]/page.tsx',
      'src/modules/wms/deals/service.ts',
      'src/modules/wms/debt/promises.ts',
      'src/modules/wms/finance/scope.ts',
    ]);
    // The promise's own door adds whom the actor stands for (the AI seat's pair, stage 5 P4) — and nobody else asks it:
    // a second caller would carry the seat's widening onto a decision about cargo or a deal's term.
    expect(referencing(/\bmayPromise\(/)).toEqual([
      'src/app/(protected)/finance/[clientId]/page.tsx',
      'src/modules/wms/debt/promises.ts',
    ]);
  });

  it('nothing at the counter reads the grant or a ledger’s owner', () => {
    const counter = SRC.filter(
      (file) =>
        file.startsWith('src/modules/wms/issue/') ||
        file.startsWith('src/app/(protected)/issue/') ||
        file.startsWith('src/app/api/issue/'),
    );
    expect(counter.length).toBeGreaterThan(15);
    for (const file of counter) {
      expect(read(file), file).not.toMatch(/finance\.debt_override|debtOk|debt_ok|priceOk|price_ok/);
    }
  });
});

describe('a reason written before 2026-12-22 never reaches the act, the customer or the seller’s message', () => {
  it('names `debtNote` / `debt_note` in exactly these files — all READERS, and the column', () => {
    // The counter's screen and its service left this list with the tick: no
    // code writes a reason any more, so a writer appearing here is the
    // retired question asked again.
    expect(referencing(/debtNote|debt_note/)).toEqual([
      'src/components/client-feed.tsx',
      'src/modules/platform/db/schema/wms.ts',
      'src/modules/wms/crm/feed.ts',
      'src/modules/wms/debt/releases.ts',
    ]);
  });

  it('in particular: not the act, not the cabinet, not the customer notices, not the event renderer', () => {
    const forbidden = SRC.filter(
      (file) =>
        file === 'src/modules/wms/documents/handover-act.ts' ||
        file.startsWith('src/modules/wms/client-cabinet/') ||
        file.startsWith('src/modules/wms/notices/') ||
        file === 'src/modules/platform/notifications/service.ts',
    );
    expect(forbidden.length).toBeGreaterThan(3);
    for (const file of forbidden) expect(read(file), file).not.toMatch(/debtNote|debt_note/);
  });

  it('the seller’s and the customer’s «berildi» carry nothing new: the BoxIssued payload names no reason', () => {
    const service = read('src/modules/wms/issue/service.ts');
    const start = service.indexOf("type: 'BoxIssued',");
    expect(start).toBeGreaterThan(0);
    const payload = service.slice(start, service.indexOf('entityType:', start));
    expect(payload).toContain('personName: input.personName');
    expect(payload).not.toMatch(/debtNote|debt_note|reason/);
  });
});

describe('the render readers cannot crash on a database a release behind (#472)', () => {
  it('the register and the lenta never name the bare column — only `to_jsonb(alias)->>`', () => {
    for (const file of ['src/modules/wms/debt/releases.ts', 'src/modules/wms/crm/feed.ts']) {
      expect(read(file), file).not.toMatch(/\b[a-z_]+\.debt_note\b/);
    }
    expect(read('src/modules/wms/debt/releases.ts')).toContain("to_jsonb(${h})->>'debt_note'");
  });

  it('ONE reason rule (#513): the lenta calls it and writes no version of its own', () => {
    const feed = read('src/modules/wms/crm/feed.ts');
    expect(feed).toContain("'debtNote', ${opts.money ? debtReleaseReasonSql('h') : sql`NULL`}");
    expect(feed).not.toContain('request_note');
    const releases = read('src/modules/wms/debt/releases.ts');
    expect(releases).toContain("CASE WHEN l.kind IN ('tick', 'approval') THEN ${debtReleaseReasonSql('hn')} END AS reason");
    // The reason is keyed on the gate's own rule, exactly like the row's kind.
    const rule = releases.slice(releases.indexOf('export function debtReleaseReasonSql'));
    expect(rule).toMatch(/CASE WHEN NOT \$\{debtGateOpenedSql\(alias\)\} THEN NULL\s+WHEN \$\{h\}\.debt_ok THEN/);
  });
});
