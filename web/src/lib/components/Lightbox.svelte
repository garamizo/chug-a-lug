<script lang="ts">
  // Full-screen Freight and venue photos. Swiping is the browser's own scroll snapping; pinch zoom
  // is the browser's own zoom. Back closes it.
  import { page } from '$app/state';
  import { copy } from '$lib/labels';
  import { closeLightbox } from '$lib/nav';
  import { privateUrl } from '$lib/files.svelte';
  import { untrack } from 'svelte';
  import type { LightboxItem } from '$lib/types';
  const box = $derived(page.state.lightbox);
  let dialog = $state<HTMLDialogElement>();
  let track = $state<HTMLDivElement>();
  $effect(() => {
    if (!dialog) return;
    if (box && !dialog.open) dialog.showModal();
    else if (!box && dialog.open) dialog.close();
  });
  $effect(() => { if (box && track) track.scrollTo({ left: track.clientWidth * box.index }); });
  // A media source holds steady once shown: a token renewal (every pageshow, online and ~45 minutes) would
  // otherwise restart a playing video and refetch every picture. It follows the token only before
  // the first one arrives, and takes a fresh one when loading fails (an expired token).
  let reloads = $state<Record<string, number>>({});
  function src(item: LightboxItem, thumb?: string): string {
    void reloads[item.record.id + '/' + item.file];
    const options = thumb ? { thumb } : {};
    return untrack(() => privateUrl(item.record, item.file, options)) || privateUrl(item.record, item.file, options);
  }
  const reload = (item: LightboxItem) => { const key = item.record.id + '/' + item.file; reloads[key] = (reloads[key] ?? 0) + 1; };
</script>

<!-- A native modal dialog: opened after the stop sheet's own showModal(), it stacks above it in the
     top layer and makes the sheet inert until it closes. A plain div would sit behind the sheet. -->
<dialog bind:this={dialog} class="lightbox" aria-label={copy.photoViewer} data-testid="lightbox"
  oncancel={(e) => { e.preventDefault(); closeLightbox(); }}>
  {#if box}
    <button type="button" class="close" onclick={closeLightbox} aria-label={copy.closeViewer} data-testid="lightbox-close">✕</button>
    <div class="track" bind:this={track}>
      {#each box.items as item, i (i)}
        <figure>
          {#if item.kind === 'video'}<!-- svelte-ignore a11y_media_has_caption --><video src={src(item)} controls playsinline preload={i === box.index ? 'metadata' : 'none'} onerror={() => reload(item)}></video>
          {:else}<img src={src(item, item.thumb)} alt="" loading="lazy" decoding="async" onerror={() => reload(item)} />{/if}
          <!-- Downloads open separately, so a failed request cannot trigger the viewer's retry. -->
          <figcaption>{#if item.caption}{item.caption} · {/if}<a href={privateUrl(item.record, item.file) || undefined} target="_blank" rel="noopener" download>{copy.downloadOriginal}</a></figcaption>
        </figure>
      {/each}
    </div>
  {/if}
</dialog>

<style>
  .lightbox { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: #000; color: #fff; }
  .lightbox::backdrop { background: #000; }
  .close { position: absolute; top: max(12px, env(safe-area-inset-top)); right: 12px; z-index: 1; width: 48px; height: 48px;
    margin: 0; padding: 0; border-radius: 50%; background: rgba(0,0,0,.6); color: #fff; border: 1px solid #555; }
  .track { display: flex; height: 100%; overflow-x: auto; scroll-snap-type: x mandatory; }
  figure { flex: 0 0 100%; margin: 0; scroll-snap-align: center; display: flex; flex-direction: column; justify-content: center; }
  img, video { width: 100%; max-height: 85dvh; object-fit: contain; }
  figcaption { color: #bbb; font-size: 13px; text-align: center; padding: 10px 16px; }
</style>
