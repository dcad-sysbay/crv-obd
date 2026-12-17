// Run with: node tests/parsers.test.js
// Extracts the PARSERS block from index.html and checks it against real replies from the car.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const block = html.split('/* PARSERS-START */')[1].split('/* PARSERS-END */')[0];
const P = new Function(`let headersOn = true, currentEcu = '10';
${block}
return { setEcu: e => { currentEcu = e; }, frames, demux, payload, bitmap, parseDtcs, decodeReadiness,
         decodePid, parseMode06, parseGb3083, parseGb3087, gearOf, svcPhaseOf, makeShiftDetector };`)();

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
  assert.deepStrictEqual(e.ids.map(x => x.toString(16)), ['1','4','5','b','c','d','f','10','11','1c']);
  assert.ok(e.more);
  P.setEcu('1E');
  const g = P.bitmap(P.payload(raw, '4100'), 0);
  assert.deepStrictEqual(g.ids.map(x => x.toString(16)), ['1','4','5','c','d','1f']);
  P.setEcu('10');
});

t('multi-frame VIN reassembles', () => {
  const raw = '18DAF1101014490201534853\r18DAF11021524536303030\r18DAF11022303030303030\r18DAF1102330300000000000\r>';
  const h = P.payload(raw, '4902');
  const vin = Buffer.from(h.slice(2), 'hex').toString();
  assert.match(vin, /^[A-HJ-NPR-Z0-9]{17}$/);
});

t('DTC parsing: none, NO DATA, and codes', () => {
  assert.deepStrictEqual(P.parseDtcs('18DAF110024300\r18DAF11E024300\r>', '43'), []);
  assert.strictEqual(P.parseDtcs('NO DATA\r>', '4A'), null);
  assert.deepStrictEqual(P.parseDtcs('18DAF11006430204012433\r>', '43'), ['P0401', 'P2433']);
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
  assert.deepStrictEqual(a, { speed: 42, turbine: 1205, output: 1207, atf: 41, volts: 14.2 });
});

t('gearbox 3087 serial', () => {
  const g = P.parseGb3087('FFFFFFFC5445535453455249414C30303030303005050000000000000005012209440000');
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
  assert.deepStrictEqual(ph, ['warm', 'blip', 'heat', 'window', 'hot', 'nodata']);
});

t('shift detector finds a 1→2 with flare', () => {
  const d = P.makeShiftDetector(); const out = [];
  [[700, 0], [1400, 298], [1600, 340], [1700, 420], [1250, 440], [1300, 458]].forEach(([tu, o], i) => {
    const r = d({ ms: i * 120, turbine: tu, output: o, atf: 15, speed: 10 }); if (r) out.push(r);
  });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].from, 1); assert.strictEqual(out[0].to, 2); assert.strictEqual(out[0].flare, 100);
});

console.log(`\n${n} tests passed`);
