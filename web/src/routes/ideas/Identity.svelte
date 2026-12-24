<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { ClientResponseError } from 'pocketbase';
  import { auth, signInWithPassword } from '$lib/pb';
  import { copy, ideas, labels } from '$lib/labels';
  import PasswordInput from '$lib/components/PasswordInput.svelte';
  import { identity, identityDialog, setIdentity, type IdentityDialog } from './feedback';
  import IdeasSheet from './IdeasSheet.svelte';

  let { dialog: request }: { dialog: IdentityDialog } = $props();
  const dialog = untrack(() => request);
  const account = untrack(() => $auth.user?.id);
  const title = $derived(dialog.mode === 'login' ? copy.signIn : dialog.mode === 'ticket' ? labels.yourTicket : ideas.firstName);
  let name = $state(untrack(() => $identity.name)), email = $state(''), password = $state('');
  let busy = $state(false), error = $state('');
  let confirmed = false;

  // Never continue a pending guest action after a different account signs in.
  $effect(() => {
    if (dialog.mode !== 'login' && account !== $auth.user?.id) identityDialog.set(null);
  });
  onDestroy(() => {
    if (dialog.mode === 'first') dialog.finish(confirmed);
  });

  function choose(value?: string) {
    if (account === $auth.user?.id) {
      setIdentity(account, value);
      confirmed = true;
    }
    identityDialog.set(null);
  }

  async function signIn() {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await signInWithPassword(email, password);
      setIdentity($auth.user?.id);
      identityDialog.set(null);
    } catch (err) {
      error = err instanceof ClientResponseError && err.status === 400 ? copy.passwordMismatch : copy.genericError;
    } finally { busy = false; }
  }
</script>

<IdeasSheet {title} closeLabel={ideas.close} onclose={() => { if (!busy) identityDialog.set(null); }}>
  <h2>{title}</h2>
  {#if dialog.mode === 'login'}
    <form onsubmit={e => { e.preventDefault(); void signIn(); }}>
      <label for="ideas-email">{copy.emailLabel}</label>
      <input id="ideas-email" type="email" autocomplete="username" required bind:value={email} disabled={busy}/>
      <label for="ideas-password">{copy.passwordField}</label>
      <PasswordInput id="ideas-password" autocomplete="current-password" bind:value={password} disabled={busy}/>
      {#if error}<p role="alert" class="error">{error}</p>{/if}
      <button disabled={busy || !password}>{busy ? copy.working : copy.signIn}</button>
    </form>
    <a href="/login/forgot">{copy.forgotPassword}</a>
  {:else}
    <form onsubmit={e => { e.preventDefault(); if (name.trim()) choose(name); }}>
      <label for="ideas-name">{ideas.nickname}</label>
      <input id="ideas-name" maxlength="32" autocomplete="nickname" bind:value={name} aria-describedby="name-hint" />
      <p id="name-hint">{ideas.nameHint}</p>
      <button disabled={!name.trim() || ($identity.member && name.trim() === $identity.name)} data-testid="confirm-name">
        {dialog.mode === 'first' ? ideas.confirmName[dialog.action] : ideas.chooseName}
      </button>
    </form>
    {#if dialog.mode === 'ticket'}
      {#if $auth.user && !$identity.member}
        <button class="secondary" onclick={() => choose()}>{ideas.account($auth.user.name)}</button>
      {/if}
      <button class="secondary" onclick={() => choose('')}>{ideas.useAnonymous}</button>
      {#if $auth.user}<a href="/account">{ideas.editAccount}</a>{/if}
    {/if}
  {/if}
</IdeasSheet>

<style>
  h2 { text-align: center; font-size: 22px; margin: 0; }
  form { margin: 12px 0 0; }
  label { margin: 12px 0 0; }
  a { display: inline-block; padding-block: 10px; margin-top: 6px; }
  #name-hint { margin: 8px 0; color: #ccc; font-size: 14px; line-height: 1.4; }
</style>
