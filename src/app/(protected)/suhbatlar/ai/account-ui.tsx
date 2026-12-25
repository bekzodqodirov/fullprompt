'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  agentAccountStateAction,
  agentReserveAction,
  agentReserveCheckedAction,
  agentReserveRampAction,
  agentReserveSwitchAction,
} from '@/modules/wms/agent/account-actions';
import { Feedback, useAction } from './agent-ui';

/** «Telefonda nima ko'rdingiz» — drawn only while the number is in trouble; the service refuses it otherwise. */
export function AccountStateForm({ accountId, signedOut }: { accountId: string; signedOut: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [state, setState] = useState('');
  const [until, setUntil] = useState('');
  return (
    <div className="space-y-2" data-testid="agent-account-form">
      <label className="label" htmlFor="agent-account-state">
        {t('account.say')}
      </label>
      <select
        id="agent-account-state"
        className="input"
        value={state}
        disabled={pending}
        onChange={(event) => setState(event.target.value)}
        data-testid="agent-account-state"
      >
        <option value="">{t('account.pick')}</option>
        {!signedOut && <option value="limited">{t('account.state.limited')}</option>}
        {!signedOut && <option value="frozen">{t('account.state.frozen')}</option>}
        <option value="banned">{t('account.state.banned')}</option>
      </select>
      {state === 'limited' && (
        <div className="space-y-1">
          <label className="label" htmlFor="agent-account-until">
            {t('account.until')}
          </label>
          <input
            id="agent-account-until"
            type="date"
            className="input"
            value={until}
            disabled={pending}
            onChange={(event) => setUntil(event.target.value)}
            data-testid="agent-account-until"
          />
        </div>
      )}
      {state !== '' && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          onClick={() =>
            run(
              () => agentAccountStateAction(accountId, state, state === 'limited' ? until : ''),
              () => setState(''),
            )
          }
          data-testid="agent-account-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

export function ReserveForm({
  current,
  candidates,
}: {
  current: string;
  candidates: { id: string; label: string }[];
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [pick, setPick] = useState(current);
  return (
    <div className="space-y-2">
      <label className="label" htmlFor="agent-reserve-pick">
        {t('reserve.pick')}
      </label>
      <select
        id="agent-reserve-pick"
        className="input"
        value={pick}
        disabled={pending}
        onChange={(event) => setPick(event.target.value)}
        data-testid="agent-reserve-pick"
      >
        <option value="">{t('reserve.nobody')}</option>
        {candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      {pick !== current && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          onClick={() => run(() => agentReserveAction(pick))}
          data-testid="agent-reserve-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

export function ReserveRampForm({ perDay, max }: { perDay: number; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ max });
  const [value, setValue] = useState(String(perDay));
  return (
    <div className="space-y-1">
      <label className="label" htmlFor="agent-reserve-ramp">
        {t('reserve.ramp')}
      </label>
      <input
        id="agent-reserve-ramp"
        className="input"
        inputMode="numeric"
        value={value}
        disabled={pending}
        onChange={(event) => setValue(event.target.value)}
        data-testid="agent-reserve-ramp"
      />
      <p className="text-xs text-ink-500">{t('reserve.rampHint', { max })}</p>
      {value.trim() !== String(perDay) && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          onClick={() => run(() => agentReserveRampAction(value))}
          data-testid="agent-reserve-ramp-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

export function ReserveCheckedButton() {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        onClick={() => run(() => agentReserveCheckedAction())}
        data-testid="agent-reserve-checked"
      >
        {t('reserve.checked')}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}

/** The move to the reserve number. Asked twice: the chats stay on the old one, and nothing brings them back. */
export function ReserveSwitchButton({ perDay }: { perDay: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <p className="text-xs text-ink-500">{t('reserve.switchHint')}</p>
      <button
        type="button"
        className="btn-danger"
        disabled={pending}
        data-testid="agent-reserve-switch"
        onClick={() => {
          if (!window.confirm(t('reserve.switchConfirm', { perDay }))) return;
          run(() => agentReserveSwitchAction());
        }}
      >
        {t('reserve.switch')}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}
