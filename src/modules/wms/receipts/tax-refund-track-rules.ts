/**
 * How far a tax refund has gone, and what a truck needs before it leaves — the
 * pure half (docs/TAX-REFUND-NAZORATI.md). No imports: the browser, the
 * departure and the morning message read the same words.
 */

/** Stored stages; «no group yet» is the ABSENCE of a row. */
export const TRACK_STAGES = ['group', 'agent', 'papers', 'refunded', 'failed'] as const;
export type TrackStage = (typeof TRACK_STAGES)[number];
export type TrackFace = TrackStage | 'none';
export const TRACK_FACES: readonly TrackFace[] = ['none', ...TRACK_STAGES];

export function isTrackStage(value: unknown): value is TrackStage {
  return typeof value === 'string' && (TRACK_STAGES as readonly string[]).includes(value);
}

/** The stage as History prints it — a mark and one word, read alike in the four languages. */
export const TRACK_MARK: Record<TrackFace, string> = {
  none: '🔴',
  group: '🟠',
  agent: '🟡',
  papers: '🔵',
  refunded: '🟢',
  failed: '⚫',
};

/** Nothing more is expected of anybody. */
export function trackClosed(face: TrackFace): boolean {
  return face === 'refunded' || face === 'failed';
}

export type TrackNeed = 'agent' | 'papers';

function isChina(country: string | null | undefined): boolean {
  return (country ?? '').trim().toUpperCase() === 'CN';
}

/**
 * His 5: «htoy ichidan chegaraga yuradgan partiyada agent gruhga qoshilganda …
 * chegaradan ozbekga yuradgan partiyada hujjat tayyor bolganda». Read as the
 * COUNTRIES of the truck's two ends, never a warehouse by name: a truck that
 * stays in China needs the agent, one that LEAVES China — from the border or
 * straight from Yiwu — needs the papers, because past that point no refund can
 * be papered. A truck that starts outside China needs nothing.
 */
export function trackNeedFor(
  originCountry: string | null | undefined,
  destCountry: string | null | undefined,
): TrackNeed | null {
  if (!isChina(originCountry)) return null;
  return isChina(destCountry) ? 'agent' : 'papers';
}

/**
 * A refund that came back, or that a person closed as «will not happen» with a
 * reason, stops no truck.
 */
export function trackAllows(face: TrackFace, need: TrackNeed): boolean {
  if (trackClosed(face)) return true;
  if (need === 'agent') return face === 'agent' || face === 'papers';
  return face === 'papers';
}

/** The one name of a factory's WeChat group: found by the factory in WeChat and here alike. */
export function trackGroupName(factoryName: string): string {
  return `GSR · ${factoryName.trim()} · 退税`;
}

/** What is written INTO the group about one prixod, so the agent and the factory name it as we do. */
export function trackCargoLine(cargo: { owner: string; number: string; boxes: number }): string {
  return `${cargo.owner} · ${cargo.number} · ${cargo.boxes}箱 · 退税`;
}

/** After how many whole days in one place the morning message names a prixod. «No group» is named at once (his 1a). */
export const TRACK_WAIT_DAYS: Record<'group' | 'agent' | 'papers', number> = { group: 1, agent: 3, papers: 10 };

export function trackIsWaiting(face: TrackFace, days: number): boolean {
  if (face === 'none') return true;
  if (trackClosed(face)) return false;
  return days >= TRACK_WAIT_DAYS[face as 'group' | 'agent' | 'papers'];
}

export const TRACK_REASON_MIN = 3;
export const TRACK_NAME_MAX = 80;
