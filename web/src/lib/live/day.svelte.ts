// The live day, owned by the app layout and read by every screen: one poller, one set of
// subscriptions, one answer to "where are we". Event time drives the board; mirror age uses wall time.
import { clientClock } from '$lib/sim/clock.svelte';
import { untrack } from 'svelte';
import { pb, subscribe } from '$lib/pb';
import { dayBounds, localToUtc, parseHm, todayInTz } from '$lib/time';
import { clearMirror, mirrorPayload, readMirror, saveMirror, scopeMirror } from '$lib/offline';
import { anchorOnEventDay } from '$lib/anchor';
import { closingKey, type ClosingScope } from './closing';
import { closingLeg, crawlEnd, currentStop, toActivityClock, type Current } from './current';
import { buildReel, stopWindows, type Slide } from './reel';
import { boardingJourney, pickTrip, plannedTrain, rideHome, type Boarding, type RideHome } from './board';
import { fetchAlerts, fetchDay, fetchNext, fetchStatus } from './feed';
import { isEventDay as onEventDate, planNow } from './planClock';
import { resolveCurrentRoute } from './route';
import { riderFilter, ridersOnly } from '$lib/roles';
import { spikes, type SpikeEvent } from './spikes';
import { celebrationWithPasses, countingMutes, forfeited, latestCutoffs, mutePasses, type MuteResult } from './mutes';
import type { Alert, Broadcast, BroadcastAck, ChatMessage, Checkin, DrinkEntry, FeedMode, Itinerary, Leg, Media, NextTrip, Reaction, Stop, UserRecord } from '$lib/types';

const ROSTER_FIELDS = 'id,name,role,is_admin,muted,mutes';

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
  anchor = $state<{ stopId: string; at: string } | null>(null);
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
  /** The request number of the last feed read whose roster answered: the reel waits for one. */
  rosterOk = $state(0);
  /**
   * The feed as the night's aggregates count it: riders' drinks, photos and messages only, for Spikes,
   * milestones, the reel and the Tab's crew count. Cheers stay unfiltered: anyone's counts toward the reel.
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
  // One flag, one owner: the root layout (which has no live day of its own) sets this from the
  // menu, and the `(app)` layout — the only place with a route to post to — reads it to render the
  // compose sheet. No prop drilling through a layout that has nothing else to do with a Bulletin.
  composing = $state(false);
  mode = $state<FeedMode>('schedule_only');
  rtFetchedAt = $state<string | null>(null);
  /** The client clock (`clientClock.eventNow()`): real time, or the harness's simulated time. */
  realNow = $state(new Date());
  /** Plan time: `realNow` on the event day, today's time of day laid onto the route's date otherwise. */
  now = $state(new Date());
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
  get practice(): boolean { return this.hasRoute && !this.isEventDay; }
  /**
   * A Conductor's correction steers the board only on the event day, and only one made that day:
   * the same gate as the planner's `activeAnchor`. Practice runs the timetable.
   */
  get effectiveAnchor() {
    return this.isEventDay && anchorOnEventDay(this.itinerary!.event_date, this.anchor, this.realNow) ? this.anchor : null;
  }
  /** Recomputes plan time from `realNow`. Pure: reads no clock. */
  syncPlan() { this.now = planNow(this.itinerary?.event_date ?? null, this.realNow); }
  syncNow() { this.realNow = clientClock.eventNow() ?? this.realNow; this.syncPlan(); }
  get here(): Current | null {
    if (!this.hasRoute) return null;
    return currentStop(this.stops, this.legs, this.now, { startAt: this.startAt, override: this.effectiveAnchor });
  }
  /** The stop drinks and Freight are filed under: none before or after the crawl, when the board still shows one. */
  get tabStop() {
    const here = this.here;
    return here?.source === 'clock' || here?.source === 'override' ? here.stop : null;
  }
  /**
   * Closing Time on the activity clock: when the train home arrives, as the day's own instants (ISO).
   * Null until the crawl is over, and on routes with no run home (legacy, or an impossible one).
   * Activity is stamped with real time while the timetable runs on plan time, so on a practice day
   * the plan-date arrival is shifted by the plan clock's own offset: "the crawl is over" and
   * "activity stops counting" flip at the same instant, with no wall-clock inverse to get wrong
   * across a DST gap or fold. On the event day the offset is 0 and this is the arrival itself, an
   * absolute instant from the stored legs: the same on every phone, whatever each one measured as its
   * server offset, so a row near Closing Time counts on all of them or on none.
   * Derived, so a clock tick that leaves Closing Time alone wakes nothing that reads it.
   */
  closedAt = $derived.by((): string | null => {
    if (this.here?.source !== 'after') return null;
    const closing = closingLeg(this.stops, this.legs);
    if (!closing || closing.kind === 'impossible') return null;
    const end = crawlEnd(this.stops, this.legs, this.startAt).at;
    return end ? toActivityClock(end.getTime(), this.now.getTime() - this.realNow.getTime()) : null;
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
   */
  get celebrationSpikes(): SpikeEvent[] {
    return this.rosterOk > 0 ? celebrationWithPasses(this.spikeEvents, this.mutePassList) : [];
  }
  /**
   * The night a Closing Time reel belongs to: the route, the server's Chicago day and the simulation run.
   * Null without a route, or before a rehearsal's clock is known.
   */
  get closingScope(): ClosingScope | null {
    if (!this.itinerary || !this.clockKnown) return null;
    return { itinerary: this.itinerary.id, date: this.today, runId: clientClock.runId ?? null };
  }
  // The reel may only be built from a feed read that started after Closing Time was seen for this
  // scope: rows posted up to the last second must be in it. Request numbers, not timestamps, decide
  // that, so no two clocks are ever compared and a read in flight across the boundary never counts.
  private closingAsk = $state<number | null>(null);
  private closingFor = $state<string | null>(null);
  private feedOk = $state(0);
  /** The `loadFeed` request started once Closing Time was seen for `closingScope`; null until then. */
  get closingRead(): number | null { return this.closingAsk; }
  /** The request number of the last feed read whose answer was published. */
  get feedOkRead(): number { return this.feedOk; }
  /**
   * The feed holds the whole night: a read started after Closing Time, for this scope, was accepted,
   * and so was a roster read from that round or later, so the reel never counts unfiltered rows.
   */
  get reelReady(): boolean {
    const scope = this.closingScope;
    return this.closedAt !== null && this.closingAsk !== null && !!scope && this.closingFor === closingKey(scope)
      && this.feedOk >= this.closingAsk && this.rosterOk >= this.closingAsk;
  }
  /**
   * Closing Time's reel from the feed as it stands: null before Closing Time or without a route. The
   * reel takes it once, when it is ready; Live reads it to know whether the night has anything to show.
   */
  closingReel(): Slide[] | null {
    const closedAt = this.closedAt, route = this.itinerary;
    if (!closedAt || !route) return null;
    const windows = stopWindows(this.stops, this.legs, this.startAt, this.now.getTime() - this.realNow.getTime(), closedAt);
    return buildReel({
      itineraryTitle: route.title, eventDate: route.event_date, stops: this.stops, windows,
      drinks: this.riderFeed.drinks, media: this.riderFeed.media, messages: this.riderFeed.messages, reactions: this.riderFeed.reactions,
      spikes: this.spikeEvents, date: this.today, closedAt
    });
  }
  private resetClosing() { this.closingAsk = null; this.closingFor = null; }
  /**
   * Starts the qualifying read the first time Closing Time is seen for the current scope, and forgets it
   * when Closing Time goes away or the scope (route, day, run) moves on. True if it started a read.
   * The layout's poller calls it on every tick and after every route load.
   */
  checkClosing(): boolean {
    const scope = this.closingScope;
    if (this.closedAt === null || !scope) { this.resetClosing(); return false; }
    const key = closingKey(scope);
    if (this.closingFor === key && this.closingAsk !== null) return false;
    void this.loadFeed();
    // `loadFeed` numbers its request before its first await.
    this.closingAsk = this.feedRead; this.closingFor = key;
    return true;
  }
  /** Before the crawl on a route that boards elsewhere: the ride to stop 1 (see `boardingJourney`). */
  get boarding(): Boarding | null {
    return this.hasRoute ? boardingJourney(this.itinerary, this.stops, this.legs, this.here) : null;
  }
  /** At the last stop: waiting for, then riding, the train home (see `rideHome`). */
  get rideHome(): RideHome | null {
    return this.hasRoute ? rideHome(this.itinerary, this.stops, this.legs, this.here, this.now, this.effectiveAnchor) : null;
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
    if (this.acking.includes(broadcastId)) return true;
    this.acking = [...this.acking, broadcastId];
    try {
      await clientClock.ready();
      await pb.collection('broadcast_acks').create({ broadcast: broadcastId, user: userId });
      this.ackedIds = [...this.ackedIds, broadcastId];
    } catch { /* the refresh below tells a lost save from one another tab already made */ }
    await this.loadBulletins();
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
  private scopeRoute = '';
  /** Scope entries that reloaded everything: a caller about to reload the same things skips it. */
  private scopeReloads = 0;
  private get currentScope() { return `${this.itinerary?.id ?? ''}|${this.today}`; }
  // Dates, not the ISO strings: pb.filter writes a Date in PocketBase's stored datetime form
  // ("2026-09-24 05:00:00.000Z"); a "T" string would compare as text and match nothing that day.
  private window() { const { start, end } = dayBounds(this.today); return { start: new Date(start), end: new Date(end) }; }

  /** Route or day changed: nothing on screen belongs to the new scope, so empty it now. */
  enterScope(reload = true) {
    this.scopeKey = this.currentScope;
    // The Conductor's position belongs to a route, not a day: it survives midnight, not a switch.
    const route = this.itinerary?.id ?? '';
    if (route !== this.scopeRoute) { this.anchorRead++; this.anchor = null; this.scopeRoute = route; }
    if (reload && this.itinerary) this.scopeReloads++;
    this.feedRead++; this.bulletinRead++; this.trainRead++;
    this.feed = { drinks: [], media: [], messages: [], reactions: [] };
    this.bulletins = []; this.ackedIds = []; this.acking = []; this.trips = [];
    // A practice day shows no alerts, whatever an earlier event-day route or read left behind.
    if (this.practice) { this.alertRead++; this.alerts = []; }
    if (reload && this.itinerary) {
      void this.loadAnchor(); void this.loadFeed(); void this.loadBulletins(); void this.loadTrains();
      if (!this.practice) void this.loadAlerts();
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
    const filter = pb.filter('itinerary = {:id}', { id: itinerary.id });
    const [stops, legs] = await Promise.all([
      pb.collection('stops').getFullList<Stop>({ filter, sort: 'order,created', expand: 'place', cache: 'no-store' }),
      pb.collection('legs').getFullList<Leg>({ filter, cache: 'no-store' })
    ]);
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
      this.itinerary = null; this.stops = []; this.legs = []; this.anchor = null;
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
        this.itinerary = null; this.stops = []; this.legs = []; this.anchor = null;
        this.fromMirror = false; this.mirrorSavedAt = null; this.routeKnown = true; this.routeFailed = false;
        void clearMirror(readStartedAt);
        this.syncPlan();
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
      this.syncPlan();
      // A different route is a new scope: clear the old route's activity now, then reload it all.
      if (switched) this.enterScope(); else await this.loadAnchor();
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
      this.syncPlan();
      if (switched) this.enterScope();
    }
  }

  private anchorRead = 0;
  async loadAnchor(itineraryId = this.itinerary?.id) {
    const request = ++this.anchorRead;
    if (!itineraryId) { this.anchor = null; return; }
    try {
      const rows = await pb.collection('checkins').getList<Checkin>(1, 20, {
        filter: pb.filter('kind = "at_stop" && stop.itinerary = {:id}', { id: itineraryId }),
        sort: '-at,-action_order', expand: 'user'
      });
      if (request !== this.anchorRead) return;
      const hit = rows.items.find((c) => c.expand?.user?.is_admin && c.stop);
      this.anchor = hit ? { stopId: hit.stop, at: hit.at } : null;
    } catch { if (request === this.anchorRead) this.anchor = null; }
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
      this.feedOk = request;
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
  async loadTrains() {
    const request = ++this.trainRead, revision = clientClock.revision, scope = this.scopeKey;
    const here = this.here, boarding = this.boarding, home = this.rideHome;
    // The train goes to the next *different* station: with several bars at one station the literal
    // next stop is another bar here, and a trip from a station to itself does not exist. Before the
    // crawl on a route that boards elsewhere, it is the ride from the start station to stop 1.
    const from = boarding?.from ?? here?.stop?.station_id;
    // At the last stop nothing is onward: the train goes to the Board at station. That holds with stale
    // or impossible legs too, so the board shows the next trains home rather than "no train left".
    const lastStop = here?.stop && !here.nextStop && (here.source === 'clock' || here.source === 'override');
    const homeStation = lastStop ? this.itinerary?.start_station : undefined;
    const to = home?.to ?? boarding?.to ?? here?.onwardStop?.station_id ?? homeStation;
    if (!from || !to || from === to || !this.itinerary) { this.trips = []; return; }
    // Riding the train home: the board shows the arrival, not a countdown, so there is nothing to ask.
    if (home?.riding) { this.trips = []; return; }
    try {
      // Ask from just before the planned train, so the three trips returned include it.
      const planned = this.plannedTrip;
      const plannedFrom = planned ? new Date(new Date(planned.dep).getTime() - 60_000) : null;
      const after = plannedFrom && plannedFrom > this.now ? plannedFrom : this.now;
      const res = await fetchNext(from, to, this.itinerary.event_date, after, this.practice);
      if (request !== this.trainRead || revision !== clientClock.revision || scope !== this.scopeKey) return;
      this.trips = res.trips;
      this.mode = res.mode;
      this.rtFetchedAt = res.fetchedAt;
    } catch { if (request === this.trainRead && revision === clientClock.revision && scope === this.scopeKey) this.trips = []; }
  }

  async loadAlerts() {
    const request = ++this.alertRead, revision = clientClock.revision;
    // Realtime alerts belong to today, not to the route's date: a practice day shows none.
    if (this.practice) { this.alerts = []; return; }
    // The route can turn out to be a practice one while this read is in flight.
    try { const res = await fetchAlerts(); if (request === this.alertRead && revision === clientClock.revision) this.alerts = this.practice ? [] : res.alerts; } catch { if (request === this.alertRead && revision === clientClock.revision) this.alerts = []; }
  }

  /** Starts the pollers and subscriptions. Returns the teardown; safe to call once per layout.
   *  Untracked: the layout calls this inside an `$effect`, and the first sync and loads read the very
   *  state they write (`realNow`, `itinerary`), which would otherwise re-run that effect forever. */
  start(): () => void { return untrack(() => this.begin()); }

  private begin(): () => void {
    let stopped = false;
    this.syncNow();
    const revisionRefresh = clientClock.onRevision(() => {
      // A seek: whatever was read is from another moment of the run. The next Closing Time asks again.
      this.resetClosing();
      this.syncNow();
      this.anchorRead++; this.feedRead++; this.bulletinRead++;
      this.trainRead++; this.alertRead++; this.trips = []; this.alerts = [];
      const reloads = this.scopeReloads;
      void this.loadRoute().then(() => {
        if (stopped) return;
        const asked = this.checkClosing();
        if (this.scopeReloads === reloads) { void this.loadBulletins(); void this.loadTrains(); void this.loadAlerts(); if (!asked) void this.loadFeed(); }
      }).catch(() => {});
    });
    const refreshRoute = () => void this.loadRoute()
      .then(() => { if (stopped) return; this.checkClosing(); return this.loadBulletins(); })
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
        const asked = this.checkClosing();
        if (this.scopeReloads !== reloads) return;
        void this.loadBulletins(); void this.loadTrains(); if (!asked) void this.loadFeed();
      }).catch(() => {});
    void this.loadAlerts();
    void fetchStatus().then((s) => { if (stopped) return; this.rtFetchedAt = s.feeds?.tripupdates?.fetchedAt ?? null; this.mode = s.mode; }).catch(() => {});
    // `today` follows this phone's clock plus the server offset, so midnight is caught here without a fetch.
    const tick = setInterval(() => { this.wallNow = new Date(); this.syncNow(); void this.checkScope(); this.checkClosing(); }, clientClock.enabled ? 250 : 15_000);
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
      subscribe('checkins', '', () => void this.loadAnchor()),
      subscribe('broadcasts', '', () => void this.loadBulletins()),
      subscribe('broadcast_acks', '', () => void this.loadBulletins()),
      ...['drink_entries', 'media', 'chat_messages', 'reactions', 'users'].map((name) => subscribe(name, '', () => void this.loadFeed()))
    ];
    return () => {
      stopped = true; this.resetClosing(); this.routeRead++; this.anchorRead++; this.feedRead++; this.bulletinRead++; revisionRefresh(); this.trainRead++; this.alertRead++; clearInterval(replayPoll); clearTimeout(refreshTimer);
      clearInterval(tick); clearInterval(poll); unsubs.forEach((u) => u());
      if (typeof window !== 'undefined') window.removeEventListener('online', online);
    };
  }
}

export const liveDay = new LiveDay();
