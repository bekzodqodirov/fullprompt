'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { listDateLabel } from '@/modules/wms/calc/tariff-rule';
import { deleteTariffListAction, deleteTariffZoneAction, renameTariffZoneAction } from './actions';

/**
 * 🗑 on a future list, or on a mistyped zone (docs/TARIF-ROYXAT.md D5). Each asks once, in words naming what goes;
 * a refusal is said beside the button and nothing is followed.
 */
export function TariffDelete(
  props:
    | {
        kind: 'list';
        zone: string;
        date: string;
        dateLabel: string;
        /** The list in force from that date once this one is gone — null: the zone prices nothing then. */
        thenLabel: string | null;
        /** The next list after it — with nothing before, the zone is unpriced only UNTIL that date (SCREEN-10). */
        nextLabel: string | null;
        /** The zones that read this column (§9) — their price moves with the delete too, and the confirm says so. */
        followers?: string | null;
        /**
         * A FOLLOWER's own list its follow outranks (§9, review OWN-2) — never read, so its confirm says no price
         * changes; `zone` / `source` are the two zones' labels.
         */
        unreadOf?: { zone: string; source: string } | null;
        stamp: string;
        testid: string;
      }
    | {
        kind: 'zone';
        zone: string;
        stamp: string;
        /** Sealed freight calculations on the zone — their nazorat band check loses its column (MONEY-2, MW-3). */
        sealedJobs: number;
        /** «→ Ko‘chirish» is drawn beside it — the confirm names it only then (fixes' review SCR-R2). */
        canMove: boolean;
        testid: string;
      },
) {
  const t = useTranslations('calc');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const label = props.kind === 'list' ? t('tariffDelete') : t('tariffStrayDelete', { zone: props.zone });
  const confirmText =
    props.kind === 'list'
      ? props.unreadOf
        ? t('tariffDeleteUnreadConfirm', { date: props.dateLabel, zone: props.unreadOf.zone, source: props.unreadOf.source })
        : (props.thenLabel
            ? t('tariffDeleteConfirm', { date: props.dateLabel, then: props.thenLabel })
            : props.nextLabel
              ? t('tariffDeleteConfirmUntil', { date: props.dateLabel, next: props.nextLabel })
              : t('tariffDeleteConfirmNone', { date: props.dateLabel })) +
          (props.followers ? ` ${t('tariffDeleteFollowers', { zones: props.followers })}` : '')
      : props.sealedJobs > 0
        ? props.canMove
          ? t('tariffStrayConfirmSealed', { zone: props.zone, n: props.sealedJobs })
          : t('tariffStrayConfirmSealedNoMove', { zone: props.zone, n: props.sealedJobs })
        : t('tariffStrayConfirm', { zone: props.zone });
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn-ghost btn-sm text-bad"
        data-testid={props.testid}
        disabled={pending}
        onClick={() => {
          if (!window.confirm(confirmText)) return;
          startTransition(async () => {
            const result =
              props.kind === 'list'
                ? await deleteTariffListAction({ zone: props.zone, date: props.date, seenStamp: props.stamp })
                : await deleteTariffZoneAction({ zone: props.zone, seenStamp: props.stamp });
            if ('error' in result && result.error) {
              setError(result.error);
              return;
            }
            setError(null);
            router.refresh();
          });
        }}
      >
        {label}
      </button>
      {error ? (
        <span className="chip chip-warn whitespace-normal" data-testid={`${props.testid}-error`}>
          {t.has(`errors.${error}`) ? t(`errors.${error}` as 'errors.not_found') : error}
        </span>
      ) : null}
    </span>
  );
}

/**
 * «→ ko‘chirish» beside a mistyped zone's 🗑 (judge MR-6): its lists move under a known name that has none, so a
 * Horgos column typed as «xorgos» keeps every price he wrote.
 *
 * Onto a FOLLOWER (§9 — Horgos reads Kashgar's column from 09.12.2026) the move does less, and the confirm says
 * exactly what (review MH-1 / W1): the lists dated before the follow's date price those days; the ones dated on or
 * after it are never read; the jobs price from the source; and the seals made from that date on have their nazorat
 * check re-read against the source.
 */
export function TariffZoneMove(props: {
  zone: string;
  stamp: string;
  targets: { zone: string; label: string; follows: { source: string; from: string } | null }[];
  /** Every list date of the stray, oldest first. */
  listDates: string[];
  /** The Tashkent day each sealed freight job on the stray was sealed on (the day the nazorat reads). */
  sealedDays: string[];
  testid: string;
}) {
  const t = useTranslations('calc');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [to, setTo] = useState(props.targets[0]?.zone ?? '');
  if (props.targets.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select
        className="input input-sm !w-auto max-md:!text-base"
        aria-label={t('tariffMoveTo')}
        data-testid={`${props.testid}-to`}
        value={to}
        onChange={(e) => setTo(e.target.value)}
      >
        {props.targets.map((x) => (
          <option key={x.zone} value={x.zone}>
            {x.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn-secondary btn-sm"
        data-testid={props.testid}
        disabled={pending || to === ''}
        onClick={() => {
          const target = props.targets.find((x) => x.zone === to);
          const label = target?.label ?? to;
          const parts = [t('tariffMoveConfirm', { zone: props.zone, to: label })];
          const f = target?.follows ?? null;
          if (f) {
            const date = listDateLabel(f.from);
            const kept = props.listDates.filter((d) => d < f.from).map(listDateLabel);
            const unread = props.listDates.filter((d) => d >= f.from).map(listDateLabel);
            const sealedAfter = props.sealedDays.filter((d) => d >= f.from).length;
            if (kept.length > 0) parts.push(t('tariffMoveKept', { dates: kept.join(', '), date }));
            parts.push(t('tariffMoveFollows', { to: label, source: f.source, date }));
            if (unread.length > 0) parts.push(t('tariffMoveUnread', { dates: unread.join(', ') }));
            if (sealedAfter > 0) parts.push(t('tariffMoveSealed', { n: sealedAfter, date, source: f.source }));
          }
          if (!window.confirm(parts.join(' '))) return;
          startTransition(async () => {
            const result = await renameTariffZoneAction({ from: props.zone, to, seenStamp: props.stamp });
            if ('error' in result && result.error) {
              setError(result.error);
              return;
            }
            setError(null);
            router.refresh();
          });
        }}
      >
        {t('tariffMove')}
      </button>
      {error ? (
        <span className="chip chip-warn whitespace-normal" data-testid={`${props.testid}-error`}>
          {t.has(`errors.${error}`) ? t(`errors.${error}` as 'errors.not_found') : error}
        </span>
      ) : null}
    </span>
  );
}
