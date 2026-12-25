import { describe, expect, it } from 'vitest';
import { type NewToolBlock, type ToolBlock, TEMPLATE_KINDS } from '@/modules/wms/agent/blocks';
import { addressBlock, factQuoteBlock, priceAviaBlock, priceTruckBlock, roadQuestionBlock, templateMd5, templateText } from '@/modules/wms/agent/block-texts';
import { AGENT_LOCALES, scriptOf, type AgentLocale } from '@/modules/wms/agent/locale';
import type { NumberSource } from '@/modules/wms/agent/numbers';
import { permitMisses } from '@/modules/wms/agent/permits';
import { addressAnchorsOf, checkAgentReply, CUSTOMS_OFFER_SENTENCE } from '@/modules/wms/agent/policy';
import { proseFacts } from '@/modules/wms/agent/prose-check';
import { placedBlocks, renderTurn, unplaced } from '@/modules/wms/agent/render-turn';

const named = (b: NewToolBlock, ref = 'B1'): ToolBlock => ({ ...b, ref });
const FACT = {
  id: '00000000-0000-7000-8000-000000000001',
  answer: 'Ivu ombori: 浙江省义乌市荷花南街1888号3栋, qabul qiluvchi 王先生 13800001111. 发货前请不要忘记标注GS编码（唛头）。',
};
const TRUCK = { kg: 1500, m3: 10, total: 1900, rate: 190, unit: 'm3', days: [18, 25], fromOurWarehouse: true, west: false, day: '2026-12-24', zone: 'cn' } as const;
const truck = priceTruckBlock(TRUCK);
const avia = priceAviaBlock({ kg: 40, total: 680, rate: 17, days: [3, 5], day: '2026-12-24' });

const src = (value: number, kind: NumberSource['kind'], more: Partial<NumberSource> = {}): NumberSource => ({ value, kind, label: 't', origin: 'tool', ...more });
const usd = (value: number, role: 'total' | 'rate') => src(value, 'money', { currency: 'USD', role });
const SOURCES: Record<'truck' | 'avia', NumberSource[]> = {
  truck: [usd(1900, 'total'), usd(190, 'rate'), src(18, 'duration', { mode: 'road' }), src(25, 'duration', { mode: 'road' }), src(10, 'measure'), src(1500, 'measure')],
  avia: [usd(680, 'total'), usd(17, 'rate'), src(3, 'duration', { mode: 'air' }), src(5, 'duration', { mode: 'air' }), src(40, 'measure')],
};
const policy = (body: string, language: AgentLocale, numberSources: NumberSource[], estimate = true, fromOurWarehouse = false) =>
  checkAgentReply({
    body,
    language,
    customerScript: scriptOf(language),
    numberSources,
    removeWhole: [],
    ownCodes: [],
    bookCodes: new Set<string>(),
    codePrefix: 'GS',
    allowedPhones: [],
    staffNames: [],
    allowedUrls: [],
    canary: 'CANARY-x',
    mapUrls: [],
    askedLocation: false,
    fingerprintPeers: 0,
    urlsToChat7d: 0,
    urlsToday: 0,
    hasEstimate: estimate,
    fromOurWarehouse,
  });

describe('the code’s sentences', () => {
  it.each(AGENT_LOCALES)('%s: every template passes TODAY’s policy with its own values as the sources', (l) => {
    for (const west of [false, true]) {
      const b = priceTruckBlock({ ...TRUCK, west, fromOurWarehouse: !west });
      const res = policy(b.bodies[l]!, l, SOURCES.truck, true, !west);
      expect({ l, west, blocks: res.blocks, warnings: res.warnings }).toEqual({ l, west, blocks: [], warnings: [] });
    }
    const a = policy(avia.bodies[l]!, l, SOURCES.avia);
    expect({ l, blocks: a.blocks, warnings: a.warnings }).toEqual({ l, blocks: [], warnings: [] });
    const q = policy(roadQuestionBlock().bodies[l]!, l, [], false);
    expect({ l, blocks: q.blocks }).toEqual({ l, blocks: [] });
  });

  it('a figure nobody sourced still stops the ready text: this layer replaces no check', () => {
    expect(policy(truck.bodies.uz!, 'uz', SOURCES.truck.slice(1)).blocks.map((b) => b.code)).toContain('number_unsourced');
  });

  it('leave no hole unfilled, and an address is copied byte for byte in every language', () => {
    for (const l of AGENT_LOCALES) {
      for (const b of [truck, avia, addressBlock(FACT), roadQuestionBlock()]) expect(b.bodies[l]).not.toMatch(/[{}[\]]/u);
      expect(addressBlock(FACT).bodies[l]).toContain(FACT.answer);
      for (const kind of TEMPLATE_KINDS) expect(templateText(kind, l).length).toBeGreaterThan(20);
    }
    expect(new Set(TEMPLATE_KINDS.flatMap((k) => AGENT_LOCALES.map((l) => templateMd5(k, l)))).size).toBe(TEMPLATE_KINDS.length * 6);
  });
});

describe('placing them', () => {
  const blocks = [named(truck), named(roadQuestionBlock(), 'B2')];
  it('a placeholder on its own line becomes a message of its own, between the model’s words', () => {
    const r = renderTurn({ parts: ['Assalomu alaykum!\n{{B1}}\nYana savol bormi?'], blocks, locale: 'uz', max: 3 });
    expect(r.parts).toEqual(['Assalomu alaykum!', truck.bodies.uz, 'Yana savol bormi?']);
    expect(r.prose).toEqual(['Assalomu alaykum!', 'Yana savol bormi?']);
    expect(r.faults).toEqual([]);
    expect(unplaced(blocks, r.used)).toEqual(['{{B2}}']);
    expect(placedBlocks(r.used, r.parts, 'uz')).toMatchObject([{ partNo: 2, seq: 1, kind: 'price_truck', rendered: truck.bodies.uz }]);
  });
  it('no customer ever reads a placeholder: inside a sentence, unknown, or in a language without words', () => {
    const cases: [string, AgentLocale][] = [['Narxi {{B1}} ekan', 'uz'], ['{{B9}}', 'uz'], ['{{ b7 }} va {{B1}}', 'ru']];
    for (const [text, locale] of cases) {
      const r = renderTurn({ parts: [text], blocks, locale, max: 3 });
      expect(r.parts.join('')).not.toContain('{{');
      expect(r.faults.length).toBeGreaterThan(0);
    }
    const fact = renderTurn({ parts: ['{{B1}}'], blocks: [named(factQuoteBlock(FACT))], locale: 'ru', max: 3 });
    expect([fact.parts, fact.faults.length]).toEqual([[], 1]);
  });
  it('folds past the limit and still knows where the block stands', () => {
    const r = renderTurn({ parts: ['Salom', '{{B1}}', 'Yana', 'Xayr'], blocks, locale: 'uz', max: 2 });
    expect(r.parts).toHaveLength(2);
    expect(placedBlocks(r.used, r.parts, 'uz')[0]).toMatchObject({ partNo: 2, seq: 1 });
  });
  it('a reply with no placeholder keeps its own messages', () => {
    const parts = ['Assalomu alaykum!\n\nYukingiz nima?', 'Necha karobka?'];
    expect(renderTurn({ parts, blocks: [], locale: 'uz', max: 3 }).parts).toEqual(parts);
  });
});

describe('the model’s own words', () => {
  const anchors = addressAnchorsOf([FACT.answer]);
  it.each([
    ['Narxi 1900 $ bo‘ladi', 'figure'],
    ['Taxminan ikki ming dollar', 'currency'],
    ['Bir kubi yuz to‘qson dollar', 'figure'],
    ['Raqamimiz +998 90 123 45 67', 'phone'],
    ['Saytimiz gsrwms.uz', 'link'],
    ['Manzil: 荷花南街', 'address'],
    ['Срок восемнадцать дней', 'figure'],
    ['大约两千美元', 'figure'],
    ['ZR-00012 yo‘lda', 'code'],
  ])('«%s» holds a %s', (text, fact) => {
    expect(proseFacts(text, { anchors })).toContain(fact);
  });
  it.each([
    'Assalomu alaykum! Yukingiz nima, og‘irligi va hajmi qancha?',
    'Здравствуйте! Подскажите, пожалуйста, какой груз и сколько он весит?',
    'GS777 mijozimiz, assalomu alaykum!',
    '1. Tovar nomi\n2. Og‘irligi\n3. Hajmi',
    CUSTOMS_OFFER_SENTENCE.uz,
    'Bir daqiqa, hozir aytaman',
  ])('«%s» holds none', (text) => {
    expect(proseFacts(text, { anchors, own: ['GS777'] })).toEqual([]);
  });

  it.each([
    ['Yukingiz Toshkentga yetib keldi', 'cargo_status'],
    ['Ваш груз уже прибыл', 'cargo_status'],
    ['Your cargo has arrived', 'cargo_status'],
    ['您的货已到', 'cargo_status'],
    ['To‘lovingiz tushdi, rahmat', 'payment_received'],
    ['Оплата получена', 'payment_received'],
  ] as const)('«%s» needs a %s permit', (text, need) => {
    expect(permitMisses([text], [])).toContain(need);
  });
  it('the permit is the lookup of this very run', () => {
    expect(permitMisses(['Yukingiz Toshkentga yetib keldi'], ['cargo_status'])).toEqual([]);
    expect(permitMisses(['To‘lovingiz tushdi'], ['balance'])).toEqual(['payment_received']);
    expect(permitMisses(['Rastamojka ham shu narx ichida'], ['price_truck'])).toEqual(['customs_beside_price']);
    expect(permitMisses([CUSTOMS_OFFER_SENTENCE.uz, 'Yukingiz qachon keldi?'], ['price_truck'])).toEqual([]);
  });
});
