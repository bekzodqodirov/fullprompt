import * as T from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { drawLabel, drawPhoto, paper, tape, type LabelText } from './carton-art';
import { calmMotion, clamp, dice, dispose, mix, paint, picture } from './kit';

/** More than this is a wall of cardboard whatever the number: «Hammasi» is not offered above it. */
export const STACK_MOST = 400;

export interface CartonSpec {
  label: LabelText;
  n: number;
  cm: [number, number, number];
  photo: HTMLImageElement | null;
  units: { cm: string; m: string };
  name: string;
}
/** One carton of a lot in its real size, or the lot on pallets. */
export async function buildCartons(host: HTMLElement, s: CartonSpec) {
  const calm = calmMotion();
  const cv = document.createElement('canvas');
  cv.tabIndex = 0;
  cv.setAttribute('aria-label', s.name);
  cv.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab';
  const over = document.createElement('div');
  over.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
  host.append(cv, over);
  const gl = new T.WebGLRenderer({ canvas: cv, antialias: true });
  gl.toneMapping = T.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(30, 1, 0.05, 80);
  scene.environment = new T.PMREMGenerator(gl).fromScene(new RoomEnvironment(), 0.04).texture;
  const wall = new T.Color('#b9b6b0');
  scene.background = wall;
  scene.fog = new T.Fog(wall, 9, 24);
  const rnd = dice(11);
  const [w, d, h] = s.cm.map((x) => x / 100) as [number, number, number];
  const noise = (base: string, n: number, a: number) =>
    paint(1024, 1024, (g, W, H) => {
      g.fillStyle = base;
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < n; i++) {
        const v = rnd();
        g.fillStyle = v < 0.5 ? `rgba(0,0,0,${a * rnd()})` : `rgba(255,255,255,${a * rnd()})`;
        g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 3, 1 + rnd() * 3);
      }
      for (let i = 0; i < 60; i++) {
        const x = rnd() * W,
          y = rnd() * H,
          r = 40 + rnd() * 160,
          q = g.createRadialGradient(x, y, 0, x, y, r);
        q.addColorStop(0, `rgba(${v2()},.05)`);
        q.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = q;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    });
  const v2 = () => (rnd() < 0.5 ? '0,0,0' : '255,255,255');
  const conc = noise('#8d8a85', 26000, 0.16);
  conc.wrapS = conc.wrapT = T.RepeatWrapping;
  conc.repeat.set(9, 9);
  const floor = new T.Mesh(
    new T.PlaneGeometry(40, 40),
    new T.MeshStandardMaterial({ map: conc, roughness: 0.82, envMapIntensity: 0.7 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const mark = await picture('/logo-mark.png');
  const fr = paper('#b58a5a', (g) => drawLabel(g, mark, s.label)),
    sidePh = s.photo ? paper('#b58a5a', (g, W) => drawPhoto(g, W, s.photo!)) : null;
  const top = paper('#b58a5a', (g, W, H) => {
      g.fillStyle = 'rgba(30,15,4,.55)';
      g.fillRect(0, H / 2 - 2, W, 4);
      tape(g, W, H / 2 - 62, 124);
    }),
    pl = paper('#b58a5a');
  const M = (t: T.Texture) =>
    new T.MeshStandardMaterial({ map: t, roughness: 0.86, envMapIntensity: 0.75 });
  const mF = M(fr),
    mP = M(pl),
    mT = M(top),
    mS = sidePh ? M(sidePh) : mP;
  const geo = new RoundedBoxGeometry(w, h, d, 2, Math.min(0.009, 0.1 * Math.min(w, h, d)));
  // the geometry's six groups: +x -x +y -y +z -z
  const one = new T.Mesh(geo, [mS, mP, mT, mP, mF, mP]);
  one.castShadow = one.receiveShadow = true;
  scene.add(one);
  // the stack
  const n = Math.min(s.n, STACK_MOST),
    rows = Math.max(
      1,
      Math.min(Math.floor(1.75 / h), n <= 4 ? 1 : n <= 10 ? 2 : n <= 40 ? 3 : n <= 120 ? 4 : 8),
    ),
    per = Math.ceil(n / rows),
    deep = per <= 3 ? 1 : per <= 20 ? 2 : Math.ceil(Math.sqrt(per / 2)),
    wide = Math.ceil(per / deep),
    SW = wide * w,
    SD = deep * d,
    SH = rows * h,
    PH = 0.145;
  const stack = new T.Group();
  scene.add(stack);
  const inst = new T.InstancedMesh(geo, [mP, mP, mT, mP, mF, mP], n);
  inst.castShadow = inst.receiveShadow = true;
  inst.frustumCulled = false;
  const o = new T.Object3D(),
    col = new T.Color();
  let q = 0;
  for (let y = 0; y < rows && q < n; y++)
    for (let z = 0; z < deep; z++)
      for (let x = 0; x < wide && q < n; x++) {
        o.position.set(
          (x - (wide - 1) / 2) * (w + 0.006) + (rnd() - 0.5) * 0.008,
          PH + h / 2 + y * (h + 0.002),
          ((deep - 1) / 2 - z) * (d + 0.006) + (rnd() - 0.5) * 0.012,
        );
        o.rotation.y = (rnd() - 0.5) * 0.02;
        o.updateMatrix();
        inst.setMatrixAt(q, o.matrix);
        const b = 0.9 + rnd() * 0.16;
        inst.setColorAt(q, col.setRGB(b, b * 0.99, b * 0.97));
        q++;
      }
  stack.add(inst);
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
    mW = new T.MeshStandardMaterial({ map: wood, roughness: 0.9, envMapIntensity: 0.6 });
  const np = Math.max(1, Math.round((SW + 0.1) / 1.2)),
    pw = (SW + 0.04) / np;
  const add = (a: number, b: number, c: number, x: number, y: number, z: number) => {
    const m = new T.Mesh(new T.BoxGeometry(a, b, c), mW);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    stack.add(m);
  };
  for (let i = 0; i < np; i++) {
    const x0 = (i - (np - 1) / 2) * pw,
      D = SD + 0.04;
    for (let k = 0; k < 5; k++)
      add(pw - 0.03, 0.022, D / 5 - 0.025, x0, PH - 0.011, ((k - 2) * D) / 5);
    for (const z of [-1, 0, 1]) {
      for (const x of [-1, 0, 1])
        add(0.12, 0.08, 0.09, x0 + x * (pw / 2 - 0.09), 0.062, z * (D / 2 - 0.055));
      add(pw - 0.03, 0.022, 0.09, x0, 0.011, z * (D / 2 - 0.055));
    }
  }
  const key = new T.DirectionalLight(0xfff4e6, 2.4);
  key.position.set(-2.4, 4.6, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -3.4,
    right: 3.4,
    top: 3.4,
    bottom: -2.4,
    near: 0.5,
    far: 14,
  });
  key.shadow.radius = 5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.012;
  scene.add(key, new T.HemisphereLight(0xffffff, 0x7a736a, 0.35));
  // dimension lines
  const lm = new T.LineBasicMaterial({ color: 0x111111 }),
    dims = new T.Group();
  scene.add(dims);
  const lab = [0, 1, 2].map(() => {
    const e = document.createElement('span');
    e.style.cssText =
      'position:absolute;left:0;top:0;background:#111;color:#fff;border-radius:7px;padding:3px 8px;font:600 14px/1.2 system-ui,sans-serif;white-space:nowrap';
    over.append(e);
    return { e, v: new T.Vector3() };
  });
  const dim = (a: number, b: number, c: number, y0: number, cm: boolean) => {
    dims.clear();
    const g = 0.07 * Math.max(1, a),
      seg = (...p: number[]) => {
        const q = new T.BufferGeometry();
        q.setAttribute('position', new T.Float32BufferAttribute(p, 3));
        dims.add(new T.LineSegments(q, lm));
      },
      k = 0.03,
      x = a / 2,
      z = c / 2;
    seg(
      -x,
      0.004,
      z + g,
      x,
      0.004,
      z + g,
      -x,
      0.004,
      z + g - k,
      -x,
      0.004,
      z + g + k,
      x,
      0.004,
      z + g - k,
      x,
      0.004,
      z + g + k,
    );
    seg(
      x + g,
      0.004,
      -z,
      x + g,
      0.004,
      z,
      x + g - k,
      0.004,
      -z,
      x + g + k,
      0.004,
      -z,
      x + g - k,
      0.004,
      z,
      x + g + k,
      0.004,
      z,
    );
    seg(
      -x - g,
      y0,
      z,
      -x - g,
      y0 + b,
      z,
      -x - g - k,
      y0,
      z,
      -x - g + k,
      y0,
      z,
      -x - g - k,
      y0 + b,
      z,
      -x - g + k,
      y0 + b,
      z,
    );
    const f = (m: number) =>
      cm ? `${Math.round(m * 100)} ${s.units.cm}` : `${m.toFixed(1)} ${s.units.m}`;
    lab[0]!.e.textContent = f(a);
    lab[0]!.v.set(0, 0.004, z + g);
    lab[1]!.e.textContent = f(c);
    lab[1]!.v.set(x + g, 0.004, 0);
    lab[2]!.e.textContent = f(b);
    lab[2]!.v.set(-x - g, y0 + b / 2, z);
  };
  const ratio = Math.min(devicePixelRatio || 1, 2);
  let mode: 'one' | 'all' = 'one',
    W = 1,
    H = 1,
    until = 0,
    dead = false,
    yaw = 0.55,
    yw = 0.55,
    pt = 0.32,
    zoom = 1;
  const wake = () => {
    until = performance.now() + 1500;
  };
  const size = () => {
    W = host.clientWidth || 1;
    H = host.clientHeight || 1;
    gl.setPixelRatio(ratio);
    gl.setSize(W, H, false);
    cam.aspect = W / H;
    wake();
  };
  const ro = new ResizeObserver(size);
  ro.observe(host);
  size();
  const set = (m: 'one' | 'all') => {
    mode = m;
    one.visible = m === 'one';
    stack.visible = m === 'all';
    if (m === 'one') {
      one.position.y = h / 2;
      dim(w, h, d, 0, true);
    } else dim(SW, SH + PH, SD, 0, false);
    yw = 0.55;
    pt = m === 'one' ? 0.32 : 0.3;
    zoom = 1;
    wake();
  };
  set('one');
  const ps = new Map<number, [number, number]>();
  let pd = 0;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    ps.set(e.pointerId, [e.clientX, e.clientY]);
    pd = 0;
  });
  cv.addEventListener('pointermove', (e) => {
    const p = ps.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p[0],
      dy = e.clientY - p[1];
    ps.set(e.pointerId, [e.clientX, e.clientY]);
    if (ps.size === 2) {
      const [a, b] = [...ps.values()] as [[number, number], [number, number]],
        q = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pd) zoom = clamp((zoom * pd) / q, 0.5, 1.5);
      pd = q;
    } else {
      yw -= dx * 0.009;
      pt = clamp(pt + dy * 0.006, 0.06, 1.25);
    }
    wake();
  });
  for (const k of ['pointerup', 'pointercancel'] as const)
    cv.addEventListener(k, (e) => ps.delete(e.pointerId));
  cv.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom = clamp(zoom * Math.exp(e.deltaY * 0.001), 0.5, 1.5);
      wake();
    },
    { passive: false },
  );
  cv.addEventListener('keydown', (e) => {
    const k = e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0;
    if (k) {
      yw += k * 0.2;
      wake();
    }
  });
  let last = performance.now(),
    cd = 0,
    cp = pt;
  const v = new T.Vector3();
  const tick = (t: number) => {
    if (dead) return;
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    if (t > until) return;
    const k = calm ? 1 : 1 - Math.exp(-dt * 9);
    yaw = mix(yaw, yw, k);
    cp = mix(cp, pt, k);
    const A = mode === 'one' ? [w, h, d] : [SW, SH + PH, SD],
      r = Math.hypot(A[0]!, A[2]!) * 1.22 + 0.2,
      f = 2 * Math.tan((15 * Math.PI) / 180),
      D = Math.max(r / ((f * W) / H), (A[1]! * 1.75) / f) * zoom + A[2]! * 0.3;
    cd = cd && Math.abs(cd - D) < 4 ? mix(cd, D, k) : D;
    (scene.fog as T.Fog).near = cd * 1.3;
    (scene.fog as T.Fog).far = cd * 3.4;
    const cy = A[1]! * 0.44;
    cam.position.set(
      Math.sin(yaw) * Math.cos(cp) * cd,
      cy + Math.sin(cp) * cd,
      Math.cos(yaw) * Math.cos(cp) * cd,
    );
    cam.lookAt(0, cy, 0);
    cam.updateProjectionMatrix();
    gl.render(scene, cam);
    for (const l of lab) {
      v.copy(l.v).project(cam);
      l.e.style.transform = `translate(-50%,-50%) translate(${clamp(((v.x + 1) / 2) * W, 30, W - 30)}px,${((1 - v.y) / 2) * H}px)`;
    }
    if (Math.abs(yaw - yw) > 0.002) until = Math.max(until, t + 200);
  };
  requestAnimationFrame(tick);
  return {
    set,
    destroy() {
      dead = true;
      ro.disconnect();
      dispose(scene);
      gl.dispose();
      gl.forceContextLoss();
      cv.remove();
      over.remove();
    },
  };
}
