import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';

/**
 * Is 0175 there — the edited invoice, the tarkib photos, the base's columns F
 * and G? (#472 — a deploy whose migration did not land.) POOLED, never asked
 * inside a transaction (#714); «yes» is remembered, «no» is asked again.
 */
let ready = false;

export async function invoiceDraftReady(): Promise<boolean> {
  if (ready) return true;
  const [row] = (await db.execute(sql`
    SELECT to_regclass('public.lot_good_photos') IS NOT NULL AS ready
  `)) as unknown as { ready: boolean }[];
  ready = row?.ready === true;
  return ready;
}
