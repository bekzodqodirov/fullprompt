import type { PlanFactoryGood } from '../../platform/db/schema/wms';
import { truckName } from '../../platform/text/truck-name';
import { codeIdentity } from '../labels/code-identity';

/**
 * Factory cargo in a plan (0156, docs/ZAVOD-PLANDA.md) — the half with no
 * database in it: whose cargo is one owner's, what is known of its weight, and
 * the shapes `/api/plans/stock` sends. The plan editor runs it in the browser,
 * so nothing here may import the server.
 */
export interface FactoryOwner {
  clientId: string | null;
  marking: string | null;
}

/** A marking as compared: whatever case and spaces it was typed with. */
export const foldMarking = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

/** One owner on one trip, whatever case the marking was typed in. */
export function ownerKeyOf(owner: FactoryOwner): string {
  return owner.clientId ?? `m:${foldMarking(owner.marking)}`;
}

export interface FactorySum {
  boxes: number;
  kg: number;
  m3: number;
  /** Cartons whose weight / volume nobody has said — never counted as 0. */
  boxesWithoutKg: number;
  boxesWithoutM3: number;
}

/** What is known of a load, and how many cartons it is NOT known of. */
export function sumGoods(goods: readonly PlanFactoryGood[]): FactorySum {
  const out: FactorySum = { boxes: 0, kg: 0, m3: 0, boxesWithoutKg: 0, boxesWithoutM3: 0 };
  for (const g of goods) {
    out.boxes += g.boxes;
    if (g.kg === null) out.boxesWithoutKg += g.boxes;
    else out.kg += g.kg;
    if (g.m3 === null) out.boxesWithoutM3 += g.boxes;
    else out.m3 += g.m3;
  }
  out.kg = Math.round(out.kg * 1000) / 1000;
  out.m3 = Math.round(out.m3 * 10_000) / 10_000;
  return out;
}

export interface OpenFactoryOwner extends FactoryOwner {
  key: string;
  clientCode: string | null;
  goods: PlanFactoryGood[];
  sum: FactorySum;
  /** The truck another approved plan already promised this load to. */
  takenBy: string | null;
}

export interface OpenFactoryTrip {
  pickupId: string;
  code: string;
  plate: string | null;
  /** `planned` = the trip has not set off yet (2.2a: offered, and named). */
  status: 'planned' | 'on_road' | 'arrived';
  plannedOn: string | null;
  factories: string[];
  owners: OpenFactoryOwner[];
}

/** One tick of the editor: this owner's whole load on this trip (2.3a — never split). */
export const factoryPickKey = (pickupId: string, owner: FactoryOwner) => `${pickupId}|${ownerKeyOf(owner)}`;

/** Several loads as one figure — the unknown cartons are added up, never zeroed. */
export function addSums(sums: readonly FactorySum[]): FactorySum {
  const out: FactorySum = { boxes: 0, kg: 0, m3: 0, boxesWithoutKg: 0, boxesWithoutM3: 0 };
  for (const s of sums) {
    out.boxes += s.boxes;
    out.kg += s.kg;
    out.m3 += s.m3;
    out.boxesWithoutKg += s.boxesWithoutKg;
    out.boxesWithoutM3 += s.boxesWithoutM3;
  }
  out.kg = Math.round(out.kg * 1000) / 1000;
  out.m3 = Math.round(out.m3 * 10_000) / 10_000;
  return out;
}

export interface FactoryAwaited {
  id: string;
  /** Whose cargo, as the carton will say it. */
  cargo: string;
  boxes: number;
  /** «ZR-00012 [01A123BC]» */
  trip: string;
}

/** The loads a truck still waits for, as the loading screen and the truck card print them. */
export function awaitedLines(
  loads: readonly {
    id: string;
    marking: string | null;
    clientCode: string | null;
    tripCode: string;
    tripPlate: string | null;
    waiting: PlanFactoryGood[];
  }[],
): FactoryAwaited[] {
  return loads.map((l) => ({
    id: l.id,
    cargo: codeIdentity(l.marking, l.clientCode).main,
    boxes: sumGoods(l.waiting).boxes,
    trip: truckName(l.tripCode, l.tripPlate),
  }));
}
