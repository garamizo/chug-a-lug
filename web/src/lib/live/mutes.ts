// Muting forfeits the earlier part of a person's night: their rows before the latest mute that counts
// for the day stop counting (they stay visible in chat). Pure, so every phone derives the same answer.
import { todayInTz } from '$lib/time';
import type { Mute, UserRecord } from '$lib/types';

/** Whether a row sorts strictly before a mute: by event time, then by wall-clock creation. */
export function beforeMute(row: { at?: string | null; created?: string | null }, m: Mute): boolean {
  const a = Date.parse((row.at || row.created) as string), b = Date.parse(m.at);
  return a !== b ? a < b : (row.created ?? '') < m.created;
}

/** Each person's mutes that count for `date`: made that Chicago day, before Closing Time. Oldest first. */
export function countingMutes(roster: Pick<UserRecord, 'id' | 'mutes'>[], date: string, closedAt: string | null): Map<string, Mute[]> {
  const limit = closedAt === null ? Infinity : Date.parse(closedAt), out = new Map<string, Mute[]>();
  for (const u of roster) {
    const list = (u.mutes ?? []).filter((m) => todayInTz(new Date(m.at)) === date && Date.parse(m.at) < limit)
      .sort((x, y) => Date.parse(x.at) - Date.parse(y.at) || x.created.localeCompare(y.created));
    if (list.length) out.set(u.id, list);
  }
  return out;
}

/** Each person's latest counting mute; with `before`, only mutes strictly earlier than it. */
export function latestCutoffs(counting: Map<string, Mute[]>, before?: Mute): Map<string, Mute> {
  const out = new Map<string, Mute>();
  for (const [id, list] of counting) {
    const eligible = before ? list.filter((m) => beforeMute({ at: m.at, created: m.created }, before)) : list;
    if (eligible.length) out.set(id, eligible[eligible.length - 1]);
  }
  return out;
}

/** The rows that survive their author's cutoff, in their order. */
export function forfeited<T extends { user: string; at?: string | null; created?: string | null }>(rows: T[], cutoffs: Map<string, Mute>): T[] {
  return rows.filter((r) => { const c = cutoffs.get(r.user); return !c || !beforeMute(r, c); });
}
