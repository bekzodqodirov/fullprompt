import { globSync, readFileSync } from 'node:fs';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { lotCompositionLines } from '@/modules/platform/db/schema';

/**
 * Lot tarkibi's readers, as a shape (docs/LOT-TARKIBI.md §9, §11.1).
 *
 * THE RULE: the lot keeps its body. Only the customs papers, the agent file,
 * the Bojxona tab, the price history and the receipt card's own editor learn
 * that a lot has a composition — nobody knows which carton is which (the
 * owner's 2c) and the warehouse does no re-stickering (his 6), so a label,
 * a scan, a plan, the stock table, the cabinet or a push that printed
 * «Мышь» about a carton would be printing a guess.
 *
 * REVERSED FOR THE NAME, 2026-11-10 (docs/TARKIB-TUZATISH.md §3, the owner's
 * items 3-4): the Russian name every screen SHOWS now follows the tarkib —
 * «Мышь», or «Клавиатура +2». It is still not a guess about a carton: the
 * label says what the LOT holds, and the cartons, the letter, the sticker,
 * the Chinese name and the stored Russian name do not move. So the rule this
 * fence holds is narrower and sharper than before: display readers import
 * ONE module, `receipts/lot-name.ts` (in MUST below), and nothing else may
 * name the composition tables or import the composition modules — a stock
 * row, a plan or a push that read the LINES itself could print pieces,
 * cartons or a TNVED code of a carton nobody can tell apart.
 *
 * Two lists, because «EXACTLY the taught list» failed on day one (the judge's
 * R2: the labels, the audit fields and the uploader name none of the tokens)
 * and a builder would have loosened it to a subset check that also passes
 * when the scan finds nothing. ALLOWED is every file that MAY name the
 * tables or import the modules; MUST is the files that have to — a scan
 * that finds nothing is red.
 */

const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (path: string) => stripComments(readFileSync(path, 'utf8'));

const TOKENS = [
  'lotCompositions',
  'lotCompositionLines',
  'batchSentCompositions',
  'lot_compositions',
  'lot_composition_lines',
  'batch_sent_compositions',
  'lot-composition',
  'composition-math',
];
const MODULES = ['src/modules/wms/receipts/lot-composition.ts', 'src/modules/wms/receipts/composition-math.ts'];

const MUST = [
  'src/modules/platform/db/schema/wms.ts',
  ...MODULES,
  // The shown name (items 3-4): the one module display readers import.
  'src/modules/wms/receipts/lot-name.ts',
  // The invoice's rows as data (item 6): it merges by the composition's own name key.
  'src/modules/wms/documents/invoice-rows.ts',
  'src/modules/wms/documents/composition-cells.ts',
  'src/modules/wms/documents/ved-xlsx.ts',
  'src/modules/wms/documents/packing-photos-xlsx.ts',
  'src/modules/wms/documents/agent-xlsx.ts',
  'src/modules/wms/tnved/batch-lots.ts',
  'src/modules/wms/tnved/service.ts',
  'src/modules/wms/finance/price-history.ts',
  'src/app/(protected)/receipts/[id]/page.tsx',
  'src/app/(protected)/receipts/[id]/composition-panel.tsx',
  'src/app/(protected)/receipts/[id]/composition-actions.ts',
  'src/app/(protected)/batches/[id]/tnved/page.tsx',
  'src/app/(protected)/batches/[id]/tnved/actions.ts',
  'src/app/(protected)/batches/batch-actions-server.ts',
  // «🧮 Hisoblatishga yuborish» (0153, docs/TAX-REFUND-BITIMSIZ.md §J9): the goods the VED prices ARE the tarkib —
  // a lot whose paper says mice and keyboards is two goods to a customs calculation. The ONE composition reader of
  // the send: a STANDING tarkib's lines (name, pieces, the line's code — never its kg/m³, shares of the brutto), a
  // stale one named stale. The page and the action read it and name no composition token themselves.
  'src/modules/wms/receipts/calc-send.ts',
  // The Chinese name of each line (0155, docs/TARKIB-XITOYCHA.md §1): the one writer of three SQL-only columns.
  'src/modules/wms/receipts/tarkib-zh.ts',
];
const ALLOWED = new Set([
  ...MUST,
  'src/app/(protected)/receipts/[id]/lot-edit-form.tsx',
  // Whose turn a prixod is (0180): counts the lots with no tarkib and the lines with no code, reads no content.
  'src/modules/wms/receipts/questions.ts',
  // The papers a prixod needs (0181): the codes and names of its lines, to say which rule asks for what.
  'src/modules/wms/docrules/receipt.ts',
  // The day's ledger (0184): WHO saved a tarkib, never what is in it. The door's predicate and its switch (part 6).
  'src/modules/wms/receipts/work-ledger.ts',
  'src/modules/wms/receipts/gate.ts',
  'src/app/(protected)/batches/[id]/tnved/tnved-editor.tsx',
  // The editor's own pure half (its row, the row's key, the re-seed and the
  // walk's decisions — 2026-11-10): the same audience as the editor, and it
  // asks only `nameKey`, to tell two tarkib lines of one name apart.
  'src/app/(protected)/batches/[id]/tnved/editor-state.ts',
  // «Yuk ma'lumoti tekshirildi» (0123, the owner's 3a): a lot tarkibi that
  // still STANDS counts as ✅ «hujjat bo'yicha». The sentence reads only the
  // composition's totals (whether it stands — `isStale`'s three terms), never
  // a line's name, pieces or code, so the stock and plan screens that ask it
  // still learn nothing about the contents (docs/YUK-TEKSHIRUV.md §8).
  'src/modules/wms/receipts/lot-check-sql.ts',
  // …and its readiness probe asks only whether the tables EXIST (#472), so a
  // server without 0122/0123 runs the lists in their old shape.
  'src/modules/wms/receipts/lot-check-ready.ts',
  // The client's own ✅/❌ in Telegram (0144, docs/TARKIB-TAKLIFLAR.md §4 — the
  // owner's «tarkibni mijozning o'zi tasdiqlasin»): the ONE customer message
  // that prints a tarkib's goods — names and pieces, never cartons, kg or a
  // code — because that question IS the tarkib. The recorded exception to
  // «a push learns nothing of the contents»: nothing under `wms/notices/` or
  // `wms/client-cabinet/` names a composition token for it — the send half
  // takes the lines from `clientAskFacts`' answer.
  'src/modules/wms/receipts/client-confirm.ts',
  // «🤖 Fayldan to'ldirish» (docs/TARKIB-TAKLIFLAR.md §3 — the owner's
  // «tarkibni mijozning fayli yoki rasmidan AI o'qib to'ldirsin»): it fills
  // the tarkib EDITOR's draft and stops — the composition tables are neither
  // read nor written by it; «Saqlash» stays the one writer. The pure half
  // turns what the model transcribed into the editor's own cells with the
  // editor's own parsers (`composition-math` — scales, `toUnits`, `nameKey`)…
  'src/modules/wms/receipts/tarkib-proposal.ts',
  // …the reading asks the SAVE's own door before it spends anything
  // (`compositionDoor`, `isPaperDocument`), and names no table…
  'src/modules/wms/receipts/tarkib-read.ts',
  // …and the dialog applies the ticked rows with the same arithmetic.
  'src/app/(protected)/receipts/[id]/tarkib-read-dialog.tsx',
  // A good's own picture (0175, docs/FURA-INVOYSI.md): the tarkib's own door and a good's name key, no table of it…
  'src/modules/wms/receipts/tarkib-photos.ts',
  // …and the edited invoice, which finds that picture by the same key.
  'src/modules/wms/documents/invoice-draft-service.ts',
]);

/**
 * The readers that may not name the tables or the modules — redundant with
 * ALLOWED, but a failure here names the rule. They show the tarkib's NAME
 * through `lot-name.ts` and learn nothing else about the contents.
 */
const DENY = [
  'src/modules/wms/labels/sheet.ts',
  'src/modules/wms/scanning/',
  'src/modules/wms/planning/',
  'src/modules/wms/inventory/',
  'src/modules/wms/crates/',
  'src/modules/wms/client-cabinet/',
  'src/modules/wms/notices/',
  'src/modules/wms/bot/',
  'src/modules/wms/search/',
  'src/modules/platform/broadcast/',
  'src/modules/wms/documents/manifest-xlsx.ts',
  'src/modules/wms/documents/handover-act.ts',
  'src/modules/wms/costing/',
  'src/modules/wms/finance/pricing-view.ts',
  'src/modules/wms/finance/unpriced.ts',
  'src/modules/platform/ai/',
];

const files = globSync('src/**/*.{ts,tsx}');
const naming = files.filter((path) => MODULES.includes(path) || TOKENS.some((t) => read(path).includes(t)));

/** The text of `function NAME(` up to the next top-level declaration. */
function fn(source: string, name: string): string {
  const at = source.search(new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\b`));
  expect(at, `function ${name} not found`).toBeGreaterThan(-1);
  const rest = source.slice(at + 1);
  const next = rest.search(/\n(export |async function |function |const |interface |type |class )/);
  return next === -1 ? source.slice(at) : source.slice(at, at + 1 + next);
}

describe('who learns that a lot has a composition', () => {
  it('only the ALLOWED files name the tables or import the modules', () => {
    const outside = naming.filter((path) => !ALLOWED.has(path));
    expect(outside, 'a reader outside docs/LOT-TARKIBI.md §9 learned the composition').toEqual([]);
  });

  it('…and every file that must, does — a scan that finds nothing is red', () => {
    for (const path of MUST) expect(naming, path).toContain(path);
  });

  it('the named deny list: labels, scans, plans, stock, crates, the cabinet, pushes, the bot, money, the AI', () => {
    const leaks = naming.filter((path) => DENY.some((deny) => path.startsWith(deny)));
    expect(leaks).toEqual([]);
  });
});

describe('the rules the shape can hold', () => {
  it('3. the writer never reaches the TNVED memory', () => {
    const src = read('src/modules/wms/receipts/lot-composition.ts');
    expect(src).not.toMatch(/\bsaveTnved\b/);
    expect(src).not.toMatch(/tnvedAssignments|tnved_assignments/);
  });

  it('4. the invoice prints a composed lot through paperLines, never the memory’s code; places come from the parts', () => {
    const src = read('src/modules/wms/documents/ved-xlsx.ts');
    // The walk over the lots lives in `invoiceSourceRows` since the sheet is
    // written from positions (2026-11-10) — the rule moved with it.
    const invoice = fn(src, 'invoiceSourceRows');
    const from = invoice.indexOf('if (comp) {');
    const to = invoice.indexOf('continue;', from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const branch = invoice.slice(from, to);
    expect(branch).toContain('paperLines(');
    expect(branch).not.toContain('tnvedFor(');
    expect(branch).not.toContain('tnved.get(');
    expect(fn(src, 'invoicePlaces')).toContain('invoicePlaceParts(');
    // …and the sheet is written from that ONE list through the row model:
    // the builder itself walks no lot and reads no memory.
    const sheet = fn(src, 'buildInvoiceXlsx');
    expect(sheet).toContain('invoiceSourceRows(');
    expect(sheet).toContain('invoiceModel(');
    expect(sheet).not.toContain('tnvedFor(');
    expect(sheet).not.toContain('paperLines(');
  });

  it('5. the price history counts kinds in their own CTE, never inside `load` (#432)', () => {
    const src = read('src/modules/wms/finance/price-history.ts');
    const from = src.indexOf('load AS (');
    const to = src.indexOf('),', from);
    expect(from).toBeGreaterThan(-1);
    expect(src.slice(from, to)).not.toContain('lot_composition_lines');
    const kinds = src.indexOf('kinds AS (');
    expect(kinds).toBeGreaterThan(-1);
    expect(src.slice(kinds, src.indexOf('),', kinds))).toContain('lot_composition_lines');
  });

  it('6. the TNVED editor keys every row by rowKey, never by its lot', () => {
    const src = read('src/app/(protected)/batches/[id]/tnved/tnved-editor.tsx');
    expect(src).not.toMatch(/r\.lotId === lotId/);
    expect(src).toContain('rowKey(');
    expect(src).toMatch(/!r\.line/);
  });

  it('7. the copy is ONE INSERT … SELECT … RETURNING with the positions; the tick takes the truck doors’ lock order first', () => {
    const service = read('src/modules/wms/receipts/lot-composition.ts');
    const copy = fn(service, 'copyCompositionsInTx');
    expect(copy.match(/\.execute\(/g) ?? []).toHaveLength(1);
    expect(copy).toMatch(/INSERT INTO batch_sent_compositions[\s\S]*segments[\s\S]*SELECT[\s\S]*RETURNING lot_id, rev, segments/);
    const freeze = fn(service, 'freezeCompositionsInTx');
    expect(freeze.indexOf('truckPositions(')).toBeGreaterThan(-1);
    expect(freeze.indexOf('copyCompositionsInTx(')).toBeGreaterThan(freeze.indexOf('truckPositions('));
    // The review's deadlock: count-load's advisory lock, then the truck row,
    // and only then the copy (whose FK checks key-share the lots) — the order
    // count-load (advisory → lot → truck) and the unload doors (truck → lot)
    // both meet as a wait, never as a cycle.
    const locks = fn(service, 'lockTruckForTickInTx');
    const advisory = locks.indexOf('lockTruckLoading(tx, batchId)');
    expect(advisory).toBeGreaterThan(-1);
    expect(locks.indexOf('FOR NO KEY UPDATE')).toBeGreaterThan(advisory);
    const action = fn(read('src/app/(protected)/batches/batch-actions-server.ts'), 'setSentToAgentAction');
    const truckRow = action.indexOf('lockTruckForTickInTx(tx, batchId)');
    const copied = action.indexOf('freezeCompositionsInTx(');
    const update = action.indexOf('.update(batches)');
    expect(truckRow).toBeGreaterThan(-1);
    expect(copied).toBeGreaterThan(truckRow);
    expect(update).toBeGreaterThan(copied);
    expect(action).toContain('paperStamp(frozen) !== postedStamp');
    // A wait that runs out and a half-applied deploy are sentences, not the error page.
    expect(action).toContain('isBusyError(err)');
    expect(action).toContain('isServerBehind(err)');
  });

  it('7b. the frozen-truck lists read the copy, never `sent_to_agent_at`', () => {
    for (const path of ['src/app/(protected)/receipts/[id]/page.tsx', 'src/app/(protected)/receipts/[id]/composition-actions.ts']) {
      const src = read(path);
      expect(src, path).toContain('truck.frozen');
      expect(src, path).not.toMatch(/sentAt/);
    }
  });

  it('9. the save day is Tashkent’s, and the panel’s two quiet refusals speak', () => {
    const page = read('src/app/(protected)/receipts/[id]/page.tsx');
    expect(page).toContain('savedDay: tashkentDay(c.savedAt)');
    const panel = read('src/app/(protected)/receipts/[id]/composition-panel.tsx');
    expect(panel).not.toMatch(/savedAt\.slice\(/);
    // The voided prixod's clear and a document's ✕ set a refusal on a failed answer.
    expect(panel).toContain('else setClearRefusal(res)');
    expect(fn(panel, 'removeDocument')).toContain("setRefusal({ error: code === 'in_use' ? 'in_use' : 'remove_failed' })");
  });

  it('8. compositionsFor defaults its handle to db (the tx-pool fence’s seed shape) and issues ONE statement', () => {
    const body = fn(read('src/modules/wms/receipts/lot-composition.ts'), 'compositionsFor');
    expect(body).toMatch(/exec: Db \| Tx = db/);
    expect(body.match(/\.execute\(/g) ?? []).toHaveLength(1);
  });
});

/**
 * The owner's answers of 2026-10-01 — «1a 2a 3a», i.e. «keep it as it is» —
 * and his REVERSAL of 1a on 2026-10-27 («tarkib 1 qatorlik bolsa ham ruxsat
 * berish hozir kamida 2 ta majburiy bolib qolgan», docs/UCH-BAND.md §4). What
 * the rounds shipped is now what he chose, so the parts nothing else holds
 * are pinned here (the invoice's «шт»/«кг» rule is pinned in
 * composition-cells.test.ts and through the real builders in
 * lot-composition.integration.test.ts).
 */
describe('the owner’s answers of 2026-10-01 (1a 2a 3a) and the 1a reversal of 2026-10-27', () => {
  it('1a reversed: ONE line is a tarkib, and no sentence sends the VED to the logist for a one-good lot', async () => {
    const math = await import('@/modules/wms/receipts/composition-math');
    expect(math.MIN_LINES).toBe(1);
    // The readers' torn-header guard is its OWN constant and never 0: a
    // header with no lines must still read as no composition, or the lot
    // vanishes from a customs paper.
    expect(math.MIN_STORED_LINES).toBeGreaterThanOrEqual(1);
    expect(read('src/modules/wms/receipts/lot-composition.ts')).not.toMatch(/\bMIN_LINES\b/);
    const word: Record<string, RegExp> = { uz: /logist/, ru: /логист/, en: /logist/i, 'zh-CN': /物流员/ };
    for (const [locale, who] of Object.entries(word)) {
      const bundle = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as {
        tarkib: { errors: { lines_count: string } };
        lotCheck: { otherAnswersAskLogist: string };
      };
      expect(bundle.tarkib.errors.lines_count, locale).not.toMatch(who);
      // «Other goods»: the VED writes a one-line 🧩 — the papers AND the lists
      // print that name since 2026-11-10 (docs/TARKIB-TUZATISH.md §3); what is
      // still the logist's is the name on the sticker and the Chinese name.
      expect(bundle.lotCheck.otherAnswersAskLogist, locale).toMatch(/🧩/);
      expect(bundle.lotCheck.otherAnswersAskLogist, locale).toMatch(who);
    }
    const panel = read('src/app/(protected)/receipts/[id]/composition-panel.tsx');
    expect(panel).toContain("useTranslations('tarkib')");
    expect(panel).toMatch(/case 'lines_count':\s*return t\('errors\.lines_count'\);/);
    // The editor opens with ONE row (it opened with two).
    expect(panel).toContain("lines: [{ ...EMPTY_LINE }], doc: null");
  });

  it('1a. the lot form’s door is `receipts.edit` AT the prixod’s warehouse, asked BEFORE editLot — the VED holds neither', () => {
    const action = fn(read('src/app/(protected)/receipts/[id]/edit-actions.ts'), 'editLotAction');
    const door = action.indexOf("authorize('receipts.edit', { warehouseId: receipt.warehouseId })");
    const write = action.indexOf('await editLot(');
    expect(door).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(door);
    // One door only: no second `authorize(` that could widen it.
    expect(action.match(/\bauthorize\(/g) ?? []).toHaveLength(1);
  });

  it('2a. a composition line is the VED’s own words — the machine’s Chinese name (0155) is SQL-only, never a declared column', () => {
    const columns = getTableColumns(lotCompositionLines);
    expect(Object.keys(columns)).toEqual(['id', 'lotId', 'seq', 'name', 'pieces', 'cartons', 'weightKg', 'volumeM3', 'tnvedCode']);
    expect(Object.values(columns).map((c) => c.name)).toEqual([
      'id',
      'lot_id',
      'seq',
      'name',
      'pieces',
      'cartons',
      'weight_kg',
      'volume_m3',
      'tnved_code',
    ]);
  });
});
