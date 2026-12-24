<script lang="ts">
  import { tick } from 'svelte';
  import { auth } from '$lib/pb';
  import { copy, ideas, type Idea } from '$lib/labels';
  import { fmtDateTime } from '$lib/time';
  import { walkMinutes } from '$lib/geo';
  import { failure, request, type Thread, type Total } from './feedback';

  let { item, guest, total, ready, name = $bindable(), remember, update }: {
    item: Idea; guest: string; total: Total | undefined; ready: boolean;
    name: string; remember: (value: string) => void; update: (result: Total[]) => void;
  } = $props();
  const venue = $derived(item.venue);
  let photoFailed = $state(false);
  let opened = $state(false);
  let busy = $state(false);
  let pendingLike = $state(false);
  let thread = $state<Thread | null>(null);
  let message = $state('');
  let error = $state('');

  async function run(action: 'thread' | 'like' | 'comment' | 'remove', id = '') {
    if (busy) return;
    if (action === 'remove' && !confirm(ideas.remove)) return;
    const topic = item.id;
    busy = true;
    pendingLike = action === 'like';
    error = '';
    try {
      if (action === 'thread') {
        const page = await request('thread', guest, { topic, before: id });
        update(page.totals);
        thread = id && thread ? { comments: [...thread.comments, ...page.comments], next: page.next } : page;
      } else if (action === 'like') {
        const result = await request('like', guest, { topic, liked: !total?.liked });
        update(result.totals);
      } else {
        const result = action === 'comment'
          ? await request('comment', guest, { topic, body: message.trim(), name: $auth.user ? undefined : name })
          : await request('remove', guest, { topic, id });
        if (action === 'comment') {
          if (!$auth.user) remember(name);
          message = '';
        }
        update(result.totals);
        thread = result;
      }
    } catch (err) { error = failure(err); }
    finally { busy = false; pendingLike = false; }
  }

  let discussion: HTMLDivElement;
  async function toggle() {
    opened = !opened;
    if (opened) {
      void run('thread');
      await tick();
      if (opened) discussion.scrollIntoView({ block: 'start' });
    }
  }
</script>

<article data-testid="idea-{item.id}" class:opened>
  <button class="topic" disabled={pendingLike} aria-expanded={opened} aria-controls="discussion-{item.id}" onclick={toggle}>
    {#if venue?.photo && !photoFailed}
      <img src={venue.photo} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={() => photoFailed = true} />
    {/if}
    <span class="words">
      {#if venue}
        <span class="station">{venue.station}</span>
      {/if}
      <span class="title">{item.title}</span>
      {#if venue}
        <span class="details"><b>★ {venue.rating.toFixed(1)}</b> {ideas.walk(walkMinutes(venue.meters), venue.meters)}</span>
      {/if}
      <span class="text">{item.text}</span>
    </span>
  </button>
  {#if venue}
    <div class="links">
      {#if venue.site && !photoFailed}
        <a href={venue.site} target="_blank" rel="noreferrer">{ideas.photo} {item.title}</a>
      {/if}
      <a href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(venue.address + ', IL')} target="_blank" rel="noreferrer">{ideas.map} ↗</a>
    </div>
  {/if}
  <div class="actions">
    <button aria-pressed={!!total?.liked} onclick={() => run('like')} disabled={!ready || busy}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3 12C-3 5 6-1 12 6c6-7 15-1 9 6z"/></svg>
      {total?.liked ? ideas.liked : ideas.like} {total?.likes || ''}
    </button>
    <button disabled={pendingLike} aria-expanded={opened} aria-controls="discussion-{item.id}" onclick={toggle}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v13H10l-6 4zM8 9h8M8 13h5"/></svg>
      {ideas.comment} {total?.comments || ''}
    </button>
  </div>
  {#if error && !opened}<p role="alert" class="error">{error}</p>{/if}
  <div bind:this={discussion} id="discussion-{item.id}" hidden={!opened}>
    {#if opened}
      <form onsubmit={e => { e.preventDefault(); if (message.trim()) void run('comment'); }}>
        {#if $auth.user}
          <p>{ideas.by($auth.user.name)}</p>
        {:else}
          <label>{ideas.nickname}<input placeholder={ideas.placeholder} bind:value={name} disabled={busy} maxlength="32" autocomplete="off" /></label>
        {/if}
        <label>{ideas.message}<textarea rows="3" maxlength="2000" required bind:value={message} disabled={busy}></textarea></label>
        {#if error}<p role="alert" class="error">{error}</p>{/if}
        <button type="submit" disabled={busy || !ready || !message.trim()}>{ideas.send}</button>
      </form>
      {#if thread}
        {#each thread.comments as comment (comment.id)}
          <div class="reply">
            <strong>{comment.name || ideas.anonymous}</strong>
            {#if comment.name && !comment.member}<small>{ideas.guest}</small>{/if}
            <time datetime={comment.created}>{fmtDateTime(comment.created)}</time>
            <p>{comment.body}</p>
            {#if $auth.user?.is_admin}
              <button class="link" disabled={busy} onclick={() => run('remove', comment.id)}>{copy.remove}</button>
            {/if}
          </div>
        {:else}
          <p>{ideas.empty}</p>
        {/each}
        {#if thread.next}
          <button class="secondary" disabled={busy} onclick={() => run('thread', thread?.next)}>{ideas.more}</button>
        {/if}
      {:else if busy}
        <p>{ideas.loading}</p>
      {/if}
      <button class="refresh" disabled={busy} onclick={() => run('thread')}>{ideas.refresh}</button>
    {/if}
  </div>
</article>

<style>
  article { background: #1d1e1f; border-radius: 15px; border: 1px solid #373838; margin: 0 0 14px; overflow-wrap: anywhere; }
  article.opened { border-color: #ae8536; }
  .topic { text-align: left; padding: 0; margin: 0; color: inherit; background: none; border-radius: 15px; }
  img { width: 100%; display: block; aspect-ratio: 2.25; object-fit: cover; border-radius: 14px 14px 0 0; }
  .words { display: grid; gap: 6px; padding: 16px; }
  .title { font-size: 20px; letter-spacing: -.02em; line-height: 1.25; }
  .station { color: #9ad8bd; font: 700 13px var(--mono); text-transform: uppercase; letter-spacing: .04em; }
  .details { color: #ddd; font-size: 14px; font-weight: 500; }
  .details b { color: var(--gold-soft); margin-right: 8px; }
  .text { font-size: 16px; font-weight: 400; line-height: 1.5; color: #d0d0d0; }
  .links { display: flex; gap: 12px; align-items: center; margin: -12px 16px 6px; font-size: 13px; }
  .links a { padding: 10px 0; color: #bbb; }
  .links a:last-child { margin-left: auto; color: var(--gold-soft); white-space: nowrap; font-size: 15px; }
  .actions { display: flex; border-top: 1px solid #393939; }
  .actions button, .refresh { display: flex; align-items: center; justify-content: center; gap: 7px; background: transparent;
    color: #eee; margin: 0; padding: 10px 4px; font-size: 16px; }
  .actions button + button { border-left: 1px solid #393939; border-radius: 0 0 14px 0; }
  .actions [aria-pressed=true], .actions [aria-expanded=true], .refresh { color: var(--gold-soft); }
  svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linejoin: round; }
  [aria-pressed=true] svg { fill: currentColor; }
  article > div[id], article > .error { padding: 0 16px; }
  article > div[id] { scroll-margin-top: calc(var(--top-bar, 64px) + 116px); }
  form { margin: 0 0 16px; }
  label:focus-within { outline: none; }
  label { margin-top: 10px; font-weight: 600; }
  textarea, input { background: #111; padding: 12px; font: 16px/1.45 system-ui; width: 100%; border: 1px solid #666;
    border-radius: 9px; color: #fff; margin: 6px 0 0; resize: vertical; }
  .reply { border-top: 1px solid #444; padding: 14px 0; }
  small { font-size: 12px; margin-left: 6px; color: #9ad8bd; }
  time { display: block; font-size: 13px; color: #bbb; margin-top: 3px; }
  .reply p { white-space: pre-wrap; color: #eee; margin: 6px 0 0; }
  .refresh { font-size: 15px; }
</style>
