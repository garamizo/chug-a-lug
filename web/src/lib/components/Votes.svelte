<script lang="ts">
  import CountIcon from './CountIcon.svelte';
  import { onMount } from 'svelte';
  import { pb, auth, subscribe } from '$lib/pb';
  import { copy, label } from '$lib/labels';
  import { failText } from '$lib/routeTitle';
  import { isMuted } from '$lib/roles';
  import { liveDay } from '$lib/live/day.svelte';
  import type { Vote } from '$lib/types';

  let { targetCollection, targetId, commentCount, oncomments }: {
    targetCollection: string; targetId: string; commentCount: number; oncomments: () => void;
  } = $props();
  let votes = $state<Vote[]>([]);
  let busy = $state(false), error = $state('');
  const muted = $derived(isMuted($auth.user, liveDay.roster));
  const filter = $derived(pb.filter('target_collection = {:c} && target_id = {:t}', { c: targetCollection, t: targetId }));

  async function load() { try { votes = await pb.collection('votes').getFullList<Vote>({ filter }); } catch { /* keep last */ } }
  onMount(() => { void load(); return subscribe('votes', filter, load); });

  const mine = $derived(votes.find((v) => v.user === $auth.user?.id));
  const ups = $derived(votes.filter((v) => v.value === 'up').length);
  const downs = $derived(votes.filter((v) => v.value === 'down').length);

  async function cast(value: 'up' | 'down') {
    if (busy) return;
    busy = true; error = '';
    try {
      if (mine?.value === value) await pb.collection('votes').delete(mine.id);
      else if (mine) await pb.collection('votes').update(mine.id, { value });
      else await pb.collection('votes').create({ user: $auth.user?.id, target_collection: targetCollection, target_id: targetId, value });
      await load();
    } catch (err) { error = failText(err); await load(); }
    finally { busy = false; }
  }
</script>

<div class="votes">
  <button type="button" class="secondary" class:active={mine?.value === 'up'} aria-pressed={mine?.value === 'up'} onclick={() => cast('up')} disabled={busy || muted} data-testid="vote-up">
    <CountIcon kind="heart" filled={mine?.value === 'up'} count={ups} testid="vote-up-count"/> {label('like')}
  </button>
  <button type="button" class="secondary" class:active={mine?.value === 'down'} aria-pressed={mine?.value === 'down'} onclick={() => cast('down')} disabled={busy || muted} data-testid="vote-down">
    <CountIcon kind="pass" count={downs} testid="vote-down-count"/> {label('dislike')}
  </button>
  <button type="button" class="secondary" onclick={oncomments} data-testid="jump-comments">
    <CountIcon kind="comment" count={commentCount}/> {copy.comments}
  </button>
</div>
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
  .votes { display: flex; gap: 8px; margin: 12px 0 16px; }
  .votes button { margin: 0; min-height: 42px; padding: 6px; border-radius: 22px; font-size: 14px;
    display: flex; align-items: center; justify-content: center; gap: 6px; }
  @media (max-width: 420px) { .votes button { flex-direction: column; gap: 2px; font-size: 13px; border-radius: 14px; } }
  .votes button.active { --badge: #152c47; --badge-ink: white; background: var(--gold); color: #111; border-color: var(--gold); }
</style>
