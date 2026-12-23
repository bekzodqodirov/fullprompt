import { describe, expect, it } from 'vitest';
import { OWNER_TARIFF_BANDS } from '@/modules/wms/calc/tariff-seed';
import type { FreightBand } from '@/modules/wms/calc/pricing';
import { pricedFromWest, pricedOnChina, reprice, truckEstimate } from '@/modules/wms/agent/estimate';
import type { StoredEstimate } from '@/modules/wms/agent/auto-money';
import { pricedWesternZone } from '@/modules/wms/agent/origin';
import { checkAgentReply, EXCLUSION_SENTENCE, type PolicyInput } from '@/modules/wms/agent/policy';
import { otherOriginAnchors } from '@/modules/wms/agent/policy-input';
import { SEED_FACTS } from '@/modules/wms/agent/seed-kb';

/**
 * Stage 4 P1, «Xorgos narxi»: cargo that stands in Horgos is priced from Horgos's own column, by the tariff alone. What
 * may go wrong: the China price said about Horgos cargo or the reverse, a road day nobody gave us, and a customer told
 * the Horgos price beside the address of a warehouse three thousand kilometres away.
 */

const cn: FreightBand[] = OWNER_TARIFF_BANDS.map(([min, max, price]) => ({
  zone: 'cn',
  minDensity: min,
  maxDensity: max,
  priceUsd: price,
  perKg: max === null,
}));
/** Horgos at a flat 77 $/kub: no China band and no website row carries that figure. */
const horgos: FreightBand[] = [
  { zone: 'horgos', minDensity: 1, maxDensity: 999, priceUsd: 77, perKg: false },
  { zone: 'horgos', minDensity: 1000, maxDensity: null, priceUsd: 0.12, perKg: true },
];
const BANDS = [...cn, ...horgos];
/** The website's table still stands on this day, and it knows China alone. */
const DAY = '2026-12-23';

describe('which words start a price in Horgos', () => {
  it.each([
    'Xorgosdan Toshkentga 5 kub 1000 kg',
    'Yukim Xorgosda turibdi, 5 kub',
    'Груз в Хоргосе, 5 кубов',
    'Cargo is in Horgos, 5 cbm',
    '货在霍尔果斯，5立方',
  ])('«%s» → horgos', (text) => expect(pricedWesternZone(text)).toBe('horgos'));

  it.each([
    'Xitoydan, Xorgos orqali 5 kub',
    'Xorgosdan o‘tib keladimi?',
    'Через Хоргос везёте?',
    'Do you ship via Horgos?',
    '经霍尔果斯发货吗',
    'Yiwudan Xorgosga, keyin Toshkentga',
    'Yuk Xorgosda emas, 5 kub',
    'Груз не в Хоргосе, 5 кубов',
    'в Хоргос отправим сами, 5 кубов',
    'Qashqardan 5 kub',
    'Urumchidan 5 kub',
    'Yiwudan 5 kub',
    'Toshkentga 5 kub',
  ])('«%s» → no western price', (text) => expect(pricedWesternZone(text)).toBeNull());

  it('nothing said is no western price', () => expect(pricedWesternZone(null)).toBeNull());
});

describe('the Horgos figure is its own column’s', () => {
  const load = { kg: 1000, m3: 5, day: DAY, bands: BANDS };

  it('prices each start on its own column', () => {
    expect(truckEstimate({ ...load, zone: 'horgos' })).toMatchObject({
      ok: true,
      figure: { total: 385, rate: 77, unit: 'm3', source: 'tariff', days: null },
    });
    expect(truckEstimate({ ...load, zone: 'cn' })).toMatchObject({ ok: true, figure: { total: 800, rate: 160, source: 'site' } });
  });

  it('an empty Horgos column is a refusal, never the China price', () => {
    expect(truckEstimate({ ...load, bands: cn, zone: 'horgos' })).toMatchObject({ ok: false, reason: 'tariff_refused' });
  });

  const stored = (over: Partial<StoredEstimate>): StoredEstimate =>
    ({ tool: 'yolkira_estimate', kg: 1000, m3: 5, total: 385, rate: 77, unit: 'm3', zone: 'horgos', day: DAY, ...over });
  const now = { day: DAY, bands: BANDS, aviaRate: 17 };

  it('is priced again on the column it was priced on', () => {
    expect(reprice(stored({}), now)).toBe('stands');
    expect(reprice(stored({}), { ...now, bands: [...cn, { ...horgos[0]!, priceUsd: 80 }, horgos[1]!] })).toBe('estimate_moved');
    // A row written before zones were kept is the China column's.
    expect(reprice(stored({ zone: null, total: 800, rate: 160 }), now)).toBe('stands');
  });

  it('tells a Horgos figure from a China one, and an avia one from both', () => {
    expect([pricedFromWest([stored({})]), pricedOnChina([stored({})])]).toEqual([true, false]);
    expect([pricedFromWest([stored({ zone: null })]), pricedOnChina([stored({ zone: null })])]).toEqual([false, true]);
    const avia = stored({ tool: 'avia_estimate', zone: null });
    expect([pricedFromWest([avia]), pricedOnChina([avia])]).toEqual([false, false]);
  });
});

describe('a Horgos price never travels with another warehouse’s address', () => {
  const answers = SEED_FACTS.filter((f) => f.key.startsWith('china_address_')).map((f) => f.answer);
  const answer = (key: string) => SEED_FACTS.find((f) => f.key.startsWith(key))!.answer;
  const codes = (body: string, west = true) =>
    checkAgentReply({
      body,
      language: 'uz',
      customerScript: null,
      numberSources: [{ value: 385, kind: 'money', label: "yo'lkira", origin: 'tool' }],
      removeWhole: answers,
      ownCodes: [],
      bookCodes: new Set(),
      codePrefix: 'GS',
      allowedPhones: [],
      allowedUrls: [],
      mapUrls: [],
      askedLocation: false,
      staffNames: [],
      canary: 'zq7-canary-41',
      fingerprintPeers: 0,
      urlsToChat7d: 0,
      urlsToday: 0,
      hasEstimate: true,
      fromOurWarehouse: false,
      ...(west ? { otherOriginAddress: otherOriginAnchors(answers) } : {}),
    } satisfies PolicyInput).blocks.map((b) => b.code);
  const price = `Xorgosdan Toshkentgacha taxminan 385 $. ${EXCLUSION_SENTENCE.uz}`;

  it.each(['china_address_yiwu', 'china_address_guangzhou'])('%s beside it is blocked', (key) => {
    expect(codes(`${price}\n${answer(key)}`)).toContain('origin_address');
    // The same words beside a China price are ordinary: the rule is about where THIS price starts.
    expect(codes(`${price}\n${answer(key)}`, false)).not.toContain('origin_address');
  });

  it('Horgos’s own address passes, and so does the price alone', () => {
    expect(codes(`${price}\n${answer('china_address_horgos')}`)).not.toContain('origin_address');
    expect(codes(price)).toEqual([]);
  });
});
