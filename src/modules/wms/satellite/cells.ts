/**
 * The two close-up pictures under a truck on the customer's map
 * (`docs/JONLI-XARITA.md`): `m` is the valley it drives through, `n` the last
 * kilometres around it. Pure and import-free — the browser asks for a cell by
 * the same arithmetic the server draws it with.
 *
 * A cell is centred on a GRID and not on the truck, so a truck that creeps
 * along a road asks for the picture the customer before it already paid for.
 * `dx`/`dy` are small enough that the 1.2 km square drawn around the truck
 * stays clear of the blended edge of its `n`, wherever in the step it stands
 * (`tests/unit/satellite-cells.test.ts` walks it).
 */
export type CellKind = 'm' | 'n';

export interface CellSpec {
  /** Degrees the picture covers. */
  w: number;
  h: number;
  /** Grid step between two centres. */
  dx: number;
  dy: number;
  /** Pixels across the picture. */
  px: number;
}

export const CELLS: Record<CellKind, CellSpec> = {
  m: { w: 1.1, h: 0.9, dx: 0.3, dy: 0.24, px: 1600 },
  n: { w: 0.17, h: 0.13, dx: 0.08, dy: 0.06, px: 1440 },
};

/** Heights per cell, a side: every picture carries the same square grid. */
export const CELL_GRID = 257;

export interface Cell {
  id: string;
  kind: CellKind;
  lon: number;
  lat: number;
  /** west, south, east, north */
  bounds: [number, number, number, number];
}

function cellOf(kind: CellKind, ix: number, iy: number): Cell {
  const s = CELLS[kind];
  const lon = ix * s.dx;
  const lat = iy * s.dy;
  return {
    id: `${kind}${ix}_${iy}`,
    kind,
    lon,
    lat,
    bounds: [lon - s.w / 2, lat - s.h / 2, lon + s.w / 2, lat + s.h / 2],
  };
}

/** The cell a point is drawn on. */
export function cellAt(kind: CellKind, lon: number, lat: number): Cell {
  const s = CELLS[kind];
  return cellOf(kind, Math.round(lon / s.dx), Math.round(lat / s.dy));
}

/** A cell out of an address — null for anything that is not one. */
export function parseCell(id: string): Cell | null {
  const m = /^([mn])(\d{1,4})_(\d{1,4})$/.exec(id);
  if (!m) return null;
  return cellOf(m[1] as CellKind, Number(m[2]), Number(m[3]));
}
