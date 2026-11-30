import { todayInTz } from '$lib/time';

/** The route's date is Chicago's today on the event clock. Off it, the live day is idle. */
export function isEventDay(eventDate: string, realNow: Date): boolean {
  return todayInTz(realNow) === eventDate;
}
