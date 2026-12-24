<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ideaMap as copy, ideas, ideaSections, ideaStations, type VenueType } from '$lib/labels';
  import type { Total } from './feedback';
  import type { MapPlace } from './stationView';
  import CountIcon from '$lib/components/CountIcon.svelte';
  import StreetMap from './StreetMap.svelte';

  let { totals, heart, voteErrors, onopen }: {
    totals: Total[]; heart: Snippet<[MapPlace]>; voteErrors: Record<string, string>; onopen: (place: MapPlace) => void;
  } = $props();
  const types = Object.keys(copy.types) as VenueType[];
  const stations = Object.keys(ideaStations);
  const catalogue: MapPlace[] = ideaSections.flatMap(({ id, items }) =>
    id === 'rules' ? [] : items.flatMap(item => item.venue ? [{ ...item, venue: item.venue, type: id }] : []));
  const walks = [1, 2, 3, 4, 5, 10, 15, 20, 30];
  const ratings = [0, 3, 3.5, 4, 4.5, 4.6, 4.7, 4.8, 4.9, 5];
  let maxWalk = $state(15);
  let rating = $state(4);
  let enabled = $state([...types]);
  let current = $state(stations[0]);
  const results = $derived(catalogue.filter(({ type, venue }) => enabled.includes(type) &&
    venue.walkMin <= maxWalk && (rating ? venue.rating >= rating : venue.rating > 0)));
  const byStation = $derived(new Map(stations.map(name => [name, results.filter(p => p.venue.station === name)])));
  const matchingStations = $derived(stations.filter(name => byStation.get(name)!.length).length);
  let topInset = $state(48);
  const places = $derived(byStation.get(current) ?? []);
  const index = $derived(stations.indexOf(current));

  // Filtering must not move a map the reader has already positioned.
  const coverage = $derived(catalogue.filter(p => p.venue.station === current).map(p => p.venue.point));
</script>

<section id="maps" aria-labelledby="heading-maps">
  <h2 id="heading-maps">{copy.title}</h2>
  <p role="status">{copy.results(results.length, matchingStations)}</p>
  {#if current}
    <div class="line" role="group" aria-label={copy.line}>
      {#each stations as name, i (name)}
        <button aria-current={current === name} onclick={() => current = name}
          aria-label={copy.stop(name, byStation.get(name)!.length)} title={name}>
          <span class="dot" aria-hidden="true"></span>
          {#if i === 0 || i === stations.length - 1}<span class="endpoint">{name}</span>{/if}
        </button>
      {/each}
    </div>
    <div class="picker">
      <button aria-label={copy.previous} disabled={index === 0} onclick={() => current = stations[index - 1]}>‹</button>
      <div class="station">
        <span aria-hidden="true">{current}</span>
        <select aria-label={copy.choose} bind:value={current}>
          {#each stations as name}<option value={name}>{name}</option>{/each}
        </select>
      </div>
      <button aria-label={copy.next} disabled={index === stations.length - 1} onclick={() => current = stations[index + 1]}>›</button>
    </div>
    <p class="intro" class:empty={!places.length} aria-live="polite">{places.length ? copy.intro : copy.empty}</p>
    <div class="map-container">
      <div class="filters" role="group" aria-label={copy.filters} bind:clientHeight={topInset}>
        <label class="limit">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="14" cy="4" r="2" fill="currentColor"/>
            <path d="m5 13 1-4 6-2 4 5 4 1m-8-6-2 7 5 3 1 5m-6-8-2 5-4 3"/>
          </svg>
          {copy.limit(maxWalk)}
          <select aria-label={copy.maxWalk} bind:value={maxWalk}>
            {#each walks as limit}<option value={limit}>{copy.limit(limit)}</option>{/each}
          </select>
        </label>
        <label class="limit">
          {copy.score(rating)}
          <select aria-label={copy.rating} bind:value={rating}>
            {#each ratings as score}<option value={score}>{copy.score(score)}</option>{/each}
          </select>
        </label>
        {#each types as type}
          <label class="type" style:--color="var(--{type})" title={copy.types[type]}>
            <input type="checkbox" aria-label={copy.types[type]} value={type} bind:group={enabled} />
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {#if type === 'drinks'}
                <path d="M3 4h18l-9 10zM12 14v7m-5 0h10M7 8h10"/>
              {:else if type === 'food'}
                <path d="M4 3v6a3 3 0 0 0 6 0V3M7 3v18m12 0V3q-5 3-5 11h5"/>
              {:else}
                <path d="M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6zM14 5v2m0 4v2m0 4v2" transform="rotate(-25 12 12)"/>
              {/if}
            </svg>
          </label>
        {/each}
      </div>
      {#key current}
        <StreetMap station={current} {places} {coverage} {topInset} {onopen} />
      {/key}
    </div>
    {#each places as place, i (place.id)}
      {@const total = totals.find(t => t.topic === place.id)}
      <div class="row">
        <button class="details" data-testid="venue-{place.id}" aria-haspopup="dialog" onclick={() => onopen(place)}>
          <b style:background="var(--{place.type})">{i + 1}</b>
          <span>{place.title}
            <small>{copy.details(copy.kind[place.type], place.venue.rating, place.venue.walkMin)}</small>
          </span>
          <CountIcon kind="comment" label={ideas.comment} count={total?.comments ?? 0}/>
        </button>
        {@render heart(place)}
      </div>
      {#if voteErrors[place.id]}<p role="alert">{voteErrors[place.id]}</p>{/if}
    {/each}
    <p class="notes">{ideas.notes} {copy.walkNote}
      <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">{copy.routing}</a>
      · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">{copy.fixMap}</a>
    </p>
  {/if}
</section>

<style>
  section { scroll-margin-top: var(--top-bar, 64px); padding: 10px 0;
    --drinks: #07634f; --food: #a63313; --activity: #6644b1; --station: #193969; }
  .picker, .filters, .filters label, .row { display: flex; align-items: center; }
  h2 { margin: 0; font-size: 25px; letter-spacing: -.025em; }
  button { margin: 0; padding: 0; min-height: 40px; }
  button:disabled { opacity: .45; cursor: default; }
  .map-container { position: relative; isolation: isolate; }
  .filters { position: absolute; inset: 0 0 auto; z-index: 2; padding: 10px 5px 0; color-scheme: light;
    justify-content: center; gap: clamp(4px, 1.5vw, 9px); pointer-events: none; --size: clamp(32px, 10vw, 40px); }
  .filters label { margin: 0; position: relative; height: var(--size); justify-content: center;
    background: white; color: #182633; font: 650 clamp(12px, 3.65vw, 15px) system-ui;
    border-radius: 24px; box-shadow: 0 1px 3px #0005, 0 2px 8px #0002; white-space: nowrap; pointer-events: auto; }
  .filters label:focus-within { outline: 3px solid #123667; outline-offset: 2px; }
  .filters svg { width: 55%; stroke: currentColor; stroke-width: 2; fill: none; stroke-linecap: round; stroke-linejoin: round; }
  .filters select, .filters input { position: absolute; inset: 0; opacity: 0; cursor: pointer;
    width: 100%; height: 100%; padding: 0; margin: 0; font-size: 16px; }
  .limit { gap: 3px; padding: 0 10px; }
  .limit svg { width: 1.15em; }
  .limit::after { content: ''; width: 5px; height: 5px; margin: -3px 0 0 2px;
    border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(45deg); }
  .filters .type { flex: 0 0 var(--size); border-radius: 50%; color: var(--color); }
  .type:has(:checked) { background: var(--color); color: white; }
  .type:not(:has(:checked))::after { content: ''; width: 70%; position: absolute; height: 2px;
    background: currentColor; box-shadow: 0 1px white; transform: rotate(-45deg); pointer-events: none; }
  p { margin: 4px 0; line-height: 1.4; color: #9ad8bd; font-size: 15px; font-weight: 600; }
  .line { display: flex; padding-bottom: 17px; }
  .line button { position: relative; flex: 1; min-width: 0; min-height: 36px;
    font-size: 14px; background: transparent; color: #eee; }
  .line button::before { content: ''; position: absolute; inset: 15px 0 auto; height: 5px; background: var(--metra); }
  .line button:first-child::before { left: 50%; }
  .line button:last-child::before { right: 50%; }
  .line button:focus-visible { outline-offset: -2px; }
  .endpoint { position: absolute; top: 31px; z-index: 1; white-space: nowrap; }
  .line button:first-child .endpoint { left: 0; }
  .line button:last-child .endpoint { right: 0; }
  .dot { position: absolute; left: 50%; top: 17.5px; transform: translate(-50%, -50%);
    border: 3px solid var(--metra); border-radius: 50%; width: 14px; height: 14px; background: white; }
  .line button[aria-current=true] { color: var(--gold-soft); }
  [aria-current=true] .dot { width: 20px; height: 20px; background: var(--gold); border-color: white;
    box-shadow: 0 0 0 2px #111; z-index: 1; }
  small { display: block; font-size: 13px; color: #bbb; margin-top: 3px; font-weight: 400; }
  .picker { gap: 6px; margin-top: 8px; }
  .picker button { width: 42px; font-size: 28px; flex: none; }
  .station { position: relative; display: flex; align-items: center; justify-content: center; gap: 10px;
    border: 1px solid #aa8746; border-radius: 9px; flex: 1; background: #242425; text-align: center;
    color: #ffdd92; min-height: 40px; font-weight: 700; padding: 5px 8px; }
  .station::after { content: ''; width: 7px; height: 7px; flex: none; transform: rotate(45deg);
    border: solid currentColor; border-width: 0 2px 2px 0; margin-top: -4px; }
  .station:focus-within { outline: 3px solid white; outline-offset: 2px; }
  .station select { width: 100%; position: absolute; inset: 0; height: 100%; opacity: 0; margin: 0; cursor: pointer; }
  .intro { font-size: 15px; color: #eee; font-weight: 400; margin: 9px 0; }
  .intro.empty { color: var(--gold-soft); font-weight: 600; }
  .row { padding-right: 6px; background: #212121; border-bottom: 1px solid #444; }
  .details { display: flex; align-items: center; gap: 9px; padding: 10px; background: transparent;
    color: white; text-align: left; font-size: 16px; min-width: 0; }
  .details span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .row:last-of-type { border-radius: 0 0 12px 12px; }
  .row:hover { background: #302c22; }
  b { border: 2px solid white; border-radius: 50%; min-width: 30px; line-height: 26px; text-align: center; }
  [role=alert] { color: var(--danger); }
  .notes { color: #bbb; font-size: 14px; font-weight: 400; margin: 12px 0; }
  @media (max-width: 374px) {
    .limit { padding: 0 7px; gap: 2px; }
  }
</style>
