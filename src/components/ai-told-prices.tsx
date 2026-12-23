import { getFormatter, getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { usd } from '@/modules/platform/telegram/format';
import { upsaleScopeFor } from '@/modules/wms/calc/upsale-scope';
import { quoteExpired, quotesForCard, type QuoteCard, type QuoteRow } from '@/modules/wms/agent/quotes';
import { sightWords } from '@/modules/wms/agent/sight-words';
import { Panel } from './panel';

const KIND_KEY = {
  table: 'toldTable',
  avia: 'toldAvia',
  calc: 'toldCalc',
  owner: 'toldOwner',
} as const satisfies Record<QuoteRow['kind'], string>;

/**
 * «🤖 AI aytgan narx» — what the AI told this customer in the chat, and whether the card carries it (stage 4).
 * A client price, so law 4 decides who reads it: the same question as the offers'. The VED's own cards never draw it.
 */
export async function AiToldPrices({ card }: { card: QuoteCard }) {
  const actor = await getActor();
  const scope = actor ? upsaleScopeFor(actor) : 'none';
  if (scope === 'none') return null;
  const rows = await quotesForCard(card);
  if (rows.length === 0) return null;
  const t = await getTranslations('agentAi');
  const f = await getFormatter();
  const day = (d: Date) => f.dateTime(d, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Tashkent' });
  return (
    <Panel title={t('toldTitle')} badge={usd(rows[0]!.toldUsd)} testId="ai-told-prices">
      <ul className="space-y-2">
        {rows.map((r) => {
          const over = r.status !== 'told' && r.status !== 'honoured';
          const load = [r.m3 === null ? null : `${f.number(r.m3)} m³`, r.kg === null ? null : `${f.number(r.kg)} kg`];
          return (
            <li key={r.id} className={over ? 'text-ink-400' : 'text-ink-800'} data-testid="ai-told-price" data-status={r.status}>
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className={`font-mono tabular-nums ${over ? 'line-through' : 'font-semibold'}`}>{usd(r.toldUsd)}</span>
                <span>{t(KIND_KEY[r.kind])}</span>
                <span className="text-ink-600">{load.filter(Boolean).join(' · ')}</span>
              </p>
              <p className="text-2xs text-ink-600 [overflow-wrap:anywhere]">
                {day(r.toldAt)}
                {over ? null : <> · {quoteExpired(r) ? t('toldExpired') : t('toldUntil', { date: day(r.validUntil) })}</>}
                {' · '}
                {r.cardWritten ? t('toldWritten') : t('toldNotWritten', { why: r.cardSkip === null ? '—' : sightWords(r.cardSkip, scope, { inline: true }) })}
              </p>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
