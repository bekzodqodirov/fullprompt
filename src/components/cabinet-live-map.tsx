'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  boxWord,
  CLIENT_LOCALES,
  fillLabel,
  type ClientLabels,
  type ClientLocale,
} from '@/modules/platform/telegram/client-labels';
import { groupDigits } from '@/modules/platform/telegram/format';
import type { CabinetMapLot, CabinetMapPlace } from '@/modules/wms/client-cabinet/map';
import { SAT, pictureOf, type SignedLoad } from './cabinet-3d/base';
import type { LiveMap, Stop } from './cabinet-3d/live-map';
import { heroFirst } from './cabinet-3d/pack';
import { trackOf, unpackRoad, type PackedRoad, type Roads, type Track } from './cabinet-3d/track';

/**
 * The live map's screen: the scene (`cabinet-3d/live-map.ts`, fetched only when
 * somebody opens it), the four stops of its zoom, and the same list of places
 * the flat map carries. Whatever goes wrong with the 3D — an old phone, a lost
 * graphics context, a failed download — it hands over to that flat map.
 */
const STOPS: Stop[] = ['all', 'truck', 'in', 'box'];
const HELP_SEEN = 'gsr-map-help';

const remembered = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A phone that keeps nothing is shown the guide again.
  }
};

/** Whether this phone can be asked at all. */
export function canDraw3d(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    const memory = (navigator as { deviceMemory?: number }).deviceMemory;
    return !!gl && (memory === undefined || memory > 2);
  } catch {
    return false;
  }
}

function pinHtml(p: CabinetMapPlace, on: boolean): string {
  const n = `<span class="cab3-n">${p.boxes}</span>`;
  // Our own lorry (the owner: «mashina ikonkasini ozgartiraylik gsr furasi bolib korinsin»).
  if (p.kind === 'truck') {
    return `<span class="cab3-pin${on ? ' on' : ''}"><img src="${SAT}fura.webp" width="76" height="37" alt="">${n}</span>`;
  }
  return `<span class="cab3-pin${on ? ' on' : ''}"><svg width="30" height="30" viewBox="0 0 26 26"><rect x="1" y="1" width="24" height="24" rx="6" fill="#1d4ed8" stroke="#fff" stroke-width="2"/><path d="M7 18V11l6-4 6 4v7z" fill="#fff"/></svg>${n}</span>`;
}

const json = async <T,>(name: string): Promise<T> => {
  const res = await fetch(`${SAT}${name}.json`);
  if (!res.ok) throw new Error(`${res.status} for ${name}`);
  return (await res.json()) as T;
};

export function CabinetLiveMap({
  places,
  codes,
  t,
  locale,
  goodsName,
  initData,
  onPlain,
}: {
  places: CabinetMapPlace[];
  /** The client code printed on a lot's cartons. */
  codes: Map<string, string>;
  t: ClientLabels;
  locale: string | null;
  goodsName: (lot: CabinetMapLot) => string;
  initData: string;
  /** Leave for the flat map; `for good` when the person asked for it. */
  onPlain: (asked: boolean) => void;
}) {
  const firstTruck =
    places.find((p) => p.kind === 'truck' && p.track && p.point) ??
    places.find((p) => p.kind === 'truck');
  const [picked, setPicked] = useState<string | null>((firstTruck ?? places[0])?.key ?? null);
  const [subject, setSubject] = useState<string | null>(firstTruck?.key ?? null);
  const [track, setTrack] = useState<Track | null>(null);
  const [stage, setStage] = useState<Stop>('all');
  const [deepest, setDeepest] = useState<Stop>('all');
  const [note, setNote] = useState<'open' | 'near' | 'far' | null>('open');
  const [help, setHelp] = useState(false);
  const [list, setList] = useState(false);
  const host = useRef<HTMLDivElement | null>(null);
  const scene = useRef<LiveMap | null>(null);
  const tour = useRef<number>(0);
  const lang: ClientLocale = CLIENT_LOCALES.find((l) => l === locale) ?? 'ru';
  const count = (n: number) => `${groupDigits(n)} ${boxWord(n, locale)}`;

  const truck = places.find((p) => p.key === subject) ?? null;
  const lots = useMemo(
    () =>
      [...(truck?.lots ?? [])].sort((a, b) =>
        heroFirst({ n: a.boxes, cm: a.boxCm }, { n: b.boxes, cm: b.boxCm }),
      ),
    [truck],
  );

  // The scene is built once per truck; what changes under it is read through here.
  const live = useRef({ places, codes, t, goodsName, onPlain });
  useEffect(() => {
    live.current = { places, codes, t, goodsName, onPlain };
  });

  const stopTour = () => {
    window.clearTimeout(tour.current);
    tour.current = 0;
  };
  // «No close-up here» stays until the map is touched: on a timer it ran out
  // unread behind the first-time guide.
  const noteRead = () => setNote((n) => (n === 'far' ? null : n));
  const closeHelp = () => {
    setHelp(false);
    remember(HELP_SEEN, '1');
  };

  useEffect(() => {
    let gone = false;
    let built: LiveMap | null = null;
    const now = live.current;
    const signed: SignedLoad = async (path) => {
      const res = await fetch(path, { headers: { 'x-telegram-init-data': initData } });
      if (!res.ok) throw new Error(`${res.status} for ${path}`);
      return res.blob();
    };
    const about = now.places.find((p) => p.key === subject) ?? null;
    void (async () => {
      const [{ buildLiveMap }, roads, borders] = await Promise.all([
        import('./cabinet-3d/live-map'),
        json<Roads>('roads'),
        json<number[][][]>('borders'),
      ]);
      if (gone || !host.current) return;
      const found = about ? trackOf(about, roads) : null;
      setTrack(found);
      const map = await buildLiveMap(host.current, {
        pins: now.places.map((p) => ({
          key: p.key,
          kind: p.kind,
          point: p.point && { lon: p.point.x, lat: p.point.y },
          html: pinHtml(p, p.key === subject),
          label: `${p.kind === 'truck' ? now.t.mapTruck : now.t.mapWarehouse} · ${p.name}`,
        })),
        truckKey: about?.key ?? null,
        track: found,
        moving: about?.track?.moving ?? false,
        borders,
        locale: lang,
        words: {
          title: now.t.mapTitle,
          mine: fillLabel(now.t.mapMine, { n: count(about?.boxes ?? 0) }),
          cm: now.t.unitCm,
          north: now.t.mapNorth,
        },
        signed,
        road: async () => unpackRoad(await json<PackedRoad>(`road/${found!.spot!.road}`)),
        lots: () =>
          Promise.all(
            (about?.lots ?? []).map(async (l) => ({
              id: l.lotId,
              n: l.boxes,
              cm: l.boxCm,
              m3: l.m3,
              label: {
                code: now.codes.get(l.lotId) ?? '',
                letter: l.letter ?? '',
                route: about!.name,
              },
              photo: await signed(`/api/cabinet/photo/${l.lotId}?i=0`)
                .then(pictureOf)
                .catch(() => null),
            })),
          ),
        sizeOf: (id) => about?.lots.find((l) => l.lotId === id)?.boxCm ?? null,
        cb: {
          pick: (key) => choose(key),
          stage: (s) => {
            setStage(s);
            setDeepest((d) => (STOPS.indexOf(s) > STOPS.indexOf(d) ? s : d));
          },
          load: setNote,
          zoomed: () => {
            closeHelp();
            stopTour();
            noteRead();
          },
          touch: () => {
            stopTour();
            noteRead();
          },
          broke: () => live.current.onPlain(false),
        },
      });
      if (gone) return map.destroy();
      built = map;
      scene.current = map;
      (host.current as HTMLDivElement & { liveMap?: LiveMap }).liveMap = map;
      setNote((n) => (n === 'open' ? null : n));
      if (!remembered(HELP_SEEN)) setTimeout(() => !gone && setHelp(true), 1800);
    })().catch((err: unknown) => {
      console.warn('[cabinet-3d]', err);
      if (!gone) live.current.onPlain(false);
    });
    return () => {
      gone = true;
      stopTour();
      scene.current = null;
      built?.destroy();
    };
    // Rebuilt for another truck, never for a repaint of this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject, initData, lang]);

  useEffect(() => {
    for (const p of places) scene.current?.html(p.key, pinHtml(p, p.key === picked));
  }, [picked, places]);

  function choose(key: string) {
    setPicked(key);
    setList(false);
    closeHelp();
    stopTour();
    const p = live.current.places.find((q) => q.key === key);
    // Another truck has its own road and its own ground.
    if (p?.kind === 'truck' && p.track && p.point && key !== subject) {
      setNote('open');
      setStage('all');
      setSubject(key);
    } else scene.current?.flyTo(key);
  }

  const inside = !!track?.spot;
  const go = (s: Stop) => {
    closeHelp();
    stopTour();
    if (s !== 'all' && truck) setPicked(truck.key);
    scene.current?.go(s);
  };

  /** Drives the whole zoom once: each leg starts when the one before has arrived, however slow the phone. */
  const showMe = () => {
    closeHelp();
    stopTour();
    if (truck) setPicked(truck.key);
    const legs: { to: Stop; stay: number }[] = [
      { to: 'truck', stay: 3200 },
      { to: 'in', stay: 4200 },
      { to: 'box', stay: 3200 },
      { to: 'all', stay: 0 },
    ];
    let i = 0;
    scene.current?.go('truck');
    const watch = () => {
      const map = scene.current;
      if (!map) return;
      if (map.busy()) {
        tour.current = window.setTimeout(watch, 250);
        return;
      }
      const wait = legs[i]!.stay;
      i += 1;
      if (i >= legs.length) return;
      tour.current = window.setTimeout(() => {
        scene.current?.go(legs[i]!.to);
        tour.current = window.setTimeout(watch, 300);
      }, wait);
    };
    tour.current = window.setTimeout(watch, 300);
  };

  const place = places.find((p) => p.key === picked) ?? places[0];
  const hero = lots[0];
  const mouse = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
  const names: Record<Stop, string> = {
    all: t.mapStopAll,
    truck: t.mapStopTruck,
    in: t.mapStopIn,
    box: t.mapStopBox,
  };

  let title = '';
  let line: ReactNode = null;
  if (place) {
    const sums = `${count(place.boxes)} · ${groupDigits(place.kg)} ${t.kg} · ${groupDigits(place.m3)} ${t.m3}`;
    title = `${place.kind === 'truck' ? t.mapTruck : t.mapWarehouse} · ${place.name}`;
    line = sums;
    if (place.key === subject && stage === 'box' && hero) {
      title = `${hero.letter ? `${hero.letter} · ` : ''}${goodsName(hero)}`;
      line = hero.boxCm
        ? `${hero.boxCm.join(' × ')} ${t.unitCm} · ${count(hero.boxes)}`
        : count(hero.boxes);
    } else if (place.key === subject && stage !== 'in') {
      const far = [
        track?.doneKm != null && fillLabel(t.mapDone, { n: groupDigits(track.doneKm) }),
        track?.leftKm != null && fillLabel(t.mapLeft, { n: groupDigits(track.leftKm) }),
      ].filter(Boolean);
      if (far.length) line = `${place.live ? '' : '~ '}${far.join(' · ')}`;
    }
  }

  let hint: ReactNode = null;
  if (note === 'open') hint = t.mapLoading;
  else if (note === 'near') hint = t.mapLoadingNear;
  else if (note === 'far') hint = t.mapNoNear;
  else if (stage === 'truck' && deepest === 'truck') hint = t.mapNextIn;
  else if (stage === 'in') {
    hint = (
      <>
        {deepest === 'in' && <span>{t.mapNextBox}</span>}
        <small>{t.mapPlaceApprox}</small>
      </>
    );
  }

  return (
    <div
      className="cab-map"
      data-testid="cab-live-map"
      data-stage={stage}
      data-ready={note === null}
    >
      <div ref={host} className="cab3-host">
        {hint && !help && (
          <div className="cab3-hint" role="status">
            {hint}
          </div>
        )}
        <div className="cab3-zoom">
          <button type="button" aria-label={t.mapZoomIn} onClick={() => scene.current?.step(-1)}>
            +
          </button>
          <button type="button" aria-label={t.mapZoomOut} onClick={() => scene.current?.step(1)}>
            −
          </button>
          {inside && (
            <button
              type="button"
              aria-label={t.mapHelp}
              onClick={() => {
                stopTour();
                setHelp(true);
              }}
            >
              ?
            </button>
          )}
        </div>
        <a
          className="cab3-source"
          href="https://esa-worldcover.org"
          target="_blank"
          rel="noreferrer"
        >
          {t.mapSource}
        </a>
        {help && inside && (
          <div
            className="cab3-help"
            role="dialog"
            aria-label={t.mapHelp}
            data-testid="cab-map-help"
          >
            <div>
              {mouse ? (
                <svg viewBox="0 0 120 92" aria-hidden="true">
                  <rect x="38" y="8" width="44" height="74" rx="22" />
                  <path className="wheel" d="M60 22v14" />
                </svg>
              ) : (
                <svg viewBox="0 0 120 92" aria-hidden="true">
                  <g className="finger-a">
                    <circle cx="50" cy="46" r="11" />
                    <path d="M41 55l-8 8m0-9v9h9" />
                  </g>
                  <g className="finger-b">
                    <circle cx="70" cy="46" r="11" />
                    <path d="M79 37l8-8m0 9v-9h-9" />
                  </g>
                </svg>
              )}
              <b>{mouse ? t.mapHelpWheel : t.mapHelpTouch}</b>
              <span>{t.mapHelpText}</span>
              <p>
                <button type="button" className="main" onClick={showMe}>
                  {t.mapHelpShow}
                </button>
                <button type="button" onClick={closeHelp}>
                  {t.mapHelpOk}
                </button>
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="cab3-panel" data-testid="cab-map-sheet">
        {inside && (
          <div className="cab-tabs" role="group">
            {STOPS.map((s) => (
              <button
                key={s}
                type="button"
                className="cab-tab"
                data-testid={`cab-map-stop-${s}`}
                aria-pressed={stage === s}
                onClick={() => go(s)}
              >
                {names[s]}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className="cab3-sum"
          data-testid="cab-map-more"
          aria-expanded={list}
          onClick={() => setList(!list)}
        >
          <span>
            <b>{title}</b>
            <small>{line}</small>
          </span>
          <i aria-hidden="true">{list ? '▾' : '▴'}</i>
        </button>
        {list && (
          <>
            <ul className="cab-map-places">
              {places.map((p) => (
                <li key={p.key}>
                  <button
                    type="button"
                    className={`cab-map-place${p.key === picked ? ' on' : ''}`}
                    data-testid={`cab-map-${p.kind}`}
                    onClick={() => choose(p.key)}
                  >
                    <span className="cab-map-place-icon" aria-hidden="true">
                      {p.kind === 'truck' ? <FuraIcon /> : '🏭'}
                    </span>
                    <span className="cab-map-place-body">
                      <b>
                        {p.kind === 'truck' ? t.mapTruck : t.mapWarehouse} · {p.name}
                      </b>
                      <span className="cab-map-place-sum">
                        {count(p.boxes)} · {groupDigits(p.kg)} {t.kg} · {groupDigits(p.m3)} {t.m3}
                      </span>
                      {p.kind === 'truck' && p.point && (
                        <span className="cab-map-place-sum">
                          {p.live ? t.mapLive : t.mapEstimated}
                          {p.remainingDays &&
                            ` · ${fillLabel(t.mapDays, { a: String(p.remainingDays[0]), b: String(p.remainingDays[1]) })}`}
                        </span>
                      )}
                      {!p.point && <span className="cab-map-place-sum">⚠ {t.mapNoPoint}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="cab3-plain" onClick={() => onPlain(true)}>
              {t.mapPlain}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Our lorry from the side, for a line of text. */
export function FuraIcon({ width = 44 }: { width?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a 4 KB sprite, nothing for the optimiser to do
    <img
      src={`${SAT}fura-side.webp`}
      width={width}
      height={Math.round((width * 55) / 180)}
      alt=""
    />
  );
}
