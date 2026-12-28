import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { sql, TransactionRollbackError } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';

/**
 * 0174 as the migration wrote it, inside a transaction that is rolled back:
 * the old default moves, a figure a person typed does not.
 */
const MIGRATION = readFileSync('src/modules/platform/db/migrations/0174_bhm_440000.sql', 'utf8');

afterAll(async () => {
  await pgClient.end();
});

describe('0174 moves the BHM to 440 000', () => {
  it.each([
    [412_000, 440_000],
    [440_000, 440_000],
    [430_000, 430_000],
  ])('a stored %d becomes %d', async (before, after) => {
    let got: unknown;
    await db
      .transaction(async (tx) => {
        await tx.execute(sql`
          INSERT INTO settings (key, value) VALUES ('bhm_uzs', ${String(before)}::text::jsonb)
          ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
        await tx.execute(sql.raw(MIGRATION));
        const [row] = (await tx.execute(sql`SELECT value FROM settings WHERE key = 'bhm_uzs'`)) as unknown as {
          value: unknown;
        }[];
        got = row!.value;
        tx.rollback();
      })
      .catch((e: unknown) => {
        if (!(e instanceof TransactionRollbackError)) throw e;
      });
    expect(got).toBe(after);
  });
});
