// The only module that reads private env. Everything else takes config as parameters so it can be unit-tested.
import { env } from '$env/dynamic/private';
import { dataHome } from './dataHome';

export const serverEnv = {
  get simEnabled() { return env.SIM === '1'; },
  get simRunId() { return env.SIM_RUN_ID || ''; },
  get clockEnabled() { return env.SIM === '1' || env.CLOCK === '1'; },
  // Under CLOCK=1 alone the clock row is the run identity: null accepts whatever run id it carries.
  get clockRunId() { return env.SIM === '1' ? (env.SIM_RUN_ID || '') : null; },
  get simRecordingsDir() { return env.SIM_RECORDINGS_DIR || ''; },
  get pbUrl() { return env.PB_URL || 'http://127.0.0.1:8090'; },
  get pbAdminEmail() { return env.PB_ADMIN_EMAIL || ''; },
  get pbAdminPassword() { return env.PB_ADMIN_PASSWORD || ''; },
  get internalSecret() { return env.INTERNAL_SECRET || ''; },
  get googleKey() { return env.GOOGLE_PLACES_KEY || ''; },
  get gtfsUrl() { return env.GTFS_URL || 'https://schedules.metrarail.com/gtfs/schedule.zip'; },
  get gtfsPublishedUrl() { return env.GTFS_PUBLISHED_URL || 'https://schedules.metrarail.com/gtfs/published.txt'; },
  get metraToken() { return env.METRA_API_TOKEN || ''; },
  get metraRtBase() { return env.METRA_RT_BASE || 'https://gtfspublic.metrarr.com/gtfs/public'; },
  get overpassUrl() { return env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter'; },
  /** Runtime state root: ~/.chug-a-lug (or CHUG_DATA) in dev, /data in the container. */
  get dataDir() { return dataHome(env); }
};
