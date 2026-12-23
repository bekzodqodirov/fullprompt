import { beforeEach, describe, expect, it, vi } from 'vitest';

// The act registry sits on an import circle (acts → open-code → … → acts), so WHO loads first decides which half is
// empty. A page, a job or a bot branch may enter from any of these; each one, loaded into a clean registry, must leave
// both tapped acts performable and savable. A test entering through acts.ts alone cannot see it.
const ENTRIES: Record<string, () => Promise<unknown>> = {
  acts: () => import('@/modules/wms/agent/acts'),
  'open-code': () => import('@/modules/wms/agent/open-code'),
  'case-answer': () => import('@/modules/wms/agent/case-answer'),
  'case-by-hand': () => import('@/modules/wms/agent/case-by-hand'),
  'case-card': () => import('@/modules/wms/agent/case-card'),
  'case-relay': () => import('@/modules/wms/agent/case-relay'),
  'web-cases': () => import('@/modules/wms/agent/web-cases'),
  'told-low': () => import('@/modules/wms/agent/told-low'),
  rights: () => import('@/modules/wms/agent/rights'),
};

describe('the act registry, whichever module is loaded first', () => {
  beforeEach(() => vi.resetModules());

  it.each(Object.keys(ENTRIES))('%s', async (entry) => {
    await ENTRIES[entry]!();
    const { ACTS } = await import('@/modules/wms/agent/acts');
    expect(ACTS.open_code.executor.parse({})).toEqual({ ok: false, refusal: 'bad_input' });
    expect(ACTS.honour_quote.executor.parse({})).toMatchObject({ ok: false });
    const { drawnActs } = await import('@/modules/wms/agent/rights');
    expect(drawnActs()).toEqual(['relay_answer', 'open_code', 'honour_quote', 'hand_over']);
  }, 60_000);
});
