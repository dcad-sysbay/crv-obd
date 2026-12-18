/* OBD Workshop — core parsers (pure functions, no I/O).
   Shared by every vehicle profile. Tested by tests/parsers.test.js.
   Loaded as a classic script: top-level names are shared with the other core files. */
'use strict';
let headersOn = true, currentEcu = null;   // replies are read from currentEcu (CAN source id)

const hex2 = n => n.toString(16).toUpperCase().padStart(2,'0');
const respOf = svc => hex2(parseInt(svc,16) + 0x40);
const clean = raw => String(raw||'').replace(/>/g,'').replace(/\s+/g,' ').trim();
const isNoData = raw => /NO DATA|UNABLE|CAN ERROR|BUS ERROR|STOPPED|\?/i.test(raw||'');

// Flatten an ELM327 reply into one hex string: drops prompts, status lines,
// ISO-TP length lines ("00A") and multi-frame prefixes ("0:", "1:").
function frames(raw){
  return String(raw||'').replace(/>/g,'')
    .split(/[\r\n]+/)
    .map(l => l.trim().replace(/^[0-9A-F]:\s*/i,''))
    .filter(l => l && !/^[0-9A-F]{3}$/i.test(l) && !/^(SEARCHING|NO DATA|BUS INIT|STOPPED|OK|\?|CAN ERROR|BUS ERROR|UNABLE)/i.test(l))
    .join('').replace(/\s/g,'').toUpperCase();
}
// With ATH1 + ATS0 each line is <29-bit header><ISO-TP frame>. Reassemble per source ECU.
function demux(raw){
  const out={}, mf={};
  for (let line of String(raw||'').replace(/>/g,'').split(/[\r\n]+/)){
    line = line.replace(/\s/g,'').toUpperCase();
    let src, data;
    if (/^18DAF1[0-9A-F]{2}[0-9A-F]{2,}$/.test(line)){ src=line.slice(6,8); data=line.slice(8); }
    else if (/^7E[89A-F][0-9A-F]{2,}$/.test(line)){ src=line.slice(0,3); data=line.slice(3); }
    else continue;
    const pci = parseInt(data[0],16);
    if (pci===0){ const len=parseInt(data.slice(0,2),16); out[src]=data.slice(2,2+len*2); }
    else if (pci===1){ mf[src]={len:parseInt(data.slice(1,4),16), buf:data.slice(4)}; }
    else if (pci===2 && mf[src]){ mf[src].buf += data.slice(2); }
  }
  for (const [src,m] of Object.entries(mf)) out[src] = m.buf.slice(0, m.len*2);
  return out;
}
function hexFor(raw){
  if (!headersOn) return frames(raw);
  const d = demux(raw);
  if (currentEcu && d[currentEcu] != null) return d[currentEcu];
  return currentEcu ? '' : (Object.values(d)[0] || '');
}
function payload(raw, marker){
  const h = hexFor(raw), i = h.indexOf(marker);
  return i < 0 ? null : h.slice(i + marker.length);
}
// Parse a 4-byte "supported PIDs" bitmap. Returns {ids, more}.
function bitmap(hex, base){
  if (!hex || hex.length < 8 || !/^[0-9A-F]{8}/.test(hex)) return null;
  const bits = parseInt(hex.slice(0,8),16) >>> 0, ids=[]; let more=false;
  for (let i=0;i<32;i++) if ((bits >>> (31-i)) & 1){ const n=base+i+1; if (i===31) more=true; else ids.push(n); }
  return {ids, more};
}
// CAN replies to 03/07/0A: <svc+40> <count> <code hi> <code lo> ...
function parseDtcs(raw, marker){
  const h = hexFor(raw), i = h.indexOf(marker);
  if (i < 0) return null;
  const n = parseInt(h.substr(i+2,2),16);
  if (!Number.isFinite(n)) return [];
  const out=[];
  for (let k=0;k<n;k++){
    const v = parseInt(h.substr(i+4+k*4,4),16);
    if (!Number.isFinite(v) || v===0) continue;
    out.push('PCBU'[(v>>14)&3] + ((v>>12)&3) + ((v>>8)&15).toString(16) + ((v>>4)&15).toString(16) + (v&15).toString(16));
  }
  return out.map(c => c.toUpperCase());
}
// Service 01 PID 01 (SAE J1979): A = MIL + DTC count, B = common monitors + ignition type, C = available, D = incomplete.
function decodeReadiness(hex){
  if (!hex || hex.length < 8) return null;
  const [A,B,C,D] = [0,2,4,6].map(i => parseInt(hex.substr(i,2),16));
  const diesel = !!(B & 8);
  const common = [['Misfire',0],['Fuel system',1],['Comprehensive components',2]]
    .map(([name,b]) => ({name, supported:!!(B & (1<<b)), complete:!(B & (1<<(b+4)))}));
  const names = diesel
    ? ['NMHC catalyst','NOx/SCR aftertreatment',null,'Boost pressure',null,'Exhaust gas sensor','PM filter (DPF)','EGR/VVT']
    : ['Catalyst','Heated catalyst','Evaporative system','Secondary air','A/C refrigerant','O2 sensor','O2 sensor heater','EGR/VVT'];
  const specific = names.map((name,b) => name && ({name, supported:!!(C & (1<<b)), complete:!(D & (1<<b))})).filter(Boolean);
  return {mil:!!(A & 128), dtcCount:A & 127, ignition: diesel ? 'compression' : 'spark', monitors:[...common, ...specific]};
}
const PIDS = {
  0x01:['Monitor status', h => decodeReadiness(h.slice(0,8)), ''],
  0x04:['Calculated engine load', h => +(B(h,0)*100/255).toFixed(1), '%'],
  0x05:['Coolant temperature', h => B(h,0)-40, '°C'],
  0x06:['Short-term fuel trim bank 1', h => +((B(h,0)-128)*100/128).toFixed(1), '%'],
  0x07:['Long-term fuel trim bank 1', h => +((B(h,0)-128)*100/128).toFixed(1), '%'],
  0x0B:['Intake manifold pressure', h => B(h,0), 'kPa'],
  0x0C:['Engine speed', h => Math.round((B(h,0)*256+B(h,1))/4), 'rpm'],
  0x0D:['Vehicle speed', h => B(h,0), 'km/h'],
  0x0E:['Timing advance', h => B(h,0)/2-64, '° before TDC'],
  0x0F:['Intake air temperature', h => B(h,0)-40, '°C'],
  0x10:['MAF air flow', h => +((B(h,0)*256+B(h,1))/100).toFixed(2), 'g/s'],
  0x11:['Throttle position', h => +(B(h,0)*100/255).toFixed(1), '%'],
  0x14:['O2 sensor B1S1 voltage', h => +(B(h,0)/200).toFixed(3), 'V'],
  0x15:['O2 sensor B1S2 voltage', h => +(B(h,0)/200).toFixed(3), 'V'],
  0x1C:['OBD standard', h => B(h,0), ''],
  0x1F:['Run time since start', h => B(h,0)*256+B(h,1), 's'],
  0x21:['Distance with MIL on', h => B(h,0)*256+B(h,1), 'km'],
  0x24:['O2 sensor B1S1 lambda (wide-band)', h => +((B(h,0)*256+B(h,1))*2/65536).toFixed(3), ''],
  0x2F:['Fuel level', h => +(B(h,0)*100/255).toFixed(1), '%'],
  0x30:['Warm-ups since codes cleared', h => B(h,0), ''],
  0x31:['Distance since codes cleared', h => B(h,0)*256+B(h,1), 'km'],
  0x33:['Barometric pressure', h => B(h,0), 'kPa'],
  0x34:['O2 sensor B1S1 lambda (wide-band, current)', h => +((B(h,0)*256+B(h,1))*2/65536).toFixed(3), ''],
  0x3C:['Catalyst temperature B1S1', h => +((B(h,0)*256+B(h,1))/10-40).toFixed(1), '°C'],
  0x42:['Control module voltage', h => +((B(h,0)*256+B(h,1))/1000).toFixed(2), 'V'],
  0x44:['Commanded lambda', h => +((B(h,0)*256+B(h,1))*2/65536).toFixed(3), ''],
  0x46:['Ambient air temperature', h => B(h,0)-40, '°C'],
  0x4D:['Time run with MIL on', h => B(h,0)*256+B(h,1), 'min'],
  0x4E:['Time since codes cleared', h => B(h,0)*256+B(h,1), 'min'],
  0x5C:['Engine oil temperature', h => B(h,0)-40, '°C'],
  0xA6:['Odometer', h => +(((B(h,0)*2**24)+(B(h,1)<<16)+(B(h,2)<<8)+B(h,3))/10).toFixed(1), 'km']
};
function B(h,i){ const v=parseInt(h.substr(i*2,2),16); if(!Number.isFinite(v)) throw new Error('short'); return v; }
function decodePid(n, hex){
  if (hex == null) return null;
  const def = PIDS[n];
  if (!def) return {raw:hex};
  try { return {name:def[0], value:def[1](hex), unit:def[2], raw:hex}; } catch(e){ return {name:def[0], raw:hex}; }
}
// Service 06 monitor IDs (SAE J1979 appendix D). Diesel and petrol IDs share one table; a car only reports its own.
const MID_NAMES = {'31':'EGR B1','85':'Boost pressure B1','90':'NOx adsorber B1','B2':'PM filter (DPF) B1',
  '21':'Catalyst B1','22':'Catalyst B2','39':'EVAP (cap off / 0.150")','3A':'EVAP (0.090")','3B':'EVAP (0.040")',
  '3C':'EVAP (0.020")','3D':'EVAP purge flow','A1':'Misfire (general)'};
for (let i = 0; i < 16; i++){
  const pos = `B${(i >> 2) + 1}S${(i & 3) + 1}`;
  MID_NAMES[hex2(0x01 + i)] = `Exhaust gas sensor ${pos}`;
  MID_NAMES[hex2(0x41 + i)] = `Sensor heater ${pos}`;
}
for (let c = 1; c <= 12; c++) MID_NAMES[hex2(0xA1 + c)] = `Misfire cylinder ${c}`;
// Service 06 on CAN: records of MID, TID, UASID, value(2), min(2), max(2). UASID >= 0x80 means signed.
function parseMode06(hex){
  if (!hex || !hex.startsWith('46')) return null;
  const p = hex.slice(2), out=[];
  for (let i=0;i+18<=p.length;i+=18){
    const r = p.slice(i,i+18), uas = parseInt(r.slice(4,6),16), signed = uas >= 0x80;
    const n = x => { let v=parseInt(x,16); if (signed && v>=0x8000) v-=0x10000; return v; };
    const v=n(r.slice(6,10)), mn=n(r.slice(10,14)), mx=n(r.slice(14,18));
    out.push({mid:r.slice(0,2), tid:r.slice(2,4), uas:r.slice(4,6), value:v, min:mn, max:mx, pass: v>=mn && v<=mx});
  }
  return out;
}
const NRC = {'10':'general reject','11':'service not supported','12':'sub-function not supported','13':'wrong length','14':'response too long','22':'conditions not correct','31':'ID not supported','33':'security access denied','78':'response pending','7E':'not supported in session','7F':'service not supported in session'};
function positives(raw, svc, id){
  const d = demux(raw), pos = respOf(svc)+id, out={};
  for (const [ecu,h] of Object.entries(d)) if (h.startsWith(pos)) out[ecu] = h.slice(pos.length);
  return out;
}
function negatives(raw, svc){
  const d = demux(raw), out={};
  for (const [ecu,h] of Object.entries(d)) if (h.startsWith('7F'+svc)) out[ecu] = h.slice(4,6);
  return out;
}
const asciiOf = h => { const b = (h.match(/../g)||[]).map(x=>parseInt(x,16)); return b.length && b.every(c => c===0 || (c>=32 && c<127)) ? b.filter(c=>c).map(c=>String.fromCharCode(c)).join('') : null; };

// Build ELM327-style reply lines (headers on, spaces off) for one ECU from a payload.
// src is a 29-bit source byte ('10', '1E') or an 11-bit id ('7E8'). Used by replay and redaction.
function encodeFrames(src, hex){
  const head = src.length === 3 ? src : '18DAF1' + src, n = hex.length / 2;
  if (n <= 7) return [head + hex2(n) + hex];
  const lines = [head + '1' + n.toString(16).toUpperCase().padStart(3,'0') + hex.slice(0,12)];
  let rest = hex.slice(12), seq = 1;
  while (rest.length){ lines.push(head + '2' + (seq & 15).toString(16).toUpperCase() + rest.slice(0,14).padEnd(14,'0')); rest = rest.slice(14); seq++; }
  return lines;
}
// VIN from a 0902 or 22F190 reply (first ECU that answers), or null.
function vinOf(raw){
  for (const h of Object.values(demux(raw))){
    let v = null;
    if (h.startsWith('4902')) v = h.slice(6);        // 49 02 <count> <17 bytes>
    else if (h.startsWith('62F190')) v = h.slice(6);
    if (v){ const s = asciiOf(v.slice(0,34)); if (s && /^[A-HJ-NPR-Z0-9]{17}$/.test(s)) return s; }
  }
  return null;
}
// Mask everything after the first 6 VIN characters (make + model code) in a 0902 / 22F190 reply,
// so recorded sessions can be shared without identifying the car.
function redactVinRaw(raw){
  const d = demux(raw), lines = [];
  for (const [src, h] of Object.entries(d)){
    let out = h;
    const at = h.startsWith('4902') || h.startsWith('62F190') ? 6 : -1;
    if (at >= 0 && h.length >= at + 34){
      const keep = h.slice(at, at + 12), masked = '30'.repeat(11);   // ASCII '0' x 11
      out = h.slice(0, at) + keep + masked + h.slice(at + 34);
    }
    lines.push(...encodeFrames(src, out));
  }
  return lines.join('\r') + '\r\r>';
}

/* ---------- Gear estimate for a manual gearbox (pure) ----------
   With the clutch up, road speed ÷ engine speed is fixed for each gear. It is kept as km/h per 1000 rpm.
   Steady readings are counted in a histogram of 2 % wide bins (so it can be stored and added to across drives);
   learnGearRatios() finds one peak per gear. Shared with tools/learn-gear-ratios.py, which does the same from a trip CSV. */
const GEAR_BIN = {min:4, step:1.02, count:140};      // bins cover 4 to ~64 km/h per 1000 rpm
const kmhPer1000 = (speed, rpm) => speed > 0 && rpm > 0 ? speed * 1000 / rpm : null;
function gearBinOf(r){
  if (!(r > 0)) return -1;
  const i = Math.round(Math.log(r / GEAR_BIN.min) / Math.log(GEAR_BIN.step));
  return i >= 0 && i < GEAR_BIN.count ? i : -1;
}
const gearBinValue = i => GEAR_BIN.min * GEAR_BIN.step ** i;
// Whether a reading can teach the gear table: moving, engine pulling, and the same ratio as the previous reading
// (within 3 %), which rules out the clutch being in, gear changes and coasting in neutral.
function steadyGearSample(prev, cur){
  if (!prev || !cur || cur.speed < 12 || cur.rpm < 1100 || prev.speed < 12 || prev.rpm < 1100) return false;
  const a = kmhPer1000(prev.speed, prev.rpm), b = kmhPer1000(cur.speed, cur.rpm);
  return Math.abs(b - a) / a < 0.03;
}
// hist: {binIndex: count}. Returns up to `gears` ratios (km/h per 1000 rpm, ascending): the strongest peaks with at
// least minCount readings, at least 8 % apart. Fewer than `gears` means not every gear has been seen enough yet.
function learnGearRatios(hist, {gears = 6, minCount = 30} = {}){
  const c = Array.from({length: GEAR_BIN.count}, (_, i) => +(hist?.[i] || 0));
  const win = i => { let n = 0; for (let k = i - 2; k <= i + 2; k++) n += c[k] || 0; return n; };
  const peaks = [];
  for (let i = 0; i < c.length; i++){
    const w = win(i);
    if (w >= minCount && w >= win(i - 1) && w > win(i + 1)) peaks.push({i, w});
  }
  peaks.sort((a, b) => b.w - a.w);
  const kept = [];
  for (const p of peaks) if (kept.every(q => Math.abs(q.i - p.i) >= 4) && kept.length < gears) kept.push(p);
  return kept.map(({i}) => {
    let n = 0, s = 0;
    for (let k = i - 2; k <= i + 2; k++) if (c[k]){ n += c[k]; s += c[k] * Math.log(gearBinValue(k)); }
    return +Math.exp(s / n).toFixed(2);
  }).sort((a, b) => a - b);
}
// Gear from engine and road speed, given the full table (one km/h-per-1000-rpm value per gear, 1st first).
// null when the table is incomplete or the car is stopped; label '—' (gear null) when no gear matches, i.e. clutch
// in, changing gear or coasting.
function gearFromRatios({rpm, speed}, ratios, tol = 0.05){
  if (!Array.isArray(ratios) || !ratios.length || rpm == null || speed == null || speed < 3 || rpm < 500) return null;
  const r = kmhPer1000(speed, rpm);
  let best = -1, err = Infinity;
  ratios.forEach((x, i) => { const e = Math.abs(r - x) / x; if (e < err){ err = e; best = i; } });
  return err <= tol ? {gear: best + 1, label: String(best + 1), ratio: +r.toFixed(2)} : {gear: null, label: '—', ratio: +r.toFixed(2)};
}
