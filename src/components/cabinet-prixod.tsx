'use client';

import { useRef, useState } from 'react';
import type { CabinetPrixod } from '@/modules/wms/client-cabinet/prixods';
import { boxWord, type ClientLabels } from '@/modules/platform/telegram/client-labels';
import { groupDigits, roundKg, roundM3 } from '@/modules/platform/telegram/format';

/**
 * A prixod still in China, with what is asked of the client (0183): is the weight right, who clears customs, the invoice.
 * One press each; the screen re-reads the server's answer rather than believing its own.
 */
export function CabinetPrixodCard({
  prixod,
  t,
  locale,
  initData,
  reload,
}: {
  prixod: CabinetPrixod;
  t: ClientLabels;
  locale: string | null;
  initData: string;
  reload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const run = async (send: () => Promise<{ text: string; bad: boolean } | null>) => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    try {
      setSaid(await send());
      await reload();
    } catch {
      setSaid({ text: t.sideFailed, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const answer = (body: Record<string, unknown>, done: string | null) =>
    run(async () => {
      const res = await fetch('/api/cabinet/prixod', {
        method: 'POST',
        headers: { 'x-telegram-init-data': initData, 'content-type': 'application/json' },
        body: JSON.stringify({ receiptId: prixod.receiptId, ...body }),
        cache: 'no-store',
      });
      const out = (await res.json().catch(() => null)) as { outcome?: string } | null;
      if (!res.ok || out?.outcome === 'busy') return { text: t.confirmFailed, bad: true };
      if (out?.outcome === 'stale' || out?.outcome === 'unknown') return { text: t.confirmStale, bad: true };
      if (out?.outcome === 'known') return { text: t.sideKnown, bad: false };
      return done ? { text: done, bad: false } : null;
    });
  const upload = (file: File) =>
    run(async () => {
      const form = new FormData();
      form.set('receiptId', prixod.receiptId);
      form.set('file', file);
      const res = await fetch('/api/cabinet/invoice', { method: 'POST', headers: { 'x-telegram-init-data': initData }, body: form });
      if (res.ok) return { text: t.sideGot, bad: false };
      const why = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
      const words: Record<string, string> = { size: t.sideTooBig, type: t.sideNotType, ours: t.sideNotNeeded, full: t.sideFull, unknown: t.confirmStale };
      return { text: words[why ?? ''] ?? t.sideFailed, bad: true };
    });

  const customs =
    prixod.customs === 'ours' ? t.sideCustomsOurs
    : prixod.customs === 'client' ? t.sideCustomsYours
    : prixod.said === 'ours' ? t.sideSaidOurs
    : prixod.said === 'client' ? t.sideSaidYours
    : t.sideCustomsAsk;
  const invoice = prixod.invoice && { given: t.sideInvGiven, checking: t.sideInvChecking, missing: t.sideInvMissing }[prixod.invoice];

  return (
    <article className="cab-lot" data-testid="cab-prixod" data-receipt-id={prixod.receiptId}>
      <div className="cab-lot-head">
        <b>{prixod.number}</b>
        <small>{prixod.warehouse}</small>
      </div>
      <ul className="cab-prixod-lots">
        {prixod.lots.map((lot, i) => (
          <li key={i}>
            {lot.letter && <b>{lot.letter} · </b>}
            {lot.goods.length === 0 && `${lot.name} — `}
            {groupDigits(lot.boxes)} {boxWord(lot.boxes, locale)} · {groupDigits(roundKg(lot.kg))} {t.kg} · {groupDigits(roundM3(lot.m3))} {t.m3}
            {lot.goods.map((good, n) => (
              <span key={n} className="cab-prixod-good">
                {good.name}
                {good.pieces ? ` — ${groupDigits(good.pieces)} ${t.unitDona}` : ''}
              </span>
            ))}
          </li>
        ))}
      </ul>

      {prixod.check?.state === 'ask' && (
        <div className="cab-prixod-ask" data-testid="cab-prixod-check">
          <p>⚖️ {t.sideCheck}</p>
          <div className="cab-prixod-row">
            <button type="button" className="cab-btn" disabled={busy} data-testid="cab-check-yes" onClick={() => void answer({ kind: 'check', verdict: 'yes', tag: (prixod.check as { tag: string }).tag }, null)}>
              {t.confirmYes}
            </button>
            <button type="button" className="cab-btn cab-btn-plain" disabled={busy} data-testid="cab-check-no" onClick={() => void answer({ kind: 'check', verdict: 'no', tag: (prixod.check as { tag: string }).tag }, null)}>
              {t.confirmNo}
            </button>
          </div>
        </div>
      )}
      {prixod.check?.state === 'yes' && <p className="cab-prixod-line">{t.sideCheckedYes}</p>}
      {prixod.check?.state === 'no' && <p className="cab-prixod-line">{t.sideCheckedNo}</p>}

      <p className="cab-prixod-line" data-testid="cab-prixod-customs">{customs}</p>
      {prixod.mayChoose && (
        <div className="cab-prixod-row">
          {(['ours', 'client'] as const).map((one) => (
            <button
              key={one}
              type="button"
              className={`cab-btn${prixod.said === one ? '' : ' cab-btn-plain'}`}
              aria-pressed={prixod.said === one}
              disabled={busy}
              data-testid={`cab-customs-${one}`}
              onClick={() => void answer({ kind: 'customs', customs: one }, t.sideThanks)}
            >
              {prixod.said === one ? '✓ ' : ''}
              {one === 'ours' ? t.sideOursBtn : t.sideYoursBtn}
            </button>
          ))}
        </div>
      )}
      {invoice && <p className="cab-prixod-line" data-testid="cab-prixod-invoice">{invoice}</p>}
      {prixod.maySend && (
        <>
          <button type="button" className="cab-btn" disabled={busy} data-testid="cab-invoice-send" onClick={() => input.current?.click()}>
            {t.sideInvoiceBtn}
          </button>
          <input
            ref={input}
            type="file"
            hidden
            data-testid="cab-invoice-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void upload(file);
            }}
          />
        </>
      )}
      {said && (
        <p role="status" className="cab-prixod-line" data-bad={said.bad} data-testid="cab-prixod-said">
          {said.text}
        </p>
      )}
    </article>
  );
}
