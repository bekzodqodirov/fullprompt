import { inScope, type ScopedActor } from '../../platform/rbac/scope';
import { tashkentDay } from '../../platform/time/tashkent';

/**
 * Who may take cargo BACK after a handover (his 5a, 2026-12-22: «shu kuni
 * skladchining o'zi, keyin faqat admin»).
 *
 *  - on the handover's own Tashkent day — whoever hands cargo out at that
 *    warehouse (`scan.issue` in scope): the keeper corrects his own counter
 *    without waiting for anybody;
 *  - on any later day — the admins, by ROLE: his word names people by job, and
 *    a role is what a job is (#170). A day-old mistake changes stock somebody
 *    may already have counted.
 *
 * Pure: the page draws the button with it and the service refuses with it.
 */
export type ReturnRight = 'same_day' | 'admin' | null;

export const RETURN_ADMIN_ROLES = ['super_admin', 'admin'] as const;

export function returnRight(
  actor: ScopedActor & { permissions: { has(code: string): boolean }; roles: readonly string[] },
  handover: { warehouseId: string; createdAt: Date },
  now: Date,
): ReturnRight {
  if (!inScope(actor, handover.warehouseId)) return null;
  if (actor.roles.some((role) => (RETURN_ADMIN_ROLES as readonly string[]).includes(role))) return 'admin';
  if (actor.permissions.has('scan.issue') && tashkentDay(handover.createdAt) === tashkentDay(now)) return 'same_day';
  return null;
}
