<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { pb, auth } from '$lib/pb';
  import { api } from '$lib/api';
  import { copy, overCap } from '$lib/labels';
  import { failText } from '$lib/routeTitle';
  import { addToStation } from '$lib/dwell';
  import { newRecordId } from '$lib/live/staged';
  import { enqueueStation } from '$lib/planActions';
  import { departsKey, zeroedKey } from '$lib/departures';
  import { isMuted } from '$lib/roles';
  import { liveDay } from '$lib/live/day.svelte';
  import { canEditStops } from '$lib/permissions';
  import { haversineM, walkMinutes } from '$lib/geo';
  import { PLANNER_ROUTE, insertionIndex, plannerStations, type Direction } from '$lib/lineMap';
  import { groupByKind } from '$lib/venueGroups';
  import Schematic from '$lib/components/Schematic.svelte';
  import type { Itinerary, Line, Station, Stop, Venue } from '$lib/types';
  import IconLink from '$lib/components/IconLink.svelte';
  import VenueSheet from '$lib/components/VenueSheet.svelte';
  import { closeVenue, openVenue, sheetVenueId } from '$lib/nav';
  import { fmtWeekday } from '$lib/time';

  const itineraryId = $derived(page.params.id!);
  let itinerary = $state<Pick<Itinerary, 'id' | 'status' | 'created_by' | 'event_date' | 'start_station'> | null>(null);
  let lines = $state<Line[]>([]);
  // The picker shows the planner line only (the crawl is settled on BNSF), Aurora at the top.
  const stations = $derived(plannerStations(lines));
  const lineColor = $derived(lines.find((l) => l.routeId === PLANNER_ROUTE)?.color ?? '#29C233');
  let station = $state<Station | null>(null);
  // Which way the crawl is heading at this stop: preset by the side of the map the circle was
  // tapped on, and switchable here.
  let direction = $state<Direction>('out');
  let nearby = $state<Venue[] | null>(null);
  let results = $state<Venue[] | null>(null);
  let query = $state('');
  let manual = $state('');
  let busy = $state('');
  let error = $state('');
  // The id of the stop being added, minted once per venue: tapping Add again after a failure whose
  // outcome is unknown reuses it, so a first attempt that did land is found instead of added twice.
  let adding: { key: string; id: string } | null = null;
  // The planner left its departures here for the screen after this one; leaving without adding
  // anything, they are stale.
  let added = false;
  onDestroy(() => { if (!added) try { sessionStorage.removeItem(departsKey(itineraryId)); } catch { /* private mode */ } });

  onMount(async () => {
    try {
      // The crawl date decides which stations have trains at all; the picker greys out the rest.
      const it = await pb.collection('itineraries').getOne<Itinerary>(itineraryId, { fields: 'id,status,created_by,event_date,start_station' });
      itinerary = it;
      lines = (await api<{ lines: Line[] }>(`/api/metra/stations?date=${encodeURIComponent(it.event_date)}`)).lines;
    } catch (err) { error = (err as Error).message; return; }
    // Arriving from a station circle on the draft: skip the picker.
    if (page.url.searchParams.get('side') === 'right') direction = 'back';
    const wanted = page.url.searchParams.get('station');
    const preset = wanted && plannerStations(lines).find((s) => s.id === wanted);
    if (preset && preset.served !== false) void pick(preset);
  });

  // Neither the builder of a locked/archived draft nor another crew member gets this deep link: send
  // them back to the read-only draft view, same as the edit screen's guard.
  $effect(() => { if (itinerary && (isMuted($auth.user, liveDay.roster) || !canEditStops(itinerary, $auth.user))) void goto(`/plan/${itinerary.id}`, { replaceState: true }); });

  let selection = 0;
  async function pick(s: Station) {
    const selected = ++selection;
    busy = ''; station = s; nearby = null; results = null; error = '';
    try { const rows = (await api<{ venues: Venue[] }>(`/api/places/nearby?station=${encodeURIComponent(s.id)}`)).venues; if (selection === selected) nearby = rows; }
    catch (err) { if (selection !== selected) return; nearby = null; error = (err as Error).message; }
  }

  let searchSeq = 0;
  // Results stay on screen only while the box still holds the words they answer.
  let resultsFor = $state('');
  const shownResults = $derived(results && query.trim() === resultsFor ? results : null);
  async function search(event: SubmitEvent) {
    event.preventDefault();
    if (!station || query.trim().length < 2) return;
    // An answer belongs to the station, the search and the words that asked for it.
    const selected = selection, ticket = ++searchSeq, q = query.trim();
    const mine = () => selection === selected && ticket === searchSeq;
    busy = 'search'; error = '';
    try { const rows = (await api<{ venues: Venue[] }>(`/api/places/search?q=${encodeURIComponent(q)}&station=${encodeURIComponent(station.id)}`)).venues; if (mine() && query.trim() === q) { results = rows; resultsFor = q; } }
    catch (err) { if (!mine() || query.trim() !== q) return; results = null; error = (err as Error).message; }
    finally { if (mine()) busy = ''; }
  }

  async function add(venue: Venue) {
    if (!station || busy || !itinerary) return;
    busy = venue.id || 'manual'; error = '';
    try {
      // The Favorite Route is edited as one staged change, so a venue picked here goes back to the
      // editor rather than straight into the database. `?staged=1` is the older way of saying so.
      if (itinerary.status === 'locked' || page.url.searchParams.get('staged') === '1') {
        const payload = {
          name: venue.name, kind: venue.kind, station_id: station.id, station_name: station.name,
          dwell_min: 0, walk_min: walkMinutes(haversineM(station.lat, station.lon, venue.lat, venue.lon)),
          direction, place: venue.placeRef ?? '', place_id: venue.source === 'google' ? venue.id : '',
          osm_id: venue.source === 'osm' ? venue.id : '', address: venue.address ?? '',
          lat: venue.lat, lon: venue.lon, phone: venue.phone ?? '', website: venue.website ?? ''
        };
        try { sessionStorage.setItem(`chugalug.stagedAdd:${itineraryId}`, JSON.stringify(payload)); } catch { /* private mode */ }
        added = true;
        await goto(`/plan/${itineraryId}/edit`, { replaceState: true });
        return;
      }
      const key = [station.id, direction, venue.source, venue.id || venue.name].join('|');
      if (adding?.key !== key) adding = { key, id: newRecordId() };
      const id = adding.id;
      const stops = () => pb.collection('stops').getFullList<Stop>({ filter: pb.filter('itinerary = {:id}', { id: itineraryId }), sort: 'order,created,id' });
      const st = station, it = itinerary;
      // Read, fit and send in the route's station queue, behind any remove or move still landing.
      const outcome = await enqueueStation(itineraryId, async (): Promise<{ refused: string } | { zeroed: string[] }> => {
        const current = await stops();
        if (!current.some((s) => s.id === id)) {
          // Slot the stop into the crawl: going stops top to bottom, then return stops bottom to top.
          // Normalize the prefix too, since a previous deletion can leave gaps. Joining a station, the newcomer
          // starts at 0 and that station keeps its train; all of it is one batch, written or not.
          const at = insertionIndex(stations, current, st.id, direction);
          const shifted = current.map((s, i) => ({ ...s, order: i < at ? i + 1 : i + 2 }));
          const newcomer = {
            id, itinerary: itineraryId, order: at + 1, direction, name: venue.name, kind: venue.kind, station_id: st.id, station_name: st.name,
            place: venue.placeRef ?? '', place_id: venue.source === 'google' ? venue.id : '', osm_id: venue.source === 'osm' ? venue.id : '',
            address: venue.address ?? '', lat: venue.lat, lon: venue.lon, hours: venue.hours ?? null, phone: venue.phone ?? '', website: venue.website ?? '',
            walk_min: walkMinutes(haversineM(st.lat, st.lon, venue.lat, venue.lon)), dwell_min: 0
          };
          const edit = addToStation(shifted, newcomer as Stop, at, { startStation: !!it.start_station });
          if (!edit.ok) return { refused: overCap(edit.name) };
          const was = new Map(current.map((s) => [s.id, s]));
          const batch = pb.createBatch();
          for (const row of edit.rows) {
            if (row.id === id) continue;
            const old = was.get(row.id)!;
            const data: { order?: number; dwell_min?: number } = {};
            if (row.order !== old.order) data.order = row.order;
            if (row.dwell_min !== old.dwell_min) data.dwell_min = row.dwell_min;
            if (Object.keys(data).length) batch.collection('stops').update(row.id, data);
          }
          batch.collection('stops').create({ ...newcomer, dwell_min: edit.rows.find((r) => r.id === id)!.dwell_min });
          try { await batch.send(); }
          catch (err) {
            // The answer was lost, or this id already exists from an attempt whose answer was: either
            // way, a stop with this id in the route means the add is done.
            if (!(await stops().catch(() => [] as Stop[])).some((s) => s.id === id)) throw err;
          }
          return { zeroed: edit.zeroed };
        }
        return { zeroed: [] };
      });
      if ('refused' in outcome) { error = outcome.refused; busy = ''; return; }
      adding = null;
      added = true;
      // The planner names the places this add left with no time once it is back on screen.
      if (outcome.zeroed.length) try { sessionStorage.setItem(zeroedKey(itineraryId), JSON.stringify(outcome.zeroed)); } catch { /* private mode */ }
      void api('/api/places/attach', { method: 'POST', json: { stopId: id } }).catch(() => undefined);
      // Replace the open sheet's entry: Back from the editor must not reopen it and invite a second add.
      await goto(`/plan/${itineraryId}/edit`, { replaceState: true });
    } catch (err) { error = failText(err); busy = ''; }
  }

  function addManual(event: SubmitEvent) {
    event.preventDefault();
    if (!station || manual.trim().length < 1) return;
    void add({ source: 'osm', id: '', name: manual.trim(), kind: 'bar', lat: station.lat, lon: station.lon });
  }

  const tid = (v: Venue) => `venue-${v.id.replace(/\//g, '-') || 'manual'}`;
  // A tapped venue opens its sheet first; Add stop there is what adds it.
  const openVenueObj = $derived([...(nearby ?? []), ...(shownResults ?? [])].find((v) => tid(v) === sheetVenueId()) ?? null);
  // Nearby row text drops the kind (the group heading says it): rating first when there is one,
  // then distance, then address.
  const venueSummary = (v: Venue) => {
    const parts: string[] = [];
    if (v.rating !== undefined) parts.push(`★ ${v.rating.toFixed(1)}${v.ratingCount ? ` (${v.ratingCount})` : ''}`);
    parts.push(`${v.distanceM ?? 0} m`);
    if (v.address) parts.push(v.address);
    return parts.join(' · ');
  };
</script>

<nav><IconLink href="/plan/{itineraryId}/edit" icon="back" label={copy.backToDraft} /></nav>
<h1>{copy.addStop}</h1>

{#if !station}
  <h2>{copy.pickStation}</h2>
  <p>{copy.pickStationHint}</p>
  {#if stations.length}<Schematic {stations} color={lineColor} onpick={pick} />{:else if !error}<p>{copy.working}</p>{/if}
{:else}
  <p class="meta"><strong>{station.name}</strong> · <button type="button" class="link" disabled={!!busy && busy !== 'search'} onclick={() => { selection++; station = null; busy = ''; }}>{copy.changeStation}</button></p>
  <div class="tabs" role="radiogroup" aria-label={copy.direction}>
    <button type="button" class="tab" role="radio" aria-checked={direction === 'out'} onclick={() => (direction = 'out')} data-testid="dir-out">{copy.inbound}</button>
    <button type="button" class="tab" role="radio" aria-checked={direction === 'back'} onclick={() => (direction = 'back')} data-testid="dir-back">{copy.outbound}</button>
  </div>

  <h2>{copy.nearby} {station.name}</h2>
  {#if nearby === null}
    {#if !error}<p>{copy.loadingNearby}</p>{/if}
  {:else if nearby.length === 0}
    <p>{copy.noNearby}</p>
  {:else}
    {#each groupByKind(nearby) as group, i (group.kind)}
      <details class="group" open={i === 0} data-testid="venue-group-{group.kind}">
        <summary>{copy[`venueGroup_${group.kind}`]} ({group.venues.length})</summary>
        <ul class="venues">
          {#each group.venues as v (v.id)}
            <li><button type="button" onclick={() => openVenue(tid(v))} disabled={!!busy} data-testid={tid(v)}>
              <strong>{v.name}</strong><span>{venueSummary(v)}</span>
            </button></li>
          {/each}
        </ul>
      </details>
    {/each}
    <p class="attribution">{nearby[0].source === 'google' ? copy.googleAttribution : copy.osmAttribution}</p>
  {/if}

  <h2>{copy.searchByName}</h2>
  <form onsubmit={search}>
    <input bind:value={query} placeholder={copy.searchPlaceholder} minlength="2" data-testid="search-input" />
    <button type="submit" disabled={!!busy} data-testid="search-button">{busy === 'search' ? copy.searching : copy.search}</button>
  </form>
  {#if shownResults}
    {#if shownResults.length === 0}<p>{copy.noSearchResults}</p>{/if}
    <ul class="venues">
      {#each shownResults as v (v.id)}
        <li><button type="button" onclick={() => openVenue(tid(v))} disabled={!!busy} data-testid={tid(v)}>
          <strong>{v.name}</strong><span>{copy[`kind_${v.kind}`]}{v.address ? ` · ${v.address}` : ''}</span>
        </button></li>
      {/each}
    </ul>
    {#if shownResults.length}<p class="attribution">{copy.googleAttribution}</p>{/if}
  {/if}

  <h2>{copy.manualAdd}</h2>
  <form onsubmit={addManual}>
    <label for="manual">{copy.manualName}</label>
    <input id="manual" bind:value={manual} maxlength="120" data-testid="manual-name" />
    <button type="submit" disabled={!!busy || !itinerary} data-testid="manual-add">{busy && busy !== 'search' ? copy.adding : copy.add}</button>
  </form>
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}

<VenueSheet venue={openVenueObj} weekday={itinerary ? fmtWeekday(itinerary.event_date) : ''}
  walkMin={openVenueObj && station ? walkMinutes(haversineM(station.lat, station.lon, openVenueObj.lat, openVenueObj.lon)) : 0}
  busy={!!busy} {error} onadd={() => openVenueObj && void add(openVenueObj)} onclose={closeVenue} />

<style>
  h2 { font-size: 18px; margin-top: 28px; }
  .meta { color: #ccc; }
  .tabs { display: flex; gap: 6px; margin: 12px 0 0; }
  .tab { flex: 1; margin: 0; padding: 8px; min-height: 44px; font-size: 14px; font-weight: 600; background: transparent; color: #aaa; border: 1px solid #444; border-radius: 10px; }
  .tab[aria-checked='true'] { background: #2a2a2a; color: #fff; border-color: #777; }
  .group summary { cursor: pointer; font-weight: 700; padding: 10px 0; color: #ffce5c; }
  .group { border-bottom: 1px solid #2a2a2a; }
  .venues { list-style: none; padding: 0; margin: 8px 0; }
  .venues button { background: #202020; color: #eee; text-align: left; display: flex; flex-direction: column; gap: 2px; margin-top: 8px; font-weight: 500; }
  .venues span { color: #aaa; font-size: 14px; }
  .attribution { color: #888; font-size: 12px; }
</style>
