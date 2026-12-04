import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  hisobDealChoices,
  hisobDealsSeen,
  hisobOwnIn,
  hisobPickRefusal,
  hisobRecheckRefusal,
  type HisobChoiceRefusal,
  type HisobDealIn,
} from '@/modules/wms/deals/hisob-choice';
import { HISOB_ERROR_KEYS, HISOB_ERRORS, hisobErrorKey } from '@/app/(protected)/receipts/[id]/hisob/words';
import { bodyOf, read } from '../fixtures/source-shape';

/**
 * «🧮 Hisoblatishga yuborish» (0153, docs/TAX-REFUND-BITIMSIZ.md §J9/§J10) —
 * the pure choice of a deal, its words, and the wiring the judge bound:
 * the probes before the transactions, the seal's link back as its own
 * statement in its place, the press in its order.
 */

const deal = (id: string, state: HisobDealIn['state'], createdAt: string): HisobDealIn => ({ id, state, createdAt });

describe('hisobDealChoices — which deal a NEW job goes on (§J9, his 13a)', () => {
  it('the prixod’s own deal is fixed: closed → deal_not_open, running → already_in_calc, priced by a calculation → deal_has_calc', () => {
    expect(hisobDealChoices([], { id: 'o', open: false, state: 'no_calc' }, { mayNew: true, elsewhere: null })).toEqual({
      kind: 'refused',
      reason: 'deal_not_open',
    });
    expect(hisobDealChoices([], { id: 'o', open: true, state: 'in_calc' }, { mayNew: true, elsewhere: null })).toEqual({
      kind: 'refused',
      reason: 'already_in_calc',
    });
    expect(hisobDealChoices([], { id: 'o', open: true, state: 'ok' }, { mayNew: true, elsewhere: null })).toEqual({
      kind: 'refused',
      reason: 'deal_has_calc',
    });
    expect(hisobDealChoices([deal('x', 'shell', '2026-01-01')], { id: 'o', open: true, state: 'no_calc' }, { mayNew: true, elsewhere: null })).toEqual({
      kind: 'own',
      dealId: 'o',
    });
  });

  it('no open deal → a new one opens by itself; a presser who may not open one is refused', () => {
    expect(hisobDealChoices([], null, { mayNew: true, elsewhere: null })).toEqual({ kind: 'new' });
    expect(hisobDealChoices([], null, { mayNew: false, elsewhere: null })).toEqual({ kind: 'refused', reason: 'not_your_cargo' });
  });

  it('only shells → the NEWEST is taken without asking (13a), never a second deal', () => {
    const choice = hisobDealChoices(
      [deal('old', 'shell', '2026-01-01T00:00:00Z'), deal('new', 'shell', '2026-02-01T00:00:00Z')],
      null,
      { mayNew: true, elsewhere: null },
    );
    expect(choice).toEqual({ kind: 'auto', dealId: 'new' });
  });

  it('a shell beside real deals is preselected, and «Yangi bitim» is not offered beside it', () => {
    const choice = hisobDealChoices(
      [deal('real', 'no_calc', '2026-03-01'), deal('shell', 'shell', '2026-01-01'), deal('done', 'ok', '2026-02-01')],
      null,
      { mayNew: true, elsewhere: null },
    );
    expect(choice).toEqual({ kind: 'choose', send: ['shell', 'real'], linkOnly: ['done'], preselect: 'shell', allowNew: false });
  });

  it('a deal whose calculation is done or running is offered ONLY to attach to — never for a new job', () => {
    const choice = hisobDealChoices(
      [deal('done', 'ok', '2026-02-01'), deal('busy', 'in_calc', '2026-03-01')],
      null,
      { mayNew: true, elsewhere: null },
    );
    expect(choice).toEqual({ kind: 'choose', send: [], linkOnly: ['busy', 'done'], preselect: null, allowNew: true });
    // …and a presser who may not open a deal is offered the attach alone.
    expect(hisobDealChoices([deal('done', 'ok', '2026-02-01')], null, { mayNew: false, elsewhere: null })).toEqual({
      kind: 'choose',
      send: [],
      linkOnly: ['done'],
      preselect: null,
      allowNew: false,
    });
  });

  it('real deals only: newest first, nothing preselected, «Yangi bitim» offered', () => {
    const choice = hisobDealChoices([deal('a', 'no_calc', '2026-01-01'), deal('b', 'no_calc', '2026-02-01')], null, {
      mayNew: true,
      elsewhere: null,
    });
    expect(choice).toEqual({ kind: 'choose', send: ['b', 'a'], linkOnly: [], preselect: null, allowNew: true });
  });

  it('a calculation already standing ELSEWHERE for the client opens no second job (J0.6): a deal → attach only; a lead → refused', () => {
    const deals = [deal('shell', 'shell', '2026-01-01'), deal('holder', 'in_calc', '2026-02-01'), deal('real', 'no_calc', '2026-03-01')];
    expect(hisobDealChoices(deals, null, { mayNew: true, elsewhere: { kind: 'deal', id: 'holder' } })).toEqual({
      kind: 'choose',
      send: [],
      linkOnly: ['holder'],
      preselect: null,
      allowNew: false,
    });
    // The holder is not one this presser may use → nothing he can do but ask its owner.
    expect(hisobDealChoices([deal('shell', 'shell', '2026-01-01')], null, { mayNew: true, elsewhere: { kind: 'deal', id: 'holder' } })).toEqual({
      kind: 'refused',
      reason: 'calc_elsewhere',
    });
    expect(hisobDealChoices([], null, { mayNew: true, elsewhere: { kind: 'lead', id: 'L' } })).toEqual({
      kind: 'refused',
      reason: 'calc_elsewhere',
    });
    // The prixod's OWN deal is not «elsewhere»'s business (a different deal is a different sale, §J7).
    expect(
      hisobDealChoices([], { id: 'o', open: true, state: 'no_calc' }, { mayNew: true, elsewhere: { kind: 'deal', id: 'x' } }),
    ).toEqual({ kind: 'own', dealId: 'o' });
  });

  it('the own deal as the ranking reads it — one mapping for the page, the press and the tests', () => {
    const own = { id: 'o', open: true };
    expect(hisobOwnIn(null, 'ok')).toBeNull();
    expect(hisobOwnIn(own, 'in_calc')).toEqual({ id: 'o', open: true, state: 'in_calc' });
    expect(hisobOwnIn(own, 'ok')).toEqual({ id: 'o', open: true, state: 'ok' });
    expect(hisobOwnIn(own, 'no_calc')).toEqual({ id: 'o', open: true, state: 'no_calc' });
    // A won/lost own deal reads `closed` and is refused by `open` before its state is read.
    const closed = hisobOwnIn({ id: 'o', open: false }, 'closed');
    expect(hisobDealChoices([], closed, { mayNew: true, elsewhere: null })).toEqual({ kind: 'refused', reason: 'deal_not_open' });
  });
});

describe('hisobPickRefusal — the posted pick against the choice derived NOW', () => {
  const choose = hisobDealChoices(
    [deal('real', 'no_calc', '2026-03-01'), deal('done', 'ok', '2026-02-01')],
    null,
    { mayNew: true, elsewhere: null },
  );
  it('takes what the choice offers', () => {
    expect(hisobPickRefusal(choose, { kind: 'deal', id: 'real' })).toBeNull();
    expect(hisobPickRefusal(choose, { kind: 'link', id: 'done' })).toBeNull();
    expect(hisobPickRefusal(choose, { kind: 'new' })).toBeNull();
    expect(hisobPickRefusal({ kind: 'auto', dealId: 's' }, { kind: 'deal', id: 's' })).toBeNull();
    expect(hisobPickRefusal({ kind: 'own', dealId: 'o' }, { kind: 'own' })).toBeNull();
    expect(hisobPickRefusal({ kind: 'new' }, { kind: 'new' })).toBeNull();
  });
  it('a deal that got its calculation meanwhile is deal_has_calc; anything not offered is deal_changed', () => {
    expect(hisobPickRefusal(choose, { kind: 'deal', id: 'done' })).toBe('deal_has_calc');
    expect(hisobPickRefusal(choose, { kind: 'deal', id: 'stranger' })).toBe('deal_changed');
    expect(hisobPickRefusal(choose, { kind: 'link', id: 'real' })).toBe('deal_changed');
    expect(hisobPickRefusal(choose, { kind: 'own' })).toBe('deal_changed');
    // «Yangi bitim» beside a shell: never a second empty deal.
    expect(hisobPickRefusal({ kind: 'auto', dealId: 's' }, { kind: 'new' })).toBe('deal_changed');
    expect(hisobPickRefusal({ kind: 'refused', reason: 'deal_not_open' }, { kind: 'own' })).toBe('deal_not_open');
  });
});

describe('hisobDealsSeen — what the page drew, as one string the press carries back', () => {
  it('moves when a deal’s state moves, when a deal arrives, and when the own deal changes', () => {
    const before = hisobDealsSeen([deal('a', 'no_calc', '1'), deal('b', 'shell', '2')], null);
    expect(hisobDealsSeen([deal('b', 'shell', '2'), deal('a', 'no_calc', '1')], null)).toBe(before);
    expect(hisobDealsSeen([deal('a', 'ok', '1'), deal('b', 'shell', '2')], null)).not.toBe(before);
    expect(hisobDealsSeen([deal('a', 'no_calc', '1'), deal('b', 'shell', '2'), deal('c', 'shell', '3')], null)).not.toBe(
      before,
    );
    expect(hisobDealsSeen([], { id: 'o', open: true, state: 'no_calc' })).not.toBe(
      hisobDealsSeen([], { id: 'o', open: true, state: 'in_calc' }),
    );
  });
});

describe('every refusal is said in words, in all four bundles (#163)', () => {
  const bundles = ['uz', 'ru', 'en', 'zh-CN'].map((locale) => ({
    locale,
    tree: JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { hisoblatish: { errors: Record<string, string> } },
  }));

  it('each code in the map has a sentence in every bundle', () => {
    for (const { locale, tree } of bundles) {
      for (const code of HISOB_ERRORS) {
        const key = HISOB_ERROR_KEYS[code].slice('errors.'.length);
        expect(typeof tree.hisoblatish.errors[key], `${locale}: ${code}`).toBe('string');
      }
    }
  });

  it('every code the press and the choice return is in the map — read out of the sources', () => {
    const action = read('src/app/(protected)/receipts/[id]/hisob/actions.ts');
    const literal = [...action.matchAll(/error: '([a-z_]+)'/g)].map((m) => m[1]!);
    expect(literal.length).toBeGreaterThan(5);
    const page = read('src/app/(protected)/receipts/[id]/hisob/page.tsx');
    const refused = [...page.matchAll(/refused\('([a-z_]+)'\)/g)].map((m) => m[1]!);
    const choice: HisobChoiceRefusal[] = ['deal_not_open', 'deal_has_calc', 'already_in_calc', 'not_your_cargo'];
    // The codes the calc service and the link door throw on this path.
    const thrown = ['too_many_open', 'too_many_items', 'note_taken', 'note_foreign', 'client_mismatch', 'upsale_paid', 'receipt_has_deal', 'not_found'];
    for (const code of [...literal, ...refused, ...choice, ...thrown, 'deal_changed']) {
      expect(HISOB_ERRORS as readonly string[], code).toContain(code);
    }
    expect(hisobErrorKey('nonsense')).toBe('errors.error');
  });
});

describe('the probes before the transactions (§J1)', () => {
  it('openCalcRequest asks sentFromReady BEFORE its transaction and writes the row inside it', () => {
    const service = read('src/modules/wms/calc/service.ts');
    const open = bodyOf(service, 'export async function openCalcRequest(');
    const probe = open.indexOf('const sentFrom = input.sentFromReceiptId ? await sentFromReady() : false;');
    const tx = open.indexOf('db.transaction(async (tx)');
    const insertRoot = open.indexOf('insertSentFromTx(tx, root.id, input.sentFromReceiptId');
    const insertNew = open.indexOf('insertSentFromTx(tx, id, input.sentFromReceiptId');
    expect(probe, 'the probe').toBeGreaterThan(0);
    expect(tx, 'pooled: before the transaction (#714)').toBeGreaterThan(probe);
    expect(insertRoot, 'the twin path writes it too').toBeGreaterThan(tx);
    expect(insertNew, 'the row is written inside it').toBeGreaterThan(insertRoot);
    // …and only when the probe said yes.
    expect(open).toContain('if (sentFrom && input.sentFromReceiptId) await insertSentFromTx(tx, id,');
  });

  it('sealCalc mints its ticket before the transaction and stamps the sent prixods in their place', () => {
    const ws = read('src/modules/wms/calc/workspace.ts');
    const seal = bodyOf(ws, 'export async function sealCalc(');
    const ticket = seal.indexOf('const sentFrom = await sentFromOn();');
    const tx = seal.indexOf('db.transaction(async (tx)');
    const version = seal.indexOf('tx.insert(calcVersions)');
    const adopt = seal.indexOf('.where(eq(receipts.calcRequestId, superseded))');
    const stamp = seal.indexOf('await stampSentFromTx(tx, requestId, sentFrom);');
    const guess = seal.indexOf('await stampCalcLinksTx(tx, row.entityId);');
    const card = seal.indexOf('.update(deals)');
    expect(ticket, 'the ticket').toBeGreaterThan(0);
    expect(tx, 'minted on the pool before the transaction').toBeGreaterThan(ticket);
    expect(version).toBeGreaterThan(tx);
    expect(adopt, 'after the version INSERT').toBeGreaterThan(version);
    expect(stamp, 'after the parent’s cargo adoption').toBeGreaterThan(adopt);
    expect(guess, 'its own statement, beside the window guess').toBeGreaterThan(stamp);
    expect(card, 'receipts → deals: before the deals UPDATE').toBeGreaterThan(guess);
    // Whatever the window guess answers: not inside its branch.
    expect(read('src/modules/wms/calc/link.ts')).toMatch(
      /export async function stampSentFromTx\(tx: Tx, sealedRequestId: string, on: SentFromOn\): Promise<string\[\]> \{\s*if \(!on\.on\) return \[\];/,
    );
  });
});

describe('hisobRecheckRefusal — the press’s sentence again, under the client lock', () => {
  const now = (state: 'no_deal' | 'closed' | 'in_calc' | 'ok' | 'no_calc', dealId: string | null, elsewhere = false) => ({
    state,
    dealId,
    elsewhere,
  });
  it('the job opens only on the deal the prixod stands on, and only while that deal is free and unpriced', () => {
    expect(hisobRecheckRefusal(now('no_calc', 'd'), 'd', false)).toBeNull();
    expect(hisobRecheckRefusal(now('no_calc', 'other'), 'd', false)).toBe('deal_changed');
    expect(hisobRecheckRefusal(null, 'd', false)).toBe('deal_changed');
    expect(hisobRecheckRefusal(now('no_deal', null), 'd', true)).toBe('deal_changed');
    expect(hisobRecheckRefusal(now('closed', 'd'), 'd', false)).toBe('deal_not_open');
    expect(hisobRecheckRefusal(now('in_calc', 'd'), 'd', false)).toBe('already_in_calc');
    expect(hisobRecheckRefusal(now('ok', 'd'), 'd', false)).toBe('deal_has_calc');
  });
  it('a press that started with no own deal stops when the client’s calculation now stands on another card; one on its own deal does not (the ranking’s own rule)', () => {
    expect(hisobRecheckRefusal(now('no_calc', 'd', true), 'd', true)).toBe('calc_elsewhere');
    expect(hisobRecheckRefusal(now('no_calc', 'd', true), 'd', false)).toBeNull();
    expect(hisobRecheckRefusal(now('no_calc', 'd', false), 'd', true)).toBeNull();
  });
});

describe('the press, in the judge’s order (§J9)', () => {
  const action = read('src/app/(protected)/receipts/[id]/hisob/actions.ts');
  const send = bodyOf(action, 'export async function sendToCalcAction(');
  const at = (needle: string) => {
    const i = send.indexOf(needle);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it('the tables first, then the door, then the retry key, then the refusals, then the writes', () => {
    const order = [
      'await sentFromReady()',
      'hisobPrixodFor(receiptId)',
      'if (!mayHisoblatish(actor, facts, targetOwner))',
      'await cardOfNote(noteId, actor.id, clientId)',
      'await rootRequestOfNote(noteId)',
      'await calcOpenRefusal(actor.id, goodsFacts.length)',
      'await bornWithRefusal(receiptId, clientId)',
      'await refileRefusal(actor, receiptId, refileTarget)',
      "if (await prixodInOpenCalc(receiptId)) refusal = 'already_in_calc'",
      'hisobDealChoices(dealIns, ownIn, { mayNew, elsewhere })',
      "!== input.dealsSeen) refusal = 'deal_changed'",
      "return { error: 'section_not_for_uz' }",
      'await mintHisobDeal(',
      'await linkOnce(dealId, bornWith',
      'const opened = await openCalcRequest(',
      'if (opened.existing) return',
      'await queueCalcPrefill(',
      'calcSent:',
      'await requestAsks(opened.id)',
    ].map(at);
    for (let i = 1; i < order.length; i += 1) expect(order[i], String(i)).toBeGreaterThan(order[i - 1]!);
  });

  it('the job carries the prixod it was sent from, its items through the one home with line weights STATED, no zone', () => {
    const open = send.slice(at('const opened = await openCalcRequest('));
    const call = open.slice(0, open.indexOf('ctx,\n    );'));
    expect(call).toContain('sentFromReceiptId: receiptId');
    expect(call).toMatch(/items: landingItems\(\{ goods: goodsFacts, weightKg: goods\.kg, volumeM3: goods\.m3, lineWeightsStated: true \}\)/);
    expect(call).toContain("source: 'card'");
    expect(call).toContain('intakeDoor: null');
    expect(call).toContain('fromCity: prixod.warehouseName');
    expect(call).not.toContain('freightZone');
  });

  it('a success revalidates the card and the list — and the page keeps the form mounted through the re-render', () => {
    // The round's own e2e: a revalidation re-renders THIS page into
    // «already_in_calc», and the page that drew the refusal INSTEAD of the form
    // unmounted «✅ VEDga yuborildi». Without one, the phone's Back drew the card
    // and the list from the router cache with «❌» and «🧮» (the review of the
    // fixes, in a browser). So: both success paths revalidate, and the press's
    // refusal reaches the form as a prop, which draws «✅» first.
    const code = action.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\bredirect\s*\(/);
    expect(code).toMatch(/await linkOnce\(pick\.id, \{\}\);\s*revalidateSent\(receiptId\);\s*return \{ ok: true, linked: true/);
    expect(code).toMatch(/revalidateSent\(receiptId\);\s*return \{ ok: true, dealCode, back, asks \};/);
    const revalidate = bodyOf(code, 'function revalidateSent(');
    expect(revalidate).toContain('revalidatePath(`/receipts/${receiptId}`)');
    expect(revalidate).toContain("revalidatePath('/my-clients/bitimsiz')");
    const page = read('src/app/(protected)/receipts/[id]/hisob/page.tsx').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    const tail = page.slice(page.indexOf('const refusal = '));
    expect(tail).toContain('<HisobSendForm');
    expect(tail).toContain('refused={refusal}');
    expect(tail).not.toContain('hisob-refused');
    expect(tail).not.toMatch(/refusal \?/);
    const form = read('src/app/(protected)/receipts/[id]/hisob/send-form.tsx');
    expect(form.indexOf('if (done) {')).toBeGreaterThan(-1);
    expect(form.indexOf('if (done) {')).toBeLessThan(form.indexOf('if (refused) {'));
  });

  it('every move is the guarded one, from where THIS press read the prixod; the job re-asks the sentence under the client lock', () => {
    const link = send.slice(at('const linkOnce = async'), at('const linkOnce = async') + 800);
    expect(link).toContain('hisob: { clientId, expectDealId: own?.id ?? null }');
    expect(send.match(/await linkReceipt\(/g)).toHaveLength(1);
    expect(send).toContain('await linkOnce(pick.id, {})');
    const open = send.slice(at('const opened = await openCalcRequest('));
    const recheck = open.slice(open.indexOf('sentFromRecheck:'), open.indexOf('ctx,\n    );'));
    expect(recheck).toContain('calcStatesFor(tx, [receiptId], stateOpts)');
    expect(recheck).toMatch(/hisobRecheckRefusal\([\s\S]*dealId,\s*own === null,\s*\)/);
  });

  it('a new deal is the client’s seller’s when the office presses (hisobDealOwner), born with its note', () => {
    expect(send).toMatch(
      /hisobDealOwner\(\{\s*presserId: actor\.id,\s*viaOwn: isHisPrixod\(actor\.id, facts\),\s*clientSeller: await clientSellerFor\(clientId\),\s*\}\)/,
    );
    const mint = read('src/modules/wms/receipts/calc-send-deal.ts');
    const body = bodyOf(mint, 'export async function mintHisobDeal(');
    const tx = body.indexOf('db.transaction(async (tx)');
    expect(body.indexOf('createDealInTx(')).toBeGreaterThan(tx);
    expect(body.indexOf('insertActivityTx(')).toBeGreaterThan(body.indexOf('createDealInTx('));
    expect(body).toContain('id: dealId');
    expect(body.indexOf('ftlReady()')).toBeLessThan(tx);
  });
});
