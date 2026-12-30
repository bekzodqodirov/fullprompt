'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { sendClientSmsAction } from '@/app/(protected)/admin/clients/sms-actions';
import { smsWords } from './sms-words';

/** One press, one paid SMS: asked first, with the number it goes to. */
export function ClientSmsButton({ clientId, phone }: { clientId: string; phone: string }) {
  const t = useTranslations('clientSms');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  async function press() {
    if (!window.confirm(t('confirm', { phone: `+${phone}` }))) return;
    setBusy(true);
    setSaid(null);
    const { outcome } = await sendClientSmsAction(clientId).catch(() => ({ outcome: 'unknown' as const }));
    setBusy(false);
    setSaid({ ok: outcome === 'sent' || outcome === 'waiting', text: smsWords(t)[outcome] });
  }
  return (
    <>
      <button
        type="button"
        className="btn-secondary w-full disabled:opacity-60"
        disabled={busy}
        onClick={() => void press()}
        data-testid="client-sms-send"
      >
        {busy ? '…' : t('send')}
      </button>
      {said && (
        <p role="status" className={`text-sm ${said.ok ? 'text-good' : 'text-bad'}`} data-testid="client-sms-said">
          {said.text}
        </p>
      )}
    </>
  );
}
