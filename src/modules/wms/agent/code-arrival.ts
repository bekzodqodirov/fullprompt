import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCodeOpens, kbFacts, warehouses } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { readAgentCodeRules } from '../../platform/settings/service';
import type { MeasureCandidate } from './context';
import { placesOf } from './origin';

/**
 * Stage 5 P3 — a code opened by the AI's number tells the warehouse to expect the cargo. An ordinary «kutilayotgan yuk»
 * and nothing more: it holds what the CUSTOMER said about the cargo and never a price, and its author is the number's
 * own account, so the logist sees where it came from.
 */

/** What the customer said the cargo measures, as the act froze it when he decided to ship. */
export interface SaidMeasures {
  weightKg: number | null;
  volumeM3: number | null;
}

/** Ceilings of the arrival's own form (`expectedArrivalSchema`): a figure past them was misread, and is left out. */
const MAX: Record<MeasureCandidate['kind'], number> = { weight: 1_000_000, volume: 100_000 };

/** Pure: the newest figure of each kind — the candidates stand in the chat's own order. */
export function saidMeasuresOf(measures: readonly Pick<MeasureCandidate, 'kind' | 'value'>[]): SaidMeasures {
  const newest = (kind: MeasureCandidate['kind']) =>
    measures.filter((m) => m.kind === kind && Number.isFinite(m.value) && m.value > 0 && m.value <= MAX[kind]).at(-1)?.value ?? null;
  return { weightKg: newest('weight'), volumeM3: newest('volume') };
}

/** Pure: the same two figures read back off a stored act. An act asked before this shipped carries none. */
export function storedMeasures(raw: unknown): SaidMeasures {
  const r = (raw ?? {}) as Partial<Record<keyof SaidMeasures, unknown>>;
  const one = (kind: MeasureCandidate['kind'], v: unknown) => (typeof v === 'number' ? [{ kind, value: v }] : []);
  return saidMeasuresOf([...one('weight', r.weightKg), ...one('volume', r.volumeM3)]);
}

/** Pure: the ONE active receiving warehouse of the fact's place. None or two is nobody's: a guess would mislead a yard. */
export function warehouseOfPlace<W extends { name: string; code: string; address: string | null }>(
  fact: { question: string | null; answer: string },
  rows: readonly W[],
): W | null {
  const places = placesOf([{ name: fact.question ?? '', address: fact.answer }]);
  const found = rows.filter((w) => [...placesOf([w])].some((p) => places.has(p)));
  return found.length === 1 ? found[0]! : null;
}

/** After the win and its register row. The code stands whatever happens here: a failure is logged and tells nobody else. */
export async function expectCargoOf(
  openId: string | null,
  won: { clientId: string },
  chat: { managerUserId: string },
  args: { factId: string | null; measures?: SaidMeasures },
): Promise<string | null> {
  if (openId === null || args.factId === null) return null;
  try {
    if (!(await readAgentCodeRules()).expectedArrival) return null;
    const [fact] = await db.select({ question: kbFacts.question, answer: kbFacts.answer }).from(kbFacts).where(eq(kbFacts.id, args.factId));
    if (!fact) return null;
    const rows = await db
      .select({ id: warehouses.id, name: warehouses.name, code: warehouses.code, address: warehouses.address })
      .from(warehouses)
      .where(and(eq(warehouses.country, 'CN'), eq(warehouses.active, true), inArray(warehouses.type, ['origin', 'hub'])));
    const warehouse = warehouseOfPlace(fact, rows);
    if (!warehouse) return null;
    const { createExpectedArrival } = await import('../arrivals/service');
    const row = await createExpectedArrival(
      {
        warehouseId: warehouse.id,
        clientId: won.clientId,
        weightKg: args.measures?.weightKg ?? undefined,
        volumeM3: args.measures?.volumeM3 ?? undefined,
        note: 'AI: mijoz aytgani',
      },
      { warehouseScoped: false, warehouseIds: [] },
      { actorId: chat.managerUserId },
    );
    await db
      .update(agentCodeOpens)
      .set({ expectedArrivalId: row.id })
      .where(and(eq(agentCodeOpens.id, openId), isNull(agentCodeOpens.expectedArrivalId)));
    return row.id;
  } catch (err) {
    logger.error({ err, openId }, '[agent] a code opened, its expected arrival was not written');
    return null;
  }
}
