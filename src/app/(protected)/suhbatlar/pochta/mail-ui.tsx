'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { MailConfig } from '@/modules/wms/agent-mail/config';
import { redraftMailAction, rejectMailAction, saveMailAction, sendMailAction } from './actions';

type Said = { ok: boolean; text: string } | null;
const Line = ({ said, id }: { said: Said; id: string }) =>
  said ? (
    <p className={`break-words text-sm ${said.ok ? 'text-good' : 'text-bad'}`} role="status" data-testid={id}>
      {said.text}
    </p>
  ) : null;

/** The switch, the «by itself» box and the signature. A refusal keeps what was typed (#377). */
export function MailSettings({ config }: { config: MailConfig }) {
  const t = useTranslations('agentMail');
  const [on, setOn] = useState(config.on);
  const [auto, setAuto] = useState(config.auto);
  const [signature, setSignature] = useState(config.signature);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  async function save() {
    setBusy(true);
    setSaid(null);
    const { error } = await saveMailAction({ on, auto, signature }).catch(() => ({ error: 'failed' as const }));
    setBusy(false);
    setSaid(error ? { ok: false, text: error === 'forbidden' ? t('redraftSaid.forbidden') : t(`saveError.${error}`) } : { ok: true, text: t('saved') });
  }
  return (
    <section className="card space-y-3" data-testid="mail-settings">
      <h2 className="text-lg font-bold">{t('settings')}</h2>
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="mail-on" />
        {t('on')}
      </label>
      <div>
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} data-testid="mail-auto" />
          {t('auto')}
        </label>
        <p className="text-xs text-ink-500">{t('autoHint')}</p>
      </div>
      <label className="block text-sm font-semibold">
        {t('signature')}
        <textarea className="input mt-1 h-28" maxLength={500} value={signature} onChange={(e) => setSignature(e.target.value)} data-testid="mail-signature" />
      </label>
      <button type="button" className="btn-primary" disabled={busy} onClick={save} data-testid="mail-save">
        {t('save')}
      </button>
      <Line said={said} id="mail-saved" />
    </section>
  );
}

/** The answer as it would go, in a person's hands: sent, refused, or changed first. */
export function MailAnswer({ threadId, draftId, body, busy: writing }: { threadId: string; draftId: string | null; body: string; busy: boolean }) {
  const t = useTranslations('agentMail');
  const [text, setText] = useState(body);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  async function send() {
    setBusy(true);
    setSaid(null);
    const { outcome, why } = await sendMailAction({ threadId, draftId, body: text }).catch(() => ({ outcome: 'failed' as const, why: null }));
    setBusy(false);
    setSaid({ ok: outcome === 'sent', text: `${t(`press.${outcome}`)}${why ? `: ${why}` : ''}` });
  }
  async function reject() {
    if (!draftId) return;
    setBusy(true);
    const { outcome } = await rejectMailAction({ threadId, draftId }).catch(() => ({ outcome: 'failed' as const }));
    setBusy(false);
    if (outcome !== 'done') setSaid({ ok: false, text: t(`press.${outcome}`) });
  }
  return (
    <div className="space-y-2">
      <textarea className="input h-72" aria-label={t('answer')} value={text} onChange={(e) => setText(e.target.value)} disabled={writing} data-testid="mail-answer" />
      <p className="text-xs text-ink-500">{t('answerHint')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={busy || writing || text.trim() === ''} onClick={send} data-testid="mail-send">
          {t('send')}
        </button>
        {draftId && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={reject} data-testid="mail-reject">
            {t('reject')}
          </button>
        )}
      </div>
      <Line said={said} id="mail-said" />
    </div>
  );
}

/** What the AI should say, in a person's own words — or that the files' figures are right. */
export function MailRedraft({ threadId, files, busy: writing }: { threadId: string; files: boolean; busy: boolean }) {
  const t = useTranslations('agentMail');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  async function ask(confirmFiles: boolean) {
    setBusy(true);
    setSaid(null);
    const { outcome } = await redraftMailAction({ threadId, instruction: text, confirmFiles }).catch(() => ({ outcome: 'failed' as const }));
    setBusy(false);
    setSaid({ ok: outcome === 'queued', text: t(`redraftSaid.${outcome}`) });
    if (outcome === 'queued') setText('');
  }
  return (
    <section className="card space-y-2" data-testid="mail-redraft">
      <h2 className="font-bold">{t('instruction')}</h2>
      <p className="text-xs text-ink-500">{t('instructionHint')}</p>
      <textarea className="input h-28" aria-label={t('instruction')} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} data-testid="mail-instruction" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" disabled={busy || writing} onClick={() => ask(false)} data-testid="mail-ask">
          🤖 {t('redraft')}
        </button>
        {files && (
          <button type="button" className="btn-secondary" disabled={busy || writing} onClick={() => ask(true)} data-testid="mail-files-ok">
            📎 {t('filesOk')}
          </button>
        )}
      </div>
      <Line said={said} id="mail-asked" />
    </section>
  );
}
