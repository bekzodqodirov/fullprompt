import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { REVIEW_DAILY_MAX, readyTextSettings, reviewerSettings } from '@/modules/platform/settings/service';
import { ACTS, type ActPosition, type ActRegistry } from '@/modules/wms/agent/acts';
import { refusalWordOf } from '@/modules/wms/agent/auto-gate';
import { readAutoConfig } from '@/modules/wms/agent/auto-send';
import { POLICY_WORDS } from '@/modules/wms/agent/card';
import { agentGuardReady, agentReadyTextsReady, mayGovernAgent, mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';
import { openChecks } from '@/modules/wms/agent/fact-check';
import { TEMPLATE_KINDS } from '@/modules/wms/agent/blocks';
import { readyTextRows } from '@/modules/wms/agent/ready-texts';
import {
  inForce,
  LOCKED_RIGHTS,
  RIGHT_GROUPS,
  RIGHT_KEYS,
  RIGHTS,
  type LockedKey,
  type LockedRight,
  type OpenRight,
} from '@/modules/wms/agent/right-list';
import { drawnActs, openSteps, rightAuthors, storedActs, storedRights } from '@/modules/wms/agent/rights';
import { shadowView } from '@/modules/wms/agent/shadow';
import { maySpeakForSeat } from '@/modules/wms/agent/speakers';
import { usesView } from '@/modules/wms/agent/uses';
import { AGENT_PAGE } from '@/modules/wms/agent/web-door';
import { isListed, rightLabelKey } from './words';
import {
  CheckSeenButton,
  GuardForm,
  ReadyTextsSwitch,
  RestoreButton,
  RightSelect,
  ShadowMarkButtons,
  StopMoneyButton,
  TextApproval,
  UseMarkButtons,
} from './rights-ui';

/**
 * «Huquqlar» — what the AI does itself, what it does under his eye, what it asks first (stage 3b). One page: the
 * positions, the list of what it did «Nazoratda», and the checker that only WATCHES today. The old word rules are not
 * switched here and nothing on this page loosens them: a position can only make the machine ask more.
 */

const when = (d: Date) =>
  new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Tashkent',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);

type T = Awaited<ReturnType<typeof getTranslations<'agentAi'>>>;

/** An action's name: 3b's own row, or the act registry's label (1c's and later stages' entries). */
function nameOf(key: string, t: T): string {
  if (isListed(key)) return t(rightLabelKey(key));
  const act = (ACTS as ActRegistry)[key];
  return act ? t(`acts.${act.labelKey}` as 'acts.askOwner') : '—';
}

const ruleWord = (code: string): string =>
  refusalWordOf(code) ?? (POLICY_WORDS as Readonly<Record<string, string>>)[code] ?? '—';

function Pair({ customer, reply, t }: { customer: string; reply: string; t: T }) {
  return (
    <>
      <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
        <span className="text-ink-500">{t('sampleCustomer')}: </span>
        {customer}
      </p>
      <p className="whitespace-pre-wrap text-sm font-semibold [overflow-wrap:anywhere]">
        <span className="font-normal text-ink-500">{t('sampleReply')}: </span>
        {reply}
      </p>
    </>
  );
}

function RowHead({ at, chatHref, t }: { at: Date; chatHref: string | null; t: T }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-ink-500">
      <span>{when(at)}</span>
      {chatHref && (
        <Link href={chatHref} className="font-semibold text-brand-700 underline">
          {t('openChat')}
        </Link>
      )}
    </div>
  );
}

export default async function AgentRightsPage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) redirect('/');
  const t = await getTranslations('agentAi');
  const header = (
    <PageHeader icon="chat" back={{ href: AGENT_PAGE, label: t('title') }} title={t('huquqTitle')} subtitle={t('huquqSubtitle')} />
  );
  if (!config || !(await agentGuardReady())) {
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        {header}
        <p className="card text-sm text-warn" data-testid="agent-rights-not-ready">
          {t('huquqNotReady')}
        </p>
      </div>
    );
  }

  const [stored, acts, authors, auto, uses, shadow, guard, texts, steps, checks, textsReady] = await Promise.all([
    storedRights(),
    storedActs(),
    rightAuthors(),
    readAutoConfig(),
    usesView(actor),
    shadowView(actor),
    reviewerSettings(),
    readyTextSettings(),
    openSteps(),
    openChecks(actor),
    agentReadyTextsReady(),
  ]);
  const textRows = textsReady ? await readyTextRows() : [];
  const categories = auto?.categories ?? [];
  const governs = mayGovernAgent(actor);
  const stops = governs || (config.ownerUserId !== null && (await maySpeakForSeat(actor.id, config.ownerUserId)));

  const row = (key: string, position: ActPosition, extra: { positions?: readonly ActPosition[]; later?: readonly ActPosition[]; why?: string }) => {
    const author = authors.get(key);
    const step = steps.get(key);
    return (
      <li key={key} className="space-y-2 border-t border-line pt-3 first:border-t-0 first:pt-0" data-testid="agent-right" data-right={key}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{nameOf(key, t)}</span>
          {!(governs && extra.positions) && (
            <span className="text-sm font-semibold text-ink-700" data-testid="agent-right-position">
              {t(`holat.${position}`)}
            </span>
          )}
        </div>
        {governs && extra.positions && (
          <RightSelect action={key} label={nameOf(key, t)} position={position} positions={extra.positions} later={extra.later} />
        )}
        {step && (
          <div className="space-y-2" data-testid="agent-right-stepped">
            <p className="text-sm font-semibold text-warn">
              ⬇️ {t(step.reason === 'single_mistake' ? 'stepWhyOne' : 'stepWhy', { n: step.mistakes, at: when(step.at) })}
            </p>
            {governs && <RestoreButton action={key} />}
          </div>
        )}
        {(extra.why || author) && (
          <p className="text-xs text-ink-500">
            {[extra.why, author && t('huquqBy', { name: author.name, at: when(author.at) })].filter(Boolean).join(' · ')}
          </p>
        )}
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {header}

      <section className="card space-y-2" data-testid="agent-stop">
        <h2 className="section-title">{t('stopTitle')}</h2>
        <p className={texts.stopMoney ? 'text-sm font-semibold text-bad' : 'text-sm text-ink-500'} data-testid="agent-stop-state">
          {texts.stopMoney ? t('stopNarxBanner') : t('stopHint')}
        </p>
        {stops && <StopMoneyButton stopped={texts.stopMoney} />}
      </section>

      <section className="space-y-3" data-testid="agent-rights">
        <h2 className="section-title">{t('huquqListTitle')}</h2>
        <ul className="card space-y-1 text-sm">
          {(['ozi', 'nazoratda', 'sorab', 'odam'] as const).map((p) => (
            <li key={p}>
              <b>{t(`holat.${p}`)}</b> — {t(`holatHint.${p}`)}
            </li>
          ))}
        </ul>
        <p className="text-sm text-ink-500">
          {t('huquqTightens')}{' '}
          <Link href={`${AGENT_PAGE}?bolim=sozlamalar`} className="font-semibold text-brand-700 underline">
            {t('huquqLimits')}
          </Link>
        </p>
        {RIGHT_GROUPS.map((group) => {
          const open = RIGHT_KEYS.filter((k) => RIGHTS[k].group === group);
          const locked = (Object.entries(LOCKED_RIGHTS) as [LockedKey, LockedRight][]).filter(([, r]) => r.group === group);
          return (
            <div key={group} className="card space-y-3">
              <h3 className="text-sm font-bold text-ink-700">{t(`huquqGroup.${group}`)}</h3>
              <ul className="space-y-3">
                {open.map((k) => {
                  const now = inForce(k, stored, categories);
                  const spec: OpenRight = RIGHTS[k];
                  return row(k, now.position, {
                    positions: spec.positions,
                    why: now.tickOff ? t('huquqTickOff') : now.chosen ? undefined : t('huquqDerived'),
                  });
                })}
                {group === 'acts' &&
                  drawnActs().map((k) => {
                    const spec = (ACTS as ActRegistry)[k]!;
                    const own = acts.get(k);
                    // A colleague's figure waits for a ✅ whichever place is chosen (3a) — said where the choice is made.
                    const why = [k === 'relay_answer' ? t('relayHint') : null, own ? null : t('huquqDerived')].filter(Boolean).join(' · ');
                    return row(k, own ?? spec.default, { positions: spec.positions, later: spec.later, why: why || undefined });
                  })}
                {locked.map(([k, r]) => row(k, r.position, { why: t(`huquqLock.${r.lock}`) }))}
              </ul>
            </div>
          );
        })}
      </section>

      <section className="space-y-2" data-testid="agent-uses">
        <h2 className="section-title">{t('useTitle', { n: uses.total })}</h2>
        <p className="text-sm text-ink-500">{t('useHint')}</p>
        {uses.rows.length === 0 ? (
          <p className="card text-center text-sm text-ink-500" data-testid="agent-uses-empty">
            {t('useEmpty')}
          </p>
        ) : (
          uses.rows.map((u) => (
            <article key={u.draftId} className="card space-y-2" data-testid="agent-use" data-draft-id={u.draftId}>
              <RowHead at={u.usedAt} chatHref={u.chatHref} t={t} />
              <p className="text-xs font-semibold text-ink-700">{u.actions.map((a) => nameOf(a, t)).join(' · ')}</p>
              <Pair customer={u.customer} reply={u.reply} t={t} />
              {u.mayMark && <UseMarkButtons draftId={u.draftId} acts={u.actions.map((a) => ({ key: a, name: nameOf(a, t) }))} />}
            </article>
          ))
        )}
        {uses.total > uses.rows.length && uses.rows.length > 0 && (
          <p className="text-sm text-ink-500">{t('huquqMore', { shown: uses.rows.length, total: uses.total })}</p>
        )}
      </section>

      {textsReady && (
        <section className="space-y-2" data-testid="agent-checks">
          <h2 className="section-title">{t('tungiTitle', { n: checks.total })}</h2>
          <p className="text-sm text-ink-500">{texts.on ? t('tungiHint') : t('tungiOff')}</p>
          {checks.lastDay && checks.total === 0 && (
            <p className="card text-sm text-good" data-testid="agent-checks-clean">
              {t('tungiClean', { day: checks.lastDay })}
            </p>
          )}
          {checks.rows.map((c) => (
            <article key={c.id} className="card space-y-2" data-testid="agent-check">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-ink-500">
                <span>{c.day}</span>
                {c.chatHref && (
                  <Link href={c.chatHref} className="font-semibold text-brand-700 underline">
                    {t('openChat')}
                  </Link>
                )}
              </div>
              <p className="text-sm font-semibold">{t(`tungiCheck.${c.checkName}` as 'tungiCheck.numeral_maps')}</p>
              {c.action && <p className="text-xs text-ink-500">{nameOf(c.action, t)}</p>}
              <CheckSeenButton id={c.id} />
            </article>
          ))}
        </section>
      )}

      {textsReady && (
        <section className="space-y-2" data-testid="agent-texts">
          <h2 className="section-title">{t('matnTitle')}</h2>
          <div className="card space-y-3">
            <p className="text-sm text-ink-500">{t('matnHint')}</p>
            <p className="text-sm font-semibold" data-testid="agent-texts-state">
              {texts.on ? t('matnIsOn') : t('matnIsOff')}
            </p>
            {governs && <ReadyTextsSwitch on={texts.on} />}
          </div>
          {TEMPLATE_KINDS.map((kind) => {
            const rows = textRows.filter((r) => r.kind === kind);
            return (
              <details key={kind} className="card" data-testid="agent-text-kind" data-kind={kind}>
                <summary className="cursor-pointer text-sm font-semibold">
                  {t(`matnKind.${kind}`)} · {t('matnCount', { done: rows.filter((r) => r.approved).length, all: rows.length })}
                </summary>
                <ul className="mt-3 space-y-3">
                  {rows.map((r) => (
                    <li key={r.locale} className="space-y-2 border-t border-line pt-3" data-testid="agent-text" data-locale={r.locale}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                        <b>{t(`matnTil.${r.locale}`)}</b>
                        <span className={r.approved ? 'text-good' : 'text-warn'}>
                          {r.approved ? t('matnApproved', { at: when(r.approved.at) }) : r.changed ? t('matnChanged') : t('matnNotApproved')}
                        </span>
                      </div>
                      <p dir="auto" className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                        {r.body}
                      </p>
                      {r.back && <p className="whitespace-pre-wrap text-xs text-ink-500 [overflow-wrap:anywhere]">{t('matnBack', { text: r.back })}</p>}
                      {governs && <TextApproval kind={kind} locale={r.locale} seen={r.md5} approved={r.approved !== null} />}
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </section>
      )}

      <section className="space-y-2" data-testid="agent-guard">
        <h2 className="section-title">{t('olchovTitle')}</h2>
        <div className="card space-y-3">
          <p className="text-sm text-ink-500">{t('olchovHint')}</p>
          <GuardForm
            stored={{ mode: guard.mode, tier: guard.tier, strongTier: guard.strongTier, dailyLimit: String(guard.dailyLimit) }}
            editable={governs}
            max={REVIEW_DAILY_MAX}
          />
        </div>
      </section>

      {shadow && (
        <section className="space-y-2" data-testid="agent-shadow">
          <h2 className="section-title">{t('solishtirTitle')}</h2>
          {shadow.counts.total === 0 ? (
            <p className="card text-center text-sm text-ink-500" data-testid="agent-shadow-empty">
              {t('solishtirEmpty')}
            </p>
          ) : (
            <ul className="card space-y-1 text-sm" data-testid="agent-shadow-counts">
              <li>{t('solishtirTotal', { n: shadow.counts.total })}</li>
              <li>{t('solishtirAgreed', { n: shadow.counts.agreed })}</li>
              <li>{t('solishtirOldStop', { n: shadow.counts.oldStopNewGo })}</li>
              <li>{t('solishtirNewStop', { n: shadow.counts.oldGoNewStop })}</li>
              {shadow.counts.unavailable > 0 && <li>{t('solishtirUnavailable', { n: shadow.counts.unavailable })}</li>}
              <li>
                {t('solishtirMarked', {
                  fresh: shadow.counts.newRight,
                  old: shadow.counts.oldRight,
                  both: shadow.counts.bothWrong,
                  open: shadow.counts.open,
                })}
              </li>
            </ul>
          )}
          {shadow.rows.map((s) => (
            <article key={s.draftId} className="card space-y-2" data-testid="agent-shadow-row" data-draft-id={s.draftId}>
              <RowHead at={s.at} chatHref={s.chatHref} t={t} />
              <p className="text-sm font-semibold">{t(`solishtirKind.${s.disagree}`)}</p>
              {s.oldCodes.length > 0 && (
                <p className="text-sm text-ink-700">{t('solishtirOldWhy', { why: s.oldCodes.map(ruleWord).join('; ') })}</p>
              )}
              {s.classes.length > 0 && (
                <p className="text-sm text-ink-700">
                  {t('solishtirNewWhy', { why: s.classes.map((c) => t(`tekshirSinf.${c}` as 'tekshirSinf.discount')).join('; ') })}
                </p>
              )}
              {s.note && <p className="text-xs text-ink-500 [overflow-wrap:anywhere]">{s.note}</p>}
              <Pair customer={s.customer} reply={s.reply} t={t} />
              {s.mayMark && <ShadowMarkButtons draftId={s.draftId} />}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
