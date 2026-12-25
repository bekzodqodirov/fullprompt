import { db } from '../../platform/db/client';
import { SETTINGS_AUDIT_ID } from '../../platform/settings/service';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { getSetting, setSetting, SETTING_VALIDATORS } from '../../platform/settings/service';
import { mayGovernAgent } from './config';
import { maySpeakForSeat } from './speakers';

/**
 * «O'lchov» — how the checker works: watch or not, which model reads what, how many replies a day. ONE writer, the
 * director's door (`mayGovernAgent`), one audit row a press. The settings page draws these keys read-only.
 */
export class GuardSettingError extends Error {
  constructor(public readonly code: 'forbidden' | 'bad_value') {
    super(code);
  }
}

const KEYS = {
  mode: 'agent_guard_mode',
  tier: 'agent_reviewer_tier',
  strongTier: 'agent_reviewer_strong_tier',
  dailyLimit: 'agent_review_daily_limit',
} as const;

export type GuardSettingsInput = Record<keyof typeof KEYS, string>;

export async function setGuardSettings(
  actor: { id: string; roles: readonly string[] },
  input: GuardSettingsInput,
  ctx: AuditContext,
): Promise<boolean> {
  if (!mayGovernAgent(actor)) throw new GuardSettingError('forbidden');
  const before: Record<string, unknown> = {};
  const after: Record<string, string | number> = {};
  for (const field of Object.keys(KEYS) as (keyof typeof KEYS)[]) {
    const key = KEYS[field];
    const raw = String(input[field] ?? '').trim();
    if (!SETTING_VALIDATORS[key]!(raw)) throw new GuardSettingError('bad_value');
    const value = field === 'dailyLimit' ? Number(raw) : raw;
    const stored = await getSetting(key);
    if (String(stored) === String(value)) continue;
    before[key] = stored;
    after[key] = value;
  }
  const moved = Object.keys(after);
  if (moved.length === 0) return false;
  for (const key of moved) await setSetting(key as (typeof KEYS)[keyof typeof KEYS], after[key] as never, actor.id);
  await writeAudit(db, ctx, { entityType: 'settings', entityId: SETTINGS_AUDIT_ID, action: 'update', before, after });
  return true;
}

/**
 * «Narxlarni to'xtatish» — every price the AI would send by itself waits for a person. Whoever may press its ✅ may stop
 * it and start it again: the pair is who hears of a wrong price first, and a stop that waits for the director is late.
 */
export async function setStopMoney(
  actor: { id: string; roles: readonly string[] },
  holderId: string | null,
  on: boolean,
  ctx: AuditContext,
): Promise<boolean> {
  const may = mayGovernAgent(actor) || (holderId !== null && (await maySpeakForSeat(actor.id, holderId)));
  if (!may) throw new GuardSettingError('forbidden');
  const stored = (await getSetting('agent_stop_money')) === true;
  if (stored === on) return false;
  await setSetting('agent_stop_money', on, actor.id);
  await writeAudit(db, ctx, {
    entityType: 'settings',
    entityId: SETTINGS_AUDIT_ID,
    action: 'update',
    before: { agent_stop_money: stored },
    after: { agent_stop_money: on },
  });
  return true;
}
