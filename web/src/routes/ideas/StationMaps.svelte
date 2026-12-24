<script lang="ts">
  import { ideaMap as copy, ideas, ideaSections, ideaStations, type VenueType } from '$lib/labels';
  import type { Total } from './feedback';
  import type { MapPlace } from './stationView';
  import StreetMap from './StreetMap.svelte';

  let { totals, onopen }: { totals: Total[]; onopen: (place: MapPlace) => void } = $props();
  const types = Object.keys(copy.types) as VenueType[];
  const all = Object.keys(ideaStations);
  const catalogue: MapPlace[] = ideaSections.flatMap(({ id, items }) =>
    id === 'rules' ? [] : items.flatMap(item => item.venue ? [{ ...item, venue: item.venue, type: id }] : []));
  const walks = [1, 2, 3, 4, 5, 10, 15, 20, 30];
  const ratings = [0, 3, 3.5, 4, 4.5, 4.6, 4.7, 4.8, 4.9, 5];
  let maxWalk = $state(30);
  let rating = $state(0);
  let enabled = $state([...types]);
  let station = $state(all[0]);
  const filtered = $derived(maxWalk !== 30 || rating !== 0 || enabled.length !== types.length);
  const results = $derived(catalogue.filter(({ type, venue }) => enabled.includes(type) &&
    venue.walkMin <= maxWalk && (rating ? venue.rating >= rating : venue.rating > 0)));
  const byStation = $derived(new Map(all.map(name => [name, results.filter(p => p.venue.station === name)])));
  const stations = $derived(all.filter(name => byStation.get(name)!.length));
  const current = $derived(stations.includes(station) ? station : stations[0]);
  const places = $derived(byStation.get(current) ?? []);
  const index = $derived(stations.indexOf(current));
  let line = $state<HTMLDivElement>();

  function reset() {
    maxWalk = 30;
    rating = 0;
    enabled = [...types];
  }

  // Only move the horizontal line, never the page or a user's keyboard focus.
  $effect(() => {
    const track = line;
    const selected = track?.children[index] as HTMLElement | undefined;
    if (!track || !selected) return;
    const center = () => { track.scrollLeft = selected.offsetLeft + (selected.offsetWidth - track.clientWidth) / 2; };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(track);
    return () => observer.disconnect();
  });
</script>

<section id="maps" aria-labelledby="heading-maps">
  <div class="heading">
    <h2 id="heading-maps">{copy.title}</h2>
    {#if filtered}<button class="secondary" onclick={reset}>{copy.reset}</button>{/if}
  </div>
  <div class="filters">
    <label>{copy.maxWalk}
      <select bind:value={maxWalk}>
        {#each walks as limit}<option value={limit}>{copy.limit(limit)}</option>{/each}
      </select>
    </label>
    <label>{copy.rating}
      <select bind:value={rating}>
        {#each ratings as score}<option value={score}>{copy.score(score)}</option>{/each}
      </select>
    </label>
  </div>
  <div class="types">
    {#each types as type}
      <label style:--color="var(--{type})">
        <input type="checkbox" value={type} bind:group={enabled} />
        {copy.types[type]}
      </label>
    {/each}
  </div>
  <p role="status">{results.length ? copy.results(results.length, stations.length) : copy.empty}</p>
  {#if current}
    <div class="line" role="group" aria-label={copy.line} bind:this={line}>
      {#each stations as name (name)}
        <button aria-current={current === name} onclick={() => station = name}>
          <span class="dot" aria-hidden="true"></span>
          <span>{copy.stopName(name)}</span>
          <small>{copy.count(byStation.get(name)!.length)}</small>
        </button>
      {/each}
    </div>
    <div class="picker">
      <button aria-label={copy.previous} disabled={index === 0} onclick={() => station = stations[index - 1]}>‹</button>
      <div class="station">
        <span aria-hidden="true">{current}</span>
        <select aria-label={copy.choose} value={current} onchange={e => station = e.currentTarget.value}>
          {#each stations as name}<option value={name}>{name}</option>{/each}
        </select>
      </div>
      <button aria-label={copy.next} disabled={index === stations.length - 1} onclick={() => station = stations[index + 1]}>›</button>
    </div>
    <p class="intro">{copy.intro}</p>
    {#key current}
      <StreetMap station={current} {places} {onopen} />
    {/key}
    {#each places as place, i (place.id)}
      {@const total = totals.find(t => t.topic === place.id)}
      <button class="row" data-testid="venue-{place.id}" aria-haspopup="dialog" onclick={() => onopen(place)}>
        <b style:background="var(--{place.type})">{i + 1}</b>
        <span>{place.title}
          <small>{copy.details(copy.kind[place.type], place.venue.rating, place.venue.walkMin)}</small>
        </span>
        <span class="counts" class:liked={total?.liked}>
          {#if total?.likes}<span>♥ {total.likes}</span>{/if}
          {#if total?.comments}<span>{copy.comments(total.comments)}</span>{/if}
        </span>
        <span aria-hidden="true">›</span>
      </button>
    {/each}
    <p class="notes">{ideas.notes} {copy.walkNote}
      <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">{copy.routing}</a>
      · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">{copy.fixMap}</a>
    </p>
  {/if}
</section>

<style>
  section { scroll-margin-top: calc(var(--top-bar, 64px) + 64px); padding: 10px 0;
    --drinks: #07634f; --food: #a63313; --activity: #6644b1; --station: #193969; }
  .heading, .picker, .types, .types label, .row { display: flex; align-items: center; }
  .heading { justify-content: space-between; min-height: 42px; }
  h2 { margin: 0; font-size: 25px; letter-spacing: -.025em; }
  button { margin: 0; padding: 0; min-height: 40px; }
  button:disabled { opacity: .45; cursor: default; }
  .heading button { width: auto; padding: 0 12px; font-size: 15px; }
  .filters { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }
  label { margin: 2px 0 0; color: #ccc; font-weight: 600; }
  select { display: block; width: 100%; font: 600 16px system-ui; margin-top: 4px; padding: 0 8px;
    border-radius: 9px; color: #fff; background: #242425; border: 1px solid #686868; height: 40px; }
  .types { gap: 4px 12px; flex-wrap: wrap; margin-top: 6px; }
  .types label { gap: 5px; color: white; min-height: 36px; cursor: pointer; }
  .types input { margin: 0; width: 24px; height: 24px; accent-color: var(--color); outline: 1px solid #ccc; outline-offset: -1px; border-radius: 4px; }
  p { margin: 4px 0; line-height: 1.4; color: #9ad8bd; font-size: 15px; font-weight: 600; }
  .line { display: flex; overflow-x: auto; position: relative; scrollbar-width: thin; scrollbar-color: #555 transparent; }
  .line button { position: relative; flex: 0 0 108px; padding: 34px 3px 6px; font-size: 14px; align-self: stretch;
    display: flex; flex-direction: column; align-items: center; line-height: 1.25; color: #ddd; background: transparent; }
  .line button::before { content: ''; position: absolute; inset: 13px 0 auto; height: 8px; background: var(--metra); }
  .line button:first-child::before { left: 50%; }
  .line button:last-child::before { right: 50%; }
  .line button:focus-visible { outline-offset: -3px; }
  .dot { position: absolute; left: 50%; top: 17px; transform: translate(-50%,-50%);
    border: 3px solid var(--metra); border-radius: 50%; width: 18px; height: 18px; background: #fff; }
  .line button[aria-current=true] { color: var(--gold-soft); }
  [aria-current=true] .dot { width: 24px; height: 24px; background: var(--metra); border-color: #fff; }
  small { display: block; font-size: 13px; color: #bbb; margin-top: 3px; font-weight: 400; }
  .picker { gap: 6px; margin-top: 8px; }
  .picker button { width: 42px; font-size: 28px; flex: none; }
  .station { position: relative; display: flex; align-items: center; justify-content: center; gap: 10px;
    border: 1px solid #aa8746; border-radius: 9px; flex: 1; background: #242425; text-align: center;
    color: #ffdd92; min-height: 40px; font-weight: 700; padding: 5px 8px; }
  .station::after { content: ''; width: 7px; height: 7px; flex: none; transform: rotate(45deg);
    border: solid currentColor; border-width: 0 2px 2px 0; margin-top: -4px; }
  .station:focus-within { outline: 3px solid white; outline-offset: 2px; }
  .station select { position: absolute; inset: 0; height: 100%; opacity: 0; margin: 0; cursor: pointer; }
  .intro { font-size: 15px; color: #eee; font-weight: 400; margin: 9px 0; }
  .row { color: #fff; background: #212121; border-radius: 0; text-align: left; font-size: 16px; gap: 9px; padding: 10px; border-bottom: 1px solid #444; }
  .row:last-of-type { border-radius: 0 0 12px 12px; }
  .row:hover { background: #302c22; }
  b { border: 2px solid white; border-radius: 50%; min-width: 30px; line-height: 26px; text-align: center; }
  .counts { margin-left: auto; font-size: 13px; color: #ccc; }
  .counts span { display: block; }
  .counts.liked { color: var(--gold-soft); }
  .row > span:last-child { font-size: 24px; color: var(--gold-soft); }
  .notes { color: #bbb; font-size: 14px; font-weight: 400; margin: 12px 0; }
  @media (max-width: 380px) { .types { gap: 6px; } .types label { font-size: 14px; } }
</style>
