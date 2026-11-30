/**
 * Whether a `/plan` page may open. Off the event day every one does; on it the planner is closed,
 * except the Conductor's editor of the current route and its add-stop and stop pages.
 */
export function plannerAllowed(path: string, opts: { eventDay: boolean; currentId: string | null; isAdmin: boolean }): boolean {
  if (!opts.eventDay) return true;
  const [, plan, id, sub, stopId, ...rest] = path.split('/');
  if (plan !== 'plan' || !opts.isAdmin || !opts.currentId || id !== opts.currentId || rest.length) return false;
  return sub === 'stops' ? !!stopId : (sub === 'edit' || sub === 'add') && stopId === undefined;
}
