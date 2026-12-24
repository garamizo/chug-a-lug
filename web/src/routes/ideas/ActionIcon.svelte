<script lang="ts">
  let { like = false, filled = false }: { like?: boolean; filled?: boolean } = $props();
</script>

<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"
  fill={filled ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
  {#if like}
    <path d="M12 21 3 12C-3 5 6-1 12 6c6-7 15-1 9 6z"/>
  {:else}
    <path d="M4 4h16v13H10l-6 4zM8 9h8M8 13h5"/>
  {/if}
</svg>
