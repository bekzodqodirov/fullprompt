import { describe, expect, it } from 'vitest';
import type { AutoCardState } from '@/modules/wms/agent/auto-send';
import { renderDraftCardFull, type DraftRow } from '@/modules/wms/agent/card-io';
import { LOST_WORDS_NOTE } from '@/modules/wms/agent/card-reader';
import type { CardSight } from '@/modules/wms/agent/speakers';

/**
 * Law 4 on the card's WORDS (stage 1b review, LEAK-1): a seller (`own`) and the VED (`none`) never read that the
 * price was the VED's figure with a markup on it — not in the title, not in a status line, not in the auto line,
 * not in a ledger source, not in what the card says after the send. The relation between the two figures is the
 * owner's alone (`all`), who keeps every word he reads today.
 *
 * The pattern is written HERE, not imported: a test anchored on the fix's own list would pass with the list empty.
 */
const VED_WORDS = /ustama|VED\s+narx|VED\s+chegirma|VED\s+\d/iu;
const BELOW: readonly CardSight[] = ['own', 'none'];

/** A Tashkent wall-clock time as the instant it is (UTC+5, no daylight saving). */
const tk = (local: string) => new Date(`${local}:00+05:00`);
const ID = '0193f0aa-0000-7000-8000-00000000d001';
const REQUEST = '0193f0aa-0000-7000-8000-00000000c001';

const auto = (over: Partial<AutoCardState>): AutoCardState => ({
  state: 'refused',
  dueAt: null,
  outcome: null,
  reasons: [],
  feedback: null,
  ...over,
});

const calcPrices = (rule: string) => [{ requestId: REQUEST, section: 'yolkira', anchor: 'answer', anchorId: REQUEST, rule, total: 1359 }];

const row = (over: Record<string, unknown>, policy: Record<string, unknown> = {}) =>
  ({
    id: ID,
    status: 'pending',
    kind: 'reply',
    blocked: false,
    finalBody: null,
    proposedBody: "5 kub yukingiz uchun Toshkentgacha yo'lkira 1 359 $ bo'ladi.",
    glossUz: null,
    needsOwner: false,
    ownerQuestion: null,
    actions: [],
    policy: {
      card: { customerLabel: 'GS777 · Ali', lastOut: null, customerLines: ['14:29 Narxi qancha?'] },
      ...policy,
    },
    actionStatus: null,
    actionError: null,
    decidedBy: null,
    updatedAt: tk('2026-12-16T14:30'),
    ...over,
  }) as unknown as DraftRow;

const outbox = (over: Record<string, unknown>) =>
  ({ status: 'cancelled', lastError: null, nextStepAt: new Date(), sentAt: null, readDone: true, ...over }) as never;

/** A reply quoting the VED's price (a `calc_price` mark in its memory) — the card titles it as such. */
const quoting = (rule: string) => ({ memory: { calcPrices: calcPrices(rule) } });

/** The card as each sight reads it; the owner's own copy must still carry `allMust`. */
function expectSightWords(draw: (sight: CardSight) => string, allMust: string): void {
  const all = draw('all');
  expect(all, 'the owner’s copy').toContain(allMust);
  for (const sight of BELOW) {
    const text = draw(sight);
    expect(text, `${sight}: ${text}`).not.toMatch(VED_WORDS);
  }
}

describe('law 4 on the card’s words — nothing below the owner’s sight says «VED narxi» or «ustama» (LEAK-1)', () => {
  it('the title of a card quoting the VED’s price, with a markup and without', () => {
    expectSightWords((sight) => renderDraftCardFull(row({}, quoting('percent:10')), null, [], { sight }).text, '🧮 VED narxi + ustama');
    expectSightWords((sight) => renderDraftCardFull(row({}, quoting('none')), null, [], { sight }).text, '🧮 VED narxi (ustamasiz)');
  });

  it('the auto line that names the markup check (gate `markup_unconfirmed`)', () => {
    expectSightWords(
      (sight) => renderDraftCardFull(row({}), null, [], { sight, auto: auto({ reasons: ['markup_unconfirmed'] }) }).text,
      'ustama o‘zgargan',
    );
  });

  it('the auto line that names a moved price (press refusal `calc_price_moved`)', () => {
    expectSightWords(
      (sight) => renderDraftCardFull(row({}), null, [], { sight, auto: auto({ outcome: 'calc_price_moved' }) }).text,
      'VED javobi yoki ustama o‘zgardi',
    );
  });

  it('a send the pump cancelled because the price moved', () => {
    expectSightWords(
      (sight) => renderDraftCardFull(row({ status: 'approved' }), outbox({ lastError: 'calc_price_moved' }), [], { sight }).text,
      'VED javobi yoki ustama o‘zgardi',
    );
  });

  it('a card the markup moved under (`stale: markup`)', () => {
    expectSightWords(
      (sight) => renderDraftCardFull(row({ status: 'superseded' }, { stale: 'markup' }), null, [], { sight }).text,
      '💱 Ustama o‘zgardi',
    );
  });

  it('a card a later message superseded, still quoting the VED’s price', () => {
    expectSightWords(
      (sight) => renderDraftCardFull(row({ status: 'superseded' }, quoting('percent:10')), null, [], { sight }).text,
      '↪️ VED narxi yuborilmadi',
    );
  });

  it('what the card says after the send — the price not written onto the deal', () => {
    const afterSent = {
      at: tk('2026-12-16T14:35').toISOString(),
      offer: ['💳 Kartaga yozilmadi: VED chegirma bergan — ustamali narx kartaga yozilmaydi', '💳 Kartaga yozilmadi: narx VED narxidan past chiqdi'],
    };
    expectSightWords(
      (sight) => renderDraftCardFull(row({ status: 'approved' }, { afterSent }), outbox({ status: 'sent', sentAt: tk('2026-12-16T14:35') }), [], { sight }).text,
      'VED chegirma bergan',
    );
  });

  it('a ledger line whose source is the VED’s price with the markup', () => {
    const ledger = [
      { raw: '1 359 $', kind: 'money', source: 'VED narxi (ustama bilan)', currency: 'USD', origin: 'tool', tool: 'calc_price', role: 'total' },
    ];
    expectSightWords((sight) => renderDraftCardFull(row({}, { ledger }), null, [], { sight }).text, 'VED narxi (ustama bilan)');
  });

  it('the customer’s own words and the reply are never re-worded — only what the system wrote', () => {
    const customer = 'VED narxi qancha? ustama bormi?';
    const text = renderDraftCardFull(
      row({ proposedBody: 'Ustama haqida keyinroq aytaman.' }, { card: { customerLabel: 'GS777 · Ali', lastOut: null, customerLines: [customer] } }),
      null,
      [],
      { sight: 'own' },
    ).text;
    expect(text).toContain(customer);
    expect(text).toContain('Ustama haqida keyinroq aytaman.');
  });
});

describe('what a person had written and never went, as the next card quotes it (third check, P3)', () => {
  const BOSS = '0193f0aa-0000-7000-8000-00000000000a';
  const DEPUTY = '0193f0aa-0000-7000-8000-00000000000b';
  const reader = (id: string, sole = false) => ({ id, sole, names: new Map([[BOSS, 'Bekzod'], [DEPUTY, 'Sardor']]) });
  const lost = (text: string, over: Record<string, unknown> = {}) => ({
    lostWords: { by: BOSS, kind: 'price', text, ...over },
    notes: [LOST_WORDS_NOTE],
    noteCodes: ['own_words_replaced'],
  });
  const said = (d: DraftRow, opts: Parameters<typeof renderDraftCardFull>[3]) =>
    renderDraftCardFull(d, null, [], opts)
      .text.split('\n')
      .filter((l) => l.includes('KETMADI'));

  it('a price the cut runs through is masked before it — half a figure is still a figure (law 4)', () => {
    // The 160th character falls inside «1 250 $» of his ✏️ words: cut first, «… 1 2…» is no money the mask would know.
    const text = `${'Yukingiz bo‘yicha '.repeat(9).slice(0, 156)} 1 250 $ bo‘ladi, ertaga jo‘natamiz.`;
    const d = row({}, lost(text, { kind: 'words' }));
    expect(said(d, { sight: 'all', reader: reader(BOSS) })[0]).toMatch(/Siz yozgan matn mijozga KETMADI: «.* 1 2…»/u);
    const [ved] = said(d, { sight: 'none', reader: reader(DEPUTY) });
    expect(ved).toContain('Bekzod yozgan matn mijozga KETMADI: «');
    expect(ved).not.toMatch(/\d/u);
  });

  it('an emoji the cut runs through is left out whole: jsonb refuses half of one, and the AI’s reply would go with its card', () => {
    // Pairs from the first character on, and the same one character later: wherever the cut stands, it halves one of the two.
    for (const shift of ['', 'x']) {
      const d = row({}, lost(`${shift}${'🙂'.repeat(200)}`, { kind: 'words' }));
      const { text } = renderDraftCardFull(d, null, [], { reader: reader(BOSS) });
      expect(text).toContain(`Siz yozgan matn mijozga KETMADI: «${shift}🙂`);
      expect(text.isWellFormed()).toBe(true);
    }
  });

  it('it stands on the card until a person writes over the AI’s words — and is never the bare note the gate counts', () => {
    const waiting = row({}, lost('Ertaga aniq yozamiz.', { kind: 'words' }));
    expect(said(waiting, { reader: reader(DEPUTY) })).toEqual([
      'ℹ️ Bekzod yozgan matn mijozga KETMADI: «Ertaga aniq yozamiz.». Tasdiqlanib ulgurmadi — AI yangi javob yozdi.',
    ]);
    expect(renderDraftCardFull(waiting, null, [], { reader: reader(DEPUTY) }).text).not.toContain(LOST_WORDS_NOTE);
    const own = { ...lost('Ertaga aniq yozamiz.', { kind: 'words' }), ownText: { by: DEPUTY, at: '2026-12-16T09:30:00.000Z' } };
    expect(said(row({ finalBody: 'Assalomu alaykum, ertaga yozamiz.' }, own), { reader: reader(BOSS) })).toEqual([]);
  });
});

describe('a crowded card whose price its reader may not see: whose job the shorter text is (third check, nit 2)', () => {
  const DEPUTY = '0193f0aa-0000-7000-8000-00000000000b';
  const reader = { id: DEPUTY, sole: false, names: new Map([[DEPUTY, 'Sardor']]) };
  const FILLER = 'Yukingiz Yiwu omborida turibdi. '.repeat(140);
  const PRICED = { proposedBody: `Narxi 1 359 $. ${FILLER}` };
  const why = (d: DraftRow, sight: CardSight) =>
    renderDraftCardFull(d, null, [], { sight, reader })
      .text.split('\n')
      .filter((l) => l.includes('sig‘ma') || l.includes('Kartada joy yo‘q'));

  it('a reply that does not fit: «✏️» is named to who has it, and to the other — who writes it', () => {
    expect(why(row(PRICED), 'all')).toEqual([
      'ℹ️ Javob juda uzun — kartaga sig‘maydi, ✅ yo‘q. Qisqaroq matnni «✏️ O‘zgartirish» bilan yozing.',
    ]);
    expect(why(row(PRICED), 'none')).toEqual([
      'ℹ️ Javob juda uzun — kartaga sig‘maydi, ✅ yo‘q. Narxi sizga ko‘rinmagani uchun qisqaroq matnni narxni ko‘radigan odam yozadi.',
    ]);
    // No price in it: nothing is hidden from him, and the reply is his to shorten like anybody's.
    expect(why(row({ proposedBody: FILLER }), 'none')[0]).toContain('«✏️ O‘zgartirish» bilan yozing');
    // A closed card asks nobody for anything.
    expect(why(row({ ...PRICED, status: 'rejected' }), 'none')).toEqual(['ℹ️ Javob juda uzun — kartaga sig‘madi.']);
  });

  it('figures whose sources do not fit: the same two readers, the same two sentences', () => {
    const figures = Array.from({ length: 45 }, (_, i) => `${100 + i} $`);
    const d = row(
      { proposedBody: `Narxlar: ${figures.join(', ')}.` },
      { ledger: figures.map((raw) => ({ raw, kind: 'money', source: 'tool:freight_quote — sayt narxi, 151-200 kg/m³ zonasi, Yiwu → Toshkent' })) },
    );
    expect(why(d, 'all')).toEqual([
      'ℹ️ Kartada joy yo‘q — raqamlarning manbasi ko‘rsatilmadi, shuning uchun ✅ yo‘q. Qisqaroq matnni «✏️ O‘zgartirish» bilan yozing.',
    ]);
    expect(why(d, 'none')).toEqual([
      'ℹ️ Kartada joy yo‘q — raqamlarning manbasi ko‘rsatilmadi, shuning uchun ✅ yo‘q. Narxi sizga ko‘rinmagani uchun qisqaroq matnni narxni ko‘radigan odam yozadi.',
    ]);
  });
});
