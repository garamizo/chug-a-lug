// Muting forfeits the earlier part of a person's night: their rows before the latest mute that counts
// for the day stop counting (they stay visible in chat). Pure, so every phone derives the same answer.
import { copy } from '$lib/labels';
import { todayInTz } from '$lib/time';
import { drinkLabel, type ChatEntry } from './chat';
import { HELD, SPIKE_LABELS, spikes, type SpikeEvent, type SpikeInput, type SpikeKind } from './spikes';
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

/** One spike a mute moved: to its new holder, or open again (`to` null). `replaces` is the ordinary event it stands for. */
export type Pass = { kind: SpikeKind; detail?: string; to: { user: string; name: string } | null; replaces: string | null };
export type MuteResult = { user: string; name: string; mute: Mute; passes: Pass[] };

/**
 * What each counting mute passed on, replayed as the crew saw it then: rows and mutes before it only, so a
 * later drink or mute never rewrites an earlier line. `input` holds the riders' rows before any forfeit.
 */
export function mutePasses(input: SpikeInput, roster: UserRecord[]): MuteResult[] {
  const counting = countingMutes(roster, input.date, input.closedAt), out: MuteResult[] = [];
  for (const u of roster) {
    for (const m of counting.get(u.id) ?? []) {
      const early = <T extends { at?: string | null; created?: string | null }>(rows: T[]) => rows.filter((r) => beforeMute(r, m));
      const rows = { drinks: early(input.drinks), media: early(input.media), messages: early(input.messages) };
      const run = (cut: Map<string, Mute>) => spikes({ ...input, drinks: forfeited(rows.drinks, cut), media: forfeited(rows.media, cut), messages: forfeited(rows.messages, cut) });
      const cut = latestCutoffs(counting, m);
      const before = run(cut), after = run(new Map(cut).set(u.id, m));
      const pass = (kind: SpikeKind, e: SpikeEvent | undefined, detail?: string): Pass =>
        ({ kind, ...(detail === undefined ? {} : { detail }), to: e ? { user: e.user, name: e.name } : null, replaces: e?.id ?? null });
      const passes = before.filter((e) => e.kind === 'pathfinder' && e.user === u.id)
        .map((e) => pass('pathfinder', after.find((a) => a.kind === 'pathfinder' && a.detail === e.detail), e.detail));
      for (const kind of HELD) {
        if (before.findLast((e) => e.kind === kind)?.user === u.id) passes.push(pass(kind, after.findLast((e) => e.kind === kind)));
      }
      out.push({ user: u.id, name: u.name || copy.chatCrew, mute: m, passes });
    }
  }
  return out;
}

/** Each counting mute as a system line in Crew chat, naming where its spikes went. */
export function muteEntries(results: MuteResult[]): ChatEntry[] {
  return results.map(({ user, name, mute: m, passes }): ChatEntry => {
    let body = `🔇 ${name} ${copy.muteLine}`;
    for (const p of passes) {
      body += ` · 🏅 ${SPIKE_LABELS[p.kind].name}${p.kind === 'pathfinder' ? ` (${drinkLabel(p.detail ?? '')})` : ''}`;
      body += p.to ? ` ${copy.mutePasses} ${p.to.name}` : ` ${copy.muteOpenAgain}`;
    }
    return { id: `mute:${user}:${m.at}:${m.created}`, at: m.at, created: m.created, order: 0.5, kind: 'mute', author: copy.spikeAuthor, userId: '', stop: '', body, target: null };
  });
}

/** The celebration's input: each pass becomes the new holder's card, in place of the ordinary event it stands for. */
export function celebrationWithPasses(events: SpikeEvent[], results: MuteResult[]): SpikeEvent[] {
  const replaced = new Set(results.flatMap((r) => r.passes.map((p) => p.replaces)));
  return [
    ...events.filter((e) => !replaced.has(e.id)),
    ...results.flatMap(({ user, mute: m, passes }) => passes.flatMap((p): SpikeEvent[] => p.to ? [{
      id: `spike:passed:${user}:${m.at}:${m.created}:${p.kind}:${p.detail ?? ''}`, kind: p.kind, user: p.to.user, name: p.to.name,
      at: m.at, created: m.created, order: 0.5, detail: p.detail
    }] : []))
  ];
}
