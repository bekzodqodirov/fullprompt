'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { setAwayAction, setClientVedAction, shareClientsAction, type VedActionResult } from './actions';

export interface MemberFace {
  id: string;
  name: string;
  clients: number;
  prixods: number;
  away: boolean;
}

function useVedPress() {
  const t = useTranslations('savollar');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const words: Record<Exclude<VedActionResult, { ok: true }>['error'], string> = {
    server_behind: t('errors.server_behind'),
    not_found: t('errors.not_found'),
    not_a_ved: t('errors.not_a_ved'),
    nobody: t('errors.nobody'),
    validation: t('errors.validation'),
    forbidden: t('errors.forbidden'),
  };
  const press = (action: () => Promise<VedActionResult>, done: (n?: number) => string) => {
    setSaid(null);
    start(async () => {
      const result = await action();
      setSaid(result.ok ? { ok: true, text: done(result.n) } : { ok: false, text: words[result.error] });
      if (result.ok) router.refresh();
    });
  };
  return { t, pending, said, press };
}

/** The team: who takes clients, who is away, and the sharing out itself. */
export function VedTeam({ members, untied }: { members: MemberFace[]; untied: number }) {
  const { t, pending, said, press } = useVedPress();
  // Whoever already holds clients is the team; before the first sharing nobody is presumed.
  const [team, setTeam] = useState(() => new Set(members.filter((m) => m.clients > 0).map((m) => m.id)));
  const toggle = (id: string) =>
    setTeam((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <section className="card space-y-3 !p-3 text-sm" data-testid="ved-team">
      <p>{t('ved.teamHint')}</p>
      {members.map((member) => (
        <div key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3">
          <label className="flex min-w-0 flex-1 items-center gap-2">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={team.has(member.id)}
              data-testid={`ved-member-${member.id}`}
              onChange={() => toggle(member.id)}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <b>{member.name}</b>
              <span className="block text-xs text-ink-500">{t('ved.load', { clients: member.clients, prixods: member.prixods })}</span>
            </span>
          </label>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={pending}
            data-testid={`ved-away-${member.id}`}
            onClick={() => press(() => setAwayAction(member.id, !member.away), () => t('ved.saved'))}
          >
            {member.away ? t('ved.back') : t('ved.away')}
          </button>
          {member.away && <span className="chip-warn">🚫 {t('ved.isAway')}</span>}
        </div>
      ))}
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={pending || team.size === 0 || untied === 0}
          data-testid="ved-share"
          onClick={() => press(() => shareClientsAction([...team], false), (n) => t('ved.shared', { n: n ?? 0 }))}
        >
          {t('ved.share', { n: untied })}
        </button>
        <button
          type="button"
          className="btn-secondary btn-sm"
          disabled={pending || team.size === 0}
          data-testid="ved-share-again"
          onClick={() => {
            if (window.confirm(t('ved.againConfirm'))) {
              press(() => shareClientsAction([...team], true), (n) => t('ved.shared', { n: n ?? 0 }));
            }
          }}
        >
          {t('ved.again')}
        </button>
      </div>
      {said && (
        <p role="status" className={`font-semibold ${said.ok ? 'text-good' : 'text-bad'}`} data-testid="ved-said">
          {said.text}
        </p>
      )}
    </section>
  );
}

/** One client's VED, changed by hand. */
export function ClientVedSelect({ clientId, vedId, options }: { clientId: string; vedId: string | null; options: { id: string; name: string }[] }) {
  const { t, pending, said, press } = useVedPress();
  return (
    <span className="block w-40 shrink-0">
      <select
        className="input !min-h-9"
        value={vedId ?? ''}
        disabled={pending}
        aria-label={t('ved.pick')}
        data-testid={`client-ved-${clientId}`}
        onChange={(e) => {
          const userId = e.target.value;
          if (userId) press(() => setClientVedAction(clientId, userId), () => t('ved.saved'));
        }}
      >
        {vedId === null && <option value="">{t('ved.none')}</option>}
        {options.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
      </select>
      {said && !said.ok && <span className="text-xs font-semibold text-bad">{said.text}</span>}
    </span>
  );
}
