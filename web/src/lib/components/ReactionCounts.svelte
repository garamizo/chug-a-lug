<script lang="ts">
  import { emojis, reactionOptions, type Emoji } from '$lib/labels';
  let { counts, selected }: { counts?: Partial<Record<Emoji, number>>; selected?: Emoji | '' } = $props();
  const active = $derived(emojis.filter(key => counts?.[key]));
</script>

{#if active.length}
  <span class="react" class:on={!!selected} data-testid="chat-cheers">
    {#each active as key}
      <span class:own={selected === key}>{reactionOptions[key][0]}<small>{counts?.[key]}</small></span>
    {/each}
  </span>
{/if}

<style>
  .react { position: relative; display: flex; gap: 5px; width: fit-content; flex-wrap: wrap;
    margin: 3px 0 -14px; padding: 2px 5px; border-radius: 13px; background: #302e29;
    border: 1px solid #151515; font: 13px/16px system-ui; color: #ddd; }
  .own { color: var(--gold-soft); }
  .on { border-color: #76613a; }
  small { margin-left: 2px; font-weight: 650; }
</style>
