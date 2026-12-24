<script lang="ts">
  import { ideaMap as copy } from '$lib/labels';
  import type { MapPlace } from './stationView';

  let { stations, current = $bindable(), byStation }: {
    stations: string[]; current: string; byStation: Map<string, MapPlace[]>;
  } = $props();

  let line: HTMLDivElement;
  let pointer: { id: number; x: number; offset: number } | undefined;
  let preview = $state<string>();
  let dragged = false;
  const active = $derived(preview ?? current);
  const index = $derived(stations.indexOf(active));
  const fraction = $derived(index / (stations.length - 1));

  function start(event: PointerEvent & { currentTarget: HTMLDivElement | HTMLSelectElement }) {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    // Anchor a name drag at its dot, even when a long label reaches across several stops.
    const { left, width } = line.getBoundingClientRect();
    const offset = event.currentTarget instanceof HTMLSelectElement
      ? left + (index + .5) * width / stations.length - event.clientX : 0;
    if (event.currentTarget === line) {
      const dot = (event.target as Element).closest<HTMLElement>('[data-station]');
      preview = dot?.dataset.station;
    }
    pointer = { id: event.pointerId, x: event.clientX, offset };
    dragged = false;
  }

  function move(event: PointerEvent) {
    if (pointer?.id !== event.pointerId || (!dragged && Math.abs(event.clientX - pointer.x) < 5)) return;
    dragged = true;
    const { left, width } = line.getBoundingClientRect();
    const i = Math.floor((event.clientX + pointer.offset - left) * stations.length / width);
    preview = stations[Math.max(0, Math.min(stations.length - 1, i))];
  }

  function navigate(event: KeyboardEvent) {
    const last = stations.length - 1;
    const keys: Record<string, number> = {
      Home: 0, End: last, ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    current = stations[Math.max(0, Math.min(last, keys[event.key]))];
  }

  // Wait until release so dragging across the line only loads one station's tiles.
  function finish(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return;
    if (event.type === 'pointerup' && preview) current = preview;
    preview = undefined;
    pointer = undefined;
  }
</script>

<div class="track">
  <div class="station" style:--position={fraction * 100 + '%'}>
    <span data-testid="station-name" aria-hidden="true">{active}</span>
    <!-- Mouse selects normally open on press. Defer until release so a drag
         can win. Touch taps and keyboard interaction keep the native picker. -->
    <select aria-label={copy.choose} bind:value={current}
      onpointerdown={start} onpointermove={move} onpointerup={finish} onlostpointercapture={finish}
      onpointercancel={finish}
      onmousedown={e => {
        if (dragged || (pointer && typeof e.currentTarget.showPicker === 'function')) e.preventDefault();
      }}
      onclick={e => {
        if (dragged && e.detail) e.preventDefault();
        else if (e instanceof PointerEvent && e.pointerType === 'mouse' && e.detail && e.currentTarget.showPicker) {
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.showPicker();
        }
      }}>
      {#each stations as name}<option value={name}>{name}</option>{/each}
    </select>
  </div>
  <div bind:this={line} class="line" role="slider" tabindex="0" aria-label={copy.line}
    aria-valuemin="1" aria-valuemax={stations.length} aria-valuenow={index + 1}
    aria-valuetext={copy.stop(active, byStation.get(active)!.length)}
    onpointerdown={start} onpointermove={move} onpointerup={finish} onlostpointercapture={finish}
    onpointercancel={finish} onkeydown={navigate}>
    {#each stations as name, i (name)}
      <span class="stop" aria-current={active === name} title={name} data-testid="station-dot" data-station={name}>
        <span class="dot" aria-hidden="true"></span>
        {#if i === 0 || i === stations.length - 1}
          <span class="endpoint">{i === 0 ? name : copy.chicago}</span>
        {/if}
      </span>
    {/each}
  </div>
</div>

<style>
  .track { position: relative; padding: 32px 0 14px; user-select: none; -webkit-user-select: none; }
  .station { position: absolute; top: 0; left: var(--position); transform: translateX(calc(-1 * var(--position)));
    display: flex; align-items: center; gap: 9px; min-height: 34px; padding: 0 12px;
    background: var(--gold); border-radius: 8px; color: #231804; white-space: nowrap;
    font: 750 clamp(15px, 4.4vw, 18px)/1.15 system-ui; }
  .station::after { content: ''; width: 7px; height: 7px; transform: rotate(45deg); margin-top: -4px;
    border: solid currentColor; border-width: 0 2px 2px 0; }
  .station:focus-within { outline: 2px solid white; outline-offset: 2px; }
  select { position: absolute; inset: 0; height: 100%; width: 100%; margin: 0; padding: 0; opacity: 0; touch-action: pan-y; cursor: grab; }
  .line { display: flex; touch-action: pan-y; }
  .stop { position: relative; flex: 1; padding: 0; margin: 0; min-width: 0; min-height: 38px;
    font-size: 14px; background: transparent; color: #eee; cursor: grab; touch-action: pan-y;
    -webkit-touch-callout: none; }
  .stop:active { cursor: grabbing; }
  .stop::before { content: ''; position: absolute; inset: 16px 0 auto; height: 5px; background: var(--metra); }
  .stop:first-child::before { left: 50%; }
  .stop:last-child::before { right: 50%; }
  .line:focus-visible { outline-offset: -2px; }
  .endpoint { position: absolute; top: 32px; white-space: nowrap; }
  .stop:first-child .endpoint { left: 0; }
  .stop:last-child .endpoint { right: 0; }
  .dot { position: absolute; left: 50%; top: 18.5px; transform: translate(-50%, -50%);
    border: 2px solid var(--metra); border-radius: 50%; width: clamp(9px, 2.8vw, 14px); height: clamp(9px, 2.8vw, 14px); background: white; }
  [aria-current=true] .dot { width: 17px; height: 17px; background: var(--gold); border-color: white;
    box-shadow: 0 0 0 2px #111; z-index: 1; }
  [aria-current=true] .dot::before { content: ''; position: absolute; bottom: 100%; left: 50%; width: 4px;
    height: 12px; transform: translateX(-50%); background: var(--gold); border-radius: 2px; }
</style>
