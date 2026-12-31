'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AttachmentsPanel } from '@/components/attachments-panel';
import { DocReasons, docIcon } from '@/components/doc-needs';
import { DOCUMENT_PHOTO } from '@/components/photo-grades';
import type { ReceiptDocItem } from '@/modules/wms/docrules/receipt';
import { banNeedsPass, dirOf, DOC_DIRECTIONS, isAsked, isBanKind } from '@/modules/wms/docrules/rule';
import { addReceiptDocFileAction, setReceiptDocAction } from './paper-actions';

const HOLDERS = ['us', 'client', 'factory', 'agent'] as const;

/**
 * «Kerakli hujjatlar» of one prixod (0181, docs/PRIXOD-TARTIBI.md part 2): what
 * stops it at the Chinese border and at ours, who is getting each paper and by
 * when. The truck's own list reads these answers and asks only for the rest.
 */
export function PapersPanel({
  receiptId, items, codeless, mayAnswer, mayPass, ownFileIds,
}: {
  receiptId: string;
  items: ReceiptDocItem[];
  /** Goods of its tarkib with no code yet, or no tarkib at all: nothing more can be said. */
  codeless: boolean;
  mayAnswer: boolean;
  mayPass: boolean;
  ownFileIds: string[];
}) {
  const t = useTranslations('docRules');
  const asked = items.filter((item) => isAsked(item.level));
  const open = asked.filter((item) => item.open).length;
  const rest = items.filter((item) => !isAsked(item.level));
  return (
    <section id="hujjatlar" className="card scroll-mt-20 space-y-3 !p-3 text-sm max-md:order-1" data-testid="receipt-papers" data-open={open}>
      <p className="section-title">🧾 {t('title')}</p>
      {codeless && (
        <p className="rounded-lg bg-warn/10 p-2 text-warn" data-testid="receipt-papers-codeless">
          ⚠ {t('prixodCodeless')}
        </p>
      )}
      {asked.length === 0 ? (
        !codeless && <p className="text-good">✅ {t('none')}</p>
      ) : (
        <p className={`font-semibold ${open > 0 ? 'text-warn' : 'text-good'}`}>
          {open > 0 ? t('prixodOpen', { n: open }) : `✅ ${t('allDone')}`}
        </p>
      )}
      {DOC_DIRECTIONS.map((dir) => {
        const here = asked.filter((item) => dirOf(item.kind) === dir);
        if (here.length === 0) return null;
        return (
          <div key={dir} className="space-y-2">
            <h3 className="font-semibold">{t(`dir.${dir}`)}</h3>
            <ul className="space-y-2">
              {here.map((item) => (
                <Paper key={item.kind} receiptId={receiptId} item={item} mayAnswer={mayAnswer} mayPass={mayPass} ownFileIds={ownFileIds} />
              ))}
            </ul>
          </div>
        );
      })}
      {rest.length > 0 && (
        <details>
          <summary className="cursor-pointer text-ink-500">{t('rest')}</summary>
          <ul className="mt-2 space-y-1 text-xs [overflow-wrap:anywhere]">
            {rest.map((item) => (
              <li key={item.kind}>
                {docIcon(item.kind, item.level)} {t(`kinds.${item.kind}`)}
                {item.level === 'later' ? ` (${t('later')})` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Paper({
  receiptId, item, mayAnswer, mayPass, ownFileIds,
}: {
  receiptId: string;
  item: ReceiptDocItem;
  mayAnswer: boolean;
  mayPass: boolean;
  ownFileIds: string[];
}) {
  const t = useTranslations('docRules');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [form, setForm] = useState<'waiting' | 'not_needed' | null>(null);
  const [note, setNote] = useState('');
  const [holder, setHolder] = useState<(typeof HOLDERS)[number]>(item.check?.holder ?? 'us');
  const [due, setDue] = useState(item.check?.due ?? '');
  const [error, setError] = useState<string | null>(null);
  const ban = isBanKind(item.kind);
  const done = item.check !== null && !item.check.stale && item.check.state !== 'waiting';
  const waiting = item.check?.state === 'waiting' && !item.check.stale;
  const send = (answer: Parameters<typeof setReceiptDocAction>[2]) =>
    start(async () => {
      setError(null);
      try {
        const res = await setReceiptDocAction(receiptId, item.kind, answer);
        if (res.ok) {
          setForm(null);
          setNote('');
          router.refresh();
        } else setError(res.error);
      } catch {
        setError('failed');
      }
    });
  const holderWord = { us: t('holder.us'), client: t('holder.client'), factory: t('holder.factory'), agent: t('holder.agent') };
  return (
    <li
      className={`min-w-0 space-y-1.5 rounded-lg border p-2 [overflow-wrap:anywhere] ${done ? 'border-line' : ban ? 'border-bad' : 'border-warn'}`}
      data-testid="receipt-paper"
      data-kind={item.kind}
      data-open={item.open}
    >
      <p className={`font-semibold ${!done && ban ? 'text-bad' : ''}`}>
        {done ? '✅' : waiting ? '⏳' : docIcon(item.kind, item.level)} {t(`kinds.${item.kind}`)}
        {item.level === 'maybe' ? ` (${t(ban ? 'maybeBan' : 'maybe')})` : ''}
      </p>
      <p className="text-xs text-ink-700">{t(`how.${item.kind}`)}</p>
      {item.said ? (
        <p className="text-xs text-ink-500">{t('clientSaid')}</p>
      ) : (
        <ul className="text-xs">
          {item.codes.map((c) => (
            <li key={c.code}>
              <span className="font-mono">{c.code}</span> · {c.names.slice(0, 3).join(', ')}
            </li>
          ))}
        </ul>
      )}
      {item.reasons.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-ink-500">{t('why')}</summary>
          <DocReasons reasons={item.reasons} />
        </details>
      )}
      {item.check && (
        <p className={`text-xs font-semibold ${item.check.stale || waiting ? 'text-warn' : 'text-good'}`} data-testid="receipt-paper-check">
          {item.check.stale ? `⚠ ${t('stale')} ` : ''}
          {item.check.state === 'waiting'
            ? t(item.check.due ? 'waitingDue' : 'waiting', {
                who: holderWord[item.check.holder ?? 'us'],
                day: (item.check.due ?? '').split('-').reverse().join('.'),
              })
            : t(item.check.state === 'ready' ? 'readyBy' : 'notNeededBy', { name: item.check.by })}
          {item.check.note ? `: ${item.check.note}` : ''}
        </p>
      )}
      {(mayAnswer || item.files.length > 0) && (
        <AttachmentsPanel
          entityType="receipt"
          entityId={receiptId}
          initial={item.files}
          attachable={mayAnswer}
          editable={false}
          removableIds={ownFileIds}
          photo={DOCUMENT_PHOTO}
          onAdd={(file) =>
            void addReceiptDocFileAction(receiptId, item.kind, file.id)
              .then((res) => (res.ok ? router.refresh() : setError(res.error)))
              .catch(() => setError('failed'))
          }
          onRemove={() => router.refresh()}
        />
      )}
      {error && (
        <p className="text-xs font-semibold text-bad" role="alert">
          ⚠ {t(`errors.${error}` as 'errors.failed')}
        </p>
      )}
      {mayAnswer &&
        (form ? (
          <div className="space-y-2">
            {form === 'waiting' ? (
              <div className="flex flex-wrap gap-2">
                <select className="input min-w-0 flex-1" value={holder} aria-label={t('holderLabel')} data-testid="receipt-paper-holder" onChange={(e) => setHolder(e.target.value as typeof holder)}>
                  {HOLDERS.map((one) => (
                    <option key={one} value={one}>
                      {holderWord[one]}
                    </option>
                  ))}
                </select>
                <input type="date" className="input min-w-0 flex-1" value={due} aria-label={t('dueLabel')} data-testid="receipt-paper-due" onChange={(e) => setDue(e.target.value)} />
              </div>
            ) : (
              <input className="input text-base" value={note} maxLength={300} placeholder={t('reason')} aria-label={t('reason')} data-testid="receipt-paper-note" onChange={(e) => setNote(e.target.value)} />
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={pending || (form === 'not_needed' && note.trim().length < 3)}
                data-testid="receipt-paper-save"
                onClick={() => send(form === 'waiting' ? { state: 'waiting', holder, due: due || null } : { state: 'not_needed', note })}
              >
                {t('save')}
              </button>
              <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => setForm(null)}>
                {t('cancel')}
              </button>
            </div>
          </div>
        ) : done ? (
          <button type="button" className="text-xs underline" disabled={pending} data-testid="receipt-paper-undo" onClick={() => send(null)}>
            ↩ {t('undo')}
          </button>
        ) : (
          <div className="flex flex-wrap gap-2">
            {(mayPass || !banNeedsPass(item.kind, item.level, 'ready')) && (
              <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="receipt-paper-ready" onClick={() => send({ state: 'ready' })}>
                ✓ {t(ban ? 'permitReady' : 'ready')}
              </button>
            )}
            {!ban && (
              <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="receipt-paper-wait" onClick={() => setForm('waiting')}>
                ⏳ {t('getting')}
              </button>
            )}
            {(mayPass || !banNeedsPass(item.kind, item.level, 'not_needed')) && (
              <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="receipt-paper-skip" onClick={() => setForm('not_needed')}>
                {t(ban ? 'notThat' : 'notNeeded')}
              </button>
            )}
            {!mayPass && ban && <p className="w-full text-xs text-warn">{t('banPass')}</p>}
          </div>
        ))}
    </li>
  );
}
