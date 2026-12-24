'use server';

import { revalidatePath } from 'next/cache';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { requestMeta } from '@/modules/platform/auth/session';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { getActor, type Actor } from '@/modules/platform/rbac/authorize';
import { ActionRightError } from './acts';
import { AutoConfigError, readAutoConfig, setAutoCategories } from './auto-send';
import { mayRunAgent, readAgentConfig } from './config';
import { GuardSettingError, setGuardSettings } from './guard-settings';
import { setRight } from './rights';
import { restartCodeWatch } from './signal-settings';
import { markShadow, SHADOW_MARKS } from './shadow';
import { markUse } from './uses';
import type { AgentActionResult } from './web-actions';
import { AGENT_PAGE, RIGHTS_PAGE } from './web-door';

/** «Huquqlar» (stage 3b): the page's four presses. The page's own door first; each service asks its narrower one. */

type Gate = { actor: Actor; ctx: { actorId: string; ip: string | null; userAgent: string | null } };

async function gate(): Promise<Gate | { error: string }> {
  const actor = await getActor();
  if (!actor) return { error: 'forbidden' };
  let config;
  try {
    config = await readAgentConfig();
  } catch (err) {
    if (isServerBehind(err)) return { error: 'not_ready' };
    throw err;
  }
  if (!mayRunAgent(actor, config)) return { error: 'forbidden' };
  const meta = await requestMeta();
  return { actor, ctx: { actorId: actor.id, ...meta } };
}

async function run(work: (g: Gate) => Promise<AgentActionResult | void>): Promise<AgentActionResult> {
  const g = await gate();
  if ('error' in g) return { ok: false, error: g.error };
  try {
    const out = await work(g);
    revalidatePath(AGENT_PAGE);
    revalidatePath(RIGHTS_PAGE);
    return out ?? { ok: true };
  } catch (err) {
    if (err instanceof ActionRightError || err instanceof AutoConfigError || err instanceof GuardSettingError) {
      return { ok: false, error: RIGHT_ERROR[err.code] ?? 'bad_value' };
    }
    if (isServerBehind(err)) return { ok: false, error: 'not_ready' };
    logger.error({ err }, '[agent] rights action failed');
    throw err;
  }
}

const RIGHT_ERROR: Record<string, string> = {
  not_ready: 'not_ready',
  forbidden: 'forbidden',
  bad_value: 'bad_value',
  unknown_act: 'right_unknown',
  fixed: 'right_fixed',
  not_allowed: 'right_not_allowed',
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** One action's position. The answer names what else moved: a price tick opened, a sibling kept back. */
export async function agentRightAction(key: string, position: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    const auto = await readAutoConfig();
    const categories = auto?.categories ?? [];
    const out = await setRight(actor, str(key) as never, str(position) as never, ctx, {
      categories,
      openTick: async (tick) => {
        await setAutoCategories(actor, [...categories, tick], ctx);
      },
    });
    // The watched weeks count from the day codes start opening by themselves (stage 5 P1).
    if (key === 'open_code' && position === 'nazoratda') await restartCodeWatch(actor, ctx);
    if (out.opened) return { ok: true, message: out.heldSiblings.length > 0 ? 'right_opened_held' : 'right_opened' };
    return { ok: true };
  });
}

/** «Ko'rdim» / «Xato» on one reply of the «Nazoratda» list. */
export async function agentUseMarkAction(draftId: string, mark: string): Promise<AgentActionResult> {
  if (!isUuidShaped(draftId) || (mark !== 'seen' && mark !== 'mistake')) return { ok: false, error: 'sample_not_found' };
  return run(async ({ actor }) => {
    const out = await markUse(actor, { draftId, mark });
    if (!out.ok) return { ok: false, error: out.code === 'not_ready' ? 'not_ready' : `sample_${out.code}` };
    if (out.disarmed) {
      revalidatePath('/suhbatlar', 'layout');
      return { ok: true, message: 'auto_disarmed' };
    }
  });
}

/** Who was right where the old rules and the checker disagreed. */
export async function agentShadowMarkAction(draftId: string, mark: string): Promise<AgentActionResult> {
  const chosen = SHADOW_MARKS.find((m) => m === mark);
  if (!isUuidShaped(draftId) || !chosen) return { ok: false, error: 'sample_not_found' };
  return run(async ({ actor }) => {
    const out = await markShadow(actor, { draftId, mark: chosen });
    if (!out.ok) return { ok: false, error: out.code === 'not_ready' ? 'not_ready' : `sample_${out.code}` };
  });
}

export async function agentGuardSettingsAction(values: {
  mode: string;
  tier: string;
  strongTier: string;
  dailyLimit: string;
}): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await setGuardSettings(
      actor,
      { mode: str(values?.mode), tier: str(values?.tier), strongTier: str(values?.strongTier), dailyLimit: str(values?.dailyLimit) },
      ctx,
    );
  });
}
