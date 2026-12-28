'use client';

import { useTranslations } from 'next-intl';
import type { WorkspaceGroup } from '@/modules/wms/calc/workspace';
import { lgotaInCalc } from '@/modules/wms/calc/lgota-rule';
import { applyLgotaAction, type CalcFormState } from '../actions';

const dayLabel = (day: string) => day.split('-').reverse().join('.');

/**
 * The acts that lower this block's duty, under the law the ✅ records — one
 * drawing for the desktop footer and the phone card.
 *
 * It states and offers; the duty moves only on the press, because half of
 * these acts have a condition the system cannot judge.
 */
export function LgotaLines({
  id,
  group,
  busy,
  locked,
  touch = false,
  act,
}: {
  id: string;
  group: WorkspaceGroup;
  busy: boolean;
  /** Confirmed, or drafts are waiting: the lines stay, the button goes. */
  locked: boolean;
  touch?: boolean;
  act: (work: () => Promise<CalcFormState>) => void;
}) {
  const t = useTranslations('calc');
  if (group.lgotas.length === 0) return null;
  return (
    <div className="mt-1 space-y-1" data-testid="calc-lgotas">
      {group.lgotas.map((l) => {
        const ended = l.state === 'ended';
        const inCalc = lgotaInCalc(l, group);
        const says = [
          l.dutyPct === null ? null : t('lgota.duty', { pct: l.dutyPct }),
          l.vatFree ? t('vatFree') : null,
        ].filter(Boolean);
        return (
          <div
            key={l.id}
            className={`min-w-0 text-2xs [overflow-wrap:anywhere] ${ended ? 'text-ink-500' : 'text-ink-700'}`}
            data-testid="calc-lgota"
            data-state={l.state}
          >
            <span className="font-semibold">
              {t('lgota.title')}: {says.join(' · ')}
            </span>
            {' · '}
            {l.actUrl ? (
              <a className="underline" href={l.actUrl} target="_blank" rel="noreferrer">
                {l.act}
              </a>
            ) : (
              l.act
            )}
            {l.validTo ? (
              <span className={l.state === 'active' ? '' : 'text-warn'}>
                {' · '}
                {t(ended ? 'lgota.ended' : 'lgota.until', { day: dayLabel(l.validTo) })}
              </span>
            ) : null}
            {l.goods ? ` · ${l.goods}` : ''}
            {l.exceptPrefixes.length > 0 ? ` · ${t('lgota.except', { codes: l.exceptPrefixes.join(', ') })}` : ''}
            {l.condition ? <span className="block">{t('lgota.condition', { text: l.condition })}</span> : null}
            {!l.checked && !ended ? <span className="block text-warn">⚠ {t('lgota.unchecked')}</span> : null}
            {ended ? null : inCalc ? (
              <span className="block text-good" data-testid="calc-lgota-in">
                ✓ {t('lgota.inCalc')}
              </span>
            ) : locked ? null : (
              <button
                type="button"
                className={touch ? 'btn-secondary mt-1 !min-h-11' : 'btn-secondary btn-sm mt-1'}
                disabled={busy}
                data-testid="calc-lgota-apply"
                onClick={() => act(() => applyLgotaAction(id, group.id, l.id))}
              >
                {t('lgota.apply')}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
