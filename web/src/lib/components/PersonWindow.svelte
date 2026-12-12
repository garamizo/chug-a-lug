<script lang="ts">
  import { currentSession } from '$lib/pb';
  // The edit window on the Manifest: the Conductor changes someone's name, role and Mute; the email is
  // shown but fixed. For the Conductor's own row only the name is editable, saved like Your ticket.
  import { ClientResponseError } from 'pocketbase';
  import { pb } from '$lib/pb';
  import { copy, labels } from '$lib/labels';
  import type { Role } from '$lib/roles';
  let { person, onclose, onsaved }: {
    person: { id: string; name: string; email: string; role: Role; muted: boolean; self: boolean; admin: boolean };
    onclose: () => void; onsaved: () => void;
  } = $props();
  const options: { role: Role; name: string; hint: string }[] = [
    { role: 'crew', name: copy.roleCrew, hint: copy.roleCrewHint },
    { role: 'trainspotter', name: copy.roleTrainspotter, hint: copy.roleTrainspotterHint },
    { role: 'put_off', name: copy.rolePutOff, hint: copy.rolePutOffHint }
  ];
  // Each caller keys the window by person id, so the starting values are read once per person.
  // svelte-ignore state_referenced_locally
  let name = $state(person.name);
  // svelte-ignore state_referenced_locally
  let chosen = $state<Role>(person.role);
  // svelte-ignore state_referenced_locally
  let muted = $state(person.muted);
  const editable = $derived(!person.self && !person.admin);
  let busy = $state(false), error = $state('');
  // A native modal: focus moves in, the page behind is inert, and Escape (the cancel event) closes it.
  let dialog = $state<HTMLDialogElement>();
  $effect(() => { if (dialog && !dialog.open) dialog.showModal(); });

  async function save() {
    const body: { name?: string; role?: Role; muted?: boolean } = {};
    const newName = name.trim().replace(/\s+/g, ' ');
    if (newName !== person.name) body.name = newName;
    let wantMuted = person.muted;
    if (editable) {
      // Putting someone off signs them out everywhere: ask once.
      if (chosen === 'put_off' && person.role !== 'put_off' && !confirm(copy.rolePutOffConfirm)) return;
      // Put off has no Mute box; whatever the person was stays as it was.
      wantMuted = chosen === 'put_off' ? person.muted : muted;
      if (chosen !== person.role) body.role = chosen;
      if (wantMuted !== person.muted) body.muted = wantMuted;
    }
    if (!Object.keys(body).length) { onclose(); return; }
    if (body.muted && !confirm(copy.muteConfirm.replace('{name}', person.name))) return;
    busy = true;
    error = '';
    try {
      if (person.self) {
        // The same path as Your ticket, so the signed-in name updates everywhere.
        const token = pb.authStore.token; const r = await pb.collection('users').update(person.id, { name: newName });
        if (currentSession(token) && r.id === pb.authStore.record?.id) pb.authStore.save(token, r);
      } else {
        await pb.send(`/api/crawl/users/${person.id}/role`, { method: 'POST', body });
      }
    } catch (e) {
      error = e instanceof ClientResponseError && e.status && e.response?.message ? e.response.message : copy.noSignal;
      busy = false;
      return;
    }
    busy = false;
    onsaved();
    onclose();
  }
</script>

<!-- The dialog has no padding of its own, so a click whose target is the dialog fell on the backdrop. -->
<dialog bind:this={dialog} class="person-window" aria-labelledby="person-window-title" data-testid="person-window"
  oncancel={(e) => { e.preventDefault(); onclose(); }}
  onclick={(e) => { if (e.target === dialog) onclose(); }}>
  <div class="body">
    <h2 id="person-window-title">{person.name}</h2>
    <label class="field" for="person-name">{copy.nameLabel}</label>
    <input id="person-name" bind:value={name} maxlength="32" autocomplete="off" data-testid="person-name" />
    <label class="field" for="person-email">{copy.emailLabel}</label>
    <input id="person-email" value={person.email} readonly data-testid="person-email" />
    {#if editable}
      <label class="field" for="person-role">{labels.roleWindow}</label>
      <select id="person-role" bind:value={chosen} data-testid="person-role">
        {#each options as o (o.role)}<option value={o.role}>{o.name}</option>{/each}
      </select>
      <small class="hint" data-testid="person-role-hint">{options.find((o) => o.role === chosen)?.hint}</small>
      {#if chosen !== 'put_off'}
        <label class="option">
          <input type="checkbox" bind:checked={muted} data-testid="role-option-mute" />
          <span><strong>{copy.muteOption}</strong><small>{copy.muteHint}</small></span>
        </label>
      {/if}
    {/if}
    {#if error}<p class="error" role="alert" data-testid="person-error">{error}</p>{/if}
    <div class="actions">
      <button type="button" class="secondary" onclick={onclose} data-testid="person-cancel">{copy.roleCancel}</button>
      <button type="button" onclick={() => void save()} disabled={busy} data-testid="person-save">{copy.roleSave}</button>
    </div>
  </div>
</dialog>

<style>
  .person-window { margin: auto auto 0; width: 100%; max-width: 760px; max-height: 88dvh; padding: 0; border: 0; border-top: 1px solid #444;
    border-radius: 16px 16px 0 0; background: #1b1b1b; color: inherit; overflow-y: auto; overscroll-behavior: contain; }
  .person-window::backdrop { background: rgba(0, 0, 0, .55); }
  :global(html:has(dialog.person-window[open])) { overflow: hidden; }
  .body { padding: 18px 20px calc(24px + env(safe-area-inset-bottom)); }
  h2 { margin: 0 0 8px; font-size: 19px; overflow-wrap: anywhere; }
  .field { display: block; margin: 10px 0 4px; font-size: 13px; color: #9a9a9a; }
  input:not([type='checkbox']), select { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 10px; min-height: 44px;
    border-radius: 10px; border: 1px solid #555; background: #202020; color: #fff; }
  input[readonly] { color: #aaa; background: #181818; }
  .hint { display: block; margin-top: 6px; color: #9a9a9a; font-size: 13px; }
  .option { display: flex; align-items: flex-start; gap: 12px; padding: 12px 0; border-bottom: 1px solid #2a2a2a; min-height: 44px; }
  .option input[type='checkbox'] { width: 24px; height: 24px; margin: 1px 0 0; flex: none; }
  .option span { display: grid; gap: 2px; }
  .option small { color: #9a9a9a; font-size: 13px; }
  .actions { display: flex; gap: 10px; margin-top: 12px; }
  .actions button { flex: 1; }
</style>
