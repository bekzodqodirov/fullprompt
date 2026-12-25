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
import { GuardSettingError, setGuardSettings, setStopMoney } from './guard-settings';
import { markCheckSeen } from './fact-check';
import { ReadyTextError, setReadyTextsOn, setTextApproval } from './ready-texts';
import { restoreStepped, setRight } from './rights';
import { restartCodeWatch } from './signal-settings';
import { markShadow, SHADOW_MARKS } from './shadow';
import { markUse } from './uses';
import type { AgentActionResult } from './web-actions';
import { AGENT_PAGE, RIGHTS_PAGE } from './web-door';

/** «Huquqlar» (stage 3b): the page's presses. The page's own door first; each service asks its narrower one. */

type Gate = { actor: Actor; holderId: string | null; ctx: { actorId: string; ip: string | null; userAgent: string | null } };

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
  return { actor, holderId: config?.ownerUserId ?? null, ctx: { actorId: actor.id, ...meta } };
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
    if (err instanceof ActionRightError || err instanceof AutoConfigError || err instanceof GuardSettingError || err instanceof ReadyTextError) {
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
  unknown_text: 'text_changed',
  text_changed: 'text_changed',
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

/** «Ko'rdim» / «Xato» on one reply of the «Nazoratda» list — of one act, when the reply did several. */
export async function agentUseMarkAction(draftId: string, mark: string, action?: string): Promise<AgentActionResult> {
  if (!isUuidShaped(draftId) || (mark !== 'seen' && mark !== 'mistake')) return { ok: false, error: 'sample_not_found' };
  return run(async ({ actor }) => {
    const out = await markUse(actor, { draftId, mark, ...(str(action) ? { action: str(action) } : {}) });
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

/** «Tayyor matnlar»: the switch. */
export async function agentReadyTextsAction(on: boolean): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await setReadyTextsOn(actor, on === true, ctx);
  });
}

/** One text in one language: approved as the page drew it (`seen`), or withdrawn. */
export async function agentTextApprovalAction(kind: string, locale: string, seen: string, approve: boolean): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await setTextApproval(actor, { kind: str(kind), locale: str(locale), seen: str(seen), approve: approve === true }, ctx);
  });
}

/** «Narxlarni to'xtatish» and its way back. */
export async function agentStopMoneyAction(on: boolean): Promise<AgentActionResult> {
  return run(async ({ actor, holderId, ctx }) => {
    await setStopMoney(actor, holderId, on === true, ctx);
    revalidatePath('/suhbatlar', 'layout');
  });
}

/** «Qaytarish» — a right the mistakes took away, back where it stood. */
export async function agentRestoreRightAction(key: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    await restoreStepped(actor, str(key), ctx);
  });
}

/** «Ko'rdim» on one finding of the nightly check. */
export async function agentCheckSeenAction(id: string): Promise<AgentActionResult> {
  if (!isUuidShaped(id)) return { ok: false, error: 'sample_not_found' };
  return run(async ({ actor }) => {
    const out = await markCheckSeen(actor, id);
    if (out !== 'ok') return { ok: false, error: `sample_${out}` };
  });
}
