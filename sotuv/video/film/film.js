// GSR sotuv videosi: har kadr faqat vaqtga bog'liq. 120 bpm, 1 beat = 0.5 s, 124 beat = 62 s.
import * as M from './lib/motion.js';
const { W, H, E, prog, lerp, clamp, springU, springKeys, SPRING, wobble, font, layout, text, fill, cover, rrect } = M;
const C = { ink: '#1C1517', paper: '#F4F3F4', white: '#FFFFFF', red: '#B80000', deep: '#7A0000', grey: '#6A6165', pink: '#FBE9E9' };
const D = 'Display', UI = 'UI';

const HITS = [
  [0, 'savol 1', 'thud'], [2, 'savol 2', 'thud'], [4, 'savol 3', 'thud'], [5, 'savol 4', 'thud'], [6, 'savol 5', 'thud'],
  [8, 'besh joy', 'impact'], [9.5, 'Excel', 'pop', { pitch: 'A4' }], [11, 'WeChat', 'pop', { pitch: 'C5' }], [12.5, 'Telegram', 'pop', { pitch: 'D5' }], [14, 'Daftar', 'pop', { pitch: 'E5' }], [15.5, 'xotira', 'pop', { pitch: 'G5' }],
  [20, 'xarita', 'impact'], [32, 'sarlavha', 'bell', { pitch: 'A5' }],
  [38, 'qabul', 'whoosh', { len: .5 }], [45, 'skaner', 'whoosh', { len: .4 }], [48, 'skan', 'blip', { pitch: 'A5' }],
  [52, 'doska', 'whoosh', { len: .5 }], [57, 'yaqin', 'tick'],
  [62, 'bojxona', 'whoosh', { len: .5 }], [68, 'jami', 'tick'],
  [73, 'foyda', 'whoosh', { len: .5 }], [79, 'mashina', 'thud'],
  [84, 'sotuv', 'whoosh', { len: .5 }], [89, 'suhbat', 'tick'],
  [93, 'mijoz', 'whoosh', { len: .5 }],
  [102, 'tez orada', 'impact'], [105, 'yaqin1', 'whoosh', { len: .4 }], [108, 'yaqin2', 'whoosh', { len: .4 }], [111, 'yaqin3', 'whoosh', { len: .4 }],
  [115, 'yakun', 'impact'], [117, 'logo', 'bell', { pitch: 'E6' }],
];

// Lines that rise out of their own baseline, one after the other.
function lines(ctx, u, arr, x, y, size, color, u0, { weight = 800, lh = 1.06, family = D, step = .35, track = -.025, accent = {} } = {}) {
  arr.forEach((s, i) => {
    const p = E.outQuint(prog(u, u0 + i * step, u0 + i * step + 1.3));
    if (p <= 0) return;
    const by = y + i * size * lh;
    ctx.save(); ctx.beginPath(); ctx.rect(x - 20, by - size * 1.02, W, size * 1.34); ctx.clip();
    text(ctx, s, x, by + (1 - p) * size * 1.3, font(size, weight, family), accent[i] || color, 'left', track * size);
    ctx.restore();
  });
}
function shadow(ctx, x, y, w, h, r, a = .28) { ctx.save(); ctx.shadowColor = `rgba(20,8,10,${a})`; ctx.shadowBlur = 60; ctx.shadowOffsetY = 26; rrect(ctx, x, y, w, h, r); ctx.fillStyle = C.white; ctx.fill(); ctx.restore(); }
function card(ctx, img, x, y, w, h, [fx, fy, z], r = 26) { shadow(ctx, x, y, w, h, r); if (img) cover(ctx, img, x, y, w, h, { fx: clamp(fx), fy: clamp(fy), zoom: Math.max(1, z), radius: r }); }
function phone(ctx, img, cx, cy, h, rot = 0, fy = 0, zoom = 1, ov = null) {
  const w = h * .462, b = 16; ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
  ctx.save(); ctx.shadowColor = 'rgba(20,8,10,.38)'; ctx.shadowBlur = 70; ctx.shadowOffsetY = 30; rrect(ctx, -w / 2 - b, -h / 2 - b, w + 2 * b, h + 2 * b, 62); ctx.fillStyle = '#0D0A0B'; ctx.fill(); ctx.restore();
  if (img) cover(ctx, img, -w / 2, -h / 2, w, h, { fx: .5, fy, zoom, radius: 46 });
  if (ov) ov(-w / 2, -h / 2, w, h);
  ctx.restore();
}
function demo(ctx, c = 'rgba(60,45,50,.62)') { text(ctx, 'Ekrandagi mijozlar va raqamlar o‘ylab topilgan', 96, H - 44, font(24, 500, UI), c); }
function chip(ctx, s, x, y, bg, fg, k = 1) { if (k <= 0) return; const f = font(36, 650, UI), w = layout(ctx, s, f).width + 56; ctx.save(); ctx.translate(x, y + 33); ctx.scale(k, k); rrect(ctx, 0, -33, w, 66, 33); ctx.fillStyle = bg; ctx.fill(); text(ctx, s, 28, 13, f, fg); ctx.restore(); }

// ---------------- 1. savol (0..8)
const ASK = [[0, 96, 330, 190], [2, 470, 520, 120], [4, 150, 690, 150], [5, 900, 830, 96], [6, 330, 985, 130]];
function sAsk(ctx, u) {
  fill(ctx, C.red);
  const z = 1 + .05 * E.inOutSine(prog(u, 0, 8)); ctx.save(); M.zoomAbout(ctx, z, W * .4, H * .5);
  ASK.forEach(([u0, x, y, s], i) => { const k = i === 0 ? springU(u, -.5, SPRING.bouncy) : springU(u, u0, SPRING.bouncy); if (k <= 0) return; ctx.save(); ctx.translate(x, y); ctx.scale(k, k); text(ctx, 'Yukim qayerda?', 0, 0, font(s, 850, D), i === 0 ? C.white : `rgba(255,255,255,${[1, .5, .72, .42, .6][i]})`, 'left', -.03 * s); ctx.restore(); });
  ctx.restore();
}
// ---------------- 2. besh joy (8..20)
const SRC = [['Excel', 'qoldiq va narxlar'], ['WeChat', 'ombor yuborgan rasmlar'], ['Telegram', 'mijoz bilan kelishuvlar'], ['Daftar', 'kim to‘ladi, kim qarzdor'], ['Xodim xotirasi', 'u ketsa, bilgani ham ketadi']];
function sFive(ctx, u) {
  fill(ctx, C.paper);
  lines(ctx, u, ['Javob', 'besh', 'joyda'], 96, 330, 210, C.ink, 7.7, { step: .25, accent: { 1: C.red } });
  SRC.forEach(([a, b], i) => {
    const k = springU(u, 9.5 + i * 1.5, SPRING.snappy); if (k <= 0) return;
    const x = 880 + (1 - k) * 1100, y = 118 + i * 176, last = i === 4;
    rrect(ctx, x, y, 950, 150, 26); ctx.fillStyle = last ? C.red : C.white; ctx.fill();
    text(ctx, a, x + 44, y + 70, font(56, 800, D), last ? C.white : C.ink, 'left', -1);
    text(ctx, b, x + 44, y + 118, font(34, 500, UI), last ? 'rgba(255,255,255,.88)' : C.grey);
  });
}
// ---------------- 3. xarita (20..38). map.jpg is 3080x1732 = the page's px * 2, y shifted by 54.
const PTS = [[1372, 705], [1330, 650], [1230, 618], [1112, 552], [1040, 510], [1000, 490], [975, 445], [905, 405], [849, 370], [809, 321], [767, 299], [725, 307], [683, 316], [641, 321], [599, 317], [557, 321], [515, 332], [473, 347], [308, 302]].map(([x, y]) => [x * 2, (y - 54) * 2]);
const SEG = PTS.slice(1).map((p, i) => Math.hypot(p[0] - PTS[i][0], p[1] - PTS[i][1])), LEN = SEG.reduce((a, b) => a + b, 0);
function along(p) { let d = clamp(p) * LEN; for (let i = 0; i < SEG.length; i++) { if (d <= SEG[i] || i === SEG.length - 1) { const q = clamp(d / SEG[i]); return [lerp(PTS[i][0], PTS[i + 1][0], q), lerp(PTS[i][1], PTS[i + 1][1], q)]; } d -= SEG[i]; } }
function sMap(ctx, u, IMG) {
  const p = E.inOutSine(prog(u, 20.5, 31)), a = along(p), b = along(clamp(p + .03));
  const out = E.inOutCubic(prog(u, 30.5, 33)), z = 1.95 * (.6234 / 1.95) ** out;   // log zoom, 0.6234 = whole map
  let cx = lerp((a[0] + b[0]) / 2, 1540, out), cy = lerp((a[1] + b[1]) / 2, 866, out);
  const vw = W / z, vh = H / z; cx = clamp(cx, vw / 2, 3080 - vw / 2); cy = clamp(cy, Math.min(vh / 2, 866), Math.max(1732 - vh / 2, 866));
  fill(ctx, '#0b1a2b');
  if (IMG.map) ctx.drawImage(IMG.map, W / 2 - cx * z, H / 2 - cy * z, 3080 * z, 1732 * z);
  const X = W / 2 + (a[0] - cx) * z, Y = H / 2 + (a[1] - cy) * z, pl = (u * .5) % 1;
  if (out < .9) { ctx.globalAlpha = (1 - out); ctx.beginPath(); ctx.arc(X, Y, 30 + pl * 70, 0, 7); ctx.strokeStyle = `rgba(255,255,255,${.8 * (1 - pl)})`; ctx.lineWidth = 6; ctx.stroke(); ctx.beginPath(); ctx.arc(X, Y, 26, 0, 7); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = C.white; ctx.stroke(); ctx.globalAlpha = 1; }
  const g = ctx.createLinearGradient(0, H * .42, 0, H); g.addColorStop(0, 'rgba(16,8,10,0)'); g.addColorStop(1, 'rgba(16,8,10,.9)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (u < 31) lines(ctx, u, ['Xitoydan mijoz qo‘ligacha'], 96, 930, 104, C.white, 21.2);
  else lines(ctx, u, ['Bitta sistema'], 96, 920, 190, C.white, 31.7);
  text(ctx, 'Surat: ESA WorldCover, Copernicus Sentinel · Yo‘l: OpenStreetMap', 96, H - 40, font(22, 500, UI), 'rgba(255,255,255,.72)');
}
// ---------------- 4. ombor (38..52)
function sWare(ctx, u, IMG) {
  fill(ctx, C.pink);
  const sw = springU(u, 44.8, SPRING.gentle);
  if (sw < .98) { ctx.globalAlpha = 1 - prog(u, 44.7, 45.1); lines(ctx, u, ['Rasm,', 'o‘lcham,', 'vazn'], 96, 380, 170, C.ink, 38.2); text(ctx, 'Xitoy omboridagi telefondan', 100, 850, font(46, 500, UI), C.grey); ctx.globalAlpha = 1; }
  if (u > 44.9) { lines(ctx, u, ['Har', 'karobka', 'skanerda'], 96, 380, 150, C.ink, 45, { accent: { 2: C.red } }); const p = E.outQuint(prog(u, 46.4, 47.4)); ctx.globalAlpha = p; text(ctx, 'Internet uzilsa ham ishlaydi', 100, 850, font(46, 500, UI), C.grey); ctx.globalAlpha = 1; }
  const k = springU(u, 38, SPRING.gentle);
  phone(ctx, IMG.m_receive, lerp(1390, 1080, sw) , H / 2 + (1 - k) * 700 + 20 + sw * 60, lerp(960, 760, sw), lerp(.05, -.09, sw));
  phone(ctx, IMG.m_load, lerp(2300, 1540, sw), H / 2 + 10, 970, lerp(.2, .03, sw), 0, 1, (x, y, w, h) => {
    if (u < 47.2) return; const fl = Math.max(0, 1 - (u - 48) * 1.4) * (u >= 48 ? 1 : 0), yy = y + h * lerp(.215, .555, .5 - .5 * Math.cos((u - 47.2) * 2.2)); ctx.fillStyle = 'rgba(255,40,40,.95)'; if (u < 48.9) ctx.fillRect(x + w * .13, yy, w * .74, 6);
    if (u >= 48) { ctx.fillStyle = `rgba(20,160,90,${.45 * fl})`; ctx.fillRect(x + w * .11, y + h * .207, w * .78, h * .36); } });
  demo(ctx);
}
// ---------------- 5-8. mahsulot sahnalari
function side(ctx, u, IMG, o) {
  fill(ctx, o.bg); const dark = o.dark, k = springU(u, o.u0 - .2, SPRING.gentle), cw = o.w || 1090, x = o.left ? 96 : W - 96 - cw, tx = o.left ? 96 + cw + 70 : 96;
  const key = springKeys(u, o.keys, SPRING.gentle); key[2] *= 1 + .05 * prog(u, o.u0, o.u0 + 11); card(ctx, IMG[o.img], x + (1 - k) * (o.left ? -260 : 260), 110, cw, 850, key);
  lines(ctx, u, o.title, tx, o.ty || 330, o.size || 104, dark ? C.white : C.ink, o.u0 + .1, { accent: o.accent || {} });
  (o.chips || []).forEach(([s, cu], i) => chip(ctx, s, tx, 700 + i * 88, dark ? C.white : C.red, dark ? C.deep : C.white, springU(u, cu, SPRING.bouncy)));
  demo(ctx, dark ? 'rgba(255,255,255,.72)' : undefined);
}
const sBoard = (c, u, I) => side(c, u, I, { u0: 52, bg: C.paper, img: 'board', w: 1130, title: ['Hamma', 'fura bitta', 'doskada'], keys: [[52, [0, 0, 1]], [56.8, [.62, .62, 1.42]]], chips: [['Qayerda', 57.5], ['Qachon keladi', 58.5]] });
const sCalc = (c, u, I) => side(c, u, I, { u0: 62, left: true, w: 1240, bg: C.deep, dark: true, img: 'calc', size: 86, title: ['Bojxona', 'hisobi shu', 'qatorda'], keys: [[62, [0, .1, 1]], [67.6, [1, .3, 1.1]]], chips: [['Boj, QQS, yig‘im', 67.5], ['Kerakli hujjatlar', 68.8]] });
function sMoney(ctx, u, IMG) {
  fill(ctx, C.white); const k = springU(u, 72.8, SPRING.gentle), sw = springU(u, 78.9, SPRING.gentle);
  lines(ctx, u, ['Foyda', 'oy oxirini', 'kutmaydi'], 96, 330, 112, C.ink, 73.1, { accent: { 0: C.red } });
  const key = springKeys(u, [[73, [.1, .1, 1]], [75.8, [.02, .32, 1.55]]], SPRING.gentle);
  card(ctx, IMG.dash, 800 + (1 - k) * 300 + sw * 24, 90 - sw * 40, 1024, 800, key);
  if (sw > 0) { card(ctx, IMG.truck, 740, lerp(1200, 540, sw), 1084, 418, [0, 0, 1]); chip(ctx, 'Har mashina alohida', 96, 800, C.red, C.white, springU(u, 79.8, SPRING.bouncy)); }
  demo(ctx);
}
function sSell(ctx, u, IMG) {
  fill(ctx, C.pink); const k = springU(u, 83.8, SPRING.gentle), sw = springU(u, 88.8, SPRING.gentle);
  card(ctx, IMG.crm, 96 - (1 - k) * 300, 64, 1010, 700, [0, 0, 1.05]);
  if (sw > 0) card(ctx, IMG.thread, lerp(2000, 1010, sw), 150, 814, 660, [.5, 1, 1]);
  if (u < 89) lines(ctx, u, ['Hech bir', 'murojaat', 'yo‘qolmaydi'], 1160, 330, 100, C.ink, 84.2);
  lines(ctx, u, ['Sotuv va yozishma bir joyda'], 96, 946, 88, C.ink, 89.2, { accent: { 0: C.red } });
  demo(ctx);
}
// ---------------- 9. mijoz (93..102)
function sClient(ctx, u, IMG) {
  fill(ctx, C.red); const k = springU(u, 92.8, SPRING.gentle), sc = E.inOutCubic(prog(u, 96, 99.5));
  lines(ctx, u, ['Mijoz endi', 'so‘ramaydi,', 'o‘zi ko‘radi'], 96, 380, 140, C.white, 93.1);
  const p = E.outQuint(prog(u, 95, 96)); ctx.globalAlpha = p; text(ctx, 'Telegram ichida, alohida ilovasiz', 100, 830, font(46, 500, UI), 'rgba(255,255,255,.9)'); ctx.globalAlpha = 1;
  phone(ctx, IMG.m_cab, 1450, H / 2 + (1 - k) * 800, lerp(940, 1500, sc), lerp(-.05, 0, sc) , 0, 1); demo(ctx, 'rgba(255,255,255,.8)');
}
// ---------------- 10. tez orada (102..115): xaritadan karobkagacha
const Z = [['y9', 'Butun yo‘l'], ['y0', 'Mashina'], ['y1', 'Ichi'], ['y2', 'Karobka']];
function sSoon(ctx, u, IMG) {
  fill(ctx, C.ink); chip(ctx, 'Tez orada · namuna', 96, 150, C.red, C.white, springU(u, 102, SPRING.bouncy));
  lines(ctx, u, ['Xaritadan', 'karobkagacha'], 96, 390, 118, C.white, 102.3);
  const i = clamp(Math.floor((u - 102) / 3), 0, 3), h = 960, w = h * .557, x = 1130, y = 60;
  Z.forEach(([, n], j) => { const on = j === i, yy = 670 + j * 84; text(ctx, n, 140, yy, font(54, on ? 750 : 500, UI), on ? C.white : 'rgba(255,255,255,.38)'); if (on) { ctx.beginPath(); ctx.arc(110, yy - 18, 10, 0, 7); ctx.fillStyle = C.red; ctx.fill(); } });
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 80; rrect(ctx, x - 16, y - 16, w + 32, h + 32, 58); ctx.fillStyle = '#050304'; ctx.fill(); ctx.restore();
  ctx.save(); rrect(ctx, x, y, w, h, 44); ctx.clip();
  const f = u - 102 - i * 3, inn = E.outExpo(prog(f, 0, 1.2)), im = IMG[Z[i][0]], pr = IMG[Z[Math.max(0, i - 1)][0]];
  const dr = (m, s, a) => { if (!m) return; ctx.globalAlpha = a; const hh = h * s, ww = w * s; ctx.drawImage(m, x + (w - ww) * .5, y + (h - hh) * .42, ww, hh); };
  if (i > 0 && f < .7) dr(pr, 1.12 * (2.2 / 1.12) ** E.inQuad(prog(f, 0, .7)), 1);
  dr(im, i ? lerp(.72, 1, inn) * (1 + .035 * prog(f, 0, 3)) : 1 + .12 * E.inOutSine(prog(f, 0, 3)), i ? prog(f, 0, .45) : 1); ctx.globalAlpha = 1; ctx.restore();
  text(ctx, 'Hali sistemaga qo‘shilmagan', 96, H - 44, font(24, 500, UI), 'rgba(255,255,255,.7)');
}
// ---------------- 11. yakun (115..124)
function sEnd(ctx, u, IMG) {
  fill(ctx, C.red); lines(ctx, u, ['Bitta mashinangizdan', 'boshlaymiz'], 96, 520, 158, C.white, 114.8);
  const k = springU(u, 117, SPRING.bouncy); if (k > 0) { ctx.save(); ctx.translate(172, 236); ctx.scale(k, k); ctx.beginPath(); ctx.arc(0, 0, 76, 0, 7); ctx.fillStyle = C.white; ctx.fill(); if (IMG.logo) ctx.drawImage(IMG.logo, -47, -47, 94, 94); ctx.restore(); }
  const p = E.outQuint(prog(u, 117.6, 119)); ctx.globalAlpha = p; text(ctx, 'Oxirgi mashinangizning Excel ro‘yxatini bering,', 100, 830 + (1 - p) * 40, font(48, 500, UI), C.white); text(ctx, 'uni qabuldan foydagacha ko‘rsatamiz.', 100, 896 + (1 - p) * 40, font(48, 500, UI), C.white); ctx.globalAlpha = 1;
}
// scene, first beat, direction the picture travels in from
const S = [[sAsk, 0], [sFive, 8, 0, 1], [sMap, 20, 0, -1], [sWare, 38, 1, 0], [sBoard, 52, 1, 0], [sCalc, 62, 0, 1], [sMoney, 73, 1, 0], [sSell, 84, -1, 0], [sClient, 93, 0, 1], [sSoon, 102, 0, -1], [sEnd, 115, 1, 0]];
M.film({
  fonts: [font(100, 800, D), font(100, 850, D), font(40, 500, UI), font(40, 650, UI), font(40, 750, UI)],
  images: Object.fromEntries([...['board', 'dash', 'calc', 'truck', 'crm', 'thread', 'm_load', 'm_receive', 'm_cab', 'y9', 'y0', 'y1', 'y2', 'map'].map((n) => [n, `assets/img/${n}.jpg`]), ['logo', 'assets/img/logo.png']]),
  hits: HITS, samples: 8,
  draw(ctx, u, t, IMG) {
    let i = 0; while (i < S.length - 1 && u >= S[i + 1][1] - .7) i++;
    const [fn, u0, dx = 0, dy = 0] = S[i], p = i ? E.inOutCubic(prog(u, u0 - .7, u0 + .35)) : 1;
    if (p < 1) { ctx.save(); ctx.translate(-dx * W * p, -dy * H * p); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); S[i - 1][0](ctx, u, IMG); ctx.restore(); ctx.save(); ctx.translate(dx * W * (1 - p), dy * H * (1 - p)); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); fn(ctx, u, IMG); ctx.restore(); } else fn(ctx, u, IMG);
  },
});
