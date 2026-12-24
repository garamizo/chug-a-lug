<script lang="ts">
  import { onMount } from 'svelte';
  import { ideaMap as copy, ideaStations } from '$lib/labels';
  import { stationView, type MapPlace } from './stationView';

  let { station, places }: { station: string; places: MapPlace[] } = $props();
  let frame: HTMLDivElement;
  let width = $state(0);
  let visible = $state(false);
  let failed = $state(false);
  const height = 288;
  const view = $derived(stationView([ideaStations[station], ...places.map(p => p.point)], width, height));

  // No tile requests until someone scrolls to the map. Never prefetch other stations.
  onMount(() => {
    const observer = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  });
</script>

<div class="map" bind:this={frame} bind:clientWidth={width} style:height={failed ? 'auto' : height + 'px'}>
  {#if failed}
    <p>{copy.unavailable}</p>
  {:else if width}
    {#if visible}
      {#each view.tiles as tile (tile.url)}
        <img src={tile.url} width="256" height="256" alt="" referrerpolicy="origin"
          style:left="{tile.x}px" style:top="{tile.y}px" onerror={() => failed = true} />
      {/each}
    {/if}
    <svg viewBox="0 0 24 24" role="img" aria-label={copy.station} style:left="{view.pins[0].x}px" style:top="{view.pins[0].y}px">
      <rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M9 18l-3 4m9-4 3 4M8 14h2m4 0h2"/>
    </svg>
    {#each places as place, i (place.id)}
      {@const pin = view.pins[i + 1]}
      <a class="pin" href="#idea-{place.id}" aria-label={copy.pin(i + 1, place.title)}
        class:food={place.type === 'food'} style:left="{pin.x}px" style:top="{pin.y}px">{i + 1}</a>
    {/each}
    <a class="credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{copy.attribution}</a>
  {/if}
</div>

<style>
  .map { position: relative; overflow: hidden; background: #343739; border-radius: 12px 12px 0 0; }
  img, svg, a { position: absolute; }
  svg, .pin { transform: translate(-50%, -50%); border: 3px solid white; box-shadow: 0 1px 5px #0009; }
  svg { background: var(--station); width: 32px; fill: none; stroke: #fff; stroke-width: 1.8; border-radius: 8px; }
  .pin { width: 40px; text-align: center; line-height: 34px; color: white; text-decoration: none; font-weight: 800;
    background: var(--bar); border-radius: 50%; font-size: 18px; }
  .pin.food { background: var(--restaurant); }
  .pin:focus-visible, .pin:hover { outline: 3px solid #111; }
  .credit { bottom: 0; right: 0; background: #fffe; color: #183451; padding: 4px 7px; font-size: 12px; line-height: 16px; }
  p { margin: 0; padding: 16px; color: white; }
</style>
