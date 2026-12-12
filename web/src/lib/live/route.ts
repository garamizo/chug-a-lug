// Which route the app is about: the Conductor's selection while it is still locked, otherwise the
// most recently locked one. Everything that means "the route" goes through here.
import { pb } from '$lib/pb';
import type { CrawlSettings, Itinerary } from '$lib/types';

export async function resolveCurrentRoute(): Promise<Itinerary | null> {
  // Both at once: over the tunnel a missing selection would otherwise cost a second round trip on
  // every screen's first load. The list's own failure only matters if the selection is unusable.
  const fallback = pb.collection('itineraries').getFullList<Itinerary>({ filter: 'status = "locked"', sort: '-locked_at', cache: 'no-store' });
  fallback.catch(() => {});
  try {
    const settings = await pb.collection('crawl_settings').getOne<CrawlSettings>('crawlsettings', { expand: 'current_itinerary', cache: 'no-store' });
    const chosen = settings.expand?.current_itinerary;
    if (chosen?.status === 'locked') return chosen;
  } catch (e) { if ((e as { status?: number })?.status !== 404) throw e; }
  return (await fallback)[0] ?? null;
}

export async function setCurrentRoute(id: string): Promise<void> {
  await pb.collection('crawl_settings').update('crawlsettings', { current_itinerary: id });
}
