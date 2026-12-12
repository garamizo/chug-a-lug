<script lang="ts">
  // Editing the stops. A draft is written as it is edited; The Route on the day is staged and saved
  // in one go, so the crew never sees a half-finished change.
  import { tick, untrack } from 'svelte';
  import { clientClock } from '$lib/sim/clock.svelte';
  import { goto, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { auth } from '$lib/pb';
  import { isMuted } from '$lib/roles';
  import { failText } from '$lib/routeTitle';
  import { api } from '$lib/api';
  import { copy } from '$lib/labels';
  import { canDelete, canEditSettings, canEditStops } from '$lib/permissions';
  import { draftFrom, loadDraft, watchDraft, type Draft } from '$lib/draft';
  import { deleteRoute } from '$lib/planList';
  import { cloneRoute } from '$lib/cloneRoute';
  import { liveDay } from '$lib/live/day.svelte';
  import { recordActions, type PlanActions, type StationIntent, type StationResult } from '$lib/planActions';
  import { addStopIntent, applyStationIntent, commitPayload, newRecordId, restoreParked, setTitle, stagePlan, type StagedPlan, type StagedStop } from '$lib/live/staged';
  import { insertionIndex, plannerStations } from '$lib/lineMap';
  import { bulletinKind, bulletinText, planDiff, type BulletinKind, type PlanSnapshot } from '$lib/live/diff';
  import { previewPlan } from '$lib/live/preview';
  import { cohesionBlockers, savedPosition } from '$lib/live/cohesion';
  import { isEventDay } from '$lib/live/planClock';
  import { stationGroups } from '$lib/dwell';
  import { localToUtc, parseHm } from '$lib/time';
  import { stopPhotos } from '$lib/photo';
  import ItineraryView from '$lib/components/ItineraryView.svelte';
  import BulletinSheet from '$lib/components/BulletinSheet.svelte';
  import StopSheet from '$lib/components/StopSheet.svelte';
  import { openStop } from '$lib/nav';
  import type { DwellChoice, Leg, Line, Stop } from '$lib/types';
  import IconLink from '$lib/components/IconLink.svelte';
  import IconButton from '$lib/components/IconButton.svelte';

  let { data } = $props();
  let view = $state<{ announce: (result: StationResult) => void } | undefined>();
  let draft = $state<Draft | null>(null);
  let error = $state('');
  let adding = $state(false);
  // A venue back from the add screen whose place on the line could not be worked out: held for a retry.
  let failedAdd = $state<Omit<StagedStop, 'id' | 'order' | 'isNew'> | null>(null);
  let saveError = $state('');
  let plan = $state<StagedPlan | null>(null);
  // The plan as it stood when the editor opened: what the Bulletin is diffed against (Task 14), and
  // what has to survive the trip to the venue picker along with the staged change itself.
  let before = $state<PlanSnapshot | null>(null);
  let previewRevision = $state<number | undefined>();
  let previewLegs = $state<Leg[]>([]);
  // The planner's trains out of each station, from the same preview (staged) or a draft-only one.
  let previewChoices = $state<Record<string, DwellChoice[]>>({});
  let draftChoices = $state<Record<string, DwellChoice[]>>({});
  // Wait for an in-flight preview, but treat a failed check as a warning: the server validates Save.
  let previewPending = $state(false);
  let previewFailed = $state(false);
  let saving = $state(false);
  // The Bulletin drafted from `before` vs. the staged plan, waiting on the sheet: sent as-is,
  // edited, or skipped. Its id is minted once here so a retried save cannot post it twice.
  let pending = $state<{ id: string; text: string; kind: BulletinKind } | null>(null);
  // The name box renames on blur, asynchronously (a title-check round trip). Save and Clone both
  // read the staged/record title, so both have to wait for that check to land before they act on
  // it — otherwise a slow "taken" answer can lose a rename silently (Save commits the old name)
  // or Clone can copy the old name (see `askToTell` and `clone`). One tracker covers both: on The
  // Favorite Route before its day Save (`live`) and Clone (`!liveDay.isEventDay`) show together,
  // and each awaits the same in-flight rename, so neither acts on a title the other has not seen.
  // `renamedTitle` is the last title a tracked rename actually committed (on the live editor, the
  // staged one), so Clone need not wait on `draft`'s realtime reload to see it.
  let renaming = $state<Promise<void> | null>(null);
  let renamedTitle = $state<string | null>(null);
  // `renaming` only covers the check while it is in flight — `trackRename`'s `finally` clears it
  // the moment the promise settles, success or refusal. A refused rename's error stays under the
  // box (`ItineraryView`'s `titleError`) long after that, so Save has to track the refusal
  // separately or a click landing after the error has already shown (not racing it) would find
  // `renaming` already null and sail through, publishing the stale staged title. Cleared on a
  // successful rename, or when the box tells us (via `renameCancelled`) that the Conductor backed
  // out of it — Escape, or a blur back to an empty/unchanged value.
  let renameRefused = $state(false);
  function trackRename(rename: (title: string) => Promise<void>): (title: string) => Promise<void> {
    return (title) => {
      const p = rename(title).then(() => { renamedTitle = title; });
      renaming = p;
      // A second observer of `p`, only to clear the tracker — its own rejection is not left
      // unhandled; the original `p` (returned below) still carries it for whoever awaits that.
      void p.catch(() => {}).finally(() => { if (renaming === p) renaming = null; });
      return p;
    };
  }
  /** The draft (non-live) screen's rename goes straight through `recordActions`; wrap it the same
   *  way so `clone()` can wait on it too. */
  function withTrackedRename(actions: PlanActions): PlanActions {
    return actions.rename ? { ...actions, rename: trackRename(actions.rename) } : actions;
  }

  const snapshot = (p: StagedPlan, legs: Leg[], picked: string[]): PlanSnapshot => ({
    stops: p.stops.map((s) => ({ id: s.id, name: s.name, order: s.order, station_name: s.station_name, station_id: s.station_id, dwell_min: s.dwell_min })),
    legs: legs.map((l) => ({ from_stop: l.from_stop, to_stop: l.to_stop, depart_at: l.depart_at })),
    picked
  });

  const live = $derived(!!draft && draft.itinerary.status === 'locked');
  // The sheet reads Stop records; a staged stop that is not saved yet borrows what it has.
  const sheetStops = $derived(!draft ? [] : live && plan
    ? plan.stops.map((s) => ({ ...(draft!.stops.find((d) => d.id === s.id) ?? {}), ...s }) as unknown as Stop)
    : draft.stops);
  const muted = $derived(isMuted($auth.user, liveDay.roster));
  // A muted builder is sent back to the read-only view: every control here writes.
  const editable = $derived(!!draft && !muted && canEditStops(draft.itinerary, $auth.user));
  const canManage = $derived(!!draft && canEditSettings(draft.itinerary, $auth.user));

  // Realtime reloads overlap; only the newest read may land, or an older one that started before the
  // recompute finished writing legs can overwrite a newer one (the run home is written last).
  let loadSeq = 0;
  async function load(first?: Promise<Draft>) {
    const seq = ++loadSeq;
    const routeId = data.id;
    // A newer read (or a different route) has taken over: this one must not touch the screen.
    const superseded = () => seq !== loadSeq || routeId !== data.id;
    try {
      const loaded = await (first ?? loadDraft(routeId, { fresh: true }));
      if (superseded()) return;
      if (error === copy.loadError) error = '';
      draft = loaded;
      // On The Route the staged plan is built once: from a plan parked before the add screen if
      // there is one, otherwise from the records. Later realtime reloads must not clobber an edit
      // in progress.
      if (draft.itinerary.status === 'locked' && !plan) {
        const parked = readParked(loaded.legs);
        if (parked) { plan = parked.plan; before = parked.before; }
        else {
          plan = { ...stagePlan(loaded.stops), revision: loaded.itinerary.plan_revision ?? '' };
          before = snapshot(plan, loaded.legs, []);
        }
      }
    } catch {
      // A late failure of an older read must not show an error over a newer read that landed.
      if (!superseded()) error = copy.loadError;
    }
  }

  const PARK_KEY = $derived(`chugalug.stagedPlan:${data.id}`);
  const PARK_MAX_AGE_MS = 60 * 60 * 1000;

  /**
   * Park the whole staged change right before leaving for the venue picker, and only then — not on
   * every edit. The picker round trip is the one navigation this component cannot survive on its
   * own, so parking is scoped exactly to it: nothing else should ever read this key back, or a plan
   * abandoned here (backed out of without saving, or made stale by someone else's edit) would keep
   * resurrecting itself on a later, unrelated visit — including after a 409 stale, where the
   * Conductor's only instruction is "reload and make the change again" and a resurrected plan would
   * just reproduce the same conflict forever.
   */
  function park() {
    if (!plan || !before) return;
    try { sessionStorage.setItem(PARK_KEY, JSON.stringify({ plan, before, parkedAt: Date.now() })); } catch { /* private mode */ }
  }
  /** Consumes the parked copy if there is one fresh enough to trust; an older one is discarded. */
  function readParked(savedLegs: Leg[]): { plan: StagedPlan; before: PlanSnapshot } | null {
    try {
      const raw = sessionStorage.getItem(PARK_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(PARK_KEY);
      return restoreParked(raw, savedLegs.map((l) => ({ from_stop: l.from_stop, to_stop: l.to_stop, depart_at: l.depart_at })), Date.now(), PARK_MAX_AGE_MS);
    } catch { return null; }
  }
  function clearParked() {
    try { sessionStorage.removeItem(PARK_KEY); } catch { /* private mode */ }
  }

  // Arriving from Clone: the name box opens selected once; drop the flag so a reload does not. Read
  // per route, not per component: cloning from this editor reuses it for the new route's editor.
  let selectTitle = $state(false);
  $effect(() => {
    void data.id;
    untrack(() => {
      selectTitle = page.url.searchParams.get('named') === '1';
      // Dev builds throw here on a cold load, before the router starts; the flag then just stays.
      if (selectTitle) try { replaceState(page.url.pathname, {}); } catch { /* router not started */ }
    });
  });

  $effect(() => {
    draft = null; adding = false; failedAdd = null; error = ''; saveError = ''; plan = null; before = null; previewLegs = []; previewChoices = {}; draftChoices = {};
    renaming = null; renamedTitle = null; renameRefused = false; saveQueued = false;
    void load(draftFrom(data.early, data.id, { fresh: true }));
    // A staged edit must not be clobbered by the realtime reload, so on The Route only the first
    // load builds the plan (see `load`); the watcher keeps the draft path live as before.
    return watchDraft(data.id, () => void load());
  });

  // Re-plan whenever the staged plan changes, and once a minute so a plan that has quietly become
  // unrideable stops being savable. `previewLegs` is cleared the moment `plan` changes (not left
  // holding the previous plan's legs until the new response lands): `blockers` reads legs to find
  // an impossible one, and a removed stop's leg is simply absent from a stale list, so a stale
  // list under-reports blockers rather than over-reporting them. Every in-flight check gates Save.
  // Periodic checks keep the last good legs; a failure warns and leaves validation to the server.
  $effect(() => {
    const current = plan;
    const revision = clientClock.revision;
    previewRevision = undefined;
    previewLegs = [];
    previewChoices = {};
    if (!current || !draft) { previewPending = false; previewFailed = false; return; }
    let alive = true;
    let first = true;
    let request = 0;
    const run = () => {
      const id = ++request;
      previewPending = true;
      void previewPlan(current, data.id)
        .then((result) => { if (!alive || id !== request) return; if (clientClock.enabled && (revision !== clientClock.revision || result.clockRevision !== revision)) throw new Error(copy.simClockConflict); previewLegs = result.legs; previewChoices = result.choices; previewRevision = result.clockRevision; previewFailed = false; })
        .catch(() => { if (!alive || id !== request) return; previewFailed = true; if (first) { previewLegs = []; previewChoices = {}; } })
        .finally(() => { if (!alive || id !== request) return; previewPending = false; first = false; });
    };
    run();
    const timer = setInterval(run, 60_000);
    return () => { alive = false; clearInterval(timer); };
  });

  // A draft keeps rendering its own legs; it previews only for the trains each station can pick.
  // Debounced, and only the newest answer lands.
  let draftPreview = 0;
  $effect(() => {
    const d = draft;
    const seq = ++draftPreview;
    if (!d || live || !d.stops.length) { draftChoices = {}; return; }
    const timer = setTimeout(() => {
      previewPlan(stagePlan(d.stops), d.itinerary.id)
        .then((r) => { if (seq === draftPreview) draftChoices = r.choices; })
        .catch(() => { if (seq === draftPreview) draftChoices = {}; });
    }, 300);
    return () => clearTimeout(timer);
  });

  // Behind the crew comes from this route's own saved stops and legs on the shared clock, never from
  // `liveDay`, which follows the current route and may be another itinerary.
  const blockers = $derived(plan && draft
    ? cohesionBlockers({
        stops: plan.stops.map((s) => ({ id: s.id, order: s.order, name: s.name })),
        legs: previewLegs.map((l) => ({ fromStopId: l.from_stop, toStopId: l.to_stop, kind: l.kind, reason: l.reason })),
        position: savedPosition(
          { stops: draft.stops, legs: draft.legs, startAt: localToUtc(draft.itinerary.event_date, parseHm(draft.itinerary.start_time)) },
          plan.stops.map((s) => s.id), liveDay.realNow, isEventDay(draft.itinerary.event_date, liveDay.realNow)
        ),
        lastStationIds: (stationGroups(plan.stops).at(-1) ?? []).map((s) => s.id),
        homeName: draft.itinerary.start_station_name || draft.itinerary.start_station
      })
    : []);

  /** A station edit applied to the staged plan at once; a refused one leaves the plan as it was. */
  function stageStation(intent: StationIntent): StationResult {
    // Nothing to stage into yet (the editor renders no controls before the plan exists): not done.
    if (!plan || !draft) return { ok: false, message: copy.genericError };
    const { plan: next, result } = applyStationIntent(plan, intent, { startStation: draft.itinerary.start_station });
    plan = next;
    return result;
  }

  const stagedActions: PlanActions = {
    // No `setStartTime`: The Route's start time is fixed once the crew is riding it, and
    // `ItineraryView` only renders that control when `actions.setStartTime` is present.
    applyStation: async (intent) => stageStation(intent),
    move: (stopId, dir) => { const r = stageStation({ kind: 'move', stopId, dir }); if (!r.ok) error = r.message; },
    remove: (stopId) => { const r = stageStation({ kind: 'remove', stopId }); if (!r.ok) error = r.message; },
    add: (stationId, side) => {
      if (adding || failedAdd) return;
      // A rename in flight from the name box (its blur can land right before this click) has to
      // land before the plan is parked, or a slow "ok" answer only updates the departed editor's
      // state — see `renaming`'s comment. A refused rename leaves its error under the box and the
      // Conductor on this screen instead of the venue picker.
      void (async () => {
        if (renaming) { try { await renaming; } catch { return; } }
        park();
        await goto(`/plan/${data.id}/add?station=${encodeURIComponent(stationId)}&side=${side}&staged=1`);
      })();
    },
    // Staged like the rest, but checked now so "taken" shows on blur, not at Save. Tracked so Save
    // can wait for it: see `renaming` above. `renameRefused` outlives `renaming` itself, so Save
    // stays blocked even once the tracker has cleared.
    rename: trackRename(async (title) => {
      // A fresh attempt supersedes whatever an earlier one left behind — cleared up front, not
      // just on success, so a retry starting is enough to let Save consider trying again once
      // this one settles (`renaming` alone keeps it disabled meanwhile).
      renameRefused = false;
      try {
        try { await api(`/api/plan/title-check?title=${encodeURIComponent(title)}&route=${data.id}`); }
        catch (err) { throw err instanceof TypeError ? new Error(copy.noSignal) : err; }
        if (plan) plan = setTitle(plan, title);
      } catch (err) {
        renameRefused = true;
        throw err;
      }
    }),
    // The box reverted the in-progress rename (Escape, or a blur back to the unchanged/empty
    // value) without committing it: any refusal it was showing no longer applies.
    renameCancelled: () => { renameRefused = false; }
  };

  // A venue picked on the add screen comes back through sessionStorage and slots into the staged
  // plan — not the database's — using the same rule the planner uses: going stops top to bottom,
  // then return stops bottom to top.
  $effect(() => {
    if (!plan || !draft) return;
    const key = `chugalug.stagedAdd:${data.id}`;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(key); if (raw) sessionStorage.removeItem(key); } catch { return; }
    if (!raw) return;
    let stop: Omit<StagedStop, 'id' | 'order' | 'isNew'>;
    try { stop = JSON.parse(raw); } catch { return; }
    untrack(() => placeAddition(stop));
  });

  // Without the station list the stop's place on the line is unknown, so it is held (Save waits)
  // rather than appended after the return stops.
  function placeAddition(stop: Omit<StagedStop, 'id' | 'order' | 'isNew'>) {
    if (!draft) return;
    const routeId = data.id;
    adding = true; failedAdd = null;
    const opts = { startStation: draft.itinerary.start_station };
    void api<{ lines: Line[] }>(`/api/metra/stations?date=${encodeURIComponent(draft.itinerary.event_date)}`)
      .then((response) => {
        if (!plan || data.id !== routeId) return;
        const at = insertionIndex(plannerStations(response.lines), plan.stops, stop.station_id, stop.direction === 'back' ? 'back' : 'out');
        const { plan: next, result } = addStopIntent(plan, stop, at, opts);
        plan = next;
        void tick().then(() => view?.announce(result));
      })
      .catch(() => { if (data.id === routeId) failedAdd = stop; })
      .finally(() => { if (data.id === routeId) adding = false; });
  }

  /** The Save button: drafts the Bulletin from what actually changed and opens the sheet. The
   *  commit itself waits for the sheet's answer (sent, edited, or skipped) in `commit()`. */
  let saveQueued = $state(false);
  $effect(() => {
    if (!saveQueued || renaming) return;
    if (renameRefused) { saveQueued = false; return; }
    if (previewPending) return;
    saveQueued = false;
    void askToTell();
  });
  const simBlocked = $derived(clientClock.enabled && (!clientClock.synchronized || previewRevision !== clientClock.revision || previewFailed));
  async function askToTell() {
    // A rename in flight from the name box has to land — one way or the other — before Save reads
    // the title: waiting here (not just disabling the button) covers the blur-then-click race even
    // if the disabled attribute hasn't painted yet. A refused rename leaves its error under the
    // box; Save must not paper over it by committing and navigating away.
    // The button is only aria-disabled while a rename is in flight, not `disabled`: mousedown on it is what blurs the
    // box and starts the check, and a browser sends no click to a button that went disabled
    // between mousedown and mouseup. So the click lands here with the check still out; Save is
    // queued and runs (below) once the check has settled and the plan's fresh preview is back.
    // The same goes for the re-plan a staged title triggers: it can start between mousedown and
    // mouseup, so "waiting on a preview" is aria-disabled too and a click during it is queued.
    if (renaming || previewPending) { saveQueued = true; return; }
    // A rename refused earlier, whose error is still showing under the box, is not covered by
    // `renaming` any more (it cleared once the check settled) — see `renameRefused`'s comment.
    if (renameRefused) return;
    if (!plan || !before || blockers.length || adding || failedAdd || simBlocked || saving || pending) return;
    const changes = planDiff(before, snapshot(plan, previewLegs, plan.picked));
    // The id is minted here, once, so a retried save cannot post the same Bulletin twice.
    pending = { id: newRecordId(), text: bulletinText(changes), kind: bulletinKind(changes) };
  }

  // The wording each Bulletin id was first sent with: a retry that finds its Save already landed
  // published that wording, not any edit made since.
  const firstSent = new Map<string, string>();
  async function commit(bulletin: { id: string; kind: BulletinKind; body: string } | null) {
    if (!plan) return;
    pending = null; saving = true; saveError = '';
    if (bulletin && !firstSent.has(bulletin.id)) firstSent.set(bulletin.id, bulletin.body);
    try {
      await clientClock.ready();
      if (clientClock.enabled && (previewPending || previewFailed || previewRevision !== clientClock.revision)) throw new Error(copy.simClockConflict);
      const res = await api<{ ok: boolean; impossible: number; already?: boolean }>('/api/plan/commit', {
        method: 'POST', json: { ...commitPayload(plan, data.id), bulletin, ...(clientClock.enabled ? { clockRevision: previewRevision } : {}) }
      });
      // The write landed either way: a leftover park from an abandoned trip to the picker has no
      // reason to survive a save that superseded it.
      clearParked();
      // A retry of a Save that had landed: whatever was edited in the Bulletin since did not go out.
      if (res.already && bulletin && firstSent.get(bulletin.id) !== bulletin.body) {
        saveError = copy.savedEarlier;
        return;
      }
      if (res.impossible > 0) {
        // Saved, but a later leg has no train: stay on the editor so the Conductor can fix it and
        // save again, rather than navigating away as though this were a plain success.
        saveError = copy.savedButBroken;
        return;
      }
      await goto(liveDay.isEventDay ? '/route' : `/plan/${data.id}`);
    } catch (err) {
      saveError = err instanceof TypeError ? copy.noSignal : (err as Error).message || copy.saveFailed;
      // The server may have posted this already, even if its response never reached us.
      // Reopen the edited Bulletin under the same id so retrying cannot announce it twice.
      if (bulletin) pending = { id: bulletin.id, kind: bulletin.kind, text: bulletin.body };
    } finally {
      saving = false;
    }
  }

  $effect(() => { if (draft && !editable) void goto(`/plan/${draft.itinerary.id}`, { replaceState: true }); });

  // The Conductor's staged live editor never deletes mid-edit — that path is the view page's
  // `delete-route`, which always lands on `/plan` afterward, not this editor.
  const mayDelete = $derived(!!draft && canDelete(draft.itinerary, $auth.user) && !live);
  let cloning = $state(false);
  async function clone() {
    if (!draft) return;
    cloning = true; error = '';
    try {
      // Clicking Clone blurs the name box, which can start a rename; wait for it so the clone is
      // named after the title the Conductor actually landed on, not the one still on screen when
      // the click happened. A refused rename leaves its error under the box and the draft's own
      // title unchanged — either way `renamedTitle`/`draft.itinerary.title` is the right name.
      if (renaming) { try { await renaming; } catch { /* left visible in the title box */ } }
      const title = renamedTitle ?? draft.itinerary.title;
      const id = await cloneRoute({ id: draft.itinerary.id, title });
      await goto(`/plan/${id}/edit?named=1`);
    }
    catch (err) { error = failText(err); }
    finally { cloning = false; }
  }

  async function removeRoute() {
    if (!draft) return;
    error = '';
    try { if (await deleteRoute(draft.itinerary, liveDay.itinerary?.id ?? null, liveDay.today)) await goto('/plan'); }
    catch (err) { error = (err as Error).message || copy.genericError; }
  }
</script>

<nav class="bar">
  <!-- On the event day the planner is closed (`plan/+layout.svelte`): the editor goes back to The Route. -->
  {#if draft}<IconLink href={liveDay.isEventDay ? '/route' : `/plan/${draft.itinerary.id}`} icon="back" label={copy.doneEditing} testid="done-editing" />{:else}<IconLink href={liveDay.isEventDay ? '/route' : '/plan'} icon="back" label={copy.backToPlanner} />{/if}
  <span class="sp"></span>
  {#if draft && $auth.user && !liveDay.isEventDay}<IconButton icon="copy" label={copy.cloneRoute} onclick={() => void clone()} disabled={cloning || muted} testid="clone-route" />{/if}
  {#if mayDelete}<IconButton icon="delete" tone="danger" label={copy.deleteRoute} onclick={() => void removeRoute()} testid="delete-route" />{/if}
</nav>
{#if error}<p class="error" role="alert">{error}</p>{/if}

{#if draft && editable}
  {#if live}
    <p class="warning" data-testid="live-route-warning">{copy.liveRouteWarning}</p>
  {/if}
  {#if live && !plan}
    <!-- `draft` (and so `live`) is set the moment the itinerary loads, but the staged plan needs a
         second step (staging it from the loaded records) before it exists. Rendering the staged controls
         any earlier would wire "Remove" to a `plan` that is still null, so the click's
         `if (plan) ...` guard would silently discard the very first tap. -->
    <p>{copy.working}</p>
  {:else}
    <ItineraryView bind:this={view}
      itinerary={live && plan?.title !== undefined ? { ...draft.itinerary, title: plan.title } : draft.itinerary}
      stops={live && plan ? plan.stops : draft.stops}
      photos={live && plan ? stopPhotos(draft.stops) : undefined}
      legs={live ? previewLegs : draft.legs}
      choices={live ? previewChoices : draftChoices}
      {editable} {canManage} {selectTitle}
      actions={live ? stagedActions : withTrackedRename(recordActions(draft.itinerary.id, (m) => (error = m)))}
      onerror={(m) => (error = m)} onopenstop={openStop} />
    <!-- Over the editor, not away from it: the staged plan lives in this component. Edit details
         leaves the page, so only a draft (written as it goes) offers it. -->
    <StopSheet stops={sheetStops} media={[]} eventDate={draft.itinerary.event_date} itineraryId={draft.itinerary.id}
      isAdmin={editable} detailsLink={!live} detailsFrom="edit" />

    {#if live}
      <div class="savebar">
        {#if saveError}<p class="error" role="alert">{saveError}</p>{/if}
        {#if previewPending}
          <p data-testid="preview-status">{copy.checkingRoute}</p>
        {:else if previewFailed}
          <p data-testid="preview-status" class="error">{copy.checkFailed}</p>
        {/if}
        {#if blockers.length}
          <ul class="blockers" data-testid="save-blockers">
            {#each blockers as blocker (blocker.message)}<li>{blocker.message}</li>{/each}
          </ul>
        {/if}
        {#if failedAdd}
          <p class="error" role="alert" data-testid="add-failed">{copy.addStopFailed}
            <button type="button" class="link" onclick={() => failedAdd && placeAddition(failedAdd)} data-testid="add-retry">{copy.addStopRetry}</button>
            <button type="button" class="link" onclick={() => (failedAdd = null)} data-testid="add-drop">{copy.addStopDrop}</button>
          </p>
        {/if}
        <button type="button" onclick={() => void askToTell()} disabled={!!blockers.length || adding || !!failedAdd || simBlocked || saving || !!pending || renameRefused}
          aria-disabled={renaming || previewPending ? 'true' : undefined} data-testid="save-plan">
          {saving ? copy.saving : copy.savePlan}
        </button>
      </div>
      {#if pending}
        <BulletinSheet text={pending.text}
          onsend={(body) => commit({ id: pending!.id, kind: pending!.kind, body })}
          onskip={() => commit(null)} />
      {/if}
    {/if}
  {/if}
{/if}

<style>
  .bar { display: flex; gap: 8px; align-items: center; margin: 4px 0 8px; }
  .sp { flex: 1; }
  .warning { border: 1px solid #c0261c; border-left-width: 5px; border-radius: 10px; padding: 12px 14px; color: #ffd9d6; background: rgba(192,38,28,.12); }
  .savebar { position: sticky; bottom: 0; padding: 12px 0 20px; background: linear-gradient(to top, #111 70%, transparent); }
  .blockers { margin: 0 0 10px; padding-left: 20px; color: #ffb4ae; font-size: 14px; line-height: 1.5; }
</style>
