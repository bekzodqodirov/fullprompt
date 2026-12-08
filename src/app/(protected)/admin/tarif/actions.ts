'use server';

import { revalidatePath } from 'next/cache';
import { authorize, AuthError } from '@/modules/platform/rbac/authorize';
import { requestMeta } from '@/modules/platform/auth/session';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { CalcError } from '@/modules/wms/calc/service';
import { deleteTariffList, deleteTariffZone, renameTariffZone, saveTariffList } from '@/modules/wms/calc/tariff-list';
import { MAX_TARIFF_BANDS, type TariffListBand } from '@/modules/wms/calc/tariff-rule';

/**
 * The tariff page's three doors (docs/TARIF-ROYXAT.md D4-D5). All three are `admin.dictionaries.manage` — never
 * `ved.docs`: the VED gives the discount, and a discount means something only against a list price he does not
 * control (#767). Every argument arrives from the browser, so its SHAPE is checked here before the service reads it
 * (a server action is a POST anybody can send, #531); the service then decides everything that matters.
 */

export type TariffActionState = { ok: true; replaced?: boolean; rows?: number } | { ok?: undefined; error: string };

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function bandsOf(raw: unknown): TariffListBand[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_TARIFF_BANDS) return null;
  const out: TariffListBand[] = [];
  for (const b of raw) {
    if (typeof b !== 'object' || b === null) return null;
    const { min, max, price, perKg } = b as Record<string, unknown>;
    if (typeof min !== 'number' || typeof price !== 'number' || typeof perKg !== 'boolean') return null;
    if (max !== null && typeof max !== 'number') return null;
    out.push({ min, max: max as number | null, price, perKg });
  }
  return out;
}

async function door(work: (ctx: { actorId: string } & Record<string, unknown>) => Promise<TariffActionState>) {
  let who;
  try {
    who = await authorize('admin.dictionaries.manage');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' } satisfies TariffActionState;
    throw err;
  }
  const meta = await requestMeta();
  let result: TariffActionState;
  try {
    result = await work({ actorId: who.id, ...meta });
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code } satisfies TariffActionState;
    // Deploy morning (#472): the app can be a release ahead of 0154.
    if (isServerBehind(err)) {
      logger.error({ err }, '[calc] tariff list: server behind');
      return { error: 'server_behind' } satisfies TariffActionState;
    }
    throw err;
  }
  revalidatePath('/admin/tarif');
  revalidatePath('/hisoblash/lugatlar');
  return result;
}

export async function saveTariffListAction(input: {
  zone: unknown;
  date: unknown;
  bands: unknown;
  seenStamp: unknown;
  baseDate: unknown;
}): Promise<TariffActionState> {
  const bands = bandsOf(input.bands);
  if (!isText(input.zone, 40) || !isText(input.date, 10) || !isText(input.seenStamp, 64) || bands === null) {
    return { error: 'bad_number' };
  }
  // '' = the zone had no list on that date; anything else must be a date-shaped string (the service compares it).
  if (typeof input.baseDate !== 'string' || input.baseDate.length > 10) return { error: 'tariff_base' };
  const zone = input.zone;
  const date = input.date;
  const seenStamp = input.seenStamp;
  const baseDate = input.baseDate;
  return door(async (ctx) => {
    const { replaced } = await saveTariffList({ zone, date, bands, seenStamp, baseDate }, ctx);
    return { ok: true, replaced };
  });
}

export async function deleteTariffListAction(input: {
  zone: unknown;
  date: unknown;
  seenStamp: unknown;
}): Promise<TariffActionState> {
  if (!isText(input.zone, 40) || !isText(input.date, 10) || !isText(input.seenStamp, 64)) return { error: 'tariff_date' };
  const zone = input.zone;
  const date = input.date;
  const seenStamp = input.seenStamp;
  return door(async (ctx) => {
    await deleteTariffList({ zone, date, seenStamp }, ctx);
    return { ok: true };
  });
}

export async function deleteTariffZoneAction(input: { zone: unknown; seenStamp: unknown }): Promise<TariffActionState> {
  if (!isText(input.zone, 200) || !isText(input.seenStamp, 64)) return { error: 'tariff_changed' };
  const zone = input.zone;
  const seenStamp = input.seenStamp;
  return door(async (ctx) => {
    const { rows } = await deleteTariffZone({ zone, seenStamp }, ctx);
    return { ok: true, rows };
  });
}

export async function renameTariffZoneAction(input: { from: unknown; to: unknown; seenStamp: unknown }): Promise<TariffActionState> {
  if (!isText(input.from, 200) || !isText(input.to, 40) || !isText(input.seenStamp, 64)) return { error: 'tariff_changed' };
  const from = input.from;
  const to = input.to;
  const seenStamp = input.seenStamp;
  return door(async (ctx) => {
    const { rows } = await renameTariffZone({ from, to, seenStamp }, ctx);
    return { ok: true, rows };
  });
}
