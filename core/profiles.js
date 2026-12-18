/* OBD Workshop — vehicle profile registry.
   A profile adds one car's manufacturer-specific cards, decoders and dashboard readings on top of the core.
   Profiles register themselves (profiles/*.js); the core picks one from the VIN or the user's choice. */
'use strict';
const PROFILES = [];
let activeProfile = null;
function registerProfile(p){ PROFILES.push(p); }
const profileById = id => PROFILES.find(p => p.id === id) || null;
// First profile whose match() accepts the car, else the generic profile.
function detectProfile(info){ return PROFILES.find(p => p.match && p.match(info)) || profileById('generic'); }

/* ---------- Drive dashboard contract (pure) ----------
   A profile's dashboard lists its tiles; core/app.js polls, draws and records them. A tile is
     {id, key, label, unit,                      DOM id, trip CSV column, tile caption and unit
      pid?, ecu?, every?: [normal, fast],        standard service 01 PID to poll (hex, e.g. '05'), on every Nth update
      baro?,                                     true if value() needs barometric pressure (PID 33, read once)
      value(ctx), text(v)?, frac(v,ctx)?,        reading (null when unknown), shown text, bar fill 0–1
      level(v,ctx)?, warn(v,ctx)?, csv(v)?}      'warn' | 'bad' | null, banner text or null, CSV cell
   ctx = {pid:{'05':[bytes]…} last good reply per PID, a: the profile's sample() this update, rpm, speed, volts,
          baro, limits}. text(), frac(), level(), warn() and csv() are only called with a non-null reading.
   PIDs with every[0] === 1 are read straight after rpm; slower ones after speed and voltage. */
const DASH_LIMITS = {coolantWarn:102, coolantBad:108, chargeLow:12.8, voltsHigh:15.0};
const STD_TILES = {
  coolant: {id:'tCool', key:'coolant', label:'Coolant', unit:'°C', pid:'05', every:[1,8],
    value: c => c.pid['05'] ? c.pid['05'][0]-40 : null, frac: v => (v-40)/80,
    level: (v,c) => v>=c.limits.coolantBad ? 'bad' : v>=c.limits.coolantWarn ? 'warn' : null,
    warn: (v,c) => v>=c.limits.coolantBad ? `Coolant ${v} °C — pull over safely` : null},
  boost: {id:'tBoost', key:'boost_bar', label:'Boost', unit:'bar', pid:'0B', every:[1,8], baro:true,
    value: c => c.pid['0B'] ? (c.pid['0B'][0] - (c.baro ?? 101))/100 : null,
    text: v => v.toFixed(2), frac: v => v/1.6, csv: v => v.toFixed(2)},
  volts: {id:'tVolt', key:'volts', label:'Battery', unit:'V',
    value: c => c.volts ?? null, text: v => v.toFixed(1), frac: v => (v-11)/4,
    level: (v,c) => c.rpm>500 && v<c.limits.chargeLow ? 'warn' : v>c.limits.voltsHigh ? 'bad' : null,
    warn: (v,c) => c.rpm>500 && v<c.limits.chargeLow ? `Battery ${v.toFixed(1)} V while running — charging low` : null},
  load: {id:'tLoad', key:'load', label:'Engine load', unit:'%', pid:'04', every:[3,24],
    value: c => c.pid['04'] ? c.pid['04'][0]*100/255 : null, text: v => Math.round(v), frac: v => v/100, csv: v => Math.round(v)},
  rail: {id:'tRail', key:'rail_bar', label:'Fuel rail', unit:'bar', pid:'23', every:[3,24],
    value: c => c.pid['23'] ? (c.pid['23'][0]*256 + c.pid['23'][1])*10/100 : null,
    text: v => Math.round(v), frac: v => v/1800, csv: v => Math.round(v)},
  intake: {id:'tIat', key:'intake', label:'Intake air', unit:'°C', pid:'0F', every:[3,24],
    value: c => c.pid['0F'] ? c.pid['0F'][0]-40 : null, frac: v => (v+20)/80},
};
// The profile's dashboard with every default filled in. Tiles may be named ('coolant') or given in full.
function resolveDashboard(p){
  const D = p?.dashboard || {};
  const tiles = (D.tiles || ['coolant','volts','load']).map(t => typeof t === 'string' ? STD_TILES[t] : t).filter(Boolean);
  return {
    tiles, sample: D.sample || null, shiftDetector: D.shiftDetector || null, baroEcu: D.baroEcu || null,
    rpmMax: D.rpmMax || 5000, rpmBands: D.rpmBands || [2500, 4000], limits: {...DASH_LIMITS, ...(D.limits || {})},
    // Trip CSV: time, speed, gear, rpm, one column per tile, then any extra values from sample().
    csvColumns: ['t','speed','gear','rpm', ...tiles.map(t => t.key), ...(D.csvExtra || [])],
  };
}
// One tile's reading, shown text, bar fill, level, banner and CSV cell from the current context.
function tileState(t, ctx){
  const v = t.value(ctx);
  if (v == null) return {v:null, text:'—', frac:0, level:null, warn:null, csv:''};
  return {v, text: t.text ? t.text(v) : v, frac: t.frac ? t.frac(v, ctx) : 0, level: t.level ? t.level(v, ctx) : null,
    warn: t.warn ? t.warn(v, ctx) : null, csv: t.csv ? t.csv(v) : v};
}
// Tile markup for #dTiles (ids, captions and units as profile constants).
function tilesHtml(tiles){
  const e = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
  return tiles.map(t => `<div id="${e(t.id)}" class="dt"><div class="l">${e(t.label)}</div><div class="v"><span>—</span><small>${e(t.unit)}</small></div><div class="s"><i></i></div></div>`).join('\n   ');
}
