import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { adminPb, requireUser } from '$lib/server/pb';
import { currentRouteId } from '$lib/server/currentRoute';
import { sealNight } from '$lib/server/closing/seal';
import { simulationClock } from '$lib/server/sim/clock';
import { ClockServiceError } from '$lib/server/sim/service';
import { roleOf } from '$lib/roles';

// A phone asking for Closing Time's seal: it only makes the server's own seal happen sooner. The
// request carries no data but the route; the night is read from the database. 200 with
// `{ status: 'not_yet' | 'no_route' }`, or `{ status: 'sealed', snapshot }` (the record as stored).
export const POST: RequestHandler = async ({ request }) => {
  const user = await requireUser(request, { fresh: true });
  if (roleOf(user) === 'put_off') throw error(403, 'You were put off this crawl.');
  const body = (await request.json().catch(() => ({}))) as { itinerary?: unknown };
  const id = String(body?.itinerary ?? '');
  if (!/^[a-z0-9]{15}$/.test(id)) throw error(400, 'itinerary id required');
  try {
    const pb = await adminPb();
    if (id !== await currentRouteId(pb)) throw error(409, 'That is not the current route.');
    return json(await sealNight(pb, id, await simulationClock.readContext()));
  } catch (err) {
    if (err instanceof ClockServiceError) return json({ message: err.message, clock: err.current }, { status: err.status });
    throw err;
  }
};
