'use server';

import { revalidatePath } from 'next/cache';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { requestMeta } from '@/modules/platform/auth/session';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { getActor, type Actor } from '@/modules/platform/rbac/authorize';
import { AccountStateError, isStatedAccount, setAccountState } from './account-state';
import { AccountsError, markReserveChecked, setReserve, setReserveRamp, switchToReserve } from './accounts';
import { mayRunAgent, readAgentConfig } from './config';
import { AGENT_PAGE } from './web-door';
import type { AgentActionResult } from './web-actions';

/**
 * The page's doors for «Raqam holati» and «Zaxira raqam» (stage 7). The page's own gate first, then the one service
 * that asks its narrower question: the number's state — the account's manager or a super_admin; the reserve —
 * `mayGovernAgent`. A refusal goes back as a code the page turns into words (`labels.ts`).
 */

type Gate = { actor: Actor; ctx: { actorId: string; ip: string | null; userAgent: string | null } };

const STATE_ERROR = {
  forbidden: 'forbidden',
  not_ready: 'not_ready',
  not_paused: 'account_not_paused',
  bad_date: 'account_bad_date',
} as const;

async function run(work: (g: Gate) => Promise<void>): Promise<AgentActionResult> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    if (!mayRunAgent(actor, await readAgentConfig())) return { ok: false, error: 'forbidden' };
    await work({ actor, ctx: { actorId: actor.id, ...(await requestMeta()) } });
    revalidatePath(AGENT_PAGE);
    return { ok: true };
  } catch (err) {
    if (err instanceof AccountStateError) return { ok: false, error: STATE_ERROR[err.code] };
    if (err instanceof AccountsError) return { ok: false, error: err.code };
    if (isServerBehind(err)) return { ok: false, error: 'not_ready' };
    logger.error({ err }, '[agent] account web action failed');
    throw err;
  }
}

/** What a person saw on the phone: limited (with its last day), frozen, or closed. */
export async function agentAccountStateAction(accountId: string, state: string, until: string): Promise<AgentActionResult> {
  if (typeof accountId !== 'string' || !isUuidShaped(accountId)) return { ok: false, error: 'forbidden' };
  if (typeof state !== 'string' || !isStatedAccount(state)) return { ok: false, error: 'account_not_paused' };
  const day = typeof until === 'string' && until.trim() !== '' ? until.trim() : null;
  return run(({ actor, ctx }) => setAccountState(actor, accountId, state, day, ctx));
}

export async function agentReserveAction(userId: string): Promise<AgentActionResult> {
  if (typeof userId !== 'string' || (userId !== '' && !isUuidShaped(userId))) return { ok: false, error: 'not_candidate' };
  return run(({ actor, ctx }) => setReserve(actor, userId === '' ? null : userId, ctx));
}

export async function agentReserveRampAction(raw: string): Promise<AgentActionResult> {
  const perDay = typeof raw === 'string' && /^\d{1,3}$/u.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
  return run(({ actor, ctx }) => setReserveRamp(actor, perDay, ctx));
}

export async function agentReserveCheckedAction(): Promise<AgentActionResult> {
  return run(({ actor, ctx }) => markReserveChecked(actor, ctx));
}

/** Refused until the AI knows there can be two numbers (`SEVERAL_SEATS_READY`); the page draws no working button. */
export async function agentReserveSwitchAction(): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const change = await switchToReserve(actor, ctx);
    const { refreshAgentCard } = await import('./card-io');
    const { refreshCardForOutbox } = await import('./drafts');
    for (const id of change.expiredDraftIds) await refreshAgentCard(id).catch(() => {});
    for (const id of change.cancelledOutboxIds) await refreshCardForOutbox(id).catch(() => {});
    revalidatePath('/', 'layout');
  });
}
