import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * The truck actions and their door (docs/CARD-TABS.md, «Holes found on the
 * way»). Source-shape on purpose: the defect was a gate that WORKED and was
 * asked the wrong question — `authorize(code, {})` checks the permission and
 * no warehouse at all, and nothing about the behaviour of a gate that says
 * yes to the right person tells it from one that also says yes to the wrong
 * one. So the fence reads which question every truck action asks.
 *
 * DERIVED, not listed: every exported action in the file is found, the ones
 * that name a truck are picked out by what they do, and the rule is asked of
 * all of them — a ninth action added tomorrow with `authorize(code, {})` is
 * red on the day it is written. And anchored on names it MUST find, so a
 * parse that silently finds nothing cannot pass (tx-pool.test.ts's lesson).
 */

const ACTIONS = 'src/app/(protected)/batches/batch-actions-server.ts';
const DOOR = 'src/modules/wms/batches/batch-authorize.ts';
const TNVED_ACTIONS = 'src/app/(protected)/batches/[id]/tnved/actions.ts';
const TNVED_EDITOR = 'src/app/(protected)/batches/[id]/tnved/tnved-editor.tsx';
const TNVED_PAGE = 'src/app/(protected)/batches/[id]/tnved/page.tsx';

/**
 * Comments out, strings kept. A regex stripper reads `//` inside a string as a
 * comment; this one walks the quotes. Without it the fence matches the
 * sentence explaining it (#725).
 */
function stripComments(source: string): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') {
        out += next ?? '';
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
    } else if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      out += '\n';
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

const read = (path: string) => stripComments(readFileSync(path, 'utf8'));

/** Every exported async function: its name → its text, up to the next top-level declaration. */
function exportedActions(path: string): Map<string, string> {
  const src = read(path);
  const out = new Map<string, string>();
  for (const match of src.matchAll(/^export async function (\w+)\s*\(/gm)) {
    const from = match.index!;
    const rest = src.slice(from + 1);
    const next = rest.search(/\n(export |async function |function |const |let |type |interface |class )/);
    out.set(match[1]!, next === -1 ? src.slice(from) : src.slice(from, from + 1 + next));
  }
  return out;
}

/** The argument text of every call to `name(` — balanced, so a nested call cannot cut it short. */
function callArgs(text: string, name: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(new RegExp(`\\b${name}\\(`, 'g'))) {
    const open = match.index! + match[0].length - 1;
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
      if (text[i] === '(') depth += 1;
      else if (text[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          out.push(text.slice(open + 1, i));
          break;
        }
      }
    }
  }
  return out;
}

/** The eight that changed ONE truck through `authorize(code, {})`, with the permission each keeps. */
const ON_THE_TRUCK: Record<string, string> = {
  setSentToAgentAction: 'ved.docs',
  setCustomsFirmAction: 'ved.docs',
  setReceiptCustomsAction: 'ved.docs',
  setCustomsClearedAction: 'ved.docs',
  setProfitTrackedAction: 'finance.reports',
  setTrackingCheckpointAction: 'batches.vehicle_info',
  createDriverDeviceAction: 'batches.vehicle_info',
  revokeDriverDeviceAction: 'batches.vehicle_info',
};

/** The truck actions that were always judged at one end — the derivation must find them too. */
const AT_ONE_END = [
  'unloadRemainingAction',
  'countAcceptLotAction',
  'countAcceptCrateAction',
  'resolveMissingLotAction',
  'finishUnloadAction',
  'resolveMissingAction',
  'removeLoadedAction',
  'closeBatchAction',
];

/** Names a truck: carries a batch id, or reads a batch row by one. */
const namesATruck = (text: string) =>
  /\bbatchId\b/.test(text) || /\bbatches\.findFirst\(/.test(text) || /\.from\(batches\)/.test(text);

describe('every truck action is judged at a warehouse', () => {
  const actions = exportedActions(ACTIONS);
  const truckActions = [...actions].filter(([, text]) => namesATruck(text));

  it('finds every action it must — a parse that finds nothing is not a pass', () => {
    const found = truckActions.map(([name]) => name);
    for (const name of [...Object.keys(ON_THE_TRUCK), ...AT_ONE_END]) expect(found, name).toContain(name);
  });

  it('no action in the file calls authorize without a warehouse', () => {
    let calls = 0;
    for (const [name, text] of actions) {
      for (const args of callArgs(text, 'authorize')) {
        calls += 1;
        expect(args, `${name}: authorize(${args})`).toMatch(/,\s*\{\s*warehouseId:\s*\S/);
      }
    }
    // The one-end doors are still plain authorize calls — nine of them. If
    // this falls to zero the scan above asserted nothing.
    expect(calls).toBeGreaterThanOrEqual(AT_ONE_END.length);
  });

  it('every truck action asks a door: authorizeOnBatch, or authorize at one of the truck’s ends', () => {
    for (const [name, text] of truckActions) {
      const onBatch = callArgs(text, 'authorizeOnBatch');
      const atEnd = callArgs(text, 'authorize').filter((args) => /warehouseId:/.test(args));
      expect(onBatch.length + atEnd.length, name).toBeGreaterThan(0);
    }
  });

  it('the eight go through authorizeOnBatch with the permission they always had, and read no truck themselves', () => {
    for (const [name, permission] of Object.entries(ON_THE_TRUCK)) {
      const text = actions.get(name);
      expect(text, name).toBeDefined();
      expect(callArgs(text!, 'authorizeOnBatch'), name).toEqual([`'${permission}', batchId`]);
      expect(callArgs(text!, 'authorize'), name).toEqual([]);
      // The door hands the row back; a second read is a second chance to
      // read a different truck than the one the door judged.
      expect(text, name).not.toMatch(/\bbatches\.findFirst\(/);
      // A truck that is not there still returns quietly, as it always did.
      expect(text, name).toMatch(/if \(!door( \|\||\))/);
    }
  });
});

describe('the door itself', () => {
  const door = read(DOOR);

  it('asks the permission first, with NO warehouse — the card’s door is the warehouse half', () => {
    const auth = door.indexOf('await authorize(permission)');
    expect(auth).toBeGreaterThan(0);
    expect(auth).toBeLessThan(door.indexOf('batches.findFirst('));
    expect(callArgs(door, 'authorize')).toEqual(['permission']);
  });

  it('refuses through mayOpenBatchCard, in authorize’s own words — never a copy of the two-end rule', () => {
    expect(door).toContain('mayOpenBatchCard(actor, batch)');
    expect(door).toContain("new AuthError('Batch out of scope', 'forbidden')");
    expect(door.indexOf('assertOnBatchCard(actor, batch)')).toBeGreaterThan(door.indexOf('batches.findFirst('));
    expect(door).not.toMatch(/\binScope\(|warehouseIds|originWarehouseId|destWarehouseId/);
  });
});

describe('what the truck door cannot see — the other id in the same post', () => {
  const actions = exportedActions(ACTIONS);

  it('per-prixod customs: the receipt must be one of the rows the panel draws, before anything is written', () => {
    const text = actions.get('setReceiptCustomsAction')!;
    const rows = text.indexOf('batchCustomsRows(batchId)');
    const check = text.indexOf('row.receiptId === receiptId');
    const write = text.indexOf('setReceiptCustoms(receiptId');
    expect(rows).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(rows);
    expect(write).toBeGreaterThan(check);
    expect(text).toContain("new AuthError('Receipt is not on this batch', 'forbidden')");
    // The list's membership, never one restated here.
    expect(text).not.toMatch(/riderFilter|batchMemberFilter|aboardFilter|currentBatchId/);
  });

  it('revoke: the phone must be THIS truck’s, before the service is called', () => {
    const text = actions.get('revokeDriverDeviceAction')!;
    const check = text.indexOf('device.batchId !== batch.id');
    expect(check).toBeGreaterThan(0);
    expect(text.indexOf('revokeDriverDevice(deviceId')).toBeGreaterThan(check);
    expect(text).toContain("new AuthError('Device is not on this batch', 'forbidden')");
  });

  it('TNVED: the truck’s card door and the lot’s membership, both before the photo is read or the model is paid', () => {
    const text = exportedActions(TNVED_ACTIONS).get('suggestTnvedForLotAction')!;
    expect(text).toMatch(/^export async function suggestTnvedForLotAction\(\s*batchId: string,\s*lotId: string,/);
    const permission = text.indexOf('await vedActor()');
    const card = text.indexOf('mayOpenBatchCard(actor, batch)');
    const member = text.indexOf('batchMemberFilter(batchId)');
    expect(permission).toBeGreaterThan(0);
    expect(card).toBeGreaterThan(permission);
    expect(member).toBeGreaterThan(card);
    expect(text).toContain('eq(boxes.lotId, lotId)');
    for (const spend of ['firstLotPhoto(lotId)', 'suggestTnved({']) {
      expect(text.indexOf(spend), spend).toBeGreaterThan(member);
    }
    // 0144 (docs/TARKIB-TAKLIFLAR.md §2): the press is COUNTED after the last
    // door and before anything is spent — a keyless server writes no ledger
    // row, a press over the day's limit reads no photograph — and BILLED
    // after the model, on the answer and on the refusal alike.
    const counted = ['aiConfigured()', "reservePress({ kind: 'tnved', staffId: actor.id, lotId, batchId })", 'firstLotPhoto(lotId)', 'suggestTnved({'];
    let at = member;
    for (const step of counted) {
      const next = text.indexOf(step);
      expect(next, step).toBeGreaterThan(at);
      at = next;
    }
    expect(text).toContain("if (!pass.ok) return { ok: false, error: pass.error, today: await aiToday(actor) };");
    expect(text.lastIndexOf('settlePress(pass.id, { outcome, usage })')).toBeGreaterThan(text.indexOf('suggestTnved({'));
    // An answer that was no good was paid for; no answer at all was not.
    // …and so was a call our own deadline abandoned (the design judge: the
    // provider had been working — uncounted, a timeout can be pressed for ever).
    expect(text).toContain("outcome = err.usage || err.timedOut ? 'failed' : 'no_answer';");
    // The ledger is written through its two doors and nothing else.
    expect(text).not.toMatch(/\.insert\(|\.update\(|db\.execute|ai_calc_passes/);
  });

  it('TNVED: the photograph has ONE reader, and no action touches the bytes itself', () => {
    // `firstLotPhoto` is a helper so the two 🤖 actions cannot drift apart —
    // and so «after the doors» is one call's position in each of them.
    const src = read(TNVED_ACTIONS);
    const helper = src.slice(src.indexOf('async function firstLotPhoto('), src.indexOf('export async function suggestTnvedForLotAction('));
    expect(helper).toContain('from(attachments)');
    expect(helper).toContain('getStorage()');
    for (const [name, text] of exportedActions(TNVED_ACTIONS)) {
      expect(text, name).not.toMatch(/from\(attachments\)|getStorage\(\)/);
    }
  });

  it('TNVED line: every door before the photo is read or the model is paid — the save’s own door included', () => {
    // The owner's item 5 (2026-11-10): a tarkib line has its 🤖. By line ID,
    // never by seq — a save on the prixod card replaces every line.
    const text = exportedActions(TNVED_ACTIONS).get('suggestTnvedForLineAction')!;
    expect(text).toMatch(
      /^export async function suggestTnvedForLineAction\(\s*batchId: string,\s*lotId: string,\s*lineId: string,/,
    );
    const order = [
      'await vedActor()',
      'await mayWriteTarkib(actor.permissions)',
      'isUuidShaped(lineId)',
      'mayOpenBatchCard(actor, batch)',
      'batchMemberFilter(batchId)',
      'paperCompositionsFor(batchId, [lotId])',
      "if (comp.frozen) return { ok: false, error: 'frozen' };",
      'l.id === lineId',
      'compositionDoor(actor, lotId, { requireConfirmed: true })',
      'lineQuestion({',
      // Counted before the photograph, billed after the model (0144, §2).
      'aiConfigured()',
      "reservePress({ kind: 'tnved', staffId: actor.id, lotId, batchId })",
      'firstLotPhoto(lotId)',
      'suggestTnved({',
      'settlePress(pass.id, { outcome, usage })',
    ];
    let at = -1;
    for (const step of order) {
      const next = text.indexOf(step);
      expect(next, step).toBeGreaterThan(at);
      at = next;
    }
    expect(text).toContain('eq(boxes.lotId, lotId)');
    // The photograph only when the QUESTION wants it (one good in the lot) —
    // a rule of `lineQuestion`, never one restated in the action.
    expect(text).toContain('question.wantsPhoto ? await firstLotPhoto(lotId) : null');
    // …and it writes nothing about the CODE: that is the editor's until
    // «Saqlash». Its one write is its own bill line, through `ai-press.ts`.
    expect(text).not.toMatch(/setLineCodes|saveTnved\(|\.insert\(|\.update\(|writeAudit|db\.execute|ai_calc_passes/);
  });

  it('TNVED: the editor sends the truck with every 🤖, and the page hands it the truck', () => {
    const editor = read(TNVED_EDITOR);
    expect(editor).toContain('suggestTnvedForLotAction(batchId, row.lotId)');
    // A line is asked about by its lot and its line ID, on the same truck.
    expect(editor).toContain('suggestTnvedForLineAction(batchId, row.line.lotId, row.line.lineId!)');
    // (The editor gained `aiToday` in 0144 — today's 🤖 count, read by the page.)
    expect(editor).toMatch(/export function TnvedEditor\(\{\s*batchId,\s*rows: initial,\s*aiToday,\s*\}: \{\s*batchId: string;/);
    // A refusal is not «AI did not answer — try later».
    expect(editor).toMatch(/case 'forbidden':\s*return tc\('forbidden'\);/);
    // …and neither is a spent day or a switched-off button: «try later»
    // would invite a press at a door that stays shut until midnight.
    expect(editor).toMatch(/case 'ai_limit':\s*return t\('aiLimit'\);/);
    expect(editor).toMatch(/case 'ai_off':\s*return t\('aiOff'\);/);
    expect(read(TNVED_PAGE)).toMatch(/<TnvedEditor\s[^>]*\bbatchId=\{/);
  });

  it('TNVED: the bulk 🤖 cannot overwrite a typed code, stops at a shut door, and the save posts only what changed', () => {
    const editor = read(TNVED_EDITOR);
    // The walk's write checks emptiness INSIDE the updater — against the rows
    // React holds at that moment, not the render the walk started in.
    expect(editor).toMatch(/function fillEmpty\([^)]*\) \{\s*setRows\(\(prev\) => prev\.map\(\(r\) => \(rowKey\(r\) === key && !r\.code\.trim\(\) \?/);
    const walk = editor.slice(editor.indexOf('async function suggestAllMissing()'), editor.indexOf('const changedProducts'));
    expect(walk).not.toContain('setCode(');
    expect(walk).toContain('rowsRef.current.find((r) => rowKey(r) === key)');
    // What a refusal means is `walkStep`'s (editor-state.ts, unit-tested):
    // a fact about ONE lot leaves that lot alone and goes on; a shut door
    // ends the walk, and so do two model failures in a row.
    expect(walk).toContain("} else if (walkStep(res.error) === 'skip-lot') {");
    expect(walk).toContain('skipped.add(target.lotId);');
    expect(walk).toContain('!skipped.has(target.lotId)');
    expect(walk).toMatch(/if \(walkStep\(res\.error\) === 'stop' \|\| failed >= 2\) \{\s*stopped = true;\s*break;/);
    expect(walk).toContain('if (!stopped && skipped.size > 0) refuse(skippedFor);');
    expect(walk).toContain('if (stopWalk.current) break;');
    // One answer per line name: this walk's own, or a code a same-named line
    // already holds on the screen — asked BEFORE the model is.
    expect(walk).toContain('const onScreen = sameNameCode(rowsRef.current, target);');
    expect(walk.indexOf('sameNameCode(')).toBeLessThan(walk.indexOf('await ask(target)'));
    // A row the 🤖 may be asked about: a product, or a LIVE line.
    expect(editor).toContain('const askable = (row: TnvedRow) => !row.line || (!row.line.frozen && row.line.lineId !== null);');
    expect(editor).toContain('const missing = rows.filter((r) => askable(r) && !r.code.trim()).length;');
    // The save: the changed product rows, never every coded one — one row a
    // colleague composed meanwhile used to refuse the whole save.
    expect(editor).toMatch(/saveTnvedAction\(\s*batchId,\s*changedProducts\.map\(/);
    expect(editor).not.toMatch(/\.filter\(\(r\) => !r\.line && r\.code\.trim\(\)\)\s*\.map/);
    // The invoice button beside the editor reads how many codes are unsaved.
    expect(editor).toContain('data-tnved-unsaved={changedProducts.length + changedLines.length}');
  });

  it('TNVED: the walk ends with the editor — an unmount stops it before the next ask', () => {
    // It went on asking the model for every remaining row after the person
    // had opened another screen: unseen, unstoppable, every answer dropped.
    const editor = read(TNVED_EDITOR);
    expect(editor).toMatch(/useEffect\(\s*\(\) => \(\) => \{\s*stopWalk\.current = true;\s*\},\s*\[\],\s*\);/);
  });

  it('TNVED: the editor re-seeds by MERGE when the server’s rows come back — it is never remounted by a key', () => {
    // A key built from the line revisions threw away every unsaved code on
    // the screen whenever ONE lot's tarkib moved or one line code was saved,
    // and a product-only save did not re-seed at all (a row nobody touched
    // read as «changed» and was written back over a colleague's correction).
    const editor = read(TNVED_EDITOR);
    expect(editor).toMatch(
      /if \(seed !== initial\) \{\s*const baseOf = \(key: string\) => written\[key\] \?\? seed\.find\(\(r\) => rowKey\(r\) === key\)\?\.code \?\? '';\s*setRows\(reseedRows\(rows, baseOf, initial\)\);\s*setSeed\(initial\);\s*setWritten\(\{\}\);\s*\}/,
    );
    const page = read(TNVED_PAGE);
    expect(page).toContain('<TnvedEditor batchId={id} rows={rows} aiToday={aiToday} />');
    // Today's count is read where the tab cannot be taken down by it.
    expect(page).toContain("const aiToday = await pressToday('tnved', companyMoneySight(actor)).catch(() => null);");
    expect(page).not.toMatch(/<TnvedEditor[^>]*\bkey=/);
  });

  it('TNVED: one refused name or lot does not stop the rest of «Saqlash», and the server’s rows come back after it', () => {
    const editor = read(TNVED_EDITOR);
    const save = editor.slice(editor.indexOf('async function saveAll()'), editor.indexOf('const missing ='));
    // A product whose lot was composed meanwhile is named; the names the
    // action did write are settled, and the line codes are still posted.
    expect(save).toContain('const gone = new Set(res.gone ?? []);');
    expect(save).toContain('markWritten(changedProducts.filter((r) => !gone.has(r.nameZh)));');
    expect(save).toMatch(/if \(res\.error !== 'not_on_truck'\) \{\s*setError\(refusals\.join\(' '\)\);\s*return;\s*\}/);
    expect(save.indexOf('saveLineCodesAction(')).toBeGreaterThan(save.indexOf("if (res.error !== 'not_on_truck')"));
    // The lots that committed are settled whatever another lot answered.
    expect(save).toContain("markWritten(changedLines.filter((r) => res.revs[r.line!.lotId] !== undefined));");
    // Whatever was saved, the rows are re-read — what was not saved stays on its row.
    expect(save).toContain('if (said.length > 0 || refusals.length === 0) router.refresh();');

    const actions = exportedActions(TNVED_ACTIONS);
    const lines = actions.get('saveLineCodesAction')!;
    // Each lot is its own transaction: a refused one is recorded and the loop goes on.
    expect(lines).toContain('error ??= code;');
    expect(lines).toContain('refused.push(lotId);');
    expect(lines).toContain("if (code === 'server_behind') break;");
    expect(lines).not.toMatch(/catch \(err\) \{\s*if \(err instanceof CompositionError\) return/);
    const products = actions.get('saveTnvedAction')!;
    // Every code is validated BEFORE the first write; a name off the truck is
    // never written and no longer refuses the names that are on it.
    expect(products.indexOf("return { ok: false, error: 'invalid_code' };")).toBeGreaterThan(-1);
    expect(products.indexOf("return { ok: false, error: 'invalid_code' };")).toBeLessThan(products.indexOf('await saveTnved('));
    expect(products).toContain('for (const entry of posted.filter(onTruck)) {');
    expect(products).toContain("return gone.length > 0 ? { ok: false, saved, error: 'not_on_truck', gone } : { ok: true, saved };");
  });
});
