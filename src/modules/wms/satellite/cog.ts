import { promisify } from 'node:util';
import { inflate } from 'node:zlib';

const inflateAsync = promisify(inflate);

/**
 * Just enough of a Cloud-Optimised GeoTIFF to cut a window out of one.
 *
 * The satellite mosaic we draw from (ESA WorldCover, Sentinel-2 yearly
 * composite) is one 1°×1° file of ~600 MB per square degree, with its smaller
 * copies inside. Reading a window is: the header (one request), then only the
 * 1024-pixel tiles under the window at the size we need. Every file of that
 * product is written the same way — classic little-endian TIFF, deflate,
 * horizontal predictor, four interleaved 16-bit bands — and anything else is
 * refused by name rather than decoded into noise.
 */
export interface CogLevel {
  width: number;
  height: number;
  tile: number;
  bands: number;
  offsets: number[];
  sizes: number[];
}

export class CogFormatError extends Error {}

const TYPE_BYTES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8 };

export function readCogHeader(head: Buffer): CogLevel[] {
  if (head.toString('latin1', 0, 2) !== 'II' || head.readUInt16LE(2) !== 42) {
    throw new CogFormatError('not a classic little-endian TIFF');
  }
  const levels: CogLevel[] = [];
  let at = head.readUInt32LE(4);
  while (at > 0) {
    const n = head.readUInt16LE(at);
    const tags = new Map<number, number[]>();
    for (let i = 0; i < n; i += 1) {
      const e = at + 2 + i * 12;
      const type = head.readUInt16LE(e + 2);
      const count = head.readUInt32LE(e + 4);
      const size = TYPE_BYTES[type];
      if ((type !== 3 && type !== 4) || !size) continue;
      const from = size * count <= 4 ? e + 8 : head.readUInt32LE(e + 8);
      if (from + size * count > head.length)
        throw new CogFormatError('header is longer than expected');
      const values: number[] = [];
      for (let k = 0; k < count; k += 1) {
        values.push(type === 3 ? head.readUInt16LE(from + k * 2) : head.readUInt32LE(from + k * 4));
      }
      tags.set(head.readUInt16LE(e), values);
    }
    const one = (tag: number) => tags.get(tag)?.[0];
    const [width, height, tile, bands] = [one(256), one(257), one(322), one(277)];
    const offsets = tags.get(324);
    const sizes = tags.get(325);
    if (!width || !height || !tile || !bands || !offsets || !sizes)
      throw new CogFormatError('not a tiled image');
    if (one(259) !== 8 || one(317) !== 2 || one(258) !== 16 || one(323) !== tile) {
      throw new CogFormatError('not the deflate / predictor / 16-bit layout');
    }
    levels.push({ width, height, tile, bands, offsets, sizes });
    at = head.readUInt32LE(at + 2 + n * 12);
  }
  return levels;
}

/** One tile's pixels, bands interleaved. */
export async function decodeTile(level: CogLevel, packed: Buffer): Promise<Uint16Array> {
  const raw = await inflateAsync(packed);
  const { tile, bands } = level;
  if (raw.length !== tile * tile * bands * 2) throw new CogFormatError('tile has the wrong size');
  const px = new Uint16Array(tile * tile * bands);
  for (let i = 0; i < px.length; i += 1) px[i] = raw[i * 2]! | (raw[i * 2 + 1]! << 8);
  // Horizontal predictor: every sample is stored as the difference from the
  // same band one pixel to the left (Uint16Array wraps exactly as it must).
  const row = tile * bands;
  for (let y = 0; y < tile; y += 1) {
    for (let x = bands; x < row; x += 1) px[y * row + x]! += px[y * row + x - bands]!;
  }
  return px;
}
