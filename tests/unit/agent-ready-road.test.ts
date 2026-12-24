import { describe, expect, it } from 'vitest';
import uz from '../../messages/uz.json';
import { md5 } from '@/modules/wms/agent/block-texts';
import { judgeBlock, numbersIn, statesQuote, type BlockFacts } from '@/modules/wms/agent/fact-check';
import { NO_ROAD, roadAfter, roadNow, roadSaidIn, type RoadState } from '@/modules/wms/agent/road';
import { RIGHT_WORDS, stepAlarmText, stepReasonFor } from '@/modules/wms/agent/step-down';

/** The pure halves of stage 3b's second part: which road was chosen, when an act steps down, what the nightly check asks. */

const AT = new Date('2031-03-04T06:00:00Z');
const line = (id: number, text: string, hours = 0) => ({ tgMessageId: BigInt(id), text, at: new Date(AT.getTime() + hours * 3_600_000) });

describe('the road the customer chose', () => {
  it.each([
    ['Avtoda jo‘nataman', false, 'road'],
    ['Aviada yuboraman', false, 'air'],
    ['avto', true, 'road'],
    ['авиа', true, 'air'],
    ['фурой', true, 'road'],
    ['самолётом', true, 'air'],
  ] as const)('%s (asked: %s) → %s', (text, asked, said) => {
    expect(roadSaidIn(text, asked)).toBe(said);
  });

  it.each(['Tikuv mashinasi olmoqchiman', 'Fura qachon keladi?', 'Salom', 'Avto ehtiyot qismlar'])(
    'nobody asked, and «%s» chooses no truck',
    (text) => {
      expect(roadSaidIn(text, false)).not.toBe('road');
    },
  );

  it('a road is confirmed by his own line, once', () => {
    const asked: RoadState = { ...NO_ROAD, status: 'asked', askedAt: AT };
    const s = roadAfter(asked, [line(5, 'avto', 1)]);
    expect(s).toMatchObject({ road: 'road', status: 'confirmed', confirmedTgMessageId: 5n });
    expect(roadAfter(s, [line(5, 'avto', 1)])).toEqual(s);
  });

  it('the flight spoken of after a confirmed truck takes the truck away', () => {
    const truck = roadAfter({ ...NO_ROAD, status: 'asked', askedAt: AT }, [line(5, 'avto', 1)]);
    const s = roadAfter(truck, [line(6, 'Aviada yuboraman', 2)]);
    expect(s.road === 'road' && s.status === 'confirmed').toBe(false);
  });

  it('a question naming both roads chooses neither, and unsettles the truck: we ask again', () => {
    expect(roadSaidIn('avia va mashinada qancha?', false)).toBe('air_spoken');
    const truck = roadAfter({ ...NO_ROAD, status: 'asked', askedAt: AT }, [line(5, 'avto', 1)]);
    expect(roadAfter(truck, [line(6, 'avia va mashinada qancha?', 2)])).toMatchObject({ road: null, status: 'unknown' });
  });

  it('a road is forgotten after its days', () => {
    const s = roadAfter({ ...NO_ROAD, status: 'asked', askedAt: AT }, [line(5, 'avto', 1)]);
    const days = (n: number) => new Date(AT.getTime() + n * 86_400_000);
    expect(roadNow(s, 14, days(13)).status).toBe('confirmed');
    expect(roadNow(s, 14, days(15)).status).toBe('unknown');
  });
});

describe('when an act steps down', () => {
  it('two mistakes in a week for an ordinary act, one for an address or a status', () => {
    expect(stepReasonFor('tell_table_price', 0)).toBeNull();
    expect(stepReasonFor('tell_table_price', 1)).toBeNull();
    expect(stepReasonFor('tell_table_price', 2)).toBe('mistakes');
    expect(stepReasonFor('tell_china_address', 1)).toBe('single_mistake');
    expect(stepReasonFor('tell_status', 1)).toBe('single_mistake');
    expect(stepReasonFor('tell_status', 0)).toBeNull();
  });

  it('the alarm calls the act what the page calls it', () => {
    for (const [key, word] of Object.entries(RIGHT_WORDS)) expect((uz.agentAi.huquq as Record<string, string>)[key], key).toBe(word);
    expect(stepAlarmText('tell_table_price', 'mistakes', 2)).toBe(
      '⬇️ «Mashina jadvalidagi yo‘lkira narxini aytish» endi so‘rab bajariladi: 7 kunda 2 ta xato. Qaytarish: AI sotuvchi → Huquqlar.',
    );
  });
});

describe('the nightly check', () => {
  it('reads a figure however it was typed', () => {
    for (const t of ['1 200 $', '1,200 $', '1.200 $', '1200.00 $', '1 200,00 $']) expect(numbersIn(t), t).toContain(1200);
    expect(statesQuote('Taxminan $1 200', { toldUsd: 1200, rateUsd: null })).toBe(true);
    expect(statesQuote('Taxminan $1 300', { toldUsd: 1200, rateUsd: 160 })).toBe(false);
    expect(statesQuote('1 m³ — $160', { toldUsd: 1200, rateUsd: 160 })).toBe(true);
  });

  const block = (over: Partial<BlockFacts> = {}): BlockFacts => ({
    kind: 'address_cn',
    value: {},
    rendered: 'Manzil: A',
    renderedMd5: md5('Manzil: A'),
    road: 'road',
    sourceRev: md5('A'),
    body: 'Manzil: A',
    sentAt: AT,
    clientId: 'c1',
    source: { answer: 'A', retired: false },
    chatRoad: { road: 'road', confirmedAt: AT },
    ...over,
  });
  const bad = (over: Partial<BlockFacts>) => judgeBlock(block(over)).filter((v) => !v.ok).map((v) => v.name);

  it('is content with what was sent as it was written', () => {
    expect(bad({})).toEqual([]);
  });
  it('names a text that went out changed', () => {
    expect(bad({ body: 'Manzil: B' })).toEqual(['rendered_is_sent']);
  });
  it('names the truck’s address in a chat that had chosen the flight', () => {
    expect(bad({ chatRoad: { road: 'air', confirmedAt: AT } })).toEqual(['road_matches']);
    // …chosen only afterwards: the reply was right when it went.
    expect(bad({ chatRoad: { road: 'air', confirmedAt: new Date(AT.getTime() + 1000) } })).toEqual([]);
  });
  it('names another customer’s cargo', () => {
    const cargo = { kind: 'cargo_status', source: undefined, road: null };
    expect(bad({ ...cargo, value: { clientIds: ['c2'] } })).toEqual(['client_is_chat']);
    expect(bad({ ...cargo, value: { clientIds: ['c1', 'c2'] } })).toEqual([]);
  });
  it('a fact edited afterwards is news, never a mistake', () => {
    const v = judgeBlock(block({ source: { answer: 'B', retired: false } })).find((x) => x.name === 'value_vs_source');
    expect(v).toMatchObject({ ok: true, detail: { sourceChanged: true } });
  });
});
