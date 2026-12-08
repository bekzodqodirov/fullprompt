'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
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
      ? props.thenLabel
        ? t('tariffDeleteConfirm', { date: props.dateLabel, then: props.thenLabel })
        : props.nextLabel
          ? t('tariffDeleteConfirmUntil', { date: props.dateLabel, next: props.nextLabel })
          : t('tariffDeleteConfirmNone', { date: props.dateLabel })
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
 */
export function TariffZoneMove(props: {
  zone: string;
  stamp: string;
  targets: { zone: string; label: string }[];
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
          const label = props.targets.find((x) => x.zone === to)?.label ?? to;
          if (!window.confirm(t('tariffMoveConfirm', { zone: props.zone, to: label }))) return;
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
