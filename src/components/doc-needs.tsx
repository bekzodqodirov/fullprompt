'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { dirOf, isBanKind, type CodeDocs, type DocKind, type DocLevel, type DocReason } from '@/modules/wms/docrules/rule';

const LEVEL_ICON: Record<DocLevel, string> = { ban: '⛔', need: '📄', maybe: '❔', later: '🕒', info: 'ℹ️' };
export const docIcon = (kind: DocKind, level: DocLevel) => (level === 'maybe' && isBanKind(kind) ? '⛔' : LEVEL_ICON[level]);
const LEVEL_CLASS: Record<DocLevel, string> = {
  ban: 'bg-bad/10 text-bad font-semibold',
  need: 'bg-warn/10 text-warn font-semibold',
  maybe: 'bg-surface-sunken text-ink-700',
  later: 'bg-surface-sunken text-ink-500',
  info: 'bg-surface-sunken text-ink-500',
};
const SHOWN = 4;

/** Which goods, on what condition, and by which act — the words behind one paper. */
export function DocReasons({ reasons }: { reasons: readonly DocReason[] }) {
  const t = useTranslations('docRules');
  const [all, setAll] = useState(false);
  const rows = all ? reasons : reasons.slice(0, SHOWN);
  return (
    <ul className="space-y-1 text-xs text-ink-700 [overflow-wrap:anywhere]">
      {rows.map((r) => (
        <li key={r.id} data-testid="doc-reason">
          {[r.goods, r.condition].filter(Boolean).join(' · ')}{' '}
          <span className="text-ink-500">
            (
            {r.actUrl ? (
              <a className="underline" href={r.actUrl} target="_blank" rel="noreferrer">
                {r.act}
              </a>
            ) : (
              r.act
            )}
            {r.actNote ? `; ${r.actNote}` : ''}
            {r.validFrom ? `; ${t('from', { day: r.validFrom.split('-').reverse().join('.') })}` : ''})
            {r.codeSource === 'act' ? '' : ` ⚠ ${t(r.codeSource === 'old' ? 'codeOld' : 'codeOurs')}`}
          </span>
        </li>
      ))}
      {reasons.length > rows.length && (
        <li>
          <button type="button" className="underline" onClick={() => setAll(true)}>
            {t('more', { n: reasons.length - rows.length })}
          </button>
        </li>
      )}
    </ul>
  );
}

/** One code's papers as chips; a tap opens what the act says. */
export function DocNeeds({ docs, testId = 'doc-needs' }: { docs: CodeDocs | null | undefined; testId?: string }) {
  const t = useTranslations('docRules');
  const [open, setOpen] = useState<DocKind | null>(null);
  if (!docs || (docs.needs.length === 0 && docs.near.length === 0)) return null;
  const shown = docs.needs.find((need) => need.kind === open);
  return (
    <div className="mt-1 min-w-0 space-y-1" data-testid={testId}>
      <div className="flex flex-wrap gap-1">
        {docs.needs.map((need) => (
          <button
            key={need.kind}
            type="button"
            aria-expanded={open === need.kind}
            data-testid="doc-need"
            data-kind={need.kind}
            data-level={need.level}
            className={`min-h-7 rounded-md px-2 py-0.5 text-left text-xs ${LEVEL_CLASS[need.level === 'maybe' && isBanKind(need.kind) ? 'ban' : need.level]}`}
            onClick={() => setOpen((prev) => (prev === need.kind ? null : need.kind))}
          >
            {dirOf(need.kind) === 'cn_export' ? '🇨🇳' : '🇺🇿'} {docIcon(need.kind, need.level)} {t(`kinds.${need.kind}`)}
            {need.level === 'maybe' ? ` (${t(isBanKind(need.kind) ? 'maybeBan' : 'maybe')})` : ''}
            {need.level === 'later' ? ` (${t('later')})` : ''}
          </button>
        ))}
      </div>
      {shown && (
        <div className="space-y-1 rounded-lg bg-surface-sunken p-2" data-testid="doc-need-open">
          <p className="text-xs">{t(`how.${shown.kind}`)}</p>
          <DocReasons reasons={shown.reasons} />
        </div>
      )}
      {docs.near.length > 0 && (
        <p className="text-xs text-ink-500" data-testid="doc-near">
          {t('near', { kinds: docs.near.map((kind) => t(`kinds.${kind}`)).join(', ') })}
        </p>
      )}
    </div>
  );
}
