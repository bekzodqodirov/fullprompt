import { describe, expect, it } from 'vitest';
import { AVIA_DAYS_DEFAULT } from '@/modules/platform/settings/service';
import type { AgentContext, ChatMessage } from '@/modules/wms/agent/context';
import { grossStated, linesGrossKg, runTool, type ToolEnv } from '@/modules/wms/agent/tools';

/**
 * His report of 2026-12-14: a customer gave each line's own brutto and cube («Чехлы … 292,5 кг брутто, 3,30252 м³»)
 * and asked for two of the three lines, and the AI asked him for the totals he had already given — the checklist's goods
 * line had no place for a cube or a brutto, and the typed reader (rightly) took no total from four different kilos.
 */
const ORDER = `Забор со склада Guangzhou Redswans Textile Co., Ltd. в Гуанчжоу: район Панью, Dalong Street, No. 3 Xinfa Road, Building 3, 4-й этаж.
Адрес на китайском: 广州番禺大龙街信发路3号佰翔科创园B3栋4楼。
Всего: 55 коробов, 944,5 кг брутто, 12,10924 м³.

Все короба готовы к забору, пока без паллет.
• Чехлы для планшета — 300 шт., 15 коробов, 292,5 кг брутто, 3,30252 м³.
• Дорожные сумки — 150 шт., 30 коробов, 420 кг брутто, 6,60504 м³.
• Жилеты — 200 шт., 10 коробов, 232 кг брутто, 2,20168 м³`;

function chat(bodies: readonly string[]): AgentContext {
  const now = Date.now();
  const messages: ChatMessage[] = bodies.map((body, i) => ({
    ref: `#${i + 1}`,
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    tgMessageId: BigInt(i + 1),
    direction: 'in',
    media: null,
    fileName: null,
    sentAt: new Date(now - (bodies.length - i) * 60_000),
    autoSent: false,
    editedAt: null,
    body,
  }));
  const last = messages.at(-1)!;
  return {
    managerUserId: 'u',
    peerId: 1n,
    messages,
    history: messages,
    anchor: last,
    burst: [last],
    lastOut: null,
    identity: { clientId: null, leadId: 'l', strength: 'lead', codes: [], customerName: null, managerName: null, cargoAllowed: false },
    storedLocale: null,
    customerScript: 'cyrillic',
    measures: [],
    openCalcs: [],
    lastQuote: null,
    ruleDecision: null,
  };
}

const env = (ctx: AgentContext): ToolEnv => ({
  ctx,
  day: '2026-12-14',
  aviaUsdPerKg: 17,
  kb: async () => [],
  chinaPlaces: async () => new Set(['Yiwu', 'Guangzhou']),
  priceArmed: false,
  calcArmed: false,
  calcPricing: false,
  aviaDays: AVIA_DAYS_DEFAULT,
});

const two = [
  { name: 'Чехлы для планшета', quantity: 300, unit: 'dona', weight_kg: null, gross_kg: 292.5, volume_m3: 3.30252 },
  { name: 'Жилеты', quantity: 200, unit: 'dona', weight_kg: null, gross_kg: 232, volume_m3: 2.20168 },
];

describe('the checklist sums the lines the customer gave (2026-12-14)', () => {
  it('his chat: two lines with their own brutto and cube are complete — 524.5 kg, 5.504 m³', async () => {
    const out = await runTool('calc_checklist', { section: 'podklyuch', to_city: '', to_city_words: '', goods: two }, env(chat([ORDER, 'Только чехлы и жилеты, сумки не надо'])));
    expect(out.text.startsWith("To'liq.")).toBe(true);
    expect(out.checklist).toMatchObject({ complete: true, facts: { weightKg: 524.5 } });
    expect(out.checklist?.facts.goods?.map((g) => g.volumeM3)).toEqual([3.30252, 2.20168]);
  });

  it('a line without its brutto sums nothing: the brutto is asked', async () => {
    const goods = [two[0]!, { ...two[1]!, gross_kg: null }];
    const out = await runTool('calc_checklist', { section: 'podklyuch', to_city: '', to_city_words: '', goods }, env(chat([ORDER])));
    expect(out.checklist?.complete).toBe(false);
    expect(out.checklist?.facts.weightKg).toBeNull();
  });

  it('a netto passed as brutto is not believed: the line never said «брутто»', async () => {
    const text = 'Куртки 100 шт, нетто 300 кг, 3 м³\nБрюки 100 шт, нетто 200 кг, 2 м³';
    expect(grossStated(chat([text]), 300)).toBe(false);
    const goods = [
      { name: 'Куртки', quantity: 100, unit: 'dona', weight_kg: 300, gross_kg: 300, volume_m3: 3 },
      { name: 'Брюки', quantity: 100, unit: 'dona', weight_kg: 200, gross_kg: 200, volume_m3: 2 },
    ];
    const out = await runTool('calc_checklist', { section: 'podklyuch', to_city: '', to_city_words: '', goods }, env(chat([text])));
    expect(out.checklist?.facts.weightKg).toBeNull();
    expect(out.checklist?.complete).toBe(false);
  });

  it('a cube the customer never wrote is refused, as any line figure is', async () => {
    const goods = [{ ...two[0]!, volume_m3: 9.9 }];
    const out = await runTool('calc_checklist', { section: 'podklyuch', to_city: '', to_city_words: '', goods }, env(chat([ORDER])));
    expect(out.ok).toBe(false);
  });

  it('a typed total still wins over the lines', async () => {
    const out = await runTool('calc_checklist', { section: 'podklyuch', to_city: '', to_city_words: '', goods: two }, env(chat([ORDER, 'brutto jami 600 kg'])));
    expect(out.checklist?.facts.weightKg).toBe(600);
  });

  it('Σ is all or nothing and rounded on the decimal', () => {
    expect(linesGrossKg([292.5, 232])).toBe(524.5);
    expect(linesGrossKg([0.1, 0.2])).toBe(0.3);
    expect(linesGrossKg([1, null])).toBeNull();
    expect(linesGrossKg([])).toBeNull();
  });
});
