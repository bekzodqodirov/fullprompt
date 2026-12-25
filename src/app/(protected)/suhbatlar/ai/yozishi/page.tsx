import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page';
import { liveStops, type StopSource } from '@/modules/platform/clients/contact-stops';
import { getActor } from '@/modules/platform/rbac/authorize';
import { personNames } from '@/modules/wms/agent/card-reader';
import { mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';
import { fridayCampaign, greetingCounts } from '@/modules/wms/agent/friday';
import { FRIDAY_DEFAULT_TEXTS, nextGreetingDay, type FridayTexts } from '@/modules/wms/agent/friday-rules';
import { mayApproveKnowledge, maySpeakForSeat } from '@/modules/wms/agent/speakers';
import { AGENT_PAGE } from '@/modules/wms/agent/web-door';
import { GreetingForm, StopLiftButton } from './forms';

const SOURCE_KEYS: Record<StopSource, string> = {
  words: 'yozishi.source.words',
  block: 'yozishi.source.block',
  button: 'yozishi.source.button',
  person: 'yozishi.source.person',
};

/**
 * «O‘zi yozishi» (stage 8): the Friday greeting the bot sends — its words, who approved them, how it went — and the
 * people nobody writes to unasked. Opened by whoever opens the AI page.
 */
export default async function AgentFirstPage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) redirect('/');
  const t = await getTranslations('agentAi');
  const format = await getFormatter();
  const campaign = await fridayCampaign();
  const header = (
    <PageHeader
      icon="chat"
      back={{ href: `${AGENT_PAGE}?bolim=sozlamalar`, label: t('title') }}
      title={t('yozishi.title')}
      subtitle={t('yozishi.subtitle')}
    />
  );
  if (campaign === null) {
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        {header}
        <p className="card text-sm text-warn" data-testid="greeting-not-ready">
          {t('notReady')}
        </p>
      </div>
    );
  }
  const row = campaign === 'none' ? null : campaign;
  const seat = config?.ownerUserId ?? null;
  const [counts, stops, mayApprove, mayPause, names] = await Promise.all([
    greetingCounts(),
    liveStops(),
    seat ? mayApproveKnowledge(actor.id, seat) : false,
    seat ? maySpeakForSeat(actor.id, seat) : false,
    row?.approvedBy ? personNames([row.approvedBy]) : new Map<string, string>(),
  ]);
  const running = Boolean(row?.approvedAt && !row.pausedAt);
  const mayLift = actor.roles.includes('super_admin');
  const day = (at: Date) => format.dateTime(at, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Tashkent' });
  const [y, m, d] = nextGreetingDay(new Date()).split('-');
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      {header}
      <section className="card space-y-3" data-testid="greeting-card">
        <h2 className="section-title">{t('yozishi.fridayTitle')}</h2>
        <p className={`text-sm font-semibold ${running ? 'text-good' : 'text-warn'}`} data-testid="greeting-state">
          {running
            ? t('yozishi.on', { day: `${d}.${m}.${y}` })
            : row?.pausedAt
              ? t(row.pauseReason === 'blocks' ? 'yozishi.pausedBlocks' : 'yozishi.paused')
              : t('yozishi.off')}
        </p>
        {row?.approvedBy && row.approvedAt && (
          <p className="text-xs text-ink-500">
            {t('yozishi.approvedBy', { name: names.get(row.approvedBy) ?? '—', day: day(row.approvedAt) })}
          </p>
        )}
        <p className="text-xs text-ink-500">{t('yozishi.hint')}</p>
        <GreetingForm
          texts={(row?.botTexts as FridayTexts | undefined) ?? FRIDAY_DEFAULT_TEXTS}
          running={running}
          mayApprove={mayApprove}
          mayPause={mayPause}
        />
        <p className="text-sm text-ink-700" data-testid="greeting-counts">
          {t('yozishi.counts', { sent: counts.sent, muted: counts.muted, blocked: counts.blocked, failed: counts.failed })}
        </p>
        {counts.otherLanguage > 0 && <p className="text-xs text-ink-500">{t('yozishi.otherLanguage', { n: counts.otherLanguage })}</p>}
      </section>
      <section className="card space-y-3" data-testid="contact-stops">
        <h2 className="section-title">{t('yozishi.stopsTitle', { n: stops?.total ?? 0 })}</h2>
        <p className="text-xs text-ink-500">{t('yozishi.stopsHint')}</p>
        {(stops?.rows ?? []).map((s) => (
          <div key={`${s.tgUserId}:${s.scope}`} className="flex flex-wrap items-start justify-between gap-2 border-t border-line pt-2" data-testid="contact-stop">
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-semibold">
                {s.code ? `${s.code} · ${s.name ?? '—'}` : (s.leadName ?? t('yozishi.stranger'))}
              </p>
              <p className="text-xs text-ink-500">
                {t(s.scope === 'greetings' ? 'yozishi.scopeGreetings' : 'yozishi.scopeAll')} · {t(SOURCE_KEYS[s.source] as 'yozishi.source.words')} ·{' '}
                {day(s.at)}
              </p>
              {s.said && <p className="mt-1 break-words text-sm">«{s.said}»</p>}
            </div>
            {mayLift && <StopLiftButton tgUserId={s.tgUserId} scope={s.scope} />}
          </div>
        ))}
        {stops && stops.total > stops.rows.length && <p className="text-xs text-ink-500">{t('yozishi.more', { n: stops.total - stops.rows.length })}</p>}
      </section>
    </div>
  );
}
