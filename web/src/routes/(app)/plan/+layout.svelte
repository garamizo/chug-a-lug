<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { auth } from '$lib/pb';
  import { copy } from '$lib/labels';
  import { liveDay } from '$lib/live/day.svelte';
  import { plannerAllowed } from '$lib/plannerGate';

  let { children } = $props();
  // shortcut: client-side only (hooks have no Chicago date); add a hook check if stray event-day drafts ever matter.
  // A route never read (offline, no mirror) fails open: off-day behaviour, harmless. A route read
  // earlier still counts after a later failed read.
  const allowed = $derived((liveDay.routeFailed && !liveDay.routeKnown) || plannerAllowed(page.url.pathname, {
    eventDay: liveDay.isEventDay, currentId: liveDay.itinerary?.id ?? null, isAdmin: !!$auth.user?.is_admin
  }));
  const ready = $derived(liveDay.routeKnown || liveDay.routeFailed);
  $effect(() => { if (ready && !allowed) void goto('/route', { replaceState: true }); });
</script>

{#if !ready}<p>{copy.working}</p>{:else if allowed}{@render children()}{/if}
