'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { agentOwnershipAction } from '@/modules/wms/agent/signal-actions';
import { Feedback, useAction } from '../agent-ui';

const MODES = ['seller', 'company', 'handover'] as const;
const PAYS = ['pay', 'shown'] as const;

type Mode = (typeof MODES)[number];
type Pay = (typeof PAYS)[number];

/** The three choices, one save. Controlled, so a refusal keeps what was typed; «Saqlash» waits for a difference. */
export function OwnershipForm(props: {
  ownership: Mode;
  pay: Pay;
  bigCustomerM3: number;
  max: number;
  editable: boolean;
  /** Nobody is in the hand-over rota: the third choice would hand nobody a client. */
  rotaEmpty: boolean;
  bigCustomerEmpty: boolean;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ max: props.max });
  const [mode, setMode] = useState<Mode>(props.ownership);
  const [pay, setPay] = useState<Pay>(props.pay);
  const [m3, setM3] = useState(String(props.bigCustomerM3));
  const locked = !props.editable || pending;
  const changed = mode !== props.ownership || pay !== props.pay || m3.trim() !== String(props.bigCustomerM3);
  const asks = Number(m3.trim() || '0') !== 0;
  return (
    <div className="card space-y-4" data-testid="egalik-form">
      <fieldset className="space-y-2" disabled={locked}>
        <legend className="label">{t('egalik.modeLabel')}</legend>
        {MODES.map((one) => (
          <label key={one} className="flex items-start gap-2 text-sm">
            <input type="radio" name="ownership" className="mt-1" checked={mode === one} onChange={() => setMode(one)} data-testid={`egalik-mode-${one}`} />
            <span className="min-w-0">
              <span className="font-semibold">{t(`egalik.mode.${one}`)}</span>
              <span className="block text-xs text-ink-500">{t(`egalik.modeHint.${one}`)}</span>
            </span>
          </label>
        ))}
        {mode === 'handover' && props.rotaEmpty && (
          <p className="text-sm text-warn" data-testid="egalik-rota-empty">
            {t('egalik.rotaEmpty')}
          </p>
        )}
      </fieldset>
      {/* The company's own clients carry no KPI at all, so there is nothing to pay or to show. */}
      {mode === 'seller' && (
        <fieldset className="space-y-2" disabled={locked}>
          <legend className="label">{t('egalik.payLabel')}</legend>
          {PAYS.map((one) => (
            <label key={one} className="flex items-start gap-2 text-sm">
              <input type="radio" name="pay" className="mt-1" checked={pay === one} onChange={() => setPay(one)} data-testid={`egalik-pay-${one}`} />
              <span className="min-w-0">{t(`egalik.pay.${one}`)}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="space-y-1">
        <label className="label" htmlFor="egalik-m3">
          {t('egalik.m3Label')}
        </label>
        <input id="egalik-m3" className="input" inputMode="numeric" value={m3} disabled={locked} onChange={(event) => setM3(event.target.value)} data-testid="egalik-m3" />
        <p className="text-xs text-ink-500">{t('egalik.m3Hint', { max: props.max })}</p>
        {asks && props.bigCustomerEmpty && (
          <p className="text-sm text-warn" data-testid="egalik-receiver-empty">
            {t('egalik.receiverEmpty')}
          </p>
        )}
      </div>
      <p className="text-xs text-ink-500">{t('egalik.when')}</p>
      {props.editable ? (
        <button type="button" className="btn-primary" disabled={pending || !changed} onClick={() => run(() => agentOwnershipAction({ ownership: mode, bigCustomerM3: m3, pay }))} data-testid="egalik-save">
          {t('save')}
        </button>
      ) : (
        <p className="text-xs text-ink-500">{t('egalik.readOnly')}</p>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}
