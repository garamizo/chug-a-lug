<script lang="ts">
  // The header menu: only what fits the phase. The Conductor's own items are red.
  import { clientClock } from '$lib/sim/clock.svelte';
  import { page } from '$app/state';
  import { initials } from '$lib/chatColour';
  import { goto } from '$app/navigation';
  import { copy, labels } from '$lib/labels';
  import { logout, auth } from '$lib/pb';
  import { liveDay } from '$lib/live/day.svelte';
  import { isStandalone } from '$lib/standalone';
  import { menuPhase } from '$lib/menuPhase';

  let { open, unread, onclose, publicName, onidentity }: {
    open: boolean; unread: number; onclose: () => void; publicName: string;
    onidentity: (mode: 'ticket' | 'login') => void;
  } = $props();

  const guest = $derived(!$auth.user);
  const publicTicket = $derived(guest || page.route.id === '/ideas');
  function identify(mode: 'ticket' | 'login') {
    onclose();
    onidentity(mode);
  }

  function show(node: HTMLDialogElement) {
    node.showModal();
    return { destroy: () => node.close() };
  }
  const go = (href: string) => { onclose(); void goto(href); };
  // A browser opens the guide beside the app; the installed app has no tabs, so it stays in the app.
  const guideTarget = $derived(open && !isStandalone() ? '_blank' : undefined);
  const phase = $derived(menuPhase({ hasRoute: liveDay.hasRoute, eventDate: liveDay.itinerary?.event_date ?? null, today: liveDay.today, closedAt: liveDay.closedAt }));
  const phaseItem = $derived(phase === 'planner' ? { href: '/plan', label: labels.planningPhase }
    : phase === 'live' ? { href: '/live', label: labels.livePhase } : { href: '/live/closing', label: labels.wrapUpPhase });
</script>

{#if open}
  <dialog class="menu-drawer" use:show aria-label={copy.menu}
    oncancel={e => { e.preventDefault(); onclose(); }}
    onclick={e => { if (e.target === e.currentTarget) onclose(); }}>
    <button type="button" class="dismiss" aria-label={copy.close} onclick={onclose}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M6 6l12 12M6 18 18 6" />
      </svg>
    </button>
    <nav aria-label={copy.menu} data-testid="app-menu">
      {#if guest}
        <button type="button" class="item" data-testid="menu-login"
          onclick={() => page.route.id === '/ideas' || page.route.id === '/docs' ? identify('login') : go('/login')}>
          <span class="label">{copy.signIn}</span>
        </button>
      {:else}
        <button type="button" class="item" onclick={() => go('/notifications')} data-testid="menu-notifications">
          <span class="label">{copy.notifications}</span>
          {#if unread}<span class="badge">{unread}</span>{/if}
        </button>
        <button type="button" class="item" onclick={() => go(phaseItem.href)} data-testid="menu-phase">
          <span class="label">{phaseItem.label}</span>
        </button>
      {/if}
      <button type="button" class="item" onclick={() => publicTicket ? identify('ticket') : go('/account')} data-testid="menu-account">
        <span class="label">{labels.yourTicket}</span>
        {#if publicTicket}<span class="avatar" aria-hidden="true">{initials(publicName)}</span>{/if}
      </button>
      {#if !guest}
        <a class="item" href="/docs" target={guideTarget} rel={guideTarget ? 'noopener' : undefined} onclick={onclose} data-testid="menu-guide">
          <span class="label">{copy.guide}</span>
        </a>
        {#if $auth.user?.is_admin}
          {#if clientClock.enabled}<button type="button" class="item conductor" onclick={() => go('/sim')} data-testid="menu-sim"><span class="label">{labels.simulationMode}</span></button>{/if}
          <button type="button" class="item conductor" onclick={() => go('/crew/access')} data-testid="menu-manifest"><span class="label">{labels.manifest}</span></button>
        {/if}
        <button type="button" class="item" onclick={() => { onclose(); logout(); }} data-testid="logout">
          <span class="label">{copy.logout}</span>
        </button>
      {/if}
    </nav>
  </dialog>
{/if}

<style>
  dialog { margin: 0 0 0 auto; width: min(310px, 86vw); height: 100dvh; max-height: none;
    padding: 0; border: 0; border-left: 1px solid #2a2a2a; background: #1a1a1a; overscroll-behavior: contain; }
  dialog::backdrop { background: #0009; }
  :global(html:has(dialog[open].menu-drawer)) { overflow: hidden; }
  .dismiss { display: grid; place-items: center; width: 44px; min-height: 44px; background: none;
    margin: 7px 10px 5px auto; padding: 0; color: var(--gold-soft); }
  .item { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 56px; padding: 14px 20px;
    margin: 0; border: 0; border-bottom: 1px solid #2a2a2a; border-radius: 0; background: transparent;
    color: #eee; font-size: 16.5px; font-weight: 600; text-align: left; text-decoration: none; }
  .avatar { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%;
    border: 2px solid var(--gold); color: var(--gold-soft); font-size: 13px; }
  .item.conductor { color: var(--danger); }
  .label { flex-grow: 1; }
  .badge { font-size: 13px; font-weight: 700; color: #ffb400; }
</style>
