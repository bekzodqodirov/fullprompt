'use server';

import { revalidatePath } from 'next/cache';
import { requestMeta } from '@/modules/platform/auth/session';
import { liftStop, type StopScope } from '@/modules/platform/clients/contact-stops';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { getActor, type Actor } from '@/modules/platform/rbac/authorize';
import { mayRunAgent, readAgentConfig } from './config';
import { approveFriday, FridayError, pauseFriday } from './friday';
import { AGENT_PAGE } from './web-door';
import type { AgentActionResult } from './web-actions';

/**
 * The doors of «O‘zi yozishi» (stage 8): the page's own gate first, then the service asks its narrower question —
 * approving is the account's or the supervisor's, stopping anybody's who speaks for the seat. Taking a customer's
 * «yozmang» off is the super admin's alone: it is the customer's word that is set aside.
 */

type Gate = { actor: Actor; ctx: { actorId: string; ip: string | null; userAgent: string | null } };

async function run(work: (g: Gate) => Promise<AgentActionResult | void>): Promise<AgentActionResult> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    if (!mayRunAgent(actor, await readAgentConfig())) return { ok: false, error: 'forbidden' };
    const refused = await work({ actor, ctx: { actorId: actor.id, ...(await requestMeta()) } });
    if (refused && !refused.ok) return refused;
    revalidatePath(`${AGENT_PAGE}/yozishi`);
    return { ok: true };
  } catch (err) {
    if (err instanceof FridayError) return { ok: false, error: err.code };
    if (isServerBehind(err)) return { ok: false, error: 'not_ready' };
    logger.error({ err }, '[agent] greeting web action failed');
    throw err;
  }
}

export async function agentGreetingApproveAction(uz: string, ru: string): Promise<AgentActionResult> {
  if (typeof uz !== 'string' || typeof ru !== 'string') return { ok: false, error: 'greeting_empty' };
  return run(({ ctx }) => approveFriday({ uz, ru }, ctx));
}

export async function agentGreetingPauseAction(): Promise<AgentActionResult> {
  return run(({ ctx }) => pauseFriday(ctx));
}

/** False from the service (nothing stood any more) is a success to the presser: the person may be written to. */
export async function agentStopLiftAction(tgUserId: string, scope: StopScope): Promise<AgentActionResult> {
  if (typeof tgUserId !== 'string' || !/^\d{1,18}$/u.test(tgUserId) || (scope !== 'all' && scope !== 'greetings')) {
    return { ok: false, error: 'forbidden' };
  }
  return run(async ({ actor, ctx }) => {
    if (!actor.roles.includes('super_admin')) return { ok: false, error: 'forbidden' };
    await liftStop(BigInt(tgUserId), scope, ctx);
  });
}
