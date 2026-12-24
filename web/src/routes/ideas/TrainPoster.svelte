<script lang="ts">
  import { ideas } from '$lib/labels';
</script>

<div class="poster">
  <div class="line"><b>{ideas.line}</b> {ideas.date}</div>
  <h1>{ideas.title}</h1>
  <svg preserveAspectRatio="xMaxYMid meet" viewBox="0 0 224 158" aria-hidden="true" fill="none"
    stroke-linejoin="round" stroke-linecap="round">
    <!-- Projection lines and dimension marks on the drawing sheet. -->
    <g stroke="#a1d8ff" stroke-width="1">
      <path stroke-dasharray="5 4" d="M70 4v150M12 82l212-8M18 119l206-14M115 15v136M151 24v113"/>
      <path d="M16 144l208-33M33 157l191-38M118 157l106-29M184 157l40-21"/>
      <path d="M9 53h35M9 137h30M16 53v84M33 140v14M105 136v15M33 149l72-3M117 37l99 23M121 30l-6 30m103-8-6 28"/>
      <path fill="#a1d8ff" d="M16 53l-2 7h4zM16 137l-2-7h4zM33 149l7-2v4zM105 146l-7 2v-4zM117 37l8-1-1 4zM216 60l-8 1 1-4z"/>
      <circle cx="177" cy="28" r="9"/><path d="M165 28h24M177 16v24M184 35l32 32"/>
    </g>
    <!-- Two levels of windows on the gallery cars. -->
    <g stroke="#deefff" stroke-width="1.65">
      <path d="M94 53l132 30v32l-128 20Z" fill="#0b467e"/>
      <path d="M105 64l120 23m-120 6 120 3m-120 4h120m-120 20 120-11m-120 19 120-15M150 66v61m5-60v59m35-51v45m4-44v43"/>
      <g stroke-width="1.2" fill="#246499">
        <path d="M112 70l12 2v14l-12-1zM130 73l13 2v12l-13-1zM112 104h12v10l-12 1zM130 104h13v9l-13 1z"/>
        <path d="M161 79l9 2v8l-9-1zM175 82l10 2v7l-10-1zM161 103h9v8l-9 1zM175 103h10v7l-10 1z"/>
        <path d="M199 87l8 1v5l-8-1zM212 89l8 1v4l-8-1zM199 102h8v5l-8 1zM212 102h8v4l-8 1z"/>
      </g>
      <path d="M113 133v3l17-3v-3m34-6v3l12-2v-3M41 135v6h10v-6m34-3v6h11v-6"/>
      <path d="M34 135V71q0-14 14-15l42-3q16-1 16 15v63Z" fill="#0b467e" stroke-width="2.3"/>
      <path d="M35 77l70-4M35 98l70-3M35 103l35 17 35-20m-70 11 35 17 35-21M35 127l70-4"/>
      <path fill="#246499" d="M41 81l14-1v12l-14 1zM85 78l14-1v12l-14 1z"/>
      <path fill="#0b467e" d="M60 70l20-1v54l-20 1Z"/><path d="M65 78l10-1v20l-10 1zM65 103h3M57 133v5h26v-6"/>
      <g fill="#ffdd80"><circle cx="70" cy="63" r="3.8"/><circle cx="46" cy="116" r="3.3"/><circle cx="94" cy="113" r="3.3"/></g>
      <path stroke-dasharray="7 3 1 3" stroke="#91cfff" stroke-width="1" d="M70 56v84"/>
    </g>
    <g transform="rotate(-4 70 51)" stroke="#fff" stroke-width="1.8">
      <path fill="#cc3a40" d="M38 47Q48 13 75 9Q95 6 110 35L92 27l7 21Z"/>
      <path d="M52 42Q62 25 80 22M86 19l7 9"/>
      <circle cx="110" cy="34" r="8" fill="#f4fbff"/>
      <path fill="#f4fbff" d="M33 46Q35 41 44 41Q72 37 96 41Q105 41 105 50Q105 56 98 55Q72 52 40 56Q31 57 33 46Z"/>
    </g>
  </svg>
</div>
<div class="route">{ideas.route}</div>
<p><strong>{ideas.draft}</strong> {ideas.invitation}</p>

<style>
  .poster { position: relative; isolation: isolate; background-color: #0c467d;
    background-image: linear-gradient(#9edcff20 1px,transparent 1px), linear-gradient(90deg,#9edcff20 1px,transparent 1px),
      linear-gradient(#9edcff14 1px,transparent 1px), linear-gradient(90deg,#9edcff14 1px,transparent 1px);
    background-size: 60px 60px,60px 60px,12px 12px,12px 12px;
    color: white; padding: 17px 0 18px 5%; overflow: hidden; }
  .line { display: flex; align-items: center; gap: 8px; font: 750 clamp(12px,3.2vw,15px) var(--mono);
    letter-spacing: .05em; text-transform: uppercase; }
  b { border: 1px solid #b4dcff; padding: 2px 5px; border-radius: 2px; }
  h1 { font-family: system-ui, sans-serif; font-weight: 850; letter-spacing: -.04em;
    font-size: clamp(20px,7.2vw,48px); line-height: 1.04; max-width: 55%; margin: 10px 0 0; }
  svg { position: absolute; right: 0; top: 0; width: 50%; height: 100%; z-index: -1; }
  .route { padding: 7px 8px; background: #07345f; border-top: 1px solid #a1d8ff; color: white;
    font: 700 clamp(13px,3.8vw,17px) var(--mono); text-align: center; }
  p { margin: 0; padding: 13px 5%; background: #e1eef6; border-bottom: 1px solid #abc7d9;
    font-size: clamp(15px, 4vw, 17px); color: #143d5c; line-height: 1.4; text-wrap: pretty; }
  strong { color: #07345f; font-weight: 800; }
</style>
