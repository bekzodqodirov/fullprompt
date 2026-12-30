import sharp from 'sharp';
import { CELL_GRID, CELLS, type Cell } from './cells';
import { decodeTile, readCogHeader, type CogLevel } from './cog';

/**
 * One cell drawn from public data: a picture and the heights under it.
 *
 * The picture is ESA WorldCover's cloud-free Sentinel-2 composite (CC BY 4.0,
 * © ESA WorldCover project, contains modified Copernicus Sentinel data), the
 * heights are the public terrain tiles (Mapzen / AWS). Both live in open S3
 * buckets. Nothing about a customer or a truck leaves the server: the requests
 * name a square degree of the earth.
 */
const MOSAIC = 'https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021';
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const HEAD_BYTES = 65_536;
const ONE_REQUEST_MS = 25_000;
const AT_ONCE = 6;

export type Fetcher = (url: string, range?: [number, number]) => Promise<Buffer>;

export const fetchPublic: Fetcher = async (url, range) => {
  const res = await fetch(url, {
    headers: range ? { range: `bytes=${range[0]}-${range[1]}` } : {},
    signal: AbortSignal.timeout(ONE_REQUEST_MS),
  });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return Buffer.from(await res.arrayBuffer());
};

async function pooled<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) await work(next);
    }),
  );
}

/** The one process serves everybody: long pixel loops give way between bands. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

interface Raster {
  data: Float32Array;
  w: number;
  h: number;
  bands: number;
}

function sample(r: Raster, x: number, y: number, band: number): number {
  const cx = Math.min(r.w - 1.001, Math.max(0, x));
  const cy = Math.min(r.h - 1.001, Math.max(0, y));
  const i = Math.floor(cx);
  const j = Math.floor(cy);
  const fx = cx - i;
  const fy = cy - j;
  const at = (a: number, b: number) => r.data[(b * r.w + a) * r.bands + band]!;
  return (
    (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) +
    (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy
  );
}

/** The mosaic's red, green and blue under `bounds`, at the smallest stored copy that is sharp enough. */
export async function readMosaic(
  bounds: Cell['bounds'],
  perDegree: number,
  get: Fetcher,
): Promise<Raster> {
  const [west, south, east, north] = bounds;
  const squares: { lon: number; lat: number }[] = [];
  for (let lat = Math.floor(south); lat < north; lat += 1) {
    for (let lon = Math.floor(west); lon < east; lon += 1) squares.push({ lon, lat });
  }
  let out: Raster | null = null;
  let scale = 0;
  const jobs: {
    level: CogLevel;
    url: string;
    tx: number;
    ty: number;
    index: number;
    x0: number;
    y0: number;
  }[] = [];
  const heads = await Promise.all(
    squares.map(async (q) => {
      const name = `N${String(q.lat).padStart(2, '0')}E${String(q.lon).padStart(3, '0')}`;
      const url = `${MOSAIC}/N${String(q.lat).padStart(2, '0')}/ESA_WorldCover_10m_2021_v200_${name}_S2RGBNIR.tif`;
      return { ...q, url, levels: readCogHeader(await get(url, [0, HEAD_BYTES - 1])) };
    }),
  );
  for (const q of heads) {
    // Widths are pixels per degree, since every file is one degree wide.
    const level = [...q.levels].reverse().find((l) => l.width >= perDegree * 0.9) ?? q.levels[0]!;
    if (!out) {
      scale = level.width;
      const w = Math.ceil((east - west) * scale) + 2;
      const h = Math.ceil((north - south) * scale) + 2;
      out = { data: new Float32Array(w * h * 3), w, h, bands: 3 };
    }
    if (level.width !== scale) throw new Error('mosaic files disagree about their size');
    const px0 = Math.max(0, Math.floor((west - q.lon) * scale));
    const px1 = Math.min(scale - 1, Math.ceil((east - q.lon) * scale));
    const py0 = Math.max(0, Math.floor((q.lat + 1 - north) * scale));
    const py1 = Math.min(scale - 1, Math.ceil((q.lat + 1 - south) * scale));
    const across = Math.ceil(level.width / level.tile);
    // Where this file's first pixel falls in the window.
    const x0 = Math.round((q.lon - west) * scale);
    const y0 = Math.round((north - q.lat - 1) * scale);
    for (let ty = Math.floor(py0 / level.tile); ty <= Math.floor(py1 / level.tile); ty += 1) {
      for (let tx = Math.floor(px0 / level.tile); tx <= Math.floor(px1 / level.tile); tx += 1) {
        jobs.push({
          level,
          url: q.url,
          tx,
          ty,
          index: ty * across + tx,
          x0: x0 + tx * level.tile,
          y0: y0 + ty * level.tile,
        });
      }
    }
  }
  const raster = out!;
  await pooled(jobs, async (job) => {
    const from = job.level.offsets[job.index]!;
    const size = job.level.sizes[job.index]!;
    // An empty tile of the file is written with no bytes at all.
    if (size === 0) return;
    const px = await decodeTile(job.level, await get(job.url, [from, from + size - 1]));
    const { tile, bands } = job.level;
    // The last tiles of a file run past its edge and are padded with nothing:
    // copied, the padding would blank the neighbouring square degree.
    const across = Math.min(tile, job.level.width - job.tx * tile);
    const down = Math.min(tile, job.level.height - job.ty * tile);
    for (let y = 0; y < down; y += 1) {
      const oy = job.y0 + y;
      if (oy < 0 || oy >= raster.h) continue;
      for (let x = 0; x < across; x += 1) {
        const ox = job.x0 + x;
        if (ox < 0 || ox >= raster.w) continue;
        const s = (y * tile + x) * bands;
        const d = (oy * raster.w + ox) * 3;
        raster.data[d] = px[s]!;
        raster.data[d + 1] = px[s + 1]!;
        raster.data[d + 2] = px[s + 2]!;
      }
    }
    await breathe();
  });
  return raster;
}

/** Metres above the sea under `bounds`. */
export async function readHeights(bounds: Cell['bounds'], zoom: number, get: Fetcher) {
  const n = 2 ** zoom;
  const tx = (lon: number) => ((lon + 180) / 360) * n;
  const ty = (lat: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
  const [west, south, east, north] = bounds;
  const x0 = Math.floor(tx(west));
  const x1 = Math.floor(tx(east));
  const y0 = Math.floor(ty(north));
  const y1 = Math.floor(ty(south));
  const r: Raster = {
    w: (x1 - x0 + 1) * 256,
    h: (y1 - y0 + 1) * 256,
    bands: 1,
    data: new Float32Array(0),
  };
  r.data = new Float32Array(r.w * r.h);
  const tiles: { x: number; y: number }[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) tiles.push({ x, y });
  await pooled(tiles, async (t) => {
    const { data, info } = await sharp(await get(`${TERRAIN}/${zoom}/${t.x}/${t.y}.png`))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.width !== 256 || info.height !== 256)
      throw new Error('terrain tile has the wrong size');
    for (let y = 0; y < 256; y += 1) {
      for (let x = 0; x < 256; x += 1) {
        const s = (y * 256 + x) * info.channels;
        r.data[((t.y - y0) * 256 + y) * r.w + (t.x - x0) * 256 + x] =
          data[s]! * 256 + data[s + 1]! + data[s + 2]! / 256 - 32768;
      }
    }
  });
  return (lon: number, lat: number) =>
    sample(r, (tx(lon) - x0) * 256 - 0.5, (ty(lat) - y0) * 256 - 0.5, 0);
}

const SOFT = 1 - Math.exp(-1.75 * 1.45);

/** Reflectance to the colour a person would see — the same curve the base map was drawn with. */
export function tone(r: number, g: number, b: number): [number, number, number] {
  const curve = (v: number) =>
    Math.min(1, Math.max(0, (1 - Math.exp((-1.75 * v) / 3300)) / SOFT)) ** 0.92;
  const c = [curve(r), curve(g), curve(b)] as [number, number, number];
  const grey = (c[0] + c[1] + c[2]) / 3;
  return c.map((v) => {
    const s = Math.min(1, Math.max(0, grey + (v - grey) * 1.38));
    return Math.min(1, Math.max(0, s * s * (3 - 2 * s) * 0.42 + s * 0.58));
  }) as [number, number, number];
}

/** Heights in the PNG the browser reads: (metres + 200) × 7 across two channels, `map` in terrain.ts. */
export function packHeights(values: Float32Array, side: number): Promise<Buffer> {
  const rgb = Buffer.alloc(side * side * 3);
  for (let i = 0; i < side * side; i += 1) {
    const v = Math.min(65_535, Math.max(0, Math.round((values[i]! + 200) * 7)));
    rgb[i * 3] = v >> 8;
    rgb[i * 3 + 1] = v & 255;
  }
  return sharp(rgb, { raw: { width: side, height: side, channels: 3 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

export async function drawCell(
  cell: Cell,
  get: Fetcher = fetchPublic,
): Promise<{ image: Buffer; heights: Buffer }> {
  const spec = CELLS[cell.kind];
  const [west, south, east, north] = cell.bounds;
  const w = spec.px;
  const h = Math.round((w * spec.h * 1.3) / spec.w);
  const [mosaic, height] = await Promise.all([
    readMosaic(cell.bounds, w / spec.w, get),
    readHeights(cell.bounds, cell.kind === 'm' ? 10 : 12, get),
  ]);

  const rgb = Buffer.alloc(w * h * 3);
  const metres = (spec.w * 85_000) / w;
  const relief = cell.kind === 'm' ? 0.5 : 0.25;
  let above = new Float32Array(w);
  let here = new Float32Array(w);
  const rowOf = (y: number, into: Float32Array) => {
    const lat = north - ((y + 0.5) * (north - south)) / h;
    for (let x = 0; x < w; x += 1)
      into[x] = Math.max(0, height(west + ((x + 0.5) * (east - west)) / w, lat));
    return into;
  };
  rowOf(0, above);
  const last: [number, number, number] = [0.4, 0.36, 0.3];
  for (let y = 0; y < h; y += 1) {
    rowOf(Math.min(h - 1, y + 1), here);
    const my = ((y + 0.5) / h) * (mosaic.h - 2);
    for (let x = 0; x < w; x += 1) {
      const mx = ((x + 0.5) / w) * (mosaic.w - 2);
      const r = sample(mosaic, mx, my, 0);
      const g = sample(mosaic, mx, my, 1);
      const b = sample(mosaic, mx, my, 2);
      let c: [number, number, number];
      // A hole in the mosaic is snow that never cleared, or a gap: the first
      // is white and high, the second takes its neighbour's colour.
      if (r + g + b < 30) c = here[x]! > 3800 ? [0.93, 0.95, 0.98] : last;
      else c = tone(r, g, b);
      last[0] = c[0];
      last[1] = c[1];
      last[2] = c[2];
      // The composite is lit from the south-east already; this only brings
      // back the relief a yearly average washes out.
      const nx =
        (-(here[Math.min(w - 1, x + 1)]! - here[Math.max(0, x - 1)]!) / 2 / metres) * relief;
      const ny = ((here[x]! - above[x]!) / metres) * relief;
      const lit = Math.min(
        1.45,
        Math.max(0.35, (nx * -0.5 + ny * 0.5 + 0.707) / Math.hypot(nx, ny, 1) / 0.707),
      );
      const k = 0.45 + 0.55 * lit;
      const d = (y * w + x) * 3;
      for (let i = 0; i < 3; i += 1) rgb[d + i] = Math.min(255, Math.round(c[i]! * k * 255));
    }
    [above, here] = [here, above];
    if (y % 48 === 47) await breathe();
  }

  const grid = new Float32Array(CELL_GRID * CELL_GRID);
  for (let j = 0; j < CELL_GRID; j += 1) {
    for (let i = 0; i < CELL_GRID; i += 1) {
      grid[j * CELL_GRID + i] = Math.max(
        0,
        height(
          west + ((east - west) * i) / (CELL_GRID - 1),
          north - ((north - south) * j) / (CELL_GRID - 1),
        ),
      );
    }
  }
  const picture = sharp(rgb, { raw: { width: w, height: h, channels: 3 } });
  if (cell.kind === 'n') picture.sharpen({ sigma: 1.1 });
  const [image, heights] = await Promise.all([
    picture.webp({ quality: cell.kind === 'n' ? 76 : 72 }).toBuffer(),
    packHeights(grid, CELL_GRID),
  ]);
  return { image, heights };
}
