<script lang="ts">
  // The family guide: public, signed in or not. All of its words are in $lib/guide.
  // Every section starts closed; one is open at a time (spec: 2026-12-05-guide-simplify-design.md).
  import { onMount, tick } from 'svelte';
  import { guide, guideTitle, guideUi } from '$lib/guide';
  import { parseRich } from '$lib/guideText';
  import GuideWalkthrough from '$lib/components/GuideWalkthrough.svelte';

  const sections = () => [...document.querySelectorAll<HTMLDetailsElement>('details.section')];

  // Each walkthrough's step. Only the reader's own click on a header sends it back to step 1: opening
  // a section from code (a link, printing) keeps its place.
  let steps = $state<Record<string, number>>(Object.fromEntries(guide.map((s) => [s.id, 0])));
  // Which sections are open, as the browser last reported (a walkthrough renders only while open).
  let opened = $state<Record<string, boolean>>({});
  // Each header's height: an open walkthrough topic is one screen tall, header included.
  let headers = $state<Record<string, number>>({});
  function onsummaryclick(id: string, e: MouseEvent) {
    if ((e.currentTarget as HTMLElement).closest('details')?.open) return;
    steps[id] = 0;
    opened[id] = true; // now, not at the late toggle event: a quick Tab lands on the walkthrough
  }

  // While printing every section is open on purpose.
  let printing = false;
  // Phones older than Safari 17.2 / Chrome 120 ignore <details name>: close the others by hand. Reads
  // the live `open` state, because the browser delivers toggle events late (after other changes).
  async function ontoggle(e: Event) {
    const el = e.currentTarget as HTMLDetailsElement;
    opened[el.id] = el.open;
    if (printing || !el.open) return;
    for (const d of sections()) if (d !== el && d.open) d.open = false;
    // The walkthrough is sized for one screen under this header: put the header at the top, once the
    // walkthrough is in the page (scrolling earlier is clamped against the shorter page).
    await tick();
    if (el.open) el.scrollIntoView({ block: 'start' });
  }

  function done(id: string) {
    const el = sections().find((d) => d.id === id);
    if (!el) return;
    el.open = false;
    const summary = el.querySelector('summary');
    summary?.focus();
    summary?.scrollIntoView({ block: 'nearest' });
  }

  // Printing: every section open as a numbered list, then the reader back where they were.
  let remembered: string | undefined;
  function beforeprint() {
    remembered = sections().find((d) => d.open)?.id;
    printing = true;
    for (const d of sections()) { d.removeAttribute('name'); d.open = true; }
  }
  function afterprint() {
    for (const d of sections()) d.open = false;
    for (const d of sections()) { d.setAttribute('name', 'guide'); if (d.id === remembered) d.open = true; }
    printing = false;
  }

  // /docs#password opens that section (its toggle scrolls it into place); any other hash, malformed
  // ones included, is left alone.
  function openFromHash() {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const el = sections().find((d) => d.id === id);
    if (el) el.open = true;
  }

  onMount(() => {
    openFromHash();
    addEventListener('hashchange', openFromHash);
    return () => removeEventListener('hashchange', openFromHash);
  });
</script>

<svelte:head><title>{guideTitle}</title></svelte:head>
<svelte:window onbeforeprint={beforeprint} onafterprint={afterprint} />

{#snippet rich(s: string)}{#each parseRich(s) as part, i (i)}{#if part.kind === 'bold'}<strong>{part.text}</strong>{:else if part.kind === 'button'}<span class="btn">{part.text}</span>{:else}{part.text}{/if}{/each}{/snippet}

<article class="guide">
  <h1>{guideTitle}</h1>
  <p class="lead">{guideUi.lead}</p>

  {#each guide as s (s.id)}
    <details name="guide" id={s.id} class="section" class:walkable={!!s.steps} style:--header="{headers[s.id] ?? 56}px" data-testid="guide-section-{s.id}" {ontoggle}>
      <summary data-testid="guide-summary-{s.id}" bind:offsetHeight={headers[s.id]} onclick={(e) => onsummaryclick(s.id, e)}>
        <span class="title">{s.title}</span>
        {#if s.tag}<span class="tag {s.tag}" data-testid="guide-tag-{s.id}">{guideUi.tags[s.tag]}</span>{/if}
        <span class="chev" aria-hidden="true">›</span>
      </summary>
      <div class="body">
        {#if s.lead}<p>{@render rich(s.lead)}</p>{/if}
        {#if s.steps}<GuideWalkthrough section={s} open={!!opened[s.id]} bind:step={steps[s.id]} ondone={() => done(s.id)} />{/if}
        {#each s.lists ?? [] as list (list.title)}
          <h3>{list.title}</h3>
          <ol class="steps">{#each list.items as item, i (i)}<li>{@render rich(item)}</li>{/each}</ol>
        {/each}
        {#if s.bullets}<ul>{#each s.bullets as b, i (i)}<li>{@render rich(b)}</li>{/each}</ul>{/if}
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
  /* An open walkthrough topic fills the screen under the top bar and holds it there; close it to scroll on.
     svh: the height with the browser's bars showing, so it does not change as they hide. */
  details.walkable[open] { scroll-snap-align: start; }
  details.walkable[open] > .body { box-sizing: border-box; display: flex; flex-direction: column;
    height: calc(100svh - var(--top-bar, 64px) - 24px - 2px - var(--header)); }
  :global(html:has(details.walkable[open])) { scroll-snap-type: y mandatory; }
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
  @media print {
    :global(body) { background: #fff !important; color: #000 !important; }
    :global(header.top), :global(footer.credit), .chev { display: none !important; }
    .guide, .guide :global(p), h1, h3, strong, li, summary { color: #000 !important; }
    .steps li::marker { color: #000; }
    details.section { background: #fff; border-color: #ccc; break-inside: avoid; }
    details.walkable[open] > .body { height: auto; display: block; }
    :global(html) { scroll-snap-type: none !important; }
    .tag { border: 1px solid #999; background: #fff !important; color: #000 !important; }
  }
</style>
