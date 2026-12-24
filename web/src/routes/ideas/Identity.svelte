<script lang="ts">
  import { ClientResponseError } from 'pocketbase';
  import { auth, signInWithPassword } from '$lib/pb';
  import { copy, ideas } from '$lib/labels';
  import PasswordInput from '$lib/components/PasswordInput.svelte';
  import { identity, initials, setIdentity } from './feedback';
  import IdeasSheet from './IdeasSheet.svelte';

  let showing = $state(false);
  let name = $state(''), email = $state(''), password = $state('');
  let login = $state(false), busy = $state(false), error = $state('');
  const current = $derived(ideas.current($identity.name || ideas.anonymous));

  function open() {
    name = $identity.member ? '' : $identity.name;
    login = false;
    error = '';
    showing = true;
  }

  function choose(value?: string) {
    setIdentity($auth.user?.id, value);
    showing = false;
    password = '';
  }

  async function signIn() {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await signInWithPassword(email, password);
      choose();
    } catch (err) {
      error = err instanceof ClientResponseError && err.status === 400 ? copy.passwordMismatch : copy.genericError;
    } finally { busy = false; }
  }
</script>

<button class="avatar" data-testid="ideas-identity" aria-haspopup="dialog" aria-label={ideas.identity + ' · ' + current}
  title={current} onclick={open}>{initials($identity.name)}</button>

{#if showing}
  <IdeasSheet title={login ? copy.signIn : ideas.identity} closeLabel={ideas.close}
    onclose={() => { if (!busy) { showing = false; password = ''; } }}>
    <h2>{login ? copy.signIn : ideas.identity}</h2>
    {#if login}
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
      <p class="current">{current}</p>
      <form onsubmit={e => { e.preventDefault(); if (name.trim()) choose(name); }}>
        <label for="ideas-name">{ideas.nickname}</label>
        <input id="ideas-name" maxlength="32" autocomplete="nickname" bind:value={name} />
        <button disabled={!name.trim()}>{ideas.chooseName}</button>
      </form>
      {#if $auth.user}
        <button class="secondary" onclick={() => choose()}>{ideas.account($auth.user.name)}</button>
      {:else}
        <button class="secondary" onclick={() => login = true}>{copy.signIn}</button>
      {/if}
      <button class="secondary" onclick={() => choose('')}>{ideas.useAnonymous}</button>
      <p class="note">{ideas.identityNote}</p>
    {/if}
  </IdeasSheet>
{/if}

<style>
  .avatar { flex: none; display: grid; place-items: center; background: transparent; color: var(--gold-soft);
    width: 40px; min-height: 40px; border-radius: 50%; border: 2px solid currentColor; padding: 0; margin: 0;
    font-size: 16px; }
  h2 { text-align: center; font-size: 22px; margin: 0; }
  .current { text-align: center; margin: 6px 0; color: var(--gold-soft); }
  form { margin: 12px 0 0; }
  label { margin: 12px 0 0; }
  a { display: inline-block; padding-block: 10px; margin-top: 6px; }
  .note { margin: 14px 0 0; color: #ccc; font-size: 14px; line-height: 1.4; }
</style>
