/* Vehicle profile: 2015 Honda CR-V 1.6 i-DTEC, AWD, 9-speed automatic (ZF 9HP48). Ireland.
   Everything Honda-specific lives here: decoded gearbox data (22 3083 / 3087), gear from shaft-speed ratio,
   the ATF service mode and the gearbox live card. Proven on the car — see docs/vehicles/crv/findings.md.
   Read-only: only 01/09 PIDs and 22 3083 / 22 3087 are requested. */
(() => {
'use strict';

/* ---------- Parsers (pure; tested in tests/parsers.test.js) ---------- */
// Honda gearbox blocks (found by discovery, CR-V 1.6 i-DTEC 9-speed)
const ZF9 = [4.70, 2.84, 1.91, 1.38, 1.00, 0.81, 0.70, 0.58, 0.48];
function parseGb3083(h){
  const b = (h||'').match(/../g)?.map(x=>parseInt(x,16)) || [];
  if (b.length < 16) return null;
  return {speed:b[4]*256+b[5], turbine:b[10]*256+b[11], output:b[12]*256+b[13], atf:b[14]-40, volts:b[15]/10};
}
function parseGb3087(h){
  const b = (h||'').match(/../g)?.map(x=>parseInt(x,16)) || [];
  if (b.length < 22) return null;
  return {gear:b[20], target:b[21], serial: b.slice(4,20).every(c=>c>=32&&c<127) ? String.fromCharCode(...b.slice(4,20)) : null};
}
function gearOf(a){
  if (!a) return null;
  if (a.output <= 100) return {gear:null, label:'P/N', state:'stopped'};
  const r = a.turbine / a.output, i = ZF9.reduce((b,x,k) => Math.abs(x-r) < Math.abs(ZF9[b]-r) ? k : b, 0);
  return Math.abs(ZF9[i]-r) < 0.06 ? {gear:i+1, label:String(i+1), state:'engaged', ratio:r} : {gear:null, label:'…', state:'shifting', ratio:r};
}
// Level-check phase per Honda 9-speed procedure: 32 °C, blip, then 40–46 °C window.
function svcPhaseOf(t, blipDone){
  if (t == null) return 'nodata';
  if (t > 46) return 'hot';
  if (!blipDone) return t < 32 ? 'warm' : 'blip';
  return t < 40 ? 'heat' : 'window';
}
// Shift detector: feed samples {ms, turbine, output, atf, speed}; returns a completed shift or null.
function makeShiftDetector(){
  let lastEng=null, trans=null;
  return function(smp){
    const g = gearOf(smp);
    if (!g) return null;
    if (g.state === 'engaged'){
      let done = null;
      if (trans && lastEng && g.gear !== lastEng.gear){
        done = {from:lastEng.gear, to:g.gear, start:lastEng.ms, end:smp.ms, dur:(smp.ms-lastEng.ms)/1000,
                flare: Math.max(0, trans.maxTurb - lastEng.turbine), atf:lastEng.atf, speed:lastEng.speed, turbAtStart:lastEng.turbine};
      }
      lastEng = {gear:g.gear, ms:smp.ms, turbine:smp.turbine, atf:smp.atf, speed:smp.speed}; trans = null;
      return done;
    }
    if (g.state === 'shifting' && lastEng){ trans ||= {maxTurb:smp.turbine}; trans.maxTurb = Math.max(trans.maxTurb, smp.turbine); }
    if (g.state === 'stopped'){ lastEng=null; trans=null; }
    return null;
  };
}

/* ---------- Drive dashboard tile ---------- */
// Gearbox oil temperature from block 3083 (the profile's sample() each update), with Honda's guidance limits.
const ATF_TILE = {id:'tAtf', key:'atf', label:'Gearbox oil', unit:'°C',
  value: c => c.a?.atf ?? null, frac: v => (v-20)/100,
  level: v => v>=115 ? 'bad' : v>=100 ? 'warn' : null,
  warn: v => v>=115 ? `Gearbox oil ${v} °C — ease off` : null};

/* ---------- Shared reads ---------- */
async function read3083(){ try { return parseGb3083(positives(await command('223083', 2500),'22','3083')['1E']); } catch(e){ return null; } }

/* ---------- Gearbox live card ---------- */
/* ---------- Gearbox live ---------- */
let gbReading=false;
async function gbStart(){
  if (busy) return;
  stopLive(); busy=true; gbReading=true; setButtons();
  $('gbLive').classList.add('hidden'); $('gbStop').classList.remove('hidden');
  log('Gearbox readings started');
  try {
    while (gbReading && connected()){
      let a=null, g=null;
      try { a = parseGb3083(positives(await command('223083', 2500),'22','3083')['1E']); } catch(e){}
      try { g = parseGb3087(positives(await command('223087', 2500),'22','3087')['1E']); } catch(e){}
      // Gear is derived from the measured turbine/output ratio (validated against ZF 9HP ratios on two drives).
      // Block 3087 bytes 20-21 tracked gear on one drive but stayed at 02 F8 on another, so it is shown only as a raw status code.
      if (a){
        if (a.output > 100){
          const r = a.turbine / a.output, i = ZF9.reduce((b,x,k) => Math.abs(x-r) < Math.abs(ZF9[b]-r) ? k : b, 0);
          if (Math.abs(ZF9[i]-r) < 0.06){ $('gbGear').textContent = String(i+1); $('gbGearNote').innerHTML = '<span class="ok">Engaged (from shaft speeds)</span>'; }
          else { $('gbGear').textContent = '…'; $('gbGearNote').innerHTML = '<span class="warn">Shifting</span>'; }
        } else { $('gbGear').textContent = '—'; $('gbGearNote').textContent = 'Stationary / P / N'; }
      }
      if (g) $('gbGearNote').innerHTML += ` <span class="na">· status ${g.gear.toString(16).toUpperCase().padStart(2,'0')} ${g.target.toString(16).toUpperCase().padStart(2,'0')}</span>`;
      if (a){
        $('gbAtf').textContent = a.atf;
        $('gbAtfNote').innerHTML = a.atf < 40 ? 'Cold' : a.atf <= 95 ? '<span class="ok">Normal range</span>' : a.atf <= 110 ? '<span class="warn">Warm — heavy use</span>' : '<span class="bad">Hot</span>';
        $('gbTurb').textContent = a.turbine; $('gbOut').textContent = a.output; $('gbSpd').textContent = a.speed;
        $('gbVolt').textContent = `System voltage ${a.volts.toFixed(1)} V`;
        if (a.output > 100){
          const r = a.turbine / a.output, near = ZF9.reduce((best,x,i) => Math.abs(x-r) < Math.abs(ZF9[best]-r) ? i : best, 0);
          $('gbRatio').textContent = r.toFixed(2);
          $('gbRatioNote').innerHTML = Math.abs(ZF9[near]-r) < 0.05 ? `<span class="ok">Matches ${near+1}${['st','nd','rd'][near]||'th'} (${ZF9[near]})</span>` : '<span class="warn">Between ratios — shifting or converter slip</span>';
        } else { $('gbRatio').textContent = '—'; $('gbRatioNote').textContent = 'Stationary'; }
      }
      await delay(400);
    }
  } finally {
    gbReading=false; busy=false; setButtons();
    $('gbLive').classList.remove('hidden'); $('gbStop').classList.add('hidden');
    log('Gearbox readings stopped');
  }
}

/* ---------- ATF service mode ---------- */
/* ---------- ATF service mode ---------- */
let svcRec=null, svcRunning=false;
function loadValidation(){ try { return JSON.parse(localStorage.getItem('crv-atf-validation')||'null'); } catch(e){ return null; } }
function showValidation(v){
  if (!v){ $('coldOut').innerHTML=''; return; }
  const cls = v.pass ? 'ok' : 'warn';
  $('coldOut').innerHTML = `<div class="code"><b>${new Date(v.at).toLocaleString()}</b><br>ATF ${v.atf} °C · Coolant ${v.coolant} °C · Intake air ${v.iat} °C<br><span class="${cls}">${v.pass ? 'Readings agree — ATF value validated for the level check.' : 'Readings disagree by more than expected. Either the car was not fully cold, or the ATF byte is not what we think — use an IR thermometer on the sump as a cross-check.'}</span></div>`;
}
async function coldCheck(){
  await withBusy(async () => {
    $('coldOut').innerHTML = '<div class="empty">Reading…</div>';
    const c = await pid1('05'), i = await pid1('0F'), a = await read3083();
    if (!c || !i || !a){ $('coldOut').innerHTML = '<div class="empty">Could not read all three values — is the engine running and the gearbox ECU answering?</div>'; return; }
    const v = {at:new Date().toISOString(), atf:a.atf, coolant:c[0]-40, iat:i[0]-40};
    v.pass = Math.abs(v.atf - v.coolant) <= 4 && Math.abs(v.atf - v.iat) <= 6;
    try { localStorage.setItem('crv-atf-validation', JSON.stringify(v)); } catch(e){}
    showValidation(v); log(`ATF cold check: ATF ${v.atf}, coolant ${v.coolant}, IAT ${v.iat} → ${v.pass?'PASS':'CHECK'}`);
  });
}
function svcLog(text){
  const el = $('svLog'), t = svcRec ? fmtTime(Date.now()-svcRec.t0) : '';
  el.textContent += (el.textContent?'\n':'') + `[${t}] ${text}`; el.scrollTop = el.scrollHeight;
}
function svcEvent(text){
  if (!svcRec) return;
  const last = svcRec.samples[svcRec.samples.length-1];
  svcRec.events.push({t:new Date().toISOString(), atf:last?.atf ?? null, event:text});
  svcLog(`${text}${last?` @ ${last.atf} °C`:''}`);
}
const PHASES = {
  nodata:['ph-grey','Waiting for gearbox data…'],
  warm:['ph-grey','Engine running in P, car level. Waiting for ATF to reach 32 °C.'],
  blip:['ph-blue','Raise engine to 2,000 rpm for about 5 seconds, then release.'],
  heat:['ph-amber','Warming to 40 °C — get ready at the level plug.'],
  window:['ph-green','REMOVE LEVEL PLUG NOW — keep engine running. Refit when it just drips.'],
  hot:['ph-red','Above 46 °C — refit plug, switch engine off, let it cool, then Restart guide.']
};
async function svcStart(){
  if (busy) return;
  audioInit(); stopLive(); busy=true; svcRunning=true; setButtons();
  svcRec = {tool:`OBD Workshop v${VERSION}`, startedAt:new Date().toISOString(), t0:Date.now(), validation:loadValidation(), blipDone:false, samples:[], events:[]};
  $('svLog').textContent=''; $('svc').classList.remove('hidden'); keepAwake(true);
  svcLog('Guide started'); if (!svcRec.validation?.pass) svcLog('Note: ATF reading not yet validated by a cold-start check');
  let phase=null, blipSince=null;
  try {
    while (svcRunning && connected()){
      const a = await read3083(), r = await pid1('0C'), c = await pid1('05');
      const rpm = r ? Math.round((r[0]*256+r[1])/4) : null, t = a ? a.atf : null;
      if (rpm != null) $('svR').textContent = rpm;
      if (c) $('svC').textContent = (c[0]-40)+'°';
      const g = gearOf(a); if (g) $('svG').textContent = g.label;
      $('svE').textContent = fmtTime(Date.now()-svcRec.t0);
      if (t != null){
        $('svT').textContent = t;
        $('svMark').style.left = Math.max(0, Math.min(100, (t-20)*2.5)) + '%';
        svcRec.samples.push({t:new Date().toISOString(), atf:t, rpm, coolant:c?c[0]-40:null});
      }
      if (svcPhaseOf(t, svcRec.blipDone) === 'blip' && rpm != null){
        if (rpm >= 1800){ blipSince ??= Date.now(); if (Date.now()-blipSince >= 4000){ svcRec.blipDone = true; svcEvent('Blip to 2,000 rpm detected'); } }
        else blipSince = null;
      }
      const ph = svcPhaseOf(t, svcRec.blipDone);
      if (ph !== phase){
        phase = ph; const [cls, msg] = PHASES[ph];
        $('svPhase').className = 'phase ' + cls; $('svPhase').textContent = msg;
        if (ph === 'blip') beep(660, 200, 1);
        if (ph === 'window') beep(1046, 220, 2);
        if (ph === 'hot') beep(330, 350, 3);
        if (ph !== 'nodata') svcLog(`Stage: ${msg}`);
      }
      await delay(500);
    }
  } finally {
    svcRunning=false; busy=false; setButtons(); keepAwake(false);
    $('svc').classList.add('hidden');
    if (svcRec){ svcRec.finishedAt = new Date().toISOString(); $('svcDl').classList.remove('hidden'); log(`ATF service guide finished · ${svcRec.samples.length} samples, ${svcRec.events.length} events`); }
  }
}

const cardsHtml = `
<section class="card"><h2>ATF service mode <span class="newtag">NEW</span></h2>
<p class="small">For the 9-speed (ZF 9HP48) fluid change. Fluid: <b>Honda ATF-Type 3.1 (08263-999-01HE)</b> or <b>ZF LifeguardFluid 9 (AA01.500.001)</b> — both listed for the 9HP48 in ZF TE-ML 11. No additives.</p>
<h3>1 · Validate the ATF reading (once, cold)</h3>
<p class="small">After the car has stood for at least 6 hours, connect, start the engine and run this within the first minute. Gearbox oil, coolant and intake air should all read close to the outside temperature. If they agree, the ATF value is trustworthy for setting the level.</p>
<div class="row"><button id="coldCheck" class="btn" disabled>Run cold-start check</button></div>
<div id="coldOut" class="code-list" style="margin-top:10px"></div>
<h3>2 · Guided level check</h3>
<p class="small">Car level on stands or a lift, in <b>P</b>, engine running, helper available. The guide follows Honda's 9-speed procedure: wait for 32&nbsp;°C, blip to 2,000&nbsp;rpm for ~5&nbsp;s, then remove the level plug inside the <b>40–46&nbsp;°C</b> window (ideal 40&nbsp;°C) with the engine running. Above 46&nbsp;°C: refit, switch off, cool, restart. Beeps and vibrates at each stage.</p>
<div class="row"><button id="svcStart" class="btn primary" disabled>Start level-check guide</button><button id="svcDl" class="btn hidden">Download last service record</button></div>
</section>

<section class="card"><div class="diagline"><h2 style="margin:0">Gearbox live (Honda data)</h2><div class="row"><button id="gbLive" class="btn" disabled>Start gearbox readings</button><button id="gbStop" class="btn hidden">Stop</button></div></div>
<p class="small">Decoded from Honda data blocks 22&nbsp;3083 and 22&nbsp;3087 in the gearbox ECU. Gear is worked out from the turbine÷output shaft speeds, which match the ZF 9-speed ratios (4.70, 2.84, 1.91, 1.38, 1.00, 0.81 …) — confirmed on two drives. ATF temperature is a strong candidate: it rose steadily from 46 to 60&nbsp;°C over a 12-minute drive.</p>
<div class="metrics">
<div class="metric"><div class="label">Gear</div><div class="value"><span id="gbGear">—</span></div><div id="gbGearNote" class="small">Waiting</div></div>
<div class="metric"><div class="label">ATF temperature</div><div class="value"><span id="gbAtf">—</span> <span class="unit">°C</span></div><div id="gbAtfNote" class="small">Candidate value</div></div>
<div class="metric"><div class="label">Ratio</div><div class="value"><span id="gbRatio">—</span></div><div id="gbRatioNote" class="small">Turbine ÷ output</div></div>
<div class="metric"><div class="label">Turbine (input)</div><div class="value"><span id="gbTurb">—</span> <span class="unit">rpm</span></div><div class="small">After torque converter</div></div>
<div class="metric"><div class="label">Output shaft</div><div class="value"><span id="gbOut">—</span> <span class="unit">rpm</span></div><div class="small">To the wheels</div></div>
<div class="metric"><div class="label">Road speed</div><div class="value"><span id="gbSpd">—</span> <span class="unit">km/h</span></div><div id="gbVolt" class="small">—</div></div>
</div></section>`;
const overlaysHtml = `
<div id="svc" class="overlay hidden">
 <div class="otop"><span class="live-dot"></span><span class="tt">ATF level check · 9-speed</span><button id="svcExit" class="btn">Finish</button></div>
 <div class="big-temp"><span id="svT">—</span><span style="font-size:.3em;color:var(--muted)">°C ATF</span></div>
 <div class="tbar"><div class="win" style="left:50%;width:15%"></div><div id="svMark" class="mark" style="left:0"></div></div>
 <div class="tscale" style="position:relative;height:16px"><span style="position:absolute;left:0">20</span><span style="position:absolute;left:30%;transform:translateX(-50%)">32</span><span style="position:absolute;left:50%;transform:translateX(-50%)">40</span><span style="position:absolute;left:65%;transform:translateX(-50%)">46</span><span style="position:absolute;right:0">60 °C</span></div>
 <div id="svPhase" class="phase ph-grey">Waiting for data…</div>
 <div class="row" style="justify-content:center">
  <button class="btn" data-ev="Level plug removed">Plug out</button>
  <button class="btn" data-ev="Just dripping — plug refitted (level OK)">Dripping → refitted</button>
  <button class="btn" data-ev="Nothing came out — level low, plug refitted">Nothing came out</button>
  <button class="btn" data-ev="Fluid added via fill plug">Added fluid</button>
  <button id="svBlip" class="btn">Blip done</button>
  <button id="svRestart" class="btn">Restart guide</button>
 </div>
 <div class="svc-foot"><div>RPM<b id="svR">—</b></div><div>Gear<b id="svG">—</b></div><div>Coolant<b id="svC">—</b></div><div>Elapsed<b id="svE">0:00</b></div></div>
 <div id="svLog" class="log" style="height:110px;margin-top:10px"></div>
</div>`;

registerProfile({
  id: 'honda-crv-2015-diesel',
  name: 'Honda CR-V 2015 · 1.6 i-DTEC · 9-speed auto',
  short: 'CR-V',
  filePrefix: 'crv',
  vehicle: '2015 Honda CR-V 1.6 i-DTEC AWD 9-speed automatic (user provided)',
  // Honda VINs: SHS (UK-built), JHM/JHL (Japan), 2HK/5J6 (N. America); RE = CR-V model code.
  match: ({vin}) => /^(SHS|JHM|JHL|2HK|5J6)RE/.test(vin || ''),
  ecuNames: {'10':'Engine ECU (CAN ID 10)','1E':'Gearbox ECU (CAN ID 1E)','B4':'Windscreen camera (CAN ID B4)'},
  sweepPresets: `
<optgroup label="Swept 16 Dec 2026 (evening) — nothing new found">
<option value="22:3100:3FFF" selected>✓ 22 · 3100–3FFF (nothing new)</option>
<option value="21:00:FF">✓ 21 · 00–FF (not supported)</option>
<option value="22:3000:30FF">✓ 22 · 3000–30FF (300D, 3080–309F)</option>
</optgroup>
<optgroup label="Already swept 16 Dec 2026">
<option value="22:F180:F19F">✓ 22 · F180–F19F (identification — found F181, F190)</option>
<option value="22:1000:10FF">✓ 22 · 1000–10FF (nothing found)</option>
<option value="22:2000:20FF">✓ 22 · 2000–20FF (nothing found)</option>
<option value="22:4000:40FF">✓ 22 · 4000–40FF (nothing found)</option>
</optgroup>`,
  discoveryNote: '<b>Status:</b> all likely ranges are now swept. Over broadcast read requests this car exposes engine block 300D and gearbox blocks 3080–309F only.',
  cardsHtml, overlaysHtml,
  buttons: ['gbLive','coldCheck','svcStart'],
  // Drive dashboard: tiles and trip CSV columns as recorded since v0.11 (tests/fixtures/crv-drive-v0.13.json).
  // Trip CSV: t,speed,gear,rpm,coolant,atf,boost_bar,volts,load,rail_bar,turbine,output
  dashboard: {
    tiles: ['coolant', ATF_TILE, 'boost', 'volts', 'load', 'rail'],
    csvExtra: ['turbine','output'],
    baroEcu: '1E',
    shiftDetector: makeShiftDetector,
    sample: async () => { const a = await read3083(); return a ? {speed:a.speed, gear:gearOf(a), atf:a.atf, volts:a.volts, turbine:a.turbine, output:a.output} : null; }
  },
  init(){
    $('gbLive').addEventListener('click', gbStart);
    $('gbStop').addEventListener('click', () => { gbReading = false; });
    $('coldCheck').addEventListener('click', coldCheck);
    $('svcStart').addEventListener('click', svcStart);
    $('svcExit').addEventListener('click', () => { svcRunning = false; });
    $('svBlip').addEventListener('click', () => { if (svcRec && !svcRec.blipDone){ svcRec.blipDone = true; svcEvent('Blip confirmed manually'); } });
    $('svRestart').addEventListener('click', () => { if (svcRec){ svcRec.blipDone = false; svcEvent('Guide restarted'); } });
    document.querySelectorAll('#svc [data-ev]').forEach(b => b.addEventListener('click', () => svcEvent(b.dataset.ev)));
    $('svcDl').addEventListener('click', () => svcRec && download(`crv-atf-service-${stamp()}.json`, JSON.stringify(svcRec, null, 2)));
    document.addEventListener('visibilitychange', () => { if (!document.hidden && svcRunning) keepAwake(true); });
    showValidation(loadValidation());
  },
  stop(){ gbReading = false; svcRunning = false; },
  parsers: {ZF9, parseGb3083, parseGb3087, gearOf, svcPhaseOf, makeShiftDetector}
});
})();
