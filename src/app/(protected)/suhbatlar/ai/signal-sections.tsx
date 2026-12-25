import { Fragment } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { AGENT_1A_BOUNDS, AGENT_1B_BOUNDS } from '@/modules/platform/settings/service';
import { AGENT_TOPICS, isAgentTopic, type DesignationSource } from '@/modules/wms/agent/designations';
import type { AgentConfig } from '@/modules/wms/agent/config';
import { TOPIC_GROUPS, type TopicGroup } from '@/modules/wms/agent/designation-reach';
import { sampleView, type SampleBasis, type SampleRow } from '@/modules/wms/agent/sample';
import { kimgaPanel, type KimgaTopic } from '@/modules/wms/agent/signal-page';
import { AskForm, BigCargoForm, DesignationEditor, EscalateForm, LivenessForm, SampleMarkButtons, TestCardButton, WorkTimeForm } from './signal-ui';

/**
 * Stage 1a's two sections of /suhbatlar/ai (§4.5), server components of their own — the page file is shared by four
 * packages, and a block of this one inside another's section would be a conflict in every merge. Read behind the
 * page's door (`mayRunAgent`); each control asks its own narrower one on the server.
 */

/** The words beside a fallback's names. A Record, so a new source cannot fall through to another's words. */
const FALLBACK_SOURCE = {
  own: 'kimgaSource.supervisor',
  rota: 'kimgaSource.rota',
  money: 'kimgaSource.money',
  supervisor: 'kimgaSource.supervisor',
  alarm: 'kimgaSource.alarm',
} as const satisfies Record<DesignationSource, string>;

const GROUP_KEYS = {
  question: { title: 'kimgaGroup.question', hint: 'kimgaGroupHint.question' },
  handover: { title: 'kimgaGroup.handover', hint: 'kimgaGroupHint.handover' },
  signal: { title: 'kimgaGroup.signal', hint: 'kimgaGroupHint.signal' },
} as const satisfies Record<Exclude<TopicGroup, 'pair'>, { title: string; hint: string }>;

type T = Awaited<ReturnType<typeof getTranslations<'agentAi'>>>;

/**
 * «Hozir: …» — whom a question of this topic is put to THIS minute, and where it ends when he is silent. The routing's
 * own choice (`askedNow`), so the page cannot promise a person the machine would pass over.
 */
function NowLine({ t, topic, panel }: { t: T; topic: KimgaTopic; panel: Awaited<ReturnType<typeof kimgaPanel>> }) {
  const now = topic.now!;
  const pair = panel.pairNames.join(', ') || '—';
  const dead = panel.blocked.includes(topic.topic);
  const text =
    now.who === 'pair'
      ? t('nowPair', { pair })
      : t(now.who === 'rota' ? 'nowRota' : 'nowPeople', { names: now.names.join(', '), pair, minutes: panel.escalateMinutes });
  return (
    <div className="space-y-1">
      <p className="text-sm [overflow-wrap:anywhere]" data-testid="agent-kimga-now">
        {text}
      </p>
      {(dead || now.skipped) && (
        <p className="text-sm font-semibold text-warn [overflow-wrap:anywhere]" data-testid="agent-kimga-dead">
          ⚠ {t(dead ? 'topicDead' : 'topicFull')}
        </p>
      )}
    </div>
  );
}

/** What stands between the AI and this person: a login, a linked Telegram, and how much already waits on them. */
function ReachMarks({ t, p, pair }: { t: T; p: KimgaTopic['stored'][number]; pair: boolean }) {
  return (
    <>
      {p.noLogin ? (
        <span className="text-xs font-semibold text-bad" data-testid="agent-kimga-no-login">
          ⛔ {t('kimgaNoLogin')}
        </span>
      ) : p.unreachable ? (
        <span className="text-xs font-semibold text-warn" data-testid="agent-kimga-no-chat">
          📵 {t('ownerDisconnected')}
        </span>
      ) : (
        <span className="text-xs text-good" data-testid="agent-kimga-reachable">
          ✓ {t('kimgaReachable')}
        </span>
      )}
      {p.open > 0 && (
        <span className="text-xs text-ink-500" data-testid="agent-kimga-open">
          {t('kimgaOpen', { n: p.open })}
        </span>
      )}
      {p.noPage && pair && (
        <span className="text-xs text-ink-500" data-testid="agent-kimga-no-page">
          {t('kimgaNoPage')}
        </span>
      )}
    </>
  );
}

function TopicBlock({ t, topic, panel }: { t: T; topic: KimgaTopic; panel: Awaited<ReturnType<typeof kimgaPanel>> }) {
  const spec = AGENT_TOPICS[topic.topic];
  return (
    <section className="card space-y-2" data-testid={`agent-kimga-${topic.topic}`}>
      <h2 className="section-title">{t(spec.label as 'topic.supervisor')}</h2>
      <p className="text-xs text-ink-500">{t(spec.hint as 'topicHint.supervisor')}</p>
      {/* Whoever may change the list reads it once, inside the editor; the marks ride on the same row there. */}
      {!panel.editable && topic.stored.length > 0 && (
        <ol className="space-y-1 text-sm" data-testid="agent-kimga-stored">
          {topic.stored.map((p, i) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="agent-kimga-person">
              <span className="text-xs text-ink-500">{t('kimgaRank', { n: i + 1 })}</span>
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{p.name}</span>
              <ReachMarks t={t} p={p} pair={topic.group === 'pair'} />
            </li>
          ))}
        </ol>
      )}
      {topic.stored.length === 0 &&
        (topic.fallback ? (
          <p className="text-sm text-warn [overflow-wrap:anywhere]" data-testid="agent-kimga-unset">
            {/* An ask topic says who gets it in the line below; naming the pair twice read as two different answers. */}
            {topic.now
              ? t('kimgaUnsetShort')
              : t('kimgaUnset', {
                  names: topic.fallback.names.join(', ') || '—',
                  source: t(FALLBACK_SOURCE[topic.fallback.source]),
                })}
          </p>
        ) : (
          <p className="text-sm text-ink-500" data-testid="agent-kimga-nobody">
            {t('kimgaNobody')}
          </p>
        ))}
      {topic.now && <NowLine t={t} topic={topic} panel={panel} />}
      {panel.editable ? (
        <DesignationEditor
          topic={topic.topic}
          stored={topic.stored.map((p) => ({ id: p.id, name: p.name }))}
          candidates={panel.candidates}
          max={panel.max}
          marks={Object.fromEntries(
            topic.stored.map((p) => [
              p.id,
              <Fragment key={p.id}>
                <ReachMarks t={t} p={p} pair={topic.group === 'pair'} />
                {!p.noLogin && !p.unreachable && <TestCardButton topic={topic.topic} userId={p.id} />}
              </Fragment>,
            ]),
          )}
        />
      ) : (
        <p className="text-xs text-ink-500">{t('kimgaReadOnly')}</p>
      )}
      {topic.topic === 'big_cargo' && (
        <div className="border-t border-line pt-2">
          <BigCargoForm m3={panel.bigCargo.m3} words={panel.bigCargo.words} editable={panel.editable} max={AGENT_1A_BOUNDS.bigCargoM3Max} />
        </div>
      )}
      {topic.topic === 'supervisor' && (
        <div className="space-y-3 border-t border-line pt-2">
          <LivenessForm
            minutes={panel.livenessMinutes}
            editable={panel.tuneEditable}
            min={AGENT_1A_BOUNDS.livenessMin}
            max={AGENT_1A_BOUNDS.livenessMax}
          />
          {/* Stage 1b: the deputy's minutes and the clock they count in — the pair's own settings, beside the pair. */}
          <EscalateForm
            minutes={panel.escalateMinutes}
            editable={panel.tuneEditable}
            min={AGENT_1B_BOUNDS.escalateMin}
            max={AGENT_1B_BOUNDS.escalateMax}
          />
          <WorkTimeForm hours={panel.workTime.hours} days={panel.workTime.days} editable={panel.tuneEditable} />
          {/* Stage 3a: whether the topics below are asked at all, and the clocks around it. */}
          <AskForm
            {...panel.ask}
            editable={panel.tuneEditable}
            blocked={panel.blocked.map((x) => t(AGENT_TOPICS[x].label as 'topic.supervisor'))}
            empty={panel.topics.filter((x) => x.now && x.stored.length === 0).map((x) => t(AGENT_TOPICS[x.topic].label as 'topic.supervisor'))}
          />
        </div>
      )}
    </section>
  );
}

/** «Kim javob beradi»: the holder's Telegram first (J28 — the cards go there), then one block per topic. */
export async function KimgaSection({
  viewer,
  config,
}: {
  viewer: { id: string; roles: readonly string[] };
  config: Pick<AgentConfig, 'ownerUserId'>;
}) {
  const t = await getTranslations('agentAi');
  const panel = await kimgaPanel(viewer, config);
  if (!panel.ready) {
    return (
      <p className="card text-sm text-warn" data-testid="agent-kimga-not-ready">
        {t('sampleNotReady')}
      </p>
    );
  }
  return (
    <div className="space-y-3" data-testid="agent-kimga">
      <p className="text-sm text-ink-500">{t('kimgaHint')}</p>
      {panel.holderReachable !== null && (
        <p
          className={`card text-sm [overflow-wrap:anywhere] ${panel.holderReachable ? '' : 'font-semibold text-warn'}`}
          data-testid="agent-kimga-holder"
        >
          {t('kimgaHolderReach', { state: panel.holderReachable ? t('kimgaReachOk') : `📵 ${t('ownerDisconnected')}` })}
        </p>
      )}
      {TOPIC_GROUPS.map((group) => (
        <section key={group} className="space-y-3" data-testid={`agent-kimga-group-${group}`}>
          {/* The pair's own card carries the same words as its group would; the other three are named. */}
          {group !== 'pair' && (
            <div className="pt-2">
              <h2 className="text-base font-bold">{t(GROUP_KEYS[group].title as 'kimgaGroup.question')}</h2>
              <p className="text-sm text-ink-500">{t(GROUP_KEYS[group].hint as 'kimgaGroupHint.question')}</p>
            </div>
          )}
          {panel.topics
            .filter((topic) => topic.group === group)
            .map((topic) => (
              <TopicBlock key={topic.topic} t={t} topic={topic} panel={panel} />
            ))}
        </section>
      ))}
    </div>
  );
}

/** «Kunlik tekshiruv»: the newest sample's replies, then the older ones still unmarked. */
export async function SampleSection({ viewer }: { viewer: { id: string; roles: readonly string[]; permissions?: ReadonlySet<string> } }) {
  const t = await getTranslations('agentAi');
  const view = await sampleView(viewer);
  if (!view.ready) {
    return (
      <p className="card text-sm text-warn" data-testid="agent-sample-not-ready">
        {t('sampleNotReady')}
      </p>
    );
  }
  return (
    <div className="space-y-2" data-testid="agent-sample">
      <p className="text-sm text-ink-500">{t('sampleHint')}</p>
      {view.olderUnmarked > 0 && <p className="text-xs font-semibold text-warn">{t('sampleOlder', { n: view.olderUnmarked })}</p>}
      {view.stale > 0 && (
        <p className="card text-sm font-semibold text-bad" data-testid="agent-sample-stale">
          ⚠️ {t('sampleStale', { n: view.stale })}
        </p>
      )}
      {view.rows.length === 0 ? (
        <p className="card text-center text-sm text-ink-500" data-testid="agent-sample-empty">
          {t('sampleEmpty')}
        </p>
      ) : (
        view.rows.map((row) => (
          <article key={`${row.day}:${row.draftId}`} className="card space-y-2" data-testid="agent-sample-row" data-draft-id={row.draftId}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-ink-500">
              <span>{row.day.split('-').reverse().join('.')}</span>
              {row.chatHref && (
                <Link href={row.chatHref} className="font-semibold text-brand-700 underline">
                  {t('openChat')}
                </Link>
              )}
            </div>
            <SampleChips row={row} />
            <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
              <span className="text-ink-500">{t('sampleCustomer')}: </span>
              {row.customer}
            </p>
            <p className="whitespace-pre-wrap text-sm font-semibold [overflow-wrap:anywhere]">
              <span className="font-normal text-ink-500">{t('sampleReply')}: </span>
              {row.reply}
            </p>
            <SampleBasisLine basis={row.basis} />
            {row.mark === 'good' ? (
              <p className="text-sm font-semibold text-good" data-testid="agent-sample-marked" data-mark="good">
                👍 {t('sampleMarkedGood')}
              </p>
            ) : row.mark === 'bad' ? (
              <p className="text-sm font-semibold text-bad" data-testid="agent-sample-marked" data-mark="bad">
                👎 {t('sampleMarkedBad')}
              </p>
            ) : (
              row.mayMark && <SampleMarkButtons day={row.day} draftId={row.draftId} />
            )}
          </article>
        ))
      )}
      {view.history.length > 0 && (
        <details className="card" data-testid="agent-sample-history">
          <summary className="cursor-pointer text-sm font-semibold">{t('sampleHistory')}</summary>
          <ul className="mt-2 divide-y divide-line text-sm">
            {view.history.map((h) => (
              <li key={h.day} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5">
                <span className="font-mono tabular-nums">{h.day.split('-').reverse().join('.')}</span>
                <span className="tabular-nums">
                  👍 {h.good} · 👎 {h.bad}
                  {h.unmarked > 0 && <span className="text-warn"> · {t('sampleHistoryUnmarked', { n: h.unmarked })}</span>}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** What to look at first, before the words are read: a price was told, a colleague spoke through it, it was wrong. */
async function SampleChips({ row }: { row: SampleRow }) {
  const t = await getTranslations('agentAi');
  const chips = [
    row.money && { key: 'money', word: t('sampleChipMoney') },
    row.basis.kind === 'colleague' && { key: 'colleague', word: t('sampleChipColleague') },
    row.mark === 'bad' && { key: 'bad', word: `👎 ${t('sampleBad')}` },
  ].filter((c): c is { key: string; word: string } => c !== false);
  if (chips.length === 0) return null;
  return (
    <p className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <span key={c.key} className="chip chip-neutral" data-testid={`agent-sample-chip-${c.key}`}>
          {c.word}
        </span>
      ))}
    </p>
  );
}

/** «Nima asosida»: a mark given without knowing where the words came from blames the wrong one of two people. */
async function SampleBasisLine({ basis }: { basis: SampleBasis }) {
  const t = await getTranslations('agentAi');
  const told = basis.kind === 'colleague' || basis.kind === 'owner' ? basis : null;
  const line =
    basis.kind === 'colleague'
      ? t('sampleBasisColleague', { topic: isAgentTopic(basis.topic) ? t(AGENT_TOPICS[basis.topic].label as 'topic.supervisor') : basis.topic, who: basis.who })
      : basis.kind === 'owner'
        ? t('sampleBasisOwner', { who: basis.who ?? '—' })
        : basis.kind === 'calc'
          ? t('sampleBasisCalc')
          : basis.kind === 'price'
            ? t('sampleBasisPrice')
            : t('sampleBasisTalk');
  return (
    <div className="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-500 [overflow-wrap:anywhere]" data-testid="agent-sample-basis" data-basis={basis.kind}>
      <p>
        {t('sampleBasis')}: <span className="font-semibold text-ink-700">{line}</span>
      </p>
      {told?.question && <p className="mt-1">❓ {told.question}</p>}
      {told?.answer && <p className="mt-1 text-ink-900">✍️ {told.answer}</p>}
    </div>
  );
}
