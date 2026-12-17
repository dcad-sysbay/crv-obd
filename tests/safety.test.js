// Run with: node tests/safety.test.js
// Proves the read-only guard: the allowlist itself, a fuzz over every service byte, a sandboxed run of the real
// command() showing a blocked request never reaches transport.write(), and a static check on command() call sites.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const src = f => fs.readFileSync(path.join(root, f), 'utf8');

let n = 0;
const pending = [];
const t = (name, fn) => pending.push([name, fn]);

/* ---------- Pure allowlist ---------- */
const pure = vm.createContext({});
vm.runInContext(src('core/safety.js'), pure, { filename: 'core/safety.js' });
const S = vm.runInContext('({ READ_REQUEST, INIT_AT, isAllowedRequest, isAllowedInit })', pure);

const ALLOWED = ['0100', '010C', '020000', '020200', '03', '07', '0A', '0600', '0902', '223083', '2101',
  'ATRV', 'ATDPN', 'ATDP', 'ATI', 'AT@1', '0105', '0101', '22F190'];
const BLOCKED = ['04', '14FF00', '1003', '1101', '2701', '2E308300', '2F308303', '31010203', '3E00', '8502', '3B9000',
  '34', '35', '36', '37', '2201', '22308330 87', '2230833087', 'ATSH7E0', 'ATCRA7E8', 'ATPP2CSV81', 'AT@3TEST',
  'ATWS', 'ATMA', 'ATBRD45', 'ATZ', 'ATE0', 'ATSP0', 'ATCAF1',
  // no normalisation: whitespace, case and line endings are not cleaned up for the caller
  '04 ', '0 4', ' 0100', '0100 ', '0100\r', '01 00', '010c', 'atrv', 'AtRv', '', '0', '01', '010', '0100000',
  '2', '21', '210', '21000', '22', '22308', '2230830', '03 ', '0A0', 'ATI ', 'AT@2', 'ATDPNX'];

t('every request the app legitimately sends is allowed', () => {
  for (const c of ALLOWED) assert.ok(S.isAllowedRequest(c), `should allow ${JSON.stringify(c)}`);
});

t('writes, sessions, routines, security access and addressing are blocked', () => {
  for (const c of BLOCKED) assert.ok(!S.isAllowedRequest(c), `should block ${JSON.stringify(c)}`);
  for (const v of [null, undefined, 4, {}, ['0100']]) assert.ok(!S.isAllowedRequest(v) && !S.isAllowedInit(v));
});

t('init-only AT set is exact and does not leak into READ_REQUEST', () => {
  assert.strictEqual(JSON.stringify([...S.INIT_AT]), JSON.stringify(['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATSP0', 'ATCAF1']));
  for (const c of S.INIT_AT){ assert.ok(S.isAllowedInit(c)); assert.ok(!S.isAllowedRequest(c), `${c} must not be a normal request`); }
  for (const c of ['atz', 'ATZ ', 'ATSP6', 'ATSH7E0', 'ATCRA7E8', 'ATH0', 'ATE1', 'ATWS', 'ATD', '0100']) assert.ok(!S.isAllowedInit(c), `init must reject ${c}`);
  assert.ok(Object.isFrozen(S.INIT_AT));
});

t('fuzz: only services 01 02 03 06 07 09 0A 21 22 can ever pass', () => {
  const OK = new Set(['01', '02', '03', '06', '07', '09', '0A', '21', '22']);
  let seed = 0x5eed1234;
  const rnd = k => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % k; };
  const HEX = '0123456789ABCDEF', ALPH = HEX + 'abcdef @\r\n.X';
  const passedBy = new Set();
  for (let b = 0; b < 256; b++){
    const head = b.toString(16).toUpperCase().padStart(2, '0');
    for (let i = 0; i < 400; i++){
      const len = rnd(9), pool = i % 4 === 0 ? ALPH : HEX;
      let tail = ''; for (let j = 0; j < len; j++) tail += pool[rnd(pool.length)];
      const c = head + tail;
      if (S.isAllowedRequest(c)){ assert.ok(OK.has(head), `service ${head} passed with ${JSON.stringify(c)}`); passedBy.add(head); }
    }
  }
  for (const s of OK) assert.ok(passedBy.has(s), `fuzz never exercised an allowed ${s} request`);
});

/* ---------- The real command() in a sandbox ---------- */
function sandbox(){
  const el = () => ({ textContent: '', scrollTop: 0, scrollHeight: 0, innerHTML: '', classList: { add(){}, remove(){}, toggle(){} } });
  const els = {};
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout, TextEncoder, TextDecoder,
    document: { getElementById: id => (els[id] ||= el()) }, navigator: {}
  });
  for (const f of ['core/parsers.js', 'core/safety.js', 'core/replay.js', 'core/transport.js', 'core/profiles.js'])
    vm.runInContext(src(f), ctx, { filename: f });
  const writes = [];
  ctx.__writes = writes;
  ctx.__reply = cmd => {
    if (cmd === 'ATZ') return 'ELM327 v1.5';
    if (cmd === '0100') return '18DAF110064100983B8011';
    if (cmd === 'ATDP') return 'AUTO, ISO 15765-4 (CAN 29/500)';
    return /^AT/.test(cmd) ? 'OK' : 'NO DATA';
  };
  vm.runInContext(`transport = { kind:'fake',
    write: b => { const s = new TextDecoder().decode(b); __writes.push(s);
      setTimeout(() => handleData(new TextEncoder().encode(__reply(s.trim()) + '\\r\\r>')), 1); },
    isOpen: () => true, close(){} };`, ctx);
  return { ctx, writes, log: () => els.log.textContent, run: code => vm.runInContext(code, ctx) };
}

t('blocked request is rejected and never reaches transport.write()', async () => {
  const s = sandbox();
  for (const c of ['04', '1003', '2701', '3101FF00', 'ATSH7E0', 'ATZ', '04 ', 'atrv']){
    await assert.rejects(s.run(`command(${JSON.stringify(c)})`), e => e.message === 'Blocked: not a read-only request: ' + c);
  }
  assert.strictEqual(s.writes.length, 0, 'nothing may be written for a blocked request');
  assert.match(s.log(), /Blocked: not a read-only request: 04/);
});

t('allowed request is written exactly as given', async () => {
  const s = sandbox();
  const r = await s.run(`command('0100')`);
  assert.deepStrictEqual([...s.writes], ['0100\r']);
  assert.match(r, /4100983B8011/);
});

t('blocked request does not disturb the queue', async () => {
  const s = sandbox();
  const a = s.run(`command('0100')`), b = assert.rejects(s.run(`command('04')`), /Blocked/), c = s.run(`command('ATRV')`);
  await Promise.all([a, b, c]);
  assert.deepStrictEqual([...s.writes], ['0100\r', 'ATRV\r']);
});

t('init AT settings pass only inside initElm()', async () => {
  const s = sandbox();
  await s.run('initElm()');
  assert.deepStrictEqual([...s.writes], ['ATZ\r', 'ATE0\r', 'ATL0\r', 'ATS0\r', 'ATH1\r', 'ATSP0\r', 'ATCAF1\r', '0100\r', 'ATDP\r']);
  assert.strictEqual(s.run('initPhase'), false);
  await assert.rejects(s.run(`command('ATZ')`), /Blocked/);
  await assert.rejects(s.run(`command('ATSP0')`), /Blocked/);
  assert.strictEqual(s.writes.length, 9);
});

t('initPhase is cleared even when initialisation fails', async () => {
  const s = sandbox();
  s.ctx.__reply = cmd => cmd === 'ATE0' ? '?' : 'OK';
  await assert.rejects(s.run('initElm()'), /Adapter rejected ATE0/);
  assert.strictEqual(s.run('initPhase'), false);
  await assert.rejects(s.run(`command('ATZ')`), /Blocked/);
});

/* ---------- Static: every command() call site is known ---------- */
// Dynamic call sites are allowed only if listed here. Adding one means a reviewer must look at what it can build.
// The runtime guard above is the real protection; this list keeps changes visible.
const KNOWN_DYNAMIC = [
  'core/app.js: svc',             // codes card: '03' / '07' / '0A'
  'core/app.js: cmd',             // survey record(): built from 01/06/09 PIDs
  "core/app.js: '22'+id",         // identification probe: 22F1xx
  'core/app.js: r.svc+id',        // sweep: 21xx / 22xxxx from parseRange()
  'core/app.js: f.svc+f.id',      // watch: ids previously found by a sweep
  'core/app.js: v',               // console: checked with isAllowedRequest first
  "core/app.js: '01'+pid",        // pid1(): standard PIDs
  'core/transport.js: c',         // initElm(): INIT_AT steps
];

t('every literal command() is allowed and no unknown dynamic call site exists', () => {
  const files = [...fs.readdirSync(path.join(root, 'core')).map(f => 'core/' + f), ...fs.readdirSync(path.join(root, 'profiles')).map(f => 'profiles/' + f)]
    .filter(f => f.endsWith('.js'));
  const dynamic = new Set();
  for (const f of files){
    for (const m of src(f).matchAll(/(?<![\w.])command\(\s*([^,)]*)/g)){
      const arg = m[1].trim();
      if (!arg) continue;                                                                          // prose such as "command()" in comments
      if (/^cmd\s*,?\s*timeout\s*=/.test(arg) || (f === 'core/transport.js' && arg === 'cmd')) continue;   // the definition
      const lit = arg.match(/^'([^']*)'$/);
      if (lit) assert.ok(S.isAllowedRequest(lit[1]), `${f} sends non-allowlisted literal ${lit[1]}`);
      else { const key = `${f}: ${arg.replace(/\s+/g, '')}`; assert.ok(KNOWN_DYNAMIC.includes(key), `new dynamic command() call site: ${key} — review it and add it to KNOWN_DYNAMIC`); dynamic.add(key); }
    }
  }
  for (const k of KNOWN_DYNAMIC) assert.ok(dynamic.has(k), `KNOWN_DYNAMIC lists ${k} but it no longer exists; remove it`);
});

(async () => {
  for (const [name, fn] of pending){ await fn(); n++; console.log('ok -', name); }
  console.log(`\n${n} tests passed`);
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
