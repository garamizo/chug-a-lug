// Seals the night at Closing Time with no phone asking: a timer that runs `tick` every 30 s, never
// two at once, and never lets a failure escape (it would take the server down). A failed tick is
// logged and the next one starts over.
import { adminPb } from '../pb';
import { currentRouteId } from '../currentRoute';
import { simulationClock } from '../sim/clock';
import { sealNight } from './seal';

export const WATCH_EVERY_MS = 30_000;

export function startClosingWatcher(deps: { tick: () => Promise<void>; everyMs?: number }): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await deps.tick(); }
    catch (err) { console.error('[closing] watcher', err); }
    finally { running = false; }
  }, deps.everyMs ?? WATCH_EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** One pass: seal the current route's night if Closing Time has passed (a no-op otherwise). */
export async function sealCurrentRoute(): Promise<void> {
  const pb = await adminPb();
  const id = await currentRouteId(pb);
  if (!id) return;
  await sealNight(pb, id, await simulationClock.readContext());
}
