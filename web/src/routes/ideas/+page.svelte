<script lang="ts">
  import { auth } from '$lib/pb';
  import { ideas, ideaSections, ideaMap } from '$lib/labels';
  import { failure, guestKey, request, type Total } from './feedback';
  import TrainPoster from './TrainPoster.svelte';
  import CountIcon from '$lib/components/CountIcon.svelte';
  import StationMaps from './StationMaps.svelte';
  import type { MapPlace } from './stationView';
  import IdeasSheet from './IdeasSheet.svelte';
  import Topic from './Topic.svelte';

  const rules = ideaSections[0];
  let selected = $state<MapPlace>();
  let voting = $state<Record<string, boolean>>({});
  let voteErrors = $state<Record<string, string>>({});
  let drafts = $state<Record<string, string>>({});

  function showVenue(place: MapPlace) {
    drafts[place.id] ??= '';
    selected = place;
  }

  const guest = guestKey();
  let totals = $state<Total[]>([]);
  let ready = $state(false);
  let error = $state('');
  let copied = $state(false);
  let fallback = $state('');
  let refresh = $state(0);
  const account = $derived($auth.user?.id ?? '');

  $effect(() => {
    void account;
    drafts = {};
    voting = {};
    voteErrors = {};
    selected = undefined;
  });

  $effect(() => {
    void account;
    void refresh;
    let current = true;
    ready = false;
    totals = [];
    error = '';
    request('read', guest).then(result => {
      if (current) { totals = result.totals; ready = true; }
    }).catch(err => { if (current) error = failure(err); });
    return () => { current = false; };
  });

  function updateTopic(sender: string, topic: string, result: Total[]) {
    if (sender !== account) return;
    // Other cards can have writes in flight. Replace only this discussion's totals.
    totals = [...totals.filter(t => t.topic !== topic), ...result];
  }

  // Venue votes and discussion requests can overlap. If the other request has
  // changed the totals since we started, merge only the fields this one owns.
  function updateVenue(sender: string, topic: string, result: Total[], before: Total | undefined, vote = false) {
    const current = totals.find(t => t.topic === topic);
    if (current === before) return updateTopic(sender, topic, result);
    const counts = vote ? result[0] : current;
    const discussion = vote ? current : result[0];
    updateTopic(sender, topic, [{
      topic, liked: !!counts?.liked, likes: counts?.likes ?? 0, comments: discussion?.comments ?? 0
    }]);
  }

  async function voteFor(place: MapPlace, liked: boolean) {
    const id = place.id, sender = account;
    if (!ready || voting[id]) return;
    const before = totals.find(t => t.topic === id);
    voting[id] = true;
    voteErrors[id] = '';
    try {
      const result = await request('like', guest, { topic: id, liked });
      updateVenue(sender, id, result.totals, before, true);
    } catch (err) {
      if (sender === account) voteErrors[id] = failure(err);
    } finally {
      if (sender === account) voting[id] = false;
    }
  }

  async function share() {
    const link = location.origin + '/ideas';
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch { fallback = link; }
  }
</script>

{#snippet heart(place: MapPlace, raised = false)}
  {@const total = totals.find(t => t.topic === place.id)}
  {@const label = total?.liked ? ideas.liked : ideas.like}
  <button class="heart" class:raised data-testid={raised ? 'sheet-heart' : 'like-' + place.id}
    aria-pressed={!!total?.liked} aria-label={label + ' ' + place.title + ' · ' + (total?.likes ?? 0)}
    title={label} disabled={!ready || voting[place.id]} onclick={() => voteFor(place, !total?.liked)}>
    <CountIcon kind="heart" filled={total?.liked} count={total?.likes ?? 0}/>
  </button>
{/snippet}

<svelte:head><title>{ideas.title}</title></svelte:head>
<aside>{ideas.warning}</aside>
<div class="links">
  <span>{ideas.access}</span>
  <a href="#maps">{ideaMap.title} <span aria-hidden="true">↓</span></a>
</div>
{#if error}
  <div role="alert">{error}<button class="secondary" onclick={() => refresh++}>{ideas.retry}</button></div>
{/if}

{#key account}
  {@const sender = account}
  <section id="rules" aria-labelledby="heading-rules">
    <TrainPoster />
    <h2 id="heading-rules">{rules.title}</h2>
    <p>{rules.intro}</p>
    {#each rules.items as item, index (item.id)}
      <Topic number={index + 1} {item} {guest} {ready}
        total={totals.find(t => t.topic === item.id)}
        update={(results) => updateTopic(sender, item.id, results)} />
    {/each}
  </section>
  <StationMaps {totals} {heart} {voteErrors} onopen={showVenue} />
  {#if selected}
    {@const item = selected}
    <IdeasSheet title={item.title} closeLabel={ideaMap.close} onclose={() => selected = undefined}>
      {#snippet edge()}{@render heart(item, true)}{/snippet}
      {#if voteErrors[item.id]}<p role="alert">{voteErrors[item.id]}</p>{/if}
      <Topic {item} {guest} {ready} bind:message={drafts[item.id]}
        total={totals.find(t => t.topic === item.id)}
        update={(results, before) => updateVenue(sender, item.id, results, before)} />
    </IdeasSheet>
  {/if}
{/key}

<div>
  <button class="share" onclick={share} aria-live="polite">
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M4 16V5a2 2 0 0 1 2-2h10"/></svg>
    {copied ? ideas.copied : ideas.share}
  </button>
  {#if fallback}<input aria-label={ideas.copyLink} readonly value={fallback} onclick={e => e.currentTarget.select()} />{/if}
</div>

<style>
  aside { margin: -14px 0 12px; border-left: 3px solid var(--gold); background: #2c2414; padding: 8px 12px;
    color: #ffe2a0; font-size: 14px; line-height: 1.4; }
  .links { display: flex; justify-content: space-between; align-items: center; font-size: 14px;
    margin: -6px 0 6px; color: #bbb; gap: 4px; }
  .links a { font-weight: 650; padding: 6px 0; }
  #rules { scroll-margin-top: calc(var(--top-bar, 64px) + 8px); border-radius: 12px;
    background: #f9f7ed; color: #0c3459; border: 2px solid #efeee4; overflow: clip; padding-bottom: 6px; }
  h2 { margin: 13px 0 2px; font: 850 22px/1.2 system-ui; letter-spacing: -.025em; text-align: center; }
  #rules p { margin: 0; text-align: center; font-size: 14px; line-height: 1.4;
    color: #32495c; text-wrap: balance; padding: 2px 10px 13px; border-bottom: 2px solid #0c3459; }
  .heart { flex: none; display: grid; place-items: center; background: transparent; color: #ddd;
    margin: 0; min-height: 40px; width: 40px; padding: 0; border-radius: 50%; }
  .heart[aria-pressed=true] { color: #ff8080; }
  .heart.raised { position: absolute; right: 60px; top: -20px; z-index: 2; color: var(--gold-soft);
    background: #181818; border: 1px solid #3a3a3a; box-shadow: 0 2px 8px #0008; }
  .heart.raised[aria-pressed=true] { color: #ff8080; }
  .share { display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--gold-soft); background: transparent; font-size: 16px; }
  .share svg { width: 19px; fill: none; stroke: currentColor; stroke-width: 1.8; }
  [role=alert] { color: var(--danger); margin-top: 12px; }
</style>
