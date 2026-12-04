import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The phone round (his B1 a … B6 a + 21b) and 0125's one-chain rule — as
 * SOURCE SHAPE, because none of it is visible to a behavioural test this
 * suite can run: a thrown server action only exists on a broken network, the
 * phone's cards are `md:hidden` markup that is in the DOM at 1280 too, and
 * «the four sites ask one function» is a property of the code rather than of
 * any one screen.
 *
 * Comments are stripped first (#725): a rule that trips on the sentence
 * explaining it is a rule that gets deleted.
 */
const strip = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
const read = (path: string) => strip(readFileSync(path, 'utf8'));
const WS = read('src/app/(protected)/hisoblash/[id]/calc-workspace.tsx');
const TABLE = read('src/app/(protected)/hisoblash/[id]/items-table.tsx');
const SHEET = read('src/app/(protected)/hisoblash/[id]/row-sheet.tsx');
const PHONE = read('src/app/(protected)/hisoblash/[id]/phone-blocks.tsx');
const ROW_DRAFT = read('src/modules/wms/calc/row-draft.ts');
const DICT = read('src/app/(protected)/hisoblash/lugatlar/dict-forms.tsx');
const SW = read('src/app/sw.ts');
const BANNER = read('src/components/update-banner.tsx');

/** A top-level `const` inside ItemsTable, up to the next one. */
function constBody(name: string): string {
  const at = TABLE.indexOf(`\n  const ${name} =`);
  expect(at, name).toBeGreaterThan(-1);
  const next = TABLE.indexOf('\n  const ', at + 10);
  return TABLE.slice(at, next === -1 ? undefined : next);
}

describe('a thrown action is a sentence, never the error page', () => {
  it('act() wraps the work in try/catch and says save_failed', () => {
    const at = WS.indexOf('const act =');
    expect(at).toBeGreaterThan(-1);
    const body = WS.slice(at, WS.indexOf(';\n\n', at) + 1);
    expect(body).toContain('try {');
    expect(body).toMatch(/catch\s*\{\s*setError\('save_failed'\)/);
    // …and after a deploy, the right sentence (D9).
    expect(body).toContain('isBuildStale()');
  });

  it('the one sender asks whether the build is stale after a throw, and writes no error itself', () => {
    const send = constBody('send');
    expect(send).toContain("(await isBuildStale()) ? 'stale_build' : 'save_failed'");
    // `send` RETURNS the state: the grid's save writes the grid's error line,
    // the sheet writes its own — a sheet press must not paint the desktop's.
    expect(send).not.toContain('setTableError(');
  });
});

describe('the phone ✅ waits on unsaved cells, as the desktop one does', () => {
  it('the confirm button renders only when nothing is unsaved or waiting to be restored', () => {
    const at = PHONE.indexOf('data-testid="calc-phone-confirm"');
    expect(at).toBeGreaterThan(-1);
    const before = PHONE.slice(Math.max(0, at - 1200), at);
    expect(before).toContain('gateCount > 0 ?');
    expect(before).toContain('data-testid="calc-phone-save-first"');
  });

  it('the gate counts the restorable rows too, and feeds the seal', () => {
    // Re-anchored deliberately (2026-10-09, judge UX7): a row still stored
    // the OLD way («120» under «m2») moves on the next Saqlash, so it waits
    // on the press like a draft.
    // And once more (review fix-review): a grouped row the save RE-HOMES is
    // already priced by the bar in its new block, so it waits on the press
    // too, and keeps that press live as a sweep does.
    expect(TABLE).toMatch(
      /const gateCount = dirtyCount \+ \(restore \? restorableCount\(restore\) : 0\) \+ pendingMoves \+ rehomes;/,
    );
    expect(TABLE).toMatch(/const sweepable = workspace\.ungrouped\.filter\([^\n]*\)\.length \+ rehomes;/);
    expect(TABLE).toMatch(/drafts\[i\.id\]\?\.tnvedCode === undefined && rehomeCodeOf\(i, groupById\) !== null/);
    expect(TABLE).toContain('useEffect(() => onDirty(gateCount), [gateCount, onDirty]);');
  });
});

describe('new rows carry the id their screen minted', () => {
  it('the ghost row and the paste both post a clientId', () => {
    expect(TABLE).toContain('clientId: row.clientId');
    expect(TABLE).toMatch(/clientId: ids\[i\]/);
    // emptyRow moved to row-draft.ts with its id.
    const at = ROW_DRAFT.indexOf('export const emptyRow');
    expect(at).toBeGreaterThan(-1);
    expect(ROW_DRAFT.slice(at, ROW_DRAFT.indexOf('});', at))).toContain('clientId: mintClientId()');
  });
});

describe('ONE chain for the unit on screen (#886, #171)', () => {
  it('the old per-group law helpers are gone from the grid', () => {
    expect(TABLE).not.toContain('requiredUnitOf');
    expect(TABLE).not.toContain('EXT_UNITS');
    // No hand-written basis list left in the grid either.
    expect(TABLE).not.toMatch(/\['unit', 'kg'/);
  });

  it('the row, the live engine item, the builder and the self-clean all ask screenRowOf', () => {
    const uses = TABLE.match(/screenRowOf\(item, /g) ?? [];
    // serverValueOf (measure + basis), liveItem, buildEdit, ItemRowBlock.
    expect(uses.length).toBeGreaterThanOrEqual(5);
    const live = TABLE.slice(
      TABLE.indexOf('const liveItem'),
      TABLE.indexOf('const liveCustomsByGroup'),
    );
    expect(live).toContain('screenRowOf(item');
    expect(live).toContain('volumeM3: numOf(d?.volumeM3');
    const build = constBody('buildEdit');
    expect(build).toContain('screenRowOf(item, d,');
    // The unit a baza edit posts is ONE rule (screen-row.ts), unit-tested in
    // calc-screen-row.test.ts — a touched unit, a cleared price, a stored one.
    expect(build).toContain('edit.bazaBasis = postedBasis(d.bazaBasis, v === null, item);');
  });

  it('the grid’s save and the sheet’s press both build through buildEdit (one chain, two presses)', () => {
    expect(constBody('save')).toContain('buildEdit(');
    expect(constBody('saveSheetRow')).toContain('buildEdit(');
    expect(constBody('saveSheetRow')).toContain('buildAdd(');
  });

  it('the 📥 statistics marker asks the same chain on both shapes (his C, #1299)', () => {
    // Desktop: the ⋯ fold is handed the row's ONE answer, never `draft ??
    // stored` — null on an untouched «avto» row whose select shows the law's.
    expect(TABLE).toContain('screenBasis={screen.basis}');
    // Phone: the sheet's 📥 builds its marker from the same resolver.
    const door = constBody('openPickerFromSheet');
    expect(door).toContain('screenRowOf(item, d,');
    expect(door).toContain('screen.basis');
  });

  it('the desktop footer’s A1 chip reads the LIVE rows its baza reads (review units-r2-2)', () => {
    const memo = TABLE.slice(
      TABLE.indexOf('const liveBasisNotLawByGroup'),
      TABLE.indexOf('const liveTotals'),
    );
    // Over the DRAFTED membership since P3.8 (MR-22) — the rows the save
    // will put in this block, which is what the footer's figure prices.
    expect(memo).toContain('basisNotLaw(g.dutyUnit, liveMembersOf(g).map((i) => liveItem(i)))');
    const footer = TABLE.slice(TABLE.indexOf('function BlockFooter'));
    expect(footer).toContain('{liveBasisNotLaw && group.dutyUnit ? (');
    expect(footer).not.toContain("group.warnings.includes('basis_not_law')");
  });
});

describe('the phone renders the SAME state — never the desktop grid’s markup (m9zp reads it strictly)', () => {
  const FORBIDDEN_TESTIDS = [
    'calc-row',
    'calc-baza',
    'calc-basis',
    'calc-measure',
    'calc-save-table',
    'calc-add-row',
  ];
  const FORBIDDEN_PREFIXES = ['calc-group-', 'calc-item-', 'calc-new-'];

  it.each([
    ['row-sheet.tsx', SHEET],
    ['phone-blocks.tsx', PHONE],
  ])(
    '%s carries no grid cell, no grid testid, no 14 px input and no AI or bulk door',
    (_name, source) => {
      expect(source).not.toContain('data-cell=');
      expect(source).not.toContain('data-row=');
      // An attribute, a `testId=` prop, AND a quoted `calc-…` literal — the
      // sheet maps its fields to their testids in an object, which an
      // attribute-only read would never see.
      const testids = [
        ...[...source.matchAll(/(?:data-testid|testId)="([^"]+)"/g)].map((m) => m[1]!),
        ...[...source.matchAll(/'(calc-[a-z0-9-]+)'/g)].map((m) => m[1]!),
      ];
      expect(testids.length).toBeGreaterThan(3);
      for (const id of testids) {
        expect(FORBIDDEN_TESTIDS, id).not.toContain(id);
        for (const prefix of FORBIDDEN_PREFIXES) expect(id.startsWith(prefix), id).toBe(false);
      }
      expect(source).not.toMatch(/\binput-cell\b|\binput-sm\b/);
      // His B1/B3: rates are phase 2, no ✨, no mass pull on the phone.
      expect(source).not.toMatch(/proposeAction|pullBazasAction|setRatesAction/);
    },
  );

  it('ONE sheet, mounted once and toggled (#684)', () => {
    expect(SHEET.match(/<Overlay\b/g) ?? []).toHaveLength(1);
    const at = TABLE.indexOf('<RowSheet');
    expect(at).toBeGreaterThan(-1);
    const tag = TABLE.slice(at, TABLE.indexOf('/>', at));
    expect(tag).toContain('open=');
    // Never behind a conditional — an Overlay that mounts already open
    // closes itself the frame it appears.
    const before = TABLE.slice(Math.max(0, at - 40), at);
    expect(before).not.toMatch(/\?\s*\($|&&\s*\($|\?\s*$|&&\s*$/);
  });
});

describe('B2 a: the sheet posts ONE row', () => {
  it('saveSheetRow sends a single built edit or a single built add, never the whole table', () => {
    const body = constBody('saveSheetRow');
    expect(body).toContain('send([edit], [],');
    expect(body).toContain('send([], [built.add],');
    expect(body).not.toMatch(/\bsave\(\)/);
    // The one edit is the built one, with at most the expectation beside it.
    expect(body).toMatch(/const edit: TableItemEdit = acknowledged \? built\.edit : \{ \.\.\.built\.edit, expect: expectFor\(item, d\) \};/);
  });

  it('the sheet’s figure merges only the row it saves (#886, D14)', () => {
    const figure = constBody('sheetFigure');
    expect(figure).toContain('liveItem(i, i.id ===');
    expect(figure).not.toContain('liveCustomsByGroup');
  });
});

describe('B4 a: ONE number reader on every cell and on the dictionary’s baza', () => {
  it('parseCell is gone from the table and the phone', () => {
    for (const source of [TABLE, SHEET, PHONE]) expect(source).not.toContain('parseCell');
    // The one comma reader left in the grid is the rates fold's (phase 2).
    expect(TABLE.match(/\.replace\(',', '\.'\)/g) ?? []).toHaveLength(1);
  });

  it('the dictionary baza form asks readNumberCell, not a comma swap', () => {
    const at = DICT.indexOf('data-testid="baza-save"');
    expect(at).toBeGreaterThan(-1);
    const next = DICT.indexOf('data-testid=', at + 25);
    const press = DICT.slice(at, next);
    expect(press).toContain('readNumberCell(amount)');
    expect(press).not.toContain("Number(amount.replace(',', '.'))");
  });
});

/** Every .ts/.tsx file under `dir`, repo-relative. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const rel = join(dir, name);
    if (statSync(rel).isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
  }
  return out;
}

describe('his 2b (2026-10-07): «boshqa kishi hozirgina o‘zgartirdi» is the PHONE’s alone', () => {
  it('the desktop grid’s one save posts no expectation and looks at no clock first', () => {
    expect(constBody('save')).not.toMatch(/expect:|expectFor\(|lookFirst\(|probeClock\(/);
    // The edits it posts are buildEdit's, and those carry none either — only
    // the sheet adds one beside the built edit (B2 a above).
    expect(constBody('buildEdit')).not.toMatch(/expect:|expectFor\(/);
    // The desktop row's 🗑 deletes without looking first.
    const at = TABLE.indexOf('data-testid="calc-item-delete"');
    expect(at).toBeGreaterThan(-1);
    const press = TABLE.slice(at, TABLE.indexOf("🗑 {tc('delete')}", at));
    expect(press).not.toMatch(/lookFirst\(|probeClock\(/);
    // `save` hands its edits to `send`, the ONE sender the sheet shares: a
    // look or an expectation added THERE would reach the grid's save while
    // `save` itself stayed clean — so the sender posts exactly what it is
    // given, and the sheet adds its own beside the built edit before calling it.
    const sender = constBody('send');
    expect(sender).not.toMatch(/expect:|expectFor\(|lookFirst\(|probeClock\(/);
    // The one thing the sender adds is the revision the screen was drawn at
    // (review lmp-1): the server refuses on a SELLER's addition newer than it
    // — `calc_amendments`, never a colleague's save — so 2b's
    // last-writer-wins between people stands. The grid's save hands in the
    // rev its held drafts were TYPED over, and the older of the two is posted
    // (fix review FR-9: a refresh moved the screen's rev under them).
    expect(sender).toContain('const sawRev = sawRevFor(revAtPress, typedAt);');
    expect(sender).toContain('saveTableAction(id, { items, adds, sawRev })');
  });

  it('every way into the sheet is one of four, and only the phone cards are handed an opener', () => {
    // The sheet is a portalled Overlay — a desktop path that opened it would
    // draw the phone's warning at 1280 too. So the openers are referenced
    // only inside their own definitions and inside the <PhoneBlocks> element…
    const mount = TABLE.indexOf('<PhoneBlocks');
    const end = TABLE.indexOf('\n      />', mount);
    expect(mount).toBeGreaterThan(-1);
    expect(TABLE.slice(mount, end)).toContain('onOpenItem={openItemSheet}');
    const openers = ['openItemSheet', 'openGhostSheet', 'addGhostAndOpen'];
    const bodies = openers.map((name) => {
      const at = TABLE.indexOf(`\n  const ${name} =`);
      expect(at, name).toBeGreaterThan(-1);
      return [at, TABLE.indexOf('\n  const ', at + 10)] as const;
    });
    for (const name of openers) {
      for (const m of TABLE.matchAll(new RegExp(`\\b${name}\\b`, 'g'))) {
        const at = m.index!;
        const inOpener = bodies.some(([from, to]) => at > from && at < to);
        const onPhone = at > mount && at < end;
        expect(inOpener || onPhone, `${name} used outside the phone cards: …${TABLE.slice(at - 60, at + 40)}…`).toBe(true);
      }
    }
    // …and every setSheet that opens something is one of the four known
    // shapes: the two openers, a ghost sheet's row becoming a stored row, and
    // the 📥 picker handing back the sheet it stepped aside from.
    const opened = [...TABLE.matchAll(/setSheet\(([^)]*)\)/g)]
      .map((m) => m[1]!.trim())
      .filter((arg) => arg !== 'null')
      .sort();
    expect(opened).toEqual(
      ["back", "{ kind: 'ghost', key }", "{ kind: 'item', id: itemId }", "{ kind: 'item', id: retarget.toId }"].sort(),
    );
    expect(TABLE.split('pickerReturn.current = sheet').length - 1).toBe(1);
    expect(constBody('openPickerFromSheet')).toContain('pickerReturn.current = sheet');
  });

  it('the 15-second probe runs only while a sheet is open or an AI pass holds the request', () => {
    const at = TABLE.indexOf('const sheetKey = sheetKeyOf(sheet);');
    expect(at).toBeGreaterThan(-1);
    const effect = TABLE.slice(at, TABLE.indexOf('}, [sheetKey, aiRunning, id, router]);', at));
    expect(effect).toContain('if (sheetKey === null && !aiRunning) return;');
    expect(effect).toContain('probeClock(id)');
  });

  it('a sheet opens only from the phone cards, and only the sheet draws the warning', () => {
    const opens = TABLE.split('onOpenItem={openItemSheet}').length - 1;
    expect(opens).toBe(1);
    const mount = TABLE.indexOf('<PhoneBlocks');
    expect(mount).toBeGreaterThan(-1);
    const end = TABLE.indexOf('/>', TABLE.indexOf('onOpenGhost={openGhostSheet}', mount));
    const opener = TABLE.indexOf('onOpenItem={openItemSheet}');
    expect(opener).toBeGreaterThan(mount);
    expect(opener).toBeLessThan(end);
    expect(PHONE).toContain('md:hidden');
    const drawers = sourceFiles('src').filter((file) => read(file).includes("'phone.changed'"));
    expect(drawers).toEqual([join('src', 'app', '(protected)', 'hisoblash', '[id]', 'row-sheet.tsx')]);
  });
});

describe('his 3b (2026-10-07): «1,125 — qaysi biri?» is asked by the goods cells and the dictionary baza ONLY', () => {
  it('the files that import the one reader are a closed set', () => {
    const importers = sourceFiles('src')
      .filter((file) => /from ['"][^'"]*\/number-cell['"]/.test(readFileSync(file, 'utf8')))
      .sort();
    expect(importers).toEqual(
      [
        'src/app/(protected)/hisoblash/[id]/items-table.tsx',
        'src/app/(protected)/hisoblash/[id]/phone-blocks.tsx',
        'src/app/(protected)/hisoblash/[id]/row-sheet.tsx',
        'src/app/(protected)/hisoblash/lugatlar/dict-forms.tsx',
        // 2026-12-03 (0153 §J9): «🧮 Hisoblatishga yuborish» from a prixod —
        // each goods line's «dona» and «sof og'irlik (netto) kg» are goods
        // cells like the seller's table's, so they ask «1,125 — qaysi biri?»
        // through the same reader.
        'src/app/(protected)/receipts/[id]/hisob/send-form.tsx',
        // 2026-10-09 (P1.1, judge UX3): the seller's goods TABLE asks the
        // same «1,125 — qaysi biri?» on its cells and its two shipment
        // totals — a goods cell like the VED's, so the same reader. The form
        // and its pure row helpers are the two files.
        'src/components/calc-send-form.tsx',
        'src/modules/wms/calc/row-draft.ts',
        // P3 (2026-10-09, judge MR-17): «avto» reads the row's DRAFTED
        // figures the way the live engine reads them — the same reader, or
        // the select and the save part on «1,5».
        'src/modules/wms/calc/screen-row.ts',
        'src/modules/wms/calc/send-rows.ts',
        // 2026-10-09: free text («1,200 kg» in a line, a bot answer, a pasted
        // list) asks the same question through ONE wrapper, which adds only
        // that a dot thousand is ambiguous in a sentence too.
        'src/modules/wms/calc/units.ts',
        // 2026-10-21 (Sakkiz band review #10): a unit-glued packing-list cell
        // («1,200KGS») goes through the same reader and stays UNREAD when it
        // is ambiguous — a file cell has nobody to ask, so it refuses.
        'src/modules/wms/deals/goods-import.ts',
      ].map((rel) => join(...rel.split('/'))),
    );
  });

  it('in the dictionary only the baza form asks; the rates and the price book keep their comma swap', () => {
    const baza = DICT.slice(DICT.indexOf('export function BazaForm'), DICT.indexOf('export function RatesForm'));
    const rates = DICT.slice(DICT.indexOf('export function RatesForm'), DICT.indexOf('export function PriceBookForm'));
    const book = DICT.slice(DICT.indexOf('export function PriceBookForm'));
    expect(baza).toContain('readNumberCell(amount)');
    for (const form of [rates, book]) expect(form).not.toContain('readNumberCell');
    expect(rates).toContain("Number(duty.replace(',', '.'))");
    expect(book).toContain("Number(price.replace(',', '.'))");
  });

  it('the seal’s discount reads money without asking; the workspace never imports the reader', () => {
    expect(WS).not.toContain('readNumberCell');
    const at = WS.indexOf('data-testid="calc-do-seal"');
    expect(at).toBeGreaterThan(-1);
    const press = WS.slice(at, WS.indexOf('bandOverrideReason', at));
    expect(press).toContain('parseTypedMoney(discount)');
    expect(press).toContain("Number(override.replace(',', '.'))");
  });

  it('the paste never asks: TSV rows are the deals importer’s, and a line’s unclear count lands empty', () => {
    // The paste is the fourth of the places he left as they were (with the
    // discount, the band override and the rates). Since 2026-10-09 (P1.6,
    // judge TT-16) its parser is ONE pure function beside the seller's form
    // — `pasteItems` in send-rows.ts — so this pins that the table hands it
    // the text and nothing else, and that its body never asks. What it
    // READS is behavioural now (tests/unit/send-rows.test.ts): an unclear
    // line lands empty with its own words in the note.
    const at = TABLE.indexOf('const parsedPaste = useMemo(');
    expect(at).toBeGreaterThan(-1);
    expect(TABLE.slice(at, TABLE.indexOf(';', at) + 1)).toBe(
      'const parsedPaste = useMemo(() => pasteItems(pasteText), [pasteText]);',
    );
    const ROWS = read('src/modules/wms/calc/send-rows.ts');
    const paste = ROWS.slice(ROWS.indexOf('export function pasteItems('), ROWS.indexOf('export function codeLooksRight('));
    expect(paste.length).toBeGreaterThan(100);
    expect(paste).not.toMatch(/readNumberCell\(|readCell\(|ambiguous_number|setTableError\(|setAsked\(/);
    // A TSV with a header is the importer's, as it read it — its
    // figure-less tail kept, because every pasted line lands (FAYL-OQISH
    // §5.5, review break-paste-every-line-lands)…
    expect(paste).toContain('parseGoods(cells, null, { keepTail: true })');
    // …and every line, either way, is the door's own row.
    expect(paste.split('doorRow(').length - 1).toBe(2);
  });
});

describe('B5 a: the stored drafts are read before anything writes over them', () => {
  it('the READ effect is declared before the WRITE effect, and the write waits on the ref gate', () => {
    const readAt = TABLE.indexOf('parseStoredDrafts(readStored(');
    const writeAt = TABLE.indexOf("storagePhase.current === 'init') return;");
    expect(readAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(readAt);
    const write = TABLE.slice(
      writeAt,
      TABLE.indexOf('}, [drafts, bases, newRows, storageKey]);', writeAt),
    );
    // While the question stands (prompt) or a skipped entry is kept (kept),
    // the stored entry is merged in; only `live` writes the live state alone.
    expect(write).toContain(
      "storagePhase.current === 'live' ? live : mergeForStorage(storedEntry.current, live)",
    );
  });
});

describe('D15: every field the phone reaches is 16 px', () => {
  it('each 14 px input-sm field of the workspace grows to 16 px below md', () => {
    const fields = [...WS.matchAll(/className="([^"]*\binput-sm\b[^"]*)"/g)].map((m) => m[1]!);
    expect(fields.length).toBe(8);
    for (const cls of fields) expect(cls, cls).toContain('max-md:!text-base');
  });
});

describe('the clock is never answered from a cache (sw.ts)', () => {
  it('the NetworkOnly matcher names /api/calc/rev/', () => {
    const at = SW.indexOf('handler: new NetworkOnly()');
    expect(at).toBeGreaterThan(-1);
    expect(SW.slice(0, at)).toContain("pathname.startsWith('/api/calc/rev/')");
  });
});

describe('D9: ONE way to reload a stale tab', () => {
  it.each([
    ['update-banner.tsx', BANNER],
    ['items-table.tsx', TABLE],
    ['row-sheet.tsx', SHEET],
  ])('%s reloads through reloadFresh() and never by hand', (_name, source) => {
    // The calc screens ask build-check's `reloadCure`, whose 'fresh' IS
    // reloadFresh (fix review W-5: «sahifani yangilang» after a seller's
    // addition got its own plain reload beside it).
    expect(source.includes('reloadFresh(') || source.includes('runReload(reloadCure(')).toBe(true);
    expect(source).not.toMatch(/location\.assign\(|location\.href\s*=/);
  });
  it('the one reload rule sends a stale build through reloadFresh()', () => {
    const rule = readFileSync('src/components/build-check.ts', 'utf8');
    expect(rule).toContain("if (cure === 'fresh') void reloadFresh();");
    expect(rule).toContain("if (code === 'stale_build') return 'fresh';");
  });
});

describe('review PHONE-1: a posted ghost carries what it carried', () => {
  it('the sender stamps every posted ghost before the wire, settles on the stamped object, and un-stamps a refusal', () => {
    const send = constBody('send');
    const stampAt = send.indexOf('stamped.set(key, { ...row, posted: cells });');
    const wireAt = send.indexOf('await saveTableAction(');
    expect(stampAt).toBeGreaterThan(-1);
    expect(wireAt).toBeGreaterThan(stampAt);
    // The FIRST unanswered post's stamp stands.
    expect(send).toContain('if (row.posted !== null) {');
    expect(send).toContain('ghosts: stamped, atPress');
    // A refusal wrote nothing — the stamp it minted is taken back.
    const refusal = send.slice(send.indexOf('if (!result.ok) {'), send.indexOf('return result;'));
    expect(refusal).toContain('{ ...r, posted: null }');
  });
});

describe('review PHONE-2: the sheet’s look is closed at the commit', () => {
  it('a refused compare-and-set brings the change in on the sheet, or says so in the table line', () => {
    const body = constBody('saveSheetRow');
    expect(body).toContain("if (result.error === 'changed_under') {");
    expect(body).toContain("if (showing(target) && (await lookFirst(target)) !== 'none') return;");
  });
});

describe('review PHONE-3: a press is bound to the row it was pressed on', () => {
  it.each(['saveSheetRow', 'deleteSheetRow'])(
    '%s never retargets to whatever sheet is open now, and closes only its own',
    (name) => {
      const body = constBody(name);
      expect(body).toContain('const pressed = start.sheet;');
      expect(body).not.toMatch(/\bnow\.sheet\b|latest\.current\??\.sheet/);
      const closes = [...body.matchAll(/closeSheet\(\)/g)];
      expect(closes.length).toBeGreaterThan(0);
      for (const m of closes) {
        // The nearest guard before it is the row's own, and no block has
        // closed between the guard and the close.
        const before = body.slice(0, m.index!);
        const guard = Math.max(before.lastIndexOf('if (showing(pressed))'), before.lastIndexOf('if (showing(target))'));
        expect(guard, name).toBeGreaterThan(-1);
        expect(before.slice(guard), name).not.toContain('}');
      }
    },
  );

  it('the save resolves the pressed row through pressedNow; a refusal goes where the VED is', () => {
    expect(constBody('saveSheetRow')).toContain('pressedNow(now, pressed, pressedClientId)');
    const refusal = constBody('showRefusal');
    expect(refusal).toMatch(/if \(!showing\(pressed\)\) \{[^}]*setTableError\(\{ code: refusal\.code, seq: refusal\.seq \}\)/);
    expect(constBody('deleteSheetRow')).toMatch(/if \(showing\(pressed\)\) setDeleteWarn\(changes\);/);
  });
});

describe('review PHONE-5: the phone sweep is drawn on what it places', () => {
  it('no «(0)» button over duplicates no press can merge', () => {
    // Re-anchored deliberately (review gate-ux): old rows the save moves hold
    // the gate, and the phone's only empty-save press must be offered then.
    // …and rows the save re-homes hold it the same way (review fix-review).
    expect(PHONE).toMatch(
      /\(gateCount === 0 && sweepable > 0\) \|\|\s*\(pendingMoves \+ rehomes > 0 && gateCount === pendingMoves \+ rehomes\) \? \(/,
    );
    expect(PHONE).not.toContain('duplicateGroups');
  });
});

describe('review PHONE-6: a restore with nothing to restore is news shown once', () => {
  it('the mount asks the pure decision, and a kept entry is merged like a standing question', () => {
    // mountDecision is proven in calc-draft-store.test.ts; here: the screen asks it and obeys it.
    expect(TABLE).toContain('const decision = mountDecision(parsed, plan);');
    expect(TABLE).toContain('storedEntry.current = decision.keep;');
    expect(TABLE).toContain('storagePhase.current = decision.phase;');
    expect(TABLE).toContain(
      "const value = storagePhase.current === 'live' ? live : mergeForStorage(storedEntry.current, live);",
    );
    const RESTORE = read('src/app/(protected)/hisoblash/[id]/draft-restore.tsx');
    expect(RESTORE).toContain("count > 0 ? t('restore.no') : t('restore.dismiss')");
  });

  it('«Tushunarli» on news closes the notice and keeps the entry a fresh page may still offer back', () => {
    const body = constBody('dropRestore');
    expect(body).toMatch(/if \(storagePhase\.current === 'kept'\) \{\s*setRestore\(null\);\s*return;\s*\}/);
    expect(body.indexOf("storagePhase.current === 'kept'")).toBeLessThan(body.indexOf('writeStored('));
  });
});

describe('review PHONE-4: a marked box is marked on the SCREEN', () => {
  it('a warn border on an `.input` / `.input-cell` is `!border-warn` — the plain utility loses to the class', () => {
    for (const source of [SHEET, TABLE]) expect(source).not.toContain("' border-warn'");
    expect(SHEET).toContain("' !border-warn'");
    expect(TABLE).toContain("' !border-warn'");
  });

  it('a bad number is asked under its own box, as the ambiguity question is', () => {
    expect(SHEET).toContain('data-testid="calc-phone-bad"');
    expect(constBody('showRefusal')).toContain(
      "(refusal.code === 'ambiguous_number' || refusal.code === 'bad_number') && refusal.field",
    );
  });
});
