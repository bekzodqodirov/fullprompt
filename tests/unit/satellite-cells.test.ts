import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { CELL_GRID, CELLS, cellAt, parseCell } from '@/modules/wms/satellite/cells';
import { CogFormatError, decodeTile, readCogHeader } from '@/modules/wms/satellite/cog';
import { onCorridor } from '@/modules/wms/satellite/corridor';
import { drawCell, packHeights, tone, type Fetcher } from '@/modules/wms/satellite/draw';

describe('the grid of close-ups', () => {
  it('keeps the truck’s 1.2 km square clear of the blended rim, wherever in a step it stands', () => {
    // The rim is 12 % of the picture (`World.blend`), the square 1200 m each way.
    const s = CELLS.n;
    for (const lat of [22.6, 31.3, 40.2, 44.6]) {
      const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
      const sideKm = s.w * (0.5 - 0.06) * kx - (s.dx / 2) * kx;
      const upKm = s.h * (0.5 - 0.06) * 111.32 - (s.dy / 2) * 111.32;
      expect(sideKm, `east-west at ${lat}`).toBeGreaterThan(1.2);
      expect(upKm, `north-south at ${lat}`).toBeGreaterThan(1.2);
    }
  });

  it('gives neighbours on a road the same cell, and reads its own address back', () => {
    const a = cellAt('n', 73.482, 40.194);
    expect(cellAt('n', 73.486, 40.19).id).toBe(a.id);
    expect(parseCell(a.id)).toEqual(a);
  });

  it('refuses anything that is not a cell', () => {
    for (const bad of ['', 'n', 'x1_2', 'n1_2.webp', '../n1_2', 'n-1_2', 'n12345_1', 'n1_2_3']) {
      expect(parseCell(bad), bad).toBeNull();
    }
  });

  it('draws only along our roads', () => {
    // Every stretch a truck can stand on: both borders, both ends, the desert.
    for (const [lon, lat] of [
      [120.07, 29.31],
      [113.26, 23.13],
      [80.42, 44.2],
      [76.95, 43.25],
      [73.48, 40.19],
      [72.34, 40.78],
      [69.24, 41.31],
    ] as const) {
      expect(onCorridor(cellAt('n', lon, lat)), `${lon},${lat}`).toBe(true);
      expect(onCorridor(cellAt('m', lon, lat)), `${lon},${lat}`).toBe(true);
    }
    for (const [lon, lat] of [
      [37.6, 55.7],
      [2.3, 48.8],
      [90, 28],
    ] as const) {
      expect(onCorridor(cellAt('n', lon, lat)), `${lon},${lat}`).toBe(false);
      expect(onCorridor(cellAt('m', lon, lat)), `${lon},${lat}`).toBe(false);
    }
  });
});

/** One file of the mosaic's own layout: 32×32 pixels in 16-pixel tiles, every sample `value(x, y, band)`. */
function tiff(
  size: number,
  tile: number,
  value: (x: number, y: number, band: number) => number,
): Buffer {
  const bands = 4;
  const across = size / tile;
  const tiles: Buffer[] = [];
  for (let ty = 0; ty < across; ty += 1) {
    for (let tx = 0; tx < across; tx += 1) {
      const raw = Buffer.alloc(tile * tile * bands * 2);
      for (let y = 0; y < tile; y += 1) {
        for (let x = 0; x < tile; x += 1) {
          for (let b = 0; b < bands; b += 1) {
            const v = value(tx * tile + x, ty * tile + y, b);
            const left = x > 0 ? value(tx * tile + x - 1, ty * tile + y, b) : 0;
            raw.writeUInt16LE((v - left) & 0xffff, ((y * tile + x) * bands + b) * 2);
          }
        }
      }
      tiles.push(deflateSync(raw));
    }
  }
  const n = tiles.length;
  const tags = 11;
  const ifd = 8;
  const after = ifd + 2 + tags * 12 + 4;
  const bitsAt = after;
  const offsetsAt = bitsAt + 8;
  const sizesAt = offsetsAt + n * 4;
  let at = sizesAt + n * 4;
  const head = Buffer.alloc(at);
  head.write('II', 0, 'latin1');
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(ifd, 4);
  head.writeUInt16LE(tags, ifd);
  const put = (i: number, tag: number, type: number, count: number, v: number) => {
    const e = ifd + 2 + i * 12;
    head.writeUInt16LE(tag, e);
    head.writeUInt16LE(type, e + 2);
    head.writeUInt32LE(count, e + 4);
    if (type === 3 && count === 1) head.writeUInt16LE(v, e + 8);
    else head.writeUInt32LE(v, e + 8);
  };
  put(0, 256, 3, 1, size);
  put(1, 257, 3, 1, size);
  put(2, 258, 3, 4, bitsAt);
  put(3, 259, 3, 1, 8);
  put(4, 277, 3, 1, bands);
  put(5, 284, 3, 1, 1);
  put(6, 317, 3, 1, 2);
  put(7, 322, 3, 1, tile);
  put(8, 323, 3, 1, tile);
  put(9, 324, 4, n, offsetsAt);
  put(10, 325, 4, n, sizesAt);
  for (let b = 0; b < 4; b += 1) head.writeUInt16LE(16, bitsAt + b * 2);
  tiles.forEach((t, i) => {
    head.writeUInt32LE(at, offsetsAt + i * 4);
    head.writeUInt32LE(t.length, sizesAt + i * 4);
    at += t.length;
  });
  return Buffer.concat([head, ...tiles]);
}

describe('reading the mosaic', () => {
  it('undoes the predictor and the interleaving', async () => {
    const file = tiff(32, 16, (x, y, b) => x * 100 + y * 7 + b * 10_000);
    const [level] = readCogHeader(file);
    expect(level).toMatchObject({ width: 32, height: 32, tile: 16, bands: 4 });
    const i = 3; // the last tile: columns and rows 16-31
    const px = await decodeTile(
      level!,
      file.subarray(level!.offsets[i], level!.offsets[i]! + level!.sizes[i]!),
    );
    expect(px[(5 * 16 + 9) * 4 + 2]).toBe((16 + 9) * 100 + (16 + 5) * 7 + 20_000);
  });

  it('refuses another layout by name instead of decoding noise', () => {
    expect(() => readCogHeader(Buffer.from('MM\0*000000000000'))).toThrow(CogFormatError);
    const wrong = tiff(16, 16, () => 1);
    wrong.writeUInt16LE(5, 8 + 2 + 3 * 12 + 8); // LZW
    expect(() => readCogHeader(wrong)).toThrow(CogFormatError);
  });
});

describe('drawing a cell', () => {
  const ground = async () =>
    // 1682 m everywhere: 32768 + 1682 = 134 × 256 + 146.
    sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 134, g: 146, b: 0 } },
    })
      .png()
      .toBuffer();

  it('joins the square degrees it lies across: no seam where two files meet', async () => {
    // This cell crosses latitude 40. The files are one size, their padding a
    // different colour, so a copied padding would show.
    const cell = cellAt('m', 73.2, 40.08);
    expect(Math.floor(cell.bounds[1])).not.toBe(Math.floor(cell.bounds[3]));
    const file = tiff(1536, 512, () => 1500);
    const terrain = await ground();
    const get: Fetcher = async (url, range) =>
      url.endsWith('.tif') ? file.subarray(range![0], range![1] + 1) : terrain;
    const made = await drawCell(cell, get);
    const { data, info } = await sharp(made.image).raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(CELLS.m.px);
    let low = 255;
    let high = 0;
    for (let i = 0; i < data.length; i += info.channels * 97) {
      low = Math.min(low, data[i]!);
      high = Math.max(high, data[i]!);
    }
    expect(high - low, 'one flat colour in, one out').toBeLessThanOrEqual(3);

    const h = await sharp(made.heights).raw().toBuffer({ resolveWithObject: true });
    expect([h.info.width, h.info.height]).toEqual([CELL_GRID, CELL_GRID]);
    const mid = Math.floor(h.data.length / 2 / h.info.channels) * h.info.channels;
    expect((h.data[mid]! * 256 + h.data[mid + 1]!) / 7 - 200).toBeCloseTo(1682, 0);
  });

  it('fails as a whole when a piece is missing, so a half picture is never kept', async () => {
    await expect(
      drawCell(cellAt('n', 73.48, 40.19), async () => {
        throw new Error('503');
      }),
    ).rejects.toThrow('503');
  });

  it('keeps heights in the range two channels can carry', async () => {
    const png = await packHeights(new Float32Array([-500, 0, 1682.4, 20_000]), 2);
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const back = [0, 1, 2, 3].map((i) => (data[i * 3]! * 256 + data[i * 3 + 1]!) / 7 - 200);
    expect(back[0]).toBe(-200);
    expect(back[1]).toBeCloseTo(0, 0);
    expect(back[2]).toBeCloseTo(1682.4, 0);
    expect(back[3]).toBeLessThan(9200);
  });

  it('answers a colour inside the range for any reflectance', () => {
    for (const v of [0, 30, 500, 3300, 65_535]) {
      for (const c of tone(v, v / 2, 0)) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
  });
});
