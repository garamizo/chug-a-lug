<script lang="ts">
  import ChatDate from '$lib/components/ChatDate.svelte';
  import ReactionPicker from '$lib/components/ReactionPicker.svelte';
  import ReactionCounts from '$lib/components/ReactionCounts.svelte';
  import { onDestroy } from 'svelte';
  import { fileItem, privateUrl } from '$lib/files.svelte';
  // The crew's shared thread: Tab activity, Bulletins, photos, milestones and what people type.
  // Only Conductor Bulletins are ever pinned; a message is just a message.
  import { ClientResponseError } from 'pocketbase';
  import { SvelteSet } from 'svelte/reactivity';
  import { pb, auth } from '$lib/pb';
  import { clientClock } from '$lib/sim/clock.svelte';
  import { copy, drinkIcons, type Emoji, proofCaption } from '$lib/labels';
  import { fmtTime } from '$lib/time';
  import { chatEntries, reactionSummary, spikeEntries, type ChatEntry } from '$lib/live/chat';
  import { milestones } from '$lib/live/milestones';
  import { muteEntries } from '$lib/live/mutes';
  import { liveDay } from '$lib/live/day.svelte';
  import { openLightbox } from '$lib/nav';
  import type { LightboxItem } from '$lib/types';
  import { nameColour } from '$lib/chatColour';
  import { HoldMenu } from '$lib/live/holdMenu.svelte';
  import { hookCode } from '$lib/routeTitle';
  import { isMuted } from '$lib/roles';
  import ChatBox from './ChatBox.svelte';

  let { itineraryId, userId, onfiles, onunsaved, uploading = false, uploadError = '' }: {
    itineraryId: string; userId: string;
    /** Whether the chat box holds something not yet sent (see ChatBox). */
    onunsaved?: (unsaved: boolean) => void;
    /** Photos from the chat box; Live files them under the open Tab stop, if there is one. */
    onfiles?: (files: File[]) => Promise<void>; uploading?: boolean;
    /** Why the last photo batch did not all send; shown beside the box that sent it. */
    uploadError?: string;
  } = $props();
  let sendError = $state(''), shown = $state(40);
  // Milestones count riders only; the thread itself shows everyone.
  const marks = $derived(milestones(liveDay.riderFeed.drinks, liveDay.riderFeed.media, liveDay.stops, liveDay.today));
  const golden = $derived([...spikeEntries(liveDay.spikeEvents), ...muteEntries(liveDay.mutePassList)]);
  const all = $derived(chatEntries(liveDay.feed.drinks, liveDay.bulletins, { messages: liveDay.feed.messages, media: liveDay.feed.media, milestones: [...marks, ...golden] }));
  // Newest first, under the chat box: what just happened is the first thing anyone reads.
  const entries = $derived(all.slice(-shown).reverse());
  const cheers = $derived(reactionSummary(liveDay.feed.reactions, userId));
  const photos = $derived(all.filter((e) => e.media));
  const viewer = $derived<LightboxItem[]>(photos.map((e) => fileItem(e.media!, e.media!.file, '1200x0', e.media!.kind, proofCaption(e.media!.drink_kind, e.author))));
  const stopName = (id: string) => (id && liveDay.stops.find((s) => s.id === id)?.name) || '';
  const muted = $derived(isMuted($auth.user, liveDay.roster));
  const error = $derived(sendError || (liveDay.feedError ? copy.chatLoadError : ''));

  // `cheers` (from `liveDay.feed.reactions`) is the only source of truth for who cheered what — no
  // local shadow of it. A rapid second tap on the same target before the feed has caught up with the
  // first is instead blocked outright: this tracks which targets have a create/delete plus its
  // following `loadFeed` still in flight, so the button disables itself and a stray click is a no-op
  // until the feed settles.
  const pending = new SvelteSet<string>();

  // ChatBox has already emptied its box; throwing hands the text back to it (if nothing new was typed).
  async function send(body: string) {
    sendError = '';
    try {
      await clientClock.ready();
      await pb.collection('chat_messages').create({ itinerary: itineraryId, user: userId, body });
    } catch (err) { sendError = hookCode(err) === 'muted' ? copy.mutedNotice : copy.noSignal; throw err; }
    // Outside the try: the message is saved, and loadFeed reports its own failures (feedError).
    await liveDay.loadFeed();
  }

  async function toggle(entry: ChatEntry, emoji: Emoji) {
    if (!entry.target) return;
    const key = `${entry.target.kind}:${entry.target.id}`;
    if (pending.has(key)) return;
    const mine = cheers.get(key)?.mine ?? null;
    pending.add(key);
    sendError = '';
    try {
      await clientClock.ready();
      if (mine && emoji === cheers.get(key)?.reaction) await pb.collection('reactions').delete(mine);
      else if (mine) await pb.collection('reactions').update(mine, { emoji });
      else await pb.collection('reactions').create({ emoji, user: userId, target_kind: entry.target.kind, target_id: entry.target.id, itinerary: itineraryId });
    } catch (err) {
      // 400 on create: another tab already cheered this. 404 on delete: another tab already
      // uncheered it. Either way the reload below shows the true state, so neither is a real error.
      const isMute = hookCode(err) === 'muted';
      const known = !isMute && err instanceof ClientResponseError && ((mine && err.status === 404) || (!mine && err.status === 400));
      if (isMute) sendError = copy.mutedNotice; else if (!known) sendError = copy.noSignal;
    } finally {
      await liveDay.loadFeed();
      pending.delete(key);
    }
  }

  // Actions stay out of the way until asked for, WhatsApp style: press and hold a bubble (or
  // right-click it, or Enter on it from the keyboard) to open its menu.
  const menu = new HoldMenu();
  onDestroy(() => menu.cancel());

  async function remove(entry: ChatEntry) {
    sendError = '';
    try { await pb.collection('chat_messages').delete(entry.target!.id); await liveDay.loadFeed(); }
    catch { sendError = copy.noSignal; }
  }
</script>

<section class="chat" data-testid="crew-chat">
  <h2>{copy.crewChat}</h2>
  {#if error}<p role="status">{error}</p>{/if}
  {#if uploadError}<p role="alert" class="upload-error">{uploadError}</p>{/if}
  <!-- The box heads a newest-first thread. Its own wrapper is its sticky containing block, so it stays
       put up here instead of the bottom pinning it does under Comments. -->
  <div class="compose">
    {#if muted}<p class="muted-notice" role="status" data-testid="muted-notice">{copy.mutedNotice}</p>{:else}<ChatBox onsend={send} {onfiles} {onunsaved} busy={uploading} status={uploading ? copy.uploading : undefined} maxlength={280} placeholder={copy.messagePlaceholder}
      inputTestid="chat-input" sendTestid="chat-send" fileTestid="freight-input" cameraTestid="freight-camera" />{/if}
  </div>
  <!-- A feed, not a log: a log takes new lines at its end, and this thread puts them first. -->
  <div class="log" role="feed" aria-label={copy.crewChat} aria-live="polite" aria-relevant="additions text">
    {#each entries as entry, i (entry.id)}
      {@const key = entry.target ? `${entry.target.kind}:${entry.target.id}` : null}
      {@const c = key ? cheers.get(key) : undefined}
      {@const mine = entry.userId === userId && entry.kind !== 'milestone' && entry.kind !== 'spike' && entry.kind !== 'mute' && entry.kind !== 'bulletin'}
      {@const hasMenu = !!entry.target && (!muted || !!c?.mine || (entry.kind === 'message' && entry.userId === userId))}
      <ChatDate at={entry.at} previous={entries[i - 1]?.at}/>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <article class:bulletin={entry.kind === 'bulletin'} class:milestone={entry.kind === 'milestone'} class:spike={entry.kind === 'spike' || entry.kind === 'mute'} class:mine class:reacted={!!c?.count} class:open={menu.openFor === entry.id}
        tabindex={hasMenu ? 0 : undefined} title={hasMenu ? copy.chatHoldHint : undefined}
        onpointerdown={(e) => { if (hasMenu) menu.start(e, entry.id); }} onpointermove={(e) => menu.move(e)} onpointerup={() => menu.cancel()} onpointercancel={() => menu.cancel()} onpointerleave={() => menu.cancel()}
        oncontextmenu={(e) => { if (!hasMenu) return; e.preventDefault(); menu.open(entry.id); }}
        onkeydown={(e) => { if (hasMenu && e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); menu.open(entry.id); } }}>
        {#if !mine && entry.kind !== 'milestone' && entry.kind !== 'spike' && entry.kind !== 'mute'}<strong class="who" style:color={nameColour(entry.userId || entry.author)}>{entry.author}</strong>{/if}
        {#if entry.kind === 'bulletin'}<p><span aria-hidden="true">📣</span> {entry.body}<span class="pad"></span></p>
        {:else if entry.kind === 'message' || entry.kind === 'milestone' || entry.kind === 'spike' || entry.kind === 'mute'}<p>{entry.body}<span class="pad"></span></p>
        {:else if entry.kind === 'photo' && entry.media}
          <button type="button" class="photo" aria-label={entry.media.kind === 'image' ? copy.openFreightPhoto : copy.openFreightVideo}
            onclick={() => !menu.openFor && openLightbox(viewer, photos.findIndex((p) => p.id === entry.id))}>
            {#if entry.media.kind === 'image'}<img src={privateUrl(entry.media, entry.media.file, { thumb: '400x300' })} alt="" width="160" height="120" loading="lazy" draggable="false" />{:else}<span class="video">▶</span>{/if}
          </button>
          <!-- A Tab proof is the drink's one chat line: the photo, captioned with what it proves. -->
          {#if entry.media.drink_kind}<p class="proof"><span aria-hidden="true">{drinkIcons[entry.media.drink_kind]}</span> {(copy as Record<string, string>)[`drink_${entry.media.drink_kind}`]}{#if stopName(entry.media.stop)}{' · '}{stopName(entry.media.stop)}{/if}<span class="pad"></span></p>
          {:else}<p class="sr">{copy.chatPhoto}</p>{/if}
        {:else}<p><span aria-hidden="true">{drinkIcons[entry.kind] ?? '☕'}</span> {copy.chatAdded} {(copy as Record<string, string>)[`drink_${entry.kind}`] ?? copy.chatDrink}{#if entry.stop}{' · '}{entry.stop}{/if}<span class="pad"></span></p>{/if}
        <span class="stamp"><time datetime={entry.at}>{fmtTime(entry.at)}</time></span>
        <ReactionCounts counts={c?.counts} selected={c?.reaction}/>
        {#if menu.openFor === entry.id && hasMenu}
          <ReactionPicker selected={c?.reaction} {muted} busy={pending.has(key!)}
            close={() => menu.close()} choose={emoji => toggle(entry, emoji)}
            remove={entry.kind === 'message' && entry.userId === userId ? () => remove(entry) : undefined}/>
        {/if}
      </article>
    {:else}<p class="empty">{copy.chatEmpty}</p>{/each}
  </div>
  {#if all.length > shown}<button type="button" class="more secondary" onclick={() => (shown += 40)} data-testid="chat-more">{copy.showEarlier}</button>{/if}
</section>

<style>
  .chat { padding: 12px 0 28px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .09em; color: #aaa; margin: 0 0 6px; }
  .log { display: flex; flex-direction: column; gap: 3px; }
  article { position: relative; align-self: flex-start; max-width: 85%; min-width: 88px; padding: 4px 8px 5px;
    background: #22201c; border-radius: 3px 10px 10px 10px; font-size: 15px;
    -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; touch-action: manipulation; }
  article.mine { align-self: flex-end; background: #3a2f17; border-radius: 10px 3px 10px 10px; }
  article.bulletin { background: #3a2c0f; border: 1px solid #806329; }
  article.milestone { align-self: center; background: #1b2415; border-radius: 8px; text-align: center; font-size: 13px; color: #cfe3bf; }
  article.spike { background: #3a2f0c; border: 1px solid #b8921f; color: #ffe08a; }
  article.spike p { color: #ffe08a; }
  article.open { outline: 2px solid #ffb400; }
  article.reacted { margin-bottom: 12px; }
  .who { display: block; font-size: 13px; font-weight: 700; line-height: 1.3; }
  p { margin: 0; line-height: 1.35; color: #e8e2d6; overflow-wrap: anywhere; }
  /* Reserves room on the last line so the timestamp tucks into its bottom-right corner. */
  .pad { display: inline-block; width: 64px; }
  .stamp { position: relative; display: block; }
  time { position: absolute; right: 0; bottom: -2px; font-size: 11px; color: #9a927f; font-variant-numeric: tabular-nums; }
  .empty { color: #aaa; }
  .muted-notice { color: #cdb88a; margin: 6px 0; }
  .upload-error { color: #ff8a80; margin: 6px 0; }
  .photo { display: block; width: auto; min-height: 0; margin: 2px 0 14px; padding: 0; background: none; border: 0; }
  .photo img { border-radius: 8px; object-fit: cover; display: block; -webkit-user-drag: none; }
  .video { display: grid; place-items: center; width: 160px; height: 120px; background: #222; border-radius: 8px; color: #fff; }
  .more { width: auto; margin: 8px 0; }
  .sr { position: absolute; left: -9999px; }
</style>
