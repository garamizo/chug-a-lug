<script lang="ts">
  import { auth } from '$lib/pb';
  import { ideas, ideaSections } from '$lib/labels';
  import { failure, guestKey, readLocal, request, writeLocal, type Total } from './feedback';
  import Topic from './Topic.svelte';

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
  <div class="kicker">
    <span>{ideas.line}</span>
    <button class="share" onclick={share} aria-live="polite">
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M4 16V5a2 2 0 0 1 2-2h10"/></svg>
      {copied ? ideas.copied : ideas.share}
    </button>
  </div>
  {#if fallback}<input aria-label={ideas.copyLink} readonly value={fallback} onclick={e => e.currentTarget.select()} />{/if}
  <h1>{ideas.title}</h1>
  <div class="route">
    <span>{ideas.start}</span>
    <span class="track"><span>{ideas.return}</span></span>
    <span>{ideas.end}</span>
  </div>
  <p>{ideas.intro}</p>
</div>
<nav aria-label={ideas.jump}>
  {#each ideaSections as section}
    <a href="#{section.id}">{section.nav}</a>
  {/each}
</nav>
{#if error}
  <div role="alert">{error}<button class="secondary" onclick={() => refresh++}>{ideas.retry}</button></div>
{/if}

{#key account}
  {@const sender = account}
  {#each ideaSections as section, index}
    <section id={section.id} aria-labelledby="heading-{section.id}">
      <h2 id="heading-{section.id}"><span aria-hidden="true">0{index + 1}</span>{section.title}</h2>
      {#if section.intro}<p>{section.intro}</p>{/if}
      {#if section.id !== 'rules'}<p class="notes">{ideas.notes}</p>{/if}
      {#each section.items as item (item.id)}
        <Topic {item} {guest} {ready} bind:name {remember}
          total={totals.find(t => t.topic === item.id)}
          update={(results) => updateTopic(sender, item.id, results)} />
      {/each}
    </section>
  {/each}
{/key}

<style>
  aside { margin: -8px 0 16px; border-left: 3px solid var(--gold); background: #2c2414; padding: 10px 14px;
    color: #ffe2a0; font-size: 14px; line-height: 1.45; }
  .mast { padding: 0 5px; }
  .kicker, .route, .share, nav, h2 { display: flex; align-items: center; }
  .kicker { justify-content: space-between; gap: 8px; color: #9ad8bd; }
  .kicker span, h2 span { font: 700 13px var(--mono); letter-spacing: .04em; text-transform: uppercase; }
  .share { flex: none; padding: 0 3px; width: auto; gap: 5px; color: var(--gold-soft); background: transparent; margin: 0; font-size: 15px; }
  .share svg { width: 19px; fill: none; stroke: currentColor; stroke-width: 1.8; }
  h1 { font-size: clamp(30px, 7.8vw, 46px); letter-spacing: -.04em; margin: 4px 0 20px; line-height: 1.05; text-wrap: balance; }
  .route { font-size: 15px; font-weight: 700; gap: 10px; }
  .track { flex: 1; position: relative; text-align: center; min-width: 78px; }
  .track::before { content: ''; display: block; border: 3px solid #72c69c; border-radius: 20px; height: 10px; }
  .track span { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); white-space: nowrap; color: #9ad8bd;
    font: bold 11px var(--mono); background: #111; padding: 3px; }
  p { color: #ccc; line-height: 1.5; margin: 10px 0 16px; }
  .mast p { margin-top: 16px; }
  nav { position: sticky; top: var(--top-bar, 64px); background: #111; z-index: 3; gap: 6px; padding: 8px 0; border-bottom: 1px solid #353535; }
  nav a { flex: 1; text-align: center; border: 1px solid #605339; padding: 12px 2px; border-radius: 8px; font-weight: 650; text-decoration: none; }
  nav a:hover { background: #302516; }
  section { scroll-margin-top: calc(var(--top-bar, 64px) + 62px); padding-top: 18px; }
  h2 { font-size: 23px; letter-spacing: -.025em; gap: 12px; margin: 0 0 12px; text-wrap: balance; }
  h2 span { color: var(--gold-soft); padding: 4px 0; border-bottom: 2px solid var(--gold); }
  .notes { font-size: 14px; color: #aaa; }
  [role=alert] { color: var(--danger); margin-top: 12px; }
  @media(max-width:360px) { .route, nav a { font-size: 14px; } .route { gap: 5px; } }
</style>
