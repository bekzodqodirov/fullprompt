import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { factoryPickKey, ownerKeyOf, sumGoods } from '@/modules/wms/planning/factory-view';

/*
 * Factory cargo in a plan (docs/ZAVOD-PLANDA.md) — the WIRING, source-shape on
 * purpose, as `road-wire.test.ts` is for the road part: each door works on its
 * own, and `plan-factory.integration.test.ts` proves the ones it calls.
 */

const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (path: string) => stripComments(readFileSync(path, 'utf8'));

function body(path: string, fn: string): string {
  const src = read(path);
  const start = src.search(new RegExp(`(export\\s+)?async function ${fn}[(<]`));
  expect(start, `${fn} in ${path}`).toBeGreaterThanOrEqual(0);
  const rest = src.slice(start + 1);
  const next = rest.search(/\n(export |async function |function |const )/);
  return next === -1 ? src.slice(start) : src.slice(start, start + 1 + next);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

const FACTORY = 'src/modules/wms/planning/factory.ts';

describe('factory cargo has one writer and one probe', () => {
  it('only factory.ts names the two tables or mints the probe’s value', () => {
    for (const path of walk('src')) {
      if (path === FACTORY || path.includes('/db/schema/') || path.includes('/db/migrations/')) continue;
      const src = read(path);
      expect(src, path).not.toMatch(/\bplan_factory_loads\b|\bplan_factory_lots\b/);
      expect(src, path).not.toMatch(/as FactoryOn\b/);
      expect(src, path).not.toContain('factoryOffForTest');
    }
  });

  it('the part the browser runs imports no server module', () => {
    const src = read('src/modules/wms/planning/factory-view.ts');
    expect(src).not.toMatch(/from '[^']*(db\/client|\.\/factory|drizzle)[^']*'/);
    // The schema is a server module too: types only.
    expect(src.match(/import (?!type)[^;]*db\/schema/)).toBeNull();
  });
});

describe('every door that changes what a trip still brings tells the plans', () => {
  it('the prixod: received, tied, untied, voided', () => {
    expect(read('src/modules/wms/receipts/service.ts')).toContain('claimForReceipt(');
    expect(body('src/modules/wms/receipts/service.ts', 'voidReceipt')).toContain('releaseReceipt(');
    const pickups = read('src/modules/wms/pickups/service.ts');
    expect(pickups).toContain('claimForReceipt(');
    expect(pickups).toContain('settleTripLoads(');
  });

  it('the truck: approval, «yuklash tugadi», cancel, departure', () => {
    expect(read('src/modules/wms/planning/service.ts')).toContain('approveFactoryLoads(');
    expect(body('src/modules/wms/scanning/service.ts', 'finishLoading')).toContain('closeTruckLoads(');
    expect(body('src/modules/wms/scanning/unload.ts', 'cancelBatch')).toContain('closeTruckLoads(');
    expect(body('src/modules/wms/scanning/service.ts', 'departBatch')).toContain("'factory_owed_open'");
  });
});

describe('the pure half', () => {
  it('a figure nobody said is counted, never added as 0', () => {
    expect(
      sumGoods([
        { goods: 'a', boxes: 3, kg: 30, m3: null },
        { goods: 'b', boxes: 2, kg: null, m3: 0.2 },
      ]),
    ).toEqual({ boxes: 5, kg: 30, m3: 0.2, boxesWithoutKg: 2, boxesWithoutM3: 3 });
  });

  it('one marking is one owner however it was typed; a client is never a marking', () => {
    expect(ownerKeyOf({ clientId: null, marking: ' GS500man ' })).toBe(ownerKeyOf({ clientId: null, marking: 'gs500MAN' }));
    expect(ownerKeyOf({ clientId: 'c1', marking: null })).not.toBe(ownerKeyOf({ clientId: null, marking: 'c1' }));
    expect(factoryPickKey).toBeTypeOf('function');
  });
});
