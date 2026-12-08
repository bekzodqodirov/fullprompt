import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * docs/TARIF-ROYXAT.md — the halves no behaviour test can reach on its own: a race closed by ORDER (the vouch waits
 * for an in-flight save, the save stamps its rows last), a read that must be the one frozen, the retired writer
 * staying retired, and the two lists of zones. Comments are stripped first (#725).
 */
const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
const read = (rel: string) => strip(readFileSync(rel, 'utf8'));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.tsx?$/.test(path)) out.push(path);
  }
  return out;
}

function body(src: string, head: string): string {
  const at = src.indexOf(head);
  expect(at, head).toBeGreaterThan(-1);
  const next = src.indexOf('\nexport ', at + head.length);
  return src.slice(at, next === -1 ? undefined : next);
}

describe('«✅ Tarif to‘g‘ri» never vouches for a column it could not have seen (judge MR-8)', () => {
  it('the vouch waits on the China column’s list lock BEFORE it takes its read moment', () => {
    const watch = body(read('src/modules/wms/agent/tariff-watch.ts'), 'export async function confirmTariff(');
    const wait = watch.indexOf('pg_advisory_xact_lock_shared(hashtext(${tariffListLockKey(TRUCK_ZONE)}))');
    const readAt = watch.indexOf('const readAt = new Date();');
    expect(wait).toBeGreaterThan(-1);
    expect(readAt).toBeGreaterThan(wait);
  });

  it('the save holds the same key and writes its rows LAST, stamped with the statement’s own clock', () => {
    const save = body(read('src/modules/wms/calc/tariff-list.ts'), 'export async function saveTariffList(');
    expect(save).toContain('pg_advisory_xact_lock(hashtext(${tariffListLockKey(zone)}))');
    const insertRows = save.lastIndexOf('INSERT INTO calc_freight_tariffs');
    expect(insertRows).toBeGreaterThan(save.indexOf('INSERT INTO calc_tariff_lists'));
    expect(insertRows).toBeGreaterThan(save.indexOf('writeAudit('));
    expect(save.slice(insertRows)).toContain('clock_timestamp()');
  });
});

describe('the copy a truck bill freezes is the copy the person saw (judge MPC-9)', () => {
  it('addCostEntry compares ITS read with the posted digest; the form’s action passes it', () => {
    const service = body(read('src/modules/wms/costing/service.ts'), 'export async function addCostEntry(');
    expect(service).toMatch(/const freightDraft = await prepareFreightCopy\(input\);\s*if \(freightDraft && opts\.freightSeen && copyDigest\(freightDraft\) !== opts\.freightSeen\)/);
    expect(read('src/app/(protected)/costs/actions.ts')).toContain('freightSeen: seen ?? undefined');
  });
});

describe('one writer of the tariff (D4)', () => {
  it('the retired one-band writer, its form and its list reader are gone from src/', () => {
    const files = walk('src');
    expect(files.filter((f) => /saveTariffBand|saveTariffAction|TariffForm\b|listTariff\b|tariff-form/.test(read(f)))).toEqual([]);
  });

  it('only the list module writes the tariff tables — the rows AND the list records (judge T7)', () => {
    const writes =
      /(insert|update|delete)\((calcFreightTariffs|calcTariffLists)\)|(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+calc_(freight_tariffs|tariff_lists)/i;
    const writers = walk('src').filter((f) => !f.includes('/db/schema/') && writes.test(read(f)));
    expect(writers.sort()).toEqual(['src/modules/wms/calc/tariff-list.ts']);
    // The record table is read by the probe and the page's reader, nothing else.
    const records = walk('src').filter((f) => !f.includes('/db/schema/') && /calcTariffLists|calc_tariff_lists/.test(read(f)));
    expect(records.sort()).toEqual(['src/modules/wms/calc/tariff-list.ts', 'src/modules/wms/calc/tariff-read.ts']);
  });
});

describe('every reader of the rows makes the one lists-or-convert choice (D3, judge T7)', () => {
  it('the readers are named: two that branch on the probe, the AI watch that reads raw times by design', () => {
    const readers = walk('src')
      .filter((f) => !f.includes('/db/schema/'))
      .filter((f) => /calcFreightTariffs|calc_freight_tariffs/.test(read(f)));
    expect(readers.sort()).toEqual([
      'src/modules/wms/agent/tariff-watch.ts',
      'src/modules/wms/calc/tariff-list.ts',
      'src/modules/wms/calc/tariff-read.ts',
    ]);
    for (const f of ['src/modules/wms/calc/tariff-read.ts', 'src/modules/wms/calc/tariff-list.ts']) {
      expect(read(f), f).toContain('tariffListsReady()');
      expect(read(f), f).toMatch(/asLists\(history, ready\)/);
    }
  });
});

describe('the zone lists (D6, judge MR-6)', () => {
  it('the choices ask the known names; a request’s own stray zone stays drawn on its select', () => {
    expect(body(read('src/modules/wms/calc/dictionaries.ts'), 'export async function tariffZones(')).toContain('.filter(isKnownTariffZone)');
    expect(read('src/modules/wms/calc/workspace.ts')).toContain(
      'zones: request.freightZone && !zones.includes(request.freightZone) ? [...zones, request.freightZone] : zones,',
    );
    expect(read('src/app/(protected)/hisoblash/[id]/calc-workspace.tsx')).toContain("t('zoneStray')");
  });
});

describe('the editor asks the save’s own questions (#513)', () => {
  it('its live check and its three warnings are the pure rule’s, and the base it builds on is posted', () => {
    const editor = read('src/app/(protected)/admin/tarif/tariff-editor.tsx');
    for (const call of ['listRefusal(', 'columnProblem(', 'laterListsHoldingReplaced(', 'unitChanges(', 'siteDiffersIn(', 'defaultUnitAt(']) {
      expect(editor, call).toContain(call);
    }
    expect(editor).toContain("baseDate: base?.date ?? ''");
    // 16 px on a phone, or iOS zooms the page when a box is tapped (#1306, judge OWN-1).
    expect(editor).toContain('max-md:!text-base');
  });
});
