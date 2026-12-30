import * as T from 'three';
import { cellAt, type Cell } from '@/modules/wms/satellite/cells';
import { clamp, mix, picture, pictureOf, SAT, type SignedLoad } from './kit';

/** Degrees to metres on one flat sheet, true to scale where the map's subject stands. */
export class Sheet {
  readonly kz = 111_320;
  readonly kx: number;
  constructor(
    readonly lon: number,
    readonly lat: number,
  ) {
    this.kx = this.kz * Math.cos((lat * Math.PI) / 180);
  }
  x = (lon: number) => (lon - this.lon) * this.kx;
  z = (lat: number) => -(lat - this.lat) * this.kz;
  lonAt = (x: number) => this.lon + x / this.kx;
  latAt = (z: number) => this.lat - z / this.kz;
  box(b: Bounds, inset = 0) {
    const [x0, x1, z0, z1] = [this.x(b[0]), this.x(b[2]), this.z(b[3]), this.z(b[1])];
    const [mx, mz] = [inset * (x1 - x0), inset * (z1 - z0)];
    return new T.Vector4(x0 + mx, z0 + mz, x1 - mx, z1 - mz);
  }
}

/** west, south, east, north */
export type Bounds = [number, number, number, number];

/** Metres above the sea on a regular grid of longitude and latitude. */
export class Heights {
  constructor(
    readonly b: Bounds,
    readonly w: number,
    readonly h: number,
    readonly v: Float32Array,
  ) {}
  has(lon: number, lat: number) {
    return lon >= this.b[0] && lon <= this.b[2] && lat >= this.b[1] && lat <= this.b[3];
  }
  at(lon: number, lat: number) {
    const x = clamp(
      ((lon - this.b[0]) / (this.b[2] - this.b[0])) * (this.w - 1),
      0,
      this.w - 1.001,
    );
    const y = clamp(
      ((this.b[3] - lat) / (this.b[3] - this.b[1])) * (this.h - 1),
      0,
      this.h - 1.001,
    );
    const i = Math.floor(x);
    const j = Math.floor(y);
    const k = j * this.w + i;
    const v = this.v;
    const top = mix(v[k]!, v[k + 1]!, x - i);
    return mix(top, mix(v[k + this.w]!, v[k + this.w + 1]!, x - i), y - j);
  }
}

/** (metres + 200) × 7 across the red and green channels — `packHeights` writes it. */
function readHeights(img: HTMLImageElement, b: Bounds): Heights {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const p = g.getImageData(0, 0, c.width, c.height).data;
  const v = new Float32Array(c.width * c.height);
  for (let i = 0; i < v.length; i += 1) v[i] = (p[i * 4]! * 256 + p[i * 4 + 1]!) / 7 - 200;
  return new Heights(b, c.width, c.height, v);
}

const NOWHERE = new T.Vector4(1e9, 1e9, 1e9, 1e9);

interface Uniforms {
  /** The rectangle a finer layer covers: nothing is drawn under it. */
  uC: { value: T.Vector4 };
  uA: { value: number };
  uE: { value: number };
  uD: { value: T.Texture };
  uK: { value: number };
  uM: { value: T.Texture | null };
  uG: { value: T.Vector4 };
}

function groundMaterial(
  map: T.Texture,
  grain: T.Texture,
  o: { mask: T.Texture | null; edge: number; grain: number; order: number },
) {
  const u: Uniforms = {
    uC: { value: NOWHERE.clone() },
    uA: { value: 0 },
    uE: { value: o.edge },
    uD: { value: grain },
    uK: { value: o.grain },
    uM: { value: o.mask },
    uG: { value: new T.Vector4() },
  };
  const m = new T.MeshBasicMaterial({
    map,
    toneMapped: false,
    transparent: true,
    polygonOffset: true,
    polygonOffsetFactor: o.order,
    polygonOffsetUnits: o.order * 4,
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vP;varying vec2 vL;varying vec2 vQ;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvP=(modelMatrix*vec4(position,1.)).xz;vL=position.xz;vQ=uv;',
      );
    // The base sheet gives way to the 5° squares that have finished fading in.
    const maskHead = o.mask
      ? `uniform sampler2D uM;uniform vec4 uG;
         float ms(vec2 p){vec2 q=(p-uG.xy)/uG.zw;return q.x<0.||q.y<0.||q.x>1.||q.y>1.?0.:texture2D(uM,q).r;}`
      : '';
    const maskCut = o.mask
      ? `if(min(min(ms(vP+vec2(9e3,9e3)),ms(vP-vec2(9e3,9e3))),
             min(ms(vP+vec2(9e3,-9e3)),ms(vP+vec2(-9e3,9e3))))>.6)discard;`
      : '';
    // Close up a satellite pixel is ten metres of mud; soil and scrub are added
    // on top of its colour.
    const soil =
      o.grain > 0
        ? `{float a=texture2D(uD,vL/13.).r,b=texture2D(uD,vL.yx/67.+.3).r,c=texture2D(uD,vL/310.+.7).r;
            float q=texture2D(uD,vL/29.+.13).r,f=texture2D(uD,vL/2.1+.4).r;
            float n=a*.26+b*.28+c*.26+f*.20,l=dot(diffuseColor.rgb,vec3(.3,.55,.15));
            diffuseColor.rgb=mix(vec3(l),diffuseColor.rgb,.80);
            float sc=smoothstep(.55,.70,q*.62+b*.38)*(1.-smoothstep(.30,.55,l));
            diffuseColor.rgb*=mix(1.,.30+1.40*n,uK);
            diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.50,.55,.40),sc*.62*uK);}`
        : '';
    const edge =
      o.edge > 0
        ? 'float e=min(min(vQ.x,1.-vQ.x),min(vQ.y,1.-vQ.y));diffuseColor.a*=smoothstep(0.,uE,e);'
        : '';
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec2 vP;varying vec2 vL;varying vec2 vQ;
         uniform vec4 uC;uniform float uA,uE,uK;uniform sampler2D uD;${maskHead}`,
      )
      .replace(
        '#include <map_fragment>',
        `if(vP.x>uC.x&&vP.x<uC.z&&vP.y>uC.y&&vP.y<uC.w)discard;
         ${maskCut}
         #include <map_fragment>
         ${soil}
         ${edge}
         diffuseColor.a*=uA;`,
      );
  };
  m.customProgramCacheKey = () => `ground|${!!o.mask}|${o.edge > 0}|${o.grain > 0}`;
  return { m, u };
}

export function sheetGeometry(grid: Heights, sheet: Sheet, uvIn: Bounds = grid.b) {
  const { w, h, b } = grid;
  const cx = sheet.x((b[0] + b[2]) / 2);
  const cz = sheet.z((b[1] + b[3]) / 2);
  const p = new Float32Array(w * h * 3);
  const uv = new Float32Array(w * h * 2);
  const id = new Uint32Array((w - 1) * (h - 1) * 6);
  let q = 0;
  for (let j = 0; j < h; j += 1) {
    const lat = b[3] - ((b[3] - b[1]) * j) / (h - 1);
    for (let i = 0; i < w; i += 1) {
      const k = j * w + i;
      const lon = b[0] + ((b[2] - b[0]) * i) / (w - 1);
      p[k * 3] = sheet.x(lon) - cx;
      p[k * 3 + 1] = grid.v[k]!;
      p[k * 3 + 2] = sheet.z(lat) - cz;
      uv[k * 2] = (lon - uvIn[0]) / (uvIn[2] - uvIn[0]);
      uv[k * 2 + 1] = (lat - uvIn[1]) / (uvIn[3] - uvIn[1]);
      if (i < w - 1 && j < h - 1) {
        id.set([k, k + w, k + 1, k + 1, k + w, k + w + 1], q);
        q += 6;
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(p, 3));
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  g.setIndex(new T.BufferAttribute(id, 1));
  return { g, cx, cz };
}

interface Layer {
  mesh: T.Mesh;
  heights: Heights;
  mat: T.MeshBasicMaterial;
  u: Uniforms;
  b: Bounds;
  used: number;
}

/** The place the camera is near: its two close-up cells. */
export interface Spot {
  m: Cell;
  n: Cell;
}
export const spotAt = (lon: number, lat: number): Spot => ({
  m: cellAt('m', lon, lat),
  n: cellAt('n', lon, lat),
});

const BASE: Bounds = [44, 12, 140, 58];
const SQ = { west: 60, south: 21, cols: 13, rows: 5, size: 5 };
/** The 5° squares that were drawn (`docs/JONLI-XARITA.md`): the southern row only around Guangzhou. */
const drawn = (lon: number, lat: number) =>
  lon >= 60 && lon <= 120 && lat <= 41 && (lat >= 26 || (lat === 21 && lon >= 100 && lon <= 115));
const LOCAL = 'loc';

/**
 * The ground, coarse to fine: the whole region → 5° squares → the valley (`m`)
 * → the last kilometres (`n`) → the 1.2 km square a truck stands in. Each finer
 * layer cuts itself out of the one under it and fades in at its edges.
 */
export class World {
  readonly group = new T.Group();
  private layers = new Map<string, Layer>();
  private busy = new Map<string, Promise<Layer | undefined>>();
  /** When a layer may be asked for again after a refusal. */
  private retry = new Map<string, number>();
  private mask: T.DataTexture;
  private tick = 0;
  private spot: Spot | null = null;
  private kept: string | null = null;

  constructor(
    readonly sheet: Sheet,
    private readonly grain: T.Texture,
    private readonly aniso: number,
    private readonly signed: SignedLoad,
    private readonly wake: () => void,
  ) {
    this.mask = new T.DataTexture(new Uint8Array(SQ.cols * SQ.rows * 4), SQ.cols, SQ.rows);
    this.mask.magFilter = this.mask.minFilter = T.NearestFilter;
    this.mask.needsUpdate = true;
  }

  get loading() {
    return this.busy.size > 0;
  }
  names() {
    return [...this.layers.keys()];
  }
  layer(name: string) {
    return this.layers.get(name);
  }
  /** Asked for and refused, not to be asked again yet. */
  refused(name: string) {
    return (this.retry.get(name) ?? 0) > performance.now();
  }

  elevation(lon: number, lat: number): number {
    for (const name of [LOCAL, this.spot?.n.id, this.spot?.m.id]) {
      const l = name && this.layers.get(name);
      if (l && l.mesh.visible && l.heights.has(lon, lat)) return l.heights.at(lon, lat);
    }
    const lo = Math.floor(lon / 5) * 5;
    const la = Math.floor((lat - 1) / 5) * 5 + 1;
    return (this.layers.get(`r${lo}_${la}`) ?? this.layers.get('base'))?.heights.at(lon, lat) ?? 0;
  }

  /** Two askers of one layer wait for the same answer. */
  load(name: string, b: Bounds, cell = false): Promise<Layer | undefined> {
    const have = this.layers.get(name);
    if (have || this.refused(name)) return Promise.resolve(have);
    const running = this.busy.get(name) ?? this.fetchLayer(name, b, cell);
    this.busy.set(name, running);
    return running;
  }

  private async fetchLayer(name: string, b: Bounds, cell: boolean): Promise<Layer | undefined> {
    try {
      const [img, grid] = await Promise.all(
        cell
          ? [
              this.signed(`/api/cabinet/sat/${name}`).then(pictureOf),
              this.signed(`/api/cabinet/sat/${name}?part=h`).then(pictureOf),
            ]
          : [picture(`${SAT}${name}.webp`), picture(`${SAT}${name}.png`)],
      );
      const map = new T.Texture(img);
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = this.aniso;
      map.needsUpdate = true;
      return this.add(name, readHeights(grid, b), map);
    } catch (err) {
      console.warn('[cabinet-3d]', name, err);
      this.retry.set(name, performance.now() + 20_000);
      return undefined;
    } finally {
      this.busy.delete(name);
    }
  }
  loadCell(cell: Cell) {
    return this.load(cell.id, cell.bounds, true);
  }
  loadBase() {
    return this.load('base', BASE);
  }

  /** The square around the truck, its ground cut to the road (`cutToRoad`), under the `n` cell's own picture. */
  addLocal(heights: Heights, cell: Cell) {
    const under = this.layers.get(cell.id)!;
    this.kept = cell.id;
    return this.add(LOCAL, heights, under.mat.map!, cell.bounds);
  }

  private add(name: string, heights: Heights, map: T.Texture, uvIn?: Bounds): Layer {
    const kind = name[0]!;
    const fine = kind === 'n' || name === LOCAL;
    if (fine) this.blend(name, heights);
    const { g, cx, cz } = sheetGeometry(heights, this.sheet, uvIn);
    const order = { b: 3, r: 2, m: 1, n: 0, l: -1 }[kind] ?? 0;
    const { m, u } = groundMaterial(map, this.grain, {
      mask: kind === 'b' ? this.mask : null,
      edge: kind === 'r' || name === LOCAL ? 0 : 0.06,
      grain: fine ? 1 : 0,
      order,
    });
    if (kind === 'b') {
      const v = this.sheet.box([
        SQ.west,
        SQ.south,
        SQ.west + SQ.cols * SQ.size,
        SQ.south + SQ.rows * SQ.size,
      ]);
      u.uG.value.set(v.x, v.w, v.z - v.x, v.y - v.w);
      u.uA.value = 1;
    }
    const mesh = new T.Mesh(g, m);
    mesh.position.set(cx, 0, cz);
    mesh.renderOrder = 3 - order;
    mesh.frustumCulled = kind !== 'b';
    this.group.add(mesh);
    const layer: Layer = { mesh, heights, mat: m, u, b: heights.b, used: ++this.tick };
    this.layers.set(name, layer);
    this.wake();
    return layer;
  }

  /** The rim of a fine layer takes the height of what lies under it, or the seam is a cliff. */
  private blend(name: string, h: Heights) {
    const under = this.layers.get(name === LOCAL ? this.kept! : (this.spot?.m.id ?? ''))?.heights;
    if (!under) return;
    for (let j = 0; j < h.h; j += 1) {
      for (let i = 0; i < h.w; i += 1) {
        const e = Math.min(i, j, h.w - 1 - i, h.h - 1 - j) / (h.w - 1);
        if (e >= 0.12) continue;
        const t = clamp(e / 0.12);
        const lon = h.b[0] + ((h.b[2] - h.b[0]) * i) / (h.w - 1);
        const lat = h.b[3] - ((h.b[3] - h.b[1]) * j) / (h.h - 1);
        if (!under.has(lon, lat)) continue;
        const k = j * h.w + i;
        h.v[k] = mix(under.at(lon, lat), h.v[k]!, t * t * (3 - 2 * t));
      }
    }
  }

  private drop(name: string) {
    const l = this.layers.get(name);
    if (!l) return;
    this.group.remove(l.mesh);
    l.mesh.geometry.dispose();
    if (name !== LOCAL) l.mat.map?.dispose();
    l.mat.dispose();
    this.layers.delete(name);
  }

  /** One frame: what to fetch, what to show, what gives way. True while something is still fading in. */
  update(
    dt: number,
    at: { lon: number; lat: number; d: number },
    spot: Spot | null,
    calm: boolean,
  ): boolean {
    this.spot = spot;
    const { lon, lat, d } = at;
    const reach = clamp((d * 1.25) / 111_320, 2, 26);
    const want: { name: string; b: Bounds; q: number }[] = [];
    if (d < 3.2e6) {
      for (let y = SQ.south; y < SQ.south + SQ.rows * 5; y += 5) {
        for (let x = SQ.west; x < SQ.west + SQ.cols * 5; x += 5) {
          const q = Math.hypot((x + 2.5 - lon) * 0.8, y + 2.5 - lat);
          if (q < reach + 2.6 && drawn(x, y))
            want.push({ name: `r${x}_${y}`, b: [x, y, x + 5, y + 5], q });
        }
      }
    }
    want.sort((a, b) => a.q - b.q);
    for (const t of want.slice(0, 14)) {
      const l = this.layers.get(t.name);
      if (l) l.used = ++this.tick;
      else if (this.busy.size < 4) void this.load(t.name, t.b);
    }
    if (spot && d < 4.5e5) {
      void this.loadCell(spot.m);
      // After its valley: the rim of `n` is blended into it.
      if (d < 1.1e5 && (this.layers.has(spot.m.id) || this.refused(spot.m.id)))
        void this.loadCell(spot.n);
      for (const id of [spot.m.id, spot.n.id]) {
        const l = this.layers.get(id);
        if (l) l.used = ++this.tick;
      }
    }
    this.forget('r', 16);
    this.forget('m', 2);
    this.forget('n', 2);

    let moving = false;
    const cut = this.mask.image.data;
    cut.fill(0);
    for (const [name, l] of this.layers) {
      const cell = name[0] === 'm' || name[0] === 'n';
      l.mesh.visible = cell
        ? name === spot?.m.id || name === spot?.n.id
        : name !== LOCAL || spot?.n.id === this.kept;
      if (!l.mesh.visible) continue;
      if (l.u.uA.value < 1) {
        l.u.uA.value = calm ? 1 : Math.min(1, l.u.uA.value + dt * 2.4);
        moving = true;
      }
      if (name[0] === 'r' && l.u.uA.value >= 1) {
        cut[(((l.b[1] - SQ.south) / 5) * SQ.cols + (l.b[0] - SQ.west) / 5) * 4] = 255;
      }
    }
    this.mask.needsUpdate = true;
    const rect = (name: string | undefined, inset: number) => {
      const l = name ? this.layers.get(name) : undefined;
      return l && l.mesh.visible && l.u.uA.value >= 1 ? this.sheet.box(l.b, inset) : NOWHERE;
    };
    const valley = rect(spot?.m.id, 0.065);
    const close = rect(spot?.n.id, 0.065);
    // Low down the coarse sheets are only seen through the horizon's haze.
    const coarse = d > 9000 || valley === NOWHERE;
    for (const [name, l] of this.layers) {
      if (name[0] === 'b' || name[0] === 'r') {
        l.u.uC.value.copy(valley);
        l.mesh.visible = coarse;
      } else if (name[0] === 'm') l.u.uC.value.copy(close);
      else if (name[0] === 'n') l.u.uC.value.copy(rect(LOCAL, 0.004));
    }
    return moving;
  }

  private forget(kind: string, most: number) {
    const mine = [...this.layers.keys()].filter(
      (k) => k[0] === kind && k !== this.kept && k !== this.spot?.m.id && k !== this.spot?.n.id,
    );
    if (mine.length <= most) return;
    mine.sort((a, b) => this.layers.get(a)!.used - this.layers.get(b)!.used);
    this.drop(mine[0]!);
  }

  destroy() {
    for (const k of [...this.layers.keys()]) this.drop(k);
    this.mask.dispose();
  }
}
