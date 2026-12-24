<script lang="ts">
  import { auth } from '$lib/pb';
  import { ideas, ideaSections, ideaMap } from '$lib/labels';
  import { failure, guestKey, readLocal, request, writeLocal, type Total } from './feedback';
  import ActionIcon from './ActionIcon.svelte';
  import StationMaps from './StationMaps.svelte';
  import type { MapPlace } from './stationView';
  import Topic from './Topic.svelte';

  const rules = ideaSections[0];
  let selected = $state<MapPlace>();
  let dialog = $state<HTMLDialogElement>();
  let drafts = $state<Record<string, string>>({});

  $effect(() => {
    if (selected && dialog && !dialog.open) {
      dialog.showModal();
      dialog.scrollTop = 0;
    }
  });

  function showVenue(place: MapPlace) {
    drafts[place.id] ??= '';
    selected = place;
  }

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
    drafts = {};
    selected = undefined;
    dialog?.close();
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
  <a href="#rules">{rules.nav}</a>
  <a href="#maps">{ideaMap.title}</a>
</nav>
{#if error}
  <div role="alert">{error}<button class="secondary" onclick={() => refresh++}>{ideas.retry}</button></div>
{/if}

{#key account}
  {@const sender = account}
  <section id="rules" aria-labelledby="heading-rules">
    <h2 id="heading-rules"><span>{ideas.commandments}</span> {rules.title}</h2>
    <p>{rules.intro}</p>
    {#each rules.items as item, index (item.id)}
      <Topic numeral={ideas.numerals[index]} {item} {guest} {ready} bind:name {remember}
        total={totals.find(t => t.topic === item.id)}
        update={(results) => updateTopic(sender, item.id, results)} />
    {/each}
  </section>
  <StationMaps {totals} onopen={showVenue} />
  <dialog bind:this={dialog} aria-label={selected?.title} onclose={() => selected = undefined}
    onclick={e => { if (e.target === dialog) dialog?.close(); }}>
    {#if selected}
      {@const item = selected}
      <div class="modal-heading">
        <strong>{ideaMap.kind[item.type]}</strong>
        <button onclick={() => dialog?.close()} aria-label={ideaMap.close}>{ideas.close} ×</button>
      </div>
      <Topic {item} {guest} {ready} bind:name {remember} bind:message={drafts[item.id]}
        total={totals.find(t => t.topic === item.id)}
        update={(results) => updateTopic(sender, item.id, results)} />
    {/if}
  </dialog>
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
  nav a:hover { background: #302516; }
  section { scroll-margin-top: calc(var(--top-bar, 64px) + 64px); padding-top: 14px; }
  h2 { font-size: 25px; letter-spacing: -.025em; margin: 0; }
  #rules h2 { font: bold clamp(32px, 9vw, 44px)/1.08 Georgia, serif; text-align: center; color: #ffe2a0; }
  #rules h2 span { display: flex; align-items: center; gap: 12px; margin-bottom: 3px;
    color: var(--gold-soft); font: bold 15px Georgia, serif; letter-spacing: .12em; text-transform: uppercase; }
  #rules h2 span::before, #rules h2 span::after { content: ''; flex: 1; border-top: 3px double #a38348; }
  #rules p { text-align: center; margin: 5px 0 12px; text-wrap: balance; }
  dialog { padding: 0; width: min(500px, 96vw); max-width: 96vw; max-height: 90dvh; color: #fff;
    border-radius: 16px; border: 1px solid #77613b; background: #1d1e1f; overscroll-behavior: contain; }
  dialog::backdrop { background: #000b; }
  :global(body:has(dialog[open])) { overflow: hidden; }
  .modal-heading { display: flex; position: sticky; top: 0; z-index: 1; align-items: center; padding: 5px 12px;
    background: #23211e; justify-content: space-between; color: var(--gold-soft); }
  .modal-heading button { width: auto; min-height: 36px; padding: 6px 12px; margin: 0; font-size: 15px; }
  .share { display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--gold-soft); background: transparent; font-size: 16px; }
  .share svg { width: 19px; fill: none; stroke: currentColor; stroke-width: 1.8; }
  [role=alert] { color: var(--danger); margin-top: 12px; }
  @media(max-width:370px) { nav { gap: 4px; } nav a { font-size: 14px; padding-inline: 3px; } }
</style>
