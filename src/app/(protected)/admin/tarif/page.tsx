import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { tariffHistory } from '@/modules/wms/calc/tariff-read';
import { tariffLists, type TariffListView, type TariffZoneView } from '@/modules/wms/calc/tariff-list';
import { listDateLabel, moveOntoFollower } from '@/modules/wms/calc/tariff-rule';
import { calcWorkspaceHref } from '@/modules/wms/calc/card-door';
import { FREIGHT_LIGHT_BELOW, columnWatch } from '@/modules/wms/costing/freight-split';
import { freightSplitZone } from '@/modules/wms/costing/freight-zone';
import type { ColumnProblem } from '@/modules/wms/costing/freight-types';
import { SITE_TARIFF } from '@/modules/wms/agent/site-estimate';
import { TRUCK_ZONE } from '@/modules/wms/agent/estimate';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { TariffEditor } from './tariff-editor';
import { TariffDelete, TariffZoneMove } from './tariff-delete';
import { TariffTable } from './tariff-table';

/**
 * The freight tariff — the owner's own table, as dated LISTS (docs/TARIF-ROYXAT.md, his 2.2 a / 2.3 a / 2.4 a /
 * 2.5 b / 2.6 a).
 *
 * It sits under `/admin` on purpose. The VED person gives the discount, and a discount is only meaningful against a
 * list price he does not control; the same lists are on his own screen, read-only.
 *
 * Per zone: the list in force today, the lists written ahead («01.01.2027 dan»), and the older ones in a closed
 * «Tarix». A new price is a whole new list from a date (today or later) — the past days keep what they priced.
 *
 * A zone that FOLLOWS another (§9 — Horgos reads Kashgar's column from 09.12.2026, his «1 a») has no editor: its card
 * says whose column it reads, its source's card says who moves with it.
 */
export default async function TariffPage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('admin.dictionaries.manage')) redirect('/');
  const t = await getTranslations('calc');
  const today = tashkentDay();

  let zones: TariffZoneView[] = [];
  let ready = true;
  let watch: ReturnType<typeof columnWatch> = [];
  // His 1a: ONE column splits every truck's yo'lkira bill — this page is
  // where it is typed, so this page says when it would not (judge J31).
  const zone = freightSplitZone();
  try {
    const [lists, history] = await Promise.all([tariffLists(today), tariffHistory()]);
    zones = lists.zones;
    ready = lists.ready;
    watch = columnWatch(zone, history, today, FREIGHT_LIGHT_BELOW);
  } catch (err) {
    if (!isServerBehind(err)) throw err;
    logger.error({ err }, '[calc] tariff: server behind');
  }
  const zoneLabel = (z: string) => (t.has(`zones.${z}`) ? t(`zones.${z}` as 'zones.cn') : z);
  // On HIS page a column's problem is said with its cure — the editor is one press away (judge OWN-3); the truck
  // panel and the VED's copy keep the «rahbariyat» words, because there the reader cannot fix it.
  const problemWords = (p: ColumnProblem | { kind: 'not_finite' }) =>
    p.kind === 'unpriced'
      ? t('tariffCheckEmpty')
      : p.kind === 'gap' && p.to === null
        ? t('tariffCheckTop', { from: p.from })
        : p.kind === 'gap'
          ? t('tariffCheckGap', { from: p.from, to: p.to ?? '' })
          : p.kind === 'overlap'
            ? t('tariffCheckOverlap', { at: p.at })
            : t('errors.bad_number');
  const markAt = (p: TariffListView['problem']) => (p?.kind === 'overlap' ? p.at : null);
  // The cure names the press that fixes THAT list (review SCREEN-5): today's column from «✏️ Yangi narxlar» saved
  // from today; a later list from its own «✏️ O‘zgartirish», saved at its own date — never «bugundan», which would
  // write today's column and leave the broken one to come into force.
  const cureFor = (date: string) =>
    date > today ? t('tariffCureFuture', { date: listDateLabel(date) }) : t('tariffCure');
  const labels = { from: t('minDensity'), to: t('maxDensity'), price: t('price') };
  const savedLine = (list: TariffListView) => (
    <span className="text-2xs text-ink-500">
      {list.backfilled
        ? t('tariffBackfilled')
        : list.savedByName
          ? // The Tashkent day it was saved — an evening save's UTC day is the day before (review SCREEN-7).
            [list.savedByName, list.savedAt ? listDateLabel(tashkentDay(new Date(list.savedAt))) : null]
              .filter(Boolean)
              .join(' · ')
          : t('tariffSeeded')}
    </span>
  );
  const known = zones.filter((z) => z.known);
  const stray = zones.filter((z) => !z.known);
  // A known name with no row at all — where a mistyped zone's lists may be moved (never merged into a column): the
  // move's own `tariff_zone_taken` question, asked of the same rows (§9: a follower has no lists of its own to show).
  const free = known.filter((z) => !z.ownRows);
  // The one move target, when it follows another column (§9, review MH-1 / OWN-3): the stray's words say what the move
  // really does — its prices count only before the follow's date, its jobs price from the source after it.
  const followTarget = free.length === 1 && free[0]!.follows ? { zone: free[0]!.zone, follows: free[0]!.follows } : null;
  // No move target, and the one thing in the way is a follower holding ONLY lists the follow outranks (review MH-R1 /
  // SCR-2): those lists are what blocks the move, not «every name is priced» — and their 🗑 changes no price.
  const unblock =
    free.length === 0 ? (known.find((z) => z.follows && z.ownRows && z.past.length === 0) ?? null) : null;
  const followWords = followTarget
    ? {
        to: zoneLabel(followTarget.zone),
        source: zoneLabel(followTarget.follows.zone),
        date: listDateLabel(followTarget.follows.from),
      }
    : null;
  const historyFold = (z: TariffZoneView) =>
    z.past.length > 0 ? (
      <details className="border-t border-line pt-2" data-testid={`tariff-history-${z.zone}`}>
        <summary className="cursor-pointer text-sm text-ink-700">
          {t('tariffHistory', { n: z.past.length })}
          {/* A past list that cannot split a bill stays wrong for the days it covered (2.5 b) — a bill typed
              today for one of those days is still refused, so the closed fold says so (judge MR-9). */}
          {z.past.some((p) => p.problem) ? (
            <span className="ml-2 text-xs text-warn" data-testid={`tariff-history-problem-${z.zone}`}>
              {t('tariffHistoryProblem')}
            </span>
          ) : null}
        </summary>
        <div className="mt-2 space-y-3">
          {z.past.map((p) => (
            <div key={p.date} className="space-y-1">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="chip chip-neutral">{t('tariffFrom', { date: listDateLabel(p.date) })}</span>
                {savedLine(p)}
              </p>
              {p.problem ? (
                <p className="text-xs text-warn">
                  ⚠ {problemWords(p.problem)} {t('tariffPastProblem')}
                </p>
              ) : null}
              <TariffTable
                bands={p.bands}
                labels={labels}
                markAt={markAt(p.problem)}
                testid={`tariff-past-table-${z.zone}`}
              />
            </div>
          ))}
        </div>
      </details>
    ) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <h1 className="text-xl font-bold">🚚 {t('dictTariff')}</h1>
      {!ready ? (
        <p role="status" className="rounded-lg bg-warn/10 p-3 text-sm text-warn" data-testid="tariff-behind">
          {t('tariffBehind')}
        </p>
      ) : null}
      {watch.length > 0 && (
        <div role="status" className="rounded-lg bg-warn/10 p-3 text-sm text-warn" data-testid="tariff-watch">
          <p className="font-semibold">⚠ {t('freightWatchTitle', { column: zoneLabel(zone) })}</p>
          <ul className="mt-1 space-y-0.5">
            {watch.map((w) => (
              <li key={w.from} className="min-w-0 break-words" data-testid="tariff-watch-entry">
                {t('freightWatchFrom', { date: listDateLabel(w.from) })} {problemWords(w.problem)} {cureFor(w.from)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {known.map((z) => {
        if (z.follows) {
          // A follower (§9): no editor, no undo, no future lists — its column IS its source's. Its own lists dated
          // before the follow stay its history; any dated on or after it are never read, each with a 🗑 that changes
          // no price (review OWN-2).
          const source = zoneLabel(z.follows.zone);
          const from = listDateLabel(z.follows.from);
          return (
            <section key={z.zone} className="card space-y-3 !p-3" data-testid={`tariff-zone-${z.zone}`}>
              <h2 className="font-semibold">{zoneLabel(z.zone)}</h2>
              <p className="min-w-0 break-words text-sm" data-testid={`tariff-follows-${z.zone}`}>
                {t('tariffFollows', { source, date: from })}
              </p>
              {z.unread.length > 0 ? (
                <div className="space-y-1 border-t border-line pt-2" data-testid={`tariff-follows-unread-${z.zone}`}>
                  <p className="min-w-0 break-words text-xs text-ink-500">
                    {t('tariffFollowsUnread', { source, date: from })}
                    {/* The 🗑 is drawn only when the server can delete (0154): never «delete them» with no button. */}
                    {ready ? <> {t('tariffFollowsUnreadDelete')}</> : null}
                  </p>
                  {z.unread.map((u) => (
                    <p key={u.date} className="flex flex-wrap items-center gap-x-2 text-sm">
                      <span className="chip chip-neutral">{t('tariffFrom', { date: listDateLabel(u.date) })}</span>
                      {savedLine(u)}
                      {ready ? (
                        <TariffDelete
                          kind="list"
                          zone={z.zone}
                          date={u.date}
                          dateLabel={listDateLabel(u.date)}
                          thenLabel={null}
                          nextLabel={null}
                          unreadOf={{ zone: zoneLabel(z.zone), source }}
                          stamp={z.stamp}
                          testid={`tariff-delete-${z.zone}-${u.date}`}
                        />
                      ) : null}
                    </p>
                  ))}
                </div>
              ) : null}
              {historyFold(z)}
            </section>
          );
        }
        // The zones that read this column move with it — said on its card, in its editor and in its 🗑 (§9).
        const followers = z.followedBy.length > 0 ? z.followedBy.map(zoneLabel).join(', ') : null;
        // The lists that can still matter to a save — today's column and every later one (a past date is never
        // offered, 2.5 b): the editor builds on the one in force on its chosen date and names the later ones.
        const lists = [...(z.current ? [z.current] : []), ...z.future].map((l) => ({ date: l.date, bands: l.bands }));
        const site = z.zone === TRUCK_ZONE ? { until: SITE_TARIFF.validThrough } : null;
        // The list a deleted future list leaves in force on its date (judge OWN-8).
        const before = (date: string) => lists.filter((l) => l.date < date).at(-1)?.date ?? null;
        // …and the list after it, which a confirm with nothing before must name (review SCREEN-10).
        const after = (date: string) => lists.find((l) => l.date > date)?.date ?? null;
        return (
          <section key={z.zone} className="card space-y-3 !p-3" data-testid={`tariff-zone-${z.zone}`}>
            <h2 className="font-semibold">{zoneLabel(z.zone)}</h2>
            {followers ? (
              <p className="min-w-0 break-words text-xs text-ink-500" data-testid={`tariff-followed-by-${z.zone}`}>
                {t('tariffFollowedBy', { zones: followers })}
              </p>
            ) : null}

            {z.current ? (
              <div className="space-y-1" data-testid={`tariff-current-${z.zone}`}>
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="chip chip-good">{t('tariffInForce', { date: listDateLabel(z.current.date) })}</span>
                  {savedLine(z.current)}
                </p>
                {z.current.problem ? (
                  <p className="text-xs text-warn" data-testid={`tariff-current-problem-${z.zone}`}>
                    ⚠ {problemWords(z.current.problem)} {cureFor(z.current.date)}
                  </p>
                ) : null}
                <TariffTable
                  bands={z.current.bands}
                  labels={labels}
                  markAt={markAt(z.current.problem)}
                  testid={`tariff-current-table-${z.zone}`}
                />
              </div>
            ) : (
              <p className="text-sm text-ink-500" data-testid={`tariff-none-${z.zone}`}>
                {/* Nothing in force today — but a list written ahead is not «no price yet» (review SCREEN-10). */}
                {z.future[0] ? t('tariffNoneUntil', { date: listDateLabel(z.future[0].date) }) : t('tariffNone')}
              </p>
            )}

            {ready ? (
              <div className="flex flex-wrap items-start gap-2">
                <TariffEditor
                  zone={z.zone}
                  stamp={z.stamp}
                  today={today}
                  lists={lists}
                  startDate={today}
                  site={site}
                  followers={followers}
                  openLabel={t('tariffNewList')}
                  testid={`tariff-new-${z.zone}`}
                />
                {/* Today's list has no 🗑 (2.5 b) — its undo is the list today's last save replaced, saved again
                    from today through the same writer (judge OWN-4). */}
                {z.undo ? (
                  <TariffEditor
                    zone={z.zone}
                    stamp={z.stamp}
                    today={today}
                    lists={lists}
                    startDate={today}
                    lockDate
                    site={site}
                    prefill={z.undo}
                    followers={followers}
                    openLabel={
                      z.undo.date === today
                        ? t('tariffUndoToday')
                        : t('tariffUndo', { date: listDateLabel(z.undo.date) })
                    }
                    testid={`tariff-undo-${z.zone}`}
                  />
                ) : null}
              </div>
            ) : null}

            {z.future.map((f) => (
              <div key={f.date} className="space-y-1 border-t border-line pt-2" data-testid={`tariff-future-${z.zone}`}>
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="chip chip-neutral">{t('tariffFrom', { date: listDateLabel(f.date) })}</span>
                  {savedLine(f)}
                </p>
                {f.problem ? (
                  <p className="text-xs text-warn">
                    ⚠ {problemWords(f.problem)} {cureFor(f.date)}
                  </p>
                ) : null}
                <TariffTable
                  bands={f.bands}
                  labels={labels}
                  markAt={markAt(f.problem)}
                  testid={`tariff-future-table-${z.zone}`}
                />
                {ready ? (
                  <div className="flex flex-wrap items-start gap-2">
                    <TariffEditor
                      zone={z.zone}
                      stamp={z.stamp}
                      today={today}
                      lists={lists}
                      startDate={f.date}
                      lockDate
                      site={site}
                      followers={followers}
                      openLabel={t('tariffEditList')}
                      testid={`tariff-edit-${z.zone}-${f.date}`}
                    />
                    <TariffDelete
                      kind="list"
                      zone={z.zone}
                      date={f.date}
                      dateLabel={listDateLabel(f.date)}
                      thenLabel={before(f.date) ? listDateLabel(before(f.date)!) : null}
                      nextLabel={after(f.date) ? listDateLabel(after(f.date)!) : null}
                      followers={followers}
                      stamp={z.stamp}
                      testid={`tariff-delete-${z.zone}-${f.date}`}
                    />
                  </div>
                ) : null}
              </div>
            ))}

            {historyFold(z)}
          </section>
        );
      })}

      {stray.length > 0 ? (
        <section className="card space-y-2 !p-3" data-testid="tariff-stray">
          <h2 className="font-semibold">{t('tariffStrayTitle')}</h2>
          {/* The move is named only where it is drawn (SCR-R2, the independent check MOVE-1). */}
          <p className="text-xs text-ink-500" data-testid="tariff-stray-hint">
            {followWords
              ? t('tariffStrayHintFollows', { to: followWords.to, source: followWords.source, date: followWords.date })
              : free.length > 0
                ? t('tariffStrayHint')
                : unblock
                  ? t('tariffStrayHintUnblock', { to: zoneLabel(unblock.zone) })
                  : t('tariffStrayHintNoMove')}
          </p>
          {stray.map((z) => (
            <div key={z.zone} className="space-y-1 border-t border-line pt-2" data-testid={`tariff-stray-${z.zone}`}>
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="min-w-0 break-all font-mono">{z.zone}</span>
                <span className="text-2xs text-ink-500">
                  {t('tariffStrayLists', { n: (z.current ? 1 : 0) + z.future.length + z.past.length })}
                </span>
              </p>
              {z.current ? (
                <TariffTable
                  bands={z.current.bands}
                  labels={labels}
                  markAt={markAt(z.current.problem)}
                  testid={`tariff-stray-table-${z.zone}`}
                />
              ) : null}
              {z.openJobs.length > 0 ? (
                <p className="flex flex-wrap gap-x-2 text-xs text-warn" data-testid={`tariff-stray-jobs-${z.zone}`}>
                  <span>{t('tariffStrayJobs', { n: z.openJobs.length })}</span>
                  {z.openJobs.map((id, i) => {
                    // The workspace's one home (#1469): a link only for a reader the job's screen admits.
                    const href = calcWorkspaceHref(actor, id);
                    return href ? (
                      <Link key={id} href={href} className="underline">
                        #{i + 1}
                      </Link>
                    ) : (
                      <span key={id}>#{i + 1}</span>
                    );
                  })}
                  {/* Until the move they price from this name's own list — not from the follow (review MH-1); after the
                      links the colon introduces (SCR-5). */}
                  {followWords ? <span className="basis-full">{t('tariffStrayJobsFollows', { source: followWords.source })}</span> : null}
                </p>
              ) : null}
              {/* The move is named only where it is drawn — with every known name priced there is none (SCR-R2). */}
              {z.sealedJobs > 0 ? (
                <p className="text-xs text-ink-700" data-testid={`tariff-stray-sealed-${z.zone}`}>
                  {free.length > 0
                    ? t('tariffStraySealed', { n: z.sealedJobs })
                    : unblock
                      ? t('tariffStraySealedUnblock', { n: z.sealedJobs, to: zoneLabel(unblock.zone) })
                      : t('tariffStraySealedNoMove', { n: z.sealedJobs })}
                  {/* Moved onto a follower, a seal from the follow's date on is re-judged against its source (MH-1). */}
                  {followTarget && moveOntoFollower([], z.sealedDays, followTarget.follows.from).sealedFrom > 0 ? (
                    <>
                      {' '}
                      {t('tariffStraySealedFollows', {
                        n: moveOntoFollower([], z.sealedDays, followTarget.follows.from).sealedFrom,
                        date: followWords!.date,
                        source: followWords!.source,
                      })}
                    </>
                  ) : null}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <TariffZoneMove
                  zone={z.zone}
                  stamp={z.stamp}
                  targets={free.map((k) => ({
                    zone: k.zone,
                    label: zoneLabel(k.zone),
                    follows: k.follows ? { source: zoneLabel(k.follows.zone), from: k.follows.from } : null,
                  }))}
                  listDates={[...z.past.map((l) => l.date), ...(z.current ? [z.current.date] : []), ...z.future.map((l) => l.date)].sort()}
                  sealedDays={z.sealedDays}
                  testid={`tariff-stray-move-${z.zone}`}
                />
                <TariffDelete
                  kind="zone"
                  zone={z.zone}
                  stamp={z.stamp}
                  sealedJobs={z.sealedJobs}
                  canMove={free.length > 0}
                  testid={`tariff-stray-delete-${z.zone}`}
                />
              </div>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
