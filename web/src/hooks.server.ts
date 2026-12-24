import { ideaTraffic } from '$lib/server/ideaTraffic';
import { ideas } from '$lib/labels';
import type { Handle } from '@sveltejs/kit/hooks';
import { metra } from '$lib/server/metra';
import { sealCurrentRoute, startClosingWatcher } from '$lib/server/closing/watcher';

// Warm the schedule at boot so the first planner request does not wait for Metra.
metra.getSchedule().catch((err) => console.error('[metra] initial schedule load failed:', (err as Error).message));

// Closing Time seals itself on the server; the e2e and clock suites turn this off (CLOSING_WATCHER=0).
if (process.env.CLOSING_WATCHER !== '0') startClosingWatcher({ tick: sealCurrentRoute });

const allowIdeas = ideaTraffic();

export const handle: Handle = async ({ event, resolve }) => {
  if (event.route.id === '/ideas' && !allowIdeas(event.request.headers.get('cf-connecting-ip') || event.getClientAddress())) {
    return new Response(ideas.limited, { status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  }
  const response = await resolve(event);
  // HSTS is Cloudflare's job (OPERATIONS.md checklist), so a typo here cannot pin a broken policy.
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  return response;
};
