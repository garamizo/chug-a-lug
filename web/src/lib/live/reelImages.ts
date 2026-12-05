// The sealed reel's pictures are protected files: a URL works only with a file token, and a token lives
// about two minutes. So each picture gets its own token when it is wanted (preloaded a slide or two
// ahead), never one for the whole reel, and a picture that fails to load (its token ran out while the
// reel was paused, a blip) is tried once more with a fresh token before it counts as broken.

export type ReelImageDeps = {
  /** The picture's URL with a freshly asked token. */
  mint(name: string): Promise<string>;
  /** Resolves once the URL has loaded; rejects if it cannot. */
  load(url: string): Promise<void>;
  /** The URL slide `i` shows now; null while a fresh one is on its way. */
  show(i: number, url: string | null): void;
  /** Slide `i`'s picture is gone for good. Called once. */
  broken(i: number): void;
};

export function reelImages(names: readonly (string | null)[], deps: ReelImageDeps) {
  const started = new Set<number>(), busy = new Set<number>(), gone = new Set<number>();
  const misses = new Map<number, number>();
  let live = true;

  async function attempt(i: number, name: string) {
    busy.add(i);
    let url: string | null;
    try {
      url = await deps.mint(name);
      await deps.load(url);
    } catch { url = null; }
    busy.delete(i);
    if (!live) return;
    if (url) { misses.delete(i); deps.show(i, url); return; }
    const n = (misses.get(i) ?? 0) + 1;
    misses.set(i, n);
    if (n < 2) { void attempt(i, name); return; }
    gone.add(i);
    deps.broken(i);
  }

  return {
    /** Preload slide `i`'s picture, once. */
    want(i: number) {
      const name = names[i];
      if (!live || !name || started.has(i)) return;
      started.add(i);
      void attempt(i, name);
    },
    /** The slide's own <img> failed (a token that ran out since the preload): one fresh try. */
    failed(i: number) {
      const name = names[i];
      if (!live || !name || busy.has(i) || gone.has(i)) return;
      started.add(i);
      deps.show(i, null);
      misses.set(i, 1);
      void attempt(i, name);
    },
    dispose() { live = false; }
  };
}
