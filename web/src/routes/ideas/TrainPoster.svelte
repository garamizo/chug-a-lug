<script lang="ts">
  import { ideas } from '$lib/labels';
</script>

<div class="poster">
  <div class="line"><b>{ideas.line}</b> {ideas.date}</div>
  <h1>{ideas.title}</h1>
  <svg preserveAspectRatio="xMaxYMax meet" viewBox="0 0 216 148" aria-hidden="true">
    <!-- Chicago skyline behind a cab car and two gallery coaches. -->
    <circle cx="131" cy="66" r="52" fill="#ffbd42"/>
    <path fill="#8fc9e7" d="M0 100 70 79h14V63h9V51h7v10h6V37h6v-8h4V8h2v21h6V5h2v24h4v8h4v18h8V43h12v23h9V48h5l5-16 5 16h6v19h11V50h21v80H0Z"/>
    <path fill="#347fa9" d="M35 110V88h46V75h8V61h13v20h8V59h14v17h20V57h14v25h19V61h12v-8h12v18h15v63H35z"/>
    <path d="m14 142 202-39v45H0z" fill="#0c243f"/>
    <path stroke="#a0d3ec" stroke-width="2" d="M216 112 9 148m207-31L80 148"/>
    <g stroke="#0c2949" stroke-width="2.5" stroke-linejoin="round">
      <path d="M92 60 217 87v25l-125 23Z" fill="#dbe7ea"/>
      <path d="m99 70 118 19v6l-118-7zm0 26 118 2v6l-118 11z" fill="#164e78"/>
      <path d="M144 71v54m41-44v36" stroke-width="4"/>
      <path d="M120 67v59m12-57v55m24-51v48m11-46v45m9-42v40m18-35v32m8-30v29m7-28v27" stroke="#dbe7ea"/>
      <path d="m103 118 113-12" stroke="#e84a3d" stroke-width="4"/>
      <path d="m38 128 1-54q0-13 12-15l40-3q15 0 15 16v61l-67 5z" fill="#edf4f2"/>
      <path d="m40 79 65-3v21l-66 3z" fill="#005b98" stroke="none"/>
      <path d="m45 81 15-1v14l-15 1zm39-2 15-1v14l-15 1z" fill="#0e2a46"/>
      <path d="m39 102 33 16 34-19v17l-34 19-33-16Z" fill="#de4238" stroke="none"/>
      <path d="M63 72h18v56H63z" fill="#c2d4de"/>
      <path d="M67 80h10v21H67z" fill="#173957"/>
      <path d="m37 128 70-2v11l-70 3z" fill="#122337"/>
      <g fill="#ffcd57"><circle cx="72" cy="65" r="4"/><circle cx="50" cy="111" r="4"/><circle cx="94" cy="109" r="4"/></g>
      <!-- The cuff follows the cab roof, just above the headlight. -->
      <g transform="rotate(-4 72 55)">
        <path fill="#ed3835" d="M42 50Q49 14 77 10Q97 7 111 38L93 30L102 51Z"/>
        <path fill="#b32031" stroke="none" d="M47 48Q62 27 88 25Q72 33 74 48Z"/>
        <path fill="#b32031" d="M89 23Q99 25 110 36L95 33" />
        <circle cx="111" cy="37" r="9" fill="#fffaf0"/>
        <path fill="#fffaf0" d="M37 49Q39 43 47 44Q74 40 99 44Q107 44 107 53Q107 60 100 59Q74 55 44 59Q35 60 37 49Z"/>
      </g>
    </g>
  </svg>
</div>
<div class="route">{ideas.route}</div>

<style>
  .poster { position: relative; isolation: isolate; background: linear-gradient(108deg,#072747 20%,#005998);
    color: white; padding: 15px 0 16px 5%; overflow: hidden; }
  .line { display: flex; align-items: center; gap: 9px; font: 750 clamp(12px,3.2vw,15px) var(--mono);
    letter-spacing: .05em; text-transform: uppercase; }
  b { background: #097446; border: 1px solid #8cd9b9; padding: 2px 6px; border-radius: 3px; }
  h1 { font-family: system-ui, sans-serif; font-weight: 900; font-style: italic;
    font-size: clamp(20px,7.2vw,48px); letter-spacing: -.045em; line-height: 1.04; max-width: 55%; margin: 10px 0 0; }
  svg { position: absolute; right: -1px; bottom: -1px; width: 51%; max-height: 100%; z-index: -1; }
  .route { padding: 7px 8px; background: #056242; color: white; text-align: center;
    font-size: clamp(14px,4vw,18px); font-weight: 750; }
</style>
