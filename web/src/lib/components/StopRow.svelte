<script lang="ts">
  // One stop card on the line map: number, name, times and the train leg that leaves this stop.
  // Stops at one station share one layover: only the station's last card has the select (which
  // train out, from the planner's choices) or, read-only, the layover line. Order is fixed by the
  // line; only stops at the same station can be swapped, with the small arrows in the corner.
  import { copy } from '$lib/labels';
  import { dwellOptions, type DwellOption } from '$lib/dwell';
  import { fmtDur, fmtTime } from '$lib/time';
  import type { DwellChoice, Leg, StopLike } from '$lib/types';
  import type { Side } from '$lib/lineMap';
  import LegRow from './LegRow.svelte';
  import IconButton from './IconButton.svelte';

  let { stop, photo = null, index, arriveAt, leaveAt, editable, last, href, side = 'left', leg, legReason, names, canUp = false, canDown = false,
    inner, choices, groupSize, selected, layover, ongroup, onmove, onremove, onopen }: {
    stop: StopLike; photo?: string | null; index: number; arriveAt: Date | null; leaveAt: Date | null; editable: boolean; last: boolean;
    href: string; side?: Side; leg: Leg | undefined; legReason?: string; names: Record<string, string>;
    /** Whether the previous / next stop is at the same station (the only moves allowed). */
    canUp?: boolean; canDown?: boolean;
    /** Not the station's last stop: no select and no layover line. */
    inner: boolean;
    /** The planner's trains out of the station (empty without a preview, walk-only, or feed down). */
    choices: DwellChoice[]; groupSize: number;
    /** The station total the select shows; picking another calls `ongroup` with it. */
    selected: number; ongroup: (total: number) => void | Promise<void>;
    /** The station's layover from the legs, for the read-only line; null when it cannot be told. */
    layover: number | null;
    onmove?: (dir: -1 | 1) => void; onremove: () => void;
    /** When set, tapping the name opens the stop sheet in place of the planning page link. */
    onopen?: (id: string) => void;
  } = $props();

  const kind = $derived(copy[`kind_${stop.kind ?? 'other'}`]);
  const options = $derived(dwellOptions(choices, groupSize, selected));
  const optionLabel = (o: DwellOption) =>
    o.depart ? `${fmtTime(o.depart)} · ${fmtDur(o.value)} ${copy.layoverLower}` : o.current && choices.length ? `${fmtDur(o.value)} ${copy.layoverLower} (${copy.current})` : fmtDur(o.value);

  async function pick(event: Event) {
    const v = Number((event.target as HTMLSelectElement).value);
    if (Number.isFinite(v) && v !== selected) await ongroup(v);
  }
</script>

<article class="stop" data-testid="stop-row-{index}" data-side={side}>
  {#if editable}
    <div class="corner">
      {#if canUp}<IconButton icon="up" size={32} label={copy.moveUp} onclick={() => onmove?.(-1)} testid="up-{index}" />{/if}
      {#if canDown}<IconButton icon="down" size={32} label={copy.moveDown} onclick={() => onmove?.(1)} testid="down-{index}" />{/if}
      <IconButton icon="delete" tone="danger" size={32} label={copy.remove} onclick={() => { if (confirm(copy.removeConfirm)) onremove(); }} testid="remove-{index}" />
    </div>
  {/if}
  <a {href} class="head" data-testid="stop-link-{index}" onclick={(e) => { if (onopen) { e.preventDefault(); onopen(stop.id); } }}><span class="num">{index + 1}</span>{#if photo}<img class="photo" src={photo} alt="" width="48" height="48" loading="lazy" data-testid="stop-photo-{index}" />{/if}<strong>{stop.name}</strong></a>
  <p class="meta">{kind} · {names[stop.station_id] ?? stop.station_name ?? stop.station_id} · {stop.walk_min} {copy.walkMinutes}</p>
  <p class="times">
    {#if arriveAt}<span>{copy.arrive} <strong>{fmtTime(arriveAt)}</strong></span>{/if}
    {#if leaveAt}<span>{copy.leave} <strong>{fmtTime(leaveAt)}</strong></span>{/if}
  </p>
  {#if !inner && editable}
    <label class="inline">{choices.length ? copy.departure : copy.layover}
      <select value={String(selected)} onchange={pick} data-testid="dwell-{index}">
        {#each options as o (o.value)}<option value={String(o.value)}>{optionLabel(o)}</option>{/each}
      </select>
    </label>
  {:else if !inner && layover !== null}
    <p class="meta">{fmtDur(layover)} {copy.layoverLower}</p>
  {/if}
  {#if !last}<LegRow {leg} {index} {names} reason={legReason} />{/if}
</article>

<style>
  .stop { position: relative; container-type: inline-size; background: #1b1b1b; border: 1px solid #333; border-radius: 12px; padding: 10px 12px; margin-bottom: 10px; text-align: left; font-size: 15px; }
  .corner { position: absolute; top: 4px; right: 4px; display: flex; gap: 2px; }
  .head { display: flex; gap: 8px; align-items: center; color: inherit; text-decoration: none; padding-right: 36px; }
  .stop:has(.corner > :global(:nth-child(2))) .head { padding-right: 70px; }
  .stop:has(.corner > :global(:nth-child(3))) .head { padding-right: 104px; }
  .num { flex: 0 0 24px; height: 24px; border-radius: 50%; background: #ffb400; color: #111; font-weight: 800; font-size: 13px; display: grid; place-items: center; }
  .head strong { overflow-wrap: anywhere; }
  .photo { flex: 0 0 48px; width: 48px; height: 48px; border-radius: 8px; object-fit: cover; background: #2a2a2a; }
  .meta { color: #aaa; font-size: 13px; margin: 6px 0 0; line-height: 1.4; }
  .times { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 6px 0 0; font-size: 14px; color: #ccc; line-height: 1.4; }
  .inline { display: flex; flex-direction: column; gap: 4px; margin: 8px 0 0; font-size: 13px; color: #aaa; }
  .inline select { font: inherit; font-size: 15px; padding: 10px; width: 100%; min-height: 44px; border-radius: 10px; border: 1px solid #555; background: #202020; color: #fff; }
  /* A narrow card (one side of the line on a phone) puts its buttons on their own row above the
     name, so the name is not squeezed beside them. */
  @container (max-width: 259px) {
    .corner { position: static; justify-content: flex-end; margin: -6px -8px 4px 0; }
    .stop .head, .stop:has(.corner > :global(:nth-child(2))) .head, .stop:has(.corner > :global(:nth-child(3))) .head { padding-right: 0; }
  }
  .stop :global(.leg) { margin-top: 8px; padding: 6px 0 2px 10px; font-size: 13px; }
</style>
