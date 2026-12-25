import { describe, expect, it } from 'vitest';
import { saidMeasuresOf, storedMeasures, warehouseOfPlace } from '@/modules/wms/agent/code-arrival';

const YW = { id: '1', name: 'Yiwu', code: 'YW', address: null };
const GZ = { id: '2', name: 'Guangzhou', code: 'GZ', address: null };

describe('what a code tells the warehouse', () => {
  it('takes the newest figure of each kind and leaves out what no form would accept', () => {
    expect(
      saidMeasuresOf([
        { kind: 'weight', value: 100 },
        { kind: 'volume', value: 2 },
        { kind: 'weight', value: 2400 },
        { kind: 'volume', value: 0 },
        { kind: 'volume', value: 1e9 },
      ]),
    ).toEqual({ weightKg: 2400, volumeM3: 2 });
    expect(saidMeasuresOf([])).toEqual({ weightKg: null, volumeM3: null });
  });

  it('reads an act that never stored them, or stored nonsense, as «not said»', () => {
    for (const raw of [undefined, null, {}, { weightKg: '12', volumeM3: NaN }]) expect(storedMeasures(raw)).toEqual({ weightKg: null, volumeM3: null });
    expect(storedMeasures({ weightKg: 12, volumeM3: null })).toEqual({ weightKg: 12, volumeM3: null });
  });

  it('names one warehouse or none', () => {
    const fact = { question: 'Ivu (Yiwu) ombor manzili', answer: '义乌市北苑街道 77 号' };
    expect(warehouseOfPlace(fact, [YW, GZ])?.id).toBe('1');
    expect(warehouseOfPlace(fact, [YW, { ...YW, id: '3', name: 'Yiwu 2' }])).toBeNull();
    expect(warehouseOfPlace(fact, [GZ])).toBeNull();
  });
});
