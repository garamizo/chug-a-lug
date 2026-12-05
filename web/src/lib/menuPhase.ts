// Which phase item the header menu shows. Dates are YYYY-MM-DD, so string comparison orders them.
export type MenuPhase = 'planner' | 'live' | 'closing';

export function menuPhase(o: { hasRoute: boolean; eventDate: string | null; today: string; closedAt: string | null }): MenuPhase {
  if (!o.hasRoute || !o.eventDate || o.today < o.eventDate) return 'planner';
  if (o.today > o.eventDate || o.closedAt !== null) return 'closing';
  return 'live';
}
