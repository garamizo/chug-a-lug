<script lang="ts">
  import { venuePhotos } from './venuePhotos';
  import CountIcon from '$lib/components/CountIcon.svelte';
  import IdeasSheet from './IdeasSheet.svelte';
  import { tick } from 'svelte';
  import { currentSession, pb } from '$lib/pb';
  import { copy, ideas, type Idea } from '$lib/labels';
  import ChatBox from '$lib/components/ChatBox.svelte';
  import Replies from './Replies.svelte';
  import { uploadBatch } from '$lib/live/upload';
  import { failure, identity, request, sharePhoto, type Reply, type Thread, type Total } from './feedback';

  let { item, number, message = $bindable(''), guest, total, ready, update }: {
    item: Idea; number?: number; message?: string;
    guest: string; total: Total | undefined; ready: boolean;
    update: (result: Total[]) => void;
  } = $props();
  const venue = $derived(item.venue);
  const photo = $derived(venue && venuePhotos[item.id]);
  let photoState = $state<'loading' | 'ready' | 'failed'>('loading');
  let opened = $state(false);
  const vote = $derived(total?.liked ? ideas.liked : ideas.like);
  const comment = $derived(opened && venue ? ideas.hideComments : ideas.comment);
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

  let discussion = $state<HTMLDivElement>();
  async function toggle() {
    opened = !opened;
    if (opened) {
      void run('thread');
      if (venue) {
        await tick();
        if (opened) discussion?.scrollIntoView({ block: 'start' });
      }
    }
  }
</script>

<article id="idea-{item.id}" data-testid="idea-{item.id}" class:rule={!!number}>
  {#if photo && photoState !== 'failed'}
    <div class="photo">
      {#if photoState === 'loading'}<span>{ideas.loadingPhoto}</span>{/if}
      <img src={photo.src} alt={ideas.venuePhoto(item.title)} referrerpolicy="no-referrer"
        onload={() => photoState = 'ready'} onerror={() => photoState = 'failed'} />
    </div>
  {/if}
  <button class="topic" disabled={pendingLike} aria-haspopup={number ? 'dialog' : undefined}
    aria-expanded={venue ? opened : undefined} onclick={toggle}>
    <span class="words">
      {#if venue}
        <span class="station">{venue.station}</span>
      {/if}
      {#if number}<span class="number" aria-hidden="true">{number}</span>{/if}
      <span class="title">{item.title}</span>
      {#if venue}
        <span class="details"><b>★ {venue.rating.toFixed(1)}</b> {ideas.walk(venue.walkMin)}</span>
      {/if}
      {#if number}
        <span class="text">{@render description()}</span>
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
    <button aria-pressed={!!total?.liked} onclick={() => run('like')} disabled={!ready || busy}
      aria-label={vote + ' ' + (total?.likes ?? 0)} title={vote}>
      <CountIcon kind="heart" filled={total?.liked} count={total?.likes ?? 0}/>
      {#if venue}{vote}{/if}
    </button>
    <button disabled={pendingLike} aria-expanded={venue ? opened : undefined} aria-haspopup={number ? 'dialog' : undefined}
      aria-label={comment + ' ' + (total?.comments ?? 0)} title={comment} onclick={toggle}>
      <CountIcon kind="comment" count={total?.comments ?? 0}/>
      {#if venue}{comment}{/if}
    </button>
  </div>
  {#if error && !opened}<p role="alert" class="error">{error}</p>{/if}
  {#if opened}
    {#if number}
      <IdeasSheet title={item.title} closeLabel={ideas.close} onclose={() => opened = false}>
        <h2>{item.title}</h2>
        <p class="summary">{@render description()}</p>
        {@render conversation()}
      </IdeasSheet>
    {:else}
      <div bind:this={discussion} class="discussion">{@render conversation()}</div>
    {/if}
  {/if}
</article>

{#snippet description()}
  {#each item.text.split('**') as part, i}{#if i % 2}<strong>{part}</strong>{:else}{part}{/if}{/each}
{/snippet}

{#snippet conversation()}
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
{/snippet}

<style>
  article { scroll-margin-top: calc(var(--top-bar, 64px) + 10px); background: #1d1e1f; border-radius: 15px; border: 1px solid #373838; margin: 0 0 14px; overflow-wrap: anywhere; }
  .address { font-weight: 400; font-size: 15px; color: #ccc; }
  .topic { text-align: left; padding: 0; margin: 0; color: inherit; background: none; border-radius: 15px; }
  .photo { height: min(71vw, 35dvh, 360px); position: relative; overflow: hidden; background: #101010;
    border-radius: 14px 14px 0 0; display: grid; place-items: center; color: #ccc; }
  .photo img { position: absolute; width: 100%; height: 100%; object-fit: contain; }
  .words { display: grid; gap: 6px; padding: 16px; }
  .title { font-size: 20px; letter-spacing: -.02em; line-height: 1.25; }
  .rule { position: relative; margin: 0; border: 0; background: transparent; border-radius: 0; }
  .rule .actions { --badge: #073760; --badge-ink: white; --zero: #d5e1e6; --zero-ink: #234563; }
  .rule:not(:first-of-type) { border-top: 1px solid #cad3d6; }
  .rule .topic { display: block; color: #0b365d; border-radius: 0; }
  .rule .topic:hover { background: #eef2ea; }
  .rule .words { position: relative; padding: 10px 13px 12px 52px; gap: 3px; }
  .rule .words::before { content: ''; position: absolute; inset: -1px auto -1px 24px; width: 4px; background: #08744f; }
  .rule:first-of-type .words::before { top: 22px; }
  .rule:last-of-type .words::before { bottom: auto; height: 22px; }
  .number { position: absolute; left: 11px; top: 10px; width: 30px; border-radius: 50%; font: 800 15px/24px var(--mono);
    border: 3px solid #08744f; background: #fff; color: #07563e; text-align: center; }
  .rule .title { font: 800 clamp(17px, 4.6vw, 20px)/1.15 system-ui; padding-right: 80px;
    min-height: 30px; display: flex; align-items: center; }
  .rule .text { color: #203341; line-height: 1.38; font-size: 15px; }
  .rule .text strong { color: #004b79; font-weight: 800; display: inline-block; }
  h2 { font-size: 21px; margin: 6px 0; }
  .summary { margin: 4px 0 8px; color: #eee; line-height: 1.4; }
  .summary strong { color: var(--gold-soft); }
  .station { color: #9ad8bd; font: 700 13px var(--mono); text-transform: uppercase; letter-spacing: .04em; }
  .details { color: #ddd; font-size: 14px; font-weight: 500; }
  .details b { color: var(--gold-soft); margin-right: 8px; }
  .text { font-size: 16px; font-weight: 400; line-height: 1.5; color: #d0d0d0; }
  .links { display: flex; flex-wrap: wrap; gap: 0 12px; align-items: center; margin: -12px 16px 6px; font-size: 13px; }
  .links a { padding: 10px 0; color: #bbb; }
  .links a:last-child { margin-left: auto; color: var(--gold-soft); white-space: nowrap; font-size: 15px; }
  .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 10px auto; }
  .actions button { display: inline-flex; align-items: center; justify-content: center; color: var(--gold-soft);
    margin: 0; width: auto; min-height: 28px; padding: 0 10px; gap: 4px; background: transparent; font-size: 14px; }
  .rule .actions { position: absolute; right: 6px; top: 3px; margin: 0; gap: 0; }
  .rule .actions button { width: 40px; min-height: 40px; padding: 0; color: #17466c; }
  .rule .actions [aria-pressed=true] { color: #bd302b; }
  .rule .topic:focus-visible, .rule .actions button:focus-visible { outline: 3px solid #085384; outline-offset: -3px; }
  .discussion { padding: 0 10px 10px; scroll-margin-top: 60px; }
  .compose :global(.composer) { margin: 0; background: transparent; position: static; }
  .error { margin: 4px 10px; }
  .rule > .error { color: #962220; margin-left: 52px; }
</style>
