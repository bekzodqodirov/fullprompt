'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { StopScope } from '@/modules/platform/clients/contact-stops';
import { agentGreetingApproveAction, agentGreetingPauseAction, agentStopLiftAction } from '@/modules/wms/agent/first-actions';
import { FRIDAY_TEXT_MAX, type FridayTexts } from '@/modules/wms/agent/friday-rules';
import { Feedback, useAction } from '../agent-ui';

/** The two texts and the approval. Controlled, so a refusal keeps what was typed. */
export function GreetingForm(props: { texts: FridayTexts; running: boolean; mayApprove: boolean; mayPause: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction({ max: FRIDAY_TEXT_MAX });
  const [uz, setUz] = useState(props.texts.uz);
  const [ru, setRu] = useState(props.texts.ru);
  const changed = uz.trim() !== props.texts.uz || ru.trim() !== props.texts.ru;
  const box = (lang: 'uz' | 'ru', value: string, set: (v: string) => void) => (
    <label className="block">
      <span className="label">{t(`yozishi.text.${lang}`)}</span>
      <textarea
        className="input h-28 py-2 text-base"
        value={value}
        onChange={(e) => set(e.target.value)}
        disabled={!props.mayApprove || pending}
        data-testid={`greeting-text-${lang}`}
      />
    </label>
  );
  return (
    <div className="space-y-3">
      {box('uz', uz, setUz)}
      {box('ru', ru, setRu)}
      <div className="flex flex-wrap gap-2">
        {props.mayApprove && (
          <button
            type="button"
            className="btn-primary"
            disabled={pending || (props.running && !changed)}
            onClick={() => run(() => agentGreetingApproveAction(uz, ru))}
            data-testid="greeting-approve"
          >
            {t('yozishi.approve')}
          </button>
        )}
        {props.running && props.mayPause && (
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(() => agentGreetingPauseAction())} data-testid="greeting-pause">
            {t('yozishi.pause')}
          </button>
        )}
      </div>
      {!props.mayApprove && <p className="text-xs text-ink-500">{t('yozishi.readOnly')}</p>}
      <Feedback error={error} note={note} />
    </div>
  );
}

/** Two presses: the customer asked not to be written to. */
export function StopLiftButton({ tgUserId, scope }: { tgUserId: string; scope: StopScope }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [sure, setSure] = useState(false);
  return (
    <div className="shrink-0">
      <button
        type="button"
        className="btn-secondary btn-sm"
        disabled={pending}
        onClick={() => (sure ? run(() => agentStopLiftAction(tgUserId, scope)) : setSure(true))}
        data-testid="stop-lift"
      >
        {t(sure ? 'yozishi.liftSure' : 'yozishi.lift')}
      </button>
      <Feedback error={error} note={note} />
    </div>
  );
}
