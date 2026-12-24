<script lang="ts">
  import { initials, nameColour } from '$lib/chatColour';
  let { name, id }: { name: string; id?: string } = $props();
</script>

<span aria-hidden="true" data-testid="chat-avatar" style:--accent={nameColour(id || name)}>
  {#if name}
    {initials(name)}
  {:else}
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
      <circle cx="12" cy="8" r="4"/><path d="M4 21v-1a8 6 0 0 1 16 0v1z"/>
    </svg>
  {/if}
</span>

<style>
  span { position: absolute; top: 0; left: -42px; display: grid; place-items: center;
    border-radius: 50%; width: 31px; height: 31px; color: var(--accent);
    background: color-mix(in srgb, var(--accent) 23%, #11191e);
    font: 700 12px/1 system-ui; letter-spacing: .015em; }
</style>
