<script lang="ts">
  import { auth } from '$lib/pb';
  import { clientClock } from '$lib/sim/clock.svelte';
  import { CLOCK_RATES, isFollowing, type ClockCommand } from '$lib/sim/clock';
  import { labels, copy } from '$lib/labels';
  import { clockInputToUtc } from '$lib/sim/clockInput';
  import { todayInTz, fmtDateTime, fmtTime } from '$lib/time';
  let time = $state('');
  let date = $state('');
  let error = $state('');
  let busy = $state(false);
  async function change(command: ClockCommand) {
    busy = true; error = '';
    try { await clientClock.control(command); }
    catch (err) { error = (err as Error).message; }
    finally { busy = false; }
  }
  function seek() {
    const sample = clientClock.sample;
    if (!sample) { error = copy.simInvalidControl; return; }
    try {
      const day = sample.source === 'live' ? date || todayInTz(new Date(sample.eventNow)) : sample.serviceDate;
      void change({ action: 'seek', at: clockInputToUtc(day, time) });
    } catch { error = copy.simInvalidControl; }
  }
</script>
<svelte:head><title>{labels.simulationMode}</title></svelte:head>
<h1>{labels.simulationMode}</h1>
{#if !clientClock.enabled}<p>{copy.simDisabled}</p>
{:else if !$auth.user?.is_admin}<p>{copy.simAdminOnly}</p>
{:else if clientClock.sample}
  {#if clientClock.sample.source === 'live'}
    <p data-testid="clock-now">{todayInTz(new Date(clientClock.sample.eventNow))} · {fmtTime(new Date(clientClock.sample.eventNow))}</p>
    <p>{isFollowing(clientClock.sample) ? copy.clockTrainsLive : copy.clockTrainsTimetable}</p>
    {#if clientClock.sample.covered === false}<p role="status">{copy.clockNotCovered}</p>{/if}
  {:else}
    <p>{clientClock.sample.serviceDate} · {clientClock.sample.source === 'recording' ? copy.simRecorded : copy.simTimetable}</p>
    <p>{copy.simWindow}: {fmtDateTime(clientClock.sample.windowStart)} – {fmtDateTime(clientClock.sample.windowEnd)}</p>
  {/if}
  <button disabled={busy || clientClock.sample.ended} onclick={() => change({ action: clientClock.sample?.rate ? 'pause' : 'resume' })} data-testid="sim-toggle">{clientClock.sample.rate ? copy.simPause : copy.simResume}</button>
  <div class="rates" aria-label={copy.simSpeed}>
    {#each CLOCK_RATES as rate}<button class="secondary" aria-pressed={clientClock.sample.resumeRate === rate} disabled={busy} onclick={() => change({ action: 'rate', rate })}>{rate}×</button>{/each}
  </div>
  {#if clientClock.sample.source === 'live'}
    <label>{copy.clockEventDate}<input type="date" bind:value={date} data-testid="clock-date" /></label>
    <label>{copy.simForwardTime}<input type="time" bind:value={time} data-testid="clock-time" /></label>
    <button disabled={busy || !time} onclick={seek} data-testid="clock-set">{copy.clockSet}</button>
    <button class="secondary" disabled={busy || isFollowing(clientClock.sample)} onclick={() => change({ action: 'follow' })} data-testid="clock-follow">{copy.clockFollow}</button>
  {:else}
    <label>{copy.simForwardTime}<input type="time" bind:value={time} /></label>
    <button disabled={busy || clientClock.sample.rate !== 0 || !time} onclick={seek}>{copy.simSeek}</button>
  {/if}
{/if}
{#if error}<p role="alert">{error}</p>{/if}
<style>.rates { display: flex; flex-wrap: wrap; gap: 8px; } .rates button { width: auto; flex: 1; } [aria-pressed="true"] { outline: 2px solid #ffb400; }</style>
