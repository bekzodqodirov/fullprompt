import { desc, eq, inArray, isNull } from 'drizzle-orm';
import type { AuditContext } from '../../platform/audit/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentActionRights, agentActionSteps, users } from '../../platform/db/schema';
import { ACTS, isActPosition, restoreRight, setActionRight, stepDownRight, type ActPosition, type ActRegistry, type StepDownReason, type StepEvidence } from './acts';
import type { AutoCategory } from './auto-categories';
import { agentEngineReadyOn, agentReadyTextsReady } from './config';
import { readyTextSettings } from '../../platform/settings/service';
import { asksFirst, isRightKey, RIGHT_KEYS, RIGHTS, siblingsOf, type OpenRight, type RightKey } from './right-list';

/** His stored choices — a row whose position the list no longer offers reads as no choice. On the caller's handle. */
export async function storedRights(handle: Db | Tx = db): Promise<Map<RightKey, ActPosition>> {
  const out = new Map<RightKey, ActPosition>();
  if (!(await agentEngineReadyOn(handle))) return out;
  const rows = await handle
    .select({ action: agentActionRights.action, position: agentActionRights.position })
    .from(agentActionRights)
    .where(inArray(agentActionRights.action, RIGHT_KEYS));
  for (const r of rows) {
    if (isRightKey(r.action) && isActPosition(r.position) && (RIGHTS[r.action] as OpenRight).positions.includes(r.position)) {
      out.set(r.action, r.position);
    }
  }
  return out;
}

/** The rights that state a price — what «Narxlarni to'xtatish» turns to «So'rab». */
export const MONEY_RIGHTS: readonly RightKey[] = RIGHT_KEYS.filter((k) => RIGHTS[k].group === 'money');

/**
 * His choices with the money stop laid over them — what the machine's gate obeys. The page draws `storedRights` itself:
 * the stop is a switch above the list and never rewrites what he chose under it.
 */
export async function rightsInForceNow(): Promise<Map<RightKey, ActPosition>> {
  const [stored, { stopMoney }] = await Promise.all([storedRights(), readyTextSettings()]);
  if (stopMoney) for (const k of MONEY_RIGHTS) stored.set(k, 'sorab');
  return stored;
}

/** Entries of the act registry the page draws beside the rights (1c, 2b and 3a add theirs there). */
export const drawnActs = (): string[] => Object.entries(ACTS as ActRegistry).filter(([, a]) => !a.fixed).map(([k]) => k);

/**
 * Everything the page's select may store: the rights, and the acts it draws beside them under their own keys. Built at
 * the CALL: `acts.ts` can be half loaded when this module runs, and a registry spread then has no act in it.
 */
const registry = (): ActRegistry => ({
  ...Object.fromEntries(drawnActs().map((k) => [k, (ACTS as ActRegistry)[k]!])),
  ...Object.fromEntries(RIGHT_KEYS.map((k) => [k, { labelKey: k, positions: RIGHTS[k].positions, default: RIGHTS[k].default }])),
});

/** His stored choice on each drawn act (acts.ts `positionOf` acts on the same row) — absent: nobody chose. */
export async function storedActs(handle: Db | Tx = db): Promise<Map<string, ActPosition>> {
  if (!(await agentEngineReadyOn(handle))) return new Map();
  const known = registry();
  const rows = await handle
    .select({ action: agentActionRights.action, position: agentActionRights.position })
    .from(agentActionRights)
    .where(inArray(agentActionRights.action, drawnActs()));
  return new Map(rows.flatMap((r) => (isActPosition(r.position) && known[r.action]?.positions.includes(r.position) ? [[r.action, r.position] as const] : [])));
}

/**
 * His choice, stored through the ONE writer. Opening an action whose box is off also ticks the box — he pressed «O'zi»
 * and it must become true — and a sibling on the same box that he never decided about is written «So'rab» FIRST, so
 * «truck price» never opens «flight price» behind his back. The rows go before the tick: in between, everything is
 * held. `openTick` is the old layer's own writer, handed in (auto-send imports this file).
 */
export async function setRight(
  actor: { id: string; roles: readonly string[] },
  key: string,
  position: string,
  ctx: AuditContext,
  box: { categories: readonly string[]; openTick: (tick: AutoCategory) => Promise<unknown> },
): Promise<{ position: ActPosition; opened: AutoCategory | null; heldSiblings: RightKey[] }> {
  const held: RightKey[] = [];
  const spec = isRightKey(key) ? (RIGHTS[key] as OpenRight) : undefined;
  const opens =
    spec?.tick !== undefined && isActPosition(position) && !asksFirst(position) && !box.categories.includes(spec.tick)
      ? spec.tick
      : null;
  if (opens !== null) {
    const stored = await storedRights();
    for (const sibling of siblingsOf(key as RightKey)) {
      if (stored.has(sibling)) continue;
      await setActionRight(actor, sibling, 'sorab', ctx, registry());
      held.push(sibling);
    }
  }
  const saved = await setActionRight(actor, key, position, ctx, registry());
  if (opens !== null) await box.openTick(opens);
  return { position: saved, opened: opens, heldSiblings: held };
}

/** Who chose each stored row and when — the page's small line. */
export async function rightAuthors(): Promise<Map<string, { name: string; at: Date }>> {
  if (!(await agentEngineReadyOn(db))) return new Map();
  const rows = await db
    .select({ action: agentActionRights.action, name: users.fullName, at: agentActionRights.updatedAt })
    .from(agentActionRights)
    .innerJoin(users, eq(users.id, agentActionRights.updatedBy));
  return new Map(rows.map((r) => [r.action, { name: r.name, at: r.at }]));
}

/** The machine's own step-down (step-down.ts judges it), over the same list the page's select stores. */
export const stepRightDown = (input: { key: string; authorId: string; reason: StepDownReason; evidence: StepEvidence[] }): Promise<boolean> =>
  stepDownRight(input, registry());

/** «Qaytarish». */
export const restoreStepped = (actor: { id: string; roles: readonly string[] }, key: string, ctx: AuditContext): Promise<boolean> =>
  restoreRight(actor, key, ctx, registry());

export interface OpenStep {
  action: string;
  reason: string;
  mistakes: number;
  at: Date;
}

/** What the machine took back and nobody has answered yet — the red lines of the page. */
export async function openSteps(): Promise<Map<string, OpenStep>> {
  if (!(await agentReadyTextsReady())) return new Map();
  const rows = await db.select().from(agentActionSteps).where(isNull(agentActionSteps.restoredAt)).orderBy(desc(agentActionSteps.at));
  return new Map(
    rows.map((r) => [r.action, { action: r.action, reason: r.reason, mistakes: Array.isArray(r.evidence) ? r.evidence.length : 0, at: r.at }]),
  );
}
