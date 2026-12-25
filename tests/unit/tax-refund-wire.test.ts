import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * «🧾 Tax refund» — where the mark is wired into screens it does not own
 * (0153, docs/TAX-REFUND-BITIMSIZ.md §J2-§J4, §J11).
 *
 * Source-shape on purpose: each of these is a PLACE or an ORDER in somebody
 * else's file, both versions «work», and the wrong one is silent — a cell that
 * slides the VED's «Bitim | Zavod reysi» row out of line, a chip drawn twice
 * for one reader, a 🔍 press that drops the filter, a statement that is a 42803
 * the day it meets a grouped reader. The behaviour itself is proven against
 * the database in tax-refund-screens.integration.test.ts. Comments stripped
 * first (#725): a sentence explaining a rule must not satisfy it.
 */
const root = path.resolve(__dirname, '../..');
const strip = (source: string) =>
  source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
const code = (file: string) => strip(readFileSync(path.join(root, file), 'utf8'));

describe('the prixod card (§J3)', () => {
  const page = code('src/app/(protected)/receipts/[id]/page.tsx');

  it('the cell is drawn for exactly the door’s holders, behind the probe', () => {
    expect(page).toMatch(/const trOn = await taxRefundReady\(\);/);
    expect(page).toMatch(
      /const showTaxRefundRow =\s*trOn &&\s*mayMarkTaxRefund\(actor, \{ \.\.\.refileFacts, status: receipt\.status, voided: receipt\.voidedAt !== null \}\);/,
    );
    expect(page).toContain('const tiesRight = showLoadRow || showPickupRow || showTaxRefundRow || showClientInvoiceRow;');
  });

  it('the cell closes the RIGHT stack — after «Yuk turi» and «Zavod reysi», with only its own stage (0168) under it', () => {
    const right = page.slice(page.indexOf('{tiesRight && ('));
    const stack = right.slice(0, right.indexOf('</section>'));
    const load = stack.indexOf('<LoadModeBlock');
    const pickup = stack.indexOf('data-testid="receipt-pickup"');
    const cell = stack.indexOf('<TaxRefundBlock');
    expect(load).toBeGreaterThan(-1);
    expect(pickup).toBeGreaterThan(load);
    expect(cell).toBeGreaterThan(pickup);
    expect(stack.slice(cell)).toMatch(/^<TaxRefundBlock[\s\S]*?\/>\s*\)\}\s*\{track && \(\s*<section [^>]*data-testid="receipt-tax-refund-track">/);
    // Nothing of the stack after the stage: its control, its provider, then the closes.
    const whole = right.slice(right.indexOf('{track && ('));
    expect(whole).toMatch(/<\/TrackOptionsProvider>\s*<\/section>\s*\)\}\s*<\/div>\s*\)\}\s*<\/section>/);
    // …and it is never in the LEFT stack.
    const left = page.slice(page.indexOf('{tiesLeft && ('), page.indexOf('{tiesRight && ('));
    expect(left).not.toContain('TaxRefundBlock');
  });

  it('everybody else reads ONE header chip beside the FTL chip — never both the chip and the cell', () => {
    const header = page.slice(page.indexOf('data-testid="receipt-ftl-chip"'), page.indexOf('data-testid="receipt-summary"'));
    expect(header).toContain(
      '{!showTaxRefundRow && taxRefunded && <TaxRefundChip label={tr(\'chip\')} testId="receipt-tr-chip" />}',
    );
  });

  it('the papers warning and the untick’s trucks are read only for a cell that is drawn', () => {
    expect(page).toMatch(/const trPapers = showTaxRefundRow \|\| canMarkClientInvoice\s*\?\s*\(await trucksWithPapersSent\(id\)\)/);
    // Since 2026-12-10 the trucks come back with their plates and are printed
    // through `truckName` — still read only for a drawn cell.
    expect(page).toMatch(/const trLeaving = showTaxRefundRow\s*\?\s*\(await chinaTrucksLoadingReceipt\(id\)\)/);
  });
});

describe('the writer’s order (§J1, §J3, #1585, #714)', () => {
  const writer = code('src/modules/wms/receipts/tax-refund.ts');
  const body = writer.slice(writer.indexOf('export async function setTaxRefund('), writer.indexOf('export async function taxRefundReceiptsAmong('));

  it('the probe, then the facts and the door — all before the transaction', () => {
    const probe = body.indexOf('await taxRefundReady()');
    const facts = body.indexOf('await receiptRefileFacts(receiptId)');
    const door = body.indexOf('mayMarkTaxRefund(ctx.actor, facts)');
    const tx = body.indexOf('db.transaction(');
    expect(probe).toBeGreaterThan(-1);
    expect(facts).toBeGreaterThan(probe);
    expect(door).toBeGreaterThan(facts);
    expect(tx).toBeGreaterThan(door);
  });

  it('the prixod row FOR SHARE, raw and ALONE — no join in the locking statement', () => {
    const lock = body.slice(body.indexOf('SELECT status'), body.indexOf('FOR SHARE') + 'FOR SHARE'.length);
    expect(lock).toContain('FROM receipts WHERE id =');
    expect(lock).not.toMatch(/JOIN/i);
  });

  it('the after-papers message goes AFTER the commit, only on a change, in its own catch', () => {
    const tx = body.indexOf('db.transaction(');
    const close = body.indexOf('  });', tx);
    const send = body.indexOf('await notifyTaxRefundAfterPapers(');
    expect(send).toBeGreaterThan(close);
    expect(body.slice(close, send)).toMatch(/if \(changed\) \{\s*try \{\s*$/);
  });
});

describe('the loading snapshot carries ONE top-level list — never a field per carton (§J4, round 110)', () => {
  const route = code('src/app/api/batches/[id]/planned/route.ts');
  it('a list of lot ids beside the snapshot, absent one migration behind', () => {
    expect(route).toContain('...(taxRefundLots ? { taxRefundLots } : {}),');
    const select = route.slice(route.indexOf('const memberBoxes = await db'), route.indexOf('.from(boxes)'));
    expect(select).not.toMatch(/taxRefund/);
  });
});

describe('every grouped reader names `receipt_lots.receipt_id`, never `receipts.id` (§J2, 42803; #128)', () => {
  const files = [
    'src/modules/wms/planning/stock.ts',
    'src/modules/wms/planning/plan-lines.ts',
    'src/modules/wms/inventory/stock-filter.ts',
    'src/app/api/batches/[id]/planned/route.ts',
  ];
  for (const file of files) {
    it(file, () => {
      const source = code(file);
      const calls = [...source.matchAll(/taxRefundSql\(sql`([^`]*)`\)/g)].map((m) => m[1]);
      expect(calls.length, 'no call found — the fence would be green on nothing').toBeGreaterThan(0);
      for (const arg of calls) {
        expect(arg).toMatch(/^(receipt_lots|tl)\.receipt_id$/);
        // A drizzle column renders BARE in a single-table select, and a bare
        // `receipt_id` inside the sentence's subquery binds to its own table.
        expect(arg).not.toContain('${');
      }
    });
  }
});

describe('the mark never reaches a customer or the AI sotuvchi (§J11)', () => {
  const places = [
    'src/modules/wms/client-cabinet',
    'src/app/(cabinet)',
    'src/app/api/cabinet',
    'src/modules/wms/notices',
    'src/modules/wms/agent',
    'src/modules/platform/telegram/client-cabinet.ts',
    'src/modules/platform/telegram/client-labels.ts',
  ];
  const walk = (at: string): string[] => {
    const full = path.join(root, at);
    if (statSync(full).isFile()) return [at];
    return readdirSync(full).flatMap((name) => walk(path.join(at, name)));
  };
  it('no file there names the mark', () => {
    const seen = places.flatMap(walk).filter((file) => /\.(ts|tsx)$/.test(file));
    expect(seen.length).toBeGreaterThan(20);
    for (const file of seen) {
      expect(readFileSync(path.join(root, file), 'utf8'), file).not.toMatch(/taxRefund|tax_refund|tax-refund/i);
    }
  });
});
