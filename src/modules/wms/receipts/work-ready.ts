import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';

/** Are 0184's tables there? Pooled, never asked inside a transaction (#714); «yes» is remembered. */
let ready = false;

export async function workReady(): Promise<boolean> {
  if (ready) return true;
  const [row] = (await db.execute(sql`
    SELECT (to_regclass('public.prixod_work') IS NOT NULL AND to_regclass('public.receipt_ask_waits') IS NOT NULL
        AND to_regclass('public.prixod_day_sent') IS NOT NULL) AS ready
  `)) as unknown as { ready: boolean }[];
  ready = row?.ready === true;
  return ready;
}
