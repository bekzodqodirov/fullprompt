import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { notificationLabels } from '@/modules/platform/notifications/labels';
import {
  ARRIVAL_CALC_STATES,
  arrivalWantsHisob,
  RECEIPT_HISOB_BUTTON,
  receiptArrivalText,
} from '@/modules/platform/notifications/receipt-arrival';
import { keyboardAfterButtonRefusal } from '@/modules/platform/notifications/service';
import { httpsOrigin } from '@/modules/platform/notifications/staff-html';
import { buttonsFor, dayButtons, type BotButton } from '@/modules/platform/telegram/staff-bot';
import { CALC_STATES } from '@/modules/wms/receipts/calc-state';
import {
  bitimsizCounts,
  isWarned,
  myBitimsizHref,
  readBitimsizFilters,
  rowsInBitimsizTab,
  wantsHisob,
  type BitimsizRow,
} from '@/modules/wms/receipts/bitimsiz';
import { noCalcLine, sellerNoCalcText } from '@/modules/wms/receipts/bitimsiz-alerts';
import { SELLER_LINES } from '@/modules/wms/issue/waiting-alerts';
import { dailyDigestText } from '@/modules/wms/reports/daily-digest';

/**
 * «Bitimsiz / hisobsiz yuk» — the surfaces (0153, docs/TAX-REFUND-BITIMSIZ.md §J8),
 * pure: «Prixod keldi»'s words and its «🧮 Hisoblatish», the refused keyboard that keeps
 * its callbacks and loses no link, the list's small rules, the morning message and the
 * svodka's line — and the wiring no behaviour can see, source-shape with comments out.
 * The sentence itself is the kernel's and is pinned in bitimsiz-state.integration.test.ts.
 */

const ID = '0f8b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d';
const BASE = {
  receiptId: ID,
  number: 'YW-000123',
  warehouseCode: 'YW',
  clientId: 'c-1',
  clientCode: 'GS777',
  clientName: 'Ali Valiyev',
  lots: [{ letter: 'A', productNameZh: '键盘', productNameRu: 'Klaviatura', boxCount: 5, totalWeightKg: 50, totalVolumeM3: 0.5 }],
};
const uz = notificationLabels('uz');
const dealLineOf = (payload: Record<string, unknown>) =>
  receiptArrivalText({ ...BASE, ...payload }, uz, 'https://x.uz').split('\n')[2];

const savedUrl = process.env.APP_URL;
afterEach(() => {
  if (savedUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = savedUrl;
});

function stripComments(source: string): string {
  return source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}
const read = (path: string) => stripComments(readFileSync(path, 'utf8'));

describe('«Prixod keldi» with the bitimsiz state — one sentence per state', () => {
  it('platform spells the states out, and they are the sentence’s own (never a fifth one the renderer misses)', () => {
    expect([...ARRIVAL_CALC_STATES]).toEqual([...CALC_STATES]);
  });

  it('no deal, no calculation anywhere: attach, or send it for a calculation', () => {
    expect(dealLineOf({ dealState: 'none', calcState: 'no_deal' })).toBe('❌ Bitim yo‘q — biriktiring yoki 🧮 hisoblatishga yuboring');
    const attachable = receiptArrivalText(
      { ...BASE, dealState: 'attachable', calcState: 'no_deal', openDealCodes: ['B-000012'] },
      uz,
      '',
    ).split('\n');
    expect(attachable[2]).toBe('❌ Bitim yo‘q — biriktiring yoki 🧮 hisoblatishga yuboring');
    expect(attachable[3]).toBe('Ochiq bitimlar: B-000012');
  });

  it('no deal, the client’s calculation on another card: attach it THERE — on a deal or on a lead, open or done', () => {
    const at = (kind: 'deal' | 'lead', done: boolean) =>
      dealLineOf({ dealState: 'none', calcState: 'no_deal', calcDealCode: kind === 'deal' ? 'B-000045' : 'Ali aka', calcElsewhere: kind, calcElsewhereDone: done });
    expect(at('deal', false)).toBe('⏳ Mijozning hisobi B-000045 bitimida — shu bitimga biriktiring');
    expect(at('deal', true)).toBe('✔ Mijozning hisobi B-000045 bitimida — shu bitimga biriktiring');
    expect(at('lead', true)).toBe('✔ Mijozning hisobi «Ali aka» lidida — lid bitimga aylanganda shunga biriktiring');
  });

  it('⏳ / ok / ⚠️ — the deal named, the price never', () => {
    expect(dealLineOf({ dealState: 'unpriced', dealCode: 'B-1', calcState: 'in_calc' })).toBe('⏳ B-1 bitimi VEDda hisoblanmoqda');
    expect(dealLineOf({ dealState: 'priced', dealCode: 'B-1', calcState: 'ok' })).toBe('🔗 Bitim: B-1');
    expect(dealLineOf({ dealState: 'priced', dealCode: 'B-1', calcState: 'no_calc' })).toBe(
      '⚠️ B-1 bitimida narx qo‘lda yozilgan — 🧮 hisoblatishga yuboring',
    );
    expect(dealLineOf({ dealState: 'unpriced', dealCode: 'B-1', calcState: 'no_calc' })).toBe(
      '⚠️ B-1 bitimida narx yo‘q — 🧮 hisoblatishga yuboring',
    );
  });

  it('`ok` on a card with NO price (a standing «Готово» answer never writes the card) keeps «💰 narx qo‘ying»; a won/lost deal too', () => {
    // The as-built review: the price control's alarm is folded into this one row, and the
    // first spelling printed «🔗 Bitim» here — the only sentence that said «no price» was gone.
    expect(dealLineOf({ dealState: 'unpriced', dealCode: 'B-1', calcState: 'ok' })).toBe('💰 B-1 bitimida narx yo‘q — narx qo‘ying');
    expect(dealLineOf({ dealState: 'unpriced', dealCode: 'B-1', calcState: 'closed' })).toBe('💰 B-1 bitimida narx yo‘q — narx qo‘ying');
    expect(dealLineOf({ dealState: 'priced', dealCode: 'B-1', calcState: 'closed' })).toBe('🔗 Bitim: B-1');
  });

  it('a row WITHOUT the state — written before 0153, or one migration behind — reads exactly as before (#688)', () => {
    expect(dealLineOf({ dealState: 'none' })).toBe('⚠️ Narxlangan bitimi yo‘q — narxlatib qo‘ying');
    expect(dealLineOf({ dealState: 'unpriced', dealCode: 'B-1' })).toBe('💰 B-1 bitimida narx yo‘q — narx qo‘ying');
    expect(dealLineOf({ dealState: 'priced', dealCode: 'B-1' })).toBe('🔗 Bitim: B-1');
    // …and a state nothing spells is no state.
    expect(dealLineOf({ dealState: 'none', calcState: 'pending' })).toBe('⚠️ Narxlangan bitimi yo‘q — narxlatib qo‘ying');
  });

  it('in the reader’s language', () => {
    const ru = receiptArrivalText({ ...BASE, dealState: 'priced', dealCode: 'B-1', calcState: 'no_calc' }, notificationLabels('ru'), '');
    expect(ru).toContain('⚠️ В сделке B-1 цена вписана вручную — 🧮 отправьте на расчёт');
  });
});

describe('«🧮 Hisoblatish» — its own row after 📎, a URL, only where a calculation is the answer', () => {
  const ask = [{ text: '📝 Savollarga javob', callback_data: `pq:o:${ID}` }];
  const files = [{ text: '📎 Fayl qo‘shish', callback_data: `pf:${ID}` }];
  const hisob = [{ text: RECEIPT_HISOB_BUTTON, url: `https://gsrwms.uz/receipts/${ID}/hisob` }];
  const rows = (payload: Record<string, unknown>) => buttonsFor('ReceiptConfirmed', { receiptId: ID.toUpperCase(), ...payload });

  it('no deal (no calculation elsewhere) and no_calc, on an https origin', () => {
    process.env.APP_URL = 'https://gsrwms.uz/';
    expect(RECEIPT_HISOB_BUTTON).toBe('🧮 Hisoblatish');
    expect(rows({ dealState: 'none', calcState: 'no_deal' })).toEqual([ask, files, hisob]);
    expect(rows({ dealState: 'priced', dealCode: 'B-1', calcState: 'no_calc' })).toEqual([ask, files, hisob]);
    // The claim door's row too, and under the alarm's type.
    expect(buttonsFor('UnquotedCargo', { receiptId: ID, dealState: 'none', calcState: 'no_deal', via: 'assign' })).toEqual([ask, files, hisob]);
  });

  it('never for ⏳, ok, a calculation elsewhere, or a row with no state', () => {
    process.env.APP_URL = 'https://gsrwms.uz';
    expect(rows({ dealState: 'unpriced', dealCode: 'B-1', calcState: 'in_calc' })).toEqual([ask, files]);
    expect(rows({ dealState: 'priced', dealCode: 'B-1', calcState: 'ok' })).toEqual([ask, files]);
    expect(rows({ dealState: 'none', calcState: 'no_deal', calcElsewhere: 'deal', calcDealCode: 'B-9' })).toEqual([ask, files]);
    expect(rows({ dealState: 'none' })).toEqual([ask, files]);
    expect(buttonsFor('ReceiptConfirmed', { receiptId: ID })).toBeNull();
    expect(arrivalWantsHisob('ReceiptConfirmed', { calcState: 'no_deal' })).toBe(false);
  });

  it('no https origin, no URL button — a refused one would take the message with it', () => {
    for (const url of ['http://localhost:3000', '', 'not a url']) {
      process.env.APP_URL = url;
      expect(rows({ dealState: 'none', calcState: 'no_deal' })).toEqual([ask, files]);
    }
    delete process.env.APP_URL;
    expect(rows({ dealState: 'none', calcState: 'no_deal' })).toEqual([ask, files]);
  });

  it('ONE test of «may this be a URL button»: the day list asks it too', () => {
    expect(httpsOrigin('https://gsrwms.uz/a/b')).toBe('https://gsrwms.uz');
    expect(httpsOrigin('http://gsrwms.uz')).toBeNull();
    const task = { id: '00000000-0000-4000-8000-000000000001', title: 'Hisob', calc: '11111111-2222-4333-8444-555555555555' };
    expect(dayButtons([task], 'https://gsrwms.uz/')).toEqual([
      [{ text: '🧮 Hisob', url: 'https://gsrwms.uz/hisoblash/11111111-2222-4333-8444-555555555555' }],
    ]);
  });
});

describe('a refused keyboard keeps its callbacks and loses no link', () => {
  const callbacks: BotButton[][] = [[{ text: '📝 Savollarga javob', callback_data: `pq:o:${ID}` }], [{ text: '📎 Fayl qo‘shish', callback_data: `pf:${ID}` }]];
  const hisob: BotButton[] = [{ text: '🧮 Hisoblatish', url: `https://x.uz/receipts/${ID}/hisob` }];
  const open: BotButton[] = [{ text: '🔗 Bitim biriktirish', url: `https://x.uz/receipts/${ID}#bitim` }];

  it('the URL rows go, every URL goes into the text — the lifted card link bare, the others with their words', () => {
    const after = keyboardAfterButtonRefusal('<b>Prixod</b>', [...callbacks, hisob, open], `https://x.uz/receipts/${ID}#bitim`);
    expect(after.rows).toEqual(callbacks);
    expect(after.html).toBe(
      `<b>Prixod</b>\n🧮 Hisoblatish: https://x.uz/receipts/${ID}/hisob\nhttps://x.uz/receipts/${ID}#bitim`,
    );
  });

  it('a mixed row keeps its callback; a keyboard of links alone leaves none', () => {
    const mixed: BotButton[][] = [[{ text: '✅', callback_data: 'tb:1' }, { text: 'Go', url: 'https://x.uz/a' }]];
    expect(keyboardAfterButtonRefusal('t', mixed, null)).toEqual({ html: 't\nGo: https://x.uz/a', rows: [[{ text: '✅', callback_data: 'tb:1' }]] });
    expect(keyboardAfterButtonRefusal('t', [hisob], null).rows).toEqual([]);
  });

  it('the hand-made attempt is taken for ANY url button, not only a lifted card link', () => {
    const service = read('src/modules/platform/notifications/service.ts');
    const fn = service.slice(service.indexOf('async function deliverStaffMessage('));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body).toContain("if (!rows.some((row) => row.some((button) => 'url' in button))) {");
    expect(body).not.toContain('if (!message.url) {');
    expect(body).toContain('const after = keyboardAfterButtonRefusal(message.html, rows, message.url);');
    expect(body).toContain('replyMarkup: keyboardOf(after.rows)');
  });
});

const row = (over: Partial<BitimsizRow> = {}): BitimsizRow => ({
  receiptId: 'r-1',
  number: 'YW-1',
  clientId: 'c-1',
  clientCode: 'GS777',
  clientName: 'Ali',
  sellerId: 's-1',
  sellerName: 'Dilnoza',
  sellerLive: true,
  warehouseId: 'w-1',
  warehouseCode: 'YW',
  receivedAt: new Date('2026-11-20T05:00:00Z'),
  days: 3,
  goods: 'Klaviatura',
  moreKinds: 0,
  state: 'no_deal',
  typed: false,
  dealId: null,
  dealCode: null,
  elsewhere: null,
  attachable: false,
  refile: { clientManagerId: 's-1', stampedSellerId: 's-1', standingDealId: null, standingDealOwnerId: null },
  ...over,
});

describe('the list’s small rules', () => {
  it('❌ and ⚠️ are counted; ⏳ is listed and never counted; «Sotuvchisiz» is a warned row nobody hears', () => {
    const rows = [
      row(),
      row({ state: 'no_calc', dealId: 'd', dealCode: 'B-1' }),
      row({ state: 'in_calc', dealId: 'd', dealCode: 'B-1', sellerLive: false }),
      row({ sellerLive: false, sellerId: null }),
    ];
    expect(bitimsizCounts(rows)).toEqual({ noDeal: 2, noCalc: 1, inCalc: 1, sellerless: 1 });
    expect(rows.map(isWarned)).toEqual([true, true, false, true]);
    expect(rowsInBitimsizTab(rows, 'bitim')).toHaveLength(2);
    expect(rowsInBitimsizTab(rows, 'hisob')).toHaveLength(1);
    expect(rowsInBitimsizTab(rows, 'kutish')).toHaveLength(1);
    expect(rowsInBitimsizTab(rows, 'hammasi')).toHaveLength(4);
  });

  it('🧮 is the answer for a deal-less prixod with no calculation elsewhere and for ⚠️ — never ⏳, never «hisob bor»', () => {
    expect(wantsHisob(row())).toBe(true);
    expect(wantsHisob(row({ state: 'no_calc' }))).toBe(true);
    expect(wantsHisob(row({ state: 'in_calc' }))).toBe(false);
    expect(
      wantsHisob(row({ elsewhere: { kind: 'deal', id: 'd', label: 'B-9', ownerName: null, state: 'done', leadOwnerId: null } })),
    ).toBe(false);
  });

  it('a seller filter is honoured only for whoever reads every client (#514), and only in its shapes', () => {
    const uuid = '0f8b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d';
    expect(readBitimsizFilters({ sotuvchi: uuid, holat: 'hisob' }, { seesAll: true })).toEqual({ tab: 'hisob', sellerId: uuid });
    expect(readBitimsizFilters({ sotuvchi: 'none' }, { seesAll: true })).toEqual({ tab: 'hammasi', sellerId: 'none' });
    expect(readBitimsizFilters({ sotuvchi: uuid }, { seesAll: false }).sellerId).toBeNull();
    expect(readBitimsizFilters({ sotuvchi: "x' OR 1=1", holat: 'all' }, { seesAll: true })).toEqual({ tab: 'hammasi', sellerId: null });
  });

  it('the home row names its reader only when the bare page would open the whole company', () => {
    expect(myBitimsizHref({ id: 'me', seesAll: false })).toBe('/my-clients/bitimsiz');
    expect(myBitimsizHref({ id: 'me', seesAll: true })).toBe('/my-clients/bitimsiz?sotuvchi=me');
  });
});

describe('the seller’s morning message', () => {
  const link = 'https://gsrwms.uz/my-clients/bitimsiz?sotuvchi=s-1';

  it('the headline, three blocks, the list LAST — and never a figure', () => {
    const text = sellerNoCalcText({
      link,
      rows: [
        row({ moreKinds: 2 }),
        row({ number: 'YW-2', elsewhere: { kind: 'deal', id: 'd', label: 'B-45', ownerName: null, state: 'open', leadOwnerId: null } }),
        row({ number: 'YW-3', state: 'no_calc', dealId: 'd', dealCode: 'B-50', typed: true }),
      ],
    });
    const lines = text.split('\n');
    expect(lines[0]).toBe('📦 Bitimsiz / hisobsiz yuk: ❌ 2 · ⚠️ 1');
    expect(lines).toContain('• GS777 Ali — YW-1 · Klaviatura +2 · YW · 3 kun');
    expect(lines).toContain('• GS777 Ali — YW-2 · Klaviatura · YW · 3 kun — ⏳ B-45 bitimi');
    expect(lines).toContain('• GS777 Ali — YW-3 · Klaviatura · YW · 3 kun — B-50 (narx qo‘lda yozilgan)');
    expect(lines.at(-1)).toBe(`🔗 ${link}`);
    expect(text).not.toMatch(/\$|USD/);
  });

  it(`stops at ${SELLER_LINES} lines and COUNTS the rest`, () => {
    const many = Array.from({ length: SELLER_LINES + 7 }, (_, i) => row({ number: `YW-${i}` }));
    const lines = sellerNoCalcText({ link, rows: many }).split('\n');
    expect(lines.filter((l) => l.startsWith('• '))).toHaveLength(SELLER_LINES);
    expect(lines).toContain('… yana 7 ta');
    expect(lines.at(-1)).toBe(`🔗 ${link}`);
  });

  it('a lead elsewhere is named as the lead', () => {
    expect(
      noCalcLine(row({ elsewhere: { kind: 'lead', id: 'l', label: 'Ali aka', ownerName: null, state: 'done', leadOwnerId: null } })),
    ).toBe('• GS777 Ali — YW-1 · Klaviatura · YW · 3 kun — ✔ «Ali aka» lidi');
  });
});

describe('the 09:00 svodka’s line', () => {
  it('sits before the waiting section, whose link stays the LAST line — and is drawn only when there is one', () => {
    const waiting = ['⏳ Olib ketilmagan yuk (5+ kun): 1 mijoz, 2 kor.', '🔗 https://x.uz/my-clients/olib-ketilmagan'];
    const text = dailyDigestText({
      agingDays: 7,
      staleDays: 30,
      unclaimed: [],
      stale: [],
      bitimsiz: '📦 Bitimsiz / hisobsiz yuk: ❌ 3 · ⚠️ 2 (sotuvchisiz 1)',
      waiting,
    });
    const lines = text.split('\n');
    expect(lines.indexOf('📦 Bitimsiz / hisobsiz yuk: ❌ 3 · ⚠️ 2 (sotuvchisiz 1)')).toBeLessThan(lines.indexOf(waiting[0]!));
    expect(lines.at(-1)).toBe(waiting[1]);
    expect(dailyDigestText({ agingDays: 7, staleDays: 30, unclaimed: [], stale: [], bitimsiz: null })).not.toContain('Bitimsiz');
  });

  it('never sends the svodka by itself: the empty check does not count it (SENT-7)', () => {
    const digest = read('src/modules/wms/reports/daily-digest.ts');
    expect(digest).toContain('if (unclaimed.length === 0 && stale.length === 0 && waiting.length === 0) return false;');
    const check = digest.slice(digest.indexOf('if (unclaimed.length === 0'));
    expect(check.slice(0, check.indexOf(';'))).not.toContain('bitimsiz');
    // Read before the check, in its own catch: a failure costs the line only.
    expect(digest.indexOf('noCalcDigestLine(')).toBeLessThan(digest.indexOf('if (unclaimed.length === 0'));
    expect(digest).toMatch(/try \{\s*bitimsiz = await noCalcDigestLine\(/);
  });
});

describe('the wiring no behaviour can see', () => {
  const ALERTS = read('src/modules/wms/receipts/bitimsiz-alerts.ts');
  const body = (source: string, name: string) => {
    const at = source.indexOf(`export async function ${name}(`);
    expect(at, name).toBeGreaterThanOrEqual(0);
    return source.slice(at, source.indexOf('\n}\n', at));
  };

  it('the sweep: the probe first, the list once, then per seller claim → message inside its own try', () => {
    const sweep = body(ALERTS, 'sweepCargoNoCalc');
    expect(sweep.indexOf('calcStateOptions()')).toBeLessThan(sweep.indexOf('bitimsizCargo('));
    expect(sweep).toContain('if (!calcOpts.sentFrom) return');
    const loop = sweep.slice(sweep.indexOf('for (const [sellerId, sellerRows] of bySeller)'));
    expect(loop.indexOf('try {')).toBeGreaterThan(-1);
    expect(loop.indexOf('try {')).toBeLessThan(loop.indexOf('claimNoCalcAlert('));
    expect(loop.indexOf('claimNoCalcAlert(')).toBeLessThan(loop.indexOf('notifyStaffTelegram('));
    expect(loop).toContain('if (isServerBehind(err)) throw err;');
    // The type as a LITERAL (the every-type-is-mutable fence reads it), and nobody who cannot sign in.
    expect(sweep).toContain("type: 'CargoNoCalc'");
    expect(sweep).toContain('if (!isWarned(row) || !row.sellerLive || !row.sellerId) continue;');
    expect(ALERTS).not.toMatch(/db\.transaction\(/);
  });

  it('the claim is one per seller per Tashkent day, its day and time bound from asOf — never now()', () => {
    const claim = body(ALERTS, 'claimNoCalcAlert');
    expect(claim).toContain('${tashkentDay(asOf)}::date, ${asOf.toISOString()}::timestamptz');
    expect(claim).toContain('ON CONFLICT (user_id, day) DO NOTHING');
    expect(claim).not.toContain('now()');
  });

  it('09:05 Tashkent, by name in the one registration list', () => {
    expect(ALERTS).toContain("await boss.schedule(JOB_CARGO_NO_CALC, '5 4 * * *');");
    expect(readFileSync('src/modules/wms/receipts/bitimsiz-alerts.ts', 'utf8')).toContain('09:05 Asia/Tashkent = 04:05 UTC');
    expect(read('src/modules/platform/jobs/boss.ts')).toContain(
      "['cargo-no-calc', async (b) => (await import('../../wms/receipts/bitimsiz-alerts')).registerCargoNoCalcWorker(b)],",
    );
  });

  it('the page asks the olib-ketilmagan door and book, verbatim, and the probe before the read', () => {
    const page = read('src/app/(protected)/my-clients/bitimsiz/page.tsx');
    expect(page).toMatch(/if \(!mayOpenMyClients\(actor\)\) redirect\('\/'\);/);
    expect(page).toContain('const scope = uncollectedScope(actor);');
    expect(page).toContain('readBitimsizFilters(params, { seesAll: scope.seesAll })');
    expect(page.indexOf('calcStateOptions()')).toBeLessThan(page.indexOf('bitimsizCargo('));
    expect(page).toContain('if (!opts.sentFrom) {');
    // The company read JIT off with a budget; a seller's own on the pool.
    expect(page).toMatch(/withoutJit\(\(exec\) => bitimsizCargo\(exec, query\), \{ timeoutMs: OFFICE_BUDGET_MS \}\)/);
    // The 🧮 asks the send page's own door over the row's facts; «🔗» only for an attachable no-deal row.
    expect(page).toContain('hisob={wantsHisob(row) && mayHisoblatish(actor, row.refile)}');
    expect(page).toContain("const attach = row.state === 'no_deal' && row.attachable;");
    // Never a stored name — the goods field.
    expect(page).not.toMatch(/productNameRu|product_name_ru/);
  });

  it('the home rows: the seller’s OWN clients and the logist’s «Sotuvchisiz», both JIT off within a budget; both behind the probe', () => {
    const flows = read('src/modules/wms/home/role-flows.ts');
    // The seller's row is budgeted too: the whole home waits on it (the as-built review
    // measured the first spelling of the sentence at 5.5 s here).
    expect(flows).toMatch(
      /withoutJit\(\s*\(exec\) =>\s*bitimsizCargo\(exec, \{ asOf: opts\.asOf \?\? new Date\(\), ownerId: actorId, warehouseIds: undefined, opts: calcOpts \}\),\s*\{ timeoutMs: SELLER_BITIMSIZ_BUDGET_MS \},?\s*\)/,
    );
    expect(flows).not.toMatch(/bitimsizCargo\(db\b/);
    expect(flows).toMatch(/withoutJit\(\s*\(exec\) =>\s*bitimsizCargo\(exec, \{[\s\S]{0,200}sellerId: 'none',[\s\S]{0,80}\{ timeoutMs: UNBILLED_BUDGET_MS \}/);
    expect(flows.match(/calcOpts\.sentFrom\s*\?/g)).toHaveLength(2);
    const home = read('src/app/(protected)/page.tsx');
    expect(home).toContain('testid="sales-flow-bitimsiz"');
    expect(home).toContain('href={flow.bitimsizHref}');
    expect(home).toContain('testid="logist-flow-bitimsiz"');
    expect(home).toContain('{flow.bitimsizOn && (');
  });

  it('both «Prixod keldi» doors ask the probes BEFORE their transaction and write the state through one spelling', () => {
    for (const [file, fn] of [
      ['src/modules/wms/receipts/service.ts', 'confirmReceipt'],
      ['src/modules/wms/receipts/edit.ts', 'assignReceiptClient'],
    ] as const) {
      const source = read(file);
      const at = source.indexOf(`export async function ${fn}(`);
      const door = source.slice(at, source.indexOf('\n}\n', at));
      const probe = door.indexOf('await calcStateOptions()');
      expect(probe, file).toBeGreaterThan(-1);
      expect(probe, file).toBeLessThan(door.indexOf('db.transaction('));
      expect(door, file).toMatch(/calc: calcProbe\??\.sentFrom \? \{ receiptId(?:: receipt!\.id)?, leadAbout: calcProbe\.leadAbout \} : null/);
      expect(door, file).toContain('receiptCalcPayload(deal)');
    }
    // `sentFrom: false` — a prixod being confirmed was sent nowhere — in a savepoint.
    const dealState = read('src/modules/wms/receipts/deal-state.ts');
    expect(dealState).toContain('calcStatesFor(sp, [ask.receiptId], { sentFrom: false, leadAbout: ask.leadAbout })');
    expect(dealState).toContain('await tx.transaction(async (sp) =>');
  });
});
