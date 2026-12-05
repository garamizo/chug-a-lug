<script lang="ts">
  // Closing Time's reel, full screen: the night the server sealed (`liveDay.snapshot`), played like a
  // story, on the night and on every day after. Nothing here builds slides: they and their pictures are
  // the snapshot's own. A sealed night plays once the event clock reaches its frozen
  // `closed_at` (a staging clock set back says not yet); later changes to the legs never hide it. Timing is the playhead's
  // (`reelPlayer.ts`), counted on the frame clock: wall time, like any timeout.
  import { onDestroy, onMount, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
  import { pb } from '$lib/pb';
  import { copy, drinkIcons, labels } from '$lib/labels';
  import { fmtDate, fmtTime } from '$lib/time';
  import { liveDay } from '$lib/live/day.svelte';
  import { REEL_DURATIONS, slideText } from '$lib/live/reel';
  import type { SealedSlide } from '$lib/live/sealed';
  import { closingPassed } from '$lib/live/closingTime';
  import { reelImages } from '$lib/live/reelImages';
  import { closingKey, closingSession, reelPassed, closingStore, leaveUnplayed, liveIsBehind } from '$lib/live/closing';
  import {
    advance, isPaused, isRunning, nextSlide, pauseReel, prevSlide, progressOf, replayReel, resumeReel, skipSlide, startReel, type ReelState
  } from '$lib/live/reelPlayer';
  import { SPIKE_LABELS } from '$lib/live/spikes';
  import { DRINK_KINDS } from '$lib/live/tab';
  import SpikeArt from './SpikeArt.svelte';

  const HOLD_MS = 250;
  // Images fetched ahead of the slide that shows them, so a failure is skipped before it is reached.
  const PRELOAD_AHEAD = 2;

  let dialog = $state<HTMLDialogElement>();
  let stage = $state<HTMLDivElement>();
  let reel = $state.raw<{ key: string; slides: SealedSlide[] } | null>(null);
  let play = $state.raw<ReelState | null>(null);
  /** The frame clock, `performance.now()`'s timeline: the progress bar redraws on it. */
  let t = $state(0);
  /** Each slide's picture URL, once loaded with a token of its own. */
  let urls = $state.raw<(string | null)[]>([]);
  /** Stop slides whose venue photo failed: the stop still shows, without it. */
  let brokenStops = $state.raw<number[]>([]);
  let images: ReturnType<typeof reelImages> | null = null;

  const slide = $derived(reel && play ? reel.slides[play.index] : null);
  const paused = $derived(!!play && isPaused(play));

  /**
   * Whether this phone's own reading of the legs says Closing Time has passed, on its event clock: the
   * live day's own `closedAt` on the event day, the closing instant alone on the days after. It decides
   * when to ask the server to seal, nothing else once a snapshot exists.
   */
  const phonePassed = $derived.by(() => {
    const it = liveDay.itinerary;
    if (!it || !liveDay.clockKnown) return null;
    return closingPassed({ eventDate: it.event_date, startTime: it.start_time, stops: liveDay.stops, legs: liveDay.legs,
      anchor: liveDay.effectiveAnchor, now: liveDay.now });
  });
  /** Playback gate: a sealed night's frozen `closed_at` against the event clock; else the phone's rule. */
  const passed = $derived(liveDay.clockKnown
    ? reelPassed({ sealedAt: liveDay.snapshot?.closed_at ?? null, phone: phonePassed, now: liveDay.now })
    : null);
  const nightKey = $derived(liveDay.closingScope ? closingKey(liveDay.closingScope) : null);

  // Ask for the sealed night: once on arrival (a night sealed earlier is there whatever the legs say
  // now), when the route or run changes, and when the phone sees Closing Time; then every 30 s while
  // the phone thinks the night is over and no snapshot is in (on the event day the layout's poller
  // asks too; the asks are shared).
  $effect(() => {
    if (!nightKey) return;
    void phonePassed;
    untrack(() => { if (liveDay.snapshotState !== 'ready') void liveDay.fetchSnapshot(); });
  });
  onMount(() => {
    const retry = setInterval(() => { if (phonePassed !== null) liveDay.pollSnapshot(true); }, 1000);
    return () => clearInterval(retry);
  });

  function forget() {
    images?.dispose(); images = null;
    reel = null; play = null; urls = []; brokenStops = [];
  }
  // The snapshot is taken once, the first time it is in and the night is over. Playback starts with it,
  // and so the phone remembers the reel as shown only now, never when it was merely asked for. A clock
  // set back before Closing Time, or a route or run that moves on, puts the page back to waiting.
  $effect(() => {
    const snapshot = liveDay.snapshot, key = nightKey;
    if (reel && (passed === null || reel.key !== key)) { untrack(forget); return; }
    if (reel || !snapshot || passed === null || !key) return;
    untrack(() => {
      const slides = snapshot.slides;
      reel = { key, slides };
      urls = slides.map(() => null);
      images = reelImages(slides.map((s) => (s.kind === 'stop' || s.kind === 'photo' ? s.image : null)), {
        mint: async (name) => pb.files.getURL(snapshot, name, { token: await pb.files.getToken() }),
        load: (url) => new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('image'));
          img.src = url;
        }),
        show: (i, url) => { urls = urls.map((u, j) => (j === i ? url : u)); },
        broken: (i) => fail(i)
      });
      play = startReel(slides.map((s) => REEL_DURATIONS[s.kind]), performance.now());
      closingStore().add(key);
    });
  });

  function fail(index: number) {
    if (!reel || !play) return;
    if (reel.slides[index]?.kind === 'stop') { if (!brokenStops.includes(index)) brokenStops = [...brokenStops, index]; return; }
    play = skipSlide(play, index, performance.now());
  }

  // Preloading: the next few pictures, each with its own token when its turn comes near. A photo that
  // cannot load is dropped before its turn; a stop whose venue photo cannot load shows without it.
  $effect(() => {
    if (!reel || !play || !images) return;
    for (let i = play.index; i < Math.min(reel.slides.length, play.index + PRELOAD_AHEAD + 1); i++) images.want(i);
  });

  // Leaving: back when Live is the entry behind the reel (`liveIsBehind`), else replace this entry with
  // Live, so a direct entry, a reload or a Back into the reel never steps out of the app. Once: a double
  // tap pops once. A way out that does not happen leaves ✕ and Done working.
  const BACK_GRACE_MS = 1000;
  let liveBehind = false;
  let leaving = false;
  let navigating = false;
  let destroyed = false;
  let backTimer: ReturnType<typeof setTimeout> | undefined;
  afterNavigate((nav) => { liveBehind = liveIsBehind(nav); });
  // Any way out (Back included) is under way: the dialog's close on the way out must not start another.
  beforeNavigate(() => { navigating = leaving = true; });
  function replaceWithLive() {
    void goto('/live', { replaceState: true }).finally(() => { if (!destroyed) navigating = leaving = false; });
  }
  function leave() {
    if (leaving) return;
    leaving = true;
    if (!liveBehind) { replaceWithLive(); return; }
    history.back();
    backTimer = setTimeout(() => { if (!destroyed && !navigating) replaceWithLive(); }, BACK_GRACE_MS);
  }

  let opener: Element | null = null;
  onMount(() => {
    opener = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    let frame = requestAnimationFrame(function tick(now) {
      // The bars move only while it plays: paused or on the finale, nothing redraws.
      if (play && isRunning(play)) t = now;
      if (play) { const next = advance(play, now); if (next !== play) play = next; }
      frame = requestAnimationFrame(tick);
    });
    // ← and → step, Space pauses; Escape is the dialog's own cancel. A focused button keeps its Space.
    const onkey = (e: KeyboardEvent) => {
      if (!play) return;
      const now = performance.now();
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); play = nextSlide(play, now); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); play = prevSlide(play, now); }
      else if (e.key === ' ' && !(e.target instanceof Element && e.target.closest('button, a'))) {
        e.preventDefault();
        play = isPaused(play) ? resumeReel(play, now) : pauseReel(play, now);
      }
    };
    window.addEventListener('keydown', onkey);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', onkey); };
  });

  onDestroy(() => {
    leaving = destroyed = true;
    images?.dispose();
    clearTimeout(backTimer);
    clearTimeout(press?.timer);
    // Left before it played (✕, or Back while it was still loading): not shown, but not to be opened
    // again by itself this session either. Left before the route or clock was even known (a cold entry),
    // the leave waits for the first night that resolves.
    if (!reel) {
      const scope = liveDay.closingScope;
      leaveUnplayed(closingSession, liveDay.routeKnown && liveDay.clockKnown
        ? { key: scope ? closingKey(scope) : null, closed: liveDay.closedAt !== null } : null);
    }
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });

  // Taps: the left third goes back, the right third on; a press held past HOLD_MS pauses until it lifts.
  let press: { x: number; width: number; timer: ReturnType<typeof setTimeout>; held: boolean } | null = null;
  function down(e: PointerEvent) {
    if (!play || !stage || e.button > 0) return;
    const r = stage.getBoundingClientRect();
    const p = { x: e.clientX - r.left, width: r.width, held: false, timer: setTimeout(() => {
      if (press !== p || !play || isPaused(play) || play.done) return;
      p.held = true;
      play = pauseReel(play, performance.now());
    }, HOLD_MS) };
    press = p;
  }
  function up() {
    const p = press;
    press = null;
    if (!p || !play) return;
    clearTimeout(p.timer);
    const now = performance.now();
    if (p.held) play = resumeReel(play, now);
    else if (p.x < p.width / 3) play = prevSlide(play, now);
    else if (p.x > (p.width * 2) / 3) play = nextSlide(play, now);
  }
  function cancel() {
    const p = press;
    press = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (p.held && play) play = resumeReel(play, performance.now());
  }

  // The buttons do what the taps and the hold do, for anyone who cannot see the thirds or hold a press.
  const step = (to: typeof nextSlide) => { if (play) play = to(play, performance.now()); };
  const togglePause = () => { if (play) play = isPaused(play) ? resumeReel(play, performance.now()) : pauseReel(play, performance.now()); };

  const drinkName = (k: string) => (copy as Record<string, string>)[`drink_${k}`] ?? k;
</script>

<!-- svelte-ignore a11y_autofocus -->
<dialog bind:this={dialog} class="reel" class:paused aria-modal="true" aria-label={labels.wrapUpPhase} data-testid="closing-reel"
  tabindex="-1" autofocus
  oncancel={(e) => { e.preventDefault(); leave(); }}
  onclose={leave}>
  {#if reel && play && slide && passed !== null}
    <div class="progress" data-testid="reel-progress" aria-hidden="true">
      {#each reel.slides as _, i (i)}
        {#if !play.skipped.includes(i)}
          <span class="bar"><span class="fill" style:width="{(play.done || i < play.index ? 1 : i === play.index ? progressOf(play, t) : 0) * 100}%"></span></span>
        {/if}
      {/each}
    </div>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="stage" bind:this={stage}
      onpointerdown={down} onpointerup={up} onpointercancel={cancel} onpointerleave={cancel}
      oncontextmenu={(e) => e.preventDefault()}>
      {#key play.index}
        {@const i = play.index}
        {@const s = slide}
        <div class="slide kind-{s.kind}" data-testid="reel-slide-{s.kind}" in:fade={{ duration: 300 }} out:fade={{ duration: 300 }}
          style:--slide-ms="{REEL_DURATIONS[s.kind]}ms">
          {#if s.kind === 'title'}
            <p class="eyebrow">{labels.wrapUpPhase}</p>
            <h2 class="big">{s.title}</h2>
            <p class="sub">{fmtDate(s.date)}</p>
          {:else if s.kind === 'stop'}
            {#if urls[i] && !brokenStops.includes(i)}
              <img class="backdrop drift" src={urls[i]} alt="" draggable="false" onerror={() => images?.failed(i)} />
            {/if}
            <div class="over">
              {#if s.at}<p class="eyebrow">{fmtTime(s.at)}</p>{/if}
              <h2 class="big">{s.name}</h2>
              <p class="sub">{s.station}</p>
            </div>
          {:else if s.kind === 'photo'}
            {#if urls[i]}<img class="photo drift" src={urls[i]} alt={s.caption} draggable="false" onerror={() => images?.failed(i)} />{/if}
            <div class="caption">
              <span>{s.caption}</span>
              {#if s.cheers}<span class="cheers">{s.cheers} {copy.closingCheers}</span>{/if}
            </div>
          {:else if s.kind === 'message'}
            <blockquote class="quote">{s.body}</blockquote>
            <p class="sub">{s.author}{#if s.cheers} · <span class="cheers">{s.cheers} {copy.closingCheers}</span>{/if}</p>
          {:else if s.kind === 'spikes'}
            <span class="art"><SpikeArt /></span>
            <p class="eyebrow">{copy.spikeLaurel}</p>
            <ul class="list">
              {#each s.events as e (e.id)}<li><b>{SPIKE_LABELS[e.kind].name}</b> · {e.name}</li>{/each}
            </ul>
          {:else if s.kind === 'drinks'}
            <ul class="drinks">
              {#each DRINK_KINDS.filter((k) => s.counts[k] > 0) as k (k)}
                <li><span class="icon" aria-hidden="true">{drinkIcons[k]}</span><b>{s.counts[k]}</b> {drinkName(k)}</li>
              {/each}
            </ul>
          {:else if s.kind === 'finale'}
            <h2 class="big">{copy.closingFinale}</h2>
            <p class="total"><b>{s.total}</b> {copy.closingCrewTotal}</p>
            {#if s.holders.length || s.caboose.length}
              <span class="art small"><SpikeArt /></span>
              <ul class="list">
                {#each [...s.holders, ...s.caboose] as e (e.id)}<li><b>{SPIKE_LABELS[e.kind].name}</b> · {e.name}</li>{/each}
              </ul>
            {/if}
          {/if}
        </div>
      {/key}
    </div>
    <div class="controls">
      <button type="button" aria-label={copy.closingPrevious} title={copy.closingPrevious} data-testid="reel-prev" onclick={() => step(prevSlide)}>‹</button>
      <button type="button" aria-label={paused ? copy.closingResume : copy.closingPause} title={paused ? copy.closingResume : copy.closingPause}
        data-testid="reel-pause" disabled={play.done} onclick={togglePause}>{paused ? '▶' : '❚❚'}</button>
      <button type="button" aria-label={copy.closingNext} title={copy.closingNext} data-testid="reel-next" disabled={play.done} onclick={() => step(nextSlide)}>›</button>
    </div>
    <!-- What the slide says, for a screen reader: read as each slide comes up. -->
    <p class="sr" aria-live="polite" data-testid="reel-announce">{slideText(slide)}</p>
    {#if slide.kind === 'finale'}
      <div class="end">
        <button type="button" class="secondary" data-testid="reel-replay" onclick={() => { if (play) play = replayReel(play, performance.now()); }}>{copy.closingReplay}</button>
        <button type="button" data-testid="reel-done" onclick={leave}>{copy.closingDone}</button>
      </div>
    {/if}
  {:else}
    <div class="wait">
      {#if !liveDay.routeKnown || !liveDay.clockKnown}
        <p data-testid="reel-loading" role="status">{copy.closingLoading}</p>
      {:else if liveDay.snapshotState === 'error'}
        <p role="alert">{copy.noSignal}</p>
        <button type="button" data-testid="reel-retry" onclick={() => void liveDay.fetchSnapshot()}>{copy.closingRetry}</button>
      {:else if passed === null || liveDay.snapshotState === 'not_yet'}
        <p data-testid="reel-not-yet">{copy.closingNotYet}</p>
        <a href="/live" onclick={(e) => { e.preventDefault(); leave(); }}>{copy.backToLive}</a>
      {:else}
        <p data-testid="reel-loading" role="status">{copy.closingLoading}</p>
      {/if}
    </div>
  {/if}
  <button type="button" class="close" aria-label={copy.closeViewer} data-testid="reel-close" onclick={leave}>✕</button>
</dialog>

<style>
  .reel { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0;
    background: #000; color: #fff; overflow: hidden; outline: none; }
  .reel::backdrop { background: #000; }
  .close { position: absolute; top: max(16px, env(safe-area-inset-top)); right: 12px; z-index: 3; width: 48px; height: 48px;
    margin: 0; padding: 0; border-radius: 50%; background: rgba(0, 0, 0, .6); color: #fff; border: 1px solid #555; }
  .controls { position: absolute; top: max(16px, env(safe-area-inset-top)); left: 12px; z-index: 3; display: flex; gap: 8px; }
  .controls button { width: 44px; height: 44px; margin: 0; padding: 0; border-radius: 50%; background: rgba(0, 0, 0, .6); color: #fff;
    border: 1px solid #555; font-size: 1.1rem; line-height: 1; }
  .controls button:disabled { opacity: .4; }
  .sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  .progress { position: absolute; top: max(6px, env(safe-area-inset-top)); left: 12px; right: 12px; z-index: 2; display: flex; gap: 4px; }
  .bar { flex: 1; height: 3px; border-radius: 2px; background: rgba(255, 255, 255, .3); overflow: hidden; }
  .fill { display: block; height: 100%; background: #fff; }
  .stage { position: absolute; inset: 0; touch-action: manipulation; user-select: none; -webkit-user-select: none;
    -webkit-touch-callout: none; cursor: pointer; }
  .slide { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 8px; padding: 72px 24px 112px; text-align: center; overflow: hidden; }
  .eyebrow { margin: 0; font-size: .85rem; letter-spacing: .14em; text-transform: uppercase; color: #f2c94c; }
  .big { margin: 0; font-size: clamp(1.8rem, 9vw, 3rem); line-height: 1.1; overflow-wrap: anywhere; }
  .sub { margin: 0; color: #ccc; font-size: 1.1rem; }
  .backdrop { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: .45; }
  .over { position: relative; display: flex; flex-direction: column; gap: 8px; }
  .photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  .caption { position: absolute; left: 0; right: 0; bottom: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px 12px;
    padding: 48px 16px max(24px, env(safe-area-inset-bottom)); background: linear-gradient(transparent, rgba(0, 0, 0, .8)); }
  .cheers { color: #f2c94c; font-weight: 700; }
  .quote { margin: 0; font-size: clamp(1.4rem, 7vw, 2.2rem); line-height: 1.25; overflow-wrap: anywhere; }
  .quote::before { content: '“'; } .quote::after { content: '”'; }
  .art { display: block; width: 96px; height: 96px; }
  .art.small { width: 56px; height: 56px; }
  .list, .drinks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 1.15rem; }
  .drinks { font-size: 1.5rem; }
  .drinks .icon { margin-right: 8px; }
  .drinks b, .total b { color: #f2c94c; }
  .total { margin: 0; font-size: 1.3rem; }
  .end { position: absolute; left: 16px; right: 16px; bottom: max(24px, env(safe-area-inset-bottom)); z-index: 2; display: flex; gap: 12px; }
  .end button { flex: 1; margin: 0; }
  .wait { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
    padding: 72px 24px; text-align: center; }
  .wait p { margin: 0; }
  .wait a { display: inline-block; padding: 12px 16px; color: #f2c94c; }
  /* Photos drift slowly while they show and hold still while the reel is paused. */
  .drift { animation: drift var(--slide-ms) linear both; }
  .paused .drift { animation-play-state: paused; }
  @keyframes drift { from { transform: scale(1) translate(0, 0); } to { transform: scale(1.12) translate(-2%, -2%); } }
  @media (prefers-reduced-motion: reduce) { .drift { animation: none; } }
</style>
