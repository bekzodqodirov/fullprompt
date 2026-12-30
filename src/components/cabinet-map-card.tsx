'use client';

import type { ClientLabels } from '@/modules/platform/telegram/client-labels';
import type { CabinetMapPlace } from '@/modules/wms/client-cabinet/map';
import { ROAD_SKETCH } from '@/modules/wms/tracking/road-sketch';
import { snapTo, type LonLat } from './cabinet-3d/track';

/**
 * The door to the map, at the top of the cargo (the owner, 2026-12-30:
 * «kartani znachokini kozga tashlanadgan qilib ber»): the region from space,
 * this client's own road on it, and our lorry where it is.
 *
 * One SVG, so the picture and the line over it are cropped together on every
 * width of phone.
 */
/** The corners of `/sat/v1/card.webp`. */
const CARD = { west: 60, east: 126, north: 50, south: 14, width: 1120, height: 611 };
const x = (lon: number) => ((lon - CARD.west) / (CARD.east - CARD.west)) * CARD.width;
const y = (lat: number) => ((CARD.north - lat) / (CARD.north - CARD.south)) * CARD.height;
const path = (line: LonLat[]) =>
  line.map(([lon, lat], i) => `${i ? 'L' : 'M'}${x(lon).toFixed(1)} ${y(lat).toFixed(1)}`).join('');

export function CabinetMapCard({
  places,
  t,
  onOpen,
}: {
  places: CabinetMapPlace[];
  t: ClientLabels;
  onOpen: () => void;
}) {
  const truck =
    places.find((p) => p.kind === 'truck' && p.track) ?? places.find((p) => p.kind === 'truck');
  const roads = truck?.track;
  const now: LonLat[] = roads ? roads.now.flatMap((k) => ROAD_SKETCH[k]) : [];
  const point: LonLat | null = truck?.point ? [truck.point.x, truck.point.y] : null;
  const at = point && now.length > 1 ? snapTo(now, point) : null;
  const here: LonLat | null = at && at.offKm < 80 ? [at.lon, at.lat] : point;
  const done: LonLat[] = roads
    ? [
        ...roads.past.flatMap((k) => ROAD_SKETCH[k]),
        ...(at ? [...now.slice(0, at.i + 1), [at.lon, at.lat] as LonLat] : []),
      ]
    : [];
  const rest: LonLat[] = at ? [[at.lon, at.lat], ...now.slice(at.i + 1)] : now;
  return (
    <button type="button" className="cab-mapcard" data-testid="cab-map-open" onClick={onOpen}>
      <svg
        viewBox={`0 0 ${CARD.width} ${CARD.height}`}
        preserveAspectRatio="xMidYMin slice"
        aria-hidden="true"
      >
        <image href="/sat/v1/card.webp" width={CARD.width} height={CARD.height} />
        {rest.length > 1 && <path d={path(rest)} className="rest" />}
        {done.length > 1 && <path d={path(done)} className="done" />}
        {places
          .filter((p) => p.kind === 'warehouse' && p.point)
          .map((p) => (
            <circle key={p.key} cx={x(p.point!.x)} cy={y(p.point!.y)} r={13} />
          ))}
        {here && (
          <g transform={`translate(${x(here[0])} ${y(here[1])})`}>
            <circle className="pulse" r={46} />
            <image href="/sat/v1/fura.webp" x={-92} y={-62} width={164} height={79} />
          </g>
        )}
      </svg>
      <span className="cab-mapcard-foot">
        <span>
          <b>{t.mapCardTitle}</b>
          <small>{truck ? t.mapCardMoving : t.mapCardStored}</small>
        </span>
        <i>{t.mapCardOpen}</i>
      </span>
    </button>
  );
}
