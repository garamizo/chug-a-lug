<script lang="ts">
  import { onMount } from 'svelte';
  import { select } from 'd3-selection';
  import { zoom, zoomIdentity, type D3ZoomEvent } from 'd3-zoom';
  import { ideaMap as copy, ideaStations, type Point } from '$lib/labels';
  import { ratingFraction, stationView, type MapPlace } from './stationView';

  let { station, places, coverage, topInset, onopen }: {
    station: string; places: MapPlace[]; coverage: Point[]; topInset: number; onopen: (place: MapPlace) => void;
  } = $props();
  let frame: HTMLDivElement;
  let width = $state(0);
  let visible = $state(false);
  let failed = $state(false);
  let surface: HTMLDivElement;
  let transform = $state.raw(zoomIdentity);
  const height = $derived(334 + topInset);
  const view = $derived(stationView([ideaStations[station], ...places.map(p => p.venue.point)],
    width, height, topInset, transform, [ideaStations[station], ...coverage],
    [true, ...places.map(p => p.venue.rating !== null)]));
  const maxScale = $derived(2 ** (19 - view.fitZoom));
  const minScale = 1 / 16;
  const gestures = zoom<HTMLDivElement, unknown>().duration(0).clickDistance(4)
    // Leave ordinary wheel and one-finger gestures to the page. D3 initializes
    // both touch points from event.touches when the second finger lands.
    .filter(event => {
      if (event.type === 'touchstart') return event.touches.length === 2;
      if (event.type === 'wheel') return event.ctrlKey || event.metaKey;
      return !event.ctrlKey && !event.button;
    })
    .on('zoom', (e: D3ZoomEvent<HTMLDivElement, unknown>) => transform = e.transform);

  function interactive(node: HTMLDivElement) {
    surface = node;
    const selection = select(node).call(gestures).attr('tabindex', 0).on('keydown.zoom', navigate);
    // D3 would otherwise continue panning with the finger left after a pinch.
    const move = selection.on('touchmove.zoom');
    if (move) selection.on('touchmove.zoom', function(event: TouchEvent, datum) {
      if (event.touches.length === 2) move.call(this, event, datum);
    }, { passive: false });
    return { destroy: () => selection.on('.zoom', null) };
  }

  $effect(() => {
    gestures.scaleExtent([minScale, maxScale])
      .translateExtent([[-16 * width, -16 * height], [17 * width, 17 * height]]);
  });

  function tileFailed(tile: Element) {
    tile.setAttribute('hidden', '');
    // A single missing tile should not take down the rest of a pannable map.
    failed = !surface.querySelector('img:not([hidden])');
  }

  function expand(target: { x: number; y: number }) {
    const scale = Math.min(maxScale, transform.k * 2);
    const [x, y] = transform.invert([target.x, target.y]);
    gestures.transform(select(surface), zoomIdentity
      .translate(width / 2, (height + topInset) / 2).scale(scale).translate(-x, -y));
  }

  function magnify(factor: number) {
    gestures.scaleBy(select(surface), factor);
  }

  function navigate(event: KeyboardEvent) {
    if (event.target !== surface) return;
    const step = 50 / transform.k;
    switch (event.key) {
      case 'ArrowUp': gestures.translateBy(select(surface), 0, step); break;
      case 'ArrowDown': gestures.translateBy(select(surface), 0, -step); break;
      case 'ArrowLeft': gestures.translateBy(select(surface), step, 0); break;
      case 'ArrowRight': gestures.translateBy(select(surface), -step, 0); break;
      case '+': case '=': magnify(2); break;
      case '-': magnify(0.5); break;
      default: return;
    }
    event.preventDefault();
  }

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
    <p style:padding-top="{topInset + 12}px">{copy.noTiles}</p>
  {:else if width}
    <div class="surface" use:interactive role="application" aria-label={copy.explore}>
      {#if visible}
        {#each view.tiles as tile (tile.url)}
          <img src={tile.url} width={view.tileSize} height={view.tileSize} draggable="false" alt="" referrerpolicy="origin"
            style:left="{tile.x}px" style:top="{tile.y}px" onerror={e => tileFailed(e.currentTarget)} />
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
      {#each view.groups.slice(1) as group, i}
        {@const pin = view.pins[i + 1]}
        {@const n = group[0]}
        {@const place = places[n - 1]}
        {#if pin.x > 0 && pin.x < width && pin.y > topInset && pin.y < height - 36}
          {#if group.length > 1}
            <button class="cluster" aria-label={copy.cluster(group.length)} data-size={group.length}
              style:left="{pin.x}px" style:top="{pin.y}px"
              onclick={() => expand(view.targets[i + 1])}>
              <svg aria-hidden="true" viewBox="0 0 18 12" width="16" height="11">
                <path fill="currentColor" d="M1 4 9 0l8 4-8 4z"/>
                <path fill="none" stroke="currentColor" stroke-width="1.7" d="m1 7 8 4 8-4"/>
              </svg>
              {group.length}
            </button>
          {:else}
            <button class="pin" onclick={() => onopen(place)} aria-label={copy.pin(n, place.title, place.venue.rating)}
              style:--rating="{100 * ratingFraction(place.venue.rating ?? 0)}%" style:--color="var(--{place.type})"
              style:left="{pin.x}px" style:top="{pin.y}px"><span>{n}</span></button>
          {/if}
        {/if}
      {/each}
    </div>
    <div class="zoom">
      <button aria-label={copy.zoomOut} disabled={transform.k <= minScale} onclick={() => magnify(0.5)}>−</button>
      <button aria-label={copy.zoomIn} disabled={transform.k >= maxScale} onclick={() => magnify(2)}>+</button>
    </div>
  {/if}
  <a class="credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{copy.attribution}</a>
</div>

<style>
  .map { position: relative; overflow: clip; background: #343739; border-radius: 12px 12px 0 0; }
  .surface { position: absolute; inset: 0; cursor: grab; touch-action: pan-y; user-select: none; }
  .surface:active { cursor: grabbing; }
  .surface:focus-visible { outline: 3px solid #123667; outline-offset: -3px; }
  img, svg, a, .pin, .cluster { position: absolute; }
  img, svg { pointer-events: none; }
  .zoom { position: absolute; bottom: 6px; left: 6px; display: flex; background: white;
    border-radius: 10px; box-shadow: 0 1px 5px #0005; }
  .zoom button { width: 36px; min-height: 36px; padding: 0; margin: 0; background: transparent;
    color: #182633; font-size: 23px; }
  .zoom button:focus-visible { outline: 3px solid #123667; }
  .zoom button:disabled { color: #777; cursor: default; }
  .zoom button + button { border-left: 1px solid #ddd; border-radius: 0 10px 10px 0; }
  .train, .pin, .cluster { transform: translate(-50%, -50%); box-shadow: 0 1px 5px #0009; }
  .train { border: 3px solid white; background: var(--station); width: 32px; fill: none; stroke: #fff; stroke-width: 1.8; border-radius: 8px; }
  .pin { padding: 4px; margin: 0; width: 36px; min-height: 36px; line-height: 28px; color: white;
    background: conic-gradient(#ffda00 var(--rating), white 0); font-weight: 800; border-radius: 50%; font-size: 15px; }
  .cluster svg { position: static; }
  .cluster { display: grid; place-items: center; align-content: center; padding: 0; margin: 0;
    min-height: 36px; width: 36px; border: 2px solid white; border-radius: 10px; color: white; background: #153f69; box-shadow: 0 0 0 3px #153f6955;
    font: 800 14px/1 system-ui; }
  .pin span { display: block; border-radius: 50%; background: var(--color); }
  .pin:focus-visible, .pin:hover { outline: 3px solid #111; }
  .credit { bottom: 0; right: 0; background: #fffe; color: #183451; padding: 4px 7px; font-size: 12px; line-height: 16px; }
  p { margin: 0; padding: 16px 16px 30px; color: white; }
</style>
