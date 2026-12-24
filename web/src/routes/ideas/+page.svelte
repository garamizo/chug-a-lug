<script lang="ts">
  import { auth } from '$lib/pb';
  import { ideas, ideaSections, ideaMap, ideaStations } from '$lib/labels';
  import { failure, guestKey, readLocal, request, writeLocal, type Total } from './feedback';
  import ActionIcon from './ActionIcon.svelte';
  import StationMaps from './StationMaps.svelte';
  import type { Filters, MapPlace } from './stationView';
  import Topic from './Topic.svelte';

  const places: MapPlace[] = ideaSections.flatMap(section => section.items.flatMap(item =>
    item.venue ? [{ id: item.id, title: item.title, type: section.id, ...item.venue }] : []));
  let station = $state(Object.keys(ideaStations)[0]);
  let filters = $state<Filters>({ distance: 0, rating: 0, type: '' });
  const filtered = $derived(!!(filters.type || filters.rating || filters.distance));
  const results = $derived(places.filter(place => (!filters.type || place.type === filters.type) &&
    (!filters.distance || place.meters <= filters.distance) && place.rating >= filters.rating));

  const guest = guestKey();
  let name = $state(readLocal('name'));
  let totals = $state<Total[]>([]);
  let ready = $state(false);
  let error = $state('');
  let copied = $state(false);
  let fallback = $state('');
  let refresh = $state(0);
  const account = $derived($auth.user?.id ?? '');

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

  function remember(value: string) {
    name = value.trim();
    writeLocal('name', name);
  }

  async function share() {
    const link = location.origin + '/ideas';
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch { fallback = link; }
  }
</script>

<svelte:head><title>{ideas.title}</title></svelte:head>
<aside>{ideas.warning}</aside>
<div class="mast">
  <div class="kicker">{ideas.line}</div>
  <h1>{ideas.title}</h1>
  <p>{ideas.route}</p>
  <div class="hint"><ActionIcon like /><span>{ideas.vote}</span></div>
  <div class="hint"><ActionIcon /><span>{ideas.discuss}</span></div>
</div>
<nav aria-label={ideas.jump}>
  {#each ideaSections as section}
    {#if section.id === 'drinks'}<a href="#maps">{ideaMap.nav}</a>{/if}
    <a href="#{section.id}">{section.nav}</a>
  {/each}
</nav>
{#if error}
  <div role="alert">{error}<button class="secondary" onclick={() => refresh++}>{ideas.retry}</button></div>
{/if}

{#key account}
  {@const sender = account}
  {#each ideaSections as section}
    {#if section.id === 'drinks'}
      <StationMaps bind:station bind:filters {results} {filtered} />
    {/if}
    <section id={section.id} aria-labelledby="heading-{section.id}">
      <h2 id="heading-{section.id}">
        {#if section.id === 'rules'}<span>{ideas.commandments}</span> {/if}
        {section.title}
      </h2>
      {#if section.id !== 'rules' && filtered}
        <p>{results.some(p => p.type === section.id) ? ideaMap.filtered : ideaMap.none}
          <a href="#maps">{ideaMap.edit}</a>
        </p>
      {:else if section.intro}
        <p>{section.intro}</p>
      {/if}
      {#if section.id !== 'rules'}<p class="notes">{ideas.notes}</p>{/if}
      {#each section.items as item, index (item.id)}
        <Topic numeral={section.id === 'rules' ? ideas.numerals[index] : undefined}
          hidden={!!item.venue && !results.some(p => p.id === item.id)}
          showStation={value => station = value}
          {item} {guest} {ready} bind:name {remember}
          total={totals.find(t => t.topic === item.id)}
          update={(results) => updateTopic(sender, item.id, results)} />
      {/each}
    </section>
  {/each}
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
  .mast { padding: 0 5px 4px; }
  .kicker { color: #9ad8bd; font: 700 13px var(--mono); letter-spacing: .04em; text-transform: uppercase; }
  h1 { font-size: clamp(30px, 7.8vw, 42px); letter-spacing: -.04em; margin: 6px 0; line-height: 1.1; }
  p { color: #ccc; line-height: 1.45; margin: 4px 0 8px; }
  .hint { display: grid; grid-template-columns: auto 1fr; gap: 10px; color: var(--gold-soft); margin-top: 5px; }
  .hint span { color: #fafafa; line-height: 1.4; }
  nav { display: flex; position: sticky; top: var(--top-bar, 64px); background: #111; z-index: 3;
    gap: 6px; padding: 8px 0; border-bottom: 1px solid #353535; }
  nav a { flex: 1; text-align: center; border: 1px solid #605339; padding: 12px 5px; border-radius: 8px; font-weight: 650; text-decoration: none; }
  nav a:first-child { flex: 1.8; }
  nav a:hover { background: #302516; }
  section { scroll-margin-top: calc(var(--top-bar, 64px) + 64px); padding-top: 14px; }
  h2 { font-size: 25px; letter-spacing: -.025em; margin: 0; }
  #rules h2 { font: bold clamp(32px, 9vw, 44px)/1.08 Georgia, serif; text-align: center; color: #ffe2a0; }
  #rules h2 span { display: flex; align-items: center; gap: 12px; margin-bottom: 3px;
    color: var(--gold-soft); font: bold 15px Georgia, serif; letter-spacing: .12em; text-transform: uppercase; }
  #rules h2 span::before, #rules h2 span::after { content: ''; flex: 1; border-top: 3px double #a38348; }
  #rules p { text-align: center; margin: 5px 0 12px; text-wrap: balance; }
  .notes { font-size: 14px; color: #aaa; }
  .share { display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--gold-soft); background: transparent; font-size: 16px; }
  .share svg { width: 19px; fill: none; stroke: currentColor; stroke-width: 1.8; }
  [role=alert] { color: var(--danger); margin-top: 12px; }
  @media(max-width:370px) { nav { gap: 4px; } nav a { font-size: 14px; padding-inline: 3px; } }
</style>
