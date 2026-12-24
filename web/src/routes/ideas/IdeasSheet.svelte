<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import SheetClose from '$lib/components/SheetClose.svelte';

  let { title, closeLabel, onclose, edge, children }: {
    title: string; closeLabel: string; onclose: () => void; edge?: Snippet; children: Snippet;
  } = $props();
  let dialog: HTMLDialogElement;
  onMount(() => {
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  });
</script>

<dialog bind:this={dialog} class="sheet" aria-label={title} oncancel={e => { e.preventDefault(); onclose(); }}
  onclick={e => { if (e.target === dialog) onclose(); }}>
  {@render edge?.()}
  <SheetClose label={closeLabel} onclick={onclose} testid="ideas-sheet-close" />
  <div class="body">
    <div class="grab"></div>
    {@render children()}
  </div>
</dialog>

<style>
  .sheet { margin: auto auto 0; width: 100%; max-width: 760px; max-height: none; padding: 0;
    border: 1px solid #3a3a3a; border-bottom: 0; border-radius: 22px 22px 0 0; background: #181818; color: #eee; overflow: visible; }
  .body { max-height: 88dvh; padding: 8px 16px calc(20px + env(safe-area-inset-bottom)); border-radius: 22px 22px 0 0;
    overflow-y: auto; overscroll-behavior: contain; overflow-wrap: anywhere; }
  :global(html:has(dialog.sheet[open])) { overflow: hidden; }
  .sheet[open] { animation: up .22s ease-out; }
  .sheet::backdrop { background: #000a; backdrop-filter: blur(3px); }
  @keyframes up { from { transform: translateY(40px); opacity: .4; } }
  @media (prefers-reduced-motion: reduce) { .sheet[open] { animation: none; } }
  .grab { width: 44px; height: 5px; border-radius: 3px; background: #555; margin: 4px auto 10px; }
</style>
