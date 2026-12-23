'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { typedNumber } from '@/modules/wms/issue/counter-state';
import { returnIssuedAction, type ReturnActionResult } from '../actions';

interface Line {
  key: string;
  lotId: string;
  truckId: string | null;
  label: string;
  name: string;
  standing: number;
}

/**
 * «Qaytarish» — by number, like the handover itself: «he took 45, I typed 450»
 * is «400… back», whichever cartons those are. The reason is typed because it
 * is the only thing the next person will ask.
 */
export function ReturnForm({ handoverId, lines, open: startOpen }: { handoverId: string; lines: Line[]; open: boolean }) {
  const t = useTranslations('issue');
  const th = useTranslations('issue.handed');
  const router = useRouter();
  const [open, setOpen] = useState(startOpen);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numbers = lines.map((line) => ({ line, n: typedNumber(counts[line.key]) }));
  const wrong = numbers.some(({ line, n }) => n === null || n > line.standing);
  const total = numbers.reduce((sum, { n }) => sum + (n ?? 0), 0);
  const blocker = wrong ? t('giveFix') : total === 0 ? th('typeNumber') : reason.trim().length < 3 ? th('typeReason') : null;

  function refusal(code: Extract<ReturnActionResult, { ok: false }>['error']): string {
    switch (code) {
      case 'unauthenticated':
        return t('err.unauthenticated');
      case 'forbidden':
        return th('adminOnly');
      case 'not_found':
      case 'changed':
        return th('changed');
      case 'reason_required':
        return th('typeReason');
      case 'nothing_chosen':
        return th('typeNumber');
      case 'busy_retry':
        return t('err.busy_retry');
      case 'validation':
        return t('err.validation');
      case 'server_behind':
        return t('err.server_behind');
    }
  }

  async function send() {
    if (blocker || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await returnIssuedAction({
        handoverId,
        reason: reason.trim(),
        lines: numbers
          .filter(({ n }) => (n ?? 0) > 0)
          .map(({ line, n }) => ({ lotId: line.lotId, truckId: line.truckId, n, seen: line.standing })),
      });
      if (!res.ok) {
        setError(refusal(res.error));
        if (res.error === 'changed') router.refresh();
      }
      // On success the action revalidates: the page redraws this form for the
      // cartons that are left (its key is their numbers), or drops it.
    } catch {
      setError(t('err.offline'));
    } finally {
      setSending(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn-secondary btn-sm" data-testid="return-open" onClick={() => setOpen(true)}>
        ↩️ {t('undo')}
      </button>
    );
  }
  return (
    <div className="basis-full space-y-2 rounded-xl border border-line p-3" data-testid="return-form">
      <p className="text-xs text-ink-500">{th('returnHint')}</p>
      {numbers.map(({ line, n }) => (
        <div key={line.key} className="flex items-center gap-2">
          <span className="min-w-0 flex-1">
            <span className="font-mono font-bold">{line.label}</span>{' '}
            <span className="text-ink-500">{t('boxesN', { n: line.standing })}</span>
            <span className="block truncate text-xs text-ink-500">{line.name}</span>
          </span>
          <span className="w-20 shrink-0">
            <input
              className={`input text-center font-mono text-lg font-extrabold ${n === null || n > line.standing ? '!border-bad text-bad' : ''}`}
              inputMode="numeric"
              autoComplete="off"
              placeholder="0"
              aria-label={t('countOf', { lot: line.label })}
              data-testid={`return-count-${line.key}`}
              value={counts[line.key] ?? ''}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setCounts({ ...counts, [line.key]: e.target.value })}
            />
          </span>
          <button
            type="button"
            className={`btn-sm min-h-12 shrink-0 ${n === line.standing ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setCounts({ ...counts, [line.key]: String(line.standing) })}
          >
            {t('all')}
          </button>
        </div>
      ))}
      <input
        className="input"
        placeholder={th('reason')}
        aria-label={th('reason')}
        maxLength={500}
        data-testid="return-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {error && (
        <p className="rounded-lg bg-bad/10 p-2 text-sm font-semibold text-bad" role="alert" data-testid="return-error">
          {error}
        </p>
      )}
      <button
        type="button"
        className="btn-primary w-full"
        data-testid="return-send"
        disabled={sending || blocker !== null}
        onClick={() => void send()}
      >
        {sending ? t('giving') : (blocker ?? `↩️ ${th('send', { n: total })}`)}
      </button>
    </div>
  );
}
