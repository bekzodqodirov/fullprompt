/**
 * «Shu zavoddan, shu mashinada» — what brought a lot to the warehouse it
 * stands in, as one value with one printed form.
 *
 * Until the factory-pickup closing round only a BATCH could be named: the
 * arrival rule (`arrivals.ts`) names a truck for a `batch` movement, and a
 * prixod received off a factory trip (`receipts.pickup_stop_id`, 0100) landed
 * with `cause = 'receipt'`, so every document filed it under «Принято на
 * складе / Received here». The owner's words (docs/ZAVOD-YOPISH.md, item 6):
 * «excelda ham boshqa joyda ham shu mashinada kelgan yuk bolib ko'rinishi
 * kerak shu zavotdan shu mashinada kelgan deb».
 *
 * Pure and free of the database on purpose: the client card's fold
 * (`inventory/client-cargo-fold.ts`) is decided with no database, and the
 * lenta prints a trip from its own row's META — each reads the label from
 * here, so no surface spells «ZR-00012 [plate] · factory» by hand.
 */
import { truckName } from '../../platform/text/truck-name';

export type ArrivalSource =
  /**
   * `id` null only where a caller read the code alone (old fixtures, the
   * pure tests). `plate` is REQUIRED — the truck's own `vehicle_plate`, null
   * when nobody typed one — so a reader that forgot the column is a compile
   * error, never a quietly bare code (the owner's 2026-12-10 ask).
   */
  | { kind: 'batch'; id: string | null; code: string; plate: string | null }
  | {
      kind: 'pickup';
      /** The TRIP (`pickups.id`) — a block and a link are per truck, never per stop. */
      id: string;
      code: string;
      stopId: string;
      /** The stop's place on the trip — what orders a two-factory block's heading. */
      seq: number;
      factory: string;
      plate: string | null;
    };

/** What a label needs — a full source is one, and so is a lenta row's META. */
export type LabelSource =
  | { kind: 'batch'; code: string; plate: string | null }
  | { kind: 'pickup'; code: string; factory: string | null; plate: string | null };

/**
 * The ONE printed form. A truck — a batch or a factory trip alike — prints as
 * `truckName`: its code with the plate beside it, «TAS-012 [01A123BC]» (the
 * owner, 2026-12-10: «partiya nomi yonida mashina nomi … zavod reyslarida
 * ham hudda shunday»). A factory trip then names its factory, because
 * «ZR-00012» alone tells the agent and the office nothing a batch code does
 * not, and the factory is the half of the answer he asked for in
 * ZAVOD-YOPISH: «ZR-00012 [01A123BC] · Yiwu toys». Until 2026-12-10 the
 * trip's plate came LAST («ZR-00012 · Yiwu toys · 01A123BC») and a batch
 * printed no plate at all. A plate nobody typed is omitted, never a dash.
 */
export function arrivalLabel(source: LabelSource): string {
  const truck = truckName(source.code, source.plate);
  if (source.kind === 'batch') return truck;
  const factory = source.factory?.trim() ?? '';
  return factory ? `${truck} · ${factory}` : truck;
}

/**
 * The block a lot is filed under — one per TRUCK. A batch by its id, falling
 * back to its code (a row read with no id — the pure tests, an old caller —
 * must not merge two different trucks into `batch:undefined`); a factory
 * trip by the TRIP id, so the cargo of its two stops is one block, as the
 * truck was one truck. '' = came on none.
 */
export function arrivalKey(source: ArrivalSource | undefined | null): string {
  if (!source) return '';
  return source.kind === 'batch' ? `batch:${source.id ?? source.code}` : `pickup:${source.id}`;
}
