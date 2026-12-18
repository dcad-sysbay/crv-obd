/* Vehicle profile: 2021 MINI Cooper 5-door (F55), B38 1.5 three-cylinder petrol, FWD, 6-speed manual.
   Standard OBD only for now: the engine (DME) answers on 11-bit CAN at 7E8, which ATSP0 and demux() already handle.
   BMW/MINI manufacturer data needs each module addressed through the gateway (OBDLink CX, not planned yet), so this
   profile sends nothing of its own: it never calls the adapter, and its card does not talk to the car.
   Petrol drive dashboard, and a gear estimate for the manual gearbox that learns its ratios from steady driving.
   Notes: docs/vehicles/mini-f55/car.md and findings.md. */
(() => {
'use strict';

/* ---------- Gear estimate ----------
   GEAR_RATIOS: km/h per 1000 rpm for gears 1–6, once known. Leave it empty until a trip CSV has been run through
   tools/learn-gear-ratios.py (or the in-app learning below has found all six), then paste the six numbers here.
   Until then the dashboard learns on real drives (never on a replay) and keeps its counts in this browser only. */
const GEAR_RATIOS = [];
const STORE = 'mini-f55-gear-hist';
const loadHist = () => { try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch(e){ return {}; } };
const saveHist = h => { try { localStorage.setItem(STORE, JSON.stringify(h)); } catch(e){} };
let hist = null, learned = [], prev = null, added = 0;
function table(){
  if (GEAR_RATIOS.length === 6) return {ratios: GEAR_RATIOS, source: 'profile'};
  if (hist === null){ hist = loadHist(); learned = learnGearRatios(hist); }
  return {ratios: learned.length === 6 ? learned : [], source: 'learned', found: learned.length};
}
// Called by the drive dashboard once per update with its context (rpm, speed). Learns, then estimates.
function gear(ctx){
  const cur = {rpm: ctx.rpm, speed: ctx.speed};
  const live = typeof transport !== 'undefined' && transport && transport.kind !== 'replay';
  if (GEAR_RATIOS.length !== 6 && live && steadyGearSample(prev, cur)){
    if (hist === null) hist = loadHist();
    const b = gearBinOf(kmhPer1000(cur.speed, cur.rpm));
    if (b >= 0){
      hist[b] = (hist[b] || 0) + 1;
      if (++added % 5 === 0){ saveHist(hist); learned = learnGearRatios(hist); showGearStatus(); }
    }
  }
  prev = cur;
  return gearFromRatios(cur, table().ratios);
}
function showGearStatus(){
  const el = document.getElementById('miniGearStatus'); if (!el) return;
  const t = table(), n = Object.values(hist || {}).reduce((s, x) => s + x, 0);
  el.innerHTML = t.source === 'profile'
    ? `Gear table set in the profile: ${t.ratios.join(', ')} km/h per 1000 rpm.`
    : t.ratios.length
      ? `All six gears learned from ${n} steady readings: <b>${t.ratios.join(', ')}</b> km/h per 1000 rpm. Send these to have them fixed in the profile.`
      : `Learning: ${t.found} of 6 gears found from ${n} steady readings. Drive steadily in each gear (including 1st and 6th); the gear shows "—" until all six are found.`;
}

registerProfile({
  id: 'mini-f55-2021-b38-petrol',
  name: 'MINI Cooper F55 · 1.5 petrol · manual',
  short: 'MINI',
  filePrefix: 'mini',
  vehicle: 'MINI Cooper 5-door (F55), 2021, B38 1.5 3-cyl petrol, FWD, 6-speed manual',
  // VIN make WMW + model code 32D… (positions 4–6). Six characters, because saved sessions keep only the first six.
  match: ({vin}) => /^WMW32D/.test(vin || ''),
  ecuNames: {'7E8':'Engine (DME)'},
  sweepPresets: `<optgroup label="Starting points">
<option value="22:F180:F19F" selected>22 · F180–F19F (identification)</option>
</optgroup>`,
  discoveryNote: 'BMW/MINI modules are not expected to answer service 22 on broadcast: manufacturer data needs each module addressed through the gateway, which needs the OBDLink CX and is not built yet. The identification range is worth one sweep to confirm; standard OBD (codes, readiness, monitor tests, live data) works without it.',
  cardsHtml: `<section class="card"><h2>Gear estimate (manual gearbox)</h2>
<p class="small">The gear is worked out from road speed ÷ engine speed. The ratios are learned from steady driving on real drives (never from a replay) and kept in this browser only. Nothing is sent to the car.</p>
<p id="miniGearStatus" class="small"></p>
<div class="row"><button id="miniGearReset" class="btn">Forget learned gears</button></div></section>`,
  overlaysHtml: '', buttons: [],
  // Trip CSV: t,speed,gear,rpm,coolant,intake,volts,load,stft,ltft,throttle,cat_temp
  dashboard: {
    tiles: ['coolant', 'intake', 'volts', 'load', 'stft', 'ltft', 'throttle', 'catTemp'],
    hideUnsupported: true,
    rpmMax: 6500, rpmBands: [3000, 5500],
    // B38 runs its coolant hotter than the CR-V (map-controlled thermostat, ~105–110 °C in economy running), and
    // BMW's alternator control lets the voltage sit near 12.5 V while running. To be proven on the car.
    limits: {coolantWarn: 113, coolantBad: 118, chargeLow: 12.2},
    gear, sample: null, shiftDetector: null, baroEcu: null,
  },
  init(){
    showGearStatus();
    document.getElementById('miniGearReset')?.addEventListener('click', () => {
      hist = {}; learned = []; added = 0; saveHist(hist); showGearStatus();
    });
  },
  stop(){ if (hist) saveHist(hist); prev = null; },
  parsers: {GEAR_RATIOS, gear, table},
});
})();
