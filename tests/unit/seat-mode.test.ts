import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buttonsFor, parseCallback } from '@/modules/platform/telegram/staff-bot';
import { bigCustomerText, isBigCustomer } from '@/modules/wms/agent/big-customer';
import { nextInRota } from '@/modules/wms/staff/handover';
import { kpiPayableTo, seatLeftOutOf, type SeatCounting } from '@/modules/wms/staff/seat-mode';

/** «AI mijozlari kimniki» (stage 5 P5): the pure rules, and the list of readers that must ask them. */
const SEAT = 'aaaaaaaa-0000-4000-8000-000000000001';
const OLD = 'aaaaaaaa-0000-4000-8000-000000000003';
const OTHER = 'aaaaaaaa-0000-4000-8000-000000000002';
const counting = (ownership: SeatCounting['ownership'], pay: SeatCounting['pay'] = 'pay', seatId: string | null = SEAT) => ({
  seatId,
  seatIds: seatId === null ? [] : [seatId],
  ownership,
  pay,
});
/** After a move: the number the AI speaks from now, and the one it left. */
const moved = (ownership: SeatCounting['ownership'], pay: SeatCounting['pay'] = 'pay') => ({
  ...counting(ownership, pay),
  seatIds: [SEAT, OLD],
});

describe('who is ranked and who is paid', () => {
  it('leaves the seat out under company and handover only', () => {
    expect(seatLeftOutOf(counting('seller'))).toEqual([]);
    expect(seatLeftOutOf(counting('company'))).toEqual([SEAT]);
    expect(seatLeftOutOf(counting('handover'))).toEqual([SEAT]);
    expect(seatLeftOutOf(counting('company', 'pay', null))).toEqual([]);
  });
  it('a number the AI left is still the AI: neither ranked nor paid under company', () => {
    expect(seatLeftOutOf(moved('company'))).toEqual([SEAT, OLD]);
    expect(kpiPayableTo(moved('company'), OLD)).toBe(false);
    expect(kpiPayableTo(moved('seller', 'shown'), OLD.toUpperCase())).toBe(false);
    expect(kpiPayableTo(moved('seller'), OLD)).toBe(true);
  });
  it('pays the seat only as an ordinary seller, and never touches anybody else', () => {
    expect(kpiPayableTo(counting('seller'), SEAT)).toBe(true);
    expect(kpiPayableTo(counting('seller'), SEAT.toUpperCase())).toBe(true);
    expect(kpiPayableTo(counting('seller', 'shown'), SEAT.toUpperCase())).toBe(false);
    expect(kpiPayableTo(counting('company'), SEAT)).toBe(false);
    for (const mode of ['seller', 'company', 'handover'] as const) {
      expect(kpiPayableTo(counting(mode, 'shown'), OTHER)).toBe(true);
    }
  });
});

describe('the rota', () => {
  const place = (userId: string, rank: number, handed: number, last: number | null) => ({ userId, rank, handed, last });
  it('fewest first, then the longest wait, then the order on the screen', () => {
    expect(nextInRota([])).toBeNull();
    expect(nextInRota([place('a', 1, 0, null), place('b', 2, 0, null)])).toBe('a');
    expect(nextInRota([place('a', 1, 2, 10), place('b', 2, 1, 99)])).toBe('b');
    expect(nextInRota([place('a', 1, 1, 50), place('b', 2, 1, 10)])).toBe('b');
    expect(nextInRota([place('a', 2, 1, 10), place('b', 1, 1, 10)])).toBe('b');
  });
});

describe('«Katta mijoz»', () => {
  it('0 switches it off, the full truck included', () => {
    expect(isBigCustomer({ m3: 500, ftl: true }, 0)).toBe(false);
    expect(isBigCustomer({ m3: 30, ftl: false }, 30)).toBe(true);
    expect(isBigCustomer({ m3: 29.9, ftl: false }, 30)).toBe(false);
    expect(isBigCustomer({ m3: 0, ftl: true }, 30)).toBe(true);
  });
  it('names the receiver, or says that nobody is chosen', () => {
    expect(bigCustomerText({ code: 'GS1', m3: 31.04, ftl: false, toName: 'Ali' })).toContain('shu oy 31 kub');
    expect(bigCustomerText({ code: 'GS1', m3: 0, ftl: true, toName: null })).toContain('odam tanlanmagan');
  });
  it('every button it draws is one the bot can read', () => {
    const drawn = (canPass: boolean) =>
      (buttonsFor('AgentSignal', { ask: 'big_customer', canPass, signalId: SEAT }) ?? []).flat();
    expect(drawn(true)).toHaveLength(2);
    expect(drawn(false)).toHaveLength(1);
    expect(drawn(true).map((b) => parseCallback('callback_data' in b ? b.callback_data : ''))).toEqual([
      { kind: 'big_customer', signalId: SEAT, pass: true },
      { kind: 'big_customer', signalId: SEAT, pass: false },
    ]);
  });
});

/**
 * Every file that reads cargo by its stamped seller, and why it does or does not ask `seat-mode.ts`. DERIVED: a new
 * reader turns this red until somebody has decided whether it pays or ranks the AI.
 */
describe('the readers of the seller stamp', () => {
  const ASKS = [
    'src/app/(protected)/hodimlar/page.tsx',
    'src/app/(protected)/upsale/page.tsx',
    'src/modules/wms/crm/seller-report.ts',
    'src/modules/wms/staff/kpi-service.ts',
    'src/modules/wms/staff/my-month.ts',
    'src/modules/wms/staff/rating.ts',
  ];
  /** Reads, and neither pays nor ranks. */
  const RECORDS: Record<string, string> = {
    'src/modules/wms/agent/kpi.ts': 'the AI measured by itself: its own cargo, whatever the counting mode',
    'src/modules/wms/staff/cargo.ts': 'the reader itself',
  };
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
    });
  const code = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('is exactly the counted list, and each payer or ranker calls the rule', () => {
    const readers = files('src').filter((path) => /\bstampedCargo(ByMonth|BySellerMonth)?\(/.test(code(path)));
    expect(readers.sort()).toEqual([...ASKS, ...Object.keys(RECORDS)].sort());
    for (const path of ASKS) expect(code(path), path).toMatch(/\b(seatLeftOut|seatLeftOutOf|kpiPayableTo)\(/);
  });
});
