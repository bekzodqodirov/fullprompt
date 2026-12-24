import { eq, inArray } from 'drizzle-orm';
import type { AuditContext } from '../../platform/audit/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentActionRights, users } from '../../platform/db/schema';
import { ACTS, isActPosition, setActionRight, type ActPosition, type ActRegistry } from './acts';
import type { AutoCategory } from './auto-categories';
import { agentEngineReadyOn } from './config';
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
