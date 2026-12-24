<script lang="ts">
  import { onMount } from 'svelte';
  import { copy, emojis, reactionOptions, type Emoji } from '$lib/labels';

  let { selected, choose, close, busy = false, muted = false, remove, deleteLabel = copy.deleteMessage, deleteTestid }: {
    selected?: Emoji | ''; choose: (emoji: Emoji) => void; close: () => void;
    busy?: boolean; muted?: boolean; remove?: () => void; deleteLabel?: string; deleteTestid?: string;
  } = $props();
  let panel: HTMLDialogElement;

  onMount(() => {
    const anchor = panel.parentElement!;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const width = panel.offsetWidth, height = panel.offsetHeight;
      const left = rect.left + (rect.width - width) / 2;
      const above = rect.top - height - 9;
      const top = above >= 8 ? above : rect.bottom + 9;
      panel.style.left = Math.max(8, Math.min(left, innerWidth - width - 8)) + 'px';
      panel.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + 'px';
    };
    panel.showModal();
    position();
    window.addEventListener('resize', position);
    return () => {
      window.removeEventListener('resize', position);
      panel.close();
      if (anchor.isConnected) anchor.focus({ preventScroll: true });
    };
  });
</script>

<dialog bind:this={panel} aria-label={copy.reactionPicker} class="menu" data-testid="chat-menu"
  oncancel={e => { e.preventDefault(); close(); }}
  onpointerdown={e => { e.stopPropagation(); if (e.target === panel) close(); }}
  oncontextmenu={e => e.preventDefault()}>
  {#if !muted || selected}
    <div class="tray">
      {#each emojis as key}
        {@const [glyph, label] = reactionOptions[key]}
        <button type="button" title={label} aria-label={label} aria-pressed={key === selected}
          disabled={busy || (muted && key !== selected)}
          onclick={() => { close(); choose(key); }}>{glyph}</button>
      {/each}
    </div>
  {/if}
  {#if remove}
    <button type="button" class="remove" data-testid={deleteTestid} disabled={busy}
      onclick={() => { close(); remove?.(); }}>{deleteLabel}</button>
  {/if}
</dialog>

<style>
  dialog { position: fixed; inset: auto; padding: 0; margin: 0; width: min(330px, 100vw - 16px);
    max-width: none; background: transparent; color: white; border: none; overflow: visible; }
  dialog::backdrop { background: #0005; }
  .tray, .remove { background: #292929; border: 1px solid #515151; border-radius: 40px;
    box-shadow: 0 4px 18px #0008; }
  .tray { display: grid; grid-template-columns: repeat(7,minmax(0,1fr)); padding: 5px; }
  button { background: transparent; padding: 0; margin: 0; min-height: 40px; border-radius: 50%;
    line-height: 1; font-size: clamp(21px, 7vw, 26px); }
  button[aria-pressed=true] { background: #594825; box-shadow: inset 0 0 0 2px var(--gold); }
  button:focus-visible { outline-offset: -1px; }
  .remove { display: block; color: #ff9a9a; font-size: 14px; width: auto; margin: 6px auto 0; padding: 0 16px; }
  @media (prefers-reduced-motion: no-preference) {
    .tray { animation: pop .14s ease-out; }
    button:hover { transform: scale(1.13); }
  }
  @keyframes pop { from { opacity: .4; transform: scale(.9); } }
</style>
