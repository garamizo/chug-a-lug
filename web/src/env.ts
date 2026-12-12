import { defineEnvVars } from '@sveltejs/kit/env';

const optional = { schema: (value: string | undefined) => value };
const client = { ...optional, public: true } as const;

export const variables = defineEnvVars({
  PUBLIC_SIM: client, PUBLIC_CLOCK: client, PUBLIC_PB_URL: client,
  SIM: optional, CLOCK: optional, SIM_RUN_ID: optional, SIM_RECORDINGS_DIR: optional,
  PB_URL: optional, PB_ADMIN_EMAIL: optional, PB_ADMIN_PASSWORD: optional, INTERNAL_SECRET: optional,
  GOOGLE_PLACES_KEY: optional, GTFS_URL: optional, GTFS_PUBLISHED_URL: optional,
  METRA_API_TOKEN: optional, METRA_RT_BASE: optional, OVERPASS_URL: optional,
  DATA_DIR: optional, CHUG_DATA: optional
});
