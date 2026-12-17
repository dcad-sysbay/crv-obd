// Run with: node tests/parsers.test.js
// Loads the pure parts of the app (core/parsers.js, core/profiles.js and every profile) in a sandbox
// and checks them against real replies recorded from the cars. No browser or adapter needed.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const ctx = vm.createContext({ console });
const load = f => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
load('core/parsers.js');
load('core/profiles.js');
for (const f of fs.readdirSync(path.join(root, 'profiles')).sort()) load('profiles/' + f);
const core = vm.runInContext(`({ setEcu: e => { currentEcu = e; }, frames, demux, payload, bitmap, parseDtcs,
  decodeReadiness, decodePid, parseMode06, positives, encodeFrames, vinOf, redactVinRaw, PROFILES, detectProfile })`, ctx);
const honda = core.PROFILES.find(p => p.id === 'honda-crv-2015-diesel').parsers;
const P = { ...core, ...honda };
P.setEcu('10');
// Values come from another VM realm, so compare by value rather than by prototype.
const same = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

t('demux splits engine and gearbox replies', () => {
  const d = P.demux('18DAF110064100983B8011\r18DAF11E06410098180003\r>');
  assert.strictEqual(d['10'], '4100983B8011');
  assert.strictEqual(d['1E'], '410098180003');
});

t('supported-PID bitmaps decode per ECU', () => {
  const raw = '18DAF110064100983B8011\r18DAF11E06410098180003\r>';
  P.setEcu('10');
  const e = P.bitmap(P.payload(raw, '4100'), 0);
  same(e.ids.map(x => x.toString(16)), ['1','4','5','b','c','d','f','10','11','1c']);
  assert.ok(e.more);
  P.setEcu('1E');
  const g = P.bitmap(P.payload(raw, '4100'), 0);
  same(g.ids.map(x => x.toString(16)), ['1','4','5','c','d','1f']);
  P.setEcu('10');
});

t('multi-frame VIN reassembles', () => {
  const raw = P.encodeFrames('10', '490201' + Buffer.from('SHSRE60000AB12345').toString('hex').toUpperCase()).join('\r') + '\r>';
  const h = P.payload(raw, '4902');
  const vin = Buffer.from(h.slice(2), 'hex').toString();
  assert.match(vin, /^[A-HJ-NPR-Z0-9]{17}$/);
});

t('DTC parsing: none, NO DATA, and codes', () => {
  same(P.parseDtcs('18DAF110024300\r18DAF11E024300\r>', '43'), []);
  assert.strictEqual(P.parseDtcs('NO DATA\r>', '4A'), null);
  same(P.parseDtcs('18DAF11006430204012433\r>', '43'), ['P0401', 'P2433']);
});

t('readiness decodes diesel monitors (engine raw 000EEA00)', () => {
  const r = P.decodeReadiness('000EEA00');
  assert.strictEqual(r.mil, false);
  assert.strictEqual(r.ignition, 'compression');
  assert.ok(r.monitors.filter(m => m.supported).every(m => m.complete));
});

t('mode 06 DPF test passes with real reply', () => {
  const raw = '18DAF110101346B2E1050262\r18DAF110210000199BB2E205\r18DAF11022107D0000FFFF55\r>';
  const tests = P.parseMode06(P.payload(raw, '') ?? P.demux(raw)['10']);
  assert.strictEqual(tests.length, 2);
  assert.ok(tests.every(x => x.pass));
});

t('gearbox 3083 decodes speeds, ATF and voltage', () => {
  const a = P.parseGb3083('FFFF8003002A002A002A04B504B7518E8D0084F040001C00000000000000000000000000');
  same(a, { speed: 42, turbine: 1205, output: 1207, atf: 41, volts: 14.2 });
});

t('gearbox 3087 serial', () => {
  const g = P.parseGb3087('FFFFFFFC' + Buffer.from('TESTSERIAL000001').toString('hex').toUpperCase() + '05050000000000000005012209440000');
  assert.match(g.serial, /^[ -~]{16}$/);
});

t('gear from ZF 9HP ratios', () => {
  assert.strictEqual(P.gearOf({ turbine: 2529, output: 1825 }).gear, 4);
  assert.strictEqual(P.gearOf({ turbine: 1205, output: 1207 }).gear, 5);
  assert.strictEqual(P.gearOf({ turbine: 1205, output: 600 }).state, 'shifting');
  assert.strictEqual(P.gearOf({ turbine: 700, output: 0 }).label, 'P/N');
});

t('ATF level-check phases', () => {
  const ph = [[20, false], [33, false], [38, true], [41, true], [47, true], [null, false]].map(([x, b]) => P.svcPhaseOf(x, b));
  same(ph, ['warm', 'blip', 'heat', 'window', 'hot', 'nodata']);
});

t('shift detector finds a 1→2 with flare', () => {
  const d = P.makeShiftDetector(); const out = [];
  [[700, 0], [1400, 298], [1600, 340], [1700, 420], [1250, 440], [1300, 458]].forEach(([tu, o], i) => {
    const r = d({ ms: i * 120, turbine: tu, output: o, atf: 15, speed: 10 }); if (r) out.push(r);
  });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].from, 1); assert.strictEqual(out[0].to, 2); assert.strictEqual(out[0].flare, 100);
});

t('frame encoder round-trips through demux (29-bit and 11-bit)', () => {
  const long = '6230830102030405060708090A0B0C0D0E0F10111213';
  assert.strictEqual(P.demux(P.encodeFrames('1E', long).join('\r'))['1E'], long);
  assert.strictEqual(P.demux(P.encodeFrames('7E8', '410C0BB8').join('\r'))['7E8'], '410C0BB8');
});

t('VIN read and masked for saved sessions', () => {
  const vin = 'SHSRE60000AB12345';
  const raw = P.encodeFrames('10', '490201' + Buffer.from(vin).toString('hex').toUpperCase()).join('\r') + '\r>';
  assert.strictEqual(P.vinOf(raw), vin);
  assert.strictEqual(P.vinOf(P.redactVinRaw(raw)), 'SHSRE600000000000');
});

t('profile detection: CR-V by VIN, otherwise generic', () => {
  assert.strictEqual(P.detectProfile({ vin: 'SHSRE60000AB12345' }).id, 'honda-crv-2015-diesel');
  assert.strictEqual(P.detectProfile({ vin: 'WMWXR31000T000000' }).id, 'generic');
  assert.strictEqual(P.detectProfile({ vin: null }).id, 'generic');
});

t('every profile has the required fields and only whitelisted requests', () => {
  const SAFE = /^(ATI|ATRV|ATDP|ATDPN|AT@1)$|^(01|02|06|09)[0-9A-F]{2,4}$|^(03|07|0A)$|^21[0-9A-F]{2}$|^22[0-9A-F]{4}$/;
  for (const p of P.PROFILES){
    for (const k of ['id', 'name', 'short', 'filePrefix', 'vehicle', 'ecuNames', 'dashboard']) assert.ok(p[k] !== undefined, `${p.id} lacks ${k}`);
    const src = fs.readFileSync(path.join(root, 'profiles', p.id + '.js'), 'utf8');
    for (const m of src.matchAll(/command\('([0-9A-Z]+)'/g)) assert.ok(SAFE.test(m[1]), `${p.id} sends non-whitelisted ${m[1]}`);
  }
});

t('CR-V demo replay: no VIN or serial, and it drives through gears', () => {
  const rep = JSON.parse(fs.readFileSync(path.join(root, 'replays', 'crv-2015-diesel.json'), 'utf8'));
  const txt = JSON.stringify(rep);
  assert.ok(!('223087' in rep.responses), 'serial block must not be in a public replay');
  const vin = P.vinOf(rep.responses['0902'][0]);
  assert.ok(/^SHSRE60{11}$/.test(vin), 'VIN must be masked');
  const gears = new Set(rep.responses['223083'].map(r => P.gearOf(P.parseGb3083(P.positives(r, '22', '3083')['1E']))?.gear).filter(Boolean));
  assert.ok(gears.has(1) && gears.has(2) && gears.size >= 4, 'replay should include several gears');
  assert.ok(txt.length < 2e6);
});

console.log(`\n${n} tests passed`);
