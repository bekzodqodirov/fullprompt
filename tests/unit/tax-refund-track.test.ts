import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MUTE_GROUPS } from '@/modules/platform/notifications/mutes';
import { taxRefundMorningText, waitingTracks } from '@/modules/wms/receipts/tax-refund-track-alerts';
import { mayMoveTrack, mayOverrideTrackGate } from '@/modules/wms/receipts/tax-refund-track-door';
import type { TrackRow } from '@/modules/wms/receipts/tax-refund-track-read';
import {
  TRACK_FACES,
  trackAllows,
  trackCargoLine,
  trackGroupName,
  trackIsWaiting,
  trackNeedFor,
} from '@/modules/wms/receipts/tax-refund-track-rules';

/** Tax refund nazorati (0169, docs/TAX-REFUND-NAZORATI.md) — his answers of 2026-12-25, one literal each. */
describe('what a truck needs (his 5)', () => {
  it('inside China → the agent; out of China → the papers; not from China → nothing', () => {
    expect(trackNeedFor('CN', 'CN')).toBe('agent');
    expect(trackNeedFor('CN', 'UZ')).toBe('papers');
    expect(trackNeedFor(' cn ', 'KZ')).toBe('papers');
    expect(trackNeedFor('CN', null)).toBe('papers');
    expect(trackNeedFor('UZ', 'CN')).toBeNull();
    expect(trackNeedFor('UZ', 'UZ')).toBeNull();
  });

  it('which stage lets it go', () => {
    const allowed = (need: 'agent' | 'papers') => TRACK_FACES.filter((face) => trackAllows(face, need));
    expect(allowed('agent')).toEqual(['agent', 'papers', 'refunded', 'failed']);
    expect(allowed('papers')).toEqual(['papers', 'refunded', 'failed']);
  });
});

describe('who (his 4 a+b, 6a)', () => {
  const actor = (codes: string[], warehouseScoped = false) => ({ permissions: new Set(codes), warehouseScoped });
  it('the office moves the stage; only who plans the trucks sends one past it; never the warehouse', () => {
    expect(mayMoveTrack(actor(['plans.manage']))).toBe(true);
    expect(mayMoveTrack(actor(['ved.docs']))).toBe(true);
    expect(mayMoveTrack(actor(['crm.leads']))).toBe(false);
    expect(mayMoveTrack(actor(['plans.manage'], true))).toBe(false);
    expect(mayOverrideTrackGate(actor(['plans.manage']))).toBe(true);
    expect(mayOverrideTrackGate(actor(['ved.docs', 'batches.depart_close', 'scan.load']))).toBe(false);
    expect(mayOverrideTrackGate(actor(['plans.manage'], true))).toBe(false);
  });
});

describe('the names copied into WeChat', () => {
  it('the group by the FACTORY (his 2b), the cargo by our own code and number', () => {
    expect(trackGroupName(' 义乌工厂 ')).toBe('GSR · 义乌工厂 · 退税');
    expect(trackCargoLine({ owner: 'GS777', number: 'R-00012', boxes: 40 })).toBe('GS777 · R-00012 · 40箱 · 退税');
  });
});

const row = (over: Partial<TrackRow>): TrackRow => ({
  receiptId: 'x',
  number: 'R-1',
  owner: 'GS1',
  goods: '',
  boxes: 1,
  face: 'none',
  days: 0,
  reason: null,
  factoryId: null,
  factoryName: null,
  agentId: null,
  agentName: null,
  stageBy: null,
  inChina: 1,
  chinaCodes: 'YW',
  onRoad: 0,
  ...over,
});

describe('the morning message', () => {
  it('no group is said at once, the rest after their days, a finished one never', () => {
    expect(trackIsWaiting('none', 0)).toBe(true);
    expect([trackIsWaiting('group', 0), trackIsWaiting('group', 1)]).toEqual([false, true]);
    expect([trackIsWaiting('agent', 2), trackIsWaiting('agent', 3)]).toEqual([false, true]);
    expect([trackIsWaiting('papers', 9), trackIsWaiting('papers', 10)]).toEqual([false, true]);
    expect([trackIsWaiting('refunded', 99), trackIsWaiting('failed', 99)]).toEqual([false, false]);
  });

  it('cargo with no group that already left China is not nagged about', () => {
    const rows = [row({ number: 'here' }), row({ number: 'gone', inChina: 0 }), row({ number: 'gone-papers', inChina: 0, face: 'papers', days: 12 })];
    expect(waitingTracks(rows).map((r) => r.number)).toEqual(['here', 'gone-papers']);
  });

  it('names the stage, the prixod and the days, caps the lines and counts them all', () => {
    const rows = [
      ...Array.from({ length: 17 }, (_, i) => row({ number: `R-${i}`, days: 2 })),
      row({ number: 'R-99', face: 'agent', factoryName: '义乌', days: 5 }),
    ];
    const text = taxRefundMorningText(rows, 'https://x/tax-refund');
    expect(text).toContain('🧾 Tax refund: 18 ta yuk kutmoqda');
    expect(text).toContain('🔴 Guruh ochilmagan: 17 ta');
    expect(text).toContain('• GS1 · R-0 · YW — 2 kun');
    expect(text).toContain('🟡 Agent bor, hujjat tayyor emas: 1 ta');
    expect(text).toContain('… yana 3 ta');
    expect(text.split('\n').at(-1)).toBe('🔗 https://x/tax-refund');
  });

  it('is muted with the tax-refund group, which it joined later', () => {
    expect(MUTE_GROUPS.taxRefund).toEqual(['TaxRefundTruck', 'TaxRefundPending']);
  });
});

describe('the wiring', () => {
  const strip = (path: string) =>
    readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('the departure asks the probe on the pool, the gate inside its transaction, before a carton moves', () => {
    const src = strip('src/modules/wms/scanning/service.ts');
    const body = src.slice(src.indexOf('export async function departBatch('));
    const at = (needle: string) => {
      const i = body.indexOf(needle);
      expect(i, needle).toBeGreaterThan(0);
      return i;
    };
    expect(at('await taxRefundTracksReady()')).toBeLessThan(at('db.transaction('));
    expect(at('tracksOn ? await trackGateFor(batchId, tx) : null')).toBeLessThan(at("set({ status: 'in_transit'"));
  });

  it('a reason counts only from a person who may pass', () => {
    const src = strip('src/app/(protected)/plans/actions.ts');
    expect(src).toContain('const canPass = mayOverrideTrackGate(actor);');
    expect(src).toContain('const taxRefundReason = canPass && reason.length >= TRACK_REASON_MIN ? reason : undefined;');
  });

  it('one writer', () => {
    const writer = 'src/modules/wms/receipts/tax-refund-track.ts';
    expect(strip(writer)).toContain('.insert(taxRefundTracks)');
    for (const other of ['tax-refund-track-read.ts', 'tax-refund-track-alerts.ts', 'tax-refund.ts']) {
      expect(strip(`src/modules/wms/receipts/${other}`)).not.toMatch(/insert\(taxRefundTracks\)|update\(taxRefundTracks\)|(INSERT INTO|UPDATE) tax_refund_tracks/);
    }
  });
});
