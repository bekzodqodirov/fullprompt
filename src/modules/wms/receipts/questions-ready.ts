import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';

/**
 * Are 0180's tables there? (#472 — a deploy whose migration did not land.)
 * POOLED, never asked inside a transaction (#714); «yes» is remembered, «no»
 * is asked again every call. Without them the prixod card is yesterday's.
 */
let ready = false;

export async function questionsReady(): Promise<boolean> {
  if (ready) return true;
  const [row] = (await db.execute(sql`
    SELECT (to_regclass('public.receipt_questions') IS NOT NULL
        AND to_regclass('public.client_veds') IS NOT NULL
        AND to_regclass('public.staff_away') IS NOT NULL) AS ready
  `)) as unknown as { ready: boolean }[];
  ready = row?.ready === true;
  return ready;
}
