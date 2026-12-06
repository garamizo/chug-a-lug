<script lang="ts">
  // The whole crawl as a line of station visits: punched, here, still ahead. One slot per visit, the
  // venue icons side by side on the line and the venue names stacked under them; any name opens its sheet.
  // Each slot owns half of the link on either side: a plain line for a walk, track for a train.
  import { copy, venueIcons } from '$lib/labels';
  import { fmtTime } from '$lib/time';
  import type { StripStation } from '$lib/live/strip';
  let { items, onopen }: { items: StripStation[]; onopen: (id: string) => void } = $props();
  let track = $state<HTMLOListElement>();
  // Route-order index of each slot's first place, so `strip-stop-{i}` names the stop's place in the route.
  const firsts = $derived(items.reduce<number[]>((a, it, g) => (a.push(g ? a[g - 1] + items[g - 1].stops.length : 0), a), []));
  const currentKey = $derived(items.find((i) => i.state === 'current')?.stops[0].id);
  $effect(() => {
    const id = currentKey;
    if (track && id) track.querySelector(`[data-stop="${id}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest' });
  });
</script>

<nav aria-label={copy.routeProgress}>
  <ol class="strip" bind:this={track} data-testid="route-strip">
    {#each items as item, g (item.stops[0].id)}
      <li class={item.state} data-stop={item.stops[0].id} data-testid="strip-station-{g}"
        data-arrive={item.arriveBy} data-leave={item.leaveBy}>
        {#if item.arriveBy}<span class="link in {item.arriveBy}" class:passed={item.state !== 'next'} aria-hidden="true"></span>{/if}
        {#if item.leaveBy}<span class="link out {item.leaveBy}" class:passed={item.state === 'done'} aria-hidden="true"></span>{/if}
        <!-- Tapping the icons opens the current place, or the first; the names are the accessible controls. -->
        <button type="button" class="dots" tabindex="-1" aria-hidden="true" onclick={() => onopen(item.currentStopId ?? item.stops[0].id)}>
          {#each item.stops as stop (stop.id)}
            <span class="dot" class:here={stop.id === item.currentStopId}>{venueIcons[stop.kind] ?? ''}</span>
          {/each}
        </button>
        <div class="names">
          {#each item.stops as stop, k (stop.id)}
            <button type="button" onclick={() => onopen(stop.id)} data-testid="strip-stop-{firsts[g] + k}"
              class:here={stop.id === item.currentStopId}
              aria-current={stop.id === item.currentStopId ? 'step' : undefined}>
              <span class="name">{stop.name}</span>
            </button>
          {/each}
        </div>
        <span class="at">{item.arriveAt ? fmtTime(item.arriveAt) : ''}</span>
      </li>
    {/each}
  </ol>
</nav>

<style>
  .strip { display: flex; list-style: none; margin: 0; padding: 8px 0 4px; overflow-x: auto; scrollbar-width: none; }
  li { flex: 0 0 auto; min-width: 96px; max-width: 160px; position: relative; display: flex; flex-direction: column; align-items: center; }
  li > :not(.link) { width: 100%; }
  .link { --c: #3a3a3a; position: absolute; top: 21px; height: 3px; background: var(--c); }
  .link.passed { --c: #b5873b; }
  .in { left: 0; right: 50%; } .out { left: 50%; right: 0; }
  /* Track: two rails with sleepers between them. */
  .link.train { top: 17px; height: 11px; background:
    linear-gradient(var(--c) 0 2px, transparent 2px 9px, var(--c) 9px) ,
    repeating-linear-gradient(90deg, var(--c) 0 3px, transparent 3px 8px) 0 2px / 100% 7px no-repeat; }
  button { position: relative; display: flex; flex-direction: column; align-items: center; gap: 3px; width: 100%;
    min-height: 0; margin: 0; padding: 4px 2px; background: none; border: 0; color: #aaa; font-size: 12px; font-weight: 600; }
  .dots { flex-direction: row; justify-content: center; gap: 4px; }
  .dot { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; border: 3px solid #555; background: #111; font-size: 14px; }
  .done .dot { background: #b5873b; border-color: #b5873b; }
  .current .dot { background: #ffb400; border-color: #ffb400; }
  .current .dot.here { width: 36px; height: 36px; margin-top: -3px; font-size: 18px; }
  .names { display: flex; flex-direction: column; align-items: stretch; }
  .names button { min-height: 28px; justify-content: center; padding: 2px 2px; }
  .names button.here { color: #fff; }
  .name { max-width: 92px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The place the crew is at reads as the headline: wider slot, bigger name, up to two lines. */
  li.current { min-width: 140px; }
  .here .name { max-width: 136px; }
  .here .name { font-size: 16px; font-weight: 750; line-height: 1.2; color: #ffce5c;
    white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; }
  .at { text-align: center; font-variant-numeric: tabular-nums; color: #777; font-size: 11px; }
</style>
