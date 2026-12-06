<script lang="ts">
  // One section's steps, one at a time: a screenshot with a ring round the target and a numbered
  // balloon pointing at it, or a card for a step outside the app. Back / Next / Done, swipe, arrow keys.
  // Spec: docs/superpowers/specs/2026-12-05-guide-simplify-design.md, "Walkthrough".
  import { onMount, tick } from 'svelte';
  import { guideUi, type GuideSection } from '$lib/guide';
  import { parseRich } from '$lib/guideText';
  import { panOffset, placeBalloon, type Rect } from '$lib/guideBalloon';
  import guideTargets from '$lib/guideTargets.json';

  type Shot = { width: number; height: number; targets: Record<string, Rect> };
  const shots = guideTargets as Record<string, Shot>;

  // `open`: whether the section is open. A closed section renders only its print list: no picture to
  // fetch, and no transitions Chrome would leave unfinished inside a closed <details>.
  let { section, open, step = $bindable(0), ondone }: { section: GuideSection; open: boolean; step?: number; ondone: () => void } = $props();

  const steps = $derived(section.steps ?? []);
  const current = $derived(steps[Math.min(step, steps.length - 1)]);
  const last = $derived(step >= steps.length - 1);
  const shot = $derived(current?.shot ? shots[current.shot] : undefined);
  const plain = (t: string) => parseRich(t).map((p) => p.text).join('');

  // Measured: the stage's width, the window's height, the top bar, and the balloon's own size.
  let stageWidth = $state(0);
  const frameWidth = $derived(Math.max(0, stageWidth - 2)); // inside the frame's 1px border
  let innerHeight = $state(0);
  let topBar = $state(64);
  let balloonSize = $state({ width: 0, height: 0 });
  // Section header, controls and margins under the sticky top bar (spec: the frame and controls fit one screen).
  const CHROME = 56 + 72 + 24;
  const GAP = 10;

  const scale = $derived(shot && frameWidth ? frameWidth / shot.width : 0);
  const imageHeight = $derived(shot ? shot.height * scale : 0);
  const room = $derived(innerHeight - topBar - CHROME);
  const target = $derived.by((): Rect | undefined => {
    const r = shot && current?.target ? shot.targets[current.target] : undefined;
    return r && { x: r.x * scale, y: r.y * scale, width: r.width * scale, height: r.height * scale };
  });
  // The frame's height for a picture `h` tall: all of it, or the room under the header (never under 240).
  const fit = (imgHeight: number, h: number) => Math.min(imgHeight, Math.max(240, h));
  // Every step of a section gets the same stage, the tallest of them, so Back and Next never move.
  const CARD = 200;
  const stageHeight = $derived(frameWidth ? Math.max(...steps.map((s) => {
    const sh = s.shot ? shots[s.shot] : undefined;
    return sh ? fit(sh.height * frameWidth / sh.width, room) + 2 : CARD;
  })) : 0);
  // The ring sits 4px outside its target, but never past the picture's edge (the frame would cut it off).
  const ring = $derived.by(() => {
    if (!target) return undefined;
    const left = Math.max(0, target.x - 4), top = Math.max(0, target.y - 4);
    return { left, top, width: Math.min(frameWidth, target.x + target.width + 4) - left,
      height: Math.min(imageHeight, target.y + target.height + 4) - top };
  });
  /** The frame, the pan and where the balloon goes, all from measurements (never from their own output). */
  const layout = $derived.by(() => {
    const at = (frameHeight: number) => {
      const pan = target ? panOffset(target, imageHeight, frameHeight) : 0;
      const frame = { width: frameWidth, height: frameHeight };
      const place = target
        ? placeBalloon({ ...target, y: target.y - pan }, frame, balloonSize, GAP)
        : { mode: 'inside' as const, left: (frameWidth - balloonSize.width) / 2, top: Math.max(8, frameHeight - balloonSize.height - 8), arrowX: 0 };
      return { frameHeight, pan, place };
    };
    const first = at(fit(imageHeight, room));
    // A caption sits under the frame: give it the frame's room, so Next stays on the same screen.
    return first.place.mode === 'caption' ? at(fit(imageHeight, room - balloonSize.height - GAP)) : first;
  });

  let backButton = $state<HTMLButtonElement>();
  let nextButton = $state<HTMLButtonElement>();
  function next() { if (last) ondone(); else step++; }
  // On step 1 Back turns itself off: hand its focus to Next rather than drop it on the page.
  async function back() {
    if (step === 0) return;
    const hadFocus = document.activeElement === backButton;
    step--;
    if (step === 0 && hadFocus) { await tick(); nextButton?.focus(); }
  }

  // Swipe: a mostly horizontal drag over 40px. It never wraps and never closes the section.
  let start: { x: number; y: number } | null = null;
  function onpointerdown(e: PointerEvent) { start = { x: e.clientX, y: e.clientY }; }
  function onpointerup(e: PointerEvent) {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) <= 40 || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0 && !last) step++;
    else if (dx > 0) back();
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowRight' && !last) { step++; e.preventDefault(); }
    else if (e.key === 'ArrowLeft' && step > 0) { back(); e.preventDefault(); }
  }

  onMount(() => {
    const main = document.querySelector('main');
    const read = () => { topBar = parseFloat(main ? getComputedStyle(main).getPropertyValue('--top-bar') : '') || 64; };
    read();
    addEventListener('resize', read);
    return () => removeEventListener('resize', read);
  });
</script>

<svelte:window bind:innerHeight />

{#snippet rich(s: string)}{#each parseRich(s) as part, i (i)}{#if part.kind === 'bold'}<strong>{part.text}</strong>{:else if part.kind === 'button'}<span class="btn">{part.text}</span>{:else}{part.text}{/if}{/each}{/snippet}

{#if current && open}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="walk" role="group" aria-label={section.title} {onkeydown}>
    <p class="sr" aria-live="polite">{guideUi.stepOf(step + 1, steps.length)}: {plain(current.text)}</p>
    <!-- Swiping is a touch shortcut; Back and Next are the accessible controls. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="stage" bind:clientWidth={stageWidth} style:min-height={stageHeight ? `${stageHeight}px` : null} {onpointerdown} {onpointerup} onpointercancel={() => (start = null)}>
      {#if shot && current.shot}
        <div class="frame" data-testid="walk-frame" style:height="{layout.frameHeight + 2}px">
          <div class="shot" style:aspect-ratio="{shot.width} / {shot.height}" style:transform="translateY({-layout.pan}px)">
            <img data-testid="walk-image" src="/docs/{current.shot}.webp" alt={guideUi.shotAlt[current.shot] ?? ''} draggable="false" loading="lazy" />
            {#if ring && scale}
              <div class="ring" data-testid="walk-ring" style:left="{ring.left}px" style:top="{ring.top}px"
                style:width="{ring.width}px" style:height="{ring.height}px"></div>
            {/if}
          </div>
        </div>
        <div class="balloon {layout.place.mode}" data-testid="walk-balloon" aria-hidden="true"
          bind:clientWidth={balloonSize.width} bind:clientHeight={balloonSize.height}
          style:left={layout.place.mode === 'caption' ? null : `${layout.place.left}px`}
          style:top={layout.place.mode === 'caption' ? null : `${layout.place.top}px`}>
          {#if target && layout.place.mode !== 'caption'}<span class="arrow" style:left="{layout.place.arrowX}px"></span>{/if}
          <span class="n">{step + 1}</span><span class="text">{@render rich(current.text)}</span>
        </div>
      {:else}
        <div class="card" data-testid="walk-card" aria-hidden="true">
          <span class="icon">{current.icon}</span>
          <p><span class="n">{step + 1}</span> {@render rich(current.text)}</p>
        </div>
      {/if}
    </div>
    <div class="controls">
      <button type="button" data-testid="walk-back" bind:this={backButton} onclick={back} disabled={step === 0}>{guideUi.back}</button>
      <span class="count" data-testid="walk-count">{guideUi.stepOf(step + 1, steps.length)}</span>
      <button type="button" class="primary" data-testid="walk-next" bind:this={nextButton} onclick={next}>{last ? guideUi.done : guideUi.next}</button>
    </div>
  </div>
{/if}
<ol class="print" data-testid="walk-print">{#each steps as s, i (i)}<li>{@render rich(s.text)}</li>{/each}</ol>

<style>
  .walk { margin: 0 0 8px; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .stage { position: relative; display: flex; flex-direction: column; max-width: 360px; margin: 0 auto; touch-action: pan-y; user-select: none; }
  .frame { position: relative; overflow: hidden; border-radius: 12px; border: 1px solid #333; background: #111; }
  .shot { position: relative; width: 100%; transition: transform 0.2s ease; }
  .shot img { display: block; width: 100%; height: 100%; }
  .ring { position: absolute; border: 3px solid var(--gold); border-radius: 10px; box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.35);
    pointer-events: none; transition: left 0.2s ease, top 0.2s ease, width 0.2s ease, height 0.2s ease; }
  .balloon { position: absolute; z-index: 1; width: max-content; max-width: 86%; box-sizing: border-box;
    display: flex; gap: 10px; align-items: flex-start; padding: 8px 12px; border-radius: 14px;
    background: #161616; border: 2px solid var(--gold); color: #fff; font-size: 17px; line-height: 1.35;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55); }
  .balloon.caption { position: static; margin: 10px auto 0; }
  .arrow { position: absolute; width: 14px; height: 14px; margin-left: -7px; background: #161616;
    border: 2px solid var(--gold); transform: rotate(45deg); }
  .balloon.below .arrow { top: -9px; border-right: none; border-bottom: none; }
  .balloon.above .arrow { bottom: -9px; border-left: none; border-top: none; }
  .n { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
    border-radius: 50%; background: var(--gold); color: #111; font-weight: 800; font-size: 16px; }
  .text { padding-top: 1px; }
  .card { flex: 1; min-height: 200px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
    padding: 20px; border-radius: 12px; border: 1px solid #333; background: #141414; text-align: center; }
  .card .icon { font-size: 56px; line-height: 1; }
  .card p { margin: 0; color: #fff !important; font-size: 18px; }
  .card .n { margin-right: 6px; vertical-align: middle; }
  .controls { display: flex; align-items: center; justify-content: space-between; gap: 12px; max-width: 360px; margin: 10px auto 0; }
  .controls button { flex: 1 1 0; min-width: 0; height: 48px; padding: 0 10px; font-size: 17px; font-weight: 700; border-radius: 12px; }
  .count { flex: none; white-space: nowrap; color: #aaa; font-size: 15px; }
  strong { color: #fff; }
  .btn { display: inline-block; background: var(--gold); color: #111; font-weight: 700; border-radius: 8px; padding: 0 8px; white-space: nowrap; }
  .print { display: none; }
  @media (prefers-reduced-motion: reduce) { .shot, .ring { transition: none; } }
  @media print {
    .walk { display: none; }
    .print { display: block; }
    .print li { margin: 4px 0; color: #000; }
    .print strong { color: #000; }
    .print .btn { background: none; color: #000; border: 1px solid #999; }
  }
</style>
