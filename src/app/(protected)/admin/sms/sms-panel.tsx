'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { smsWords } from '@/components/sms-words';
import type { SmsConfig } from '@/modules/wms/client-sms/service';
import { SMS_TEXT_MAX, smsBody, smsParts, smsTidy } from '@/modules/wms/client-sms/text';
import { saveSmsAction, testSmsAction } from './actions';

/** The approved text and the switch. A refusal keeps what was typed (#377). */
export function SmsForm({ config, first }: { config: SmsConfig; first: string }) {
  const t = useTranslations('clientSms');
  const [on, setOn] = useState(config.on);
  const [text, setText] = useState(config.text ?? first);
  const [from, setFrom] = useState(String(config.hours.from));
  const [to, setTo] = useState(String(config.hours.to));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const errors: Record<string, string> = {
    bad_text: t('errorText'),
    bad_hours: t('errorHours'),
    not_configured: t('answer.not_configured'),
    no_text: t('errorNoText'),
    failed: t('errorFailed'),
  };
  async function save() {
    setBusy(true);
    setSaid(null);
    const { error } = await saveSmsAction({ on, text, from, to }).catch(() => ({ error: 'failed' as const }));
    setBusy(false);
    setSaid(error ? { ok: false, text: errors[error]! } : { ok: true, text: t('saved') });
  }
  return (
    <section className="card space-y-3" data-testid="sms-settings">
      <h2 className="text-lg font-bold">{t('textsTitle')}</h2>
      <p className="text-xs text-ink-500">{t('textsHint')}</p>
      <textarea
        className="input h-36 font-mono text-sm"
        aria-label={t('textsTitle')}
        maxLength={SMS_TEXT_MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
        data-testid="sms-text"
      />
      {text.trim() && <p className="text-xs text-ink-500">{t('parts', { count: smsParts(smsBody(smsTidy(text), 'GS1234')) })}</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-semibold">
          {t('hoursFrom')}
          <input className="input mt-1" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="sms-from" />
        </label>
        <label className="text-sm font-semibold">
          {t('hoursTo')}
          <input className="input mt-1" inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value)} data-testid="sms-to" />
        </label>
      </div>
      <p className="text-xs text-ink-500">{t('hoursHint')}</p>
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="sms-on" />
        {t('switch')}
      </label>
      <p className="text-xs text-ink-500">{t('switchHint')}</p>
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()} data-testid="sms-save">
        {t('save')}
      </button>
      {said && (
        <p role="status" className={`text-sm ${said.ok ? 'text-good' : 'text-bad'}`} data-testid="sms-saved">
          {said.text}
        </p>
      )}
    </section>
  );
}

export function SmsTest() {
  const t = useTranslations('clientSms');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  async function send() {
    setBusy(true);
    setSaid(null);
    const { outcome } = await testSmsAction({ phone }).catch(() => ({ outcome: 'unknown' as const }));
    setBusy(false);
    setSaid({ ok: outcome === 'sent', text: smsWords(t)[outcome] });
  }
  return (
    <section className="card space-y-3" data-testid="sms-test">
      <h2 className="text-lg font-bold">{t('testTitle')}</h2>
      <p className="text-xs text-ink-500">{t('testHint')}</p>
      <input
        className="input"
        type="tel"
        placeholder="+998 90 123 45 67"
        aria-label={t('testPhone')}
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        data-testid="sms-test-phone"
      />
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void send()} data-testid="sms-test-send">
        {busy ? '…' : t('testSend')}
      </button>
      {said && (
        <p role="status" className={`text-sm ${said.ok ? 'text-good' : 'text-bad'}`} data-testid="sms-test-said">
          {said.text}
        </p>
      )}
    </section>
  );
}
