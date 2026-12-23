import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { truckRoadWords } from '@/components/truck-road';
import type { BoardTrip, BoardTruck } from '@/modules/wms/batches/board';
import { boardDay, boardRange, cargoLineOf, measureLine, telOf, type RoadBand } from '@/modules/wms/batches/board-view';
import { pinLabel } from '@/modules/wms/tracking/map-data';
import type { RoadZone } from '@/modules/wms/tracking/place';
import { CheckpointButtons } from './[id]/mashina/checkpoint-buttons';

/**
 * The batch board's two cards (docs/PARTIYA-DOSKASI.md §3): a truck and a
 * factory trip. Each is a plain block holding ONE link (text only) and, for
 * a truck, the ⋯ fold beside it — interactive content is never inside a link
 * (a button in an anchor is a tap that does two things).
 *
 * The fold is a native `<details name="board-menu">`: one open at a time,
 * no script, and the card simply grows. Its summary sits in the card's
 * top-right corner, so the link keeps the room it needs (`pr-10`).
 */

/**
 * The road bar's places, in road order on the dashboard's ordinal ramp —
 * light to dark the way a truck goes, and redefined for dark mode by the
 * ramp itself. A literal map: a class built at runtime does not exist
 * (Tailwind compiles what it can read).
 */
export const ZONE_BAR: Record<RoadZone, string> = {
  cn: 'bg-viz-ord1',
  border: 'bg-viz-ord2',
  transit: 'bg-viz-ord3',
  uz: 'bg-viz-ord4',
};

const m3Of = (m3: number) => Math.round(m3 * 100) / 100;

/**
 * The truck's road, coloured by its places BY DISTANCE (4a) — the same
 * length the % is a share of — full colour behind the truck, faded ahead.
 * A queue has no length, so it is a gap at its post. Decoration only
 * (`aria-hidden`): the place, the % and the date are printed beside it.
 */
function RoadBar({ bands, notches, pct }: { bands: RoadBand[]; notches: number[]; pct: number }) {
  const fill = (faded: boolean) =>
    bands.map((band, i) => (
      <span
        key={i}
        className={`absolute inset-y-0 ${band.zone ? ZONE_BAR[band.zone] : 'bg-line-strong'} ${faded ? 'opacity-30' : ''}`}
        style={{ left: `${band.from * 100}%`, width: `${(band.to - band.from) * 100}%` }}
      />
    ));
  return (
    <div aria-hidden className="relative h-2 w-full overflow-hidden rounded-full bg-surface-sunken">
      {fill(true)}
      <span className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}>
        {fill(false)}
      </span>
      {notches.map((at, i) => (
        <span key={i} className="absolute inset-y-0 w-0.5 bg-surface" style={{ left: `calc(${at * 100}% - 1px)` }} />
      ))}
    </div>
  );
}

export async function TruckCard({ card }: { card: BoardTruck }) {
  const t = await getTranslations('batches');
  const tb = await getTranslations('batches.board');
  const tc = await getTranslations('countLoad');
  const td = await getTranslations('dashboard');
  const words = card.road ? await truckRoadWords({ counts: false }) : null;
  const tel = telOf(card.driverPhone);
  const menu = card.pins !== null || tel !== null;

  // ONE box count per card (§3), chosen by `cargoLineOf` (a table test).
  const line = cargoLineOf({ ...card, awaitingUnload: card.road?.awaitingUnload ?? null });
  // What the plan still waits for: from another truck, from a factory.
  const owed = (l: { road: number; factory: number }) =>
    (l.road > 0 ? ` · 🚚 ${tb('roadOwed', { n: l.road })}` : '') +
    (l.factory > 0 ? ` · 🏭 ${tb('factoryOwed', { n: l.factory })}` : '');
  const cargo = (() => {
    if (!line) return null;
    switch (line.kind) {
      case 'planNone':
        return tb('planNone');
      case 'loadedNoPlan':
        return tb('loadedNoPlan', { boxes: line.loaded.boxes, cargo: measureLine(line.loaded.m3, line.loaded.kg) });
      case 'plan': {
        const text = tb('plan', { boxes: line.planned.boxes, cargo: measureLine(line.planned.m3, line.planned.kg) });
        return text + owed(line);
      }
      case 'loaded': {
        const text = tb('loaded', {
          a: line.loaded.boxes,
          b: line.planned.boxes,
          m3a: m3Of(line.loaded.m3),
          m3b: m3Of(line.planned.m3),
          kga: Math.round(line.loaded.kg),
          kgb: Math.round(line.planned.kg),
        });
        return line.all ? `${text} · ${tb('loadedAll')}` : text + owed(line);
      }
      case 'rode':
        return tb('rode', { boxes: line.rode.boxes, cargo: measureLine(line.rode.m3, line.rode.kg) });
      case 'unloaded':
        return tb('unloaded', { a: line.off, b: line.rode.boxes, cargo: measureLine(line.rode.m3, line.rode.kg) });
    }
  })();

  const dates: string[] = [];
  if (card.status === 'loading' && card.loadFrom) dates.push(tb('loadingSince', { date: boardDay(card.loadFrom) }));
  if ((card.status === 'in_transit' || card.status === 'arrived') && card.loadFrom && card.loadTo) {
    dates.push(tb('loadedRange', { range: boardRange(card.loadFrom, card.loadTo) }));
  }
  if (card.departedAt && card.status !== 'forming' && card.status !== 'loading') {
    dates.push(tb('departedOn', { date: boardDay(card.departedAt) }));
  }
  if (card.status === 'arrived' && card.arrivedAt) dates.push(tb('arrivedOn', { date: boardDay(card.arrivedAt) }));
  // The phone had it in the yard days before the scan: said apart, beside
  // «Keldi» (the scan), never instead of it (the seventh recheck).
  const yard = card.status === 'arrived' && card.road && words ? words.yard(card.road) : null;
  if (yard) dates.push(yard);

  const pct = card.road?.roadPct ?? null;
  // «ichki reys» says nothing in the inland column, where every trip is one.
  const internal = card.internal && card.column !== 'inland';
  // Both are `ogoh=1` warnings, drawn like the other two.
  const warned = card.warnings.includes('stuck') || card.warnings.includes('overdue');

  return (
    <article data-testid="batch-board-card" data-code={card.code} className="card relative !p-3">
      <Link href={`/batches/${card.id}`} className={`block space-y-1 ${menu ? 'pr-10' : ''}`}>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono font-extrabold text-brand-700">{card.code}</span>
          <span className="font-mono text-sm">
            {card.originCode} → {card.destCode}
          </span>
        </p>
        {(card.plate || internal) && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
            {card.plate && <span>🚛 {card.plate}</span>}
            {internal && (
              <span className="chip-neutral" data-testid="board-badge-internal">
                {tb('badgeInternal')}
              </span>
            )}
          </p>
        )}
        {cargo && (
          <p className="text-sm tabular-nums" data-testid="board-cargo">
            {cargo}
          </p>
        )}
        {dates.length > 0 && (
          <p className="text-xs text-ink-500" data-testid="board-dates">
            {dates.join(' · ')}
          </p>
        )}
        {card.road && words && (
          <div className="space-y-1 pt-1" data-testid="board-road">
            {card.bar && pct !== null && <RoadBar bands={card.bar.bands} notches={card.bar.notches} pct={pct} />}
            <p className="text-sm">
              <span className={`font-semibold ${warned ? 'text-warn' : ''}`}>{words.word(card.road)}</span>
              {pct !== null && <span className="tabular-nums text-ink-500"> · {tb('roadPct', { pct })}</span>}
            </p>
            {/* At the gate the dates line already says when it came — the
                sentence would say it a second time («yetib keldi · 3 kun»). */}
            {card.status !== 'arrived' && <p className="text-xs text-ink-500">{words.sentence(card.road)}</p>}
            {/* …but which button the truck waits on is said here too. */}
            {card.status === 'arrived' && words.gateHint(card.road) && (
              <p className="text-xs font-semibold text-warn" data-testid="board-gate-hint">
                {words.gateHint(card.road)}
              </p>
            )}
          </div>
        )}
        {card.awaitingCount && (
          <p data-testid="batch-count-awaiting" className="text-xs font-semibold text-warn">
            {tc('awaitingChip')}
          </p>
        )}
      </Link>
      {menu && (
        <details name="board-menu" data-testid="board-menu">
          <summary
            aria-label={tb('menu')}
            className="absolute right-1 top-1 flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-lg text-lg text-ink-500 hover:bg-surface-sunken [&::-webkit-details-marker]:hidden"
          >
            ⋯
          </summary>
          <div className="mt-2 space-y-2 border-t border-line pt-2">
            {card.pins && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-ink-500">📍 {t('whereIsTruck')}</p>
                {/* The standing pin as a dated FACT and never as «now»: a
                    newer fix, or the schedule walked on from it, may have
                    moved the truck since — the card above says where. */}
                {card.pins.current && (
                  <p className="text-xs" data-testid="board-pin-now">
                    {pinLabel(card.pins.current, card.pins.held).icon} {t(pinLabel(card.pins.current, card.pins.held).label)}
                    {card.pins.days !== null && ` · ${td('truckPin', { n: card.pins.days })}`}
                  </p>
                )}
                {card.pins.options.length > 0 && (
                  <CheckpointButtons
                    batchId={card.id}
                    current={card.pins.current}
                    options={card.pins.options.map((key) => ({
                      key,
                      label: `${pinLabel(key, card.pins!.held).icon} ${t(pinLabel(key, card.pins!.held).label)}`,
                    }))}
                  />
                )}
              </div>
            )}
            {tel && (
              // Not a `.btn`: its 15 px and 48 px floor break a phone number
              // over three lines in a narrow desktop column. The number WRAPS
              // and is never cut: in a 170 px column (five columns, the
              // sidebar open) `truncate` drew «+998 90 …», and at a desk the
              // logist reads it to dial it on his own phone (the review).
              <a
                href={`tel:${tel}`}
                aria-label={`${tb('callDriver')} ${card.driverPhone}`}
                className="flex min-h-10 w-full items-center gap-2 rounded-xl border border-line-strong bg-surface-raised px-3 text-sm font-semibold hover:bg-surface-sunken"
                data-testid="board-call"
              >
                <span aria-hidden>📞</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{card.driverPhone}</span>
              </a>
            )}
          </div>
        </details>
      )}
    </article>
  );
}

export async function TripCard({ card }: { card: BoardTrip }) {
  const tb = await getTranslations('batches.board');
  // Each measure on its own: a line with m³ and no kg must not hide the m³
  // (the first version printed both or neither — the round's screenshot),
  // and «N qatorda noma'lum» counts a line missing EITHER figure once.
  const cargo = [
    tb('tripCargo', { boxes: card.boxes }),
    card.m3Missing < card.lines ? `${m3Of(card.m3)} m³` : null,
    card.kgMissing < card.lines ? `${Math.round(card.kg)} kg` : null,
    card.unknownLines > 0 ? tb('tripUnknown', { n: card.unknownLines }) : null,
  ].filter(Boolean);

  const dates: string[] = [];
  if (card.status === 'planned' && card.plannedOn) dates.push(tb('tripPlanned', { date: boardDay(card.plannedOn) }));
  if (card.collectedFrom && card.collectedTo) {
    dates.push(tb('tripCollectedRange', { range: boardRange(card.collectedFrom, card.collectedTo) }));
  }
  if (card.status === 'on_road' && card.arrival) {
    dates.push(tb('tripArrival', { range: boardRange(card.arrival.from, card.arrival.to) }));
  }
  if (card.status === 'arrived' && card.arrivedAt) dates.push(tb('arrivedOn', { date: boardDay(card.arrivedAt) }));

  return (
    <article data-testid="batch-board-card" data-code={card.code} className="card !p-3">
      <Link href={`/zavod/${card.id}`} className="block space-y-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono font-extrabold text-brand-700">{card.code}</span>
          <span className="font-mono text-sm">→ {card.destCode}</span>
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
          <span className="chip-neutral" data-testid="board-badge-trip">
            🏭 {tb('badgeTrip')}
          </span>
          {card.plate && <span>🚛 {card.plate}</span>}
        </p>
        {card.stops > 0 && (
          <p className="text-sm tabular-nums">{tb('tripCollected', { a: card.collected, b: card.stops })}</p>
        )}
        <p className="text-sm tabular-nums" data-testid="board-cargo">
          {cargo.join(' · ')}
        </p>
        {dates.length > 0 && (
          <p className="text-xs text-ink-500" data-testid="board-dates">
            {dates.join(' · ')}
          </p>
        )}
        {card.warnings.includes('stale') && (
          <p className="text-xs font-semibold text-warn" data-testid="board-trip-stale">
            {tb('warnStale')}
          </p>
        )}
      </Link>
    </article>
  );
}
