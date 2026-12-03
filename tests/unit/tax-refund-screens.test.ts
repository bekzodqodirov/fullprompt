import { describe, expect, it } from 'vitest';
import { readTaxRefundFilter } from '@/modules/wms/inventory/stock-filter';
import { editorRowShown, filterActive } from '@/modules/wms/planning/editor-filter';

/**
 * «🧾 Tax refund» on the screens (0153, docs/TAX-REFUND-BITIMSIZ.md §J4) — the
 * two pure rules the screens are built on, asked directly (#166).
 */
describe('/stock reads `?tr` by ONE rule, the screen and its XLSX alike (#513, #514)', () => {
  it('«1» and nothing else, and only once the mark is on the server', () => {
    expect(readTaxRefundFilter('1', true)).toBe(true);
    for (const raw of ['0', 'true', 'ha', '1 ', ' 1', '', '11', undefined, null]) {
      expect(readTaxRefundFilter(raw, true), String(raw)).toBe(false);
    }
    // One migration behind (§J1): dropped, whatever the address says.
    expect(readTaxRefundFilter('1', false)).toBe(false);
  });
});

describe('the plan editor draws a row by ONE rule — the check AND the mark (§J4)', () => {
  const plain = { check: 'checked' as const, tr: false };
  const marked = { check: 'checked' as const, tr: true };
  const asked = { check: 'none' as const, tr: true };

  it('with no filter on, every row', () => {
    for (const row of [plain, marked, asked, { check: undefined, tr: false }]) {
      expect(editorRowShown(row, { check: 'all', trOnly: false }, true)).toBe(true);
    }
  });

  it('«🧾 Tax refund» alone keeps the marked rows, lots and crates alike', () => {
    expect(editorRowShown(marked, { check: 'all', trOnly: true }, true)).toBe(true);
    expect(editorRowShown(asked, { check: 'all', trOnly: true }, true)).toBe(true);
    expect(editorRowShown(plain, { check: 'all', trOnly: true }, true)).toBe(false);
  });

  it('both filters on: a row must pass BOTH', () => {
    expect(editorRowShown(marked, { check: 'ha', trOnly: true }, true)).toBe(true);
    expect(editorRowShown(asked, { check: 'ha', trOnly: true }, true)).toBe(false);
    expect(editorRowShown(plain, { check: 'ha', trOnly: true }, true)).toBe(false);
    expect(editorRowShown(asked, { check: 'yoq', trOnly: true }, true)).toBe(true);
    // The check alone still behaves as it did.
    expect(editorRowShown(plain, { check: 'ha', trOnly: false }, true)).toBe(true);
  });

  it('a hidden pick is counted whenever ANY filter narrows the list — the mark’s too', () => {
    expect(filterActive({ check: 'all', trOnly: false })).toBe(false);
    expect(filterActive({ check: 'all', trOnly: true })).toBe(true);
    expect(filterActive({ check: 'ha', trOnly: false })).toBe(true);
    expect(filterActive({ check: 'yoq', trOnly: true })).toBe(true);
  });
});
