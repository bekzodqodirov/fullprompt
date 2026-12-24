import Link from 'next/link';
import { logger } from '@/modules/platform/logger';
import { INBOX_KINDS, inboxFor, inboxTotals, type InboxCounts, type InboxKind, type InboxRow } from '@/modules/wms/agent/inbox';
import type { WebCase } from '@/modules/wms/agent/web-cases';
import type { WebDraft, WebViewer } from '@/modules/wms/agent/web-page';
import { AGENT_PAGE } from '@/modules/wms/agent/web-door';
import { CaseCard, DraftCard, Empty, RememberCard, tashkentWhen, type T } from './cards';
import { SignalAckButton } from './inbox-ui';
import { INBOX_KEYS } from './labels';

/**
 * «AI qutisi» — everything of the AI's that waits for a person, by its five kinds (stage 3a §4.6). The chips are true
 * counts and the lists are `inboxFor`'s: this file queries nothing (#513). A question and a complaint are drawn with
 * their whole card, because they are answered here; a waiting reply, a sample and a signal are one line each with the
 * door to the place that decides them.
 */

const kindOfCase = (c: WebCase): InboxKind => (c.kind === 'complaint' ? 'shikoyat' : c.kind === 'act' ? 'ruxsat' : 'savol');

function waited(minutes: number, t: T): string {
  return minutes < 60 ? t('quti.minutes', { n: minutes }) : t('quti.hours', { h: Math.floor(minutes / 60), m: minutes % 60 });
}

function RowCard({ r, t }: { r: InboxRow; t: T }) {
  const title =
    r.source === 'alarm' ? t('quti.alarm') : r.source === 'signal' && r.topic ? t(`topic.${r.topic}` as 'topic.supervisor') : (r.label ?? '—');
  return (
    <article className="card space-y-2" data-testid="agent-inbox-row" data-kind={r.kind}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{title}</span>
        <span className="text-xs text-ink-500">{tashkentWhen(r.since)}</span>
      </div>
      {r.source === 'signal' && r.label && <p className="text-sm [overflow-wrap:anywhere]">{r.label}</p>}
      {r.text && <p className="text-sm [overflow-wrap:anywhere]">❓ {r.text}</p>}
      <p className="text-xs text-ink-500 [overflow-wrap:anywhere]">
        {waited(r.minutes, t)}
        {r.waitsOn.length > 0 && ` · ${t('quti.waitsOn', { names: r.waitsOn.join(', ') })}`}
      </p>
      <div className="flex flex-wrap items-start gap-2">
        {r.source === 'draft' && (
          <Link href={AGENT_PAGE} className="btn-secondary btn-sm" data-testid="agent-inbox-decide">
            {t('quti.decide')}
          </Link>
        )}
        {r.chatHref && (
          <Link href={r.chatHref} className="btn-secondary btn-sm">
            {t('openChat')}
          </Link>
        )}
        {r.source === 'signal' && r.buttons.includes('ack') && <SignalAckButton signalId={r.id} />}
      </div>
    </article>
  );
}

export async function InboxSection({
  viewer,
  kind,
  counts,
  cases,
  drafts,
  t,
}: {
  viewer: WebViewer;
  /** The chip pressed; null — all five. */
  kind: InboxKind | null;
  /** Null: the inbox could not be read — said, never drawn as «nothing waits». */
  counts: InboxCounts | null;
  cases: { cases: WebCase[]; total: number } | null;
  drafts: { questions: WebDraft[]; remember: WebDraft[] };
  t: T;
}) {
  const rows = counts
    ? await inboxFor(viewer, kind ? { kind } : {}).catch((err: unknown) => {
        logger.error({ err }, '[agent] AI qutisi not read');
        return null;
      })
    : null;
  const totals = inboxTotals(counts, drafts.remember.length);
  const drawn = new Set(cases?.cases.map((c) => c.id));
  const asking = new Set(drafts.questions.map((d) => d.id));
  const groups = INBOX_KINDS.filter((k) => kind === null || k === kind).map((k) => ({
    kind: k,
    cards: cases?.cases.filter((c) => kindOfCase(c) === k) ?? [],
    // A reply the AI could not write without his word: its ✏️ stands on its own card, not behind a link.
    asking: k === 'ruxsat' ? drafts.questions : [],
    rows: rows?.filter((r) => r.kind === k && !(r.source === 'case' && drawn.has(r.id)) && !(r.source === 'draft' && asking.has(r.id))) ?? [],
  }));
  const remember = kind === null || kind === 'savol' ? drafts.remember : [];
  const nothing = remember.length === 0 && groups.every((g) => g.cards.length + g.asking.length + g.rows.length === 0);
  const chip = (key: InboxKind | null, label: string, n: number) => (
    <Link
      key={key ?? 'all'}
      href={`${AGENT_PAGE}?bolim=quti${key ? `&tur=${key}` : ''}`}
      aria-current={kind === key ? 'true' : undefined}
      data-testid={`agent-inbox-chip-${key ?? 'all'}`}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold ${
        kind === key ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-surface-raised text-ink-700'
      }`}
    >
      {label}
      <span className={`tabular-nums ${n > 0 ? 'text-warn' : 'text-ink-500'}`}>{n}</span>
    </Link>
  );

  return (
    <div className="space-y-3" data-testid="agent-inbox">
      <p className="text-sm text-ink-500">{t('quti.hint')}</p>
      {counts && (
        <div className="flex flex-wrap gap-2" data-testid="agent-inbox-chips">
          {chip(null, t('quti.all'), totals.all)}
          {INBOX_KINDS.map((k) => chip(k, t(INBOX_KEYS[k] as 'quti.kind.savol'), totals.by[k]))}
        </div>
      )}
      {(cases === null || rows === null) && (
        <p className="card text-sm text-warn" data-testid="agent-cases-failed">
          {t('casesFailed')}
        </p>
      )}
      {cases !== null && rows !== null && nothing && <Empty text={t('quti.empty')} testId="agent-inbox-empty" />}
      {groups.map((g) => {
        const listed = g.cards.length + g.asking.length + g.rows.length;
        if (listed === 0) return null;
        // An answered question still on its way is drawn and not counted, so only what the count exceeds is «more».
        const more = (counts?.[g.kind] ?? 0) - listed;
        return (
          <section key={g.kind} className="space-y-2" data-testid={`agent-inbox-${g.kind}`}>
            <h2 className="section-title">{t(INBOX_KEYS[g.kind] as 'quti.kind.savol')}</h2>
            {g.kind === 'savol' && <p className="text-sm text-ink-500">{t('casesHint')}</p>}
            {g.cards.map((c) => (
              <CaseCard key={c.id} c={c} t={t} />
            ))}
            {g.asking.length > 0 && <p className="text-sm text-ink-500">{t('questionsHint')}</p>}
            {g.asking.map((d) => (
              <DraftCard key={d.id} d={d} t={t} />
            ))}
            {g.kind === 'tekshiruv' ? (
              <div className="card flex flex-wrap items-center justify-between gap-2" data-testid="agent-inbox-row" data-kind="tekshiruv">
                <span className="text-sm">{t('quti.samples', { n: counts?.tekshiruv ?? g.rows.length })}</span>
                <Link href={`${AGENT_PAGE}?bolim=tekshiruv`} className="btn-secondary btn-sm">
                  {t('quti.mark')}
                </Link>
              </div>
            ) : (
              g.rows.map((r) => <RowCard key={`${r.source}:${r.id}`} r={r} t={t} />)
            )}
            {more > 0 && g.kind !== 'tekshiruv' && (
              <p className="text-sm text-ink-500" data-testid="agent-cases-more">
                {t('quti.more', { n: more })}
              </p>
            )}
          </section>
        );
      })}
      {remember.length > 0 && (
        <section className="space-y-2" data-testid="agent-remember">
          <h2 className="section-title">{t('rememberTitle')}</h2>
          <p className="text-sm text-ink-500">{t('rememberHint')}</p>
          {remember.map((d) => (
            <RememberCard key={d.id} d={d} t={t} />
          ))}
        </section>
      )}
    </div>
  );
}
