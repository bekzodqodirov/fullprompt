/** The part of the kit with no three.js in it: the cabinet's own screens may import this statically. */

/** Where the map's own pictures live. The folder is versioned: files in it never change (`next.config.ts`). */
export const SAT = '/sat/v1/';

/** A file behind the cabinet's signed header (`/api/cabinet/…`) — the caller holds the blob. */
export type SignedLoad = (path: string) => Promise<Blob>;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Read when a scene is built, not at import: the page is rendered on the server first. */
export const calmMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export async function picture(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

export async function pictureOf(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await picture(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The same «random» every time, so a scene does not reshuffle between two openings. */
export function dice(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
