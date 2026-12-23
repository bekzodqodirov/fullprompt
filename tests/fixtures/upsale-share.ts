import { eq, inArray } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { settings } from '@/modules/platform/db/schema';

const KEYS = ['upsale_seller_pct', 'upsale_seller_pct_from'] as const;

/**
 * Pins the seller's percent of an upsale for ONE file and hands back the
 * undo: a setting is a row the whole suite shares (#653). The files written
 * before the percent existed (2026-12-22) state their sums as the WHOLE
 * difference, so they pin 100; the percent itself has its own tests.
 */
export async function pinUpsaleShare(pct: number, from = ''): Promise<() => Promise<void>> {
  const before = await db.select().from(settings).where(inArray(settings.key, [...KEYS]));
  const put = (key: string, value: unknown) =>
    db.insert(settings).values({ key, value, updatedBy: null }).onConflictDoUpdate({ target: settings.key, set: { value } });
  await put(KEYS[0], pct);
  await put(KEYS[1], from);
  return async () => {
    for (const key of KEYS) {
      const old = before.find((row) => row.key === key);
      if (old) await put(key, old.value);
      else await db.delete(settings).where(eq(settings.key, key));
    }
  };
}
