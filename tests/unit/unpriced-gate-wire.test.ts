import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The halves of the unpriced-cargo rule (0104) that call `authorize()` or live
 * in a component, and so cannot be pressed from an integration test (#531 —
 * a service-level test of a form-fed path proves the service, not the
 * system). Source-shape on purpose; comments are stripped first, or a fence
 * matches the sentence explaining itself (#725).
 *
 * Since 2026-12-22 the rule stops NOTHING (the owner's 2b, docs/YUK-BERISH.md
 * §1): the counter's tick, its two predicates and /approvals left with it, and
 * so did their cases. What a price still decides is whom to TELL.
 */
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const read = (path: string) => strip(readFileSync(path, 'utf8'));
const between = (src: string, from: string, to: string) => {
  const start = src.indexOf(from);
  expect(start, from).toBeGreaterThanOrEqual(0);
  const end = src.indexOf(to, start + from.length);
  return src.slice(start, end === -1 ? undefined : end);
};

describe('a price decides nothing at the counter', () => {
  it('no price is asked before the cargo has left — the question comes after the commit, for the message alone', () => {
    // The price rule reads the client's whole book of charges. Asked inside
    // the press it would be both a ban he took away and a slow transaction
    // over locked cartons; asked after it, it can only add a sentence.
    const service = read('src/modules/wms/issue/service.ts');
    const press = between(service, 'export async function issueCargo', 'export async function unpricedIssuedAudience');
    expect(press).not.toMatch(/unpricedGate\(|uncoveredBoxesOn\(|unpricedReceiptsOn\(|gatedAt\(/);
    expect(press.indexOf('await notifyUnpricedIssued(')).toBeGreaterThan(press.indexOf('await db.transaction('));
    const message = service.slice(service.indexOf('async function notifyUnpricedIssued'));
    expect(message).toMatch(/uncoveredBoxesOn\(db, \{ kind: 'boxes', boxIds \}, \{ landedOnly: true \}\)/);
  });

  it('an EMPTY first day silences nobody: every unpriced carton is told (judge REM-5)', () => {
    // While there was a ban, an emptied setting was its off switch. The same
    // reading here would switch off the one message he asked for in its place.
    const message = between(read('src/modules/wms/issue/service.ts'), 'async function notifyUnpricedIssued', 'const userIds = ');
    expect(message).toContain("gate.state === 'off' || gatedAt(box.roadLandedAt, gate)");
  });

  it('issueCargo’s module is the ONLY writer of a client handover — the message cannot be walked round', () => {
    const writers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /kind: 'issued_to_client'/.test(read(path))) writers.push(path);
      }
    };
    walk('src');
    expect(writers).toEqual(['src/modules/wms/issue/service.ts']);
  });
});

describe('who hears about a price, and who may set one', () => {
  it('finishLoading tells about a priced carton it left behind — AFTER its transaction, with THIS press’s ids', () => {
    const fn = between(read('src/modules/wms/scanning/service.ts'), 'export async function finishLoading', 'async function notifyLoadSummary');
    const then = fn.indexOf('}).then(async (result) => {');
    expect(then).toBeGreaterThan(-1);
    expect(fn.indexOf('notifyPricedCargoLeft(batchId, result.shortLoadedIds, ctx.actorId)')).toBeGreaterThan(then);
    expect(fn).toMatch(/shortLoadedIds: shortLoaded\.map\(\(b\) => b\.id\)/);
  });

  // Rewritten with the price table (docs/NARX-VA-RAQAM.md §3.1.13): the truck
  // branch left addTransaction for the pool half both doors share, so the
  // fence follows it there — sliced to the next declaration, never to the
  // position of addTransaction's neighbour (judge F2).
  it('a truck price names cargo aboard: the shared pool half asks cargoAboard AFTER the internal-leg refusal', () => {
    const service = read('src/modules/wms/finance/service.ts');
    const fn = between(service, 'export async function prepareTruckCharges', '\nexport ');
    const internal = fn.indexOf("throw new FinanceError('internal_batch')");
    const aboard = fn.indexOf("if (!aboard.aboard) throw new FinanceError('client_not_aboard')");
    expect(internal).toBeGreaterThan(-1);
    expect(aboard).toBeGreaterThan(internal);
    // …and both truck doors go through it.
    expect(between(service, 'export async function addTransaction(', '\nexport ')).toContain('await prepareTruckCharges({');
    expect(between(service, 'export async function addTruckPrices(', '\nexport ')).toContain('await prepareTruckCharges({');
  });

  it('«Ko‘chirish» and the price table admit exactly who the charge door admits — the same authorize and nothing else', () => {
    const actions = read('src/app/(protected)/finance/actions.ts');
    const add = between(actions, 'export async function addTransactionAction', 'const voidSchema');
    const move = between(actions, 'export async function moveChargeAction', 'export async function placePaymentAction');
    const table = between(actions, 'export async function addTruckPricesAction', '\nexport ');
    const grant = /authorize\('([a-z.]+)'\)/;
    for (const [name, body] of [
      ['moveChargeAction', move],
      ['addTruckPricesAction', table],
    ] as const) {
      expect(body.match(grant)?.[1], name).toBe(add.match(grant)?.[1]);
      expect(body.match(/authorize\(/g), name).toHaveLength(1);
    }
    // A truck price moves no kassa: none of the ledger door's till branches
    // applies, and the table posts no account at all (judge F7).
    expect(table).not.toContain('mayPickTill');
    expect(table).not.toContain('accountId');
  });

  it('the company-wide reads run without JIT — measured: ~3 s of compile per call on a 60k-carton book', () => {
    expect(read('src/modules/wms/reports/business.ts')).toMatch(/withoutJit\(\(exec\) =>\s*unpricedReceiptsOn\(exec, \{ kind: 'company'/);
    expect(read('src/modules/wms/home/role-flows.ts')).toContain(
      'withoutJit((exec) => unpricedCount(exec, undefined), { timeoutMs: UNBILLED_BUDGET_MS }).catch(',
    );
    const page = read('src/app/(protected)/finance/narxsiz/page.tsx');
    expect(page).toMatch(/withoutJit\(\(exec\) =>\s*unpricedReceiptsOn\(\s*exec,/);
    expect(page).toMatch(/withoutJit\(\(exec\) =>\s*unattachedChargesByClient\(exec,/);
    expect(read('src/modules/platform/db/no-jit.ts')).toContain('SET LOCAL jit = off');
  });

  it('the settings door asks the value’s validator BEFORE anything is stored, and refuses in words', () => {
    const action = between(read('src/app/(protected)/admin/settings/actions.ts'), 'export async function updateSettingAction', '\n}');
    const asked = action.indexOf('if (validator && !validator(raw.trim())) redirect(');
    expect(asked).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(action.indexOf('await setSetting('));
    expect(read('src/app/(protected)/admin/settings/page.tsx')).toContain('data-testid="setting-bad"');
  });
});
