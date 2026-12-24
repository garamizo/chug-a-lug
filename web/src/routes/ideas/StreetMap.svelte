<script lang="ts">
  import { onMount } from 'svelte';
  import { ideaMap as copy, ideaStations } from '$lib/labels';
  import { stationView, type MapPlace } from './stationView';

  let { station, places, topInset, onopen }: {
    station: string; places: MapPlace[]; topInset: number; onopen: (place: MapPlace) => void;
  } = $props();
  let frame: HTMLDivElement;
  let width = $state(0);
  let visible = $state(false);
  let failed = $state(false);
  const height = $derived(288 + topInset);
  const view = $derived(stationView([ideaStations[station], ...places.map(p => p.venue.point)], width, height, topInset));

  // No tile requests until someone scrolls to the map. Never prefetch other stations.
  onMount(() => {
    const observer = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  });
</script>

<div class="map" data-testid="street-map" bind:this={frame} bind:clientWidth={width} style:height={failed ? 'auto' : height + 'px'}>
  {#if failed}
    <p style:padding-top="{topInset + 12}px">{places.length ? copy.unavailable : copy.noTiles}</p>
  {:else if width}
    {#if visible}
      {#each view.tiles as tile (tile.url)}
        <img src={tile.url} width="256" height="256" alt="" referrerpolicy="origin"
          style:left="{tile.x}px" style:top="{tile.y}px" onerror={() => failed = true} />
      {/each}
    {/if}
    <svg class="leaders" width={width} {height} aria-hidden="true">
      {#each view.pins as pin, i}
        {@const target = view.targets[i]}
        {#if pin !== target}
          <line x1={target.x} y1={target.y} x2={pin.x} y2={pin.y} stroke="white" stroke-width="4"/>
          <line x1={target.x} y1={target.y} x2={pin.x} y2={pin.y} stroke="#222" stroke-width="2"/>
          <circle cx={target.x} cy={target.y} r="3" fill="#222" stroke="white"/>
        {/if}
      {/each}
    </svg>
    <svg class="train" viewBox="0 0 24 24" role="img" aria-label={copy.station} style:left="{view.pins[0].x}px" style:top="{view.pins[0].y}px">
      <rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M9 18l-3 4m9-4 3 4M8 14h2m4 0h2"/>
    </svg>
    {#each places as place, i (place.id)}
      {@const pin = view.pins[i + 1]}
      <button class="pin" onclick={() => onopen(place)} aria-label={copy.pin(i + 1, place.title)}
        style:background="var(--{place.type})" style:left="{pin.x}px" style:top="{pin.y}px">{i + 1}</button>
    {/each}
    <a class="credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{copy.attribution}</a>
  {/if}
</div>

<style>
  .map { position: relative; overflow: hidden; background: #343739; border-radius: 12px 12px 0 0; }
  img, svg, a, .pin { position: absolute; }
  .train, .pin { transform: translate(-50%, -50%); border: 3px solid white; box-shadow: 0 1px 5px #0009; }
  .train { background: var(--station); width: 32px; fill: none; stroke: #fff; stroke-width: 1.8; border-radius: 8px; }
  .pin { padding: 0; margin: 0; width: 35px; min-height: 35px; text-align: center; line-height: 29px; color: white; text-decoration: none; font-weight: 800;
    border-radius: 50%; font-size: 15px; }
  .pin:focus-visible, .pin:hover { outline: 3px solid #111; }
  .credit { bottom: 0; right: 0; background: #fffe; color: #183451; padding: 4px 7px; font-size: 12px; line-height: 16px; }
  p { margin: 0; padding: 16px; color: white; }
</style>
