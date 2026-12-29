'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { docIcon } from '@/components/doc-needs';
import type { DocKind, DocLevel } from '@/modules/wms/docrules/rule';
import { setSentToAgentAction } from '../../batch-actions-server';

/**
 * «📤 Hujjatlar yuborildi» while papers are still open: the press is not taken before the person has read WHICH and
 * said why the invoice goes anyway. The server asks the same question for itself.
 */
export function SentWithOpenDocs({
  batchId,
  stamp,
  label,
  open,
}: {
  batchId: string;
  stamp: string;
  label: string;
  open: { kind: DocKind; level: DocLevel }[];
}) {
  const t = useTranslations('docRules');
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  if (!asking) {
    return (
      <button
        type="button"
        data-testid="tnved-sent-toggle"
        className="w-full rounded-lg border-2 border-dashed border-warn p-2.5 text-sm font-semibold text-ink-700"
        onClick={() => setAsking(true)}
      >
        📤 {label}
      </button>
    );
  }
  return (
    <form action={setSentToAgentAction} className="space-y-2 rounded-lg border border-warn bg-warn/10 p-3 text-sm" data-testid="sent-open-docs">
      <input type="hidden" name="batchId" value={batchId} />
      <input type="hidden" name="want" value="sent" />
      <input type="hidden" name="paperStamp" value={stamp} />
      <p className="font-semibold">⚠ {t('sentOpen')}</p>
      <ul className="[overflow-wrap:anywhere]">
        {open.map((item) => (
          <li key={item.kind}>
            {docIcon(item.kind, item.level)} {t(`kinds.${item.kind}`)}
          </li>
        ))}
      </ul>
      <p>
        <a className="underline" href="#kerakli">
          {t('goAnswer')}
        </a>
      </p>
      <label className="block">
        {t('sentReason')}
        <input
          className="input text-base"
          name="docsReason"
          value={reason}
          maxLength={300}
          data-testid="sent-docs-reason"
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary btn-sm" disabled={reason.trim().length < 3} data-testid="sent-docs-anyway">
          {t('sentAnyway')}
        </button>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setAsking(false)}>
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}
