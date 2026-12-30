/**
 * How a customer's cartons are stood in the trailer. Pure.
 *
 * The system records which truck a carton is on and never where in it, so the
 * PLACE is made up — and the screen says so. The size and the count are not:
 * a lot measured carton by carton is drawn at that size, and one received by
 * its totals takes the size its volume gives (and prints no centimetres).
 */
export interface PackLot {
  id: string;
  n: number;
  /** length, width, height */
  cm: [number, number, number] | null;
  m3: number;
}

export interface Block {
  id: string;
  /** Metres: along the trailer, up, across. */
  size: [number, number, number];
  nx: number;
  ny: number;
  nz: number;
  /** Cartons drawn — the whole lot unless it is more than the trailer holds. */
  n: number;
  x0: number;
}

export const TRAILER = { from: -8.05, to: 5.25, width: 2.32, height: 2.5 };
const LENGTH = TRAILER.to - TRAILER.from;
const GAP = 0.06;
const MOST = 2400;

function sizeOf(lot: PackLot): [number, number, number] {
  const [l, w, h] = lot.cm
    ? lot.cm.map((v) => v / 100)
    : (() => {
        const side = Math.cbrt(
          Math.min(2, Math.max(0.004, lot.n > 0 && lot.m3 > 0 ? lot.m3 / lot.n : 0.064)),
        );
        return [side * 1.2, side, side / 1.2];
      })();
  const fit = (v: number, most: number) => Math.min(most, Math.max(0.05, v));
  return [fit(l!, 6), fit(h!, TRAILER.height), fit(w!, TRAILER.width)];
}

/** Measured cartons first — the one shown close up is the first block's — then the bigger lot. */
export const heroFirst = (a: Pick<PackLot, 'n' | 'cm'>, b: Pick<PackLot, 'n' | 'cm'>) =>
  Number(!a.cm) - Number(!b.cm) || b.n - a.n;

export function packLots(lots: PackLot[]): Block[] {
  const blocks: Block[] = [];
  let left = LENGTH;
  for (const lot of [...lots].filter((l) => l.n > 0).sort(heroFirst)) {
    const size = sizeOf(lot);
    const [w, h, d] = size;
    if (left < w) break;
    const n = Math.min(lot.n, MOST);
    const maxZ = Math.max(1, Math.floor(TRAILER.width / (d + 0.006)));
    let shape: [number, number, number] | null = null;
    // Chest-high and near the curtain while it fits — the way a small lot is
    // really stacked — then to the roof, then along the trailer.
    for (const long of [2.7, 5, LENGTH]) {
      for (const high of [1.45, TRAILER.height]) {
        for (let nz = 1; nz <= maxZ && !shape; nz += 1) {
          const ny = Math.min(n, Math.max(1, Math.floor((high + 0.001) / h)));
          const nx = Math.ceil(n / (ny * nz));
          if (nx * (w + 0.006) <= Math.min(long, left)) shape = [nx, ny, nz];
        }
      }
    }
    const [nx, ny, nz] = shape ?? [
      Math.max(1, Math.floor(left / (w + 0.006))),
      Math.max(1, Math.floor(TRAILER.height / h)),
      maxZ,
    ];
    blocks.push({ id: lot.id, size, nx, ny, nz, n: Math.min(n, nx * ny * nz), x0: 0 });
    left -= nx * (w + 0.006) + GAP;
  }
  const total = blocks.reduce((s, b) => s + b.nx * (b.size[0] + 0.006) + GAP, -GAP);
  let x = Math.min(TRAILER.to - total, Math.max(TRAILER.from, -total / 2));
  for (const b of blocks) {
    b.x0 = x;
    x += b.nx * (b.size[0] + 0.006) + GAP;
  }
  return blocks;
}

/** The stretches of the trailer left for everybody else's cargo. */
export function freeSlots(from: number, to: number): { x0: number; x1: number }[] {
  const out: { x0: number; x1: number }[] = [];
  const cut = (a: number, b: number) => {
    const n = Math.max(1, Math.round((b - a) / 1.6));
    if (b - a < 0.55) return;
    for (let i = 0; i < n; i += 1) {
      out.push({ x0: a + ((b - a) * i) / n + 0.03, x1: a + ((b - a) * (i + 1)) / n - 0.03 });
    }
  };
  cut(TRAILER.from, from - 0.28);
  cut(to + 0.28, TRAILER.to);
  return out;
}
