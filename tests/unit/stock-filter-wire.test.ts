import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * /stock and its XLSX ask ONE question of the search box (#513): the text
 * predicate was restated in both files, so a change to one would have made
 * the table find a lot the download did not have. Source-shape, comments
 * stripped (#725).
 */

const strip = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('the stock search predicate', () => {
  for (const file of ['src/app/(protected)/stock/page.tsx', 'src/app/api/reports/stock/route.ts']) {
    it(`${file} reads stockTextWhere and restates nothing`, () => {
      const source = strip(readFileSync(file, 'utf8'));
      expect(source).toContain("from '@/modules/wms/inventory/stock-filter'");
      expect(source).toMatch(/stockTextWhere\((params\.)?q\)/);
      expect(source).not.toMatch(/ILIKE \$\{'%'/);
      expect(source).not.toMatch(/productNameZh\} ILIKE/);
    });
  }

  it('the predicate reads the marking and no barcode (DECISIONS #1224)', () => {
    const source = strip(readFileSync('src/modules/wms/inventory/stock-filter.ts', 'utf8'));
    // The factory's text code lives in the marking.
    expect(source).toContain('receipts.unclaimedMarking} ILIKE ${like}');
    expect(source).toContain('likeNeedle(');
    expect(source).not.toMatch(/factoryBarcode|factory-barcode/);
  });
});

describe('an address that is not an id reads as the whole list, never a white page (#514)', () => {
  // postgres refuses to compare a uuid column with «GS777», and that refusal is
  // a 22P02 error page. /stock is on every seller's menu since 2026-11-18, and
  // its drill-downs and its file bound a hand-typed or cut value as given (the
  // as-built review, SEL-6). The behaviour is pinned in m9zzzj too.
  it('the screen drops a non-uuid ?wh, ?lot and ?client before any query', () => {
    const source = strip(readFileSync('src/app/(protected)/stock/page.tsx', 'utf8'));
    for (const key of ['wh', 'lot', 'client']) {
      expect(source, key).toContain(`if (params.${key} && !isUuidShaped(params.${key})) params.${key} = undefined;`);
    }
  });

  it('the XLSX drops a non-uuid ?wh the same way', () => {
    const source = strip(readFileSync('src/app/api/reports/stock/route.ts', 'utf8'));
    expect(source).toMatch(/const wh = isUuidShaped\(rawWh\) \? rawWh : '';/);
  });
});

describe('«🧾 Tax refund» (0153, docs/TAX-REFUND-BITIMSIZ.md §J4): the filter by one rule, carried everywhere (#171, #513)', () => {
  const page = strip(readFileSync('src/app/(protected)/stock/page.tsx', 'utf8'));
  const route = strip(readFileSync('src/app/api/reports/stock/route.ts', 'utf8'));
  const code = (file: string) => strip(readFileSync(file, 'utf8'));

  it('both read `?tr` through readTaxRefundFilter behind the probe, and narrow by the one fragment', () => {
    expect(page).toContain('const trFilter = readTaxRefundFilter(params.tr, trOn);');
    expect(page).toContain('if (trFilter) scopeFilter.push(stockTaxRefundSql());');
    expect(route).toContain("const tr = readTaxRefundFilter(url.searchParams.get('tr'), trOn);");
    expect(route).toContain('if (tr) filters.push(stockTaxRefundSql());');
  });

  it('the screen keeps it in the sort links, the 🔍 form, the export and the Σ', () => {
    expect(page).toContain('tr: params.tr };');
    expect(page).toContain('{params.tr && <input type="hidden" name="tr" value={params.tr} />}');
    expect(page).toContain("if (params.tr) exportQuery.set('tr', params.tr);");
    expect(page).toMatch(/trPrixod: sql<number>`count\(DISTINCT g\.receipt_id\) FILTER \(WHERE g\.tr AND \$\{groupFilter\}\)`/);
    expect(page).toMatch(/tr: \(trOn \? sql<boolean>`\$\{stockTaxRefundSql\(\)\}` : sql<boolean>`false`\)\.as\('tr'\)/);
  });

  it('the export records it in its audit row', () => {
    expect(route).toMatch(/tek: checkTek,\s*tr: tr \|\| null,/);
  });

  it('the chip is a SIBLING of the code’s link, never inside it', () => {
    const cell = page.slice(page.indexOf("column.key === 'code' ? ("), page.indexOf("column.key === 'product' ? ("));
    const link = cell.indexOf('</Link>');
    expect(cell.indexOf('testId="stock-tr-chip"')).toBeGreaterThan(link);
  });

  it('the Ostatka sheet: an export-always column, before the 📷 block', () => {
    const sheet = code('src/modules/wms/reports/stock-xlsx.ts');
    const columns = sheet.slice(sheet.indexOf('const SHEET_COLUMNS'), sheet.indexOf('];', sheet.indexOf('const SHEET_COLUMNS')));
    expect(columns).toMatch(/\{ key: 'taxRefund', column: \{ header: L\.taxRefund, key: 'taxRefund', width: 12 \}, always: true \}/);
    expect(sheet).toContain("taxRefund: line.taxRefund ? '✔' : '',");
  });
});
