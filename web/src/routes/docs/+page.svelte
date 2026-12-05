<script lang="ts">
  // The family guide: public, signed in or not. All of its words are in $lib/guide.
  // Every section starts closed; one is open at a time (spec: 2026-12-05-guide-simplify-design.md).
  import { onMount } from 'svelte';
  import { guide, guideTitle, guideUi } from '$lib/guide';
  import { parseRich } from '$lib/guideText';

  const sections = () => [...document.querySelectorAll<HTMLDetailsElement>('details.section')];

  // Phones older than Safari 17.2 / Chrome 120 ignore <details name>: close the others by hand. Reads
  // the live `open` state, because the browser delivers toggle events late (after other changes).
  function ontoggle(e: Event) {
    const el = e.currentTarget as HTMLDetailsElement;
    if (!el.open) return;
    for (const d of sections()) if (d !== el && d.open) d.open = false;
  }

  // /docs#password opens that section; any other hash is left alone.
  function openFromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    const el = sections().find((d) => d.id === id);
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ block: 'start' });
  }

  onMount(() => {
    openFromHash();
    addEventListener('hashchange', openFromHash);
    return () => removeEventListener('hashchange', openFromHash);
  });
</script>

<svelte:head><title>{guideTitle}</title></svelte:head>

{#snippet rich(s: string)}{#each parseRich(s) as part, i (i)}{#if part.kind === 'bold'}<strong>{part.text}</strong>{:else if part.kind === 'button'}<span class="btn">{part.text}</span>{:else}{part.text}{/if}{/each}{/snippet}

<article class="guide">
  <h1>{guideTitle}</h1>
  <p class="lead">{guideUi.lead}</p>

  {#each guide as s (s.id)}
    <details name="guide" id={s.id} class="section" data-testid="guide-section-{s.id}" {ontoggle}>
      <summary data-testid="guide-summary-{s.id}">
        <span class="title">{s.title}</span>
        {#if s.tag}<span class="tag {s.tag}" data-testid="guide-tag-{s.id}">{guideUi.tags[s.tag]}</span>{/if}
        <span class="chev" aria-hidden="true">›</span>
      </summary>
      <div class="body">
        {#if s.lead}<p>{@render rich(s.lead)}</p>{/if}
        {#if s.steps}
          <ol class="steps" data-testid="guide-steps-{s.id}">{#each s.steps as step, i (i)}<li>{@render rich(step.text)}</li>{/each}</ol>
        {/if}
        {#each s.lists ?? [] as list (list.title)}
          <h3>{list.title}</h3>
          <ol class="steps">{#each list.items as item, i (i)}<li>{@render rich(item)}</li>{/each}</ol>
        {/each}
        {#if s.bullets}<ul>{#each s.bullets as b, i (i)}<li>{@render rich(b)}</li>{/each}</ul>{/if}
        {#if s.trouble}<p class="trouble"><strong>{guideUi.trouble}</strong> {@render rich(s.trouble)}</p>{/if}
      </div>
    </details>
  {/each}
</article>

<style>
  .guide { font-size: 17px; line-height: 1.6; color: #ddd; }
  .guide :global(p) { color: #ccc; }
  .lead { font-size: 18px; margin-bottom: 20px; }
  h1 { margin-top: 0; }
  h3 { font-size: 18px; margin: 18px 0 4px; color: #fff; }
  details.section { border: 1px solid #2f2f2f; border-radius: 14px; background: #1a1a1a; margin: 12px 0;
    scroll-margin-top: calc(var(--top-bar, 64px) + 12px); }
  summary { list-style: none; display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 8px 14px;
    cursor: pointer; color: #fff; font-size: 19px; font-weight: 700; line-height: 1.3; }
  summary::-webkit-details-marker { display: none; }
  .title { flex: 1; }
  .tag { flex: none; font-size: 13px; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase;
    border-radius: 999px; padding: 2px 10px; }
  .tag.first-time { background: var(--gold); color: #111; }
  .tag.on-the-day { background: #1f7a3a; color: #fff; }
  .tag.optional { border: 1px solid #777; color: #bbb; }
  .chev { flex: none; font-size: 26px; color: #999; transition: transform 0.15s; }
  details[open] .chev { transform: rotate(90deg); }
  .body { padding: 0 16px 14px; }
  li { margin: 6px 0; }
  .steps li::marker { color: var(--gold); font-weight: 800; }
  strong { color: #fff; }
  .btn { display: inline-block; background: var(--gold); color: #111; font-weight: 700; border-radius: 8px;
    padding: 0 10px; line-height: 1.6; white-space: nowrap; }
  .trouble { font-size: 15px; color: #aaa !important; margin-top: 14px; }
  @media print {
    :global(body) { background: #fff !important; color: #000 !important; }
    :global(header.top), :global(footer.credit), .chev { display: none !important; }
    .guide, .guide :global(p), h1, h3, strong, li, summary { color: #000 !important; }
    details.section { background: #fff; border-color: #ccc; break-inside: avoid; }
    .tag { border: 1px solid #999; background: #fff !important; color: #000 !important; }
  }
</style>
