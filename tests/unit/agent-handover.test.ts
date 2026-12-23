import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  handOverExecutor,
  handoverCheck,
  handoverDue,
  handoverNote,
  handoverTitle,
  readHandoverArgs,
  type CustomerLine,
  type HandoverPart,
} from '@/modules/wms/agent/handover-ask';
import { handOverMissing } from '@/modules/wms/agent/tools';

/** «Topshirish» (stage 3a P3), its pure half: what must be said before a request is anybody's task, and what the task says. */
const id = (n: number) => `0190aaaa-0000-7000-8000-00000000000${n}`;
const L = (n: number, text: string): CustomerLine => ({ id: id(n), text });
const NO_CARD = { phone: false, phoneConfirmed: false };
const work = { hours: { startMin: 540, endMin: 1140 }, days: { from: 1, to: 6 } };

describe('what each request must hold (the owner’s own lists)', () => {
  it('a call-back asks for the number alone; the hour is kept when he said it', () => {
    expect(handoverCheck('callback', {}, NO_CARD).missing).toEqual(['mijozning telefon raqami']);
    const out = handoverCheck('callback', { phone: L(1, '+998 90 123 45 67'), time: L(2, 'ertaga 11 da') }, NO_CARD);
    expect(out).toEqual({ missing: [], lines: { phone: id(1), time: id(2) }, cardPhone: false });
  });
  it('the card’s number is called only when he confirmed it — and only where the card has one', () => {
    expect(handoverCheck('callback', {}, { phone: true, phoneConfirmed: false }).missing).toHaveLength(1);
    expect(handoverCheck('callback', {}, { phone: true, phoneConfirmed: true })).toMatchObject({ missing: [], cardPhone: true });
    expect(handoverCheck('callback', {}, { phone: false, phoneConfirmed: true }).missing).toHaveLength(1);
    // The number he types outranks the card's.
    expect(handoverCheck('callback', { phone: L(1, '901234567') }, { phone: true, phoneConfirmed: true })).toMatchObject({ cardPhone: false, lines: { phone: id(1) } });
  });
  it('a pickup: the factory, the person there WITH a number, the goods, when it is ready', () => {
    expect(handoverCheck('pickup', {}, NO_CARD).missing).toEqual([
      'zavod nomi va manzili',
      'zavoddagi odam va uning telefon raqami',
      'qanday tovar',
      'yuk qachon tayyor bo‘lishi',
      'mijozning telefon raqami',
    ]);
    const all = { factory: L(1, 'Yongkang, Hua Dong zavodi'), contact: L(2, 'Li 13800001111'), goods: L(3, 'termos'), ready: L(4, 'juma') };
    expect(handoverCheck('pickup', all, { phone: true, phoneConfirmed: false })).toMatchObject({ missing: [], cardPhone: true });
    // A name with no number is nobody a driver can reach.
    expect(handoverCheck('pickup', { ...all, contact: L(2, 'Li degan odam') }, { phone: true, phoneConfirmed: false }).missing).toEqual(['zavoddagi odam va uning telefon raqami']);
  });
  it('a purchase: what, how many, for how much; a part of another request is dropped', () => {
    expect(handoverCheck('buying', { factory: L(9, 'x') }, { phone: true, phoneConfirmed: false }).missing).toEqual([
      'qanday tovar',
      'nechta (miqdori)',
      'necha pulga (mo‘ljallagan puli)',
    ]);
    const one = L(1, '200 ta krossovka, 3000 dollarga');
    expect(handoverCheck('buying', { goods: one, amount: one, budget: one, factory: one }, { phone: true, phoneConfirmed: false }).lines).toEqual({
      goods: id(1),
      amount: id(1),
      budget: id(1),
    });
  });
  it('an empty line is not an answer, and the model is told what to ask in one message', () => {
    expect(handoverCheck('buying', { goods: L(1, '  '), amount: L(2, '5 ta'), budget: L(3, '100$') }, { phone: true, phoneConfirmed: false }).missing).toEqual(['qanday tovar']);
    expect(handOverMissing(['qanday tovar', 'x'])).toContain('bitta xabarda so\'ra: qanday tovar; x');
  });
});

describe('what the task says', () => {
  const note = (lines: { part: HandoverPart | null; text: string }[], cardPhone: string | null = null) => handoverNote({ lines, cardPhone });
  it('his own words byte for byte, one message once, his number apart', () => {
    const text = 'Zavod  «Hua Dong», Yongkang — Li 13800001111';
    const out = note([{ part: 'factory', text }, { part: 'contact', text }]);
    expect(out.split('Yongkang').length - 1).toBe(1);
    expect(out).toContain('Zavod  «Hua Dong», Yongkang');
    expect(out).toMatch(/☎️ .*13800001111/u);
  });
  it('no price stands in it but the budget of a purchase, called his words', () => {
    const out = note([
      { part: 'goods', text: 'krossovka, siz 110 dollar degandingiz' },
      { part: 'budget', text: '3000 dollargacha' },
    ]);
    expect(out).not.toContain('110');
    expect(out).toContain('💵 Mo‘ljallagan puli (mijoz aytgan): «3000 dollargacha»');
  });
  it('the card’s number is its last four digits and nothing more', () => {
    const out = note([], '+998 97 123-45-67');
    expect(out).toContain('••• 4567');
    expect(out.replace(/\D/gu, '')).toBe('4567');
  });
  it('a long customer never cuts the title past the column', () => {
    expect([...handoverTitle('pickup', 'я'.repeat(400))].length).toBeLessThanOrEqual(200);
  });
});

describe('by when', () => {
  it('today until 17:00; from then on the next working day, never a Sunday', () => {
    expect(handoverDue(new Date('2026-12-23T16:59:00+05:00'), work)).toBe('2026-12-23T19:00');
    expect(handoverDue(new Date('2026-12-23T17:00:00+05:00'), work)).toBe('2026-12-24T19:00');
    expect(handoverDue(new Date('2026-12-26T18:00:00+05:00'), work)).toBe('2026-12-28T19:00');
  });
});

describe('the act', () => {
  const raw = { kind: 'pickup', lines: { factory: id(1).toUpperCase(), junk: 'x' }, cardPhone: true };
  it('reads its own arguments back unchanged, and refuses what is not one of ours', () => {
    const args = readHandoverArgs(raw)!;
    expect(args).toEqual({ kind: 'pickup', lines: { factory: id(1) }, cardPhone: true });
    expect(readHandoverArgs(args)).toEqual(args);
    for (const bad of [null, {}, { kind: 'discount' }, { kind: 'callback', lines: { phone: '+998901234567' } }]) expect(readHandoverArgs(bad)).toBeNull();
  });
  it('one request a run and a kind: twice by one run is one act, another run is another', () => {
    const p = handOverExecutor.parse(raw);
    if (!p.ok) throw new Error('refused');
    const key = (runId: string | null) => p.act.idemKey({ managerUserId: 'm', peerId: 7n, runId, anchorTgMessageId: 5n } as never);
    expect(key('r1')).toBe(key('r1'));
    expect(key('r1')).not.toBe(key('r2'));
    expect(key(null)).toContain(':a5:');
  });
});

it('no person, role or id is written in these files — who receives a request is chosen on a screen', () => {
  for (const f of ['handover', 'handover-ask', 'colleague-client']) {
    const src = readFileSync(`src/modules/wms/agent/${f}.ts`, 'utf8');
    expect(src, f).not.toMatch(/['"`][0-9a-f]{8}-[0-9a-f]{4}-/iu);
    expect(src, f).not.toMatch(/['"`](super_admin|admin|accountant|ved_manager|logist|sales_manager|warehouse_\w+)['"`]/u);
  }
});
