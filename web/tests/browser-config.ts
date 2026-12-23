import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** `clock` is staging's Railroad Time without a rehearsal (CLOCK=1, SIM=0), on its own ports. */
export function browserConfig(mode: 'ordinary' | 'sim' | 'clock' = 'ordinary', production = false) {
  const sim = mode === 'sim', clock = mode === 'clock';
  const web = clock ? 15175 : 15173, pbPort = clock ? 18097 : 18093;
  const WEB = `http://127.0.0.1:${web}`, PB = `http://127.0.0.1:${pbPort}`;
  process.env.SIM = sim ? '1' : '0';
  process.env.PUBLIC_SIM = sim ? '1' : '0';
  process.env.CLOCK = clock ? '1' : '0';
  process.env.PUBLIC_CLOCK = clock ? '1' : '0';
  process.env.SIM_RUN_ID = sim ? 'browser-fixture' : '';
  process.env.SIM_RECORDINGS_DIR = resolve('tests/fixtures/sim');
  process.env.METRA_API_TOKEN = sim ? 'sentinel-not-a-real-token' : '';
  process.env.METRA_RT_BASE = 'http://127.0.0.1:18096';
  process.env.PB_URL = PB;
  process.env.PB_ADMIN_EMAIL = 'tests@chugalug.invalid';
  process.env.PB_ADMIN_PASSWORD = 'local-test-password-only';
  process.env.CREW_PASSWORD = 'crew-test-password';
  process.env.ADMIN_PASSWORD = 'admin-test-password';
  process.env.MAIL_SINK_URL = 'http://127.0.0.1:12526';
  process.env.CONDUCTOR_EMAIL = 'conductor@test.invalid';

  process.env.GTFS_URL = pathToFileURL(resolve('tests/fixtures/gtfs.zip')).href;
  // Playwright evaluates config again in workers; preserve this invocation's disposable paths.
  process.env.CHUG_TEST_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'chugalug-e2e-'));
  process.env.DATA_DIR = process.env.CHUG_TEST_DATA_DIR;
  process.env.SIM_WEB_CONTROL = join(process.env.DATA_DIR, 'web-control.json');
  process.env.INTERNAL_SECRET = 'e2e-secret';
  process.env.WEB_INTERNAL_URL = WEB;
  process.env.GOOGLE_PLACES_KEY = '';
  process.env.OVERPASS_URL = 'http://127.0.0.1:9/';
  // The whole suite runs from one loopback address and shares the login endpoint's per-IP rate
  // limit (20/15min by default, sized for one shared crew password in production). Raised here only
  // — nowhere else sets this — so the production default stays untouched everywhere but this harness.
  process.env.LOGIN_RATE_LIMIT = '500';

  return defineConfig({
    outputDir: sim ? (production ? 'test-results/sim-offline' : 'test-results/sim') : clock ? 'test-results/clock' : 'test-results/ordinary',
    testDir: sim ? 'tests/sim' : clock ? 'tests/clock' : 'tests/e2e',
    testMatch: sim ? (production ? '**/{offline,update,guide,deepLink}.spec.ts' : '**/{rehearsal,restart}.spec.ts') : '**/*.spec.ts',
    globalSetup: sim ? './tests/sim/global-setup.ts' : undefined,
    // Closing Time's night locks a route on the rehearsal's date (archiving the rehearsal's route) and
    // runs the clock past the train home, so it runs once the rehearsal and the restart are done.
    projects: sim && !production ? [
      { name: 'rehearsal', testMatch: '**/{rehearsal,restart}.spec.ts' },
      { name: 'closing', testMatch: '**/closing.spec.ts', dependencies: ['rehearsal'] }
    ] : undefined,
    timeout: 30_000,
    workers: 1,
    use: { ...devices['iPhone 13'], browserName: 'chromium', baseURL: WEB, trace: 'retain-on-failure' },
    webServer: [
      {
        command: 'node scripts/test-fakes.mjs',
        url: 'http://127.0.0.1:12526/health',
        reuseExistingServer: false, timeout: 10_000,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 2000 }
      },
      {
        command: `node ../scripts/pb-test-server.mjs ${pbPort}`,
        url: `${PB}/api/health`,
        reuseExistingServer: false, timeout: 30_000,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
      },
      {
        command: sim ? `node scripts/sim-test-web.mjs${production ? ' --production' : ''}` : `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${web} --strictPort`,
        url: `${WEB}/login`,
        // The browser's page.clock cannot steer the server's clock, so only the sim suite keeps the watcher.
        env: { PUBLIC_PB_URL: PB, HOST: '127.0.0.1', PORT: String(web), ORIGIN: WEB, ...(sim ? {} : { CLOSING_WATCHER: '0' }) },
        reuseExistingServer: false, timeout: 60_000,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
      }
    ]
  });

}
