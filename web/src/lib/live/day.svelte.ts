// The live day, owned by the app layout and read by every screen: one poller, one set of
// subscriptions, one answer to "where are we". Event time drives the board; mirror age uses wall time.
import { clientClock } from '$lib/sim/clock.svelte';
import { untrack } from 'svelte';
import { pb, subscribe } from '$lib/pb';
import { copy } from '$lib/labels';
import { fmtTime, dayBounds, localToUtc, parseHm, todayInTz } from '$lib/time';
import { clearMirror, mirrorPayload, readMirror, saveMirror, scopeMirror } from '$lib/offline';
import { api } from '$lib/api';
import { stationGroups } from '$lib/dwell';
import { closingKey, type ClosingScope } from './closing';
import { currentStop, type Current } from './current';
import { closingPassed } from './closingTime';
import { boardingJourney, pickTrip, plannedTrain, rideHome, type Boarding, type RideHome } from './board';
import { fetchAlerts, fetchDay, fetchNext, fetchStatus } from './feed';
import { isEventDay as onEventDate } from './planClock';
import { resolveCurrentRoute } from './route';
import { ROSTER_FIELDS, riderFilter, ridersOnly } from '$lib/roles';
import { spikes, type SpikeEvent } from './spikes';
import { celebrationWithPasses, countingMutes, forfeited, latestCutoffs, mutePasses, type MuteResult } from './mutes';
import type { Alert, Broadcast, BroadcastAck, ChatMessage, ClosingSnapshot, DrinkEntry, FeedMode, Itinerary, Leg, Media, NextTrip, Reaction, Stop, UserRecord } from '$lib/types';

export type SnapshotState = 'idle' | 'loading' | 'not_yet' | 'error' | 'ready';
type SealReply = { status: 'not_yet' | 'sealed' | 'no_route'; snapshot?: ClosingSnapshot };
/** The poller asks the server for the sealed night at most this often (wall time) until it has it. */
const SNAPSHOT_RETRY_MS = 30_000;

export class LiveDay {
  itinerary = $state<Itinerary | null>(null);
  stops = $state<Stop[]>([]);
  legs = $state<Leg[]>([]);
  fromMirror = $state(false);
  /** The current route has been read (or remembered from the mirror): `itinerary` is an answer, not a blank. */
  routeKnown = $state(false);
  /** A route read failed with no mirror to fall back on, and none has answered since. Not cleared
   *  when a retry starts: the planner fails open on it and must not blink back to a spinner. */
  routeFailed = $state(false);
  mirrorSavedAt = $state<string | null>(null);
  trips = $state<NextTrip[]>([]);
  alerts = $state<Alert[]>([]);
  bulletins = $state<Broadcast[]>([]);
  ackedIds = $state<string[]>([]);
  /** Got it taps still being saved: hidden now, so a reload racing the save cannot bring one back. */
  acking = $state<string[]>([]);
  /** Everything everyone did on this route today, trainspotters included: the chat reads it. */
  feed = $state<{ drinks: DrinkEntry[]; media: Media[]; messages: ChatMessage[]; reactions: Reaction[] }>({ drinks: [], media: [], messages: [], reactions: [] });
  /** Everyone's role (id, name, role, is_admin), read with the feed. Memory only: there is no feed mirror. */
  roster = $state<UserRecord[]>([]);
  /** The request number of the last feed read whose roster answered: celebrations wait for one. */
  rosterOk = $state(0);
  /**
   * The feed as the night's aggregates count it: riders' drinks, photos and messages only, for Spikes,
   * milestones and the Tab's crew count. Cheers stay unfiltered.
   */
  riderFeed = $derived.by(() => {
    const { drinks, media, messages, reactions } = this.riderRows;
    const cut = latestCutoffs(countingMutes(this.roster, this.today, this.closedAt));
    return { drinks: forfeited(drinks, cut), media: forfeited(media, cut), messages: forfeited(messages, cut), reactions };
  });
  /** `riderFeed` before the mute forfeit: the role-only riders' rows. */
  riderRows = $derived.by(() => {
    const isRider = riderFilter(this.roster), { drinks, media, messages, reactions } = this.feed;
    return { drinks: ridersOnly(drinks, isRider), media: ridersOnly(media, isRider), messages: ridersOnly(messages, isRider), reactions };
  });
  feedError = $state(false);
  // One flag, one owner: Live's 📣 action sets this, and the `(app)` layout — the only place
  // with a route to post to — reads it to render the compose sheet. No prop drilling through a layout that has nothing else to do with a Bulletin.
  composing = $state(false);
  mode = $state<FeedMode>('schedule_only');
  rtFetchedAt = $state<string | null>(null);
  /** The client clock (`clientClock.eventNow()`): real time, or the harness's simulated time. */
  realNow = $state(new Date());
  /** The board's clock: the event clock itself. */
  get now(): Date { return this.realNow; }
  wallNow = $state(new Date());
  /** Server clock minus this phone's clock, from the last `/api/day`. Null until the server answers. */
  serverOffset = $state<number | null>(null);
  get clockKnown() { return !clientClock.enabled || !!clientClock.sample; }
  /** The server's clock, counted on this phone's: the clock every activity row is stamped with. */
  get serverNow(): Date {
    return this.serverOffset === null ? this.realNow : new Date(this.realNow.getTime() + this.serverOffset);
  }
  /**
   * The server's Chicago day, counted on this phone's clock so midnight is caught offline too.
   * Derived, so a clock tick that leaves the date alone wakes nothing that reads it.
   */
  today = $derived(todayInTz(this.serverNow));

  get startAt(): Date {
    return this.itinerary ? localToUtc(this.itinerary.event_date, parseHm(this.itinerary.start_time)) : new Date();
  }
  get hasRoute(): boolean { return this.clockKnown && !!this.itinerary; }
  get isEventDay(): boolean { return this.hasRoute && onEventDate(this.itinerary!.event_date, this.realNow); }
  /** A route on another day: its live day is idle. Realtime alerts belong to today's trains, so it shows none. */
  private get offDay(): boolean { return this.hasRoute && !this.isEventDay; }
  syncNow() { this.realNow = clientClock.eventNow() ?? this.realNow; }
  /** Off the event day the live day is idle: no position, so no board, Closing Time or trains. */
  get here(): Current | null {
    if (!this.isEventDay) return null;
    return currentStop(this.stops, this.legs, this.now, { startAt: this.startAt });
  }
  /** The stop drinks and Freight are filed under: none before or after the crawl, when the board still shows one. */
  get tabStop() {
    const here = this.here;
    return here?.source === 'clock' ? here.stop : null;
  }
  /**
   * Closing Time on the activity clock: when the train home arrives, as the day's own instants (ISO).
   * Null until the crawl is over, and on routes with no run home (legacy, or an impossible one stored
   * before it carried the last train home); an impossible run home closes at that train's arrival.
   * The arrival itself, an absolute instant from the stored legs: the same on every phone, whatever
   * each one measured as its server offset, so a row near Closing Time counts on all of them or on none.
   * Derived, so a clock tick that leaves Closing Time alone wakes nothing that reads it.
   */
  closedAt = $derived.by((): string | null => {
    const it = this.itinerary;
    if (!this.isEventDay || !it) return null;
    return closingPassed({ eventDate: it.event_date, startTime: it.start_time, stops: this.stops, legs: this.legs, now: this.now });
  });
  /**
   * Tonight's Golden Spikes, worked out once for chat and the celebration (the Crew Board replays its own
   * rows on the same `today` and `closedAt`). Rebuilt only when the feed, stops, day or Closing Time change.
   */
  spikeEvents = $derived<SpikeEvent[]>(spikes({
    drinks: this.riderFeed.drinks, media: this.riderFeed.media, messages: this.riderFeed.messages, stops: this.stops, date: this.today, closedAt: this.closedAt
  }));
  /** Each counting mute and the spikes it passed on, replayed from the riders' rows before any forfeit. */
  mutePassList = $derived<MuteResult[]>(mutePasses({
    drinks: this.riderRows.drinks, media: this.riderRows.media, messages: this.riderRows.messages, stops: this.stops, date: this.today, closedAt: this.closedAt
  }, this.roster));
  /**
   * The spikes a phone may celebrate, passed spikes included: none before the first roster read is accepted.
   * Until then unknown ids count as riders, so a trainspotter could be celebrated (and the real winner's card marked seen).
   * None off the event day: the live day is idle.
   */
  get celebrationSpikes(): SpikeEvent[] {
    return this.rosterOk > 0 && this.isEventDay ? celebrationWithPasses(this.spikeEvents, this.mutePassList) : [];
  }
  /**
   * The night a Closing Time snapshot belongs to: the route, its event date and the simulation run.
   * Null without a route, or before a rehearsal's clock is known.
   */
  get closingScope(): ClosingScope | null {
    if (!this.itinerary || !this.clockKnown) return null;
    return { itinerary: this.itinerary.id, date: this.itinerary.event_date, runId: clientClock.runId ?? null };
  }
  // The sealed night, kept with the scope it was asked for: a route switch or a new run reads as
  // nothing at once, without anyone having to clear it. Raw: a record, never a proxy.
  private night = $state.raw<{ key: string; state: SnapshotState; record: ClosingSnapshot | null }>({ key: '', state: 'idle', record: null });
  private nightKey(): string | null { const scope = this.closingScope; return scope ? closingKey(scope) : null; }
  /** Closing Time's sealed snapshot for the current route's night, once the server has it. */
  get snapshot(): ClosingSnapshot | null {
    return this.night.key === this.nightKey() ? this.night.record : null;
  }
  get snapshotState(): SnapshotState {
    return this.night.key === this.nightKey() ? this.night.state : 'idle';
  }
  private snapshotRead = 0;
  private snapshotAsk: { key: string; at: number; done: Promise<void> | null } | null = null;
  /**
   * Asks the server for the night's snapshot (sealing it if Closing Time has passed and nobody has).
   * One request at a time; a reply for a scope, route or run that has moved on is dropped. Never
   * touches the feed: the snapshot is its own record.
   */
  fetchSnapshot(): Promise<void> {
    const scope = this.closingScope;
    if (!scope) return Promise.resolve();
    const key = closingKey(scope);
    if (this.snapshotState === 'ready') return Promise.resolve();
    if (this.snapshotAsk?.key === key && this.snapshotAsk.done) return this.snapshotAsk.done;
    const request = ++this.snapshotRead;
    this.night = { key, state: 'loading', record: null };
    const done: Promise<void> = this.askSeal(scope, key, request)
      .finally(() => { if (this.snapshotAsk?.done === done) this.snapshotAsk.done = null; });
    this.snapshotAsk = { key, at: Date.now(), done };
    return done;
  }
  private async askSeal(scope: ClosingScope, key: string, request: number): Promise<void> {
    const current = () => request === this.snapshotRead && key === this.nightKey();
    try {
      const reply = await api<SealReply>('/api/closing/seal', { method: 'POST', json: { itinerary: scope.itinerary } });
      if (!current()) return;
      const record = reply.status === 'sealed' ? reply.snapshot : undefined;
      if (record) {
        const ours = record.itinerary === scope.itinerary && record.event_date === scope.date && (record.run_id ?? '') === (scope.runId ?? '');
        this.night = ours ? { key, state: 'ready', record } : { key, state: 'idle', record: null };
      } else this.night = { key, state: reply.status === 'not_yet' ? 'not_yet' : 'error', record: null };
    } catch {
      // Any failure, a rehearsal's clock conflict or a route that moved on included, is an error with
      // Try again. A route that moved on reads as idle anyway once the route read catches up.
      if (current()) this.night = { key, state: 'error', record: null };
    }
  }
  /**
   * The poller's ask: once Closing Time is seen (`over`, the event day's `closedAt` by default) and
   * until the snapshot is in, at once the first time for a night and then every 30 s.
   */
  pollSnapshot(over = this.closedAt !== null) {
    const key = this.nightKey();
    if (!over || !key || this.snapshot) return;
    const ask = this.snapshotAsk;
    if (ask?.key === key && (ask.done || Date.now() - ask.at < SNAPSHOT_RETRY_MS)) return;
    void this.fetchSnapshot();
  }
  /** A seek or a sign-out: drop any reply in flight and ask afresh. The sealed record itself stands. */
  private resetSnapshotAsk(forget = false) {
    this.snapshotRead++;
    this.snapshotAsk = null;
    if (forget) this.night = { key: '', state: 'idle', record: null };
    else if (this.night.state !== 'ready') this.night = { ...this.night, state: 'idle' };
  }
  /** Before the crawl on a route that boards elsewhere: the ride to stop 1 (see `boardingJourney`). */
  get boarding(): Boarding | null {
    return this.isEventDay ? boardingJourney(this.itinerary, this.stops, this.legs, this.here) : null;
  }
  /** At the last stop: waiting for, then riding, the train home (see `rideHome`). */
  get rideHome(): RideHome | null {
    return this.isEventDay ? rideHome(this.itinerary, this.stops, this.legs, this.here, this.now) : null;
  }
  /** Before the crawl, the train the plan starts on; the board counts down to it, not the next one. */
  get plannedTrip(): { tripId: string; dep: string } | null {
    const boarding = this.boarding;
    if (boarding) return boarding.planned;
    const home = this.rideHome;
    if (home) return home.planned;
    const here = this.here;
    return here?.source === 'before' && here.stop ? plannedTrain(this.stops, this.legs, here.stop.station_id) : null;
  }
  get trip(): NextTrip | null {
    if (this.journey?.key !== this.trainKey) return null;
    return pickTrip(this.trips, this.now, this.plannedTrip?.tripId);
  }
  /** The newest Bulletin this browser's user has not acknowledged. */
  get pinnedBulletin(): Broadcast | null {
    return this.bulletins.find((b) => !this.isAcked(b.id)) ?? null;
  }
  isAcked(id: string): boolean {
    return this.ackedIds.includes(id) || this.acking.includes(id);
  }
  /** Hides the Bulletin at once and saves the Got it behind it. False if it had to come back. */
  async ack(broadcastId: string, userId: string): Promise<boolean> {
    const session = this.session;
    if (this.acking.includes(broadcastId)) return true;
    this.acking = [...this.acking, broadcastId];
    try {
      await clientClock.ready();
      if (session !== this.session) return false;
      await pb.collection('broadcast_acks').create({ broadcast: broadcastId, user: userId });
      if (session !== this.session) return false;
      this.ackedIds = [...this.ackedIds, broadcastId];
    } catch { /* the refresh below tells a lost save from one another tab already made */ }
    if (session !== this.session) return false;
    await this.loadBulletins();
    if (session !== this.session) return false;
    this.acking = this.acking.filter((id) => id !== broadcastId);
    return this.ackedIds.includes(broadcastId);
  }
  /** The Tab at the stop the crawl is in. */
  get drinks(): DrinkEntry[] {
    const id = this.here?.stop?.id;
    return id ? this.feed.drinks.filter((d) => d.stop === id) : [];
  }
  /** Freight from the stop the crawl is in, newest first. */
  get media(): Media[] {
    const id = this.here?.stop?.id;
    return id ? this.feed.media.filter((m) => m.stop === id).sort((a, b) => (b.created ?? '').localeCompare(a.created ?? '')) : [];
  }

  // Everything Live shows about activity belongs to one scope: the route id plus the Chicago day.
  // When the scope changes the old rows are wrong at once, whether or not a reload succeeds, so a
  // scope change clears first and reloads second, and every read drops an answer from an earlier scope.
  private scopeKey = $state('');
  /** Scope entries that reloaded everything: a caller about to reload the same things skips it. */
  private scopeReloads = 0;
  private get currentScope() { return `${this.itinerary?.id ?? ''}|${this.today}`; }
  // Dates, not the ISO strings: pb.filter writes a Date in PocketBase's stored datetime form
  // ("2026-09-24 05:00:00.000Z"); a "T" string would compare as text and match nothing that day.
  private window() { const { start, end } = dayBounds(this.today); return { start: new Date(start), end: new Date(end) }; }

  /** Route or day changed: nothing on screen belongs to the new scope, so empty it now. */
  enterScope(reload = true) {
    this.scopeKey = this.currentScope;
    if (reload && this.itinerary) this.scopeReloads++;
    this.feedRead++; this.bulletinRead++; this.trainRead++;
    this.feed = { drinks: [], media: [], messages: [], reactions: [] };
    this.bulletins = []; this.ackedIds = []; this.acking = []; this.trips = []; this.trainKey = '';
    // Off the event day a route shows no alerts, whatever an earlier event-day route or read left behind.
    if (this.offDay) { this.alertRead++; this.alerts = []; }
    if (reload && this.itinerary) {
      void this.loadFeed(); void this.loadBulletins(); void this.loadTrains();
      if (!this.offDay) void this.loadAlerts();
    }
  }
  async checkScope() { if (this.currentScope !== this.scopeKey) this.enterScope(); }

  async loadDay() {
    const sent = this.realNow.getTime();
    try {
      // The round trip is ignored: a second's error does not matter to which day it is.
      this.serverOffset = Date.parse((await fetchDay()).now) - sent;
    } catch { /* offline: keep the last offset; with none yet, `today` is this phone's own date */ }
    await this.checkScope();
  }

  private routeRead = 0;
  private routeRun: string | undefined;
  /** The network half of `loadRoute`: the current route with its stops and legs. Throws offline. */
  private async readRoute(): Promise<{ itinerary: Itinerary; stops: Stop[]; legs: Leg[] } | null> {
    // Workbox also respects no-store: a cached HTTP success must not re-date an old plan.
    const itinerary = await resolveCurrentRoute();
    if (!itinerary) return null;
    // A direct stop edit commits before its legs. Even an intact chain can have stale times
    // or have lost the run home to a cascade. Keep the previous mirror until publication.
    if (itinerary.legs_pending) throw new Error('Route is being replanned');
    const filter = pb.filter('itinerary = {:id}', { id: itinerary.id });
    const [stops, legs] = await Promise.all([
      pb.collection('stops').getFullList<Stop>({ filter, sort: 'order,created,id', expand: 'place', cache: 'no-store' }),
      pb.collection('legs').getFullList<Leg>({ filter, cache: 'no-store' })
    ]);
    if (itinerary.plan_revision !== undefined) {
      const latest = await pb.collection('itineraries').getOne<Itinerary>(itinerary.id, { fields: 'plan_revision,legs_pending,status', cache: 'no-store' });
      if (latest.legs_pending || latest.status !== 'locked' || latest.plan_revision !== itinerary.plan_revision) throw new Error('Route changed during read');
    }
    // A legacy plan may lack its run home. Every consecutive pair still needs a leg.
    if (stops.slice(1).some((stop, i) => !legs.some(l => l.from_stop === stops[i].id && l.to_stop === stop.id))) {
      throw new Error('Incomplete route');
    }
    return { itinerary, stops, legs };
  }

  /** `early` is the read started with the day at start: used only if no other load began since,
   *  for the same simulation run — a newer reload's answer must not be overwritten by it.
   *  `startedAt` is the wall time it was dispatched, before `loadDay()`'s own round trip; using
   *  it (rather than the later moment `loadRoute` picks the read up) keeps the no-route cutoff at
   *  the actual start of the authoritative read, so a mirror saved afterwards is never mistaken
   *  for stale. */
  async loadRoute(early?: { runId: string | undefined; at: number; startedAt: Date; read: Promise<Awaited<ReturnType<LiveDay['readRoute']>>> }) {
    const fresh = !!early && early.at === this.routeRead;
    const request = ++this.routeRead, runId = clientClock.runId;
    if (clientClock.enabled && runId && this.routeRun !== runId) {
      this.itinerary = null; this.stops = []; this.legs = [];
      this.bulletins = []; this.ackedIds = []; this.acking = []; this.feed = { drinks: [], media: [], messages: [], reactions: [] };
      this.fromMirror = false; this.mirrorSavedAt = null; this.routeRun = runId; this.scopeKey = ''; this.routeKnown = false;
      await scopeMirror(runId);
    }
    const usingEarly = fresh && early!.runId === runId;
    try {
      const readStartedAt = usingEarly ? early!.startedAt : new Date();
      const read = await (usingEarly ? early!.read : this.readRoute());
      if (request !== this.routeRead || runId !== clientClock.runId) return;
      if (!read) {
        const had = this.itinerary;
        this.itinerary = null; this.stops = []; this.legs = [];
        this.fromMirror = false; this.mirrorSavedAt = null; this.routeKnown = true; this.routeFailed = false;
        void clearMirror(readStartedAt);
        if (had) this.enterScope();
        return;
      }
      const { itinerary, stops, legs } = read;
      // Keep the raw responses for IndexedDB: reading them back through $state gives proxies,
      // which structured cloning rejects. Publish only after all three reads succeed.
      if (!clientClock.enabled || clientClock.runId) void saveMirror(mirrorPayload(itinerary, stops, legs, new Date(), clientClock.runId));
      const switched = this.itinerary?.id !== itinerary.id;
      this.itinerary = itinerary; this.stops = stops; this.legs = legs;
      this.fromMirror = false; this.mirrorSavedAt = null; this.routeKnown = true; this.routeFailed = false;
      // A different route is a new scope: clear the old route's activity now, then reload it all.
      if (switched) this.enterScope();
    } catch {
      // No signal: the last known plan is better than an empty screen, as long as it says so.
      const mirror = await readMirror();
      if (request !== this.routeRead || runId !== clientClock.runId) return;
      if (!mirror || (clientClock.enabled && clientClock.runId && mirror.runId !== clientClock.runId)) { this.routeFailed = true; throw new Error('offline and no mirror'); }
      const switched = this.itinerary?.id !== mirror.itinerary.id;
      this.itinerary = mirror.itinerary;
      this.stops = mirror.stops;
      this.legs = mirror.legs;
      this.mirrorSavedAt = mirror.savedAt;
      this.fromMirror = true; this.routeKnown = true; this.routeFailed = false;
      if (switched) this.enterScope();
    }
  }

  private bulletinRead = 0;
  async loadBulletins() {
    const request = ++this.bulletinRead, scope = this.scopeKey;
    if (!this.itinerary) { this.bulletins = []; return; }
    try {
      const { start, end } = this.window(), id = this.itinerary.id;
      const [rows, acks] = await Promise.all([
        pb.collection('broadcasts').getFullList<Broadcast>({ filter: pb.filter('itinerary = {:id} && at >= {:start} && at < {:end}', { id, start, end }), sort: '-created', expand: 'created_by' }),
        pb.collection('broadcast_acks').getFullList<BroadcastAck>({ filter: pb.filter('user = {:u} && broadcast.itinerary = {:id} && broadcast.at >= {:start} && broadcast.at < {:end}', { u: pb.authStore.record?.id ?? '', id, start, end }) })
      ]);
      if (request !== this.bulletinRead || scope !== this.scopeKey) return;
      this.bulletins = rows;
      this.ackedIds = acks.map((a) => a.broadcast);
    } catch { /* offline: keep whatever this scope had (a new scope starts empty) */ }
  }

  private feedRead = 0;
  async loadFeed() {
    const request = ++this.feedRead, scope = this.scopeKey;
    const id = this.itinerary?.id;
    if (!id) {
      this.feed = { drinks: [], media: [], messages: [], reactions: [] };
      // No route, but a rider muted while planning drafts must still see it.
      const roster = await pb.collection('users').getFullList<UserRecord>({ fields: ROSTER_FIELDS, cache: 'no-store' }).catch(() => null);
      if (roster && request === this.feedRead && scope === this.scopeKey && !this.itinerary?.id) { this.roster = roster; this.rosterOk = request; }
      return;
    }
    const { start, end } = this.window();
    const byStop = pb.filter('stop.itinerary = {:id} && at >= {:start} && at < {:end}', { id, start, end });
    const byRoute = pb.filter('itinerary = {:id} && at >= {:start} && at < {:end}', { id, start, end });
    // Photos from before or after the crawl have no stop; older rows may predate the route field.
    const mediaByRoute = pb.filter('(itinerary = {:id} || stop.itinerary = {:id}) && at >= {:start} && at < {:end}', { id, start, end });
    // Cheers by the event clock too (stamped by the server), not `created`: a rehearsal's wall time is another day.
    const reactionsToday = pb.filter('itinerary = {:id} && at >= {:start} && at < {:end}', { id, start, end });
    try {
      const [drinks, media, messages, reactions, roster] = await Promise.all([
        pb.collection('drink_entries').getFullList<DrinkEntry>({ filter: byStop, expand: 'user,stop', sort: 'at,action_order,created,id', cache: 'no-store' }),
        pb.collection('media').getFullList<Media>({ filter: mediaByRoute, expand: 'user', sort: 'at,created,id', cache: 'no-store' }),
        pb.collection('chat_messages').getFullList<ChatMessage>({ filter: byRoute, expand: 'user', sort: 'at,created,id', cache: 'no-store' }),
        pb.collection('reactions').getFullList<Reaction>({ filter: reactionsToday, cache: 'no-store' }),
        // The roster rides along but never fails the round: without it the last roster stands.
        pb.collection('users').getFullList<UserRecord>({ fields: ROSTER_FIELDS, cache: 'no-store' }).catch(() => null)
      ]);
      if (request !== this.feedRead || scope !== this.scopeKey || id !== this.itinerary?.id) return;
      this.feed = { drinks, media, messages, reactions };
      this.feedError = false;
      if (roster) { this.roster = roster; this.rosterOk = request; }
    } catch { if (request === this.feedRead && scope === this.scopeKey) this.feedError = true; }
  }

  /** Put a confirmed write into the feed now and discard any read that started before it. */
  upsertDrink(row: DrinkEntry) {
    this.feedRead++;
    this.feed = { ...this.feed, drinks: [...this.feed.drinks.filter((d) => d.id !== row.id), row] };
  }

  /** Take a confirmed delete out of the feed now and discard any read that started before it. */
  dropDrink(id: string) {
    this.feedRead++;
    this.feed = { ...this.feed, drinks: this.feed.drinks.filter((d) => d.id !== id) };
  }

  /** `upsertDrink` for a confirmed photo (a Tab proof lands as both). */
  upsertMedia(row: Media) {
    this.feedRead++;
    this.feed = { ...this.feed, media: [...this.feed.media.filter((m) => m.id !== row.id), row] };
  }

  /** `dropDrink` for a photo: Undo removes a proof's drink and its photo, which share an id. */
  dropMedia(id: string) {
    this.feedRead++;
    this.feed = { ...this.feed, media: this.feed.media.filter((m) => m.id !== id) };
  }

  private trainRead = 0;
  private alertRead = 0;
  private trainKey = $state('');
  private trainFailed = $state(false);
  get journey() {
    const here = this.here, boarding = this.boarding, home = this.rideHome;
    // The train goes to the next *different* station: with several bars at one station the literal
    // next stop is another bar here, and a trip from a station to itself does not exist. Before the
    // crawl on a route that boards elsewhere, it is the ride from the start station to stop 1.
    const from = boarding?.from ?? here?.stop?.station_id;
    // At the last stop nothing is onward: the train goes to the Board at station. That holds with stale
    // or impossible legs too, so the board shows the next trains home rather than "no train left".
    const lastStop = here?.stop && here.source === 'clock' && stationGroups(this.stops).at(-1)!.some((s) => s.id === here.stop!.id);
    const homeStation = lastStop ? this.itinerary?.start_station : undefined;
    const to = home?.to ?? boarding?.to ?? here?.onwardStop?.station_id ?? homeStation;
    if (!from || !to || from === to || !this.itinerary || home?.riding) return null;
    const date = this.itinerary.event_date;
    return { from, to, date, key: JSON.stringify([this.itinerary.id, date, from, to]) };
  }

  get trainNotice(): string {
    const journey = this.journey;
    // No journey: nothing left to ride from here (riding home, home is a walk away, the night is
    // over). Not "no train left", which means a train was wanted and none runs.
    if (!journey) return copy.noTrainNeeded;
    if (this.trainKey !== journey.key) return copy.computing;
    if (!this.trainFailed) return '';
    // Several venues can share one station. A walk to the next venue is not a train departure.
    const onward = this.here?.onwardStop;
    const leg = onward && this.legs.find(l => l.to_stop === onward.id && l.kind === 'train');
    const segment = leg?.segments?.find(s => s.kind === 'train' && s.from === journey.from);
    const saved = this.plannedTrip?.dep ?? (segment?.kind === 'train' ? segment.dep : leg?.depart_at);
    return saved ? `${copy.trainsUnavailable} ${copy.savedDeparture} ${fmtTime(saved)}` : copy.trainsUnavailable;
  }

  async loadTrains() {
    const request = ++this.trainRead, revision = clientClock.revision, scope = this.scopeKey;
    const journey = this.journey;
    if (!journey || this.trainKey !== journey.key) { this.trips = []; this.trainKey = ''; }
    if (!journey) return;
    const { from, to, date, key } = journey;
    const current = () => request === this.trainRead && revision === clientClock.revision && scope === this.scopeKey && key === this.journey?.key;
    try {
      // Ask from just before the planned train, so the three trips returned include it.
      const planned = this.plannedTrip;
      const plannedFrom = planned ? new Date(new Date(planned.dep).getTime() - 60_000) : null;
      const after = plannedFrom && plannedFrom > this.now ? plannedFrom : this.now;
      const res = await fetchNext(from, to, date, after);
      if (!current()) return;
      this.trainKey = key; this.trainFailed = false;
      this.trips = res.trips;
      this.mode = res.mode;
      this.rtFetchedAt = res.fetchedAt;
    } catch { if (current()) { this.trips = []; this.trainFailed = true; this.trainKey = key; } }
  }

  async loadAlerts() {
    const request = ++this.alertRead, revision = clientClock.revision;
    if (this.offDay) { this.alerts = []; return; }
    // The route can turn out to be another day's while this read is in flight.
    try { const res = await fetchAlerts(); if (request === this.alertRead && revision === clientClock.revision) this.alerts = this.offDay ? [] : res.alerts; } catch { if (request === this.alertRead && revision === clientClock.revision) this.alerts = []; }
  }

  /** Starts the pollers and subscriptions. Returns the teardown; safe to call once per layout.
   *  Untracked: the layout calls this inside an `$effect`, and the first sync and loads read the very
   *  state they write (`realNow`, `itinerary`), which would otherwise re-run that effect forever. */
  start(): () => void { return untrack(() => this.begin()); }

  private session = 0;
  private begin(): () => void {
    let stopped = false;
    this.syncNow();
    const revisionRefresh = clientClock.onRevision(() => {
      // A seek: whatever was read is from another moment of the run. A snapshot not yet in is asked again.
      this.resetSnapshotAsk();
      this.syncNow();
      this.feedRead++; this.bulletinRead++;
      this.trainRead++; this.alertRead++; this.trainKey = ''; this.trips = []; this.alerts = [];
      const reloads = this.scopeReloads;
      void this.loadRoute().then(() => {
        if (stopped) return;
        this.pollSnapshot();
        if (this.scopeReloads === reloads) { void this.loadBulletins(); void this.loadTrains(); void this.loadAlerts(); void this.loadFeed(); }
      }).catch(() => {});
    });
    const refreshRoute = () => void this.loadRoute()
      .then(() => { if (stopped) return; this.pollSnapshot(); return this.loadBulletins(); })
      .catch(() => {});
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    // One Save produces many stop/leg events. Reload after the burst settles.
    const queueRefresh = () => {
      if (stopped) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { refreshTimer = undefined; refreshRoute(); }, 750);
    };
    // The day first, so the first route load enters a scope on the server's day.
    // A load that entered a new scope has already asked for everything; a second train request
    // would race the first, and the later answer wins whatever it says.
    // The route is read at the same time — only applied once the day has answered — so the
    // first screen does not wait for two round trips in a row.
    const reloads = this.scopeReloads;
    const early = { runId: clientClock.runId, at: this.routeRead, startedAt: new Date(), read: this.readRoute() };
    early.read.catch(() => {});
    void this.loadDay().then(() => { if (!stopped) return this.loadRoute(early); })
      .then(() => {
        if (stopped) return;
        this.pollSnapshot();
        if (this.scopeReloads !== reloads) return;
        void this.loadBulletins(); void this.loadTrains(); void this.loadFeed();
      }).catch(() => {});
    void this.loadAlerts();
    void fetchStatus().then((s) => { if (stopped) return; this.rtFetchedAt = s.feeds?.tripupdates?.fetchedAt ?? null; this.mode = s.mode; }).catch(() => {});
    // `today` follows this phone's clock plus the server offset, so midnight is caught here without a fetch.
    const tick = setInterval(() => { this.wallNow = new Date(); this.syncNow(); void this.checkScope(); this.pollSnapshot(); }, clientClock.enabled ? 250 : 15_000);
    const replayPoll = clientClock.enabled ? setInterval(() => { if (this.clockKnown) { void this.loadTrains(); void this.loadAlerts(); } }, 1000) : undefined;
    const poll = setInterval(() => { void this.loadDay(); refreshRoute(); void this.loadTrains(); void this.loadAlerts(); void this.loadFeed(); }, 30_000);
    // Unit tests run under Node, where there is no window.
    const online = () => void this.loadFeed();
    if (typeof window !== 'undefined') window.addEventListener('online', online);
    const unsubs = [
      // A route switch should not wait for the burst timer: loadRoute enters the new scope at once.
      subscribe('crawl_settings', '', refreshRoute),
      subscribe('itineraries', '', queueRefresh),
      subscribe('stops', '', queueRefresh),
      subscribe('legs', '', queueRefresh),
      subscribe('broadcasts', '', () => void this.loadBulletins()),
      subscribe('broadcast_acks', '', () => void this.loadBulletins()),
      ...['drink_entries', 'media', 'chat_messages', 'reactions', 'users'].map((name) => subscribe(name, '', () => void this.loadFeed()))
    ];
    return () => {
      this.session++; this.enterScope(false); this.composing = false;
      stopped = true; this.resetSnapshotAsk(true); this.routeRead++; this.feedRead++; this.bulletinRead++; revisionRefresh(); this.trainRead++; this.alertRead++; clearInterval(replayPoll); clearTimeout(refreshTimer);
      clearInterval(tick); clearInterval(poll); unsubs.forEach((u) => u());
      if (typeof window !== 'undefined') window.removeEventListener('online', online);
    };
  }
}

export const liveDay = new LiveDay();
