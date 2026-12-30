import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, pgClient } from '@/modules/platform/db/client';
import { clients, clientTelegramLinks } from '@/modules/platform/db/schema';
import { getStorage } from '@/modules/platform/files/storage';
import { GET } from '@/app/api/cabinet/sat/[cell]/route';
import { cellAt } from '@/modules/wms/satellite/cells';

/**
 * The close-up pictures' door: a linked chat only, our roads only, the stored
 * picture when there is one, and «not now» — never an error page, never a
 * request to the archive from a test — when there is none.
 */
const TOKEN = '123456:SATELLITE-TEST';
const CHAT = 922_000_222;
const kept = cellAt('n', 73.482, 40.194);
const never = cellAt('n', 76.95, 43.25);
let clientId: string;

function signed(chat: number): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: chat, first_name: 'T' }),
  };
  const check = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  const hash = createHmac('sha256', secret).update(check).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
const ask = (cell: string, chat: number | null, part = '') =>
  GET(
    new Request(`http://x/api/cabinet/sat/${cell}${part}`, {
      headers: chat ? { 'x-telegram-init-data': signed(chat) } : {},
    }),
    { params: Promise.resolve({ cell }) },
  );

beforeAll(async () => {
  vi.stubEnv('TELEGRAM_BOT_TOKEN', TOKEN);
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `SAT${String(Date.now()).slice(-6)}`, name: 'Satellite client' })
    .returning();
  clientId = c!.id;
  await db
    .insert(clientTelegramLinks)
    .values({ clientId, telegramChatId: BigInt(CHAT), status: 'linked', linkedAt: new Date() });
  await getStorage().put(`sat/v1/${kept.id}.webp`, Buffer.from('picture'), 'image/webp');
  await getStorage().put(`sat/v1/${kept.id}.png`, Buffer.from('heights'), 'image/png');
});

afterAll(async () => {
  await getStorage().delete(`sat/v1/${kept.id}.webp`);
  await getStorage().delete(`sat/v1/${kept.id}.png`);
  await db.delete(clientTelegramLinks).where(eq(clientTelegramLinks.clientId, clientId));
  await db.delete(clients).where(eq(clients.id, clientId));
  vi.unstubAllEnvs();
  await pgClient.end();
});

describe('the close-up pictures', () => {
  it('are handed to a linked chat, picture and heights', async () => {
    const image = await ask(kept.id, CHAT);
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect(await image.text()).toBe('picture');
    const heights = await ask(kept.id, CHAT, '?part=h');
    expect(heights.headers.get('content-type')).toBe('image/png');
    expect(await heights.text()).toBe('heights');
  });

  it('are not handed to anybody else', async () => {
    expect((await ask(kept.id, null)).status).toBe(401);
    expect((await ask(kept.id, 922_000_223)).ok).toBe(false);
  });

  it('are never drawn for a place that is not on our roads', async () => {
    expect((await ask(cellAt('n', 37.6, 55.7).id, CHAT)).status).toBe(404);
    expect((await ask('../secrets', CHAT)).status).toBe(404);
  });

  it('say «not now» when there is none, and are not cached so', async () => {
    const res = await ask(never.id, CHAT);
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
