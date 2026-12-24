<script lang="ts">
  import ChatDate from '$lib/components/ChatDate.svelte';
  import ReactionPicker from '$lib/components/ReactionPicker.svelte';
  import ReactionCounts from '$lib/components/ReactionCounts.svelte';
  import { reactionSummary } from '$lib/live/chat';
  import { fileItem, privateUrl } from '$lib/files.svelte';
  // The planner's chat: the same bubbles and chat box as Live, for a route or a single stop.
  import { onMount } from 'svelte';
  import { pb, auth, subscribe } from '$lib/pb';
  import { copy, type Emoji } from '$lib/labels';
  import { failText } from '$lib/routeTitle';
  import { isMuted } from '$lib/roles';
  import { liveDay } from '$lib/live/day.svelte';
  import { fmtTime } from '$lib/time';
  import { nameColour } from '$lib/chatColour';
  import { HoldMenu } from '$lib/live/holdMenu.svelte';
  import { compressForUpload, uploadBatch } from '$lib/live/upload';
  import { openLightbox } from '$lib/nav';
  import ChatBox from './ChatBox.svelte';
  import type { Comment, LightboxItem } from '$lib/types';

  let { targetCollection, targetId, count = $bindable(0) }: { targetCollection: string; targetId: string; count?: number } = $props();
  let comments = $state<Comment[]>([]);
  let chat: HTMLElement;
  export function reveal() {
    const target = chat.querySelector<HTMLInputElement>('#comment-input') ?? chat;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  }
  // Only uploads lock the attach/camera buttons; text can always be sent.
  let uploading = $state(false), error = $state('');
  const muted = $derived(isMuted($auth.user, liveDay.roster));
  const me = $derived($auth.user?.id ?? '');
  const menu = new HoldMenu();
  type Reaction = { id: string; message: string; user: string; emoji: Emoji };
  let reactions = $state<Reaction[]>([]);
  let reacting = $state(false);
  const summary = $derived(reactionSummary(reactions, me));
  const reactionFilter = $derived(pb.filter('message.target_collection = {:c} && message.target_id = {:t}', { c: targetCollection, t: targetId }));
  let version = 0;
  async function loadReactions() {
    const request = ++version;
    try {
      const rows = await pb.collection('comment_reactions').getFullList<Reaction>({ filter: reactionFilter });
      if (request === version) reactions = rows;
    } catch { /* keep the last counts */ }
  }
  async function react(message: string, emoji: Emoji) {
    if (reacting) return;
    reacting = true;
    error = '';
    const mine = summary.get(message);
    const store = pb.collection('comment_reactions');
    try {
      if (!mine?.mine) await store.create({ user: me, message, emoji });
      else if (mine.reaction === emoji) await store.delete(mine.mine);
      else await store.update(mine.mine, { emoji });
    } catch (err) { error = failText(err); }
    finally { await loadReactions(); reacting = false; }
  }
  const filter = $derived(pb.filter('target_collection = {:c} && target_id = {:t}', { c: targetCollection, t: targetId }));

  // Loads overlap (mount, realtime pings, the send's own refresh) and may finish out of order: a slow
  // early answer, often the empty first page, must not overwrite a newer one.
  let started = 0, applied = 0;
  async function load() {
    const mine = ++started;
    try {
      const list = await pb.collection('comments').getFullList<Comment>({ filter, sort: 'created', expand: 'user' });
      if (mine > applied) { applied = mine; comments = list; count = list.length; }
    } catch { /* keep last */ }
  }
  onMount(() => {
    void load();
    void loadReactions();
    const stop = subscribe('comments', filter, load);
    const stopReactions = subscribe('comment_reactions', reactionFilter, loadReactions);
    return () => { menu.cancel(); stop(); stopReactions(); };
  });

  const base = () => ({ user: me, target_collection: targetCollection, target_id: targetId });
  // ChatBox has already emptied its box; throwing hands the text back to it.
  async function send(body: string) {
    error = '';
    try { await pb.collection('comments').create({ ...base(), body }); }
    catch (err) { error = failText(err); throw err; }
    await load();
  }
  async function files(list: File[]) {
    uploading = true; error = '';
    // Captured once: a photo still compressing after an account switch is refused, not re-attributed.
    const fields = base();
    try {
      error = await uploadBatch(list, async (file) => {
        const prepared = await compressForUpload(file);
        const form = new FormData();
        for (const [k, v] of Object.entries(fields)) form.set(k, v);
        form.set('file', prepared.file);
        await pb.collection('comments').create(form);
      }, load);
    } finally { uploading = false; }
  }
  async function remove(c: Comment) {
    menu.close();
    try { await pb.collection('comments').delete(c.id); await load(); } catch (err) { error = failText(err); }
  }
  // A note is the server's record of a clone or rename: only the admin may clear one away.
  const canDelete = (c: Comment) => c.kind ? !!$auth.user?.is_admin : c.user === me || !!$auth.user?.is_admin;
  const isVideo = (c: Comment) => /\.(mp4|mov|webm|3gpp?)$/i.test(c.file ?? '');
  const withFiles = $derived(comments.filter((c) => c.file));
  const viewer = $derived<LightboxItem[]>(withFiles.map((c) => fileItem(c, c.file!, '1200x0', isVideo(c) ? 'video' : 'image', c.expand?.user?.name ?? '')));
</script>

<section class="chat" bind:this={chat} tabindex="-1" data-testid="comments">
  <h2>{copy.comments}</h2>
  <div class="log" role="log" aria-label={copy.comments} aria-live="polite">
    {#each comments as c, i (c.id)}
      {@const mine = c.user === me}
      {@const reaction = summary.get(c.id)}
      {@const hasMenu = canDelete(c) || (!c.kind && (!muted || reaction?.mine))}
      <ChatDate at={c.created} previous={comments[i - 1]?.created}/>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <article class:mine={mine && !c.kind} class:note={!!c.kind} class:reacted={!!reaction?.count} title={hasMenu ? copy.chatHoldHint : undefined} class:open={menu.openFor === c.id} data-testid={c.kind ? `note-${c.kind}` : undefined} tabindex={hasMenu ? 0 : undefined}
        onpointerdown={(e) => { if (hasMenu) menu.start(e, c.id); }} onpointermove={(e) => menu.move(e)} onpointerup={() => menu.cancel()} onpointercancel={() => menu.cancel()} onpointerleave={() => menu.cancel()}
        oncontextmenu={(e) => { if (!hasMenu) return; e.preventDefault(); menu.open(c.id); }}
        onkeydown={(e) => { if (hasMenu && e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); menu.open(c.id); } }}>
        {#if c.kind}
          <p>
            <strong>{c.expand?.user?.name ?? '…'}</strong>
            {#if c.kind === 'renamed'}{copy.noteRenamedFrom} “{c.meta?.from}” {copy.noteRenamedTo} “{c.meta?.to}”
            {:else}{c.kind === 'cloned_from' ? copy.noteClonedFrom : copy.noteClonedTo} <a href="/plan/{c.meta?.route}">{c.meta?.title}</a>{/if}
          </p>
        {:else}
        {#if !mine}<strong class="who" style:color={nameColour(c.user)}>{c.expand?.user?.name ?? '…'}</strong>{/if}
        {#if c.file}
          <button type="button" class="photo" aria-label={isVideo(c) ? copy.openFreightVideo : copy.openFreightPhoto} data-testid="comment-photo-{c.id}"
            onclick={() => !menu.openFor && openLightbox(viewer, withFiles.findIndex((x) => x.id === c.id))}>
            {#if isVideo(c)}<span class="video">▶</span>{:else}<img src={privateUrl(c, c.file, { thumb: '400x300' })} alt="" width="160" height="120" loading="lazy" draggable="false" />{/if}
          </button>
        {/if}
        {#if c.body}<p>{c.body}<span class="pad"></span></p>{/if}
        {/if}
        <span class="stamp"><time datetime={c.created}>{fmtTime(c.created)}</time></span>
        <ReactionCounts counts={reaction?.counts} selected={reaction?.reaction}/>
        {#if menu.openFor === c.id && hasMenu}
          <ReactionPicker selected={reaction?.reaction} muted={muted || !!c.kind} busy={reacting}
            close={() => menu.close()} choose={emoji => react(c.id, emoji)}
            remove={canDelete(c) ? () => remove(c) : undefined} deleteTestid={'comment-delete-' + c.id}/>
        {/if}
      </article>
    {:else}<p class="empty">{copy.noComments}</p>{/each}
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if muted}<p role="status" data-testid="muted-notice">{copy.mutedNotice}</p>{:else}<ChatBox onsend={send} onfiles={files} busy={uploading} status={uploading ? copy.uploading : undefined} maxlength={1000} placeholder={copy.commentPlaceholder}
    inputTestid="comment-input" sendTestid="comment-post" fileTestid="comment-file" cameraTestid="comment-camera" />{/if}
</section>

<style>
  .chat { padding: 12px 0 28px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .09em; color: #aaa; margin: 0 0 6px; }
  .log { display: flex; flex-direction: column; gap: 3px; }
  article { position: relative; align-self: flex-start; max-width: 85%; min-width: 88px; padding: 4px 8px 5px;
    background: #22201c; border-radius: 3px 10px 10px 10px; font-size: 15px;
    -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; touch-action: manipulation; }
  article.mine { align-self: flex-end; background: #3a2f17; border-radius: 10px 3px 10px 10px; }
  article.open { outline: 2px solid #ffb400; }
  .who { display: block; font-size: 13px; font-weight: 700; line-height: 1.3; }
  p { margin: 0; line-height: 1.35; color: #e8e2d6; overflow-wrap: anywhere; }
  .pad { display: inline-block; width: 64px; }
  article.reacted { margin-bottom: 12px; }
  .stamp { position: relative; display: block; }
  time { position: absolute; right: 0; bottom: -2px; font-size: 11px; color: #9a927f; font-variant-numeric: tabular-nums; pointer-events: none; }
  .empty { color: #aaa; }
  article.note { align-self: center; max-width: 95%; background: transparent; border: 1px dashed #3a352b; border-radius: 10px; text-align: center; }
  article.note p { color: #b8ad96; font-size: 13px; }
  article.note a { color: #ffce5c; }
  article.note time { position: static; display: block; }
  .photo { display: block; width: auto; min-height: 0; margin: 2px 0 14px; padding: 0; background: none; border: 0; }
  .photo img { border-radius: 8px; object-fit: cover; display: block; -webkit-user-drag: none; }
  .video { display: grid; place-items: center; width: 160px; height: 120px; background: #222; border-radius: 8px; color: #fff; }
</style>
