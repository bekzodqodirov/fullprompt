/** Who sees what every person did in a day: the owner and the admins. */
export const maySeeDay = (actor: { roles: readonly string[] }): boolean =>
  actor.roles.includes('super_admin') || actor.roles.includes('admin');
