import { and, asc, eq, gte, inArray, isNotNull, isNull, not, or, sql, type SQL } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCaseRoutes, agentCases, agentDrafts, agentSamples, agentSignalAcks, agentSignals } from '../../platform/db/schema';
import { signalStanding } from '../../platform/diagnostics/signals';
import { readAgentWorkTime } from '../../platform/settings/service';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { seesAllTg } from '../crm/conversations';
import { countingDownSql } from './auto-send';
import { personNames } from './card-reader';
import { caseTextFor, type CaseRole } from './case-sight';
import { agentAutoReady, agentEngineReady, agentInboxReady, agentToliq1aReady, mayRunAgent, readAgentConfig } from './config';
import { chatIdentity, identityLabel } from './context';
import { draftWaitStart } from './escalate';
import { LIVENESS_SIGNAL_KEY } from './liveness';
import { SAMPLE_DRAW_MINUTES, SAMPLE_UNMARKED } from './sample';
import { cardSightFor, recipientsOf, seatFacts, speakersOf, type SeatFacts } from './speakers';
import { chatHrefOf, type WebViewer } from './web-page';
import { workMinutesBetween } from './work-clock';

/**
 * «AI qutisi» — everything of the AI's that waits for a PERSON, read in one place (stage 3a §4.5, #513): the page, the
 * bot's list, a colleague's own page and the morning line ask `inboxFor` / `inboxCounts` and never a table. The five
 * kinds are a VIEW over what is already stored; nothing here writes.
 *
 * WHOSE. The account's own people — the pair, or the holder where there is no pair — read everything of that account,
 * and so does whoever the AI page admits with the supervision view. Anybody else reads his own OPEN places and nothing
 * more: a calculator asked one customs question does not get the company's chats with it.
 *
 * It lists what waits, so «oldest first» is the order, and each kind is capped (`INBOX_CAP`) beside a true count.
 */

export const INBOX_KINDS = ['savol', 'ruxsat', 'shikoyat', 'tekshiruv', 'signal'] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

export type InboxSource =
  | { source: 'case'; caseKind: string }
  | { source: 'draft' }
  | { source: 'sample' }
  | { source: 'signal' }
  /** The machine's own silence (`agent:liveness`): a standing alarm, taken back by itself — it has no «Tekshirdim». */
  | { source: 'alarm' };

/** Pure: which of the five a stored thing is. A case kind a newer build wrote is a question — shown, never dropped. */
export function inboxKindOf(row: InboxSource): InboxKind {
  switch (row.source) {
    case 'case':
      return row.caseKind === 'complaint' ? 'shikoyat' : row.caseKind === 'act' ? 'ruxsat' : 'savol';
    case 'draft':
      return 'ruxsat';
    case 'sample':
      return 'tekshiruv';
    case 'signal':
    case 'alarm':
      return 'signal';
  }
}

/** What a row offers — the `aq:` ops and the doors that exist already; a drawer maps each to its own control. */
export type InboxButton = 'answer' | 'take' | 'not_mine' | 'close_complaint' | 'ack' | 'open';

export interface InboxRow {
  kind: InboxKind;
  source: InboxSource['source'];
  /** The case / draft / signal id; a sample's is its draft's; the alarm's its key. */
  id: string;
  /** The case's or the signal's topic; null elsewhere. */
  topic: string | null;
  /** The customer as the cards name him; null for the alarm. */
  label: string | null;
  /** A case's question, in this reader's sight; null where the row's own card or page says it. */
  text: string | null;
  /** Names of the people it waits on, in the order they were called. */
  waitsOn: string[];
  since: Date;
  /** Working minutes it has waited. */
  minutes: number;
  /** The chat's page — for the account's own people only: a colleague cannot open another number's chat. */
  chatHref: string | null;
  buttons: InboxButton[];
}

export type InboxCounts = Record<InboxKind, number> & {
  /** The viewer's own open places — the row on «Bugun». */
  mine: number;
};

export const INBOX_CAP = 30;
/** A signal nobody ticked stops being shown after a week: the table begins long before «Tekshirdim» does. */
export const SIGNAL_SHOWN_MS = 7 * 86_400_000;
const READ_AT_ONCE = 4;

interface Scope {
  /** `null` — every account; else the accounts he speaks for (his own among them). */
  accounts: string[] | null;
  facts: SeatFacts;
  sight: Awaited<ReturnType<typeof cardSightFor>>;
}

async function scopeOf(viewer: WebViewer): Promise<Scope> {
  const [config, facts, sight] = await Promise.all([readAgentConfig(), seatFacts(), cardSightFor(viewer.id)]);
  const page = mayRunAgent({ id: viewer.id, roles: viewer.roles ?? [] }, config);
  if (page && seesAllTg(viewer)) return { accounts: null, facts, sight };
  const seat = facts.seat && recipientsOf(speakersOf(facts.seat, facts), true).includes(viewer.id) ? [facts.seat] : [];
  return { accounts: [...new Set([viewer.id, ...seat])], facts, sight };
}

/** Told means asked: before his card is sent the answer door refuses him, so the question is not in his box either. */
const mineSql = (userId: string) => sql`EXISTS (
  SELECT 1 FROM agent_case_routes mr
   WHERE mr.case_id = ${agentCases}.id AND mr.user_id = ${userId}::uuid AND mr.closed_at IS NULL AND mr.notified_at IS NOT NULL)`;

/** Open cases this viewer reads. `routes` false: 0165 has not landed — 1b's cases, and nobody has a place. */
function casesWhere(viewer: WebViewer, s: Scope, routes: boolean): SQL | undefined {
  const own = s.accounts === null ? undefined : inArray(agentCases.managerUserId, s.accounts);
  return and(eq(agentCases.status, 'open'), own && routes ? or(own, mineSql(viewer.id)) : own);
}

/** A reply that waits for a person: live, and not going by itself in a minute. */
async function draftsWhere(s: Scope, now: Date): Promise<SQL | undefined> {
  return and(
    s.accounts === null ? undefined : inArray(agentDrafts.managerUserId, s.accounts),
    inArray(agentDrafts.status, ['pending', 'editing']),
    (await agentAutoReady()) ? not(countingDownSql(sql`${agentDrafts}.id`, now)) : undefined,
  );
}

/** The NEWEST sample drawn by then — the page's own day (`sampleView`): on Saturday Friday's replies still wait there. */
const samplesWhere = (s: Scope, today: string) =>
  and(
    eq(agentSamples.day, sql`(SELECT max(ns.day) FROM agent_samples ns WHERE ns.day <= ${today}::date)`),
    SAMPLE_UNMARKED,
    s.accounts === null ? undefined : inArray(agentSamples.managerUserId, s.accounts),
  );

const signalsWhere = (s: Scope, now: Date) =>
  and(
    s.accounts === null ? undefined : inArray(agentSignals.managerUserId, s.accounts),
    gte(agentSignals.createdAt, new Date(now.getTime() - SIGNAL_SHOWN_MS)),
    isNull(agentSignalAcks.signalId),
  );

interface Raw {
  src: InboxSource;
  id: string;
  topic: string | null;
  managerUserId: string;
  peerId: bigint | null;
  since: Date;
  question: string | null;
  waitsOn: string[];
}

/** What waits, oldest first within its kind, the kinds in `INBOX_KINDS`' order. `kind` narrows it to one. */
export async function inboxFor(
  viewer: WebViewer,
  filter: { kind?: InboxKind } = {},
  now: Date = new Date(),
): Promise<InboxRow[]> {
  if (!(await agentEngineReady())) return [];
  const [routed, sampled, s, work] = await Promise.all([agentInboxReady(), agentToliq1aReady(), scopeOf(viewer), readAgentWorkTime()]);
  const want = (k: InboxKind) => filter.kind === undefined || filter.kind === k;
  // Whom an account's own case waits on: its first speaker, and the deputy once it climbed.
  const speakersFor = (account: string, climbed: boolean) => recipientsOf(speakersOf(account, s.facts), climbed);

  const raw: Raw[] = [];
  if (want('savol') || want('ruxsat') || want('shikoyat')) {
    const kindWhere =
      filter.kind === 'shikoyat'
        ? eq(agentCases.kind, 'complaint')
        : filter.kind === 'ruxsat'
          ? eq(agentCases.kind, 'act')
          : filter.kind === 'savol'
            ? sql`${agentCases.kind} NOT IN ('complaint', 'act')`
            : undefined;
    const rows = await db
      .select()
      .from(agentCases)
      .where(and(casesWhere(viewer, s, routed), kindWhere))
      .orderBy(asc(agentCases.askedAt), asc(agentCases.id))
      .limit(INBOX_CAP);
    const places =
      routed && rows.length > 0
        ? await db
            .select({ caseId: agentCaseRoutes.caseId, userId: agentCaseRoutes.userId })
            .from(agentCaseRoutes)
            .where(and(inArray(agentCaseRoutes.caseId, rows.map((r) => r.id)), isNull(agentCaseRoutes.closedAt)))
            .orderBy(asc(agentCaseRoutes.createdAt), asc(agentCaseRoutes.id))
        : [];
    for (const r of rows) {
      const called = places.filter((p) => p.caseId === r.id).map((p) => p.userId);
      raw.push({
        src: { source: 'case', caseKind: r.kind },
        id: r.id,
        topic: r.topic,
        managerUserId: r.managerUserId,
        peerId: r.peerId,
        since: r.askedAt,
        question: r.question,
        waitsOn: called.length > 0 ? called : speakersFor(r.managerUserId, r.escalatedAt !== null),
      });
    }
  }
  if (want('ruxsat')) {
    const rows = await db
      .select({
        id: agentDrafts.id,
        managerUserId: agentDrafts.managerUserId,
        peerId: agentDrafts.peerId,
        since: draftWaitStart,
        climbed: sql<boolean>`${agentDrafts}.owner_reminded_at IS NOT NULL`,
      })
      .from(agentDrafts)
      .where(await draftsWhere(s, now))
      .orderBy(asc(draftWaitStart), asc(agentDrafts.id))
      .limit(INBOX_CAP);
    for (const r of rows) {
      raw.push({ ...r, src: { source: 'draft' }, topic: null, question: null, waitsOn: speakersFor(r.managerUserId, r.climbed) });
    }
  }
  if (want('tekshiruv') && sampled) {
    const rows = await db
      .select({ id: agentSamples.draftId, managerUserId: agentSamples.managerUserId, peerId: agentSamples.peerId, day: agentSamples.day })
      .from(agentSamples)
      .where(samplesWhere(s, tashkentDay(now)))
      .orderBy(asc(agentSamples.pos))
      .limit(INBOX_CAP);
    for (const { day, ...r } of rows) {
      const drawn = new Date(tashkentDayStart(day).getTime() + SAMPLE_DRAW_MINUTES * 60_000);
      raw.push({ ...r, src: { source: 'sample' }, topic: null, since: drawn, question: null, waitsOn: speakersFor(r.managerUserId, true) });
    }
  }
  if (want('signal') && routed) {
    const rows = await db
      .select({
        id: agentSignals.id,
        topic: agentSignals.topic,
        managerUserId: agentSignals.managerUserId,
        peerId: agentSignals.peerId,
        since: agentSignals.createdAt,
      })
      .from(agentSignals)
      .leftJoin(agentSignalAcks, eq(agentSignalAcks.signalId, agentSignals.id))
      .where(signalsWhere(s, now))
      .orderBy(asc(agentSignals.createdAt), asc(agentSignals.id))
      .limit(INBOX_CAP);
    for (const r of rows) raw.push({ ...r, src: { source: 'signal' }, question: null, waitsOn: speakersFor(r.managerUserId, true) });
    const alarm = await liveness(s);
    if (alarm) {
      raw.push({
        src: { source: 'alarm' },
        id: LIVENESS_SIGNAL_KEY,
        topic: null,
        managerUserId: viewer.id,
        peerId: null,
        since: alarm.since,
        question: null,
        waitsOn: [],
      });
    }
  }

  const names = await personNames(raw.flatMap((r) => r.waitsOn));
  const chats = await labelsOf(raw);
  const rows = raw.map((r): InboxRow => {
    const chat = r.peerId === null ? null : (chats.get(chatKey(r)) ?? null);
    const kind = inboxKindOf(r.src);
    const ofAccount = s.accounts === null || s.accounts.includes(r.managerUserId);
    const role: CaseRole = ofAccount ? 'pair' : 'colleague';
    return {
      kind,
      source: r.src.source,
      id: r.id,
      topic: r.topic,
      label: chat?.label ?? null,
      text: r.question === null ? null : caseTextFor({ question: r.question, lines: [] }, s, role).question,
      waitsOn: r.waitsOn.flatMap((id) => names.get(id) ?? []),
      since: r.since,
      minutes: workMinutesBetween(r.since, now, work),
      chatHref: ofAccount ? (chat?.href ?? null) : null,
      buttons: buttonsFor(r.src, ofAccount),
    };
  });
  return INBOX_KINDS.flatMap((k) =>
    rows.filter((r) => r.kind === k && want(k)).sort((a, b) => a.since.getTime() - b.since.getTime()),
  );
}

/** Pure: what a row offers its reader. A complaint is closed by the account's people, and is nobody's to give back. */
export function buttonsFor(src: InboxSource, ofAccount: boolean): InboxButton[] {
  switch (src.source) {
    case 'case':
      if (src.caseKind === 'complaint') return ofAccount ? ['take', 'close_complaint', 'open'] : ['open'];
      return ofAccount ? ['answer', 'take', 'open'] : ['answer', 'not_mine'];
    case 'signal':
      return ['ack', 'open'];
    default:
      return ['open'];
  }
}

/** The machine's silence concerns whoever runs it: the seat's people, or the page's own readers. */
async function liveness(s: Scope): Promise<{ since: Date } | null> {
  if (s.accounts !== null && !(s.facts.seat && s.accounts.includes(s.facts.seat))) return null;
  const standing = await signalStanding(LIVENESS_SIGNAL_KEY);
  return standing ? { since: standing.since } : null;
}

const chatKey = (r: Pick<Raw, 'managerUserId' | 'peerId'>) => `${r.managerUserId}:${r.peerId}`;

/** Each chat's current name and page, once per chat, a few at a time: ten connections serve every screen. */
async function labelsOf(raw: readonly Raw[]): Promise<Map<string, { label: string; href: string | null }>> {
  const chats = [...new Map(raw.filter((r) => r.peerId !== null).map((r) => [chatKey(r), r])).entries()];
  const out = new Map<string, { label: string; href: string | null }>();
  for (let i = 0; i < chats.length; i += READ_AT_ONCE) {
    await Promise.all(
      chats.slice(i, i + READ_AT_ONCE).map(async ([key, r]) => {
        const identity = await chatIdentity(r.managerUserId, r.peerId!);
        out.set(key, { label: identityLabel(identity), href: chatHrefOf(identity) });
      }),
    );
  }
  return out;
}

const NOTHING: InboxCounts = { savol: 0, ruxsat: 0, shikoyat: 0, tekshiruv: 0, signal: 0, mine: 0 };
const N = sql<number>`count(*)`.mapWith(Number);

/**
 * What the tab's badge, «Hammasi» and the chips say — one arithmetic: the «eslab qolaymi?» cards are drawn among the
 * questions, so a badge that alone counted them read one more than the list under it.
 */
export function inboxTotals(counts: InboxCounts | null, remember: number): { all: number; by: Record<InboxKind, number> } {
  const by = Object.fromEntries(INBOX_KINDS.map((k) => [k, (counts?.[k] ?? 0) + (k === 'savol' ? remember : 0)])) as Record<InboxKind, number>;
  return { all: INBOX_KINDS.reduce((sum, k) => sum + by[k], 0), by };
}

/** The true numbers beside a capped list — the same predicates, never the lists' lengths. */
export async function inboxCounts(viewer: WebViewer, now: Date = new Date()): Promise<InboxCounts> {
  if (!(await agentEngineReady())) return { ...NOTHING };
  const [routed, sampled, s] = await Promise.all([agentInboxReady(), agentToliq1aReady(), scopeOf(viewer)]);
  const none = Promise.resolve([{ n: 0 }]);
  const [cases, drafts, samples, signals, mine, alarm] = await Promise.all([
    db.select({ kind: agentCases.kind, n: N }).from(agentCases).where(casesWhere(viewer, s, routed)).groupBy(agentCases.kind),
    db.select({ n: N }).from(agentDrafts).where(await draftsWhere(s, now)),
    sampled ? db.select({ n: N }).from(agentSamples).where(samplesWhere(s, tashkentDay(now))) : none,
    routed
      ? db.select({ n: N }).from(agentSignals).leftJoin(agentSignalAcks, eq(agentSignalAcks.signalId, agentSignals.id)).where(signalsWhere(s, now))
      : none,
    routed
      ? db
          .select({ n: N })
          .from(agentCaseRoutes)
          .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
          .where(and(eq(agentCaseRoutes.userId, viewer.id), isNull(agentCaseRoutes.closedAt), isNotNull(agentCaseRoutes.notifiedAt), eq(agentCases.status, 'open')))
      : none,
    routed ? liveness(s) : Promise.resolve(null),
  ]);
  const out: InboxCounts = { ...NOTHING };
  for (const c of cases) out[inboxKindOf({ source: 'case', caseKind: c.kind })] += c.n;
  out.ruxsat += drafts[0]?.n ?? 0;
  out.tekshiruv += samples[0]?.n ?? 0;
  out.signal += (signals[0]?.n ?? 0) + (alarm ? 1 : 0);
  out.mine = mine[0]?.n ?? 0;
  return out;
}
