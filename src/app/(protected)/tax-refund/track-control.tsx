'use client';

import { createContext, useContext, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CopyChip } from '@/components/copy-chip';
import {
  TRACK_MARK,
  TRACK_NAME_MAX,
  TRACK_REASON_MIN,
  trackClosed,
  trackGroupName,
  type TrackFace,
  type TrackStage,
} from '@/modules/wms/receipts/tax-refund-track-rules';
import { moveTrackAction, placeInGroupAction, setAgentActiveAction, type TrackActionError, type TrackActionResult } from './actions';

/**
 * One prixod's refund: where it is, and the presses that move it — the same
 * control on the list and on the prixod card (0169). The factory's group is
 * NAMED here for copying into WeChat; nothing reads WeChat back.
 */
export interface TrackOptions {
  factories: { id: string; name: string; hasGroup: boolean; agentId: string | null }[];
  agents: { id: string; name: string }[];
}
const Options = createContext<TrackOptions>({ factories: [], agents: [] });

/** The pickers' lists once per page, not once per row. */
export function TrackOptionsProvider({ options, children }: { options: TrackOptions; children: React.ReactNode }) {
  return <Options.Provider value={options}>{children}</Options.Provider>;
}

const TONE: Record<TrackFace, string> = {
  none: 'text-bad',
  group: 'text-warn',
  agent: 'text-warn',
  // Never the brand colour: it is red, and this is good news.
  papers: 'text-ink-900',
  refunded: 'text-good',
  failed: 'text-ink-500',
};
/** One step on, one step back. */
const NEXT: Partial<Record<TrackFace, TrackStage>> = { agent: 'papers', papers: 'refunded' };
const BACK: Partial<Record<TrackFace, TrackStage>> = { papers: 'agent', refunded: 'papers' };

function useErrorWords(): Record<TrackActionError, string> {
  const t = useTranslations('taxRefundTrack');
  return {
    not_allowed: t('errors.not_allowed'),
    not_found: t('errors.not_found'),
    server_behind: t('errors.server_behind'),
    validation: t('errors.validation'),
    factory_required: t('errors.factory_required'),
    no_group: t('errors.no_group'),
    no_agent: t('errors.no_agent'),
    reason_required: t('errors.reason_required'),
    changed: t('errors.changed'),
    forbidden: t('errors.forbidden'),
    busy: t('errors.busy'),
  };
}

const NEW = 'new';

export interface TrackControlProps {
  receiptId: string;
  face: TrackFace;
  days: number;
  factoryId: string | null;
  factoryName: string | null;
  agentId: string | null;
  agentName: string | null;
  reason: string | null;
  stageBy: string | null;
  /** What a factory trip says the factory is — a first guess, never written by itself. */
  guessFactoryId: string | null;
  cargoLine: string;
  canMove: boolean;
}

export function TrackControl(props: TrackControlProps) {
  const { receiptId, face, canMove } = props;
  const t = useTranslations('taxRefundTrack');
  const tc = useTranslations('common');
  const words = useErrorWords();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [refusal, setRefusal] = useState<TrackActionError | null>(null);
  const [open, setOpen] = useState<'place' | 'failed' | null>(null);
  const [reason, setReason] = useState('');

  const faceWords: Record<TrackFace, string> = {
    none: t('faces.none'),
    group: t('faces.group'),
    agent: t('faces.agent'),
    papers: t('faces.papers'),
    refunded: t('faces.refunded'),
    failed: t('faces.failed'),
  };

  const run = (press: () => Promise<TrackActionResult>) => {
    setRefusal(null);
    start(async () => {
      const result = await press();
      if (result.ok) {
        setOpen(null);
        setReason('');
      } else setRefusal(result.error);
      // A refusal «somebody moved it» redraws too: the screen is what is stale.
      if (result.ok || result.error === 'changed') router.refresh();
    });
  };
  const move = (to: TrackStage, why?: string) =>
    run(() => moveTrackAction(receiptId, { seenStage: face, to, reason: why }));

  const next = NEXT[face];
  const back = face === 'failed' ? (props.agentId ? 'agent' : 'group') : BACK[face];

  return (
    <div className="space-y-1.5 text-sm" data-testid="tax-refund-track" data-face={face}>
      <p className={`font-semibold ${TONE[face]}`}>
        {TRACK_MARK[face]} {faceWords[face]}
        {!trackClosed(face) && <span className="ml-2 font-normal text-ink-500">{t('days', { n: props.days })}</span>}
      </p>
      {props.reason && <p className="text-ink-700 [overflow-wrap:anywhere]">{props.reason}</p>}
      {props.factoryName && (
        <p className="text-ink-700 [overflow-wrap:anywhere]">
          {t('factory')}: <b>{props.factoryName}</b> · {t('agent')}: <b>{props.agentName ?? '—'}</b>
          {props.stageBy && <span className="text-ink-500"> · {props.stageBy}</span>}
        </p>
      )}
      {props.factoryName && (
        <p className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">{trackGroupName(props.factoryName)}</span>
          <CopyChip value={trackGroupName(props.factoryName)} label={t('copyGroup')} copiedLabel={t('copied')} />
          <CopyChip value={props.cargoLine} label={t('copyCargo')} copiedLabel={t('copied')} />
        </p>
      )}

      {canMove && open === null && (
        <div className="flex flex-wrap gap-2">
          {(face === 'none' || face === 'group') && (
            <button type="button" className="btn-primary btn-sm" disabled={pending} data-testid="track-place" onClick={() => setOpen('place')}>
              {face === 'none' ? t('openGroup') : t('addAgent')}
            </button>
          )}
          {next && (
            <button type="button" className="btn-primary btn-sm" disabled={pending} data-testid="track-next" onClick={() => move(next)}>
              {TRACK_MARK[next]} {next === 'papers' ? t('toPapers') : t('toRefunded')}
            </button>
          )}
          {back && (
            <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="track-back" onClick={() => move(back)}>
              ↩ {t('back')}
            </button>
          )}
          {(face === 'agent' || face === 'papers') && (
            <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="track-edit" onClick={() => setOpen('place')}>
              {t('edit')}
            </button>
          )}
          {(face === 'group' || face === 'agent' || face === 'papers') && (
            <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="track-failed" onClick={() => setOpen('failed')}>
              {TRACK_MARK.failed} {t('toFailed')}
            </button>
          )}
        </div>
      )}
      {canMove && open === 'place' && (
        <PlaceForm {...props} pending={pending} run={run} close={() => setOpen(null)} />
      )}
      {canMove && open === 'failed' && (
        <div className="space-y-2 rounded-lg border border-line p-2">
          <label className="label" htmlFor={`track-reason-${receiptId}`}>
            {t('reason')}
          </label>
          <input
            id={`track-reason-${receiptId}`}
            className="input"
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-danger btn-sm"
              data-testid="track-failed-save"
              disabled={pending || reason.trim().length < TRACK_REASON_MIN}
              onClick={() => move('failed', reason.trim())}
            >
              {t('toFailed')}
            </button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(null)}>
              {tc('cancel')}
            </button>
          </div>
        </div>
      )}
      {refusal && (
        <p role="alert" className="font-semibold text-bad" data-testid="track-error">
          {words[refusal]}
        </p>
      )}
    </div>
  );
}

function PlaceForm({
  receiptId,
  face,
  factoryId,
  agentId,
  guessFactoryId,
  pending,
  run,
  close,
}: TrackControlProps & {
  pending: boolean;
  run: (press: () => Promise<TrackActionResult>) => void;
  close: () => void;
}) {
  const t = useTranslations('taxRefundTrack');
  const tc = useTranslations('common');
  const { factories, agents } = useContext(Options);
  const agentOf = (id: string) => {
    const known = factories.find((f) => f.id === id)?.agentId ?? '';
    return agents.some((a) => a.id === known) ? known : '';
  };
  const first = factoryId ?? guessFactoryId ?? '';
  const [factory, setFactory] = useState(first);
  const [factoryName, setFactoryName] = useState('');
  const [agent, setAgent] = useState(agentId ?? agentOf(first));
  const [agentName, setAgentName] = useState('');
  // A person's own choice of agent is never moved by the factory picked after it.
  const [agentChosen, setAgentChosen] = useState(Boolean(agentId));
  const ready = (factory === NEW ? factoryName.trim() !== '' : factory !== '') && (agent !== NEW || agentName.trim() !== '');
  // Its agent may have been hidden since: the stored one stays choosable.
  const agentHidden = agentId && !agents.some((a) => a.id === agentId);

  return (
    <div className="space-y-2 rounded-lg border border-line p-2" data-testid="track-form">
      <label className="label" htmlFor={`track-factory-${receiptId}`}>
        {t('factory')}
      </label>
      <select
        id={`track-factory-${receiptId}`}
        className="input"
        data-testid="track-factory"
        value={factory}
        onChange={(e) => {
          setFactory(e.target.value);
          if (!agentChosen) setAgent(agentOf(e.target.value));
        }}
      >
        <option value="">{t('pickFactory')}</option>
        <option value={NEW}>➕ {t('newFactory')}</option>
        {factories.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
            {f.hasGroup ? ` · ${t('hasGroup')}` : ''}
          </option>
        ))}
      </select>
      {factory === NEW && (
        <>
          <input
            className="input"
            data-testid="track-factory-name"
            aria-label={t('newFactory')}
            placeholder={t('factoryPlaceholder')}
            maxLength={TRACK_NAME_MAX}
            value={factoryName}
            onChange={(e) => setFactoryName(e.target.value)}
          />
          {factoryName.trim() && (
            <p className="flex flex-wrap items-center gap-2 text-ink-700">
              <span className="min-w-0 [overflow-wrap:anywhere]">{trackGroupName(factoryName)}</span>
              <CopyChip value={trackGroupName(factoryName)} label={t('copyGroup')} copiedLabel={t('copied')} />
            </p>
          )}
        </>
      )}
      <label className="label" htmlFor={`track-agent-${receiptId}`}>
        {t('agentInGroup')}
      </label>
      <select
        id={`track-agent-${receiptId}`}
        className="input"
        data-testid="track-agent"
        value={agent}
        onChange={(e) => {
          setAgent(e.target.value);
          setAgentChosen(true);
        }}
      >
        <option value="">{t('noAgentYet')}</option>
        {agentHidden && <option value={agentId}>{t('sameAgent')}</option>}
        {agents.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        <option value={NEW}>➕ {t('newAgent')}</option>
      </select>
      {agent === NEW && (
        <input
          className="input"
          data-testid="track-agent-name"
          aria-label={t('newAgent')}
          placeholder={t('agentPlaceholder')}
          maxLength={TRACK_NAME_MAX}
          value={agentName}
          onChange={(e) => setAgentName(e.target.value)}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary btn-sm"
          data-testid="track-save"
          disabled={pending || !ready}
          onClick={() =>
            run(() =>
              placeInGroupAction(receiptId, {
                seenStage: face,
                ...(factory === NEW ? { factoryName } : { factoryId: factory }),
                ...(agent === NEW ? { agentName } : { agentId: agent }),
              }),
            )
          }
        >
          {tc('save')}
        </button>
        <button type="button" className="btn-secondary btn-sm" onClick={close}>
          {tc('cancel')}
        </button>
      </div>
    </div>
  );
}

/** The agents, and hiding one who no longer works with us. Adding happens in the form, where the name is needed. */
export function AgentsFold({ agents }: { agents: { id: string; name: string; active: boolean }[] }) {
  const t = useTranslations('taxRefundTrack');
  const words = useErrorWords();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [refusal, setRefusal] = useState<TrackActionError | null>(null);
  return (
    <details className="card !p-3" data-testid="tax-refund-agents">
      <summary className="cursor-pointer text-sm font-semibold">
        {t('agents')} ({agents.filter((a) => a.active).length})
      </summary>
      <ul className="mt-2 space-y-2 text-sm">
        {agents.map((agent) => (
          <li key={agent.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className={`min-w-0 [overflow-wrap:anywhere] ${agent.active ? '' : 'text-ink-500 line-through'}`}>{agent.name}</span>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const result = await setAgentActiveAction(agent.id, !agent.active);
                  setRefusal(result.ok ? null : result.error);
                  if (result.ok) router.refresh();
                })
              }
            >
              {agent.active ? t('hideAgent') : t('showAgent')}
            </button>
          </li>
        ))}
      </ul>
      {agents.length === 0 && <p className="mt-2 text-sm text-ink-500">{t('noAgents')}</p>}
      {refusal && (
        <p role="alert" className="mt-2 text-sm font-semibold text-bad">
          {words[refusal]}
        </p>
      )}
    </details>
  );
}
