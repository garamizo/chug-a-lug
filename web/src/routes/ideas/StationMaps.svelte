<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { ideaMap as copy, ideas, ideaStations, type VenueType } from '$lib/labels';
  import { nameFilter } from './nameFilter';
  import { catalogue } from './catalogue';
  import type { Total } from './feedback';
  import type { MapPlace } from './stationView';
  import CountIcon from '$lib/components/CountIcon.svelte';
  import StationTrack from './StationTrack.svelte';
  import StreetMap from './StreetMap.svelte';

  let { totals, cheers, voteErrors, onopen }: {
    totals: Total[]; cheers: Snippet<[MapPlace]>; voteErrors: Record<string, string>; onopen: (place: MapPlace) => void;
  } = $props();
  const types = Object.keys(copy.types) as VenueType[];
  const stations = Object.keys(ideaStations);
  const walks = [1, 2, 3, 4, 5, 10, 15, 20, 30];
  const ratings = [0, 3, 3.5, 4, 4.5, 4.6, 4.7, 4.8, 4.9, 5];
  let query = $state('');
  const matches = $derived(nameFilter(query));
  let maxWalk = $state(15);
  let rating = $state(4);
  let enabled = $state([...types]);
  let current = $state(stations[0]);
  let section: HTMLElement;

  // A finger can drag past a snap point before the browser starts snapping.
  // Limit the first swipe from the poster to one screen of the map. Once
  // scrolling ends (or a new gesture starts), the entire list is available.
  let approaching = $state(false);
  onMount(() => {
    let timer: ReturnType<typeof setTimeout>;
    function begin(event: TouchEvent) {
      clearTimeout(timer);
      const top = parseFloat(getComputedStyle(section).scrollMarginTop);
      approaching = event.touches.length === 1 && !document.querySelector('dialog[open]') &&
        section.getBoundingClientRect().top > top + 2;
    }
    function release() {
      clearTimeout(timer);
      approaching = false;
    }
    // Includes taps without a scroll and browsers without scrollend.
    function afterMotion() {
      if (!approaching) return;
      clearTimeout(timer);
      timer = setTimeout(release, 150);
    }
    window.addEventListener('touchstart', begin, { passive: true });
    window.addEventListener('touchend', afterMotion);
    window.addEventListener('touchcancel', release);
    document.addEventListener('scroll', afterMotion);
    document.addEventListener('scrollend', release);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('touchstart', begin);
      window.removeEventListener('touchend', afterMotion);
      window.removeEventListener('touchcancel', release);
      document.removeEventListener('scroll', afterMotion);
      document.removeEventListener('scrollend', release);
    };
  });

  // The pinned track stays reachable deep in the venue list. Bring the newly
  // selected station's map back into view without moving the page on filters.
  function choose(name: string) {
    if (name === current) return;
    current = name;
    section.scrollIntoView({ block: 'start' });
  }

  const byStation = $derived(new Map(stations.map(name => [name, catalogue.get(name)!.filter(
    ({ type, venue, title }) => enabled.includes(type) && venue.walkMin <= maxWalk &&
      (venue.rating === null || venue.rating >= rating) && matches(title))])));
  let topInset = $state(48);
  const places = $derived(byStation.get(current) ?? []);

  // Filtering must not move a map the reader has already positioned.
  const coverage = $derived(catalogue.get(current)!.map(p => p.venue.point));
</script>

<section class:approaching bind:this={section} id="maps" aria-labelledby="heading-maps">
  <header>
    <div class="heading">
      <h2 id="heading-maps">{copy.title}</h2>
      <div class="finder">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
        </svg>
        <input type="search" aria-label={copy.searchName} placeholder={copy.searchPlaceholder}
          bind:value={query} maxlength="80" autocomplete="off" spellcheck="false" enterkeyhint="search"
          onkeydown={e => {
            if (e.key === 'Enter' && !e.isComposing) e.currentTarget.blur();
            if (e.key === 'Escape') query = '';
          }} />
        {#if query}
          <button type="button" aria-label={copy.clearSearch} onclick={() => query = ''}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
        {/if}
      </div>
    </div>
    <StationTrack {stations} {byStation} bind:current={() => current, choose} />
  </header>
  {#if current}
    {#if !places.length}<p class="empty" role="status">{copy.empty}</p>{/if}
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
        {@render cheers(place)}
      </div>
      {#if voteErrors[place.id]}<p role="alert">{voteErrors[place.id]}</p>{/if}
    {/each}
  {/if}
</section>

<style>
  /* Only the section boundary catches a swipe. The poster and venue list scroll freely. */
  :global(html:has(#maps)) { scroll-snap-type: y proximity; }
  .approaching { max-height: calc(100dvh - var(--top-bar, 64px)); overflow: clip; }
  :global(main:has(#maps.approaching) + footer) { display: none; }
  section { scroll-snap-align: start; scroll-snap-stop: always; scroll-margin-top: var(--top-bar, 64px); padding-bottom: 10px;
    --drinks: #07634f; --food: #a63313; --activity: #6644b1; --station: #193969; }
  header { position: sticky; top: var(--top-bar, 64px); z-index: 3; background: #111; padding: 8px 0 12px; }
  .filters, .filters label, .row { display: flex; align-items: center; }
  .heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 7px; }
  h2 { margin: 0; font-size: clamp(18px, 6vw, 25px); letter-spacing: -.025em; white-space: nowrap; }
  .finder { flex: 1; max-width: 260px; min-width: 0; position: relative; }
  .finder input { appearance: none; width: 100%; min-width: 0; margin: 0; height: 36px; padding: 0 32px;
    border-radius: 20px; background: #242424; color: white; border: 1px solid #666; font-size: 16px; }
  .finder input:placeholder-shown { padding-right: 8px; }
  .finder input::placeholder { color: #ccc; }
  .finder input:focus { outline: 2px solid var(--gold); }
  .finder input::-webkit-search-cancel-button { appearance: none; }
  .finder svg { width: 17px; stroke: currentColor; stroke-width: 2; fill: none; stroke-linecap: round; }
  .finder > svg { position: absolute; top: 9px; left: 10px; color: #ccc; pointer-events: none; }
  .finder button { position: absolute; right: 1px; top: 1px; width: 34px; min-height: 34px;
    display: grid; place-items: center; border-radius: 50%; background: transparent; color: white; }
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
  small { display: block; font-size: 13px; color: #bbb; margin-top: 3px; font-weight: 400; }
  .empty { margin: 0 0 10px; color: var(--gold-soft); }
  .row { scroll-margin-top: calc(var(--top-bar, 64px) + 144px); padding-right: 6px; background: #212121; border-bottom: 1px solid #444; }
  .details { display: flex; align-items: center; gap: 9px; padding: 10px; background: transparent;
    color: white; text-align: left; font-size: 16px; min-width: 0; }
  .details span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .row:last-of-type { border-radius: 0 0 12px 12px; }
  .row:hover { background: #302c22; }
  b { border: 2px solid white; border-radius: 50%; min-width: 30px; line-height: 26px; text-align: center; }
  [role=alert] { color: var(--danger); }
  @media (max-width: 374px) {
    .limit { padding: 0 7px; gap: 2px; }
  }
</style>
