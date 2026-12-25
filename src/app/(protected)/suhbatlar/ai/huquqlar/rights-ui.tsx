'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  agentCheckSeenAction,
  agentGuardSettingsAction,
  agentReadyTextsAction,
  agentRestoreRightAction,
  agentRightAction,
  agentShadowMarkAction,
  agentStopMoneyAction,
  agentTextApprovalAction,
  agentUseMarkAction,
} from '@/modules/wms/agent/rights-actions';
import type { ActPosition } from '@/modules/wms/agent/acts';
import { Feedback, useAction } from '../agent-ui';
import { NOTE_KEYS } from './words';

/** «Huquqlar»'s presses (stage 3b). Controlled inputs, a refusal in words, nothing typed is lost on one. */

function Answer({ error, note }: { error: string | null; note: string | null }) {
  const t = useTranslations('agentAi');
  const key = note ? NOTE_KEYS[note] : undefined;
  return <Feedback error={error} note={key ? t(key) : note} />;
}

export function RightSelect({
  action,
  label,
  position,
  positions,
  later = [],
}: {
  action: string;
  label: string;
  position: ActPosition;
  positions: readonly ActPosition[];
  /** Places this act will have and does not yet: drawn, so nobody looks for them, and not selectable. */
  later?: readonly ActPosition[];
}) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [value, setValue] = useState(position);
  // The server's answer is the row's truth: a press that landed (or a colleague's) redraws the select.
  const [seen, setSeen] = useState(position);
  if (seen !== position) {
    setSeen(position);
    setValue(position);
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="input w-auto min-w-40"
          aria-label={label}
          value={value}
          disabled={pending}
          onChange={(e) => setValue(e.target.value as ActPosition)}
          data-testid="agent-right-select"
        >
          {positions.map((p) => (
            <option key={p} value={p}>
              {t(`holat.${p}`)}
            </option>
          ))}
          {later.map((p) => (
            <option key={`later:${p}`} value={`later:${p}`} disabled>
              {t('huquqLater', { holat: t(`holat.${p}`) })}
            </option>
          ))}
        </select>
        {value !== position && (
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={pending}
            onClick={() => run(() => agentRightAction(action, value))}
            data-testid="agent-right-save"
          >
            {t('huquqSave')}
          </button>
        )}
      </div>
      <Answer error={error} note={note} />
    </div>
  );
}

/** `acts`: what the reply did, named — with several, 👎 asks which one was wrong (the others stay as they are). */
export function UseMarkButtons({ draftId, acts }: { draftId: string; acts: readonly { key: string; name: string }[] }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary btn-sm"
          disabled={pending}
          onClick={() => run(() => agentUseMarkAction(draftId, 'seen'))}
          data-testid="agent-use-seen"
        >
          👍 {t('useSeen')}
        </button>
        {(acts.length > 1 ? acts : [null]).map((act) => (
          <button
            key={act?.key ?? 'whole'}
            type="button"
            className="btn-secondary btn-sm"
            disabled={pending}
            onClick={() => {
              if (window.confirm(t('autoBadConfirm'))) run(() => agentUseMarkAction(draftId, 'mistake', act?.key));
            }}
            data-testid="agent-use-mistake"
          >
            👎 {act ? t('useMistakeOf', { name: act.name }) : t('useMistake')}
          </button>
        ))}
      </div>
      <Answer error={error} note={note} />
    </div>
  );
}

export function ShadowMarkButtons({ draftId }: { draftId: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {(['new_right', 'old_right', 'both_wrong'] as const).map((mark) => (
          <button
            key={mark}
            type="button"
            className="btn-secondary btn-sm"
            disabled={pending}
            onClick={() => run(() => agentShadowMarkAction(draftId, mark))}
            data-testid={`agent-shadow-${mark}`}
          >
            {t(`solishtirMark.${mark}`)}
          </button>
        ))}
      </div>
      <Answer error={error} note={note} />
    </div>
  );
}

type GuardValues = { mode: string; tier: string; strongTier: string; dailyLimit: string };

export function GuardForm({ stored, editable, max }: { stored: GuardValues; editable: boolean; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [values, setValues] = useState(stored);
  // As the select above: what the server stores redraws the boxes, and the «saved» line under them stays.
  const [seen, setSeen] = useState(stored);
  if ((Object.keys(stored) as (keyof GuardValues)[]).some((k) => seen[k] !== stored[k])) {
    setSeen(stored);
    setValues(stored);
  }
  const changed = (Object.keys(stored) as (keyof GuardValues)[]).some((k) => values[k].trim() !== stored[k]);
  const set = (patch: Partial<GuardValues>) => setValues((v) => ({ ...v, ...patch }));
  const off = !editable || pending;
  return (
    <div className="space-y-3" data-testid="agent-guard-form">
      <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          checked={values.mode === 'shadow'}
          disabled={off}
          onChange={(e) => set({ mode: e.target.checked ? 'shadow' : 'old' })}
          data-testid="agent-guard-mode"
        />
        {t('olchovMode')}
      </label>
      {(['tier', 'strongTier'] as const).map((k) => (
        <label key={k} className="block space-y-1 text-sm">
          <span className="text-ink-700">{t(`olchov.${k}`)}</span>
          <select
            className="input"
            value={values[k]}
            disabled={off}
            onChange={(e) => set({ [k]: e.target.value })}
            data-testid={`agent-guard-${k}`}
          >
            <option value="fast">{t('olchov.fast')}</option>
            <option value="heavy">{t('olchov.heavy')}</option>
          </select>
        </label>
      ))}
      <label className="block space-y-1 text-sm">
        <span className="text-ink-700">{t('olchovLimit', { max })}</span>
        <input
          className="input"
          inputMode="numeric"
          value={values.dailyLimit}
          disabled={off}
          onChange={(e) => set({ dailyLimit: e.target.value })}
          data-testid="agent-guard-limit"
        />
      </label>
      {editable && changed && (
        <button
          type="button"
          className="btn-primary"
          disabled={pending}
          onClick={() => run(() => agentGuardSettingsAction(values))}
          data-testid="agent-guard-save"
        >
          {t('huquqSave')}
        </button>
      )}
      <Answer error={error} note={note} />
    </div>
  );
}

/** One press with its answer under it — the small doors of the second part, one shape. */
function PressButton({
  label,
  confirm,
  primary,
  testId,
  press,
}: {
  label: string;
  confirm?: string;
  primary?: boolean;
  testId: string;
  press: Parameters<ReturnType<typeof useAction>['run']>[0];
}) {
  const { pending, error, note, run } = useAction();
  return (
    <div className="space-y-2">
      <button
        type="button"
        className={primary ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
        disabled={pending}
        onClick={() => {
          if (!confirm || window.confirm(confirm)) run(press);
        }}
        data-testid={testId}
      >
        {label}
      </button>
      <Answer error={error} note={note} />
    </div>
  );
}

export function StopMoneyButton({ stopped }: { stopped: boolean }) {
  const t = useTranslations('agentAi');
  return (
    <PressButton
      label={stopped ? t('stopNarxOff') : t('stopNarxOn')}
      confirm={stopped ? t('stopNarxOffConfirm') : undefined}
      testId="agent-stop-money"
      press={() => agentStopMoneyAction(!stopped)}
    />
  );
}

export function RestoreButton({ action }: { action: string }) {
  const t = useTranslations('agentAi');
  return <PressButton label={t('stepRestore')} testId="agent-right-restore" press={() => agentRestoreRightAction(action)} />;
}

export function ReadyTextsSwitch({ on }: { on: boolean }) {
  const t = useTranslations('agentAi');
  return (
    <PressButton
      label={on ? t('matnOff') : t('matnOn')}
      primary={!on}
      testId="agent-texts-switch"
      press={() => agentReadyTextsAction(!on)}
    />
  );
}

export function TextApproval({ kind, locale, seen, approved }: { kind: string; locale: string; seen: string; approved: boolean }) {
  const t = useTranslations('agentAi');
  return (
    <PressButton
      label={approved ? t('matnWithdraw') : t('matnApprove')}
      primary={!approved}
      testId="agent-text-approve"
      press={() => agentTextApprovalAction(kind, locale, seen, !approved)}
    />
  );
}

export function CheckSeenButton({ id }: { id: string }) {
  const t = useTranslations('agentAi');
  return <PressButton label={t('tungiSeen')} testId="agent-check-seen" press={() => agentCheckSeenAction(id)} />;
}
