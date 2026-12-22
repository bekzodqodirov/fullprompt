'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { IssuedGroup } from '@/modules/wms/issue/service';

export interface DonePress {
  /** Written by an earlier sending of the same press: nothing left the shelf now. */
  replay: boolean;
  boxes: number;
  groups: IssuedGroup[];
}

/** What a press handed over: an act and a way back per code. */
export function DoneCard({ warehouseId, done, onNext }: { warehouseId: string; done: DonePress; onNext: () => void }) {
  const t = useTranslations('issue');
  return (
    <div className="card space-y-2 border-good/40" role="status" data-testid="issue-done">
      <p className={`font-bold ${done.replay ? 'text-warn' : 'text-good'}`}>
        {done.replay ? t('doneReplay', { n: done.boxes }) : t('doneTitle', { n: done.boxes })}
      </p>
      {done.groups.map((group) => (
        <div key={group.handoverId} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-mono font-bold text-brand-700">{group.clientCode}</span>
          <span>{t('boxesN', { n: group.boxes })}</span>
          <a
            href={`/api/handovers/${group.handoverId}/act`}
            target="_blank"
            rel="noreferrer"
            className="btn-secondary btn-sm"
            data-testid="issue-act"
          >
            🖨 {t('act')}
          </a>
          <Link
            href={`/issue/berilgan?wh=${warehouseId}&h=${group.handoverId}`}
            className="btn-secondary btn-sm"
            data-testid="issue-undo"
          >
            ↩️ {t('undo')}
          </Link>
        </div>
      ))}
      <button type="button" className="btn-primary w-full" data-testid="issue-next" onClick={onNext}>
        {t('next')} →
      </button>
    </div>
  );
}
