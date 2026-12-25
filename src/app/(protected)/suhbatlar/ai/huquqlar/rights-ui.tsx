'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  agentGuardSettingsAction,
  agentRightAction,
  agentShadowMarkAction,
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

export function UseMarkButtons({ draftId }: { draftId: string }) {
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
        <button
          type="button"
          className="btn-secondary btn-sm"
          disabled={pending}
          onClick={() => {
            if (window.confirm(t('autoBadConfirm'))) run(() => agentUseMarkAction(draftId, 'mistake'));
          }}
          data-testid="agent-use-mistake"
        >
          👎 {t('useMistake')}
        </button>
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
