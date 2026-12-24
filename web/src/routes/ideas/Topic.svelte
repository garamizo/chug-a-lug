<script lang="ts">
  import { venuePhotos } from './venuePhotos';
  import ActionIcon from './ActionIcon.svelte';
  import { tick } from 'svelte';
  import { auth } from '$lib/pb';
  import { copy, ideas, type Idea } from '$lib/labels';
  import { fmtDateTime } from '$lib/time';
  import { failure, request, type Thread, type Total } from './feedback';

  let { item, numeral, message = $bindable(''), guest, total, ready, name = $bindable(), remember, update }: {
    item: Idea; numeral?: string; message?: string;
    guest: string; total: Total | undefined; ready: boolean;
    name: string; remember: (value: string) => void; update: (result: Total[]) => void;
  } = $props();
  const venue = $derived(item.venue);
  const photo = $derived(venue && venuePhotos[item.id]);
  let photoState = $state<'loading' | 'ready' | 'failed'>('loading');
  let opened = $state(false);
  let busy = $state(false);
  let pendingLike = $state(false);
  let thread = $state<Thread | null>(null);
  let posted = $state(false);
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
          posted = true;
        }
        update(result.totals);
        thread = result;
      }
    } catch (err) { error = failure(err); }
    finally { busy = false; pendingLike = false; }
  }

  let discussion: HTMLDivElement;
  async function toggle() {
    posted = false;
    opened = !opened;
    if (opened) {
      void run('thread');
      await tick();
      if (opened) discussion.scrollIntoView({ block: 'start' });
    }
  }
</script>

<article id="idea-{item.id}" data-testid="idea-{item.id}" class:opened class:rule={!!numeral}>
  {#if photo && photoState !== 'failed'}
    <div class="photo">
      {#if photoState === 'loading'}<span>{ideas.loadingPhoto}</span>{/if}
      <img src={photo.src} alt={ideas.venuePhoto(item.title)} referrerpolicy="no-referrer"
        onload={() => photoState = 'ready'} onerror={() => photoState = 'failed'} />
    </div>
  {/if}
  <button class="topic" disabled={pendingLike} aria-expanded={opened} aria-controls="discussion-{item.id}" onclick={toggle}>
    <span class="words">
      {#if venue}
        <span class="station">{venue.station}</span>
      {/if}
      {#if numeral}<span class="numeral" class:long={numeral.length > 2} aria-hidden="true">{numeral}</span>{/if}
      <span class="title">{item.title}</span>
      {#if venue}
        <span class="details"><b>★ {venue.rating.toFixed(1)}</b> {ideas.walk(venue.walkMin)}</span>
      {/if}
      {#if numeral}
        <span class="text">
          {#each item.text.split('**') as part, i}{#if i % 2}<strong>{part}</strong>{:else}{part}{/if}{/each}
        </span>
      {:else if item.text}
        <span class="text">{item.text}</span>
      {/if}
      {#if venue}<span class="address">{venue.address}</span>{/if}
    </span>
  </button>
  {#if venue}
    <div class="links">
      {#if photo}
        <a href={photo.site} target="_blank" rel="noreferrer">
          {#if photoState === 'failed'}{ideas.viewPhotos}
          {:else}{ideas.photo} {photo.source ? ideas.photoSources[photo.source] : item.title}{/if}
        </a>
      {/if}
      <a href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(venue.address + ', IL')} target="_blank" rel="noreferrer">{ideas.map} ↗</a>
    </div>
  {/if}
  <div class="actions">
    <button aria-pressed={!!total?.liked} onclick={() => run('like')} disabled={!ready || busy}>
      <ActionIcon like filled={total?.liked} />
      {total?.liked ? ideas.liked : ideas.like} {#if total?.likes}<span>{total.likes}</span>{/if}
    </button>
    <button disabled={pendingLike} aria-expanded={opened} aria-controls="discussion-{item.id}" onclick={toggle}>
      <ActionIcon />
      {opened ? (venue ? ideas.hideComments : ideas.close) : ideas.comment} {#if total?.comments}<span>{total.comments}</span>{/if}
    </button>
  </div>
  {#if error && !opened}<p role="alert" class="error">{error}</p>{/if}
  <div bind:this={discussion} id="discussion-{item.id}" hidden={!opened}>
    {#if opened}
      <h3>{item.title}</h3>
      <form onsubmit={e => { e.preventDefault(); if (message.trim()) void run('comment'); }}>
        {#if $auth.user}
          <p>{ideas.by($auth.user.name)}</p>
        {:else}
          <label>{ideas.nickname}<input placeholder={ideas.placeholder} bind:value={name} disabled={busy} maxlength="32" autocomplete="off" /></label>
        {/if}
        <label>{ideas.message}<textarea rows="2" oninput={() => posted = false} maxlength="2000" required bind:value={message} disabled={busy}></textarea></label>
        {#if error}<p role="alert" class="error">{error}</p>{/if}
        <button type="submit" disabled={busy || !ready || !message.trim()}>{ideas.send}</button>
      </form>
      {#if posted}<p role="status">{ideas.posted}</p>{/if}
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
  article { scroll-margin-top: calc(var(--top-bar, 64px) + 74px); background: #1d1e1f; border-radius: 15px; border: 1px solid #373838; margin: 0 0 14px; overflow-wrap: anywhere; }
  .address { font-weight: 400; font-size: 15px; color: #ccc; }
  article.opened { border-color: #ae8536; }
  .topic { text-align: left; padding: 0; margin: 0; color: inherit; background: none; border-radius: 15px; }
  .photo { height: min(71vw, 35dvh, 360px); position: relative; overflow: hidden; background: #101010;
    border-radius: 14px 14px 0 0; display: grid; place-items: center; color: #ccc; }
  .photo img { position: absolute; width: 100%; height: 100%; object-fit: contain; }
  .words { display: grid; gap: 6px; padding: 16px; }
  .title { font-size: 20px; letter-spacing: -.02em; line-height: 1.25; }
  .rule { border: 0; background: transparent; }
  .rule.opened { background: #251f19; box-shadow: 0 0 0 1px #ad8341; }
  .rule .topic { display: block; border: 1px solid #ad8341; background: linear-gradient(120deg, #f6dfab, #fff4d9 58%, #f9e5ba); color: #482519;
    border-radius: 15px; }
  .rule .words { grid-template-columns: auto 1fr; align-items: center; gap: 8px 10px; padding: 16px 16px 25px;
    outline: 1px solid #c39758; outline-offset: -6px; border-radius: 14px; }
  .numeral { color: #fff1cb; background: #793321; border-radius: 50%; border: 3px double #f4d799;
    font: bold 17px/32px Georgia, serif; width: 38px; text-align: center; white-space: nowrap; }
  .numeral.long { font-size: 13px; }
  .rule .title { font: bold clamp(21px, 5.6vw, 27px)/1.12 Georgia, serif; letter-spacing: -.025em; text-wrap: balance; }
  .rule .text { grid-column: 1 / -1; color: #35291f; line-height: 1.4; }
  .rule .text strong { display: inline-block; color: #752b15; font-weight: 800; }
  .station { color: #9ad8bd; font: 700 13px var(--mono); text-transform: uppercase; letter-spacing: .04em; }
  .details { color: #ddd; font-size: 14px; font-weight: 500; }
  .details b { color: var(--gold-soft); margin-right: 8px; }
  .text { font-size: 16px; font-weight: 400; line-height: 1.5; color: #d0d0d0; }
  .links { display: flex; flex-wrap: wrap; gap: 0 12px; align-items: center; margin: -12px 16px 6px; font-size: 13px; }
  .links a { padding: 10px 0; color: #bbb; }
  .links a:last-child { margin-left: auto; color: var(--gold-soft); white-space: nowrap; font-size: 15px; }
  .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 10px auto; }
  .rule .actions { position: relative; width: fit-content; margin: -14px auto 0; }
  .actions button, .refresh { display: flex; align-items: center; justify-content: center; gap: 6px; background: transparent;
    color: #eee; margin: 0; padding: 9px 3px; font-size: 16px; }
  .actions button { position: relative; width: auto; min-height: 28px; padding: 3px 8px; gap: 4px;
    font-size: 13px; line-height: 18px; border: 1px solid #af935f; background: #251f19; border-radius: 16px; }
  /* Extend the touch area beyond the small visible button. */
  .actions button::after { content: ''; position: absolute; inset: -6px -3px; }
  .actions :global(svg) { width: 14px; height: 14px; }
  .actions span { font-size: 12px; line-height: 16px; padding: 0 5px; border-radius: 10px; background: #ffffff20; }
  .actions [aria-pressed=true] span { background: #0002; }
  .actions [aria-pressed] { color: var(--gold-soft); border-color: #ac8233; }
  .actions [aria-pressed=true] { color: #211606; background: var(--gold-soft); }
  .actions [aria-expanded=true], .refresh { color: var(--gold-soft); }
  h3 { font-size: 17px; margin: 4px 0 0; color: #ffe2a0; }
  [role=status] { color: #9ad8bd; font-weight: bold; }
  article > div[id], article > .error { padding: 0 16px; }
  article > div[id] { scroll-margin-top: calc(var(--top-bar, 64px) + 132px); }
  article:not(.rule) > div[id] { scroll-margin-top: 105px; }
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
