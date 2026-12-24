<script lang="ts">
  import { ideaMap as copy, ideaStations } from '$lib/labels';
  import type { Filters, MapPlace } from './stationView';
  import StreetMap from './StreetMap.svelte';

  let { results, filters = $bindable(), station = $bindable(), filtered }: {
    results: MapPlace[]; filters: Filters; station: string; filtered: boolean;
  } = $props();
  const stations = $derived(Object.keys(ideaStations).filter(name => results.some(p => p.station === name)));
  const current = $derived(stations.includes(station) ? station : stations[0]);
  const places = $derived(results.filter(p => p.station === current));

  function move(step: number) {
    station = stations[(stations.indexOf(current) + step + stations.length) % stations.length];
  }
</script>

<section id="maps" aria-labelledby="heading-maps">
  <div class="heading">
    <h2 id="heading-maps">{copy.title}</h2>
    {#if filtered}
      <button class="secondary" onclick={() => filters = { maxWalk: 0, rating: 0, type: '' }}>{copy.reset}</button>
    {/if}
  </div>
  <div class="filters">
    <label>{copy.maxWalk}
      <select bind:value={filters.maxWalk}>
        <option value={0}>{copy.any}</option>
        {#each [1, 2, 3, 4, 5, 7] as limit}<option value={limit}>{copy.limit(limit)}</option>{/each}
      </select>
    </label>
    <label>{copy.rating}
      <select bind:value={filters.rating}>
        <option value={0}>{copy.any}</option>
        {#each [4.5, 4.6, 4.7, 4.8, 4.9] as score}<option value={score}>{copy.score(score)}</option>{/each}
      </select>
    </label>
    <label>{copy.type}
      <select bind:value={filters.type}>
        <option value="">{copy.any}</option>
        <option value="drinks">{copy.bars}</option>
        <option value="food">{copy.restaurants}</option>
      </select>
    </label>
  </div>
  <p role="status">{results.length ? copy.results(results.length, stations.length) : copy.empty}</p>
  {#if current}
    <div class="picker">
      <button aria-label={copy.previous} disabled={stations.length === 1} onclick={() => move(-1)}>‹</button>
      <div class="station">
        <span aria-hidden="true">{current}</span>
        <select aria-label={copy.choose} value={current} onchange={e => station = e.currentTarget.value}>
          {#each stations as name}<option value={name}>{name}</option>{/each}
        </select>
      </div>
      <button aria-label={copy.next} disabled={stations.length === 1} onclick={() => move(1)}>›</button>
    </div>
    <p class="intro">{copy.intro}</p>
    <div class="hint">
      <span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M9 18l-3 4m9-4 3 4M8 14h2m4 0h2"/></svg>{copy.station}</span>
      {#if places.some(p => p.type === 'drinks')}<span><i></i>{copy.bar}</span>{/if}
      {#if places.some(p => p.type === 'food')}<span><i class="food"></i>{copy.restaurant}</span>{/if}
    </div>
    {#key current}
      <StreetMap station={current} {places} />
    {/key}
    {#each places as place, i (place.id)}
      <a href="#idea-{place.id}" class:food={place.type === 'food'}>
        <b>{i + 1}</b>
        <span>{place.title}
          <small>{copy.details(place.type === 'food' ? copy.restaurant : copy.bar, place.rating, place.walkMin)}</small>
        </span>
        <span aria-hidden="true">›</span>
      </a>
    {/each}
    <p class="notes">{copy.walkNote}
      <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">{copy.routing}</a>
      · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">{copy.fixMap}</a>
    </p>
  {/if}
</section>

<style>
  section { scroll-margin-top: calc(var(--top-bar, 64px) + 64px); padding: 10px 0;
    --bar: #07634f; --restaurant: #a63313; --station: #193969; }
  .heading, .picker, .hint, .hint span, section > a { display: flex; align-items: center; }
  .heading { justify-content: space-between; min-height: 44px; }
  h2 { margin: 0; font-size: 25px; letter-spacing: -.025em; }
  button { margin: 0; padding: 0; width: 44px; flex: none; min-height: 44px; font-size: 30px; }
  button:disabled { opacity: .45; cursor: default; }
  .heading button { width: auto; padding: 0 12px; font-size: 16px; }
  .filters { display: grid; gap: 6px; grid-template-columns: 1fr .8fr 1.18fr; }
  label { margin: 2px 0 0; min-width: 0; color: #ccc; font-weight: 600; }
  select { display: block; min-width: 0; width: 100%; font: 600 16px system-ui; margin-top: 4px; padding: 0 4px;
    border-radius: 9px; color: #fff; background: #242425; border: 1px solid #686868; height: 44px; }
  p { margin: 10px 0; line-height: 1.4; color: #9ad8bd; font-weight: 600; }
  .picker { gap: 6px; }
  /* The native menu stays tappable over a station name that can wrap on small screens. */
  .station { position: relative; display: flex; align-items: center; justify-content: center; gap: 10px;
    border: 1px solid #aa8746; border-radius: 9px; flex: 1; background: #242425; text-align: center;
    color: #ffdd92; min-height: 44px; font-weight: 700; padding: 5px 8px; }
  .station::after { content: ''; width: 7px; height: 7px; flex: none; transform: rotate(45deg);
    border: solid currentColor; border-width: 0 2px 2px 0; margin-top: -4px; }
  .station:focus-within { outline: 3px solid white; outline-offset: 2px; }
  .station select { position: absolute; inset: 0; height: 100%; opacity: 0; margin: 0; cursor: pointer; }
  .intro { font-size: 15px; color: #eee; font-weight: 400; margin: 9px 0; }
  i { width: 18px; height: 18px; background: var(--bar); border: 2px solid white; border-radius: 50%; }
  .hint { gap: 14px; margin: 8px 0; flex-wrap: wrap; color: #ddd; font-size: 14px; line-height: 1.35; }
  .hint span { gap: 5px; flex: none; }
  svg { background: var(--station); fill: none; stroke: white; stroke-width: 1.8; width: 24px; padding: 2px; border-radius: 5px; }
  section > a { color: #fff; background: #212121; text-decoration: none; gap: 10px; padding: 12px 10px; border-bottom: 1px solid #444; font-weight: 700; }
  section > a:last-of-type { border-radius: 0 0 12px 12px; }
  b { border: 2px solid white; background: var(--bar); border-radius: 50%; min-width: 30px; line-height: 26px; text-align: center; }
  .food b, i.food { background: var(--restaurant); }
  small { display: block; font-size: 14px; color: #ddd; margin-top: 3px; font-weight: 400; }
  a span:last-child { margin-left: auto; font-size: 26px; color: var(--gold-soft); }
  .notes { color: #bbb; font-size: 14px; font-weight: 400; }
  @media (max-width: 380px) {
    .filters { grid-template-columns: 1fr 1fr; }
    label:last-child { grid-column: span 2; }
    .hint { gap: 8px; }
  }
</style>
