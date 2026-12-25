import type { AgentContext } from './context';
import { DEBT_QUESTION } from './money-asks';

/**
 * «Qarzga bering» (stage 6 P5): a question to whoever decides debts — the customer's own seller first. Nothing here
 * promises, defers or approves: the person writes the promise on the client's «Pul» tab and answers the case.
 */

export type DebtOutcome =
  | { kind: 'asked'; caseId: string; created: boolean }
  | { kind: 'held' }
  | { kind: 'failed'; refusal: string };

export async function requestDebt(
  ctx: AgentContext,
  ask: { anchorTgMessageId: bigint; burstSeenAt: Date | null; runId: string | null },
  citedMessageId: string,
): Promise<DebtOutcome> {
  // Whose debt it would be has to be known: a chat whose number is not on the client's card asks nobody for credit.
  if (!ctx.identity.clientId || !ctx.identity.cargoAllowed) return { kind: 'failed', refusal: 'identity' };
  const { performAct } = await import('./acts');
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
    { question: DEBT_QUESTION, citedMessageIds: [citedMessageId], topic: 'debt_request' },
  );
  if (!out.ok || out.status !== 'done' || typeof out.result.caseId !== 'string') {
    return { kind: 'failed', refusal: out.ok ? 'failed' : out.refusal === 'failed' ? (out.error ?? 'failed') : out.refusal };
  }
  const { readCase } = await import('./cases');
  if ((await readCase(out.result.caseId))?.kind !== 'question') return { kind: 'held' };
  return { kind: 'asked', caseId: out.result.caseId, created: out.result.created === true };
}
