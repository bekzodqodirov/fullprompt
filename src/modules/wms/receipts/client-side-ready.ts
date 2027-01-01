import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { questionsReady } from './questions-ready';

/** Is 0183's table there? Pooled, never asked inside a transaction (#714); «yes» is remembered. */
let ready = false;

export async function clientSideReady(): Promise<boolean> {
  if (ready) return true;
  if (!(await questionsReady())) return false;
  const [row] = (await db.execute(sql`SELECT to_regclass('public.receipt_client_says') IS NOT NULL AS ready`)) as unknown as { ready: boolean }[];
  ready = row?.ready === true;
  return ready;
}
