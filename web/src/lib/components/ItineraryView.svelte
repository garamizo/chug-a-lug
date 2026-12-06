<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import { api } from '$lib/api';
  import { copy, departureMoved, zeroedMany, zeroedOne } from '$lib/labels';
  import { fmtDate, fmtTime, fmtWeekday, localToUtc, parseHm } from '$lib/time';
  import { PLANNER_ROUTE, placeStops, plannerStations, type Side } from '$lib/lineMap';
  import { routeFinish } from '$lib/routeStats';
  import type { DwellChoice, Itinerary, Leg, Line, Station, Stop, StopLike } from '$lib/types';
  import { editStation, stationGroups } from '$lib/dwell';
  import { departsKey, movedDeparture, visitDepartures, zeroedKey, type Visit } from '$lib/departures';
  import { stopPhoto } from '$lib/photo';
  import type { PlanActions, StationIntent, StationResult } from '$lib/planActions';
  import Flash from './Flash.svelte';
  import LineMap from './LineMap.svelte';
  import StopRow from './StopRow.svelte';
  import LegRow from './LegRow.svelte';
  import { runHomeReason } from '$lib/runHome';

  let { itinerary, stops, legs, editable, canManage, actions, onerror, onopenstop, photos, builder, current, belowHeader, selectTitle, choices = {} }: {
    itinerary: Itinerary; stops: StopLike[]; legs: Leg[]; editable: boolean; canManage: boolean; actions: PlanActions; onerror?: (message: string) => void;
    /** The planner's trains out of each station's last stop, by stop id (from a preview). */
    choices?: Record<string, DwellChoice[]>;
    /** Card photos by stop id, for staged stops that carry no place; otherwise read off each stop. */
    photos?: Record<string, string>;
    /** When set, stop links open the stop sheet in place of navigating to the planning page. */
    onopenstop?: (id: string) => void;
    /** The route's builder, for the "by <name>" chip; omitted when the caller has no expand to offer. */
    builder?: string;
    /** Whether this is the current locked route (Live follows it); adds the gold "Current" chip. */
    current?: boolean;
    /** Rendered right under the header, above the line — the view page's cheers pills. */
    belowHeader?: Snippet;
    /** Focus the name with its text selected, for a route that was just cloned. */
    selectTitle?: boolean;
  } = $props();

  const sorted = $derived([...stops].sort((a, b) => a.order - b.order || (a.created ?? '').localeCompare(b.created ?? '')));
  const names = $derived(Object.assign(
    {},
    ...sorted.map((s) => ({ [s.station_id]: s.station_name || s.station_id })),
    ...(itinerary.start_station ? [{ [itinerary.start_station]: itinerary.start_station_name || itinerary.start_station }] : []),
    { OTC: copy.stationOTC, CUS: copy.stationCUS }
  ));
  // The ride in from Board at to stop 1: the one leg with no from_stop. legAfter never matches it.
  const opening = $derived(legs.find((l) => !l.from_stop && l.to_stop === sorted[0]?.id));
  const legAfter = (i: number) => legs.find((l) => !!l.from_stop && l.from_stop === sorted[i].id && l.to_stop === sorted[i + 1]?.id);
  // The run home: from the last stop to Board at; it has no to_stop, so legAfter never matches it.
  const closing = $derived(sorted.length ? legs.find((l) => l.from_stop === sorted[sorted.length - 1].id && !l.to_stop) : undefined);
  const arriveAt = (i: number): Date | null => {
    if (i === 0) return opening ? new Date(opening.arrive_at) : localToUtc(itinerary.event_date, parseHm(itinerary.start_time));
    const leg = legAfter(i - 1);
    return leg ? new Date(leg.arrive_at) : null;
  };
  // The planner's leave time (the run home's for the last stop) beats the stored dwell.
  const leaveAt = (i: number): Date | null => {
    const leg = legOut(i);
    if (leg) return new Date(leg.ready_at);
    const a = arriveAt(i);
    return a ? new Date(a.getTime() + sorted[i].dwell_min * 60_000) : null;
  };

  // One layover per station: each stop's run of consecutive stops at its station. The first card
  // shows the station's arrival, the last its leave and the group's total; the ones before the last
  // carry their own minutes.
  const groupOf = $derived(new Map(stationGroups(sorted).flatMap((g) => g.map((s) => [s.id, g] as const))));
  const legOut = (i: number) => (i === sorted.length - 1 ? closing : legAfter(i));
  const groupTotal = (g: StopLike[]) => g.reduce((m, s) => m + s.dwell_min, 0);
  // The choice the planner picked is the one boarding at the leg's ready time plus the walk to the
  // station. The run home is not snapped, so it always shows the stored total.
  const selectedTotal = (i: number, g: StopLike[]): number => {
    const out = legOut(i);
    if (i === sorted.length - 1 || !out) return groupTotal(g);
    const board = new Date(out.ready_at).getTime() + sorted[i].walk_min * 60_000;
    return (choices[sorted[i].id] ?? []).find((c) => new Date(c.boardAt).getTime() === board)?.total ?? groupTotal(g);
  };
  // The read-only layover, from legs (never stored minutes): leaving minus arriving, minus the walks between venues.
  const layover = (i: number, g: StopLike[]): number | null => {
    const out = legOut(i), start = arriveAt(sorted.indexOf(g[0]));
    if (!out || !start) return null;
    const walks = g.slice(1).reduce((m, s, k) => m + g[k].walk_min + s.walk_min, 0);
    return Math.max(0, Math.round((new Date(out.ready_at).getTime() - start.getTime()) / 60_000) - walks);
  };
  const positionIn = (g: StopLike[], id: string): 'only' | 'first' | 'middle' | 'last' =>
    g.length === 1 ? 'only' : g[0].id === id ? 'first' : g[g.length - 1].id === id ? 'last' : 'middle';
  const innerMinutes = (g: StopLike[]) => g.slice(0, -1).reduce((m, s) => m + s.dwell_min, 0);

  // What a station edit did on its own, in a flash over the stops: places left with no time, an
  // edit refused, or a train the edit had to give up. Keyed, so the same words again start over.
  // Each edit gets a number: a later word about the same edit joins its flash, any other replaces it.
  let flash = $state<{ text: string; n: number; edit: number } | null>(null);
  let flashes = 0;
  let edits = 0;
  const say = (text: string, edit: number) => {
    flash = { text: flash?.edit === edit ? `${flash.text} ${text}` : text, n: ++flashes, edit };
  };
  const listNames = (list: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(list);
  function report(result: StationResult, edit: number) {
    if (!result.ok) {
      say(result.message, edit);
      // A refusal wrote nothing and the flash says why; a write that failed is the page's error too.
      if (!result.refused) onerror?.(result.message);
    } else if (result.zeroed.length) say(result.zeroed.length === 1 ? zeroedOne(result.zeroed[0]) : zeroedMany(listNames(result.zeroed)), edit);
  }

  // Every station edit but a pick keeps the station's train. When the walks no longer fit before it
  // the planner takes the next one: the departures before the edit are kept, and once the legs
  // reload (the draft's recompute, the editor's preview), a visit that left on another train without
  // being picked is named. `ok` from an action does not mean the edit happened; only the legs tell.
  // The watch lasts a minute after the last edit. Within it, a train moved by someone else's change
  // (another session's edit to this route) would be named as this edit's doing: an accepted cost,
  // since `movedDeparture` only compares visits that still line up and legs out that still match.
  const WATCH_MS = 60_000;
  let watch: { before: Visit[]; picked: Set<string>; until: number; edit: number } | null = null;
  function watchDepartures(edit: number, picked?: string) {
    const now = Date.now();
    if (!watch || now > watch.until) watch = { before: visitDepartures(sorted, legs), picked: new Set(), until: 0, edit };
    if (picked) watch.picked.add(picked);
    watch.until = now + WATCH_MS;
    watch.edit = edit;
  }
  // An add leaves for the venue picker and comes back to a new screen: the departures go with it,
  // and the add page leaves the places it zeroed beside them. The add page drops the departures if
  // it is left without adding.
  const DEPARTS_MAX_AGE_MS = 10 * 60_000;
  function rememberDepartures() {
    watchDepartures(++edits);
    try { sessionStorage.setItem(departsKey(itinerary.id), JSON.stringify({ before: watch!.before, picked: [...watch!.picked], at: Date.now() })); } catch { /* private mode */ }
  }
  function recallDepartures() {
    const edit = ++edits;
    try {
      const raw = sessionStorage.getItem(departsKey(itinerary.id));
      if (raw) {
        sessionStorage.removeItem(departsKey(itinerary.id));
        const kept = JSON.parse(raw) as { before: Visit[]; picked: string[]; at: number };
        if (Array.isArray(kept.before) && Date.now() - kept.at < DEPARTS_MAX_AGE_MS) watch = { before: kept.before, picked: new Set(kept.picked), until: Date.now() + WATCH_MS, edit };
      }
      const zeroed = sessionStorage.getItem(zeroedKey(itinerary.id));
      if (zeroed) {
        sessionStorage.removeItem(zeroedKey(itinerary.id));
        const names = JSON.parse(zeroed) as string[];
        if (Array.isArray(names) && names.length) report({ ok: true, zeroed: names }, edit);
      }
    } catch { /* private mode, or not ours */ }
  }
  let recalled = false;
  $effect(() => {
    const after = visitDepartures(sorted, legs);
    untrack(() => {
      if (!recalled) { recalled = true; recallDepartures(); }
      if (!watch) return;
      if (Date.now() > watch.until) { watch = null; return; }
      const moved = movedDeparture(watch.before, after, watch.picked);
      if (moved) { const edit = watch.edit; watch = null; say(departureMoved(moved.name, fmtTime(moved.departAt)), edit); }
    });
  });

  /** What an edit made outside this view did (the event-day editor's staged add): flashed like the rest. */
  export function announce(result: StationResult) {
    report(result, watch?.edit ?? ++edits);
  }

  async function station(intent: StationIntent): Promise<StationResult> {
    const edit = ++edits;
    watchDepartures(edit, intent.kind === 'pick' ? intent.lastStopId : undefined);
    const result = await actions.applyStation(intent);
    report(result, edit);
    return result;
  }
  /** The rows an intent would leave, fitted as the action will: null when it would do nothing. */
  const fitted = (intent: StationIntent) => {
    const fit = editStation(sorted, intent, { startStation: !!itinerary.start_station });
    return fit?.ok ? fit : null;
  };
  /** A typed time: what the box shows next is the fitted minutes. */
  async function typeMinutes(stop: StopLike, m: number): Promise<number> {
    const intent: StationIntent = { kind: 'minutes', stopId: stop.id, minutes: m };
    const was = stop.dwell_min;
    const fit = fitted(intent);
    const result = await station(intent);
    if (!result.ok || !fit) return was;
    return fit.rows.find((r) => r.id === stop.id)?.dwell_min ?? was;
  }
  /** A departure pick; false when it was refused or would change nothing, so the select goes back. */
  async function pickTotal(stop: StopLike, total: number): Promise<boolean> {
    const intent: StationIntent = { kind: 'pick', lastStopId: stop.id, total };
    const fit = fitted(intent);
    return (await station(intent)).ok && !!fit;
  }

  // The planner line, top to bottom. null while loading; [] when the schedule could not be
  // fetched, in which case the stops are listed without the map.
  let stations = $state<Station[] | null>(null);
  let lineColor = $state('#29C233');
  onMount(async () => {
    try {
      const { lines } = await api<{ lines: Line[] }>(`/api/metra/stations?date=${encodeURIComponent(itinerary.event_date)}`);
      stations = plannerStations(lines);
      lineColor = lines.find((l) => l.routeId === PLANNER_ROUTE)?.color ?? lineColor;
    } catch { stations = []; }
  });
  const placement = $derived(placeStops(stations ?? [], sorted));
  // Which side of the line is in focus: going toward Chicago (left) or the way back (right). On a
  // phone only that side is in full view; a tapped station adds a stop on it.
  let focused = $state<Side>('left');
  let map: { focusSide: (side: Side, behavior?: ScrollBehavior) => void } | undefined = $state();
  const SIDES: [Side, string][] = [['left', copy.inbound], ['right', copy.outbound]];
  const stationLabel = (s: Station) => ({ OTC: copy.stationOTC, CUS: copy.stationCUS } as Record<string, string>)[s.id] ?? s.name;
  // Stations no train stops at on the crawl date (Metra skips a few on weekends). A leg from or
  // to one can never work, and the message should say so rather than blame the layover.
  const unserved = $derived(new Set((stations ?? []).filter((s) => s.served === false).map((s) => s.id)));
  const noService = (id: string | undefined): string | undefined =>
    id && unserved.has(id) ? `${names[id]} ${copy.noServiceLeg} ${fmtWeekday(itinerary.event_date)}. ${copy.noServiceHint}` : undefined;
  const legReason = (i: number): string | undefined => noService([sorted[i], sorted[i + 1]].find((s) => s && unserved.has(s.station_id))?.station_id);

  // Adding a stop leaves and comes back; remember where the page was scrolled, and which side of
  // the line was in focus, so the crawl does not jump back to the top (or the going side) every time.
  const scrollKey = $derived(`scroll:/plan/${itinerary.id}`);
  const sideKey = $derived(`side:/plan/${itinerary.id}`);
  function rememberScroll() {
    try { sessionStorage.setItem(scrollKey, String(window.scrollY)); sessionStorage.setItem(sideKey, focused); } catch { /* private mode */ }
  }
  $effect(() => {
    if (stations === null) return;
    let y: string | null = null;
    let side: string | null = null;
    try {
      y = sessionStorage.getItem(scrollKey); if (y !== null) sessionStorage.removeItem(scrollKey);
      side = sessionStorage.getItem(sideKey); if (side !== null) sessionStorage.removeItem(sideKey);
    } catch { /* private mode */ }
    if (y === null && side === null) return;
    void tick().then(() => {
      if (side === 'left' || side === 'right') map?.focusSide(side, 'instant');
      if (y !== null) window.scrollTo(0, Number(y));
    });
  });
  const sameStation = (i: number, j: number) => !!sorted[i] && !!sorted[j] && sorted[i].station_id === sorted[j].station_id && placement.side[i] === placement.side[j];

  // Sentinel-initialized (not read from `itinerary` directly) so svelte-check doesn't flag
  // state_referenced_locally; the effect below does the real sync, guarded so an unchanged
  // reload doesn't clobber an in-progress edit of the start-time field.
  let syncedStartTime: string | undefined = $state(undefined);
  let startTime = $state('');
  $effect(() => {
    if (itinerary.start_time !== syncedStartTime) {
      syncedStartTime = itinerary.start_time;
      startTime = itinerary.start_time;
    }
  });

  const finish = $derived(routeFinish(closing, sorted.map((_, i) => leaveAt(i))));
  const homeName = $derived(itinerary.start_station_name || itinerary.start_station);
  // The same unserved-station message the other legs use, for the last stop's station or Board at's.
  const closingReason = $derived(closing?.kind === 'impossible'
    ? runHomeReason(closing.reason, legReason(sorted.length - 1) ?? noService(itinerary.start_station), homeName)
    : undefined);

  // The name is edited in place. Leaving the box renames; a refused name stays in the box with the
  // reason under it, and the saved title only changes once the server accepts one.
  let titleInput = $state<HTMLInputElement>();
  let titleText = $state('');
  let titleError = $state('');
  let titleFocused = false;
  $effect(() => { const saved = itinerary.title; if (!titleFocused && !titleError) titleText = saved; });
  onMount(() => { if (selectTitle) void tick().then(() => { titleInput?.focus(); titleInput?.select(); }); });
  async function commitTitle() {
    titleFocused = false;
    const next = titleText.trim();
    if (!next || next === itinerary.title) { titleText = itinerary.title; titleError = ''; actions.renameCancelled?.(); return; }
    try { await actions.rename!(next); titleError = ''; }
    catch (err) { titleError = (err as Error).message || copy.genericError; }
  }
  function titleKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); titleInput?.blur(); }
    else if (e.key === 'Escape') { titleText = itinerary.title; titleError = ''; titleInput?.blur(); }
  }

</script>

{#snippet card(i: number)}
  {@const stop = sorted[i]}
  {@const group = groupOf.get(stop.id) ?? [stop]}
  {@const position = positionIn(group, stop.id)}
  {@const inner = position === 'first' || position === 'middle'}
  {#if i === 0 && opening}
    <div class="opening" data-testid="opening-leg">
      <p class="meta">{copy.boardAt} {itinerary.start_station_name || itinerary.start_station} · {fmtTime(localToUtc(itinerary.event_date, parseHm(itinerary.start_time)))}</p>
      <LegRow leg={opening} index={-1} {names} />
    </div>
  {/if}
  <StopRow {stop} photo={photos ? photos[stop.id] ?? null : stopPhoto(stop as Stop)} index={i} arriveAt={arriveAt(i)} leaveAt={leaveAt(i)} {editable} last={i === sorted.length - 1}
    side={placement.side[i]} leg={legAfter(i)} legReason={legReason(i)} {names}
    canUp={sameStation(i, i - 1)} canDown={sameStation(i, i + 1)}
    href="/plan/{itinerary.id}/stops/{stop.id}" onopen={onopenstop}
    {position} minutes={stop.dwell_min} onminutes={(m) => typeMinutes(stop, m)}
    choices={inner ? [] : choices[stop.id] ?? []} innerMinutes={innerMinutes(group)}
    selected={inner ? 0 : selectedTotal(i, group)} layover={inner ? null : layover(i, group)}
    ongroup={(total) => pickTotal(stop, total)}
    onmove={(dir) => void station({ kind: 'move', stopId: stop.id, dir })} onremove={() => void station({ kind: 'remove', stopId: stop.id })} />
  {#if i === sorted.length - 1 && closing}
    <div class="closing" data-testid="closing-leg">
      <p class="meta">{copy.runHome} {homeName}</p>
      <LegRow leg={closing} index={sorted.length - 1} {names} reason={closingReason} />
    </div>
  {/if}
{/snippet}

{#snippet flashBox()}
  {#if flash}{#key flash.n}<Flash message={flash.text} ondismiss={() => (flash = null)} />{/key}{/if}
{/snippet}

{#snippet label(station: Station, i: number, side: Side)}
  <span class="name {side}" data-testid="station-label-{station.id}-{side}" class:terminal={i === 0 || i === stations!.length - 1} class:off={station.served === false}>{stationLabel(station)}{#if station.served === false}<small> · {copy.noTrainsShort} {fmtWeekday(itinerary.event_date, 'short')}</small>{/if}</span>
{/snippet}

<header class="it">
  <span class="k">{itinerary.status === 'draft' ? copy.kindDraftRoute : itinerary.status === 'locked' ? copy.kindTheRoute : copy.kindArchived}</span>
  {#if canManage && actions.rename}
    <!-- The heading's text is the box's value: an embedded text box names its heading. -->
    <!-- svelte-ignore a11y_missing_content -->
    <h1><input bind:this={titleInput} bind:value={titleText} class="title" maxlength="80" aria-label={copy.routeName}
      aria-invalid={!!titleError} data-testid="route-title" onfocus={() => (titleFocused = true)}
      onblur={() => void commitTitle()} onkeydown={titleKey} /></h1>
    {#if titleError}<p class="error" role="alert" data-testid="route-title-error">{titleError}</p>{/if}
  {:else}
    <h1>{itinerary.title}</h1>
  {/if}
  <div class="chips">
    {#if builder}<span class="chip">{copy.byBuilder} {builder}</span>{/if}
    <span class="chip">{fmtDate(itinerary.event_date)}</span>
    {#if itinerary.vote_open}<span class="chip go">{copy.voteOpenShort}</span>{/if}
    {#if current}<span class="chip gold">{copy.chipCurrent}</span>{/if}
  </div>
  <div class="stats">
    <div><strong>{sorted.length}</strong><small>{copy.statStops}</small></div>
    <div>
      {#if canManage && actions.setStartTime}
        <input type="time" aria-label={itinerary.start_station ? copy.startTimeBoard : copy.startTime} bind:value={startTime} onchange={() => { if (/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) && startTime !== itinerary.start_time) { watch = null; void actions.setStartTime?.(startTime); } }} data-testid="start-time" />
      {:else}<strong>{itinerary.start_time}</strong>{/if}
      <small>{copy.statStart}</small>
    </div>
    <div><strong>{finish ? fmtTime(finish) : '—'}</strong><small>{copy.statFinish}</small></div>
  </div>
  {#if canManage && actions.setStartStation}
    <label class="board">{copy.boardAt}
      <select value={itinerary.start_station ?? ''} data-testid="board-at"
        onchange={(e) => { const id = (e.target as HTMLSelectElement).value; const st = (stations ?? []).find((s) => s.id === id); if (st) { watch = null; void actions.setStartStation?.({ id: st.id, name: st.name }); } }}>
        {#each stations ?? [] as st (st.id)}<option value={st.id} disabled={st.served === false}>{stationLabel(st)}</option>{/each}
      </select>
    </label>
  {:else if itinerary.start_station}
    <p class="board">{copy.boardAt} <strong>{itinerary.start_station_name || itinerary.start_station}</strong></p>
  {/if}
</header>
{@render belowHeader?.()}

<h2>{copy.stops}</h2>
{#if sorted.length === 0}<p>{editable ? copy.noStopsTap : copy.noStops}</p>{/if}
{#if stations === null}
  <p>{copy.working}</p>
{:else if stations.length}
  <div class="route">
    <div class="sticky">
      <div class="tabs" role="tablist">
        {#each SIDES as [side, name] (side)}
          <button type="button" role="tab" class="tab" aria-selected={focused === side} onclick={() => map?.focusSide(side)} data-testid="side-{side}">{name}</button>
        {/each}
      </div>
      {@render flashBox()}
    </div>
    <LineMap bind:this={map} {stations} color={lineColor} panes onside={(s) => (focused = s)}
      onpick={editable ? (s) => { rememberScroll(); rememberDepartures(); actions.add(s.id, focused); } : undefined}
      pickLabel={(s) => `${copy.addAt} ${stationLabel(s)}`}>
      {#snippet left(station, i)}
        <div class="rowhead left">{@render label(station, i, 'left')}</div>
        {#each placement.rows[i].left as k (sorted[k].id)}{@render card(k)}{/each}
      {/snippet}
      {#snippet right(station, i)}
        <div class="rowhead right">{@render label(station, i, 'right')}</div>
        {#each placement.rows[i].right as k (sorted[k].id)}{@render card(k)}{/each}
      {/snippet}
    </LineMap>
  </div>
  {#if placement.offLine.length}
    <h3>{copy.offLine}</h3>
    <div class="list">{#each placement.offLine as k (sorted[k].id)}{@render card(k)}{/each}</div>
  {/if}
{:else}
  {@render flashBox()}
  <div class="list">{#each placement.offLine as k (sorted[k].id)}{@render card(k)}{/each}</div>
{/if}
{#if editable && stations !== null && !stations.length}<a class="button" href="/plan/{itinerary.id}/add" data-testid="add-stop">{copy.addStop}</a>{/if}

<style>
  .it { background: var(--board-bg); border: 2px solid #333; border-radius: 12px; padding: 12px 14px; margin: 4px 0 12px; }
  .it .k { font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: var(--gold); font-weight: 800; }
  .it h1 { font-family: var(--mono); color: var(--gold-soft); text-transform: uppercase; font-size: 24px; margin: 4px 0 8px; overflow-wrap: anywhere; }
  .it h1 .title { font: inherit; color: inherit; text-transform: inherit; width: 100%; margin: 0; padding: 0 0 2px; min-height: 0; background: transparent; border: 0; border-bottom: 1px dashed #555; border-radius: 0; }
  .it h1 .title:focus { outline: none; border-bottom-color: var(--gold-soft); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { font-size: 12px; font-weight: 700; padding: 3px 9px; border-radius: 999px; background: #222; color: #ccc; }
  .chip.go { background: var(--metra); color: #031; }
  .chip.gold { background: var(--gold); color: #111; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); text-align: center; border-top: 1px solid #222; margin-top: 10px; padding-top: 8px; }
  .stats strong { display: block; font-family: var(--mono); font-size: 20px; color: var(--gold); }
  .stats small { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #888; }
  .stats input { width: 100%; max-width: 110px; margin: 0 auto; padding: 4px; font-family: var(--mono); font-size: 18px; text-align: center; }
  .board { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 8px 0 0; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #888; }
  .board select { font-family: var(--mono); font-size: 15px; padding: 4px; max-width: 220px; }
  .board strong { font-family: var(--mono); font-size: 15px; letter-spacing: normal; text-transform: none; color: var(--gold); }
  .opening { margin: 0 0 6px; }
  .closing { margin: 6px 0 0; }
  .closing .meta { margin: 0; font-size: 12px; color: #888; }
  .opening .meta { margin: 0; font-size: 12px; color: #888; }
  h2 { font-size: 18px; margin-top: 28px; }
  h3 { font-size: 15px; color: #aaa; margin: 20px 0 8px; }
  /* The tabs stay under the top bar (and the event day's banner) while the line scrolls beneath them (so you always know which
     way you are looking), and leave with the line: .route is their sticky range. The flash rides under them, in view of
     the card that was just edited. */
  .sticky { position: sticky; top: var(--sticky-top, var(--top-bar, 0px)); z-index: 5; background: #111; }
  .tabs { display: flex; gap: 6px; margin: 0; padding: 6px 0 10px; }
  .tab { flex: 1; margin: 0; padding: 8px; min-height: 44px; font-size: 14px; font-weight: 600; background: transparent; color: #aaa; border: 1px solid #444; border-radius: 10px; }
  .tab[aria-selected='true'] { background: #2a2a2a; color: #fff; border-color: #777; }
  /* The station name sits at circle height beside the line; cards start below it on both sides.
     Both names are always there (the row keeps its height); only the focused side's shows. */
  .rowhead { height: 36px; }
  /* The going side's name hugs the line; everything under it reads left to right. */
  .rowhead.left { text-align: right; }
  .name { display: inline-block; padding: 14px 6px 0; font-size: 13px; color: #888; line-height: 1.3; white-space: nowrap; }
  :global([data-focused='left']) .name.right, :global([data-focused='right']) .name.left { visibility: hidden; }
  /* Both sides in full (LineMap's wide container): the name sits once, left of the line. */
  @container (min-width: 640px) {
    :global([data-focused]) .name.left { visibility: visible; }
    :global([data-focused]) .name.right { visibility: hidden; }
  }
  .name.terminal { font-size: 15px; font-weight: 800; color: #eee; }
  .name.off { color: #666; }
  .name small { font-size: 11px; }
  .list { max-width: 320px; }
  a.button { display: block; text-align: center; background: #ffb400; color: #111; font-weight: 700; padding: 14px; border-radius: 10px; text-decoration: none; margin-top: 20px; min-height: 48px; }
</style>
