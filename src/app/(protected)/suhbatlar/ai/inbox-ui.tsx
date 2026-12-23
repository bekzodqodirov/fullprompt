'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { agentComplaintCloseAction, agentSignalAckAction } from '@/modules/wms/agent/signal-actions';
import { Feedback, useAction } from './agent-ui';

/**
 * «AI qutisi»'s own two presses — the bot's buttons on the same cards, through the same functions (inbox-door): the
 * card a press ended leaves the list with the page's redraw, so what it did is said by the list getting shorter.
 */

/** «✅ Shikoyat yopildi» — asked twice: closing is what lets the AI write to that customer by itself again. */
export function ComplaintCloseButton({ caseId }: { caseId: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [armed, setArmed] = useState(false);
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        data-testid="agent-complaint-close"
        onClick={() => (armed ? run(() => agentComplaintCloseAction(caseId)) : setArmed(true))}
      >
        ✅ {armed ? t('quti.closeConfirm') : t('quti.close')}
      </button>
      <Feedback error={error} note={note} />
    </div>
  );
}

/** «✅ Tekshirdim» on a signal. */
export function SignalAckButton({ signalId }: { signalId: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  return (
    <div className="space-y-2">
      <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="agent-signal-ack" onClick={() => run(() => agentSignalAckAction(signalId))}>
        ✅ {t('quti.ack')}
      </button>
      <Feedback error={error} note={note} />
    </div>
  );
}
