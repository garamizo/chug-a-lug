import type { Emoji } from './labels';
import type { RecordModel } from 'pocketbase';
import type { Role } from './roles';
import type { SealedSlide } from './live/sealed';

/** One mute: `at` is event time, `created` the wall time it was recorded. */
export type Mute = { at: string; created: string };
export type UserRecord = RecordModel & {
  name: string; name_key: string; is_admin: boolean; share_position: boolean; home_station: string; left_early: boolean;
  email?: string; role: Role | ''; last_seen: string; muted?: boolean; mutes?: Mute[] | null;
};

export type ItineraryStatus = 'draft' | 'locked' | 'archived';
export type Itinerary = RecordModel & {
  plan_revision?: string; title: string; title_key?: string; status: ItineraryStatus; event_date: string; start_time: string; start_station: string; start_station_name: string; vote_open: boolean; created_by: string; locked_at: string;
  expand?: { created_by?: UserRecord };
};

export type Hours = { source: 'osm'; raw: string } | { source: 'google'; weekday: string[] };
export type VenueKind = 'bar' | 'restaurant' | 'other';
export type PhotosStatus = 'none' | 'pending' | 'done' | 'failed';

/** One venue, shared by every stop that points at it. Written only by the server. */
export type Place = RecordModel & {
  ref: string; source: 'google' | 'osm'; place_id: string; osm_id: string; name: string; kind: VenueKind;
  lat: number; lon: number; address: string; rating: number | null; rating_count: number | null; hours: Hours | null;
  phone: string; website: string; maps_url: string; station_id: string; distance_m: number | null;
  reviews?: { text: string; author: string; rating: number; url: string }[];
  photos: string[]; photo_refs: string[] | null; photo_attributions: string[] | null; details_at: string; fetched_at: string;
};
export type PlaceLookup = RecordModel & { station_id: string; source: 'google' | 'osm'; count: number; fetched_at: string };

export type Stop = RecordModel & {
  itinerary: string; order: number; name: string; kind: VenueKind; station_id: string; station_name: string;
  place: string; place_id: string; osm_id: string; address: string; lat: number; lon: number; hours: Hours | null; phone: string;
  website: string; confirmed_open: boolean; dwell_min: number; walk_min: number; notes: string; meet_point: string;
  photos_status: PhotosStatus; direction: 'out' | 'back' | ''; expand?: { place?: Place };
};

/** The fields an itinerary screen needs, so a staged (unsaved) stop can be rendered too. */
export type StopLike = Pick<Stop, 'id' | 'order' | 'name' | 'kind' | 'station_id' | 'station_name' | 'dwell_min' | 'walk_min' | 'direction'> & { created?: string };

export type StopPhoto = RecordModel & { stop: string; file: string; source: 'google' | 'user'; attribution: string };

/**
 * A row of the retired `checkins` collection. Nothing reads or writes it any more: Live follows the
 * clock, and the event-day Save gate takes the crew's position from the saved plan's clock. The
 * collection and its old rows stay (no destructive migration).
 */
export type Checkin = RecordModel & {
  action_order?: number;
  user: string; stop: string; kind: 'at_stop' | 'on_train'; at: string;
  expand?: { user?: UserRecord };
};

export type Segment =
  | { kind: 'train'; tripId: string; routeId: string; headsign: string; from: string; to: string; dep: string; arr: string }
  | { kind: 'walk'; minutes: number; from: string; to: string };

/** A station total that lands exactly on one train out: when to be at the platform, and the train's departure. */
export type DwellChoice = { total: number; boardAt: string; departAt: string };

export type Leg = RecordModel & {
  itinerary: string; from_stop: string; to_stop: string; kind: 'train' | 'walk' | 'impossible';
  ready_at: string; depart_at: string; arrive_at: string; segments: Segment[]; computed_at: string; reason?: string;
  /** On an impossible run home: when the night ends anyway, the last train home's arrival. Empty elsewhere and on older rows. */
  last_home_at?: string;
};

export type Vote = RecordModel & { user: string; target_collection: string; target_id: string; value: 'up' | 'down' };
export type Comment = RecordModel & {
  user: string; target_collection: string; target_id: string; body: string; file?: string;
  kind?: '' | 'cloned_from' | 'cloned_to' | 'renamed'; meta?: { route?: string; title?: string; from?: string; to?: string } | null;
  expand?: { user?: UserRecord };
};
export type ApprovalVote = RecordModel & { itinerary: string; user: string; value: 'go' | 'nogo'; expand?: { user?: UserRecord } };

/** `served` is set when the stations were asked for a date: false means no train stops there that day. */
export type Station = { id: string; name: string; lat: number; lon: number; served?: boolean };
export type Line = { routeId: string; name: string; color: string; stations: Station[] };

export type Venue = {
  source: 'osm' | 'google'; id: string; name: string; kind: VenueKind; lat: number; lon: number;
  address?: string; hours?: Hours; phone?: string; website?: string; distanceM?: number;
  /** Google rating (1 to 5) and review count; absent for OpenStreetMap results. */
  rating?: number; ratingCount?: number;
  /** The `places` record id, when the venue has been stored. */
  placeRef?: string;
};

/** `live*` equal the scheduled times when no TripUpdate covers the trip: Metra means on time. */
export type NextTrip = {
  tripId: string; routeId: string; headsign: string; schedDepart: string; schedArrive: string;
  liveDepart: string | null; liveArrive: string | null; delayMin: number | null;
  status: 'scheduled' | 'live';
};

/** How much the server trusts its train times right now. */
export type FeedMode = 'live' | 'stale' | 'schedule_only';

/**
 * `mode` is the tripupdates mode — the one the Departure Board actually runs on — so the status page
 * agrees with the board. `rtFetchedAt` / `rtAgeSec` are the newest fetch of any feed, and `feeds` breaks
 * it down so an operator can see which one is failing.
 */
export type MetraSource = 'live' | 'recording' | 'timetable';
export type MetraStatus = {
  source?: MetraSource; revision?: number | null; diagnostics?: { code: string; feed?: string; epoch?: number; entityId?: string }[];
  staticPublishedAt: string; staticSource: string;
  rtFetchedAt: string | null; rtAgeSec: number | null; mode: FeedMode;
  feeds: Record<'positions' | 'tripupdates' | 'alerts', { fetchedAt: string | null; ageSec: number | null; mode: FeedMode }>;
};

/** A Metra service alert, trimmed to what the UI shows. `id` is the feed's entity id and is stable. */
export type Alert = {
  id: string; effect: string; header: string; body: string;
  startsAt: string | null; endsAt: string | null; stationIds: string[];
};

export type AttachResult = { status: 'done' | 'failed'; photos: number; message?: string };

export type BulletinKind = 'reroute' | 'hold' | 'annul' | 'extra' | 'message';
export type Broadcast = RecordModel & { at?: string; itinerary: string; kind: BulletinKind; body: string; created_by: string; expand?: { created_by?: UserRecord } };
export type BroadcastAck = RecordModel & { broadcast: string; user: string };
export type DrinkKind = 'beer' | 'wine' | 'cocktail' | 'shot' | 'water' | 'food';
export type DrinkEntry = RecordModel & { action_order?: number; user: string; stop: string; kind: DrinkKind; at: string; media?: string; expand?: { user?: UserRecord; stop?: Stop } };
export type Media = RecordModel & { user: string; file: string; kind: 'image' | 'video'; taken_at: string; at?: string; stop: string; itinerary?: string; tagged_by: 'clock' | 'manual' | 'none'; drink_kind?: DrinkKind | ''; expand?: { user?: UserRecord } };
export type ReactionTarget = 'drink' | 'bulletin' | 'message' | 'media';
export type ChatMessage = RecordModel & { itinerary: string; user: string; body: string; at: string; expand?: { user?: UserRecord } };
export type Reaction = RecordModel & { emoji?: Emoji; user: string; target_kind: ReactionTarget; target_id: string; itinerary: string; at: string };
/** One item in the full-screen viewer. `url` is what is shown, `full` the original for download. */
/** A protected file by identity. Its URL carries a short-lived token, so it is derived at render time. */
export type FileRef = { id: string; collectionId: string; collectionName: string };
/** Plain data: it rides in history state, so it must structured-clone. */
export type LightboxItem = { record: FileRef; file: string; thumb: string; kind: 'image' | 'video'; caption?: string };

export type CrawlSettings = RecordModel & { current_itinerary: string; expand?: { current_itinerary?: Itinerary } };

/**
 * A night's Closing Time, sealed by the server once (route, event date, run): the slides as text and
 * a copy of every picture they show (`images`, protected: read with a file token). Never updated.
 */
export type ClosingSnapshot = RecordModel & {
  itinerary: string; event_date: string; run_id: string; closed_at: string;
  slides: SealedSlide[]; images: string[]; sealed_late: boolean;
};
