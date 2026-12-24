<script lang="ts">
  let { kind, count, filled = false, testid, label }: {
    kind: 'heart' | 'comment' | 'pass'; count: number; filled?: boolean; testid?: string; label?: string;
  } = $props();
</script>

<span class="mark" role={label ? 'img' : undefined} aria-label={label ? label + ' ' + count : undefined}>
  <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"
    fill={filled ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round">
    {#if kind === 'heart'}
      <path d="M12 21 3 12C-3 5 6-1 12 6c6-7 15-1 9 6z"/>
    {:else if kind === 'pass'}
      <path d="M17 3H6a2 2 0 0 0-2 1.5l-2 8A2 2 0 0 0 4 15h5l-1 5a2 2 0 0 0 3 2l6-8h5V3zM17 3v11"/>
    {:else}
      <path d="M3 4h18v13H10l-6 4v-4H3zM7 9h9M7 13h6"/>
    {/if}
  </svg>
  <span class="badge" class:zero={!count} data-count={count} data-testid={testid}>{count}</span>
</span>

<style>
  .mark { position: relative; display: inline-flex; flex: none; margin: 5px 8px 0 0; }
  .badge { position: absolute; left: 100%; top: 0; transform: translate(-45%, -45%); min-width: 15px;
    padding: 0 3px; background: var(--badge, #ffce5c); color: var(--badge-ink, #172539);
    border-radius: 10px; font: 800 10px/15px system-ui; text-align: center; font-variant-numeric: tabular-nums; }
  .zero { background: var(--zero, #44464a); color: var(--zero-ink, white); }
</style>
