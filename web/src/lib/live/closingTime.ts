// When Closing Time has passed, as one rule: the live day's `closedAt` and the server's reel seal both
// call it, so a phone and the server never disagree about whether the night is over. Node-safe.
import { anchorOnEventDay } from '$lib/anchor';
import { localToUtc, parseHm, todayInTz } from '$lib/time';
import type { Leg, Stop } from '$lib/types';
import { closingLeg, crawlEnd, currentStop } from './current';

/**
 * The closing instant (ISO) once sealing is permitted, else null. On the event day the crew's position
 * must have reached 'after'; the day after (or later) the instant alone decides. Before the event date,
 * and for a route with no run home (no closing leg, or an impossible one stored without `last_home_at`), null.
 */
export function closingPassed(o: {
  eventDate: string; startTime: string; stops: Stop[]; legs: Leg[];
  anchor: { stopId: string; at: string } | null; now: Date;
}): string | null {
  const today = todayInTz(o.now);
  if (today < o.eventDate) return null;
  if (!closingLeg(o.stops, o.legs)) return null; // a legacy route with no run home never closes
  const startAt = localToUtc(o.eventDate, parseHm(o.startTime));
  const end = crawlEnd(o.stops, o.legs, startAt).at;
  if (!end) return null;
  if (today === o.eventDate) {
    const override = anchorOnEventDay(o.eventDate, o.anchor, o.now) ? o.anchor : null;
    const here = currentStop(o.stops, o.legs, o.now, { startAt, override });
    return here.source === 'after' ? end.toISOString() : null;
  }
  return o.now.getTime() >= end.getTime() ? end.toISOString() : null;
}
