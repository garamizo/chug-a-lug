<script lang="ts">
  import { venuePhotos } from './venuePhotos';
  import ActionIcon from './ActionIcon.svelte';
  import { tick } from 'svelte';
  import { currentSession, pb } from '$lib/pb';
  import { copy, ideas, type Idea } from '$lib/labels';
  import ChatBox from '$lib/components/ChatBox.svelte';
  import Replies from './Replies.svelte';
  import { uploadBatch } from '$lib/live/upload';
  import { failure, identity, request, sharePhoto, type Reply, type Thread, type Total } from './feedback';

  let { item, numeral, message = $bindable(''), guest, total, ready, update }: {
    item: Idea; numeral?: string; message?: string;
    guest: string; total: Total | undefined; ready: boolean;
    update: (result: Total[]) => void;
  } = $props();
  const venue = $derived(item.venue);
  const photo = $derived(venue && venuePhotos[item.id]);
  let photoState = $state<'loading' | 'ready' | 'failed'>('loading');
  let opened = $state(false);
  let busy = $state(false);
  let pendingLike = $state(false);
  let thread = $state<Thread | null>(null);
  let uploading = $state(false);
  let error = $state('');

  async function run(action: 'thread' | 'like' | 'comment' | 'remove', value = '') {
    if (busy) return;
    if (action === 'remove' && !confirm(ideas.remove)) return;
    const topic = item.id;
    busy = true;
    pendingLike = action === 'like';
    error = '';
    try {
      if (action === 'thread') {
        const page = await request('thread', guest, { topic, before: value });
        update(page.totals);
        thread = value && thread ? { comments: [...thread.comments, ...page.comments], next: page.next } : page;
      } else if (action === 'like') {
        const result = await request('like', guest, { topic, liked: !total?.liked });
        update(result.totals);
      } else {
        const result = action === 'comment'
          ? await request('comment', guest, { topic, body: value, asGuest: !$identity.member, name: $identity.member ? undefined : $identity.name })
          : await request('remove', guest, { topic, id: value });
        update(result.totals);
        thread = result;
      }
    } catch (err) {
      error = failure(err);
      if (action === 'comment') throw err; // ChatBox restores the draft.
    }
    finally { busy = false; pendingLike = false; }
  }

  async function cheer(comment: Reply) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      const counts = await request('cheer', guest, { topic: item.id, id: comment.id, liked: !comment.liked });
      Object.assign(comment, counts);
    } catch (err) { error = failure(err); }
    finally { busy = false; }
  }

  async function files(list: File[]) {
    if (busy || !$identity.member) return;
    const token = pb.authStore.token;
    const topic = item.id;
    busy = uploading = true;
    error = '';
    try {
      error = await uploadBatch(list, async file => {
        const result = await sharePhoto(topic, guest, file, () => $identity.member && currentSession(token));
        update(result.totals);
        thread = result;
      }, async () => {});
    } finally { busy = uploading = false; }
  }

  let discussion: HTMLDivElement;
  async function toggle() {
    opened = !opened;
    if (opened) {
      void run('thread');
      await tick();
      if (opened && discussion?.isConnected) {
        const target = numeral ? discussion.parentElement : discussion;
        target?.scrollIntoView({ block: 'start' });
      }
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
      <div class="compose">
        <ChatBox bind:text={message} onsend={body => run('comment', body)} photosOnly
          onfiles={$identity.member ? files : undefined} busy={busy || !ready} sendDisabled={busy || !ready}
          status={uploading ? copy.uploading : undefined} maxlength={2000} placeholder={copy.commentPlaceholder}
          inputTestid={'comment-' + item.id} sendTestid={'send-' + item.id}
          fileTestid={'photo-' + item.id} cameraTestid={'camera-' + item.id} />
      </div>
      {#if error}<p role="alert" class="error">{error}</p>{/if}
      {#if thread}
        <Replies comments={thread.comments} {busy} {cheer} remove={id => run('remove', id)}/>
        {#if thread.next}
          <button class="secondary" disabled={busy} onclick={() => run('thread', thread?.next)}>{ideas.more}</button>
        {/if}
      {:else if busy}
        <p>{ideas.loading}</p>
      {/if}
    {/if}
  </div>
</article>

<style>
  article { scroll-margin-top: calc(var(--top-bar, 64px) + 10px); background: #1d1e1f; border-radius: 15px; border: 1px solid #373838; margin: 0 0 14px; overflow-wrap: anywhere; }
  .address { font-weight: 400; font-size: 15px; color: #ccc; }
  article.opened { border-color: #ae8536; }
  .topic { text-align: left; padding: 0; margin: 0; color: inherit; background: none; border-radius: 15px; }
  .photo { height: min(71vw, 35dvh, 360px); position: relative; overflow: hidden; background: #101010;
    border-radius: 14px 14px 0 0; display: grid; place-items: center; color: #ccc; }
  .photo img { position: absolute; width: 100%; height: 100%; object-fit: contain; }
  .words { display: grid; gap: 6px; padding: 16px; }
  .title { font-size: 20px; letter-spacing: -.02em; line-height: 1.25; }
  .rule { border: 0; background: transparent; }
  .rule.opened { background: #181818; box-shadow: 0 0 0 1px #ad8341; }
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
  .actions button { display: flex; align-items: center; justify-content: center; color: #eee;
    margin: 0; position: relative; width: auto; min-height: 28px; padding: 3px 8px; gap: 4px;
    font-size: 13px; line-height: 18px; border: 1px solid #af935f; background: #251f19; border-radius: 16px; }
  /* Extend the touch area beyond the small visible button. */
  .actions button::after { content: ''; position: absolute; inset: -6px -3px; }
  .actions :global(svg) { width: 14px; height: 14px; }
  .actions span { font-size: 12px; line-height: 16px; padding: 0 5px; border-radius: 10px; background: #ffffff20; }
  .actions [aria-pressed=true] span { background: #0002; }
  .actions [aria-pressed] { color: var(--gold-soft); border-color: #ac8233; }
  .actions [aria-pressed=true] { color: #211606; background: var(--gold-soft); }
  .actions [aria-expanded=true] { color: var(--gold-soft); }
  article > div[id], article > .error { padding: 0 10px 10px; }
  article:not(.rule) > div[id] { scroll-margin-top: 60px; }
  .compose :global(.composer) { margin: 0; background: transparent; position: static; }
  .error { margin: 4px 0; }
</style>
