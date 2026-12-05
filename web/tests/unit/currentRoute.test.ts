import { describe, expect, it } from 'vitest';
import { currentRouteId } from '../../src/lib/server/currentRoute';

// A PocketBase stand-in: settings (or a failure) and the locked list, newest first.
function fakePb(opts: { settings?: { current_itinerary?: string; expand?: { current_itinerary?: { id: string; status: string } } } | 'missing'; locked: string[] }) {
  return {
    collection: (name: string) => name === 'crawl_settings'
      ? { getOne: async () => { if (opts.settings === 'missing' || !opts.settings) throw Object.assign(new Error('404'), { status: 404 }); return opts.settings; } }
      : { getList: async (_p: number, _n: number, o: { filter: string; sort: string }) => {
          expect(o).toEqual({ filter: 'status = "locked"', sort: '-locked_at' });
          return { items: opts.locked.slice(0, 1).map((id) => ({ id })) };
        } }
  } as never;
}

describe('currentRouteId', () => {
  it('is the Conductor’s selection while it is locked', async () => {
    const pb = fakePb({ settings: { expand: { current_itinerary: { id: 'chosen', status: 'locked' } } }, locked: ['newest'] });
    expect(await currentRouteId(pb)).toBe('chosen');
  });
  it('falls back to the newest locked route when the selection is not locked or unset', async () => {
    expect(await currentRouteId(fakePb({ settings: { expand: { current_itinerary: { id: 'old', status: 'archived' } } }, locked: ['newest'] }))).toBe('newest');
    expect(await currentRouteId(fakePb({ settings: {}, locked: ['newest'] }))).toBe('newest');
    expect(await currentRouteId(fakePb({ settings: 'missing', locked: ['newest'] }))).toBe('newest');
  });
  it('is null with no locked route', async () => {
    expect(await currentRouteId(fakePb({ settings: 'missing', locked: [] }))).toBeNull();
  });
});
