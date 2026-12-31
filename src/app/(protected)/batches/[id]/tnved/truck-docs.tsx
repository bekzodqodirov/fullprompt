'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AttachmentsPanel } from '@/components/attachments-panel';
import { docIcon, DocReasons } from '@/components/doc-needs';
import { banNeedsPass, dirOf, isAsked, isBanKind } from '@/modules/wms/docrules/rule';
import type { TruckDocItem, TruckDocs } from '@/modules/wms/docrules/truck';
import { addTruckDocFileAction, setTruckDocAction } from './doc-actions';

const codelessCap = 5;

/** «Kerakli hujjatlar» — what this truck's goods need before it leaves (docs/TOVAR-HUJJATLARI.md §4). */
export function TruckDocsPanel({ batchId, docs, mayAttach, mayPass }: { batchId: string; docs: TruckDocs; mayAttach: boolean; mayPass: boolean }) {
  const t = useTranslations('docRules');
  const asked = docs.items.filter((item) => isAsked(item.level));
  const rest = docs.items.filter((item) => !isAsked(item.level));
  const open = asked.filter((item) => item.open).length;
  return (
    <section id="kerakli" className="card max-w-3xl scroll-mt-20 space-y-3" data-testid="truck-docs" data-open={open}>
      <h2 className="text-lg font-bold">🧾 {t('title')}</h2>
      {asked.length === 0 ? (
        <p className="text-sm text-ink-500">{t(docs.codeless.length > 0 ? 'noneCoded' : 'none')}</p>
      ) : (
        <p className={`text-sm font-semibold ${open > 0 ? 'text-warn' : 'text-good'}`} data-testid="truck-docs-state">
          {open > 0 ? t('openCount', { n: open }) : `✅ ${t('allDone')}`}
        </p>
      )}
      {docs.codeless.length > 0 && (
        <p className="rounded-lg bg-warn/10 p-2 text-sm text-warn [overflow-wrap:anywhere]" data-testid="truck-docs-codeless">
          ⚠ {t('codeless', { n: docs.codeless.length })}: {docs.codeless.slice(0, codelessCap).join(', ')}
          {docs.codeless.length > codelessCap ? '…' : ''}
        </p>
      )}
      {docs.dirs.map((dir) => {
        const items = asked.filter((item) => dirOf(item.kind) === dir);
        if (items.length === 0) return null;
        return (
          <div key={dir} className="space-y-2" data-testid={`truck-docs-${dir}`}>
            <h3 className="font-semibold">{t(`dir.${dir}`)}</h3>
            <ul className="space-y-2">
              {items.map((item) => (
                <DocItem key={item.kind} batchId={batchId} item={item} mayAttach={mayAttach} mayPass={mayPass} />
              ))}
            </ul>
          </div>
        );
      })}
      {(rest.length > 0 || docs.near.length > 0) && (
        <details className="text-sm" data-testid="truck-docs-rest">
          <summary className="cursor-pointer text-ink-500">{t('rest')}</summary>
          <ul className="mt-2 space-y-2">
            {rest.map((item) => (
              <li key={item.kind} className="min-w-0 [overflow-wrap:anywhere]">
                <b>
                  {docIcon(item.kind, item.level)} {t(`kinds.${item.kind}`)}
                </b>
                {item.level === 'later' ? ` (${t('later')})` : ''}: {item.codes.map((c) => c.code).join(', ')}
                <p className="text-xs text-ink-500">{t(`how.${item.kind}`)}</p>
              </li>
            ))}
            {docs.near.map((row) => (
              <li key={row.code} className="text-xs text-ink-500">
                {row.code}: {t('near', { kinds: row.kinds.map((kind) => t(`kinds.${kind}`)).join(', ') })}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-xs text-ink-500">{t('always')}</p>
    </section>
  );
}

function DocItem({ batchId, item, mayAttach, mayPass }: { batchId: string; item: TruckDocItem; mayAttach: boolean; mayPass: boolean }) {
  const t = useTranslations('docRules');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const done = item.check !== null && !item.check.stale;
  const press = (state: 'ready' | 'not_needed' | null) =>
    start(async () => {
      setError(null);
      try {
        const res = await setTruckDocAction(batchId, item.kind, state, note);
        if (res.ok) {
          setAsking(false);
          setNote('');
        } else setError(res.error);
      } catch {
        setError('failed');
      }
    });
  return (
    <li
      className={`min-w-0 space-y-1 rounded-lg border p-2 text-sm [overflow-wrap:anywhere] ${done ? 'border-line' : isBanKind(item.kind) ? 'border-bad' : 'border-warn'}`}
      data-testid="truck-doc"
      data-kind={item.kind}
      data-level={item.level}
      data-open={item.open}
    >
      <p className={`font-semibold ${!done && isBanKind(item.kind) ? 'text-bad' : ''}`}>
        {done ? '✅' : docIcon(item.kind, item.level)} {t(`kinds.${item.kind}`)}
        {item.level === 'maybe' ? ` (${t(isBanKind(item.kind) ? 'maybeBan' : 'maybe')})` : ''}
      </p>
      <p className="text-xs text-ink-700">{t(`how.${item.kind}`)}</p>
      <ul className="text-xs">
        {item.codes.map((c) => (
          <li key={c.code}>
            <span className="font-mono">{c.code}</span> · {c.names.slice(0, 3).join(', ')}
            {c.names.length > 3 ? ` +${c.names.length - 3}` : ''}
          </li>
        ))}
      </ul>
      <details>
        <summary className="cursor-pointer text-xs text-ink-500">{t('why')}</summary>
        <DocReasons reasons={item.reasons} />
      </details>
      {item.check && (
        <p className={`text-xs ${item.check.stale ? 'font-semibold text-warn' : 'text-good'}`} data-testid="truck-doc-check">
          {item.check.stale ? `⚠ ${t('stale')} ` : ''}
          {item.check.onPrixods ? t('onPrixods') : t(item.check.state === 'ready' ? 'readyBy' : 'notNeededBy', { name: item.check.by ?? '—' })}
          {item.check.note ? `: ${item.check.note}` : ''}
        </p>
      )}
      {item.prixodFiles.map((file) => (
        <a key={file.id} href={`/api/attachments/${file.id}`} download className="block text-xs text-brand-700 underline">
          📎 {file.fileName}
        </a>
      ))}
      {(mayAttach || item.files.length > 0) && (
        <div data-testid="truck-doc-files">
          <AttachmentsPanel
            entityType="batch"
            entityId={batchId}
            initial={item.files}
            editable={mayAttach}
            onAdd={(file) =>
              void addTruckDocFileAction(batchId, item.kind, file.id)
                .then((res) => setError(res.ok ? null : res.error))
                .catch(() => setError('failed'))
            }
            // The file took its tie with it; an answer it gave goes too.
            onRemove={() => router.refresh()}
          />
          {isBanKind(item.kind) && item.files.length > 0 && !done && <p className="mt-1 text-xs text-warn">{t('banFile')}</p>}
        </div>
      )}
      {error && (
        <p className="text-xs font-semibold text-bad" role="alert">
          ⚠ {t(`errors.${error}` as 'errors.failed')}
        </p>
      )}
      {item.check?.onPrixods ? null : done ? (
        <button type="button" className="text-xs underline" disabled={pending} data-testid="truck-doc-undo" onClick={() => press(null)}>
          ↩ {t('undo')}
        </button>
      ) : asking ? (
        <div className="space-y-2">
          <input
            className="input text-base"
            aria-label={t('reason')}
            placeholder={t('reason')}
            value={note}
            maxLength={300}
            data-testid="truck-doc-note"
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={pending || note.trim().length < 3}
              data-testid="truck-doc-note-save"
              onClick={() => press('not_needed')}
            >
              {t('save')}
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => setAsking(false)}>
              {t('cancel')}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {(mayPass || !banNeedsPass(item.kind, item.level, 'ready')) && (
            <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="truck-doc-ready" onClick={() => press('ready')}>
              ✓ {t(isBanKind(item.kind) ? 'permitReady' : 'ready')}
            </button>
          )}
          {(mayPass || !banNeedsPass(item.kind, item.level, 'not_needed')) && (
            <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="truck-doc-skip" onClick={() => setAsking(true)}>
              {t(isBanKind(item.kind) ? 'notThat' : 'notNeeded')}
            </button>
          )}
          {!mayPass && isBanKind(item.kind) && <p className="w-full text-xs text-warn">{t('banPass')}</p>}
        </div>
      )}
    </li>
  );
}
