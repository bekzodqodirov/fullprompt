import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { getSetting, SETTINGS_AUDIT_ID, SETTING_VALIDATORS, setSetting, type SettingKey } from '../../platform/settings/service';
import { mayTuneAuto } from './auto-send';
import { mayGovernAgent, readAgentConfig } from './config';

/**
 * The writers of P4's own-door settings (stage 1a §3.3, §5): the big-cargo line and its words, and the minutes the
 * liveness alarm waits. Each refuses a value its key's shape refuses (`SETTING_VALIDATORS`, the one rule its readers
 * also ask), writes the key and ONE audit row under the settings' entity id (a setting's history in one place).
 *
 * Doors, never restated: who names the AI's people and its face — the big-cargo line among them — is
 * `mayGovernAgent` (`setAgentSeat`'s own predicate); the alarm's minutes are tuned like the layer's holds, by its
 * holder or a super_admin (`mayTuneAuto`).
 *
 * Stage 1b's five tuning keys (STAGE-1B-1C.md §3.4: «through `mayTuneAuto`, as ⟨1a⟩'s hold keys») are written here too:
 * the deputy's minutes, the colleagues' working hours and days, the messages a reply may take and the holding line.
 * /admin/settings shows them read-only (`OWN_DOOR_KEYS`), so without these writers the page's promise — «/suhbatlar/ai
 * da o'zgartiriladi» — had no door at all. Unlike the two above, a save that moves nothing writes nothing: no row, no
 * audit line whose before is its after (#502; `setAviaDays` the same).
 */

export type SignalSettingRefusal =
  | 'forbidden'
  | 'bad_big_cargo'
  | 'bad_liveness'
  | 'bad_escalate'
  | 'bad_work_hours'
  | 'bad_work_days'
  | 'bad_turn_parts'
  | 'bad_routing'
  | 'bad_open_cap'
  | 'bad_complaint_remind'
  | 'bad_seller_days';

export class SignalSettingError extends Error {
  constructor(public readonly code: SignalSettingRefusal) {
    super(code);
  }
}

type Actor = { id: string; roles: readonly string[] };

/** «Katta yuk — shuncha kubdan» and «"Fura" so‘zi ham signal bersin» — one save, both keys. */
export async function setBigCargoSettings(actor: Actor, input: { m3: string; words: boolean }, ctx: AuditContext): Promise<{ m3: number; words: boolean }> {
  if (!mayGovernAgent(actor)) throw new SignalSettingError('forbidden');
  const m3 = input.m3.trim();
  if (!SETTING_VALIDATORS.agent_big_cargo_m3!(m3)) throw new SignalSettingError('bad_big_cargo');
  const words = input.words === true;
  const before = { agent_big_cargo_m3: await getSetting('agent_big_cargo_m3'), agent_big_cargo_words: await getSetting('agent_big_cargo_words') };
  await setSetting('agent_big_cargo_m3', Number(m3), actor.id);
  await setSetting('agent_big_cargo_words', words, actor.id);
  await writeAudit(db, ctx, {
    entityType: 'settings',
    entityId: SETTINGS_AUDIT_ID,
    action: 'update',
    before,
    after: { agent_big_cargo_m3: Number(m3), agent_big_cargo_words: words },
  });
  return { m3: Number(m3), words };
}

/** «Mijoz javobsiz qolsa ogohlantirish (daqiqa)»: 0 = off, else 3-120. */
export async function setLivenessMinutes(actor: Actor, raw: string, ctx: AuditContext): Promise<number> {
  const config = await readAgentConfig();
  if (!mayTuneAuto(actor, config?.ownerUserId ?? null)) throw new SignalSettingError('forbidden');
  const value = raw.trim();
  if (!SETTING_VALIDATORS.agent_liveness_minutes!(value)) throw new SignalSettingError('bad_liveness');
  const before = await getSetting('agent_liveness_minutes');
  await setSetting('agent_liveness_minutes', Number(value), actor.id);
  await writeAudit(db, ctx, {
    entityType: 'settings',
    entityId: SETTINGS_AUDIT_ID,
    action: 'update',
    before: { agent_liveness_minutes: before },
    after: { agent_liveness_minutes: Number(value) },
  });
  return Number(value);
}

/** Stage 1b's tuning keys — the only keys `writeChanged` writes. */
type TuneKey = Extract<
  SettingKey,
  | 'agent_escalate_minutes'
  | 'agent_work_hours'
  | 'agent_work_days'
  | 'agent_turn_max_parts'
  | 'agent_holding_on'
  | 'agent_routing'
  | 'agent_case_open_cap'
  | 'agent_complaint_remind_minutes'
  | 'agent_takeover_ask'
  | 'agent_seller_price_days'
>;

/** The layer's tuning door — its holder or a super_admin (`mayTuneAuto`, the 1a holds' own). */
async function assertMayTune(actor: Actor): Promise<void> {
  const config = await readAgentConfig();
  if (!mayTuneAuto(actor, config?.ownerUserId ?? null)) throw new SignalSettingError('forbidden');
}

/**
 * The keys whose stored value differs from the one given, written, and ONE audit row naming exactly those — nothing
 * at all when none moved. Compared as text: a value typed into the table by hand as «15» is the number 15 to every
 * reader (each reads `String(raw)` through its key's shape), so it is not a change either.
 */
async function writeChanged(actor: Actor, ctx: AuditContext, next: Partial<Record<TuneKey, string | number | boolean>>): Promise<boolean> {
  const before: Record<string, unknown> = {};
  const after: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(next) as [TuneKey, string | number | boolean][]) {
    const stored = await getSetting(key);
    if (String(stored) === String(value)) continue;
    before[key] = stored;
    after[key] = value;
  }
  const moved = Object.keys(after) as TuneKey[];
  if (moved.length === 0) return false;
  for (const key of moved) await setSetting(key, after[key], actor.id);
  await writeAudit(db, ctx, { entityType: 'settings', entityId: SETTINGS_AUDIT_ID, action: 'update', before, after });
  return true;
}

/**
 * A range as a phone types it, in the readers' shape: spaces out, every dash one hyphen («09:00 – 19:00» is
 * «09:00-19:00») — `setAviaDays`' own fold. Never a guess at another time: what is still not the shape is refused.
 */
function foldRange(raw: string): string {
  return raw.replace(/\s+/gu, '').replace(/[‐‑‒–—−]/gu, '-');
}

/** «O‘rinbosarga ham — shuncha ish daqiqasidan keyin» (`agent_escalate_minutes`; his 5 b's 15, 5-240). */
export async function setEscalateMinutes(actor: Actor, raw: string, ctx: AuditContext): Promise<number> {
  await assertMayTune(actor);
  const value = raw.trim();
  if (!SETTING_VALIDATORS.agent_escalate_minutes!(value)) throw new SignalSettingError('bad_escalate');
  await writeChanged(actor, ctx, { agent_escalate_minutes: Number(value) });
  return Number(value);
}

/**
 * «Ish vaqti» — the colleagues' hours and days (`agent_work_hours` «HH:MM-HH:MM», `agent_work_days` «N-M»; his 1 ⭐ a:
 * Monday-Saturday 09:00-19:00), one save for both. The escalation's minutes count in it (`escalate.ts`, its one reader
 * today — a card that arrives in the evening or on a day off waits for the next opening); the customer's clock is not
 * this (the AI answers every day). Each half refused in its own words, nothing written when either is refused.
 */
export async function setWorkTime(actor: Actor, input: { hours: string; days: string }, ctx: AuditContext): Promise<{ hours: string; days: string }> {
  await assertMayTune(actor);
  const hours = foldRange(input.hours);
  const days = foldRange(input.days);
  if (!SETTING_VALIDATORS.agent_work_hours!(hours)) throw new SignalSettingError('bad_work_hours');
  if (!SETTING_VALIDATORS.agent_work_days!(days)) throw new SignalSettingError('bad_work_days');
  await writeChanged(actor, ctx, { agent_work_hours: hours, agent_work_days: days });
  return { hours, days };
}

/** «Bir javobda ko‘pi bilan nechta xabar» (`agent_turn_max_parts`; his 3 ⭐ a — three, never more, 1 = always one). */
export async function setTurnMaxParts(actor: Actor, raw: string, ctx: AuditContext): Promise<number> {
  await assertMayTune(actor);
  const value = raw.trim();
  if (!SETTING_VALIDATORS.agent_turn_max_parts!(value)) throw new SignalSettingError('bad_turn_parts');
  await writeChanged(actor, ctx, { agent_turn_max_parts: Number(value) });
  return Number(value);
}

/** The holding line on or off (`agent_holding_on`; his 2 ⭐ a — §6.3's sentence, no time promised). */
export async function setHoldingOn(actor: Actor, on: boolean, ctx: AuditContext): Promise<boolean> {
  await assertMayTune(actor);
  await writeChanged(actor, ctx, { agent_holding_on: on === true });
  // Off takes back the sentences written alone and not yet gone (review SEND-3), and each question's card says so.
  if (on !== true) {
    const { withdrawLoneHoldingLines } = await import('./holding');
    const { refreshCasesHeldBy } = await import('./case-card');
    for (const draftId of await withdrawLoneHoldingLines()) await refreshCasesHeldBy(draftId);
  }
  return on === true;
}

/**
 * «Savollar kimga boradi» (stage 3a §3.2) — the mode, the cap and the three clocks, ONE save: they are one decision
 * («ask the colleagues, and like this»), and a mode flipped without its cap would run the shipped cap in silence.
 * Every half is judged before anything is written.
 */
export interface AskSettings {
  routing: string;
  openCap: string;
  complaintRemind: string;
  takeoverAsk: boolean;
  sellerPriceDays: string;
}

export async function setAskSettings(actor: Actor, input: AskSettings, ctx: AuditContext): Promise<void> {
  await assertMayTune(actor);
  const routing = input.routing.trim();
  const openCap = input.openCap.trim();
  const complaintRemind = input.complaintRemind.trim();
  const sellerPriceDays = input.sellerPriceDays.trim();
  if (!SETTING_VALIDATORS.agent_routing!(routing)) throw new SignalSettingError('bad_routing');
  if (!SETTING_VALIDATORS.agent_case_open_cap!(openCap)) throw new SignalSettingError('bad_open_cap');
  if (!SETTING_VALIDATORS.agent_complaint_remind_minutes!(complaintRemind)) throw new SignalSettingError('bad_complaint_remind');
  if (!SETTING_VALIDATORS.agent_seller_price_days!(sellerPriceDays)) throw new SignalSettingError('bad_seller_days');
  await writeChanged(actor, ctx, {
    agent_routing: routing,
    agent_case_open_cap: Number(openCap),
    agent_complaint_remind_minutes: Number(complaintRemind),
    agent_takeover_ask: input.takeoverAsk === true,
    agent_seller_price_days: Number(sellerPriceDays),
  });
}
