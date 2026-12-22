import { cache } from 'react';
import { eq } from 'drizzle-orm';
import { db, type Db, type Tx } from '../db/client';
import { permissions, rolePermissions, roles, userRoles, userWarehouses } from '../db/schema';
import { getSessionUser, type SessionUser } from '../auth/session';
import type { PermissionCode, RoleCode } from './catalog';
import { inScope } from './scope';

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly code: 'unauthenticated' | 'forbidden',
  ) {
    super(message);
  }
}

export interface Actor extends SessionUser {
  roles: RoleCode[];
  /** The UNION of the roles' editable grants — what nearly every door asks. */
  permissions: Set<string>;
  warehouseIds: string[];
  /** True when ANY role the user has is warehouse-scoped (spec 4.2). */
  warehouseScoped: boolean;
}

/**
 * Load the current user with roles, permissions and warehouse assignments.
 *
 * Memoised per request with React's `cache`: this is called from 70-odd
 * files — layout, page, every server action, several API routes — and each
 * call was three round-trips to Postgres. One dashboard render was doing the
 * same three queries a dozen times. `cache` keys on the arguments (there are
 * none) and is discarded when the request ends, so there is no cross-request
 * leak: two users cannot see each other's actor.
 */
/**
 * One user's roles with the scoping flag, exported so the rule "any scoped
 * role scopes the user" can be proved against real rows — including a role
 * that exists only as a database row, which is exactly the case the
 * compiled list used to get wrong.
 */
export async function loadUserRoles(
  userId: string,
): Promise<{ code: string; warehouseScoped: boolean }[]> {
  return db
    .select({ code: roles.code, warehouseScoped: roles.warehouseScoped })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(userRoles.userId, userId));
}

/**
 * One user's permission codes — the union of their roles' EDITABLE grants
 * (permissions union, widest wins, #199); the one home of the join from a
 * person to what their roles were given. The staff bot's grant-only door
 * («Bajarildi») reads it alone: it needs the grants and none of the scope.
 * `handle` is for a caller already inside a transaction (the AI card's sight
 * is decided while the draft is written, #714): never the pool from inside
 * one.
 */
export async function userPermissions(userId: string, handle: Db | Tx = db): Promise<Set<string>> {
  const rows = await handle
    .selectDistinct({ code: permissions.code })
    .from(userRoles)
    .innerJoin(rolePermissions, eq(userRoles.roleId, rolePermissions.roleId))
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(userRoles.userId, userId));
  return new Set(rows.map((row) => row.code));
}

/** Everything an actor is besides who they are: the grants and the scope. */
export type ActorGrants = Pick<Actor, 'roles' | 'permissions' | 'warehouseIds' | 'warehouseScoped'>;

/**
 * One user's roles, permissions (from the EDITABLE grants) and warehouse
 * scope — the three answers `getActor` gives a session, for a user named by
 * id. ONE «actor without a session»: the staff bot's `botActorFor` and the
 * owner's evening summary (a job, with no request at all) read it, so a read
 * made for them can never be wider than the screen's read for the same
 * person (#411's rule). The bot's grant-only doors read `userPermissions`,
 * the same join, with nothing wider.
 */
export async function actorGrants(userId: string): Promise<ActorGrants> {
  const roleRows = await loadUserRoles(userId);
  const roleCodes = roleRows.map((r) => r.code as RoleCode);

  const granted = await userPermissions(userId);

  const whRows = await db
    .select({ warehouseId: userWarehouses.warehouseId })
    .from(userWarehouses)
    .where(eq(userWarehouses.userId, userId));

  // From the COLUMN, not the compiled role-name list (migration 0049): a
  // role invented on /admin/roles carries its own answer. ANY scoped role
  // scopes the user — permissions union (widest wins), scope intersects
  // (narrowest wins), the rule #199 established.
  const warehouseScoped = roleRows.some((r) => r.warehouseScoped);

  return {
    roles: roleCodes,
    permissions: granted,
    warehouseIds: whRows.map((w) => w.warehouseId),
    warehouseScoped,
  };
}

export const getActor = cache(async function getActor(): Promise<Actor | null> {
  const user = await getSessionUser();
  if (!user) return null;
  return { ...user, ...(await actorGrants(user.id)) };
});

/**
 * The single server-side authz gate (spec 4.2): every mutation and protected
 * read goes through this. Throws AuthError on failure.
 *
 * `warehouseId` — pass when the action targets a specific warehouse; users
 * whose roles are all warehouse-scoped must have it assigned.
 */
export async function authorize(
  permission: PermissionCode,
  opts: { warehouseId?: string } = {},
): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new AuthError('Not authenticated', 'unauthenticated');
  if (!actor.permissions.has(permission)) {
    throw new AuthError(`Missing permission ${permission}`, 'forbidden');
  }
  // `inScope` — the pure predicate `mayAt` asks too, so the gate and the
  // per-warehouse decision the phone's sync makes cannot drift apart.
  if (opts.warehouseId && !inScope(actor, opts.warehouseId)) {
    throw new AuthError('Warehouse out of scope', 'forbidden');
  }
  return actor;
}

export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new AuthError('Not authenticated', 'unauthenticated');
  return actor;
}
