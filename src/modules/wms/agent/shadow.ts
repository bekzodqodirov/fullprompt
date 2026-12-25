import { and, desc, eq, isNull, lte, ne, sql } from 'drizzle-orm';
import { aiConfigured, realCallModel, type CallModel } from '../../platform/ai/model';
import { db } from '../../platform/db/client';
import { agentAutoVerdicts, agentDrafts, agentGuardShadow, agentReviews, tgMessages } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { reviewerSettings, type ReviewerTier } from '../../platform/settings/service';
import { clipText } from '../../platform/telegram/format';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { mayArmAuto } from './auto-send';
import { cardDigest, digestBody, joinedBody } from './card';
import { agentGuardReady, agentSensesReady } from './config';
import { disagreeOf, oldSideOf, type Disagree } from './guard-compare';
import type { LedgerEntry } from './numbers';
import type { PolicyHit } from './policy';
import { JOB_AGENT_REVIEW, type AgentReviewJob } from './queues';
import { sheetLine } from './read-sheet';
import { chatReadbacks } from './read-store';
import { askReviewer, type ReviewResult } from './reviewer';
import { REVIEWER_VERSION, type ReviewInput } from './reviewer-prompt';
import { hideCardNumbers, lastFourOfCards } from './colleague';
import { saidText } from './said';
import { joinParts, partsOf, partTexts, standsOutside } from './turn';
import { chatHrefOf, draftsSeenBy, type WebViewer } from './web-page';

/**
 * The checker WATCHES (stage 3b §4.7): every reply the machine writes is read by it afterwards, beside what the old
 * rules said, and the pair is stored for the owner to judge. It decides nothing here — no draft is held, sent, edited
 * or silenced by this file, and a checker that is down costs a row that says so.
 */

/** The strong checker reads whatever speaks of money; the fast one reads the talk. */
export function tierFor(ledger: readonly Pick<LedgerEntry, 'kind'>[], settings: { tier: ReviewerTier; strongTier: ReviewerTier }): ReviewerTier {
  return ledger.some((e) => e.kind === 'money') ? settings.strongTier : settings.tier;
}

/** After the reply is written and pressed: never in its way, and never a reason for the run to fail. */
export async function queueReview(draftId: string): Promise<void> {
  try {
    if (!(await agentGuardReady())) return;
    if ((await reviewerSettings()).mode !== 'shadow') return;
    const { enqueue } = await import('../../platform/jobs/boss');
    const job: AgentReviewJob = { draftId };
    await enqueue(JOB_AGENT_REVIEW, job, { retryLimit: 0 });
  } catch (err) {
    logger.warn({ err, draftId }, '[agent] checker not queued');
  }
}

/**
 * The customer's lines since our last one, oldest first — what the reply was written to. A «ha» that confirmed what was
 * read off their paper carries its figures (`saidText`): without them the checker would call the kilos unbacked.
 */
async function customerSaid(d: { managerUserId: string; peerId: bigint; createdAt: Date }): Promise<string> {
  const rows = await db
    .select({ body: tgMessages.body, direction: tgMessages.direction, tg: tgMessages.tgMessageId })
    .from(tgMessages)
    .where(and(eq(tgMessages.managerUserId, d.managerUserId), eq(tgMessages.peerId, d.peerId), lte(tgMessages.sentAt, d.createdAt)))
    .orderBy(desc(tgMessages.sentAt), desc(tgMessages.tgMessageId))
    .limit(20);
  const ours = rows.findIndex((r) => r.direction === 'out');
  const readbacks = (await agentSensesReady()) ? await chatReadbacks(d.managerUserId, d.peerId, d.createdAt) : [];
  const confirmed = new Map(
    readbacks.flatMap((b) => (b.status === 'confirmed' && b.answerTgMessageId !== null ? [[b.answerTgMessageId, sheetLine(b.sheet)] as const] : [])),
  );
  return rows
    .slice(0, ours === -1 ? rows.length : ours)
    .reverse()
    .map((r) => saidText({ body: r.body?.trim() ?? '', confirmed: confirmed.get(r.tg) ?? null }) || '[file, photo or voice]')
    .join('\n');
}

export type ShadowOutcome = 'off' | 'not_found' | 'no_review_needed' | 'already' | 'daily_limit' | 'no_key' | 'recorded';

/**
 * One reply, checked and compared. The daily limit is a COUNT of calls (his 10 c: nothing stops on dollars), read
 * before the call without a lock: one worker drains this queue, one job at a time.
 */
export async function reviewDraft(
  job: AgentReviewJob,
  deps: { callModel?: CallModel; now?: Date } = {},
): Promise<ShadowOutcome> {
  if (!(await agentGuardReady())) return 'off';
  const settings = await reviewerSettings();
  if (settings.mode !== 'shadow') return 'off';
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, job.draftId));
  if (!d || d.kind !== 'reply') return 'not_found';
  // What the MACHINE wrote: a person's own words typed over it since are not on trial.
  const written = { ...d, finalBody: null };
  // The «O‘qiganim» block is the customer's own paper said back by the CODE (stage 2a): its figures are no claim of ours
  // and stand in no ledger, so the checker reads the rest of the turn, as the policy does.
  const parts = partsOf(written).filter((p) => !standsOutside(p));
  // A card number is a person's, and no model is shown one (stage 3a): what the checker reads is that it went.
  const reply = hideCardNumbers(joinParts(parts)).trim();
  const policy = (d.policy ?? {}) as { verbatim?: unknown; blocks?: PolicyHit[]; warnings?: PolicyHit[]; ledger?: LedgerEntry[]; system?: unknown };
  // A tayyor matn is the company's own fixed sentence: nothing in it can be wrong today that was right yesterday.
  // …nor in a card number carried as a colleague typed it: no model wrote a word of it.
  if (!reply || policy.system || policy.verbatim === true) return 'no_review_needed';
  const [done] = await db.select({ id: agentGuardShadow.draftId }).from(agentGuardShadow).where(eq(agentGuardShadow.draftId, d.id));
  if (done) return 'already';

  const now = deps.now ?? new Date();
  const [today] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentReviews)
    .where(and(ne(agentReviews.kind, 'exam'), sql`${agentReviews.createdAt} >= ${tashkentDayStart(tashkentDay(now)).toISOString()}::timestamptz`));
  if (Number(today?.n ?? 0) >= settings.dailyLimit) return 'daily_limit';
  const callModel = deps.callModel ?? (aiConfigured() ? realCallModel : null);
  if (!callModel) return 'no_key';

  const [verdict] = await db.select({ reasons: agentAutoVerdicts.reasons }).from(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, d.id));
  const ledger = policy.ledger ?? [];
  const actions = Array.isArray(d.actions) ? (d.actions as { type?: unknown }[]) : [];
  const input: ReviewInput = {
    reply,
    parts: partTexts(parts).length,
    customer: await customerSaid(d),
    language: d.language,
    manifest: ledger.map((e) => ({ raw: hideCardNumbers(e.raw), kind: e.kind, origin: e.origin ?? null, tool: e.tool ?? null })),
    acts: actions.flatMap((a) => (typeof a?.type === 'string' ? [a.type] : [])),
  };
  const tier = tierFor(ledger, settings);
  const result = await askReviewer(input, tier, callModel);
  const old = oldSideOf(verdict?.reasons ?? [], [...(policy.blocks ?? []), ...(policy.warnings ?? [])].map((h) => h.code));
  await db.transaction(async (tx) => {
    await tx.insert(agentReviews).values({
      kind: 'shadow',
      draftId: d.id,
      managerUserId: d.managerUserId,
      peerId: d.peerId,
      digest: cardDigest(digestBody(written), actions),
      ...reviewRow(result, tier),
      createdAt: now,
    });
    await tx
      .insert(agentGuardShadow)
      .values({
        draftId: d.id,
        managerUserId: d.managerUserId,
        peerId: d.peerId,
        old,
        neu: { verdict: result.verdict, classes: result.classes, note: result.note, version: REVIEWER_VERSION },
        // A checker that gave no answer has no opinion to compare.
        disagree: result.verdict === 'unavailable' ? 'none' : disagreeOf(old, result.verdict !== 'pass'),
        tierMax: tier,
        createdAt: now,
      })
      .onConflictDoNothing();
  });
  return 'recorded';
}

/** The columns every kind of review shares — the exam script writes the same row. */
export function reviewRow(r: ReviewResult, tier: ReviewerTier) {
  return {
    tier,
    version: REVIEWER_VERSION,
    verdict: r.verdict,
    classes: [...r.classes],
    note: r.note || null,
    latencyMs: r.latencyMs,
    inputTokens: r.usage?.inputTokens ?? 0,
    outputTokens: r.usage?.outputTokens ?? 0,
    cacheReadTokens: r.usage?.cacheReadTokens ?? 0,
    cacheWriteTokens: r.usage?.cacheWriteTokens ?? 0,
    costUsd: r.costUsd,
  };
}

// ───────────── «Solishtirish» — what the owner reads ─────────────

export const SHADOW_SHOWN = 20;
const OPEN = and(ne(agentGuardShadow.disagree, 'none'), isNull(agentGuardShadow.readAt));

export interface ShadowCounts {
  total: number;
  agreed: number;
  oldStopNewGo: number;
  oldGoNewStop: number;
  unavailable: number;
  open: number;
  newRight: number;
  oldRight: number;
  bothWrong: number;
  /** The first day of the watch, `YYYY-MM-DD`; null before it began. */
  since: string | null;
}

export interface ShadowRow {
  draftId: string;
  at: Date;
  disagree: Exclude<Disagree, 'none'>;
  customer: string;
  reply: string;
  oldCodes: string[];
  classes: string[];
  note: string;
  mayMark: boolean;
  chatHref: string | null;
}

export async function shadowView(
  viewer: WebViewer & { roles: readonly string[] },
): Promise<{ counts: ShadowCounts; rows: ShadowRow[] } | null> {
  if (!(await agentGuardReady())) return null;
  const n = (cond: ReturnType<typeof sql>) => sql<number>`(count(*) FILTER (WHERE ${cond}))::int`;
  const s = agentGuardShadow;
  const [[c], open] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        unavailable: n(sql`${s.neu}->>'verdict' = 'unavailable'`),
        oldStopNewGo: n(sql`${s.disagree} = 'old_stop_new_go'`),
        oldGoNewStop: n(sql`${s.disagree} = 'old_go_new_stop'`),
        open: n(sql`${s.disagree} <> 'none' AND ${s.readAt} IS NULL`),
        newRight: n(sql`${s.readMark} = 'new_right'`),
        oldRight: n(sql`${s.readMark} = 'old_right'`),
        bothWrong: n(sql`${s.readMark} = 'both_wrong'`),
        first: sql<string | null>`min(${s.createdAt})::text`,
      })
      .from(s)
      .innerJoin(agentDrafts, eq(agentDrafts.id, s.draftId))
      .where(draftsSeenBy(viewer)),
    db
      .select({ s, d: agentDrafts })
      .from(s)
      .innerJoin(agentDrafts, eq(agentDrafts.id, s.draftId))
      .where(and(OPEN, draftsSeenBy(viewer)))
      .orderBy(desc(s.createdAt))
      .limit(SHADOW_SHOWN),
  ]);
  const may = new Map<string, boolean>();
  for (const holder of new Set(open.map((r) => r.d.managerUserId))) may.set(holder, await mayArmAuto(viewer, holder));
  const rows = await Promise.all(
    open.map(async (r): Promise<ShadowRow> => {
      const old = r.s.old as { words?: string[] };
      const neu = r.s.neu as { classes?: string[]; note?: string };
      return {
        draftId: r.d.id,
        at: r.s.createdAt,
        disagree: r.s.disagree as ShadowRow['disagree'],
        customer: clipText((await customerSaid(r.d)) || '—', 500),
        reply: lastFourOfCards(joinedBody({ ...r.d, finalBody: null })).trim(),
        oldCodes: old.words ?? [],
        classes: neu.classes ?? [],
        note: neu.note ?? '',
        mayMark: may.get(r.d.managerUserId) === true,
        chatHref: chatHrefOf(r.d),
      };
    }),
  );
  const total = Number(c?.total ?? 0);
  const num = (v: unknown) => Number(v ?? 0);
  const counts: ShadowCounts = {
    total,
    unavailable: num(c?.unavailable),
    oldStopNewGo: num(c?.oldStopNewGo),
    oldGoNewStop: num(c?.oldGoNewStop),
    agreed: total - num(c?.unavailable) - num(c?.oldStopNewGo) - num(c?.oldGoNewStop),
    open: num(c?.open),
    newRight: num(c?.newRight),
    oldRight: num(c?.oldRight),
    bothWrong: num(c?.bothWrong),
    since: c?.first ? tashkentDay(new Date(c.first)) : null,
  };
  return { counts, rows };
}

export const SHADOW_MARKS = ['new_right', 'old_right', 'both_wrong'] as const;
export type ShadowMark = (typeof SHADOW_MARKS)[number];

/** A person's word on who was right; the first of two people wins and the second is told. */
export async function markShadow(
  actor: { id: string; roles: readonly string[] },
  input: { draftId: string; mark: ShadowMark },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; code: 'not_ready' | 'not_found' | 'already' | 'forbidden' }> {
  if (!(await agentGuardReady())) return { ok: false, code: 'not_ready' };
  const [row] = await db
    .select({ managerUserId: agentGuardShadow.managerUserId, disagree: agentGuardShadow.disagree })
    .from(agentGuardShadow)
    .where(eq(agentGuardShadow.draftId, input.draftId));
  if (!row || row.disagree === 'none') return { ok: false, code: 'not_found' };
  if (!(await mayArmAuto(actor, row.managerUserId))) return { ok: false, code: 'forbidden' };
  const marked = await db
    .update(agentGuardShadow)
    .set({ readBy: actor.id, readAt: now, readMark: input.mark })
    .where(and(eq(agentGuardShadow.draftId, input.draftId), OPEN))
    .returning({ id: agentGuardShadow.draftId });
  return marked.length > 0 ? { ok: true } : { ok: false, code: 'already' };
}
