import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { db, type Tx } from '@/modules/platform/db/client';
import { agentReadings, attachments, clients, clientTransactions, paymentClaims } from '@/modules/platform/db/schema';
import { getStorage } from '@/modules/platform/files/storage';
import { logger } from '@/modules/platform/logger';
import { agentMoneyReady, agentMoneyReadyOn } from '../agent/config';
import type { AgentContext, ChatMessage } from '../agent/context';
import { CLAIM_QUESTION } from '../agent/money-asks';

/**
 * «Pulni to'ladim» (stage 6 P4, the owner's 14 b): what a customer SAYS about a payment, kept for the accountant. A
 * claim is never money — nothing here writes the ledger: «Topildi» points at a payment somebody already entered, and the
 * customer hears about it through the case's answer.
 */

const HASH_WAIT_MS = 10_000;
const CLAIM_LOOKBACK_DAYS = 90;

export type ClaimOutcome =
  | { kind: 'asked'; caseId: string; created: boolean }
  /** The same cheque was already looked at — the accountant's word on it stands. */
  | { kind: 'decided'; status: 'matched' | 'rejected' }
  | { kind: 'held' }
  | { kind: 'failed'; refusal: string };

/** The figure as the customer typed it, with its currency word — a hint for the eye, never parsed into money. */
export function saidAmountOf(text: string): string | null {
  const m = /\$\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:\$|usd|dollar\p{L}*|доллар\p{L}*|so['‘’ʻ`]?m\p{L}*|сум\p{L}*|mln\p{L}*|млн\p{L}*|million\p{L}*|yuan\p{L}*|юан\p{L}*|¥|元)/iu.exec(text);
  return m ? m[0].replace(/\s+/gu, ' ').trim().slice(0, 60) : null;
}

const isPicture = (type: string) => /^(?:image\/|application\/pdf)/iu.test(type);

/** The cheque: the file of the cited line, else of the line that made the claim, else the burst's newest picture. */
function chequeOf(ctx: AgentContext, line: ChatMessage, photo: ChatMessage | null) {
  const burst = [...ctx.burst].reverse();
  for (const m of [photo, line, ...burst]) {
    const file = m && m.direction === 'in' ? (m.files ?? []).find((f) => isPicture(f.contentType)) : undefined;
    if (file) return file;
  }
  return null;
}

async function hashOf(attachmentId: string): Promise<string | null> {
  const [a] = await db.select({ key: attachments.storageKey }).from(attachments).where(eq(attachments.id, attachmentId));
  if (!a) return null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const bytes = await Promise.race([
      getStorage().get(a.key),
      new Promise<null>((done) => { timer = setTimeout(() => done(null), HASH_WAIT_MS); }),
    ]);
    return bytes ? createHash('sha256').update(bytes).digest('hex') : null;
  } catch (err) {
    // The claim stands without its picture's print: one more row for the accountant, never a lost «to'ladim».
    logger.warn({ err, attachmentId }, '[agent] cheque not hashed');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readTextOf(attachmentId: string): Promise<string | null> {
  const [r] = await db.select({ result: agentReadings.result, status: agentReadings.status }).from(agentReadings).where(eq(agentReadings.attachmentId, attachmentId));
  const summary = (r?.result as { summary?: unknown } | null | undefined)?.summary;
  return typeof summary === 'string' && summary.trim() !== '' ? [...summary.trim()].slice(0, 300).join('') : null;
}

export async function claimPayment(
  ctx: AgentContext,
  ask: { anchorTgMessageId: bigint; burstSeenAt: Date | null; runId: string | null },
  line: ChatMessage,
  photo: ChatMessage | null,
): Promise<ClaimOutcome> {
  if (!(await agentMoneyReady())) return { kind: 'failed', refusal: 'failed' };
  // A claim is filed under a client only when the chat is proven his; otherwise the question alone goes to a person.
  const clientId = ctx.identity.cargoAllowed ? ctx.identity.clientId : null;
  const file = chequeOf(ctx, line, photo);
  const imageHash = clientId && file ? await hashOf(file.attachmentId) : null;
  if (clientId && imageHash) {
    const [same] = await db
      .select({ status: paymentClaims.status, caseId: paymentClaims.caseId })
      .from(paymentClaims)
      .where(and(eq(paymentClaims.clientId, clientId), eq(paymentClaims.imageHash, imageHash)));
    if (same && same.status !== 'open') return { kind: 'decided', status: same.status };
    if (same?.caseId) return { kind: 'asked', caseId: same.caseId, created: false };
  }

  const { performAct } = await import('../agent/acts');
  const cited = [line.id, ...(photo && photo.id !== line.id ? [photo.id] : [])];
  const out = await performAct(
    'ask_owner',
    {
      managerUserId: ctx.managerUserId,
      peerId: ctx.peerId,
      clientId: ctx.identity.clientId,
      leadId: ctx.identity.leadId,
      anchorTgMessageId: ask.anchorTgMessageId,
      burstSeenAt: ask.burstSeenAt,
      runId: ask.runId,
    },
    { question: CLAIM_QUESTION, citedMessageIds: cited, topic: 'payment_claims' },
  );
  if (!out.ok || out.status !== 'done' || typeof out.result.caseId !== 'string') {
    return { kind: 'failed', refusal: out.ok ? 'failed' : out.refusal === 'failed' ? (out.error ?? 'failed') : out.refusal };
  }
  const caseId = out.result.caseId;
  const { readCase } = await import('../agent/cases');
  if ((await readCase(caseId))?.kind !== 'question') return { kind: 'held' };
  if (clientId) {
    const words = (line.body || '').trim();
    await db
      .insert(paymentClaims)
      .values({
        clientId,
        managerUserId: ctx.managerUserId,
        peerId: ctx.peerId,
        tgMessageId: line.tgMessageId,
        attachmentId: file?.attachmentId ?? null,
        imageHash,
        saidText: words === '' ? '(faqat rasm)' : [...words].slice(0, 500).join(''),
        saidAmount: saidAmountOf(words),
        readText: file ? await readTextOf(file.attachmentId) : null,
        caseId,
      })
      .onConflictDoNothing();
  }
  return { kind: 'asked', caseId, created: out.result.created === true };
}

export interface ClaimRow {
  id: string;
  clientId: string;
  clientCode: string;
  clientName: string;
  saidText: string;
  saidAmount: string | null;
  readText: string | null;
  attachmentId: string | null;
  contentType: string | null;
  createdAt: Date;
  /** Payments of this client somebody already entered and no other claim points at. */
  payments: { id: string; txDate: string; amount: string; currency: string; method: string | null }[];
}

/** The open claims, oldest first. `ownerId`: the reader's own book (finance/scope `moneyOwnerFilter`). */
export async function openClaims(ownerId?: string): Promise<{ rows: ClaimRow[]; total: number } | null> {
  if (!(await agentMoneyReady())) return null;
  const mine = ownerId ? sql`AND c.sales_manager_id = ${ownerId}::uuid` : sql``;
  const rows = (await db.execute(sql`
    SELECT p.id::text, p.client_id::text AS "clientId", c.client_code AS "clientCode", c.name AS "clientName",
           p.said_text AS "saidText", p.said_amount AS "saidAmount", p.read_text AS "readText",
           p.attachment_id::text AS "attachmentId", a.content_type AS "contentType", p.created_at AS "createdAt",
           count(*) OVER ()::int AS total
      FROM payment_claims p
      JOIN clients c ON c.id = p.client_id
      LEFT JOIN attachments a ON a.id = p.attachment_id
     WHERE p.status = 'open' ${mine}
     ORDER BY p.created_at, p.id
     LIMIT 50
  `)) as unknown as (Omit<ClaimRow, 'payments' | 'createdAt'> & { createdAt: string | Date; total: number })[];
  const list = [...rows];
  if (list.length === 0) return { rows: [], total: 0 };
  const ids = [...new Set(list.map((r) => r.clientId))];
  const pays = (await db.execute(sql`
    SELECT t.id::text, t.client_id::text AS "clientId", t.tx_date::text AS "txDate", t.amount::text, t.currency, t.method
      FROM client_transactions t
     WHERE t.client_id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
       AND t.type = 'payment' AND t.voided_at IS NULL
       AND t.tx_date >= (now() - ${`${CLAIM_LOOKBACK_DAYS} days`}::interval)::date
       AND NOT EXISTS (SELECT 1 FROM payment_claims x WHERE x.transaction_id = t.id)
     ORDER BY t.tx_date DESC, t.created_at DESC, t.id
  `)) as unknown as (ClaimRow['payments'][number] & { clientId: string })[];
  return {
    total: list[0]!.total,
    rows: list.map(({ total: _total, createdAt, ...r }) => ({
      ...r,
      createdAt: new Date(createdAt),
      payments: [...pays].filter((t) => t.clientId === r.clientId).slice(0, 30).map(({ clientId: _c, ...t }) => t),
    })),
  };
}

export type ClaimRefusal = 'not_ready' | 'not_found' | 'already_decided' | 'payment_gone' | 'payment_taken' | 'reason_required';
/** `told`: the answer went to the AI for the customer; false = somebody must tell them by hand. */
export type ClaimDecision = { ok: true; told: boolean } | { ok: false; code: ClaimRefusal };

export const CLAIM_FOUND_ANSWER = 'To‘lovingiz topildi, rahmat.';

export async function matchClaim(claimId: string, transactionId: string, actorId: string, now: Date = new Date()): Promise<ClaimDecision> {
  if (!(await agentMoneyReady())) return { ok: false, code: 'not_ready' };
  if (!isUuidShaped(claimId)) return { ok: false, code: 'not_found' };
  if (!isUuidShaped(transactionId)) return { ok: false, code: 'payment_gone' };
  try {
    const out = await db.transaction(async (tx) => {
      const [c] = await tx.select().from(paymentClaims).where(eq(paymentClaims.id, claimId)).for('update');
      if (!c) return { ok: false as const, code: 'not_found' as const };
      if (c.status !== 'open') return { ok: false as const, code: 'already_decided' as const };
      // FOR SHARE: a void of this payment waits here, and then finds the claim it has to re-open.
      const [t] = await tx.select().from(clientTransactions).where(eq(clientTransactions.id, transactionId)).for('share');
      if (!t || t.voidedAt || t.type !== 'payment' || t.clientId !== c.clientId) return { ok: false as const, code: 'payment_gone' as const };
      await tx
        .update(paymentClaims)
        .set({ status: 'matched', transactionId, decidedBy: actorId, decidedAt: now })
        .where(eq(paymentClaims.id, claimId));
      await writeAudit(tx, { actorId }, {
        entityType: 'payment_claim', entityId: claimId, action: 'update', before: { status: 'open' }, after: { status: 'matched', transactionId },
      });
      return { ok: true as const, caseId: c.caseId };
    });
    if (!out.ok) return out;
    return { ok: true, told: await answerCustomer(out.caseId, actorId, CLAIM_FOUND_ANSWER, now) };
  } catch (err) {
    if (isUnique(err)) return { ok: false, code: 'payment_taken' };
    throw err;
  }
}

export async function rejectClaim(claimId: string, reason: string, actorId: string, now: Date = new Date()): Promise<ClaimDecision> {
  if (!(await agentMoneyReady())) return { ok: false, code: 'not_ready' };
  if (!isUuidShaped(claimId)) return { ok: false, code: 'not_found' };
  const why = [...reason.trim()].slice(0, 300).join('');
  if (why === '') return { ok: false, code: 'reason_required' };
  const held = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(paymentClaims)
      .set({ status: 'rejected', rejectReason: why, decidedBy: actorId, decidedAt: now })
      .where(and(eq(paymentClaims.id, claimId), eq(paymentClaims.status, 'open')))
      .returning({ caseId: paymentClaims.caseId });
    if (row) {
      await writeAudit(tx, { actorId }, {
        entityType: 'payment_claim', entityId: claimId, action: 'update', before: { status: 'open' }, after: { status: 'rejected', reason: why },
      });
    }
    return row;
  });
  if (!held) return { ok: false, code: 'already_decided' };
  return { ok: true, told: await answerCustomer(held.caseId, actorId, `To‘lov hali topilmadi: ${why}`, now) };
}

function isUnique(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/** The decision is the answer to the question — through the case's own door, by whoever may answer it. */
async function answerCustomer(caseId: string | null, actorId: string, text: string, now: Date): Promise<boolean> {
  if (!caseId) return false;
  try {
    const [{ holderActor }, { storeCaseAnswer }] = await Promise.all([import('../agent/auto-send'), import('../agent/case-answer')]);
    const out = await storeCaseAnswer(await holderActor(actorId), caseId, text, null, { actorId }, now);
    if (!out.ok) {
      const { refreshCaseCard } = await import('../agent/case-card');
      await refreshCaseCard(caseId).catch(() => 0);
    }
    return out.ok;
  } catch (err) {
    logger.error({ err, caseId }, '[agent] claim decided, customer not told');
    return false;
  }
}

/** A payment voided: the claim it settled is open again. Inside the void's own transaction, on its own handle. */
export async function reopenClaimsTx(tx: Tx, transactionId: string, ctx: AuditContext): Promise<void> {
  if (!(await agentMoneyReadyOn(tx))) return;
  const rows = await tx
    .update(paymentClaims)
    .set({ status: 'open', transactionId: null, decidedBy: null, decidedAt: null })
    .where(eq(paymentClaims.transactionId, transactionId))
    .returning({ id: paymentClaims.id });
  for (const r of rows) {
    await writeAudit(tx, ctx, {
      entityType: 'payment_claim', entityId: r.id, action: 'update', before: { status: 'matched', transactionId }, after: { status: 'open' },
    });
  }
}

/** Whose client a cheque's picture was sent by, for the attachment door; null = the file is no claim's. */
export async function claimClientOf(attachmentId: string): Promise<{ salesManagerId: string | null } | null> {
  if (!(await agentMoneyReady())) return null;
  const [c] = await db
    .select({ salesManagerId: clients.salesManagerId })
    .from(paymentClaims)
    .innerJoin(clients, eq(clients.id, paymentClaims.clientId))
    .where(eq(paymentClaims.attachmentId, attachmentId))
    .limit(1);
  return c ?? null;
}

/** The claim a case is about, for its card; null for every other case. */
export async function claimOfCase(caseId: string) {
  if (!(await agentMoneyReady())) return null;
  const [c] = await db.select().from(paymentClaims).where(eq(paymentClaims.caseId, caseId)).orderBy(desc(paymentClaims.createdAt)).limit(1);
  return c ?? null;
}
