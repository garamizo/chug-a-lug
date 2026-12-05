// The persisted reel: slides with their pictures replaced by file names in the server's own snapshot,
// so a night replays the same after the feed changes. Node-safe (no browser client).
import type { Media, Stop } from '$lib/types';
import type { Slide } from './reel';

export type SealedSlide =
  | Extract<Slide, { kind: 'title' | 'message' | 'spikes' | 'drinks' | 'finale' }>
  | { kind: 'stop'; stopId: string; name: string; station: string; at: string; image: string | null }
  | { kind: 'photo'; image: string; cheers: number; author: string; caption: string };

export type ImageWant = { key: string; source: 'media' | 'place'; recordId: string; file: string; thumb: '1200x0' | '400x300' };

/** The pictures the slides need: a venue photo per stop slide that has one, the image behind each photo slide. */
export function planImages(slides: Slide[], media: Media[], stops: Stop[]): ImageWant[] {
  const mediaById = new Map(media.map((m) => [m.id, m]));
  const stopById = new Map(stops.map((s) => [s.id, s]));
  const wants: ImageWant[] = [];
  for (const s of slides) {
    if (s.kind === 'stop') {
      const place = stopById.get(s.stopId)?.expand?.place;
      const file = place?.photos?.[0];
      if (place && file) wants.push({ key: `place:${s.stopId}`, source: 'place', recordId: place.id, file, thumb: '400x300' });
    } else if (s.kind === 'photo') {
      const m = mediaById.get(s.mediaId);
      if (m && m.kind === 'image' && m.file) wants.push({ key: `media:${m.id}`, source: 'media', recordId: m.id, file: m.file, thumb: '1200x0' });
    }
  }
  return wants;
}

/** Swap each picture for its snapshot name. A photo whose picture is permanently gone drops; a stop keeps no image. */
export function sealSlides(slides: Slide[], stored: Map<string, string | null>): SealedSlide[] {
  const out: SealedSlide[] = [];
  for (const s of slides) {
    if (s.kind === 'stop') {
      out.push({ kind: 'stop', stopId: s.stopId, name: s.name, station: s.station, at: s.at, image: stored.get(`place:${s.stopId}`) ?? null });
    } else if (s.kind === 'photo') {
      const image = stored.get(`media:${s.mediaId}`);
      if (image) out.push({ kind: 'photo', image, cheers: s.cheers, author: s.author, caption: s.caption });
    } else out.push(s);
  }
  return out;
}
