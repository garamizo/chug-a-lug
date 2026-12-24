<script lang="ts">
  import { onDestroy } from 'svelte';
  import CountIcon from '$lib/components/CountIcon.svelte';
  import { auth } from '$lib/pb';
  import { copy, ideas, labels } from '$lib/labels';
  import { fmtDateTime } from '$lib/time';
  import { nameColour } from '$lib/chatColour';
  import { HoldMenu } from '$lib/live/holdMenu.svelte';
  import { photoUrl, type Reply } from './feedback';

  let { comments, busy, cheer, remove }: {
    comments: Reply[]; busy: boolean; cheer: (comment: Reply) => void; remove: (id: string) => void;
  } = $props();
  const menu = new HoldMenu();
  onDestroy(() => menu.cancel());
</script>

<svelte:window onpointerdown={e => menu.closeOutside(e)} onkeydown={e => {
  if (e.key === 'Escape' && menu.openFor) { e.preventDefault(); menu.close(); }
}} />

<div class="log" role="feed" aria-label={copy.comments} aria-live="polite">
  {#each comments as c (c.id)}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <article class:mine={c.mine} class:open={menu.openFor === c.id} tabindex="0" title={ideas.holdHint}
      onpointerdown={e => { if (!(e.target as Element).closest('button')) menu.start(e, c.id); }}
      onpointermove={e => menu.move(e)} onpointerup={() => menu.cancel()} onpointerleave={() => menu.cancel()}
      onpointercancel={() => menu.cancel()} oncontextmenu={e => { e.preventDefault(); menu.open(c.id); }}
      onkeydown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); menu.open(c.id); } }}>
      <div class="who" style:color={nameColour(c.name)}>
        {#if c.member}<strong>{c.name}</strong>{:else}{c.name || ideas.anonymous}{/if}
      </div>
      {#if c.photo}
        <a href={photoUrl(c)} target="_blank" rel="noreferrer">
          <img src={photoUrl(c, true)} alt={ideas.publicPhoto} loading="lazy" width="160" height="120"/>
        </a>
      {/if}
      {#if c.body}<p>{c.body}</p>{/if}
      <div class="meta">
        <button class="reaction" aria-label={ideas.likeComment} aria-pressed={c.liked}
          disabled={busy} onclick={() => cheer(c)}>
          <CountIcon kind="heart" filled={c.liked} count={c.likes}/>
        </button>
        <time datetime={c.created}>{fmtDateTime(c.created)}</time>
      </div>
      {#if menu.openFor === c.id}
        <div class="menu">
          <button aria-pressed={c.liked} disabled={busy} onclick={() => { menu.close(); cheer(c); }}>
            <CountIcon kind="heart" filled={c.liked} count={c.likes}/> {labels.like}
          </button>
          {#if $auth.user?.is_admin}
            <button disabled={busy} onclick={() => { menu.close(); remove(c.id); }}>{copy.remove}</button>
          {/if}
        </div>
      {/if}
    </article>
  {/each}
</div>

<style>
  .log { display: flex; flex-direction: column; gap: 4px; }
  article { align-self: flex-start; max-width: 90%; min-width: min(178px, 90%); padding: 5px 9px 3px;
    background: #22201c; border-radius: 3px 10px 10px 10px; font-size: 15px;
    -webkit-touch-callout: none; user-select: none; touch-action: manipulation; }
  article.mine { align-self: flex-end; background: #3a2f17; border-radius: 10px 3px 10px 10px; }
  article.open { outline: 2px solid var(--gold); }
  .who { font-size: 13px; line-height: 1.3; }
  p { margin: 0; white-space: pre-wrap; line-height: 1.35; color: #e8e2d6; }
  .meta, .menu { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
  time { font-size: 11px; color: #c5bda9; font-variant-numeric: tabular-nums; }
  button { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; width: auto; margin: 0; padding: 3px 8px; background: transparent; color: var(--gold-soft);
    font-size: 13px; border: 1px solid #73623c; border-radius: 18px; }
  .reaction { min-width: 34px; min-height: 30px; border-color: transparent; padding: 2px 4px; }
  button[aria-pressed=true] { border-color: var(--gold); background: #50390c; }
  .menu { margin: 5px 0; flex-wrap: wrap; }
  img { display: block; max-width: 100%; object-fit: cover; border-radius: 8px; margin-block: 4px; }
</style>
