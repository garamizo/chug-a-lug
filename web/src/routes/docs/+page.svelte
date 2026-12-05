<script lang="ts">
  // The family guide: public, signed in or not. All of its prose is in $lib/guide.
  import { guide, guideIntro, guideTitle, type GuideSection } from '$lib/guide';
  import { parseRich } from '$lib/guideText';
</script>

<svelte:head><title>{guideTitle}</title></svelte:head>

{#snippet rich(s: string)}{#each parseRich(s) as part, i (i)}{#if part.kind === 'bold'}<strong>{part.text}</strong>{:else if part.kind === 'button'}<span class="btn">{part.text}</span>{:else}{part.text}{/if}{/each}{/snippet}

{#snippet body(s: GuideSection)}
  {#each s.intro ?? [] as p, i (i)}<p>{@render rich(p)}</p>{/each}
  {#if s.steps}<ol class="steps">{#each s.steps as step, i (i)}<li>{@render rich(step)}</li>{/each}</ol>{/if}
  {#if s.legend}<ol class="legend">{#each s.legend as item, i (i)}<li>{@render rich(item)}</li>{/each}</ol>{/if}
  {#if s.bullets}<ul>{#each s.bullets as b, i (i)}<li>{@render rich(b)}</li>{/each}</ul>{/if}
  {#each s.tips ?? [] as tip, i (i)}<p class="tip">{@render rich(tip)}</p>{/each}
{/snippet}

{#snippet figures(s: GuideSection)}
  {#if s.images?.length}
    <div class="figs">
      {#each s.images as img (img.src)}<figure class:wide={img.wide}><img src={img.src} alt={img.alt} loading="lazy" /></figure>{/each}
    </div>
  {/if}
{/snippet}

<article class="guide">
  <h1 id="top">{guideTitle}</h1>
  <p class="lead">{guideIntro}</p>

  <nav class="contents" aria-label="Contents" data-testid="guide-contents">
    <ol>{#each guide as s (s.id)}<li><a href="#{s.id}">{s.title}</a></li>{/each}</ol>
  </nav>

  {#each guide as s, n (s.id)}
    <section id={s.id} data-testid="guide-section-{s.id}">
      <h2><span class="num">{n + 1}</span>{s.title}</h2>
      <div class="pair">
        <div class="text">{@render body(s)}</div>
        {@render figures(s)}
      </div>
      {#each s.subsections ?? [] as sub (sub.id)}
        <div class="sub" id={sub.id}>
          <h3>{sub.title}</h3>
          <div class="pair">
            <div class="text">{@render body(sub)}</div>
            {@render figures(sub)}
          </div>
        </div>
      {/each}
      <p class="back"><a href="#top">Back to contents</a></p>
    </section>
  {/each}
</article>

<style>
  .guide { font-size: 17px; line-height: 1.6; color: #ddd; }
  .guide :global(p) { color: #ccc; }
  .lead { font-size: 18px; }
  h1 { margin-top: 0; }
  h2 { display: flex; align-items: center; gap: 12px; font-size: 24px; line-height: 1.3; margin: 0 0 12px; color: #fff; }
  h3 { font-size: 20px; margin: 28px 0 8px; color: #fff; }
  .num { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px;
    border-radius: 50%; background: var(--gold); color: #111; font-size: 18px; font-weight: 800; }
  section { scroll-margin-top: calc(var(--top-bar, 64px) + 12px); padding-top: 28px; margin-top: 28px; border-top: 1px solid #2a2a2a; }
  .sub { scroll-margin-top: calc(var(--top-bar, 64px) + 12px); }
  .contents { background: #1a1a1a; border: 1px solid #2f2f2f; border-radius: 14px; padding: 12px 16px; }
  .contents ol { margin: 0; padding-left: 24px; }
  .contents li { padding: 6px 0; }
  .contents a { display: inline-block; min-height: 32px; }
  li { margin: 6px 0; }
  .steps li::marker, .legend li::marker { color: var(--gold); font-weight: 800; }
  .legend li::marker { color: #e0245e; }
  strong { color: #fff; }
  .btn { display: inline-block; background: var(--gold); color: #111; font-weight: 700; border-radius: 8px;
    padding: 0 10px; line-height: 1.6; white-space: nowrap; }
  .tip { background: #1d1a12; border-left: 4px solid var(--gold); border-radius: 8px; padding: 10px 14px; }
  .figs { display: flex; flex-direction: column; align-items: center; gap: 16px; margin: 16px 0; }
  figure { margin: 0; width: 100%; max-width: 320px; }
  figure.wide { max-width: 360px; }
  figure img { display: block; width: 100%; height: auto; border-radius: 12px; border: 1px solid #333; }
  .back { font-size: 15px; margin-top: 20px; }
  @media (min-width: 720px) {
    .pair { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 28px; align-items: start; }
    .figs { margin-top: 0; }
  }
  @media print {
    :global(body) { background: #fff !important; color: #000 !important; }
    :global(header.top), :global(footer.credit), .back { display: none !important; }
    .guide, .guide :global(p), h1, h2, h3, strong, li { color: #000 !important; }
    .tip { background: #f5f0e0; }
    .contents { background: #fff; border-color: #ccc; }
    .contents a { color: #000; }
    h2, h3 { break-after: avoid; }
    h2 + .pair .text, .sub h3 + .pair .text { break-before: avoid; }
    section { border-top-color: #ccc; break-inside: auto; }
    .figs, figure { break-inside: avoid; }
    figure img { border-color: #999; }
  }
</style>
