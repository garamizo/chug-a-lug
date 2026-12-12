<script lang="ts">
  // The Departure Board: a ticket for the run the crawl has to catch, cut like Home's gold ticket
  // (notches at the tear line, a raised edge). The whole ticket changes colour at Last Call and All
  // Aboard so it registers without being read.
  import { copy } from '$lib/labels';
  import { fmtTime } from '$lib/time';
  import { boardState } from '$lib/live/board';
  import { stationUrl } from '$lib/live/venue';
  import { boardTone, compactLine, leadLine } from '$lib/live/present';
  import type { FeedMode, NextTrip } from '$lib/types';

  let { station, stopName, nextStation, trip, walkMin, now, mode, rtFetchedAt, compact = false, notice = '', ridingHome }: {
    station: string; stopName: string; nextStation: string;
    trip: NextTrip | null; walkMin: number; now: Date;
    mode: FeedMode; rtFetchedAt: string | null;
    compact?: boolean; notice?: string;
    /** On the train home: show its arrival instead of a countdown. */
    ridingHome?: { arriveAt: string; toName: string };
  } = $props();

  const stale = $derived(mode !== 'live');
  // Stale means the predictions are not trustworthy, so show the timetable and say so.
  const departIso = $derived(trip ? (stale ? trip.schedDepart : trip.liveDepart ?? trip.schedDepart) : null);
  const arriveIso = $derived(trip ? (stale ? trip.schedArrive : trip.liveArrive ?? trip.schedArrive) : null);
  const board = $derived(departIso ? boardState({ departAt: new Date(departIso), walkMin, now }) : null);
  // Riding home is not a countdown: whatever train the board last knew about must not colour it.
  const tone = $derived(!ridingHome && board ? boardTone(board.state) : 'calm');
</script>

<div class="wrap">
  {#if compact}
    <div class="strip {tone}" data-testid="board-compact">
      <span class="line">{!ridingHome && notice ? notice : compactLine(stopName, walkMin, trip, now, ridingHome)}</span>
      {#if !ridingHome && trip && departIso}<span class="at">{fmtTime(departIso)}</span>{/if}
    </div>
  {:else}
  <div class="card {tone}" data-testid="departure-board">
    {#if ridingHome}
      <h2 class="station">{copy.ridingHome}</h2>
      <div class="lead">
        <div class="big">{copy.arrives} {fmtTime(ridingHome.arriveAt)}</div>
        <div class="sub">{ridingHome.toName}</div>
      </div>
    {:else if trip && board && departIso && arriveIso}
      <div class="head">
        <span class="agency">{copy.metraBnsf}</span>
        <span class="run">{copy.run} {trip.tripId}</span>
      </div>
      <h2 class="station"><a href={stationUrl(station)} target="_blank" rel="noopener" data-testid="station-walk">{station}</a></h2>
      <div class="times">
        <div>
          <div class="cap">{copy.departLabel}</div>
          <div class="clock">{fmtTime(departIso)}</div>

        </div>
        <div>
          <div class="cap">{copy.arriveLabel}</div>
          <div class="clock">{fmtTime(arriveIso)}</div>
          <div class="where">{nextStation}</div>
        </div>
      </div>
      {#if stale}
        <p class="stale" data-testid="timetable-only">
          {#if rtFetchedAt}{copy.timetableOnly} {fmtTime(rtFetchedAt)}{:else}{copy.timetableOnlyNoTime}{/if}
        </p>
      {/if}
      <div class="lead">
        <div class="big">{leadLine(board.state, board.departsInMin)}</div>
        <div class="sub">
          {#if board.state === 'leave_now'}{copy.leaveNowSub} ·
          {:else if board.state === 'warning'}{copy.leaveIn} {Math.max(0, board.departsInMin)} {copy.minutes} ·
          {/if}
          {walkMin} {copy.walkFrom} {stopName}
        </div>
      </div>
    {:else}
      <h2 class="station"><a href={stationUrl(station)} target="_blank" rel="noopener" data-testid="station-walk">{station}</a></h2>
      <p class="lead"><span class="big">{notice || copy.noTrainLeft}</span></p>
    {/if}
  </div>
  {/if}
</div>

<style>
  .wrap { padding: 6px 0 8px; }
  /* The Home ticket's cut: side notches in the page colour at the tear line and a raised edge. */
  .card { position: relative; border-radius: 14px; padding: 12px 18px 14px; display: flex; flex-direction: column; gap: 7px;
    box-shadow: 0 6px 0 var(--edge); margin-bottom: 6px; }
  .calm { background: linear-gradient(135deg, #ffcf4a, var(--gold, #ffb400)); color: #1a1406;
    --faint: rgba(26,20,6,.7); --rule: rgba(0,0,0,.35); --edge: var(--gold-deep, #6b4c10); }
  .last { background: linear-gradient(135deg, #ff9a3c, #e8590c); color: #1a0d04;
    --faint: rgba(26,13,4,.74); --rule: rgba(0,0,0,.35); --edge: #7a2e05; }
  .aboard { background: linear-gradient(135deg, #e0382b, #b01f16); color: #fff;
    --faint: rgba(255,255,255,.84); --rule: rgba(0,0,0,.35); --edge: #5c0f0a; }
  .head { opacity: .85; display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; }
  .head .agency { font-weight: 700; }
  .head .run { color: var(--faint); }
  .station { margin: 0; font-size: 19px; font-weight: 750; line-height: 1.15; }
  .station a { color: inherit; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
  .times { display: flex; gap: 18px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .times > div { flex-grow: 1; }
  .cap { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--faint); }
  .clock { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .where { font-size: 12px; color: var(--faint); }
  .stale { margin: 0; padding: 3px 7px; border-radius: 8px; border: 1px solid var(--rule);
    background: rgba(20,20,19,.07); font-size: 12px; line-height: 1.35; color: inherit; }
  .lead { position: relative; border-top: 2px dashed var(--rule); padding-top: 8px; margin: 0; }
  .lead::before, .lead::after { content: ''; position: absolute; top: -11px; width: 20px; height: 20px; border-radius: 50%;
    background: var(--board-page, #111); }
  .lead::before { left: -28px; } .lead::after { right: -28px; }
  .big { font-size: 20px; font-weight: 800; line-height: 1.1; }
  .aboard .big { font-size: 22px; }
  .sub { font-size: 13px; margin-top: 4px; color: var(--faint); }
  .strip { display: flex; align-items: baseline; gap: 10px; padding: 9px 16px; font-size: 14px; font-weight: 650; }
  .strip .line { flex-grow: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .strip .at { font-variant-numeric: tabular-nums; }
</style>
