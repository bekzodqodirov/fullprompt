import * as T from 'three';

export * from './base';

/** A texture drawn by hand. */
export function paint(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
): T.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Frees everything a scene holds: Telegram keeps the page alive long after the map is closed. */
export function dispose(root: T.Object3D) {
  root.traverse((o) => {
    const m = o as T.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      for (const v of Object.values(mat)) if (v instanceof T.Texture) v.dispose();
      mat.dispose();
    }
  });
}
