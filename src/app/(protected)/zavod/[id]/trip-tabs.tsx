import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { mayOpenPickupLenta } from '@/modules/wms/pickups/lenta-door';

/** The trip card's two tabs. Whoever may not open «Lenta» sees the card as it always was, with no strip of one tab. */
export async function TripTabs({ pickupId, destWarehouseId, active }: { pickupId: string; destWarehouseId: string; active: 'reys' | 'lenta' }) {
  const actor = await getActor();
  if (!actor || !mayOpenPickupLenta(actor, destWarehouseId)) return null;
  const t = await getTranslations('pickups');
  const tabs = [
    { key: 'reys', href: `/zavod/${pickupId}`, label: t('tabTrip') },
    { key: 'lenta', href: `/zavod/${pickupId}/lenta`, label: t('tabLenta') },
  ] as const;
  return (
    <nav className="flex gap-1" data-testid="trip-tabs">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === active ? 'page' : undefined}
          data-testid={`trip-tab-${tab.key}`}
          className={`flex min-h-10 flex-1 items-center justify-center rounded-lg px-3 text-sm font-semibold md:flex-none ${
            tab.key === active ? 'bg-brand-50 text-brand-800' : 'bg-surface-sunken text-ink-700 hover:bg-line'
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
