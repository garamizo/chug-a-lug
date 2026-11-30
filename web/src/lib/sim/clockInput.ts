import { localToUtc } from '$lib/time';

/** A Chicago date plus an HH:MM from a time input, as the UTC instant the clock seeks to. */
export function clockInputToUtc(date: string, hm: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})$/.test(date) && /^(\d{2}):(\d{2})$/.exec(hm);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('invalid_clock_input');
  return localToUtc(date, +m[1] * 60 + +m[2]).toISOString();
}
