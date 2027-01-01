'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requestMeta } from '@/modules/platform/auth/session';
import { getActor } from '@/modules/platform/rbac/authorize';
import { isServerBehind } from '@/modules/platform/db/errors';
import { endDeputy, setDeputy } from '@/modules/wms/receipts/deputy';
import { calendarDay } from '@/modules/platform/time/tashkent';
import { setAway, setClientVed, shareClients, VedError, type VedRefusal } from '@/modules/wms/receipts/client-ved';

/** Which VED works which client (0180): the staff list's own grant, asked by the page and again here. */
export type VedActionResult = { ok: true; n?: number } | { ok: false; error: VedRefusal | 'validation' | 'forbidden' };

async function press(write: (ctx: { actorId: string }) => Promise<number | void>): Promise<VedActionResult> {
  const actor = await getActor();
  if (!actor?.permissions.has('admin.users.manage')) return { ok: false, error: 'forbidden' };
  try {
    const n = await write({ actorId: actor.id, ...(await requestMeta()) });
    revalidatePath('/savollar/ved');
    revalidatePath('/savollar');
    return { ok: true, ...(typeof n === 'number' ? { n } : {}) };
  } catch (err) {
    if (err instanceof VedError) return { ok: false, error: err.code };
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    throw err;
  }
}

export async function shareClientsAction(team: unknown, again: unknown): Promise<VedActionResult> {
  const parsed = z.array(z.string().uuid()).max(50).safeParse(team);
  if (!parsed.success || typeof again !== 'boolean') return { ok: false, error: 'validation' };
  return press((ctx) => shareClients(parsed.data, again, ctx));
}

export async function setClientVedAction(clientId: unknown, userId: unknown): Promise<VedActionResult> {
  if (typeof clientId !== 'string' || typeof userId !== 'string') return { ok: false, error: 'validation' };
  return press((ctx) => setClientVed(clientId, userId, ctx));
}

export async function setAwayAction(userId: unknown, away: unknown): Promise<VedActionResult> {
  if (typeof userId !== 'string' || typeof away !== 'boolean') return { ok: false, error: 'validation' };
  return press((ctx) => setAway(userId, away, ctx));
}

/** The logist's stand-in for set dates (0185). */
export async function setDeputyAction(userId: unknown, from: unknown, to: unknown): Promise<VedActionResult> {
  const days = [from, to].map((day) => calendarDay(typeof day === 'string' ? day : null));
  if (!z.string().uuid().safeParse(userId).success || !days[0] || !days[1]) return { ok: false, error: 'validation' };
  return press((ctx) => setDeputy({ userId: userId as string, from: days[0]!, to: days[1]! }, new Date(), ctx));
}
export async function endDeputyAction(): Promise<VedActionResult> {
  return press((ctx) => endDeputy(ctx));
}
