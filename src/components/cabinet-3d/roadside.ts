import * as T from 'three';
import { clamp, dice, mix, paint } from './kit';
import type { LocalGround } from './ground';

export interface House {
  x: number;
  z: number;
  long: number;
  wide: number;
  turn: number;
}
const rnd = dice(99);

export function noiseTile() {
  const S = 512,
    a = new Float32Array(S * S);
  let amp = 1,
    sum = 0;
  for (let f = 8; f <= 256; f *= 2) {
    const g = new Float32Array(f * f).map(() => rnd());
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const u = (x / S) * f,
          v = (y / S) * f,
          i = Math.floor(u),
          j = Math.floor(v),
          p = u - i,
          q = v - j,
          P = p * p * (3 - 2 * p),
          Q = q * q * (3 - 2 * q),
          A = g[j * f + i]!,
          B = g[j * f + ((i + 1) % f)]!,
          C = g[((j + 1) % f) * f + i]!,
          E = g[((j + 1) % f) * f + ((i + 1) % f)]!;
        a[y * S + x]! += amp * mix(mix(A, B, P), mix(C, E, P), Q);
      }
    sum += amp;
    amp *= 0.72;
  }
  const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const v = clamp((a[i]! / sum - 0.5) * 2.5 + 0.5) * 255;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  const t = new T.DataTexture(d, S, S);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
/** What stands beside the road: the carriageway, the barrier, poles, the houses that are really there, stones, scrub, poplars. */
export function buildRoadside(
  ground: LocalGround,
  loc: T.Mesh,
  houses: House[],
  env: T.Texture,
  aniso: number,
) {
  const g = new T.Group(),
    gy = ground.at,
    onRoad = ground.onRoad,
    grid = ground.heights;
  const si = (() => {
    const n = grid.w,
      ix: number[] = [],
      near = new Uint8Array(n * n);
    for (let s = -560; s <= 620; s += 5) {
      const q = onRoad(s),
        i = Math.round(((q.x + 1200) / 2400) * (n - 1)),
        j = Math.round(((q.z + 1200) / 2400) * (n - 1));
      for (let b = -6; b <= 6; b++)
        for (let a = -6; a <= 6; a++)
          if (j + b >= 0 && j + b < n - 1 && i + a >= 0 && i + a < n - 1)
            near[(j + b) * n + i + a] = 1;
    }
    for (let k = 0; k < n * n; k++) if (near[k]) ix.push(k, k + n, k + 1, k + 1, k + n, k + n + 1);
    const g = new T.BufferGeometry();
    g.setAttribute('position', loc.geometry.attributes.position!);
    g.setAttribute(
      'normal',
      new T.BufferAttribute(
        new Float32Array(n * n * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3,
      ),
    );
    g.setIndex(ix);
    return g;
  })();
  const sh = new T.Mesh(
    si,
    new T.ShadowMaterial({
      opacity: 0.42,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
    }),
  );
  sh.receiveShadow = true;
  sh.renderOrder = 5;
  g.add(sh);
  // the carriageway
  const ribbon = (cs: [number, number][], s0: number, s1: number, st: number, vm: number) => {
    const p: number[] = [],
      uv: number[] = [],
      id: number[] = [],
      n = cs.length;
    let r = 0;
    for (let s = s0; s <= s1; s += st, r++) {
      cs.forEach(([o, y], i) => {
        const q = onRoad(s, o);
        p.push(q.x, q.y + y, q.z);
        uv.push((o - cs[0]![0]) / (cs[n - 1]![0] - cs[0]![0]), s / vm);
        if (i < n - 1 && s + st <= s1) {
          const k = r * n + i;
          id.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
        }
      });
    }
    const b = new T.BufferGeometry();
    b.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    b.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    b.setIndex(id);
    b.computeVertexNormals();
    return b;
  };
  const speck = (
    c: CanvasRenderingContext2D,
    W: number,
    H: number,
    n: number,
    a: number,
    m = 3,
  ) => {
    for (let i = 0; i < n; i++) {
      const v = rnd();
      c.fillStyle = v < 0.5 ? `rgba(0,0,0,${a * rnd()})` : `rgba(255,250,240,${a * rnd()})`;
      c.fillRect(rnd() * W, rnd() * H, 1 + rnd() * m, 1 + rnd() * m);
    }
  };
  const asph = paint(1024, 1024, (c, W, H) => {
    c.fillStyle = '#5b5a58';
    c.fillRect(0, 0, W, H);
    speck(c, W, H, 52000, 0.3, 2.4);
    const m = (x: number) => ((x + 4.3) / 8.6) * W;
    for (const x of [-2.75, -1.05, 1.05, 2.75]) {
      const q = c.createLinearGradient(m(x - 0.42), 0, m(x + 0.42), 0);
      q.addColorStop(0, 'rgba(20,20,22,0)');
      q.addColorStop(0.5, 'rgba(20,20,22,.20)');
      q.addColorStop(1, 'rgba(20,20,22,0)');
      c.fillStyle = q;
      c.fillRect(m(x - 0.42), 0, m(0.84) - m(0), H);
    }
    c.strokeStyle = 'rgba(20,18,16,.55)';
    for (let i = 0; i < 5; i++) {
      let x = rnd() * W,
        y = rnd() * H;
      c.lineWidth = 1 + rnd() * 2;
      c.beginPath();
      c.moveTo(x, y);
      for (let k = 0; k < 14; k++) {
        x += (rnd() - 0.5) * 50;
        y += rnd() * 26;
        c.lineTo(x, y);
      }
      c.stroke();
    }
    c.fillStyle = 'rgba(236,234,226,.86)';
    const w = m(0.12) - m(0);
    c.fillRect(m(-3.72), 0, w, H);
    c.fillRect(m(3.6), 0, w, H);
    c.fillRect(m(-0.06), 0, w, H * 0.42);
    c.globalCompositeOperation = 'source-atop';
    for (const x of [-3.72, 3.6, -0.06])
      for (let i = 0; i < 420; i++) {
        c.fillStyle = 'rgba(88,86,84,.7)';
        c.fillRect(m(x) + rnd() * w, rnd() * H, 2 + rnd() * 4, 1 + rnd() * 5);
      }
  });
  asph.wrapT = T.RepeatWrapping;
  asph.anisotropy = aniso;
  const road = new T.Mesh(
    ribbon(
      [
        [-4.3, 0],
        [-2, 0.045],
        [0, 0.07],
        [2, 0.045],
        [4.3, 0],
      ],
      -1150,
      1150,
      10,
      9,
    ),
    new T.MeshStandardMaterial({ map: asph, roughness: 0.86, envMap: env, envMapIntensity: 0.55 }),
  );
  road.receiveShadow = true;
  const grav = paint(512, 512, (c, W, H) => {
    c.fillStyle = '#9a8b74';
    c.fillRect(0, 0, W, H);
    speck(c, W, H, 24000, 0.42, 4);
  });
  grav.wrapS = grav.wrapT = T.RepeatWrapping;
  grav.anisotropy = aniso;
  grav.repeat.set(3, 1);
  const shl = new T.Mesh(
    ribbon(
      [
        [-8.6, -0.42],
        [-6.2, -0.1],
        [-4.2, -0.03],
        [4.2, -0.03],
        [6.2, -0.1],
        [8.6, -0.42],
      ],
      -1150,
      1150,
      10,
      3.2,
    ),
    new T.MeshStandardMaterial({ map: grav, roughness: 1, envMap: env, envMapIntensity: 0.6 }),
  );
  shl.receiveShadow = true;
  g.add(shl, road);
  const o = new T.Object3D(),
    col = new T.Color(),
    inst = (
      b: T.BufferGeometry,
      m: T.Material | T.Material[],
      n: number,
      f: (i: number) => void,
      cast = true,
    ) => {
      const k = new T.InstancedMesh(b, m, n);
      for (let i = 0; i < n; i++) {
        o.position.set(0, 0, 0);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 1, 1);
        f(i);
        o.updateMatrix();
        k.setMatrixAt(i, o.matrix);
        k.setColorAt(i, col);
      }
      k.castShadow = cast;
      k.receiveShadow = true;
      k.frustumCulled = false;
      g.add(k);
      return k;
    };
  // barrier and poles
  const steel = new T.MeshStandardMaterial({
      color: 0xaab0b4,
      roughness: 0.42,
      metalness: 0.75,
      envMap: env,
      side: T.DoubleSide,
    }),
    gs = -6.1;
  const rail = new T.Mesh(
    ribbon(
      [
        [gs, 0.42],
        [gs + 0.07, 0.48],
        [gs + 0.02, 0.55],
        [gs + 0.02, 0.6],
        [gs + 0.07, 0.67],
        [gs, 0.73],
      ],
      -620,
      560,
      5,
      4,
    ),
    steel,
  );
  rail.castShadow = true;
  rail.receiveShadow = true;
  g.add(rail);
  inst(new T.BoxGeometry(0.1, 1.1, 0.12), steel, 296, (i) => {
    const q = onRoad(-620 + i * 4, gs - 0.1);
    o.position.set(q.x, q.y + 0.2, q.z);
    o.rotation.y = Math.atan2(-q.dz, q.dx);
    col.setRGB(0.9, 0.9, 0.9);
  });
  const pole = new T.CylinderGeometry(0.1, 0.17, 9.4, 10);
  pole.translate(0, 4.4, 0);
  const PS = 30,
    conc = new T.MeshStandardMaterial({
      color: 0x9b968c,
      roughness: 0.95,
      envMap: env,
      envMapIntensity: 0.6,
    });
  const pp: T.Vector3[] = [];
  inst(pole, conc, PS, (i) => {
    const q = onRoad(-1080 + i * 74, 15.5);
    const y = gy(q.x, q.z);
    o.position.set(q.x, y, q.z);
    pp.push(new T.Vector3(q.x, y + 8.6, q.z));
    col.setRGB(1, 1, 1);
  });
  inst(new T.BoxGeometry(0.09, 0.1, 1.9), conc, PS, (i) => {
    const q = onRoad(-1080 + i * 74, 15.5);
    o.position.copy(pp[i]!);
    o.rotation.y = Math.atan2(-q.dz, q.dx);
    col.setRGB(0.7, 0.68, 0.65);
  });
  {
    const w: number[] = [];
    for (let i = 0; i < PS - 1; i++)
      for (const k of [-0.85, 0, 0.85]) {
        const q = onRoad(-1080 + i * 74, 15.5),
          a = pp[i]!,
          b = pp[i + 1]!;
        let px = 0,
          py = 0,
          pz = 0;
        for (let s = 0; s <= 10; s++) {
          const t = s / 10,
            x = mix(a.x, b.x, t) - q.dz * k,
            z = mix(a.z, b.z, t) + q.dx * k,
            y = mix(a.y, b.y, t) + 0.12 - 1.1 * 4 * t * (1 - t);
          if (s) w.push(px, py, pz, x, y, z);
          px = x;
          py = y;
          pz = z;
        }
      }
    const b = new T.BufferGeometry();
    b.setAttribute('position', new T.Float32BufferAttribute(w, 3));
    g.add(
      new T.LineSegments(
        b,
        new T.LineBasicMaterial({ color: 0x2a2c2e, transparent: true, opacity: 0.7 }),
      ),
    );
  }
  // houses
  const H = houses.filter((h) => Math.abs(h.x) < 1150 && Math.abs(h.z) < 1150);
  const wall = paint(512, 256, (c, W, h) => {
    c.fillStyle = '#e6e1d6';
    c.fillRect(0, 0, W, h);
    speck(c, W, h, 5000, 0.12, 4);
    c.fillStyle = 'rgba(110,96,76,.35)';
    c.fillRect(0, h - 34, W, 34);
    for (const x of [70, 210, 350]) {
      c.fillStyle = '#f4f2ec';
      c.fillRect(x - 6, 74, 92, 98);
      c.fillStyle = '#33404a';
      c.fillRect(x, 80, 80, 86);
      c.fillStyle = '#e9e7e0';
      c.fillRect(x + 37, 80, 6, 86);
    }
  });
  const unit = new T.BoxGeometry(1, 1, 1);
  unit.translate(0, 0.5, 0);
  const pr = new T.BufferGeometry();
  {
    const v = [
        [-0.54, 0, 0.58],
        [0.54, 0, 0.58],
        [0.54, 1, 0],
        [-0.54, 1, 0],
        [-0.54, 0, -0.58],
        [0.54, 0, -0.58],
      ],
      f = [0, 1, 2, 0, 2, 3, 5, 4, 3, 5, 3, 2, 0, 3, 4, 1, 5, 2],
      p: number[] = [],
      u: number[] = [];
    for (const i of f) {
      p.push(...v[i]!);
      u.push(v[i]![0]! * 4, v[i]![2]! * 2);
    }
    pr.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    pr.setAttribute('uv', new T.Float32BufferAttribute(u, 2));
    pr.computeVertexNormals();
  }
  const roofT = paint(256, 64, (c, W, h) => {
    for (let x = 0; x < W; x++) {
      const s = Math.sin((x / W) * Math.PI * 2 * 10) * 0.5 + 0.5;
      c.fillStyle = `rgb(${170 + 70 * s},${170 + 70 * s},${172 + 70 * s})`;
      c.fillRect(x, 0, 1, h);
    }
  });
  roofT.wrapS = T.RepeatWrapping;
  const hy = H.map((h) => gy(h.x, h.z) - 0.3),
    hh = H.map(() => 2.7 + rnd() * 0.7);
  inst(
    unit,
    new T.MeshStandardMaterial({ map: wall, roughness: 0.95, envMap: env, envMapIntensity: 0.6 }),
    H.length,
    (i) => {
      const h = H[i]!;
      o.position.set(h.x, hy[i]!, h.z);
      o.rotation.y = h.turn;
      o.scale.set(h.long, hh[i]!, h.wide);
      const b = 0.82 + rnd() * 0.2;
      col.setRGB(b, b * (0.95 + rnd() * 0.05), b * (0.86 + rnd() * 0.1));
    },
  );
  const rc = ['#8b9096', '#7a4b3c', '#5f7384', '#a3a7aa', '#6d5a4c', '#4d6a58'];
  inst(
    pr,
    new T.MeshStandardMaterial({
      map: roofT,
      roughness: 0.55,
      metalness: 0.25,
      envMap: env,
      envMapIntensity: 0.8,
    }),
    H.length,
    (i) => {
      const h = H[i]!;
      o.position.set(h.x, hy[i]! + hh[i]!, h.z);
      o.rotation.y = h.turn;
      o.scale.set(h.long, Math.min(2.4, h.wide * 0.26), h.wide);
      col.set(rc[Math.floor(rnd() * rc.length)]!);
    },
  );
  // stones, scrub, poplars
  const rk = new T.IcosahedronGeometry(1, 1);
  {
    const p = rk.attributes.position as T.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i),
        n =
          1 +
          0.22 * Math.sin(x * 4.1 + y * 2.3) +
          0.16 * Math.sin(y * 6.7 - z * 5.1) +
          0.1 * Math.sin(z * 11 + x * 9);
      p.setXYZ(i, x * n, y * n * 0.66, z * n);
    }
    rk.computeVertexNormals();
  }
  const near = (a: number, b: number, sp = 560) => {
    const s = (rnd() * 2 - 1) * sp,
      m = a + Math.pow(rnd(), 1.8) * (b - a),
      q = onRoad(s, rnd() < 0.5 ? m : -m);
    return q;
  };
  inst(
    rk,
    new T.MeshStandardMaterial({ roughness: 0.97, envMap: env, envMapIntensity: 0.6 }),
    2600,
    () => {
      const q = near(7, 70);
      const r = 0.04 + Math.pow(rnd(), 6) * 0.85;
      o.position.set(q.x, gy(q.x, q.z) + r * 0.15, q.z);
      o.rotation.set(rnd() * 0.5, rnd() * 6, rnd() * 0.5);
      o.scale.setScalar(r);
      const b = 0.42 + rnd() * 0.26;
      col.setRGB(b, b * 0.9, b * 0.76);
    },
  );
  const tuft = paint(256, 256, (c, W, h) => {
    c.clearRect(0, 0, W, h);
    for (let i = 0; i < 120; i++) {
      const x = W / 2 + (rnd() - 0.5) * 90,
        l = 70 + rnd() * 165,
        b = (rnd() - 0.5) * 110,
        v = rnd();
      c.strokeStyle = `rgb(${(128 + v * 62) | 0},${(114 + v * 54) | 0},${(80 + v * 42) | 0})`;
      c.lineWidth = 1.4 + rnd() * 2.6;
      c.beginPath();
      c.moveTo(x, h);
      c.quadraticCurveTo(x + b * 0.2, h - l * 0.6, x + b, h - l);
      c.stroke();
    }
  });
  const tg = new T.BufferGeometry();
  {
    const p: number[] = [],
      u: number[] = [],
      n: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3,
        c = Math.cos(a) * 0.5,
        s = Math.sin(a) * 0.5;
      for (const [x, y, q, w] of [
        [-1, 0, 0, 0],
        [1, 0, 1, 0],
        [1, 1, 1, 1],
        [-1, 0, 0, 0],
        [1, 1, 1, 1],
        [-1, 1, 0, 1],
      ] as const) {
        p.push(x * c, y, x * s);
        u.push(q, w);
        n.push(0, 1, 0);
      }
    }
    tg.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    tg.setAttribute('uv', new T.Float32BufferAttribute(u, 2));
    tg.setAttribute('normal', new T.Float32BufferAttribute(n, 3));
  }
  inst(
    tg,
    new T.MeshBasicMaterial({ map: tuft, alphaTest: 0.3, side: T.DoubleSide }),
    9000,
    () => {
      const q = near(6.6, 55);
      const r = 0.14 + Math.pow(rnd(), 2) * 0.42;
      o.position.set(q.x, gy(q.x, q.z) - 0.02, q.z);
      o.rotation.y = rnd() * 6;
      o.scale.set(r * 1.3, r, r * 1.3);
      const b = 0.55 + rnd() * 0.35;
      col.setRGB(b, b * (0.95 + rnd() * 0.1), b * 0.88);
    },
    false,
  );
  {
    const p: number[] = [],
      n: number[] = [],
      u: number[] = [];
    for (let i = 0; i < 560; i++) {
      const y = rnd(),
        r =
          (0.09 + 0.105 * Math.sin(Math.pow(y, 0.75) * Math.PI)) * (0.55 + 0.5 * Math.sqrt(rnd())),
        a = rnd() * 6.283,
        cx = Math.cos(a) * r,
        cz = Math.sin(a) * r,
        cy = 0.1 + y * 0.9;
      const t = new T.Vector3(rnd() - 0.5, rnd() - 0.2, rnd() - 0.5)
          .normalize()
          .multiplyScalar(0.03 + 0.016 * rnd()),
        b = new T.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5)
          .cross(t)
          .normalize()
          .multiplyScalar(0.026);
      const N = new T.Vector3(cx, 0.05, cz).normalize();
      for (const [q, w] of [
        [-1, 0],
        [0, 1],
        [1, 0],
        [-1, 0],
        [1, 0],
        [0, -1],
      ] as const) {
        p.push(cx + t.x * q + b.x * w, cy + t.y * q + b.y * w, cz + t.z * q + b.z * w);
        n.push(N.x, N.y + 0.35, N.z);
        u.push(0, 0);
      }
    }
    const c = new T.BufferGeometry();
    c.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    c.setAttribute('normal', new T.Float32BufferAttribute(n, 3));
    const TS = 130,
      ps: [number, number, number, number][] = [];
    while (ps.length < TS) {
      const h = H[Math.floor(rnd() * H.length)];
      if (!h) break;
      const a = rnd() * 6.283,
        l = 9 + rnd() * 16,
        k = 3 + Math.floor(rnd() * 6);
      for (let i = 0; i < k && ps.length < TS; i++) {
        const x = h.x + Math.cos(a) * l - Math.sin(a) * i * 3.1,
          z = h.z + Math.sin(a) * l + Math.cos(a) * i * 3.1;
        let ok = true;
        for (let s = -1100; s < 1100; s += 40) {
          const q = onRoad(s);
          if (Math.hypot(q.x - x, q.z - z) < 24) ok = false;
        }
        if (ok) ps.push([x, z, 9 + rnd() * 8, rnd() * 6]);
      }
      if (rnd() < 0.002) break;
    }
    inst(
      c,
      new T.MeshStandardMaterial({
        roughness: 0.9,
        side: T.DoubleSide,
        envMap: env,
        envMapIntensity: 0.7,
      }),
      ps.length,
      (i) => {
        const q = ps[i]!;
        o.position.set(q[0], gy(q[0], q[1]) - 0.2, q[1]);
        o.rotation.y = q[3];
        o.scale.set(q[2] * 0.95, q[2], q[2] * 0.95);
        const b = 0.8 + rnd() * 0.4;
        col.setRGB(0.17 * b, 0.225 * b, 0.075 * b);
      },
    );
    const tr = new T.CylinderGeometry(0.011, 0.02, 1, 7);
    tr.translate(0, 0.5, 0);
    inst(tr, new T.MeshStandardMaterial({ roughness: 1 }), ps.length, (i) => {
      const q = ps[i]!;
      o.position.set(q[0], gy(q[0], q[1]) - 0.2, q[1]);
      o.scale.set(q[2], q[2] * 0.8, q[2]);
      col.setRGB(0.42, 0.36, 0.28);
    });
  }
  return g;
}
