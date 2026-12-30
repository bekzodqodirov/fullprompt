import * as T from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { ClientLocale } from '@/modules/platform/telegram/client-labels';
import { cutToRoad, housesNear, straightNear, type LocalGround, type RoadPoint } from './ground';
import { calmMotion, clamp, dispose, mix, picture, SAT, smooth, type SignedLoad } from './kit';
import { CITIES, LANDS } from './places';
import { buildRoadside, noiseTile } from './roadside';
import { Sheet, spotAt, World } from './terrain';
import { roadAround, type LonLat, type Track } from './track';
import { buildTruck, type Truck, type TruckLot } from './truck';

/**
 * The customer's live map: one continuous zoom from the whole road to one of
 * their cartons (`docs/JONLI-XARITA.md`; the owner, 2026-12-30).
 *
 * One scene in metres around the truck. How far the camera is decides
 * everything: which ground is fetched, how much the mountains are exaggerated,
 * when the red line hands over to the asphalt, when the lorry stops and its
 * curtain opens. Nothing is drawn while nothing moves.
 */
export type Stop = 'all' | 'truck' | 'in' | 'box';
export interface Pin {
  key: string;
  kind: 'truck' | 'warehouse';
  point: { lon: number; lat: number } | null;
  html: string;
  label: string;
}
export interface LiveMapOptions {
  pins: Pin[];
  /** The truck this map is about: its road, and its inside. */
  truckKey: string | null;
  track: Track | null;
  moving: boolean;
  borders: number[][][];
  locale: ClientLocale;
  words: { title: string; mine: string; cm: string; north: string };
  signed: SignedLoad;
  /** Asked for only when somebody comes near. */
  road: () => Promise<LonLat[]>;
  lots: () => Promise<TruckLot[]>;
  /** A lot's carton in centimetres; null = nobody measured one, and none is printed. */
  sizeOf: (lotId: string | null) => [number, number, number] | null;
  cb: {
    pick: (key: string) => void;
    stage: (s: Stop) => void;
    /** «near»: fetching the truck's ground; «far»: it could not be had. */
    load: (what: 'near' | 'far' | null) => void;
    zoomed: () => void;
    touch: () => void;
    broke: () => void;
  };
}

const FOV = 36;
const TF = 2 * Math.tan(((FOV / 2) * Math.PI) / 180);

/** A value read off a few points on a logarithmic scale of distance. */
const table = (points: [number, number][], d: number) => {
  if (d <= points[0]![0]) return points[0]![1];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (d <= b[0]) return mix(a[1], b[1], smooth(Math.log(a[0]), Math.log(b[0]), Math.log(d)));
  }
  return points[points.length - 1]![1];
};

export async function buildLiveMap(host: HTMLElement, o: LiveMapOptions) {
  const { pins, track, cb, words, sizeOf } = o;
  const calm = calmMotion();
  const spotOf = track?.spot ?? null;
  const truckPin = pins.find((p) => p.key === o.truckKey) ?? null;
  const centre = spotOf ??
    truckPin?.point ??
    pins.find((p) => p.point)?.point ?? { lon: 90, lat: 38 };
  const sheet = new Sheet(centre.lon, centre.lat);
  const wx = sheet.x,
    wz = sheet.z,
    gx = sheet.lonAt,
    gz = sheet.latAt;
  const cv = document.createElement('canvas');
  cv.tabIndex = 0;
  cv.setAttribute('aria-label', words.title);
  cv.dataset.testid = 'cab-map-3d';
  cv.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab;outline-offset:-3px';
  const ov = document.createElement('div');
  ov.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
  host.append(cv, ov);
  const gl = new T.WebGLRenderer({
    canvas: cv,
    antialias: true,
    powerPreference: 'high-performance',
  });
  gl.toneMapping = T.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.02;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = T.PCFSoftShadowMap;
  gl.shadowMap.autoUpdate = false;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(FOV, 1, 1, 1e7),
    fog = new T.Fog(0, 1, 2),
    deep = new T.Color('#0c2437'),
    haze = new T.Color('#cddbe2'),
    bg = new T.Color();
  scene.fog = fog;
  scene.background = bg;
  const an = Math.min(8, gl.capabilities.getMaxAnisotropy()),
    det = noiseTile();
  det.anisotropy = an;
  let until = 0,
    dead = false;
  const wake = (ms = 1600) => {
    until = Math.max(until, performance.now() + ms);
  };
  const world = new World(sheet, det, an, o.signed, () => wake());
  const W0 = world.group;
  scene.add(W0);
  // sky and light
  const st = new T.Texture(await picture(SAT + 'sky.jpg'));
  st.colorSpace = T.SRGBColorSpace;
  st.mapping = T.EquirectangularReflectionMapping;
  st.needsUpdate = true;
  const pm = new T.PMREMGenerator(gl),
    env = pm.fromEquirectangular(st).texture;
  const st2 = st.clone();
  st2.mapping = T.UVMapping;
  st2.needsUpdate = true;
  const dome = new T.Mesh(
    new T.SphereGeometry(1, 48, 32),
    new T.MeshBasicMaterial({
      map: st2,
      side: T.BackSide,
      toneMapped: false,
      fog: false,
      depthWrite: false,
      transparent: true,
    }),
  );
  dome.renderOrder = -10;
  dome.scale.x = -1;
  dome.frustumCulled = false;
  scene.add(dome);
  const sunV = new T.Vector3(0.62, 0.86, 0.42).normalize(),
    sun = new T.DirectionalLight(0xfff0da, 3.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -15,
    right: 15,
    top: 13,
    bottom: -13,
    near: 5,
    far: 75,
  });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target, new T.HemisphereLight(0xdce9f5, 0x9a8264, 0.55));
  const base = await world.loadBase();
  if (!base) throw new Error('the base map did not load');
  // the road and the borders, at their own height
  const mats: LineMaterial[] = [],
    LM = (c: string, w: number, o = 1, dash = false) => {
      const m = new LineMaterial({
        color: new T.Color(c).getHex(),
        linewidth: w,
        transparent: true,
        opacity: o,
        dashed: dash,
        dashSize: 1,
        gapSize: 0.8,
        depthTest: false,
        depthWrite: false,
      });
      m.toneMapped = false;
      mats.push(m);
      return m;
    };
  const pt = (p: number[], u = 0) => [wx(p[0]!), p[2]! + u, wz(p[1]!)];
  const mk = (p: number[][], m: LineMaterial, o: number, u = 60) => {
    const g = new LineGeometry();
    g.setPositions(p.flatMap((q) => pt(q, u)));
    const l = new Line2(g, m);
    l.computeLineDistances();
    l.renderOrder = o;
    l.frustumCulled = false;
    W0.add(l);
    return l;
  };
  const doneP: number[][] = track?.done ?? [],
    restP: number[][] = track?.rest ?? [];
  const mB = LM('#ffffff', 1.1, 0.45);
  {
    const g = new LineSegmentsGeometry(),
      a: number[] = [];
    for (const l of o.borders)
      for (let i = 1; i < l.length; i++) a.push(...pt(l[i - 1]!, 100), ...pt(l[i]!, 100));
    g.setPositions(a);
    const l = new LineSegments2(g, mB);
    l.renderOrder = 8;
    l.frustumCulled = false;
    W0.add(l);
  }
  const mRb = LM('#ffffff', 3.2, 1, true),
    mDb = LM('#ffffff', 7.4),
    mD = LM('#d8141c', 4.6),
    rest = restP.length > 1 ? mk(restP, mRb, 10) : null,
    doneB = doneP.length > 1 ? mk(doneP, mDb, 11) : null,
    done = doneP.length > 1 ? mk(doneP, mD, 12) : null;
  // the last kilometres of it, exactly over the asphalt — once the ground there is known
  let nm: LineMaterial[] = [];
  const closeLine = (road: [number, number, number][]) => {
    const nr = (a: number, b: number) => {
      const o: number[] = [];
      for (let i = a; i <= b; i++) {
        const r = road[i]!;
        o.push(r[0], r[1] + 5, r[2]);
      }
      return o;
    };
    nm = [LM('#ffffff', 6.4, 0), LM('#d8141c', 4, 0), LM('#ffffff', 3, 0, true)];
    nm.forEach((m, i) => {
      m.depthTest = true;
      m.polygonOffset = true;
      m.polygonOffsetFactor = -i * 2 - 1;
      m.polygonOffsetUnits = -i * 8 - 4;
      const g = new LineGeometry();
      g.setPositions(i < 2 ? nr(0, 700) : nr(700, 1400));
      const l = new Line2(g, m);
      l.computeLineDistances();
      l.frustumCulled = false;
      l.renderOrder = 10 + i;
      W0.add(l);
    });
    nm[2]!.dashSize = 90;
    nm[2]!.gapSize = 70;
    for (const m of nm) m.resolution.set(W, H);
  };
  // the truck and its square of ground
  let tk: Truck | null = null,
    ground: LocalGround | null = null,
    lc: T.Group | null = null,
    near: Promise<void> | null = null;
  const place = spotOf ? spotAt(spotOf.lon, spotOf.lat) : null;
  let gaveUp = false;
  const ready = () =>
    (near ??= (async () => {
      if (!place) return;
      cb.load('near');
      const m = await world.loadCell(place.m);
      const n = m || world.refused(place.m.id) ? await world.loadCell(place.n) : undefined;
      if (dead) return;
      if (!n) {
        gaveUp = true;
        near = null;
        cb.load('far');
        wake();
        return;
      }
      gaveUp = false;
      const [line, houses, lots] = await Promise.all([o.road(), housesNear(sheet), o.lots()]);
      if (dead) return;
      ground = cutToRoad(
        roadAround(line, spotOf!, sheet.kx, sheet.kz),
        sheet,
        n.heights,
        (lo, la) => world.elevation(lo, la),
      );
      home = straightNear(ground);
      ts = parked ? home : home - 430;
      const loc = world.addLocal(ground.heights, place.n);
      closeLine(ground.line);
      lc = buildRoadside(ground, loc.mesh, houses, env, an);
      lc.visible = false;
      scene.add(lc);
      const built = await buildTruck(lots, env, an);
      if (dead) return;
      tk = built;
      mats.push(tk.frameMat);
      tk.frameMat.resolution.set(W, H);
      tk.root.visible = false;
      scene.add(tk.root);
      tMine.style.display = tk.hero ? '' : 'none';
      size();
      gl.compile(scene, cam);
      cb.load(null);
      if (pending) go(pending);
      wake();
    })().catch((e: unknown) => {
      console.warn('[cabinet-3d] the truck', e);
      near = null;
      gaveUp = true;
      cb.load('far');
    }));
  // names and pins
  const el = (tag: string, css: string) => {
    const e = document.createElement(tag);
    e.style.cssText = 'position:absolute;left:0;top:0;' + css;
    ov.append(e);
    return e;
  };
  const pk = pins
    .filter((p) => p.point)
    .map((p) => {
      const e = el(
        'button',
        'border:0;background:none;padding:7px;pointer-events:auto;cursor:pointer;line-height:0',
      ) as HTMLButtonElement;
      e.type = 'button';
      e.innerHTML = p.html;
      e.setAttribute('aria-label', p.label);
      e.dataset.testid = `cab-map-pin-${p.kind}`;
      e.onclick = () => cb.pick(p.key);
      const at = p.key === o.truckKey && spotOf ? spotOf : p.point;
      return {
        p,
        e,
        on: !!at,
        main: p.key === o.truckKey && !!spotOf,
        lon: at?.lon ?? 0,
        lat: at?.lat ?? 0,
        x: at ? wx(at.lon) : 0,
        z: at ? wz(at.lat) : 0,
      };
    });
  const TXT = 'color:#fff;white-space:nowrap;text-shadow:0 0 2px #000c,0 1px 6px #000b;';
  const ct = CITIES.map(({ name, lon: lo, lat: la, rank: r }) => {
    const e = el(
      'span',
      TXT + `font:${r === 1 ? 700 : 600} ${r === 1 ? 14 : 13}px/1 system-ui,sans-serif`,
    );
    e.innerHTML = `<i style="position:absolute;width:6px;height:6px;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px #0009;left:50%;top:50%"></i><b style="font:inherit;position:relative"></b>`;
    const dot = e.firstChild as HTMLElement,
      b = e.lastChild as HTMLElement;
    b.textContent = name[o.locale];
    return { e, b, dot, r, lo, la, w: 0, x: wx(lo), z: wz(la) };
  });
  const ld = LANDS.map(({ name, lon: lo, lat: la }) => {
    const e = el(
      'span',
      TXT + 'font:600 13px/1 system-ui,sans-serif;letter-spacing:.14em;opacity:.82',
    );
    e.textContent = name[o.locale];
    return { e, w: 0, x: wx(lo), z: wz(la), lo, la };
  });
  const cp = el(
    'div',
    'right:10px;left:auto;top:160px;width:44px;height:44px;border-radius:50%;background:#111a;color:#fff;font:700 13px/1 system-ui,sans-serif;display:grid;place-items:center',
  );
  cp.innerHTML = `<span style="display:grid;justify-items:center;gap:3px"><i style="border:5px solid transparent;border-bottom:9px solid #ff4b52;border-top:0"></i>${words.north}</span>`;
  const tag = (t: string) => {
    const e = el(
      'span',
      'background:#111c;color:#fff;border-radius:8px;padding:5px 9px;font:600 14px/1.25 system-ui,sans-serif;white-space:nowrap;visibility:hidden',
    );
    e.textContent = t;
    return e;
  };
  const tMine = tag(words.mine);
  tMine.style.background = '#c4121a';
  const tD = [tag(''), tag(''), tag('')] as const;
  // the camera
  let ft = true,
    W = 1,
    H = 1,
    ratio = Math.min(devicePixelRatio || 1, 2),
    asp = 1;
  const fitD = (m: number) => m / (TF * Math.min(asp, 1.5));
  let dA = 8e6,
    dT = 40,
    dI = 15,
    dB = 2.8,
    yA = 0,
    cA = { x: 0, z: 0 };
  const all = [...doneP, ...restP];
  const size = () => {
    W = host.clientWidth || 1;
    H = host.clientHeight || 1;
    asp = W / H;
    gl.setPixelRatio(ratio);
    gl.setSize(W, H, false);
    cam.aspect = asp;
    for (const m of mats) m.resolution.set(W, H);
    dT = Math.max(fitD(12.6), 18);
    dI = Math.min(dT * 0.8, Math.max(fitD(Math.max(4.4, (tk?.size[0] ?? 2.4) + 1.6)), 6.2));
    const w = tk?.heroSize ?? [0.6, 0.5, 0.5];
    dB = clamp(fitD(Math.max(0.75, (w[0] + w[2] * 0.4) * 1.5)), 1.5, dI * 0.6);
    const pts = [
      ...all.map((p) => [wx(p[0]!), wz(p[1]!)] as const),
      ...pk.map((p) => [p.x, p.z] as const),
    ];
    const fit = (turn: number) => {
      const c = Math.cos(turn),
        s = Math.sin(turn);
      let a = 1e9,
        b = -1e9,
        e = 1e9,
        f = -1e9;
      for (const [x, z] of pts) {
        const r = x * c - z * s,
          q = x * s + z * c;
        a = Math.min(a, r);
        b = Math.max(b, r);
        e = Math.min(e, q);
        f = Math.max(f, q);
      }
      const r = (a + b) / 2,
        q = (e + f) / 2;
      return {
        turn,
        x: r * c + q * s,
        z: -r * s + q * c,
        d: Math.max(((b - a) * 1.5) / (TF * asp), ((f - e) * 1.2) / TF),
      };
    };
    // North stays up unless a turn makes the road much larger — a tall phone and a road that runs west.
    let best = fit(0);
    for (const turn of [0.4, 0.8, -0.4, -0.8]) {
      const t = fit(turn);
      if (t.d < best.d * 0.86) best = t;
    }
    yA = best.turn;
    cA = { x: best.x, z: best.z };
    dA = clamp(best.d, 7e5, 9.5e6);
    wake();
  };
  const ro = new ResizeObserver(() => {
    const at = stage === 'all' && !fly && !ps.size && Math.abs(want.d - dA) < 1;
    size();
    if (at) {
      want.d = cur.d = dA;
      want.x = cur.x = cA.x;
      want.z = cur.z = cA.z;
    }
    cam.updateProjectionMatrix();
    if (!ft) gl.render(scene, cam);
  });
  type C = { d: number; x: number; z: number };
  const cur: C = { d: 0, x: 0, z: 0 },
    want: C = { d: 0, x: 0, z: 0 };
  let uy = 0,
    up = 0,
    wy = 0,
    wp = 0,
    stage: Stop = 'all',
    fly: null | { a: C; b: C; t: number; ms: number } = null,
    ts = 0,
    sp = 16.5,
    op = 0,
    ins = 0,
    bx = 0,
    intro = calm ? 1 : 0;
  const parked = !o.moving || calm;
  // The straight stretch it is looked at on (`straightNear`); known with the ground.
  let home = 0;
  if (!parked) ts = -430;
  const lane = o.moving ? 1.95 : 5.1;
  const ps = new Map<number, [number, number]>();
  size();
  want.d = cur.d = dA;
  want.x = cur.x = cA.x;
  want.z = cur.z = cA.z;
  ro.observe(host);
  const still: RoadPoint = { x: 0, y: 0, z: 0, dx: 1, dz: 0, dy: 0 };
  const tp = () => (ground ? ground.onRoad(ts, lane) : still),
    dOf = (s: Stop) => (s === 'all' ? dA : s === 'truck' ? dT : s === 'in' ? dI : dB);
  /** Which place was asked for last: a slow close-up must not pull the camera back to an earlier one. */
  let asked = '';
  /** A stop pressed before the truck's ground had come: taken as soon as it has. */
  let pending: Stop | null = null;
  const go = (s: Stop) => {
    asked = '';
    pending = s !== 'all' && !tk ? s : null;
    if (s !== 'all') {
      if (!place) return;
      void ready();
    }
    uy = wy = up = wp = 0;
    const q = tp(),
      b = s === 'all' ? { d: dA, x: cA.x, z: cA.z } : { d: dOf(s), x: q.x, z: q.z },
      dec = Math.abs(Math.log(cur.d / b.d));
    if (calm) {
      Object.assign(want, b);
      Object.assign(cur, b);
      wake();
    } else {
      fly = { a: { ...cur }, b, t: 0, ms: clamp(700 + dec * 330, 700, 5200) };
    }
    wake(6000);
  };
  const flyTo = (k: string) => {
    asked = k;
    pending = null;
    const p = pk.find((q) => q.p.key === k);
    if (!p) return go('all');
    if (p.main) return go('truck');
    uy = wy = 0;
    const down = (d: number) => {
      const b = { d, x: p.x, z: p.z };
      if (calm) {
        Object.assign(want, b);
        Object.assign(cur, b);
      } else fly = { a: { ...cur }, b, t: 0, ms: 2600 };
      wake(4000);
    };
    if (p.p.kind === 'truck') return down(60000);
    const spot = spotAt(p.lon, p.lat);
    if (world.layer(spot.n.id)) return down(15000);
    down(160000);
    cb.load('near');
    void (async () => {
      const m = await world.loadCell(spot.m);
      const n = m && (await world.loadCell(spot.n));
      if (dead || asked !== k) return;
      cb.load(m ? null : 'far');
      if (m) down(n ? 15000 : 45000);
    })();
  };
  type Pk = (typeof pk)[number];
  const spotOfPin = (b: Pk) => (b.main && place ? place : spotAt(b.lon, b.lat));
  const target = (b: Pk) => (b.main && ground ? tp() : b);
  const pinNear = (x: number, z: number) => {
    let b: Pk | null = null,
      m = 1e12;
    for (const p of pk) {
      const q = target(p),
        k = Math.hypot(q.x - x, q.z - z);
      if (k < m) {
        m = k;
        b = p;
      }
    }
    return { b, m };
  };
  /** How low the camera may come over a place: as far as its ground has been drawn. */
  const floor = (b: Pk | null, m: number) => {
    if (!b || m > Math.max(25000, cur.d * 0.5)) return 110000;
    if (b.main && tk) return dB * 0.8;
    const s = spotOfPin(b);
    return world.layer(s.n.id) ? 4500 : world.layer(s.m.id) ? 16000 : 60000;
  };
  const zoom = (k: number) => {
    pending = null;
    fly = null;
    cb.zoomed();
    const q = clamp(want.d, 100, 2e5) === want.d ? 1.55 : 1;
    let d = want.d * Math.pow(k, q);
    if (k < 1) {
      const { b, m } = pinNear(want.x, want.z);
      const t = b ? target(b) : want;
      if (b && m < want.d * 0.95) {
        const g = 1 - Math.pow(d / want.d, 1.35);
        want.x = mix(want.x, t.x, g);
        want.z = mix(want.z, t.z, g);
      }
      const m2 = Math.hypot(t.x - want.x, t.z - want.z);
      const lim = floor(b, m2);
      d = Math.max(d, lim);
      if (b?.main && d < 6e5 && m < 4e5) void ready();
    }
    want.d = Math.min(d, dA * 1.05);
    wake();
  };

  const step = (z: number) => {
    pending = null;
    cb.zoomed();
    const L = [dA, 1.6e6, 4e5, 9e4, 1.6e4, 2500, 320, dT, dI, dB],
      c = fly ? fly.b.d : want.d;
    const n = z < 0 ? L.find((v) => v < c * 0.93) : [...L].reverse().find((v) => v > c * 1.07);
    if (n === undefined) return;
    if (z > 0 && n === dA) return go('all');
    const { b, m } = pinNear(want.x, want.z),
      t = b ? target(b) : want;
    let q = { d: n, x: want.x, z: want.z };
    if (z < 0 && b && m < c * 1.1) {
      if (n < floor(b, 0) && !(b.main && !gaveUp)) return;
      q = { d: n, x: t.x, z: t.z };
      if (b.main && n < 9e5) void ready();
    } else if (z < 0 && n < 1.1e5) return;
    if (calm) {
      Object.assign(want, q);
      Object.assign(cur, q);
    } else fly = { a: { ...cur }, b: q, t: 0, ms: 1100 };
    wake(2500);
  };
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    ps.set(e.pointerId, [e.clientX, e.clientY]);
    pd = 0;
    mv = 0;
    cb.touch();
    if (fly) {
      Object.assign(want, cur);
      fly = null;
    }
  });
  let pd = 0,
    mv = 0,
    tap = 0;
  cv.addEventListener('pointermove', (e) => {
    const p = ps.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p[0],
      dy = e.clientY - p[1];
    ps.set(e.pointerId, [e.clientX, e.clientY]);
    mv += Math.abs(dx) + Math.abs(dy);
    if (ps.size === 2) {
      const [a, b] = [...ps.values()] as [[number, number], [number, number]],
        q = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pd) zoom(pd / q);
      pd = q;
      return;
    }
    if (cur.d < 5000) {
      wy -= dx * 0.0075;
      wp = clamp(wp + dy * 0.0045, -0.16, 1.1);
    } else {
      const u = (cur.d * TF) / H,
        a = yaw(),
        c = Math.cos(a),
        s = Math.sin(a),
        mx = -dx * u,
        mz = (-dy * u) / Math.max(0.55, Math.sin(pitch(cur.d)));
      want.x = clamp(want.x + mx * c + mz * s, wx(50), wx(134));
      want.z = clamp(want.z - mx * s + mz * c, wz(54), wz(18));
    }
    wake();
  });
  const up0 = (e: PointerEvent) => {
    if (!ps.delete(e.pointerId)) return;
    if (mv < 8 && e.type === 'pointerup') {
      const n = performance.now();
      if (n - tap < 330) {
        step(-1);
        tap = 0;
        return;
      }
      tap = n;
      if (cur.d < dT * 3 && cur.d > dI * 1.4) go('in');
      else if (cur.d <= dI * 1.4 && cur.d > dB * 1.5) go('box');
    }
  };
  cv.addEventListener('pointerup', up0);
  cv.addEventListener('pointercancel', up0);
  cv.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0022));
    },
    { passive: false },
  );
  cv.addEventListener('webglcontextlost', (e) => {
    if (dead) return;
    e.preventDefault();
    cb.broke();
  });
  cv.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === '+' || k === '=') step(-1);
    else if (k === '-') step(1);
    else if (k.startsWith('Arrow')) {
      const x = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0,
        z = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
      if (cur.d < 5000) {
        wy += x * 0.2;
        wp = clamp(wp - z * 0.1, -0.16, 1.1);
      } else {
        want.x += x * cur.d * 0.1;
        want.z += z * cur.d * 0.1;
      }
      wake();
    } else return;
    e.preventDefault();
  });
  const RAD = Math.PI / 180,
    pitch = (d: number) =>
      table(
        [
          [dB, 9 * RAD],
          [dI, 6 * RAD],
          [dT, 8.5 * RAD],
          [320, 17 * RAD],
          [2500, 25 * RAD],
          [16000, 34 * RAD],
          [90000, 44 * RAD],
          [4e5, 52 * RAD],
          [1.6e6, 58 * RAD],
          [6e6, 64 * RAD],
        ],
        d,
      );
  const head = () => {
    const q = tp();
    return Math.atan2(-q.dz, q.dx);
  }; // modelning +X o'qi
  const yaw = () => {
    const h = head(),
      b = table(
        [
          [dB, 0.6],
          [dI, 0.1],
          [dT, 1.02],
        ],
        Math.min(cur.d, dT),
      ),
      t = h + b,
      k = smooth(Math.log(60000), Math.log(600), Math.log(cur.d)),
      a = table(
        [
          [4e5, 0],
          [dA, yA],
        ],
        cur.d,
      );
    let q = t - a;
    q = Math.atan2(Math.sin(q), Math.cos(q));
    return a + q * k + uy;
  };
  const ex = (d: number) =>
    table(
      [
        [14000, 1],
        [70000, 1.7],
        [3e5, 3.6],
        [1.5e6, 7.5],
        [6e6, 10],
      ],
      d,
    );
  const v = new T.Vector3(),
    f = new T.Vector3(),
    a = new T.Vector3();
  let last = performance.now(),
    fr = 0,
    ac = 0,
    fy = 0,
    shT = 0,
    lastK = '';
  const tick = (t: number) => {
    if (dead) return;
    requestAnimationFrame(tick);
    const raw = t - last;
    last = t;
    const live = cur.d < 4000 && tk && sp > 0.05;
    if (document.hidden || (t > until && !live)) return;
    const dt = clamp(raw / 1000, 0, 0.05);
    if (raw < 400 && raw > 0) {
      ac += raw;
      if (++fr === 45) {
        if (ac / 45 > 38 && ratio > 1) {
          ratio = Math.max(1, ratio - 0.5);
          size();
        } else if (ac / 45 > 44 && sun.shadow.mapSize.x > 1024) {
          sun.shadow.mapSize.set(1024, 1024);
          sun.shadow.map?.dispose();
          sun.shadow.map = null as never;
        }
        fr = ac = 0;
      }
    }
    if (fly) {
      fly.t += dt * 1000;
      const k = clamp(fly.t / fly.ms),
        s = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2,
        { a: A, b: B } = fly;
      const tr = B.d < 5000;
      const q = tp(),
        bx0 = tr ? q.x : B.x,
        bz0 = tr ? q.z : B.z;
      cur.d = Math.exp(mix(Math.log(A.d), Math.log(B.d), s));
      const r = A.d === B.d ? s : (A.d - cur.d) / (A.d - B.d),
        mv2 = B.d < A.d ? 1 - Math.pow(1 - clamp(r), 1.6) : clamp(r);
      const jump = Math.hypot(bx0 - A.x, bz0 - A.z) / Math.max(A.d, B.d);
      if (jump > 1.4) {
        const m = Math.sin(Math.PI * s);
        cur.d *= 1 + m * jump * 0.55;
        cur.x = mix(A.x, bx0, s);
        cur.z = mix(A.z, bz0, s);
      } else {
        cur.x = mix(A.x, bx0, mv2);
        cur.z = mix(A.z, bz0, mv2);
      }
      const low = tk || !tr ? 0 : floor(pk.find((p) => p.main) ?? null, 0);
      if (cur.d < low) {
        cur.d = low;
        if (k >= 1) {
          if (gaveUp) {
            fly = null;
            Object.assign(want, cur);
          } else fly.t = fly.ms * 0.999;
        }
      } else if (k >= 1) {
        Object.assign(cur, B, { x: bx0, z: bz0 });
        Object.assign(want, cur);
        fly = null;
      }
      wake();
    } else {
      const k = calm ? 1 : 1 - Math.exp(-dt * (ps.size ? 18 : 7));
      cur.d = Math.exp(mix(Math.log(cur.d), Math.log(want.d), k));
      if (!tk && cur.d < 4500) cur.d = want.d = 4500;
      if (want.d < 5000 && tk) {
        const q = tp();
        want.x = q.x;
        want.z = q.z;
        cur.x = q.x;
        cur.z = q.z;
      } else {
        cur.x = mix(cur.x, want.x, k);
        cur.z = mix(cur.z, want.z, k);
      }
      if (Math.abs(cur.d / want.d - 1) > 0.002) wake(200);
    }
    const ky = calm ? 1 : 1 - Math.exp(-dt * 10);
    uy = mix(uy, wy, ky);
    up = mix(up, wp, ky);
    if (Math.abs(uy - wy) + Math.abs(up - wp) > 0.002) wake(200);
    // it drives, and pulls up before it is opened
    const stop = cur.d < dT * 0.86 || ts > home;
    if (!parked && ts > home && cur.d > 9000) ts = home - 430;
    sp = mix(sp, stop ? 0 : 16.5, 1 - Math.exp(-dt * (stop ? 2.1 : 0.7)));
    if (sp < 0.06 && stop) sp = 0;
    if (parked) sp = 0;
    const ds = sp * dt;
    if (tk && cur.d < 20000 && !parked) {
      ts += ds;
    }
    const q = tp();
    if (tk && cur.d < 4000 && !fly) {
      cur.x = want.x = q.x;
      cur.z = want.z = q.z;
    }
    const lo = gx(cur.x),
      la = gz(cur.z);
    const by = pinNear(cur.x, cur.z);
    const spot =
      by.b && by.m < Math.max(60000, cur.d * 0.5) && cur.d < 4.5e5 ? spotOfPin(by.b) : null;
    if (world.update(dt, { lon: lo, lat: la, d: cur.d }, spot, calm) || world.loading) wake(500);
    // the curtain, the inside, the one carton
    const o = smooth(dT * 0.8, dI * 1.22, cur.d) * (sp < 1.2 ? 1 : 0),
      oo = mix(op, o, calm ? 1 : 1 - Math.exp(-dt * 2.3));
    op = Math.abs(oo - o) < 0.002 ? o : oo;
    ins = smooth(dT * 0.7, dI * 1.05, cur.d);
    const b = smooth(dI * 0.62, dB * 1.15, cur.d);
    bx = mix(bx, b, calm ? 1 : 1 - Math.exp(-dt * 6));
    if (Math.abs(op - o) > 0.002 || Math.abs(bx - b) > 0.004 || (sp > 0 && cur.d < 4000)) wake(200);
    const E = ex(cur.d),
      gnd = world.elevation(lo, la);
    fy = ft ? gnd : mix(fy, gnd, calm ? 1 : 1 - Math.exp(-dt * 5));
    ft = false;
    if (tk && cur.d < 4000) fy = mix(gnd, q.y, smooth(4000, 600, cur.d));
    W0.scale.y = E;
    W0.position.y = -fy * E;
    const Y = (e: number) => (e - fy) * E;
    const N = cur.d < 9000 && !!tk && !!lc;
    if (lc) {
      lc.visible = N;
      lc.position.y = -fy;
    }
    if (tk) {
      tk.root.visible = N;
      if (N) {
        const h = Math.atan2(-q.dz, q.dx);
        tk.root.position.set(q.x, q.y - fy + 0.05, q.z);
        tk.root.rotation.set(0, h, Math.atan(q.dy), 'YXZ');
        const S = clamp(cur.d / 260, 1, 3.2);
        tk.root.scale.setScalar(S);
        if (sp > 0) {
          for (const w of tk.wheels) w.rotation.z -= ds / 0.52;
        }
        const ch = tk.open(op);
        tk.inside.visible = op > 0.004 || ins > 0.01;
        tk.glow.intensity = op * 6;
        tk.frameMat.opacity = tk.hero ? smooth(0.55, 0.95, op) * (1 - b) : 0;
        tk.frame.visible = tk.frameMat.opacity > 0.01;
        tk.hero?.position.set(tk.heroAt[0], tk.heroAt[1], tk.heroAt[2] + 0.24 * bx);
        sun.position.copy(tk.root.position).addScaledVector(sunV, 38);
        sun.target.position.copy(tk.root.position);
        sun.target.position.y += 1.6;
        if (cur.d < 900 && (sp > 0 || ch || bx !== b || t - shT > 1500)) {
          gl.shadowMap.needsUpdate = true;
          shT = t;
        }
      }
    }
    // where it looks
    f.set(cur.x, Y(gnd), cur.z);
    if (tk && cur.d < 9000) f.y = mix(f.y, q.y - fy, smooth(9000, 900, cur.d));
    const h = yaw();
    if (tk && N) {
      tk.root.updateMatrixWorld();
      const w = smooth(dT * 3, dT, cur.d);
      a.set(0.9, 2.0, 0).applyMatrix4(tk.root.matrixWorld);
      f.lerp(a, w);
      a.copy(tk.center).setZ(0.95).applyMatrix4(tk.root.matrixWorld);
      f.lerp(a, ins);
      a.copy(tk.hero?.position ?? tk.center).applyMatrix4(tk.root.matrixWorld);
      f.lerp(a, b);
    }
    const p = clamp(pitch(cur.d) + up, 0.02, 1.5);
    cam.position.set(
      f.x + Math.sin(h) * Math.cos(p) * cur.d,
      f.y + Math.sin(p) * cur.d,
      f.z + Math.cos(h) * Math.cos(p) * cur.d,
    );
    const cg = Y(world.elevation(gx(cam.position.x), gz(cam.position.z)));
    cam.position.y = Math.max(cam.position.y, cg + Math.min(cur.d * 0.07, 40) + 0.35);
    cam.near = Math.max(0.08, cur.d * (cur.d > 500 ? 0.05 : 0.03));
    cam.far = Math.max(cur.d * 7, cur.d < 3e5 ? 2.2e5 : 0);
    cam.updateProjectionMatrix();
    cam.lookAt(f);
    const hz = smooth(Math.log(2.4e6), Math.log(2.5e5), Math.log(cur.d));
    bg.copy(deep).lerp(haze, hz);
    fog.color.copy(bg);
    if (cur.d > 3e5) {
      fog.near = cur.d * mix(1.35, 1.2, hz);
      fog.far = cur.d * mix(4.2, 4.4, hz);
    } else {
      fog.near = mix(3000, cur.d * 1.2, smooth(2e4, 3e5, cur.d));
      fog.far = Math.max(9.5e4, cur.d * 4.4);
    }
    dome.visible = hz > 0.02;
    dome.material.opacity = hz;
    dome.position.copy(cam.position);
    dome.scale.set(-cam.far * 0.9, cam.far * 0.9, cam.far * 0.9);
    // the lines
    if (intro < 1 && stage === 'all') {
      intro = Math.min(1, intro + dt / 2.2);
      wake(300);
    } else intro = 1;
    const I = 1 - Math.pow(1 - intro, 2.4),
      cnt = doneP.length - 1;
    if (done && doneB)
      done.geometry.instanceCount = doneB.geometry.instanceCount = Math.ceil(cnt * I);
    const nl =
      nm.length && by.b?.main ? smooth(Math.log(26000), Math.log(21000), Math.log(cur.d)) : 0;
    mD.opacity = mDb.opacity = 1 - nl;
    mRb.opacity = (1 - nl) * intro;
    for (const l of [done, doneB, rest]) if (l) l.visible = nl < 0.99;
    const nf = smooth(700, 2600, cur.d) * smooth(Math.log(26000), Math.log(21000), Math.log(cur.d));
    nm.forEach((m) => {
      m.opacity = nf;
      m.visible = nf > 0.01;
    });
    mRb.dashSize = cur.d * 0.012;
    mRb.gapSize = cur.d * 0.01;
    mB.opacity = 0.5 * smooth(6e4, 4e5, cur.d);
    mB.visible = cur.d > 6e4;
    gl.render(scene, cam);
    const pr = (x: number, y: number, z: number) => {
        v.set(x, y, z).project(cam);
        return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H, v.z] as const;
      },
      used: number[][] = [
        [W - 62, 0, W, 212],
        [0, 0, 200, 48],
      ];
    const fp = doneP[Math.min(cnt, Math.ceil(cnt * I))];
    for (const m of pk) {
      const tr = m.main,
        run = tr && intro < 1 && fp,
        g = tr && ground,
        x = run ? wx(fp[0]!) : g ? q.x : m.x,
        z = run ? wz(fp[1]!) : g ? q.z : m.z,
        e = run ? fp[2]! : g ? q.y : world.elevation(m.lon, m.lat);
      const [X, Y2, Z] = pr(x, Y(e) + (tr && N ? 5 * clamp(cur.d / 260, 1, 3.2) : 0), z);
      const vis =
        Z < 1 && X > -40 && X < W + 40 && Y2 > -40 && Y2 < H + 40 && !(tr && N && cur.d < 330);
      m.e.style.visibility = vis ? 'visible' : 'hidden';
      if (!vis) continue;
      m.e.style.transform = `translate(-50%,${tr && N ? '-100%' : '-50%'}) translate(${X}px,${Y2}px)`;
      m.e.style.zIndex = m.p.kind === 'truck' ? '3' : '2';
      used.push([X - 26, Y2 - 24, X + 28, Y2 + 24]);
    }
    cp.style.visibility = cur.d > 9000 ? 'visible' : 'hidden';
    (cp.firstChild as HTMLElement).style.transform = `rotate(${h}rad)`;
    const mr = cur.d > 3.2e6 ? 2 : cur.d > 1.5e6 ? 3 : cur.d > 4e5 ? 4 : 5;
    for (const c of ct) {
      const [X, Y2, Z] = pr(c.x, Y(world.elevation(c.lo, c.la)), c.z);
      let ok = c.r <= mr && cur.d > 7000 && Z < 1 && X > 8 && X < W - 8 && Y2 > 14 && Y2 < H - 10,
        hit = false;
      if (ok) {
        if (!c.w) c.w = c.b.offsetWidth;
        ok = false;
        const w = c.w,
          pinned = pk.some((m) => Math.hypot(m.x - c.x, m.z - c.z) < cur.d * 0.03);
        for (const [ox, oy] of (pinned
          ? [
              [0, -34],
              [w / 2 + 34, 0],
              [-w / 2 - 32, 0],
              [0, 36],
            ]
          : [
              [0, -13],
              [w / 2 + 10, 0],
              [-w / 2 - 10, 0],
              [0, 15],
            ]) as [number, number][]) {
          const r = [X + ox - w / 2 - 4, Y2 + oy - 9, X + ox + w / 2 + 4, Y2 + oy + 9];
          if (
            r[0]! < 4 ||
            r[2]! > W - 4 ||
            used.some((u) => r[0]! < u[2]! && u[0]! < r[2]! && r[1]! < u[3]! && u[1]! < r[3]!)
          )
            continue;
          used.push(r, [X - 5, Y2 - 5, X + 5, Y2 + 5]);
          c.e.style.transform = `translate(-50%,-50%) translate(${X + ox}px,${Y2 + oy}px)`;
          c.dot.style.transform = `translate(${-ox - 3}px,${-oy - 3}px)`;
          c.dot.style.display = pinned ? 'none' : '';
          ok = hit = true;
          break;
        }
      }
      c.e.style.visibility = ok && hit ? 'visible' : 'hidden';
    }
    for (const c of ld) {
      const [X, Y2, Z] = pr(c.x, Y(world.elevation(c.lo, c.la)), c.z);
      if (!c.w) c.w = c.e.offsetWidth;
      const w = c.w / 2,
        ok =
          cur.d > 9e5 &&
          Z < 1 &&
          X > w + 4 &&
          X < W - w - 4 &&
          Y2 > 12 &&
          Y2 < H - 12 &&
          !used.some((u) => X - w < u[2]! && u[0]! < X + w && Y2 - 9 < u[3]! && u[1]! < Y2 + 9);
      c.e.style.visibility = ok ? 'visible' : 'hidden';
      if (ok) {
        used.push([X - w, Y2 - 9, X + w, Y2 + 9]);
        c.e.style.transform = `translate(-50%,-50%) translate(${X}px,${Y2}px)`;
      }
    }
    if (tk && N) {
      const M = tk.root.matrixWorld,
        L = (e: HTMLElement, x: number, y: number, z: number, o: number) => {
          a.set(x, y, z).applyMatrix4(M);
          const [X, Y2, Z] = pr(a.x, a.y, a.z);
          e.style.visibility = o > 0.02 && Z < 1 ? 'visible' : 'hidden';
          e.style.opacity = String(o);
          const w = e.offsetWidth / 2 + 4;
          e.style.transform = `translate(-50%,-50%) translate(${clamp(X, w, W - w)}px,${clamp(Y2, 18, H - 18)}px)`;
        };
      L(
        tMine,
        tk.center.x,
        tk.center.y + tk.size[1]! / 2 + 0.3,
        tk.center.z,
        tk.frame.visible ? tk.frameMat.opacity : 0,
      );
      const [w, h2, dd] = tk.heroSize,
        p0 = tk.hero?.position ?? tk.center,
        cm = sizeOf(tk.heroId),
        db = cm ? smooth(0.8, 1, bx) : 0;
      if (cm)
        cm.forEach((v, i) => {
          const s = `${v} ${words.cm}`;
          if (tD[i]!.textContent !== s) tD[i]!.textContent = s;
        });
      L(tD[0], p0.x, p0.y - h2 / 2 - 0.055, p0.z + dd / 2 + 0.03, db);
      L(tD[2], p0.x - w / 2 - 0.07, p0.y, p0.z + dd / 2, db);
      L(tD[1], p0.x + w / 2 + 0.05, p0.y + h2 / 2 + 0.05, p0.z, db);
    } else for (const e of [tMine, ...tD]) e.style.visibility = 'hidden';
    const s: Stop =
        cur.d < (dB * dI) ** 0.5
          ? 'box'
          : cur.d < (dI * dT) ** 0.5
            ? 'in'
            : cur.d < 2500
              ? 'truck'
              : 'all',
      k = s;
    if (k !== lastK) {
      lastK = k;
      stage = s;
      cb.stage(s);
    }
  };
  requestAnimationFrame(tick);
  wake(4000);
  if (place)
    setTimeout(
      () => {
        if (!dead) void ready();
      },
      calm ? 0 : 600,
    );
  return {
    go,
    flyTo,
    step,
    busy: () => !!fly || (stage === 'in' && op < 0.97),
    html(k: string, h: string) {
      const m = pk.find((m) => m.p.key === k);
      if (m) m.e.innerHTML = h;
    } /** For the tests and a phone's console: how far the camera is, and whether the truck is there. */,
    state: () => ({
      distance: cur.d,
      truck: !!tk,
      layers: world.names(),
      triangles: gl.info.render.triangles,
      ratio,
    }),
    destroy() {
      if (dead) return;
      dead = true;
      ro.disconnect();
      world.destroy();
      dispose(scene);
      env.dispose();
      pm.dispose();
      gl.dispose();
      gl.forceContextLoss();
      cv.remove();
      ov.remove();
    },
  };
}
export type LiveMap = Awaited<ReturnType<typeof buildLiveMap>>;
