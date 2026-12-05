// The current route for server-side decisions, resolved exactly as $lib/live/route.ts (client) and
// pb_hooks/current.js (hooks) do: the Conductor's selection while it is still locked, else the most
// recently locked route, else none.
import type PocketBase from 'pocketbase';
import type { CrawlSettings, Itinerary } from '$lib/types';

export async function currentRouteId(pb: PocketBase): Promise<string | null> {
  try {
    const settings = await pb.collection('crawl_settings').getOne<CrawlSettings>('crawlsettings', { expand: 'current_itinerary' });
    const chosen = settings.expand?.current_itinerary;
    if (chosen?.status === 'locked') return chosen.id;
  } catch { /* no settings row, or a stale selection: fall through to the newest locked route */ }
  const rows = await pb.collection('itineraries').getList<Itinerary>(1, 1, { filter: 'status = "locked"', sort: '-locked_at' });
  return rows.items[0]?.id ?? null;
}
