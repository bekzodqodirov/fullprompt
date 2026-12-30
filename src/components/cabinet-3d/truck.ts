import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { drawLabel, drawPhoto, paper, tape, type LabelText } from './carton-art';
import { dice, paint, picture, SAT, smooth } from './kit';
import { freeSlots, packLots, type PackLot } from './pack';

/**
 * The lorry: a tractor and a curtain-side trailer modelled for this map
 * (`truck.glb`, nobody's trademark), our own curtain, and the customer's cargo
 * inside. Everybody else's cargo is drawn without a word on it: whose it is, is
 * not this customer's business.
 */
export interface TruckLot extends PackLot {
  label: LabelText;
  photo: HTMLImageElement | null;
}

const rnd = dice(7);
/** The trailer's inside along its length, and the height of its floor. */
const L0 = -8.12,
  L1 = 5.33,
  LEN = L1 - L0,
  FY = 1.238;

export async function buildTruck(lots: TruckLot[], env: T.Texture, aniso: number) {
  const root = new T.Group(),
    [gl, aoImg, mark] = await Promise.all([
      new GLTFLoader().loadAsync(SAT + 'truck.glb'),
      picture(SAT + 'truck-ao.webp'),
      picture('/logo-mark.png'),
    ]);
  const ao = new T.Texture(aoImg);
  ao.flipY = false;
  ao.colorSpace = T.NoColorSpace;
  ao.needsUpdate = true;
  ao.channel = 0;
  ao.anisotropy = 4;
  const wheels: T.Object3D[] = [];
  root.add(gl.scene);
  gl.scene.traverse((x) => {
    const o = x as T.Mesh;
    if (o.name.startsWith('wheel_') && !wheels.some((w) => w === o.parent)) wheels.push(o);
    if (o.isMesh) {
      o.castShadow = o.receiveShadow = true;
      const m = o.material as T.MeshStandardMaterial,
        w = o.name.startsWith('wheel') || o.parent?.name.startsWith('wheel');
      m.envMap = env;
      m.envMapIntensity = w ? 0.55 : 1;
      if (!w) {
        m.aoMap = ao;
        m.aoMapIntensity = 1.05;
      }
      if (m.name.startsWith('red') || m.name.startsWith('paint')) {
        o.material = new T.MeshPhysicalMaterial({
          name: m.name,
          color: m.color,
          roughness: 0.38,
          metalness: 0.05,
          clearcoat: 0.9,
          clearcoatRoughness: 0.08,
          envMap: env,
          envMapIntensity: 0.9,
          aoMap: ao,
          aoMapIntensity: 1,
        });
      }
      if (m.name.startsWith('glass')) {
        m.roughness = 0.04;
        m.metalness = 0.0;
        m.envMapIntensity = 1.3;
        m.color.set(0x0b1013);
      }
      if (m.name.startsWith('floor')) m.map = null;
    }
  });
  // the curtain
  const art = paint(2048, 416, (g, W, H) => {
    g.fillStyle = '#e9eae8';
    g.fillRect(0, 0, W, H);
    const l = g.createLinearGradient(0, 0, 0, H);
    l.addColorStop(0, 'rgba(0,0,0,.05)');
    l.addColorStop(0.12, 'rgba(0,0,0,0)');
    l.addColorStop(0.72, 'rgba(90,72,48,0)');
    l.addColorStop(1, 'rgba(90,72,48,.42)');
    g.fillStyle = l;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 420; i++) {
      const x = rnd() * W,
        h = 30 + rnd() * 130;
      const q = g.createLinearGradient(0, H - h, 0, H);
      q.addColorStop(0, 'rgba(80,64,42,0)');
      q.addColorStop(1, `rgba(80,64,42,${0.1 * rnd()})`);
      g.fillStyle = q;
      g.fillRect(x, H - h, 2 + rnd() * 26, h);
    }
    g.fillStyle = '#b10f14';
    g.fillRect(0, H - 54, W, 20);
    g.drawImage(mark, 470, 86, 210, 210);
    g.fillStyle = '#b10f14';
    g.font = '800 178px system-ui,sans-serif';
    g.textBaseline = 'middle';
    g.fillText('GSR', 716, 176);
    g.fillStyle = '#2a2c2f';
    g.font = '600 62px system-ui,sans-serif';
    g.fillText('LOGISTICS', 724, 290);
    g.fillStyle = 'rgba(30,30,30,.18)';
    for (let i = 1; i < 22; i++) g.fillRect((i * W) / 22, 0, 1.5, H);
  });
  art.anisotropy = aniso;
  const mt = new T.MeshStandardMaterial({
      map: art,
      roughness: 0.46,
      envMap: env,
      envMapIntensity: 0.75,
      side: T.DoubleSide,
    }),
    NX = 308,
    NY = 6,
    cur: T.Mesh[] = [];
  for (const s of [1, -1]) {
    const g = new T.PlaneGeometry(1, 1, NX, NY),
      uv = g.attributes.uv as T.BufferAttribute;
    if (s < 0) for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    const m = new T.Mesh(g, mt);
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    m.userData.s = s;
    root.add(m);
    cur.push(m);
  }
  const strap = new T.InstancedMesh(
      new T.BoxGeometry(0.045, 0.3, 0.012),
      new T.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.7 }),
      44,
    ),
    o3 = new T.Object3D();
  root.add(strap);
  let op = -1;
  const open = (k: number) => {
    if (Math.abs(k - op) < 0.0006) return false;
    op = k;
    const w = 1 - 0.925 * k,
      A = 0.007 + 0.135 * smooth(0.05, 0.8, k),
      N = 22;
    for (const m of cur) {
      const s = m.userData.s as number,
        p = m.geometry.attributes.position as T.BufferAttribute,
        n = m.geometry.attributes.normal as T.BufferAttribute;
      for (let j = 0; j <= NY; j++)
        for (let i = 0; i <= NX; i++) {
          const u = i / NX,
            q = u * Math.PI * 2 * N,
            y = j / NY,
            am = A * (0.55 + 0.45 * y) * (1 + 0.25 * Math.sin(u * 17));
          const x = L1 - (1 - u) * LEN * w,
            z = s * (1.266 + am * (Math.sin(q) * 0.5 + 0.42)),
            dz = am * 0.5 * Math.cos(q) * Math.PI * 2 * N,
            dx = LEN * w,
            l = Math.hypot(dx, dz),
            k2 = j * (NX + 1) + i;
          p.setXYZ(k2, x, 3.9 - y * 2.67, z);
          n.setXYZ(k2, (-s * dz * s) / l, 0, (s * dx) / l);
        }
      p.needsUpdate = n.needsUpdate = true;
    }
    let q = 0;
    for (const s of [1, -1])
      for (let i = 0; i < 22; i++) {
        const u = (i + 0.5) / 22;
        o3.position.set(L1 - (1 - u) * LEN * w, 1.27, s * (1.285 + A * 0.45));
        o3.updateMatrix();
        strap.setMatrixAt(q++, o3.matrix);
      }
    strap.instanceMatrix.needsUpdate = true;
    return true;
  };
  open(0);
  // inside
  const inside = new T.Group();
  inside.visible = false;
  root.add(inside);
  const M = (t: T.Texture, r = 0.86) =>
    new T.MeshStandardMaterial({ map: t, roughness: r, envMap: env, envMapIntensity: 0.62 });
  // the customer's own lots, side by side
  const blocks = packLots(lots);
  const byId = new Map(lots.map((l) => [l.id, l]));
  const plain = paper('#b58a5a', undefined, 512),
    lid = paper('#b58a5a', (g, W, H) => {
      g.fillStyle = 'rgba(30,15,4,.55)';
      g.fillRect(0, H / 2 - 2, W, 4);
      tape(g, W, H / 2 - 62, 124);
    });
  lid.anisotropy = aniso;
  const mP = M(plain),
    mT = M(lid);
  let hero: T.Mesh | null = null,
    hp: [number, number, number] = [0, 0, 0],
    heroSize: [number, number, number] = [0.6, 0.5, 0.5],
    heroId: string | null = null,
    my1 = FY,
    mz0 = 1.19;
  const mz1 = 1.19,
    mx0 = blocks[0]?.x0 ?? 0,
    lastB = blocks.at(-1),
    mx1 = lastB ? lastB.x0 + lastB.nx * (lastB.size[0] + 0.006) : 0;
  const col = new T.Color();
  for (const b of blocks) {
    const lot = byId.get(b.id)!,
      [w, h, d] = b.size,
      front = paper('#b58a5a', (g) => drawLabel(g, mark, lot.label));
    front.anisotropy = aniso;
    const mF = M(front),
      mS = lot.photo ? M(paper('#b58a5a', (g, W) => drawPhoto(g, W, lot.photo!))) : mP;
    const geo =
      b.n > 260
        ? new T.BoxGeometry(w, h, d)
        : new RoundedBoxGeometry(w, h, d, 2, Math.min(0.009, 0.1 * Math.min(w, h, d)));
    const pos: [number, number, number][] = [];
    for (let y = 0; y < b.ny; y++)
      for (let z = 0; z < b.nz; z++)
        for (let x = 0; x < b.nx && pos.length < b.n; x++)
          pos.push([
            b.x0 + w / 2 + x * (w + 0.006),
            FY + h / 2 + y * (h + 0.002),
            mz1 - d / 2 - z * (d + 0.006),
          ]);
    const isHero = b === blocks[0];
    const hi = isHero
      ? pos.reduce(
          (k, p, i) =>
            p[2] === mz1 - d / 2 &&
            (p[1] > pos[k]![1] + 0.01 || (Math.abs(p[1] - pos[k]![1]) < 0.02 && p[0] > pos[k]![0]))
              ? i
              : k,
          0,
        )
      : -1;
    const n = pos.length - (isHero ? 1 : 0);
    if (n > 0) {
      const m = new T.InstancedMesh(geo, [mP, mP, mT, mP, mF, mP], n);
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      let q = 0;
      pos.forEach((p, i) => {
        if (i === hi) return;
        o3.position.set(p[0] + (rnd() - 0.5) * 0.006, p[1], p[2] + (rnd() - 0.5) * 0.012);
        o3.rotation.set(0, (rnd() - 0.5) * 0.018, 0);
        o3.updateMatrix();
        m.setMatrixAt(q, o3.matrix);
        const v = 0.93 + rnd() * 0.14;
        m.setColorAt(q++, col.setRGB(v, v * 0.99, v * 0.97));
      });
      inside.add(m);
    }
    if (isHero) {
      hp = pos[hi]!;
      heroSize = b.size;
      heroId = b.id;
      hero = new T.Mesh(geo, [mS, mP, mT, mP, mF, mP]);
      hero.castShadow = hero.receiveShadow = true;
      hero.position.set(...hp);
      inside.add(hero);
    }
    my1 = Math.max(my1, FY + b.ny * (h + 0.002));
    mz0 = Math.min(mz0, mz1 - b.nz * (d + 0.006));
  }
  // everybody else's: no names, all sorts of packing
  const kinds = [
    ['#a57c50', [0.52, 0.42, 0.38]],
    ['#b89468', [0.62, 0.44, 0.5]],
    ['#94693f', [0.4, 0.4, 0.34]],
    ['#c2a27a', [0.7, 0.52, 0.44]],
    ['#ab8a62', [0.46, 0.6, 0.32]],
  ] as [string, number[]][];
  const slots: [number, number, number, number][] = freeSlots(mx0, mx1).map((s) => [
    s.x0,
    s.x1,
    -1.17,
    1.17,
  ]);
  if (mz0 - 0.05 + 1.17 > 0.4) slots.push([mx0, mx1, -1.17, mz0 - 0.05]);
  const wood = paint(512, 128, (g, W, H) => {
      g.fillStyle = '#a98558';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 150; i++) {
        g.strokeStyle = `rgba(80,48,18,${0.05 + rnd() * 0.18})`;
        g.lineWidth = 0.6 + rnd() * 1.6;
        const y = rnd() * H;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(
          W * 0.3,
          y + rnd() * 9 - 4,
          W * 0.7,
          y + rnd() * 9 - 4,
          W,
          y + rnd() * 6 - 3,
        );
        g.stroke();
      }
    }),
    mW = M(wood, 0.9);
  const film = paint(512, 512, (g, W, H) => {
      g.fillStyle = '#8d9296';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 900; i++) {
        g.strokeStyle =
          rnd() < 0.5 ? `rgba(255,255,255,${0.22 * rnd()})` : `rgba(20,24,28,${0.24 * rnd()})`;
        g.lineWidth = 1 + rnd() * 5;
        const y = rnd() * H,
          x = rnd() * W;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 60 + rnd() * 220, y + (rnd() - 0.5) * 46);
        g.stroke();
      }
    }),
    mFi = new T.MeshPhysicalMaterial({
      map: film,
      bumpMap: film,
      bumpScale: 1.4,
      roughness: 0.22,
      clearcoat: 0.5,
      envMap: env,
      envMapIntensity: 0.9,
    });
  const weave = paint(512, 512, (g, W, H) => {
      g.fillStyle = '#d9d8cf';
      g.fillRect(0, 0, W, H);
      for (let y = 0; y < H; y += 8)
        for (let x = 0; x < W; x += 8) {
          g.fillStyle = ((x + y) / 8) % 2 ? 'rgba(0,0,0,.09)' : 'rgba(255,255,255,.18)';
          g.fillRect(x, y, 7, 7);
        }
      g.fillStyle = 'rgba(40,90,150,.55)';
      g.fillRect(0, 120, W, 26);
      g.fillRect(0, 360, W, 26);
    }),
    mSk = M(weave, 0.8);
  const sack = new RoundedBoxGeometry(0.86, 0.3, 0.52, 6, 0.13);
  {
    const p = sack.attributes.position as T.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i),
        b = 1 - 0.35 * Math.pow(Math.abs(x) / 0.43, 3);
      p.setXYZ(
        i,
        x,
        y * b + 0.012 * Math.sin(x * 21 + z * 13),
        z * (1 - 0.1 * Math.pow(Math.abs(x) / 0.43, 4)),
      );
    }
    sack.computeVertexNormals();
  }
  const batch = (
    g: T.BufferGeometry,
    m: T.Material | T.Material[],
    l: { p: number[]; r: number; t: number }[],
  ) => {
    const b = new T.InstancedMesh(g, m, l.length);
    l.forEach((e, i) => {
      o3.position.set(e.p[0]!, e.p[1]!, e.p[2]!);
      o3.rotation.set(0, e.r, 0);
      o3.scale.set(1, 1, 1);
      o3.updateMatrix();
      b.setMatrixAt(i, o3.matrix);
      b.setColorAt(i, col.setRGB(e.t, e.t * 0.99, e.t * 0.96));
    });
    b.castShadow = b.receiveShadow = true;
    inside.add(b);
  };
  slots.forEach((s, i) => {
    const W = s[1] - s[0],
      Z = s[3] - s[2],
      top = [2.35, 1.95, 2.5, 2.1, 2.2, 1.6, 2.45, 2.3][i % 8]!,
      behind = Z < 2;
    if (!behind && i % 4 === 2) {
      for (const zc of [-0.59, 0.59]) {
        const pw = Math.min(W, 1.3),
          pd = Math.min(Z, 1.12),
          ph2 = top - (zc > 0 ? 0.25 : 0);
        const b = new T.Mesh(new RoundedBoxGeometry(pw, ph2, pd, 3, 0.05), mFi);
        b.position.set((s[0] + s[1]) / 2, FY + 0.145 + ph2 / 2, zc);
        b.castShadow = b.receiveShadow = true;
        inside.add(b);
        for (const z of [-1, 0, 1]) {
          const t = new T.Mesh(new T.BoxGeometry(pw, 0.022, 0.1), mW);
          t.position.set((s[0] + s[1]) / 2, FY + 0.011, zc + z * (pd / 2 - 0.06));
          const k = new T.Mesh(new T.BoxGeometry(pw, 0.022, 0.16), mW);
          k.position.set((s[0] + s[1]) / 2, FY + 0.13, zc + z * (pd / 2 - 0.09));
          inside.add(t, k);
          for (const x of [-1, 0, 1]) {
            const e = new T.Mesh(new T.BoxGeometry(0.12, 0.09, 0.1), mW);
            e.position.set(
              (s[0] + s[1]) / 2 + x * (pw / 2 - 0.07),
              FY + 0.066,
              zc + z * (pd / 2 - 0.06),
            );
            inside.add(e);
          }
        }
      }
      return;
    }
    if (!behind && i % 8 === 5) {
      const l: { p: number[]; r: number; t: number }[] = [];
      for (let y = 0; y < 7; y++)
        for (let z = 0; z < 4; z++)
          for (let x = 0; x < Math.max(1, Math.floor(W / 0.84)); x++)
            l.push({
              p: [
                s[0] + 0.43 + x * 0.85 + (rnd() - 0.5) * 0.05,
                FY + 0.14 + y * 0.255,
                -0.89 + z * 0.59 + (rnd() - 0.5) * 0.04,
              ],
              r: (rnd() - 0.5) * 0.09,
              t: 0.82 + rnd() * 0.2,
            });
      batch(sack, mSk, l);
      return;
    }
    const k = kinds[i % kinds.length]!,
      [a, b, e] = k[1] as [number, number, number],
      nx = Math.floor(W / a),
      nz = Math.max(1, Math.floor(Z / b)),
      l: { p: number[]; r: number; t: number }[] = [];
    const gx = (W - nx * a) / Math.max(1, nx),
      mk = M(
        paper(
          k[0],
          (g) => {
            g.fillStyle = 'rgba(235,232,222,.92)';
            g.fillRect(610, 170, 270, 190);
            g.fillStyle = 'rgba(30,26,22,.6)';
            for (let r = 0; r < 5; r++) g.fillRect(636, 200 + r * 28, 90 + ((r * 53) % 120), 9);
          },
          512,
        ),
      ),
      mk0 = M(paper(k[0], undefined, 256)),
      mkt = M(paper(k[0], (g, W2, H2) => tape(g, W2, H2 / 2 - 60, 120), 256));
    for (let y = 0; y * e < top; y++)
      for (let z = 0; z < nz; z++)
        for (let x = 0; x < nx; x++) {
          if ((y + 1) * e > top && rnd() < 0.5) continue;
          l.push({
            p: [
              s[0] + (x + 0.5) * (a + gx),
              FY + e / 2 + y * (e + 0.002),
              s[3] - b / 2 - z * (b + 0.006) + (rnd() - 0.5) * 0.02,
            ],
            r: (rnd() - 0.5) * 0.03,
            t: 0.84 + rnd() * 0.2,
          });
        }
    batch(new RoundedBoxGeometry(a, e, b, 1, 0.008), [mk0, mk0, mkt, mk0, mk, mk], l);
  });
  // the red frame around what is theirs
  const e = 0.035,
    x0 = mx0 - e,
    x1 = mx1 + e,
    y0 = FY + 0.012,
    y1 = my1 + e,
    z0 = mz0 - e,
    z1 = mz1 + e,
    sg: number[] = [];
  for (const x of [x0, x1])
    for (const y of [y0, y1])
      for (const z of [z0, z1]) {
        const f = (a: number, b: number) => a + (b - a) * 0.26;
        sg.push(
          x,
          y,
          z,
          f(x, x === x0 ? x1 : x0),
          y,
          z,
          x,
          y,
          z,
          x,
          f(y, y === y0 ? y1 : y0),
          z,
          x,
          y,
          z,
          x,
          y,
          f(z, z === z0 ? z1 : z0),
        );
      }
  const lg = new LineSegmentsGeometry();
  lg.setPositions(sg);
  const fm = new LineMaterial({ color: 0xe31b23, linewidth: 4, transparent: true });
  const frame = new LineSegments2(lg, fm);
  frame.frustumCulled = false;
  frame.visible = false;
  inside.add(frame);
  const glow = new T.PointLight(0xfff1dc, 0, 9, 1.6);
  glow.position.set((mx0 + mx1) / 2, 3.3, 2.4);
  inside.add(glow);
  return {
    root,
    wheels,
    inside,
    hero: hero as T.Mesh | null,
    heroId,
    heroSize,
    heroAt: hp,
    frame,
    frameMat: fm,
    open,
    glow,
    center: new T.Vector3((mx0 + mx1) / 2, (FY + my1) / 2, mz1),
    size: [mx1 - mx0, my1 - FY] as [number, number],
  };
}
export type Truck = Awaited<ReturnType<typeof buildTruck>>;
