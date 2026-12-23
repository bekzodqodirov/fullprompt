import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { TruckName } from '@/components/truck-name';
import { truckDoorHref, type HomeTruck, type HomeTruckGroup } from '@/modules/wms/home/incoming-trucks';

/** Lorries drawn before the rest folds: the steps of the day below must stay in reach of a thumb. */
const FIRST = 5;

/**
 * The lorries nobody has accepted yet, on the keeper's main screen: press one,
 * take its cargo off. The ones the system places far away are folded — an
 * accepted carton is never sent back, so a lorry still in China must not be the
 * first thing under the finger (docs/YUK-BERISH.md, judge K5).
 */
export async function IncomingTrucks({ groups }: { groups: HomeTruckGroup[] }) {
  if (groups.length === 0) return null;
  const t = await getTranslations('issue');
  const tu = await getTranslations('unloading');
  const doorWord = { count: t('incomingAccept'), scan: tu('title') };
  const boxes = (n: number) => t('boxesN', { n });
  const rows = (trucks: HomeTruck[]) =>
    trucks.map((truck) => (
      <TruckRow key={truck.id} truck={truck} boxes={boxes(truck.awaiting)} word={truck.door ? doorWord[truck.door] : null} />
    ));

  return (
    <section className="card !p-3" data-testid="home-incoming">
      <h2 className="section-title">🚚 {t('incomingTitle')}</h2>
      {groups.map((group) => {
        const near = group.trucks.filter((truck) => truck.near);
        const far = group.trucks.filter((truck) => !truck.near);
        return (
          <div key={group.warehouseId} className="mt-1">
            {groups.length > 1 && (
              <p className="font-mono text-xs font-bold text-ink-500">{group.warehouseCode}</p>
            )}
            {rows(near.slice(0, FIRST))}
            {near.length > FIRST && (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink-700">
                  {t('showMore', { n: near.length - FIRST })}
                </summary>
                {rows(near.slice(FIRST))}
              </details>
            )}
            {far.length > 0 && (
              <details data-testid="home-incoming-far">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink-700">
                  {t('incomingFar', { n: far.length })}
                </summary>
                {rows(far)}
              </details>
            )}
          </div>
        );
      })}
    </section>
  );
}

function TruckRow({ truck, boxes, word }: { truck: HomeTruck; boxes: string; word: string | null }) {
  const href = truckDoorHref(truck);
  const className = 'flex min-h-11 flex-wrap items-center gap-x-2 border-t border-line py-1.5 text-sm';
  const words = (
    <>
      {/* As wide as its name: a long plate sends the link to a line of its own. */}
      <span className="max-w-full">
        <span className="font-mono font-extrabold">
          <TruckName code={truck.code} plate={truck.plate} />
        </span>{' '}
        <span className="whitespace-nowrap text-ink-500">· {boxes}</span>
      </span>
      {word && <span className="ml-auto font-semibold text-brand-700">{word} →</span>}
    </>
  );
  return href ? (
    <Link href={href} className={className} data-testid={`home-incoming-${truck.code}`}>
      {words}
    </Link>
  ) : (
    <div className={className} data-testid={`home-incoming-${truck.code}`}>
      {words}
    </div>
  );
}
