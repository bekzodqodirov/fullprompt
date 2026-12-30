import { getStorage } from '../../platform/files/storage';
import { logger } from '../../platform/logger';
import type { Cell } from './cells';
import { drawCell } from './draw';

/**
 * A close-up picture, from our own storage — drawn the first time anybody
 * needs it and kept for ever after.
 *
 * Drawn on demand and not shipped: the roads are 15,000 km and their close-ups
 * about half a gigabyte, of which a year of trucks looks at a fraction. One is
 * drawn at a time — it holds tens of megabytes, and the one Node process serves
 * the warehouses too. A cell that could not be drawn is answered «not now» and
 * the map stops its zoom above it; nothing else on the screen depends on it.
 */
const PREFIX = 'sat/v1';
const QUEUE_MAX = 8;
const COOL_MS = 90_000;

export type CellPart = 'image' | 'heights';
const nameOf = (id: string, part: CellPart) =>
  `${PREFIX}/${id}.${part === 'image' ? 'webp' : 'png'}`;
export const CELL_TYPE: Record<CellPart, string> = { image: 'image/webp', heights: 'image/png' };

const inFlight = new Map<string, Promise<{ image: Buffer; heights: Buffer }>>();
const failedAt = new Map<string, number>();
let tail: Promise<unknown> = Promise.resolve();

/** `SAT_NETWORK=off` — the suites set it (the `GEO_NETWORK` precedent): no test reaches the satellite archive. */
export function satelliteOff(): boolean {
  return process.env.SAT_NETWORK === 'off';
}

export async function cellPart(cell: Cell, part: CellPart): Promise<Buffer | null> {
  const stored = await getStorage()
    .get(nameOf(cell.id, part))
    .catch(() => null);
  if (stored) return stored;
  if (satelliteOff()) return null;
  const failed = failedAt.get(cell.id);
  if (failed && Date.now() - failed < COOL_MS) return null;
  const running = inFlight.get(cell.id);
  if (!running && inFlight.size >= QUEUE_MAX) return null;
  const job = running ?? start(cell);
  const made = await job.catch(() => null);
  return made?.[part] ?? null;
}

function start(cell: Cell) {
  const job = tail.then(async () => {
    const began = Date.now();
    try {
      const made = await drawCell(cell);
      // Heights first: the picture is what a second reader looks for, so a
      // half-kept cell is never a picture with no ground under it.
      const storage = getStorage();
      await storage
        .put(nameOf(cell.id, 'heights'), made.heights, CELL_TYPE.heights)
        .then(() => storage.put(nameOf(cell.id, 'image'), made.image, CELL_TYPE.image))
        .catch((err: unknown) =>
          logger.warn({ err, cell: cell.id }, '[satellite] could not keep a cell'),
        );
      failedAt.delete(cell.id);
      logger.info(
        { cell: cell.id, ms: Date.now() - began, bytes: made.image.length },
        '[satellite] drew a cell',
      );
      return made;
    } catch (err) {
      failedAt.set(cell.id, Date.now());
      logger.warn({ err, cell: cell.id }, '[satellite] could not draw a cell');
      throw err;
    } finally {
      inFlight.delete(cell.id);
    }
  });
  inFlight.set(cell.id, job);
  tail = job.catch(() => undefined);
  return job;
}
