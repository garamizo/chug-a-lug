<script lang="ts">
  // A short note above the planner's stops about what an edit did on its own: places left with no
  // time, a refused edit, a departure that had to move. It goes by itself after a few seconds or
  // when dismissed. The caller keys it, so the same words again start a fresh timer.
  import { onMount } from 'svelte';
  import { copy } from '$lib/labels';
  import IconButton from './IconButton.svelte';

  let { message, ondismiss, ms = 6000 }: { message: string; ondismiss: () => void; ms?: number } = $props();

  onMount(() => {
    const timer = setTimeout(() => ondismiss(), ms);
    return () => clearTimeout(timer);
  });
</script>

<div class="flash" role="status" data-testid="flash">
  <p>{message}</p>
  <IconButton icon="close" size={36} label={copy.dismiss} onclick={ondismiss} testid="flash-dismiss" />
</div>

<style>
  .flash { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 8px; padding: 8px 8px 8px 12px; border: 1px solid #6b5520; border-left-width: 5px;
    border-radius: 10px; background: #241d0c; color: #ffe2a0; font-size: 14px; line-height: 1.4; }
  .flash p { flex: 1; margin: 2px 0 0; overflow-wrap: anywhere; }
</style>
