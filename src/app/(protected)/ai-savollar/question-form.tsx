'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { CaseAnswerRefusal } from '@/modules/wms/agent/case-answer';
import { myQuestionAnswerAction, myQuestionReleaseAction, type MyQuestionResult } from '@/modules/wms/agent/my-questions-actions';

const ERROR_KEYS: Record<CaseAnswerRefusal | 'unknown', string> = {
  not_ready: 'errors.not_ready',
  not_found: 'errors.not_found',
  agent_off: 'errors.agent_off',
  not_live: 'errors.not_live',
  not_question: 'errors.not_found',
  empty: 'errors.empty',
  too_long: 'errors.too_long',
  colleague_long: 'errors.too_long',
  contact: 'errors.contact',
  masked: 'errors.masked',
  colleague_money: 'errors.money',
  verbatim_shape: 'errors.verbatim',
  unknown: 'errors.unknown',
};

/** ✍️ and «↪️ Meniki emas». The box is controlled: a refusal is said under his words, which stay where they are (#377). */
export function QuestionForm({ caseId, verbatim }: { caseId: string; verbatim: boolean }) {
  const t = useTranslations('aiSavollar');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Extract<MyQuestionResult, { ok: false }> | null>(null);
  const press = async (work: () => Promise<MyQuestionResult>) => {
    setBusy(true);
    setFailed(null);
    try {
      const r = await work();
      if (!r.ok) setFailed(r);
    } catch {
      setFailed({ ok: false, error: 'unknown' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <label className="label" htmlFor={`answer-${caseId}`}>
        {verbatim ? t('answerCard') : t('answer')}
      </label>
      <textarea
        id={`answer-${caseId}`}
        className="input h-28"
        value={text}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
        data-testid="my-question-text"
      />
      {failed && (
        <p className="text-sm text-bad" data-testid="my-question-error">
          {t(ERROR_KEYS[failed.error], { read: failed.read ?? '' })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={busy || text.trim() === ''}
          onClick={() => press(() => myQuestionAnswerAction(caseId, text))}
          data-testid="my-question-send"
        >
          {t('send')}
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => press(() => myQuestionReleaseAction(caseId))} data-testid="my-question-release">
          ↪️ {t('release')}
        </button>
      </div>
    </div>
  );
}
