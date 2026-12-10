'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useFormatter, useTranslations } from 'next-intl';
import { graticule, LANDMARKS, toSvg, VIEWBOX } from '@/modules/wms/tracking/map-data';
import { Icon } from '@/components/ui/icon';
import { PlaceCargo } from './place-cargo';
import { truckLabel } from './truck-label';
import { TruckName } from '@/components/truck-name';
import {
  pickupPosition,
  type PickupPosition,
  type PickupTimeline,
} from '@/modules/wms/tracking/pickup-route';

export interface MapWarehouse {
  /** The warehouses row id — what /stock's `wh` filter actually reads. */
  id: string;
  code: string;
  name: string;
  /** lon */
  x: number;
  /** lat */
  y: number;
  totalBoxes: number;
  stock: { clientCode: string; n: number }[];
}

export interface MapTruck {
  batchId: string;
  code: string;
  originCode: string;
  destCode: string;
  /** lon */
  x: number;
  /** lat */
  y: number;
  /** True when the dot is a fresh fix from the driver's phone, not the estimate. */
  live: boolean;
  fixAgeMinutes: number | null;
  fixSource: string | null;
  segKey: string;
  progress: number | null;
  overdue: boolean;
  /** Held at Horgos or Yallama — the marker's own (`TruckMarker.queue`). */
  queue: {
    post: 'khorgos' | 'yallama';
    day: number;
    givenDays: [number, number];
    typed: boolean;
    over: boolean;
    late: boolean;
  } | null;
  remainingDays: [number, number];
  dated: boolean;
  atGate: boolean;
  /** At the gate: days since the phone first put it there; null elsewhere. */
  gateDays: number | null;
  /** Standing there unloaded past the stuck days. */
  gateStuck: boolean;
  departedAt: string;
  checkpointKey: string | null;
  vehiclePlate: string | null;
  routePoints: { x: number; y: number }[];
  contents: { clientCode: string; n: number }[];
}

/**
 * A factory truck (0100). Where it is, is an ESTIMATE recomputed in the
 * browser from the same timeline the pickup card uses, so the lorry glides
 * instead of jumping once a minute; nothing on the truck reports a position.
 */
export interface MapPickup {
  id: string;
  code: string;
  /** Printed beside the code in the popup (`<TruckName>`); the lorry's label stays the bare code. */
  plate: string | null;
  destCode: string;
  factories: { name: string; x: number; y: number; collected: boolean }[];
  timeline: PickupTimeline | null;
  boxes: number;
}

type Selected =
  | { kind: 'wh'; code: string }
  | { kind: 'truck'; batchId: string }
  | { kind: 'pickup'; id: string }
  | null;

/** Every pickup's estimated position, recomputed every five seconds. */
function usePickupPositions(pickups: MapPickup[]) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!pickups.length) return;
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [pickups.length]);
  const out = new Map<string, PickupPosition>();
  for (const p of pickups) if (p.timeline) out.set(p.id, pickupPosition(p.timeline, now));
  return out;
}

// Leaflet touches `window` at import time — client-only chunk.
const LeafletCorridor = dynamic(
  () => import('./leaflet-corridor').then((m) => m.LeafletCorridor),
  {
    ssr: false,
    loading: () => <div className="h-[420px] w-full animate-pulse rounded-xl bg-brand-50 md:h-[520px]" />,
  },
);

/**
 * Corridor map. With the self-hosted OSM basemap installed → real zoomable
 * map (Leaflet); without it → the built-in schematic SVG, same data.
 *
 * Owner's round: the map fills the whole screen on request, the drawing is in
 * true proportion (map-data.ts), and a warehouse can never be mistaken for a
 * truck — they are different shapes in different colours, not two emoji.
 */
export function TrackingMap({
  warehouses,
  trucks,
  pickups = [],
  focusPickupId = null,
  clientCode = null,
  basemap,
  unplacedCount = 0,
}: {
  warehouses: MapWarehouse[];
  trucks: MapTruck[];
  pickups?: MapPickup[];
  /** `/map?zr=<id>` from a pickup card: fit the view to that trip. */
  focusPickupId?: string | null;
  /** `/map?mijoz=<code>`: the popups list only that client's lots. */
  clientCode?: string | null;
  basemap: boolean;
  /** Trucks on the road the page names under the map instead of drawing — «no trucks» would be false. */
  unplacedCount?: number;
}) {
  const t = useTranslations('map');
  const format = useFormatter();
  const [selected, setSelected] = useState<Selected>(
    focusPickupId ? { kind: 'pickup', id: focusPickupId } : null,
  );
  const positions = usePickupPositions(pickups);
  const [full, setFull] = useState(false);

  // Escape leaves fullscreen — the button is under the map's own controls
  // once it covers the screen, and a phone's back gesture is not reliable.
  useEffect(() => {
    if (!full) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFull(false);
    };
    window.addEventListener('keydown', onKey);
    // The page behind must not scroll under a fullscreen map.
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [full]);

  // The driver app reports every 2-3 hours, so a raw minute count reads as
  // "185 daqiqa oldin" — switch to hours once that is the honest unit.
  const ago = (minutes: number) =>
    minutes < 90 ? t('agoMin', { n: minutes }) : t('agoHour', { n: Math.round(minutes / 60) });

  // A held queue in his 5a words — the board's and the card's sentence
  // (`truckRoadWords`), from the marker's own days.
  const queueLine = (q: NonNullable<MapTruck['queue']>) => {
    const day = (d: number) => format.number(d, { maximumFractionDigits: 2 });
    const given = day(q.givenDays[0]) === day(q.givenDays[1]) ? day(q.givenDays[1]) : `${day(q.givenDays[0])}–${day(q.givenDays[1])}`;
    // Literal keys: one built from a value escapes the i18n tripwire (#163).
    const post = q.post === 'khorgos' ? t('queuePost.khorgos') : t('queuePost.yallama');
    const params = { post, n: q.day, given };
    if (q.late) return q.typed ? t('queueLate', params) : t('queueLateUsual', params);
    if (q.over) return q.typed ? t('queueOver', params) : t('queueOverUsual', params);
    return t('queueDay', params);
  };

  const selWh = selected?.kind === 'wh' ? warehouses.find((w) => w.code === selected.code) : null;
  const selTruck =
    selected?.kind === 'truck' ? trucks.find((tr) => tr.batchId === selected.batchId) : null;
  const selPickup = selected?.kind === 'pickup' ? pickups.find((p) => p.id === selected.id) : null;
  const selPickupAt = selPickup ? positions.get(selPickup.id) : undefined;

  const canvas = (
    <div className="relative h-full w-full">
      {basemap ? (
        <LeafletCorridor
          warehouses={warehouses}
          trucks={trucks}
          pickups={pickups}
          positions={positions}
          focusPickupId={focusPickupId}
          onSelect={setSelected}
          full={full}
        />
      ) : (
        <div className="h-full w-full overflow-auto">
          <SvgCorridor
            warehouses={warehouses}
            trucks={trucks}
            pickups={pickups}
            positions={positions}
            onSelect={setSelected}
            label={t('title')}
            full={full}
          />
        </div>
      )}

      <button
        type="button"
        data-testid="map-fullscreen"
        aria-label={full ? t('exitFull') : t('goFull')}
        onClick={() => setFull((value) => !value)}
        className="absolute right-2 top-2 z-[500] flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface-raised text-ink-700 shadow-card"
      >
        <Icon name={full ? 'x' : 'maximize'} className="h-5 w-5" />
      </button>

      {/* The tapped thing answers WHERE IT WAS TAPPED (owner, item 12:
          "mapni ichida ko'rinsa yaxshi bo'lar edi, bosgan joyni o'zida") —
          one overlay panel inside the canvas, both renderers, fullscreen
          included, instead of cards below the map that fullscreen covered. */}
      {selWh && (
        <div
          data-testid="map-popup"
          className="absolute left-2 top-2 z-[600] max-h-[80%] w-80 max-w-[90%] space-y-1.5 overflow-y-auto rounded-xl border border-line bg-surface-raised p-3 shadow-pop"
        >
          <div className="flex items-baseline gap-2">
            <h2 className="min-w-0 flex-1 truncate text-base font-bold">
              <span className="mr-1.5 inline-block h-3 w-3 rounded-[3px] bg-brand-700 align-middle" />
              <span className="font-mono">{selWh.code}</span> — {selWh.name}
            </h2>
            <span className="num shrink-0 text-sm font-semibold">{selWh.totalBoxes} 📦</span>
            <button
              type="button"
              className="flex h-8 w-8 shrink-0 items-center justify-center"
              aria-label="close"
              onClick={() => setSelected(null)}
            >
              ✕
            </button>
          </div>
          {selWh.stock.length === 0 && <p className="text-sm text-ink-500">{t('emptyWh')}</p>}
          <div className="flex flex-wrap gap-1.5">
            {selWh.stock.map((s) => (
              <span
                key={s.clientCode}
                className="rounded-lg bg-brand-50 px-2 py-1 font-mono text-xs font-bold text-brand-700"
              >
                {s.clientCode} · {s.n}
              </span>
            ))}
          </div>
          <PlaceCargo key={selWh.id} place={{ wh: selWh.id }} clientCode={clientCode} />
          {/* `wh` + the row id: /stock reads no other spelling — the old
              `?warehouse=<code>` was silently ignored and opened the whole
              book (round 100, the owner's item 9c). */}
          <Link
            href={`/stock?wh=${selWh.id}`}
            className="text-sm font-semibold text-brand-700 underline"
          >
            {t('openStock')} →
          </Link>
        </div>
      )}

      {selTruck && (
        <div
          data-testid="map-popup"
          className="absolute left-2 top-2 z-[600] max-h-[80%] w-80 max-w-[90%] space-y-1.5 overflow-y-auto rounded-xl border border-line bg-surface-raised p-3 shadow-pop"
        >
          <div className="flex items-baseline gap-2">
            <h2 className="text-base font-bold">
              <span className="mr-1.5 inline-block h-3 w-3 rounded-full bg-warn align-middle" />
              <span className="font-mono">{selTruck.code}</span>
            </h2>
            <span className="font-mono text-xs font-semibold">
              {selTruck.originCode} → {selTruck.destCode}
            </span>
            {selTruck.vehiclePlate && (
              <span className="font-mono text-xs">{selTruck.vehiclePlate}</span>
            )}
            <button
              type="button"
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center"
              aria-label="close"
              onClick={() => setSelected(null)}
            >
              ✕
            </button>
          </div>
          <p className="text-xs font-semibold">
            {selTruck.live
              ? `🟢 ${t('liveFix', { ago: ago(selTruck.fixAgeMinutes ?? 0) })}`
              : `🟡 ${t('estimated')}${selTruck.fixAgeMinutes !== null ? ` · ${t('lastFix', { ago: ago(selTruck.fixAgeMinutes) })}` : ''}`}
          </p>
          <p
            className={`text-xs font-semibold ${selTruck.overdue || selTruck.gateStuck ? 'text-bad' : selTruck.queue?.over ? 'text-warn' : ''}`}
          >
            📍 {selTruck.atGate ? t('atGate') : t(`seg_${selTruck.segKey}`)}
            {/* A truck drawn at its phone's fix with NO schedule behind it
                (an unmapped pair, or since round B a generic one) has no
                date and no % — «~0–0 kun» and an empty bar are inventions —
                and a truck pinned in Uzbekistan has no date in the
                customer's cabinet, so none here (`dated`, O15): the bot's
                and the cabinet map's rule. */}
            {selTruck.atGate && selTruck.gateDays !== null
              ? ` · ${t('atGateDays', { n: selTruck.gateDays })}${selTruck.gateStuck ? ` — ${t('atGateStuck')}` : ''}`
              : selTruck.queue
                ? ` · ${queueLine(selTruck.queue)}${selTruck.dated ? ` · ${t('eta', { min: selTruck.remainingDays[0], max: selTruck.remainingDays[1] })}` : ''}`
              : selTruck.overdue
                ? ` — ${t('overdue')}`
                : selTruck.dated
                ? ` · ${t('eta', { min: selTruck.remainingDays[0], max: selTruck.remainingDays[1] })}`
                : ''}
          </p>
          {selTruck.progress !== null && (
            <div className="h-2 overflow-hidden rounded bg-surface-sunken">
              <div
                className="h-full rounded bg-brand-600"
                style={{ width: `${Math.round(selTruck.progress * 100)}%` }}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {selTruck.contents.map((c) => (
              <span
                key={c.clientCode}
                className="rounded-lg bg-warn/10 px-2 py-1 font-mono text-xs font-bold text-warn"
              >
                {c.clientCode} · {c.n}
              </span>
            ))}
          </div>
          <PlaceCargo key={selTruck.batchId} place={{ batch: selTruck.batchId }} clientCode={clientCode} />
          <Link
            href={`/batches/${selTruck.batchId}`}
            className="text-sm font-semibold text-brand-700 underline"
          >
            {t('openBatch')} →
          </Link>
        </div>
      )}

      {selPickup && (
        <div
          data-testid="map-popup"
          className="absolute left-2 top-2 z-[600] max-h-[80%] w-80 max-w-[90%] space-y-1.5 overflow-y-auto rounded-xl border border-line bg-surface-raised p-3 shadow-pop"
        >
          <div className="flex items-baseline gap-2">
            <h2 className="text-base font-bold">
              <span className="mr-1.5 inline-block h-3 w-3 rotate-45 bg-violet-600 align-middle" />
              <TruckName code={selPickup.code} plate={selPickup.plate} className="font-mono" />
            </h2>
            <span className="font-mono text-xs font-semibold">→ {selPickup.destCode}</span>
            <span className="text-xs">{selPickup.boxes} 📦</span>
            <button
              type="button"
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center"
              aria-label="close"
              onClick={() => setSelected(null)}
            >
              ✕
            </button>
          </div>
          <p className="text-xs font-semibold">
            🟡 {t('estimated')} · {t(`pickupPhase_${selPickupAt?.phase ?? 'waiting'}`)}
          </p>
          <ul className="text-xs">
            {selPickup.factories.map((f, i) => (
              <li key={i}>
                {f.collected ? '✓' : '·'} {f.name}
              </li>
            ))}
          </ul>
          <Link href={`/zavod/${selPickup.id}`} className="text-sm font-semibold text-brand-700 underline">
            {t('openPickup')} →
          </Link>
        </div>
      )}

      {/* Which mark is which — the owner could not tell a warehouse from a
          truck at a glance, so the key says it in the same shapes. */}
      <div
        data-testid="map-legend"
        className="pointer-events-none absolute bottom-2 left-2 z-[500] flex gap-2 rounded-xl border border-line bg-surface-raised/90 px-2.5 py-1.5 text-xs font-semibold shadow-card backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-[3px] bg-brand-700" />
          {t('legendWarehouse')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full bg-warn" />
          {t('legendTruck')}
        </span>
        {pickups.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rotate-45 bg-violet-600" />
            {t('legendPickup')}
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {full ? (
        <div className="fixed inset-0 z-50 bg-surface">{canvas}</div>
      ) : (
        <div className="card h-[420px] overflow-hidden !p-0 md:h-[560px]">{canvas}</div>
      )}
      {!basemap && !full && <p className="text-[11px] text-ink-400">{t('basemapMissing')}</p>}

      {trucks.length === 0 && unplacedCount === 0 && !full && <p className="text-sm text-ink-500">{t('noTrucks')}</p>}
    </div>
  );
}

/**
 * Fallback schematic drawing (no basemap file yet).
 *
 * Marks are SVG, not emoji: a warehouse is a blue rounded SQUARE and a truck
 * an amber CIRCLE, so the two can be told apart at a glance and at any size —
 * 🏭 and 🚛 were two similar-looking blobs, and on the Chinese phones in the
 * warehouses they were sometimes empty boxes (DECISIONS #137).
 */
function SvgCorridor({
  warehouses,
  trucks,
  pickups,
  positions,
  onSelect,
  label,
  full,
}: {
  warehouses: MapWarehouse[];
  trucks: MapTruck[];
  pickups: MapPickup[];
  positions: Map<string, PickupPosition>;
  onSelect: (sel: Exclude<Selected, null>) => void;
  label: string;
  full: boolean;
}) {
  const grid = graticule();
  return (
    <svg
      viewBox={`0 0 ${VIEWBOX.w} ${VIEWBOX.h}`}
      className={full ? 'h-full w-full' : 'h-full w-full min-w-[720px]'}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label}
    >
      <rect width={VIEWBOX.w} height={VIEWBOX.h} className="fill-brand-50" />

      {/* The projection, drawn. Every 10° of longitude is the same width and
          in true ratio to every 5° of latitude. */}
      {grid.meridians.map((line) => (
        <g key={`m-${line.label}`}>
          <line {...lineProps(line)} className="stroke-line-strong" strokeWidth={1} opacity={0.5} />
          <text x={line.lx} y={line.ly} fontSize={11} className="fill-ink-400">
            {line.label}
          </text>
        </g>
      ))}
      {grid.parallels.map((line) => (
        <g key={`p-${line.label}`}>
          <line {...lineProps(line)} className="stroke-line-strong" strokeWidth={1} opacity={0.5} />
          <text x={line.lx} y={line.ly} fontSize={11} className="fill-ink-400">
            {line.label}
          </text>
        </g>
      ))}

      {trucks.map((tr) => (
        <polyline
          key={`route-${tr.batchId}`}
          points={tr.routePoints
            .map((p) => {
              const s = toSvg(p);
              return `${s.x},${s.y}`;
            })
            .join(' ')}
          fill="none"
          // brand-500, because there is no brand-400: the scale is
          // 50/100/200/500/600/700/800, and the missing shade left this
          // polyline with no stroke at all — the route line never drew.
          className="stroke-brand-500"
          strokeWidth={3}
          strokeDasharray="8 6"
          strokeLinecap="round"
        />
      ))}

      {/* Factory trucks (0100): the road behind them solid, the road ahead
          dashed, the factories as violet diamonds — a third shape, so none
          of the three marks can be mistaken for another (#137). */}
      {pickups.map((p) => {
        const line = (pts: [number, number][]) =>
          pts
            .map(([x, y]) => {
              const s = toSvg({ x, y });
              return `${s.x},${s.y}`;
            })
            .join(' ');
        return (
          <g key={`pickup-route-${p.id}`}>
            {(p.timeline?.done ?? []).map((pts, i) => (
              <polyline key={`d${i}`} points={line(pts)} fill="none" stroke="#7c3aed" strokeWidth={3} strokeLinecap="round" />
            ))}
            {(p.timeline?.hops ?? []).map((hop, i) => (
              <polyline key={`h${i}`} points={line(hop.points)} fill="none" stroke="#7c3aed" strokeWidth={2.5} strokeDasharray="6 5" opacity={0.8} />
            ))}
            {p.factories.map((f, i) => {
              const s = toSvg({ x: f.x, y: f.y });
              return (
                <rect
                  key={i}
                  x={s.x - 6}
                  y={s.y - 6}
                  width={12}
                  height={12}
                  transform={`rotate(45 ${s.x} ${s.y})`}
                  fill={f.collected ? '#7c3aed' : '#fff'}
                  stroke="#7c3aed"
                  strokeWidth={2.5}
                />
              );
            })}
          </g>
        );
      })}

      {LANDMARKS.map((lm) => {
        const s = toSvg(lm.p);
        return (
          <g key={lm.name}>
            <circle cx={s.x} cy={s.y} r={3} className="fill-ink-400" />
            <text x={s.x + 6} y={s.y + 4} fontSize={12} className="fill-ink-500">
              {lm.name}
            </text>
          </g>
        );
      })}

      {warehouses.map((w) => {
        const s = toSvg({ x: w.x, y: w.y });
        return (
          <g
            key={w.code}
            className="cursor-pointer"
            data-testid="map-warehouse"
            onClick={() => onSelect({ kind: 'wh', code: w.code })}
          >
            <rect
              x={s.x - 11}
              y={s.y - 11}
              width={22}
              height={22}
              rx={5}
              className="fill-brand-700"
              stroke="#fff"
              strokeWidth={2}
            />
            {/* A roof line — enough to read as a building at 22 px. */}
            <path
              d={`M ${s.x - 6} ${s.y + 4} L ${s.x - 6} ${s.y - 3} L ${s.x} ${s.y - 7} L ${s.x + 6} ${s.y - 3} L ${s.x + 6} ${s.y + 4} Z`}
              fill="#fff"
              opacity={0.9}
            />
            <text
              x={s.x}
              y={s.y + 26}
              fontSize={13}
              fontWeight={800}
              textAnchor="middle"
              className="fill-brand-800"
              stroke="#fff"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {w.code}
            </text>
            {w.totalBoxes > 0 && (
              <>
                {/* On the square's CORNER, not floating beside it (round
                    109's complaint, the same one the Leaflet badge had). */}
                <circle cx={s.x + 10} cy={s.y - 10} r={8.5} className="fill-brand-800" stroke="#fff" strokeWidth={1.5} />
                <text
                  x={s.x + 10}
                  y={s.y - 6.5}
                  fontSize={10}
                  fontWeight={700}
                  textAnchor="middle"
                  fill="#fff"
                >
                  {w.totalBoxes}
                </text>
              </>
            )}
          </g>
        );
      })}

      {trucks.map((tr) => {
        const s = toSvg({ x: tr.x, y: tr.y });
        return (
          <g
            key={tr.batchId}
            className="cursor-pointer"
            data-testid="map-truck"
            onClick={() => onSelect({ kind: 'truck', batchId: tr.batchId })}
          >
            <circle cx={s.x} cy={s.y} r={13} className={tr.overdue || tr.gateStuck ? 'fill-bad' : 'fill-warn'} opacity={0.25}>
              <animate attributeName="r" values="12;18;12" dur="2.2s" repeatCount="indefinite" />
            </circle>
            {/* The SAME lorry the Leaflet marker draws — one shape, both
                renderers, because which one a person sees depends on the
                SERVER (the basemap file), not on anything they chose. Drawn
                in local coordinates and translated, so the two SVGs can be
                compared line by line. Left-facing: China → Uzbekistan is
                right-to-left on every screen here. */}
            <g transform={`translate(${s.x - 19} ${s.y - 14})`}>
              <path
                d="M35 5 H17 V11 H12 L6 17 V22 H35 Z"
                className={tr.overdue || tr.gateStuck ? 'fill-bad' : 'fill-warn'}
                stroke="#fff"
                strokeWidth={3}
                paintOrder="stroke"
                strokeLinejoin="round"
              />
              <circle cx={13} cy={22} r={3.6} fill="#1f2937" stroke="#fff" strokeWidth={1.6} />
              <circle cx={29} cy={22} r={3.6} fill="#1f2937" stroke="#fff" strokeWidth={1.6} />
            </g>
            <text
              x={s.x}
              y={s.y - 17}
              fontSize={12}
              fontWeight={800}
              textAnchor="middle"
              className={tr.overdue || tr.gateStuck ? 'fill-bad' : 'fill-warn'}
              stroke="#fff"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {truckLabel(tr)}
            </text>
          </g>
        );
      })}

      {pickups.map((p) => {
        const at = positions.get(p.id);
        return at ? (
          <SvgPickupLorry key={`lorry-${p.id}`} p={p} at={at} onSelect={() => onSelect({ kind: 'pickup', id: p.id })} />
        ) : null;
      })}
    </svg>
  );
}

/** The pickup lorry — the corridor truck's silhouette in the pickup's violet. */
function SvgPickupLorry({ p, at, onSelect }: { p: MapPickup; at: PickupPosition; onSelect: () => void }) {
  const s = toSvg({ x: at.point[0], y: at.point[1] });
  return (
    <g className="cursor-pointer" data-testid="map-pickup" onClick={onSelect}>
      <g transform={`translate(${s.x - 19} ${s.y - 14})`}>
        <path d="M35 5 H17 V11 H12 L6 17 V22 H35 Z" fill="#7c3aed" stroke="#fff" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round" />
        <circle cx={13} cy={22} r={3.6} fill="#1f2937" stroke="#fff" strokeWidth={1.6} />
        <circle cx={29} cy={22} r={3.6} fill="#1f2937" stroke="#fff" strokeWidth={1.6} />
      </g>
      <text x={s.x} y={s.y - 17} fontSize={12} fontWeight={800} textAnchor="middle" fill="#6d28d9" stroke="#fff" strokeWidth={3} paintOrder="stroke">
        {p.code}
      </text>
    </g>
  );
}

const lineProps = (line: { x1: number; y1: number; x2: number; y2: number }) => ({
  x1: line.x1,
  y1: line.y1,
  x2: line.x2,
  y2: line.y2,
});
