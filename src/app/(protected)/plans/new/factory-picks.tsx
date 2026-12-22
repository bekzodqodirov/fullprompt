'use client';

import { useTranslations } from 'next-intl';
import { FactorySumLine } from '@/components/factory-sum';
import { TruckName } from '@/components/truck-name';
import { codeIdentity } from '@/modules/wms/labels/code-identity';
import {
  factoryPickKey,
  type OpenFactoryOwner,
  type OpenFactoryTrip,
} from '@/modules/wms/planning/factory-view';

/** What the submit posts for one tick. */
export interface FactoryPick {
  pickupId: string;
  clientId: string | null;
  marking: string | null;
}

/** The loads a plan may take now — one another truck was already promised is drawn, never picked. */
export function pickableLoads(trips: readonly OpenFactoryTrip[]): Map<string, FactoryPick & { owner: OpenFactoryOwner }> {
  const out = new Map<string, FactoryPick & { owner: OpenFactoryOwner }>();
  for (const trip of trips) {
    for (const owner of trip.owners) {
      if (owner.takenBy) continue;
      out.set(factoryPickKey(trip.pickupId, owner), {
        pickupId: trip.pickupId,
        clientId: owner.clientId,
        marking: owner.marking,
        owner,
      });
    }
  }
  return out;
}

/** yyyy-mm-dd → dd.mm, as the trucks' own dates are printed. */
const dayMonth = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

/**
 * «🏭 Zavoddan keladigan yuk» (docs/ZAVOD-PLANDA.md): the pickup trips bound
 * for this warehouse, each owner's whole load a tick — or the whole trip at
 * once (2.3a). A trip that has not set off is offered and says so (2.2a).
 */
export function FactoryPicks({
  trips,
  failed,
  picks,
  onChange,
}: {
  trips: OpenFactoryTrip[];
  failed: boolean;
  picks: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}) {
  const t = useTranslations('planFactory');
  if (failed) {
    return (
      <p role="alert" className="text-xs font-semibold text-bad" data-testid="plan-factory-failed">
        🏭 {t('failed')}
      </p>
    );
  }
  if (trips.length === 0) return null;

  const set = (keys: string[], on: boolean) => {
    const next = new Set(picks);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    onChange(next);
  };

  return (
    <section className="card space-y-3 !p-3 text-sm" data-testid="plan-factory">
      <div>
        <h2 className="font-semibold">🏭 {t('title', { n: trips.length })}</h2>
        <p className="text-xs text-ink-500">{t('hint')}</p>
      </div>
      <ul className="divide-y divide-line">
        {trips.map((trip) => {
          const free = trip.owners.filter((o) => !o.takenBy).map((o) => factoryPickKey(trip.pickupId, o));
          const all = free.length > 0 && free.every((key) => picks.has(key));
          return (
            <li key={trip.pickupId} className="py-2 first:pt-0 last:pb-0" data-testid="plan-factory-trip">
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  data-testid="plan-factory-whole"
                  aria-label={`${t('whole')} · ${trip.code}`}
                  disabled={free.length === 0}
                  checked={all}
                  onChange={(e) => set(free, e.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <TruckName code={trip.code} plate={trip.plate} className="font-mono font-bold" />
                    <span
                      className={`chip ${trip.status === 'planned' ? 'bg-warn/10 text-warn' : 'bg-surface-sunken text-ink-700'}`}
                      data-testid="plan-factory-state"
                    >
                      {trip.status === 'planned'
                        ? t('notLeft')
                        : trip.status === 'on_road'
                          ? t('onRoad')
                          : t('arrived')}
                      {trip.status === 'planned' && trip.plannedOn && ` · ${dayMonth(trip.plannedOn)}`}
                    </span>
                  </span>
                  <span className="block text-xs text-ink-500 [overflow-wrap:anywhere]">{trip.factories.join(', ')}</span>
                </span>
              </label>
              <ul className="ml-7 space-y-1">
                {trip.owners.map((owner) => {
                  const key = factoryPickKey(trip.pickupId, owner);
                  return (
                    <li key={key}>
                      <label className="flex min-h-11 items-start gap-2 py-1.5" data-testid="plan-factory-load">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-5 w-5 shrink-0"
                          data-testid="plan-factory-pick"
                          disabled={owner.takenBy !== null}
                          checked={picks.has(key)}
                          onChange={(e) => set([key], e.target.checked)}
                        />
                        <span className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${owner.takenBy ? 'text-ink-500' : ''}`}>
                          <span className="font-mono font-bold">
                            {codeIdentity(owner.marking, owner.clientCode).main}
                          </span>{' '}
                          <span className="text-ink-700">
                            {owner.goods.map((g) => `${g.goods} ×${g.boxes}`).join(', ')}
                          </span>
                          <FactorySumLine sum={owner.sum} />
                          {owner.takenBy && (
                            <span className="block text-xs font-semibold text-warn" data-testid="plan-factory-taken">
                              {t('taken', { truck: owner.takenBy })}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
