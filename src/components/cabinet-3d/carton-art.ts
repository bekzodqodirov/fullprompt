import type * as T from 'three';
import { dice, paint } from './kit';

/** What is printed on a carton's label: the client's code, the lot's letter, the road. */
export interface LabelText {
  code: string;
  letter: string;
  route: string;
}
type G = CanvasRenderingContext2D;
const rnd = dice(23);

/** Corrugated board: fibres, flutes, darker towards the folds. `on` draws on a 1024 square. */
export function paper(
  base: string,
  on?: (g: G, w: number, h: number) => void,
  size = 1024,
): T.CanvasTexture {
  return paint(size, size, (g, W, H) => {
    const q = size / 1024;
    g.fillStyle = base;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 14000 * q; i += 1) {
      g.fillStyle =
        rnd() < 0.5 ? `rgba(60,30,5,${0.09 * rnd()})` : `rgba(255,235,200,${0.1 * rnd()})`;
      g.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 26 * q, 1);
    }
    g.fillStyle = 'rgba(70,40,10,.035)';
    for (let x = 0; x < W; x += 9 * q) g.fillRect(x, 0, 3 * q, H);
    const k = 46 * q;
    for (const [x0, y0, x1, y1] of [
      [0, 0, 0, k],
      [0, H, 0, H - k],
      [0, 0, k, 0],
      [W, 0, W - k, 0],
    ] as const) {
      const fold = g.createLinearGradient(x0, y0, x1, y1);
      fold.addColorStop(0, 'rgba(50,25,5,.30)');
      fold.addColorStop(1, 'rgba(50,25,5,0)');
      g.fillStyle = fold;
      g.fillRect(0, 0, W, H);
    }
    g.save();
    g.scale(q, q);
    on?.(g, 1024, 1024);
    g.restore();
  });
}

export function tape(g: G, w: number, y: number, h: number) {
  g.fillStyle = 'rgba(222,196,150,.92)';
  g.fillRect(0, y, w, h);
  g.fillStyle = 'rgba(255,255,255,.18)';
  g.fillRect(0, y + h * 0.2, w, h * 0.18);
}

function fitted(
  g: G,
  text: string,
  weight: number,
  size: number,
  most: number,
  x: number,
  y: number,
) {
  let s = size;
  do g.font = `${weight} ${s}px system-ui, sans-serif`;
  while (g.measureText(text).width > most && (s -= 4) > 20);
  g.fillText(text, x, y);
}

/** Our label. No QR: the real one names one carton, and a drawn one would answer nobody's scan. */
export function drawLabel(g: G, mark: HTMLImageElement, t: LabelText) {
  g.fillStyle = '#f6f4ee';
  g.fillRect(120, 250, 784, 560);
  g.fillStyle = '#181512';
  fitted(g, t.code, 800, 150, 712, 156, 400);
  fitted(g, t.letter, 800, 230, 380, 156, 650);
  fitted(g, t.route, 500, 44, 712, 156, 766);
  g.drawImage(mark, 620, 440, 230, 230);
  g.lineWidth = 12;
  g.strokeStyle = 'rgba(40,24,10,.75)';
  for (const x of [760, 850]) {
    g.beginPath();
    g.moveTo(x, 200);
    g.lineTo(x, 90);
    g.moveTo(x - 26, 122);
    g.lineTo(x, 88);
    g.lineTo(x + 26, 122);
    g.stroke();
  }
}

/** The warehouse's photograph of the goods, taped to the side. */
export function drawPhoto(g: G, w: number, photo: HTMLImageElement) {
  tape(g, 130, 0, 1);
  g.save();
  g.translate(w / 2, 540);
  g.rotate(-0.025);
  g.shadowColor = 'rgba(0,0,0,.45)';
  g.shadowBlur = 22;
  g.shadowOffsetY = 8;
  g.fillStyle = '#fff';
  g.fillRect(-330, -330, 660, 660);
  g.shadowColor = 'transparent';
  const side = Math.min(photo.width, photo.height);
  g.drawImage(
    photo,
    (photo.width - side) / 2,
    (photo.height - side) / 2,
    side,
    side,
    -300,
    -300,
    600,
    600,
  );
  g.restore();
  g.save();
  g.fillStyle = 'rgba(222,196,150,.75)';
  g.translate(w / 2, 205);
  g.rotate(0.04);
  g.fillRect(-90, -28, 180, 56);
  g.restore();
}
