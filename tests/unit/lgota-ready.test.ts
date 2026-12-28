import { expect, it, vi } from 'vitest';

const select = vi.fn(() => {
  throw new Error('the table was read');
});
vi.mock('@/modules/platform/db/client', () => ({
  db: { execute: async () => [{ ok: false }], select },
}));

/** Deploy morning, new code over the old schema: the workspace opens without
 * lgotas instead of falling, and a save refuses in words. */
it('before 0173 the readers answer empty without touching the table', async () => {
  const { lgotasForCodes, listLgotas } = await import('@/modules/wms/calc/lgota');
  expect((await lgotasForCodes(['7605110000'], '2026-12-28')).size).toBe(0);
  expect(await listLgotas('')).toEqual({ rows: [], total: 0, unchecked: 0 });
  expect(select).not.toHaveBeenCalled();
});
