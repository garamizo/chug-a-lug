<script lang="ts">
  import { onDestroy } from 'svelte';
  import ChatDate from '$lib/components/ChatDate.svelte';
  import ReactionPicker from '$lib/components/ReactionPicker.svelte';
  import ReactionCounts from '$lib/components/ReactionCounts.svelte';
  import { auth } from '$lib/pb';
  import { copy, ideas, type Emoji } from '$lib/labels';
  import { fmtTime } from '$lib/time';
  import { nameColour } from '$lib/chatColour';
  import { HoldMenu } from '$lib/live/holdMenu.svelte';
  import { photoUrl, type Reply } from './feedback';

  let { comments, busy, cheer, remove }: {
    comments: Reply[]; busy: boolean; cheer: (comment: Reply, emoji: Emoji) => void; remove: (id: string) => void;
  } = $props();
  const menu = new HoldMenu();
  onDestroy(() => menu.cancel());
</script>

<div class="log" role="feed" aria-label={copy.comments} aria-live="polite">
  {#each comments as c, i (c.id)}
    <ChatDate at={c.created} previous={comments[i - 1]?.created}/>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <article class:mine={c.mine} class:reacted={!!c.likes} class:open={menu.openFor === c.id} tabindex="0" title={copy.chatHoldHint}
      onpointerdown={e => menu.start(e, c.id)}
      onpointermove={e => menu.move(e)} onpointerup={() => menu.cancel()} onpointerleave={() => menu.cancel()}
      onpointercancel={() => menu.cancel()} oncontextmenu={e => { e.preventDefault(); menu.open(c.id); }}
      onkeydown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); menu.open(c.id); } }}>
      <div class="who" style:color={nameColour(c.name)}>
        <span>{c.name || ideas.anonymous}</span>
        {#if c.member}
          <svg role="img" aria-label={ideas.member} viewBox="0 0 24 24" width="16" height="16">
            <title>{ideas.member}</title>
            <path fill="#1d9bf0" d="M12 0 15 2.1 18 1.6 19.6 4.4 22.4 6 21.9 9 24 12 21.9 15 22.4 18 19.6 19.6 18 22.4 15 21.9 12 24 9 21.9 6 22.4 4.4 19.6 1.6 18 2.1 15 0 12 2.1 9 1.6 6 4.4 4.4 6 1.6 9 2.1Z"/>
            <path d="m6.6 12 3.6 3.6 7.2-7.2" fill="none" stroke="white" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        {/if}
      </div>
      {#if c.photo}
        <a onclick={e => { if (menu.openFor) e.preventDefault(); }} href={photoUrl(c)} target="_blank" rel="noreferrer">
          <img src={photoUrl(c, true)} alt={ideas.publicPhoto} loading="lazy" width="160" height="120"/>
        </a>
      {/if}
      <p>{c.body}<time datetime={c.created}>{fmtTime(c.created)}</time></p>
      <ReactionCounts counts={c.counts} selected={c.reaction}/>
      {#if menu.openFor === c.id}
        <ReactionPicker selected={c.reaction} {busy} close={() => menu.close()} choose={key => cheer(c, key)}
          remove={$auth.user?.is_admin ? () => remove(c.id) : undefined} deleteLabel={copy.remove}/>
      {/if}
    </article>
  {/each}
</div>

<style>
  .log { display: flex; flex-direction: column; gap: 4px; }
  article { align-self: flex-start; max-width: 90%; min-width: 88px; padding: 5px 9px 3px;
    background: #22201c; border-radius: 3px 10px 10px 10px; font-size: 15px;
    -webkit-touch-callout: none; user-select: none; touch-action: manipulation; }
  article.mine { align-self: flex-end; background: #3a2f17; border-radius: 10px 3px 10px 10px; }
  article.open { outline: 2px solid var(--gold); }
  .who svg { vertical-align: -3px; margin-left: 1px; }
  .who { font-weight: 400; overflow-wrap: anywhere; font-size: 13px; line-height: 1.3; }
  p { margin: 0; white-space: pre-wrap; line-height: 1.35; color: #e8e2d6; }
  .reacted { margin-bottom: 13px; }
  time { float: right; margin: 4px 0 0 9px; color: #c5bda9; font-size: 11px; font-variant-numeric: tabular-nums; }
  p { display: flow-root; overflow-wrap: anywhere; }
  img { display: block; max-width: 100%; object-fit: cover; border-radius: 8px; margin-block: 4px; }
</style>
