<script lang="ts">
  import { fmtDate, todayInTz } from '$lib/time';
  let { at, previous }: { at: string; previous?: string } = $props();
  const date = $derived(todayInTz(new Date(at)));
</script>

{#if !previous || todayInTz(new Date(previous)) !== date}
  <div data-testid="chat-date">{fmtDate(date)}</div>
{/if}

<style>
  div { display: flex; align-items: center; gap: 10px; padding: 9px 0 7px; color: #bcb7ab;
    font: 600 12px/1.3 system-ui; }
  div::before, div::after { content: ''; height: 1px; background: #45423e; flex: 1; }
</style>
