# CR-V OBD Workshop — project guide for Claude

Read this first in every session. It records what has been learned the hard way.

## What this is

A single-page, **read-only** OBD-II diagnostic tool for one car, served by GitHub Pages at
https://dcad-sysbay.github.io/crv-obd/ (file: `index.html`, everything inline: HTML, CSS, JS).

- **Car:** 2015 Honda CR-V 1.6 i-DTEC 160 PS, AWD, 9-speed automatic (ZF 9HP48), Ireland. (VIN deliberately not stored — this repo is public.)
- **Owner:** Dcad. British English. Wants clear, step-by-step instructions that say exactly where things go.
- **Adapter today:** Vgate iCar Pro, reports `ELM327 v1.5` (clone), Bluetooth **classic only** (SPP), shows as `CBT.`.
  A genuine BLE adapter (OBDLink CX) is the planned upgrade; OBDLink EX (USB) is optional for laptop work.
- **Client:** Chrome on an Android tablet. Web Serial over Bluetooth RFCOMM (Chrome 138+) is the working path.
  Web Bluetooth (BLE) path exists for future adapters. iPhone browsers cannot do either.

## Non-negotiable safety rules

1. **Read-only.** Never send services that write, clear, open sessions or run routines:
   no `04`, `10`, `11`, `14`, `27`, `2E`, `2F`, `31`, `34`–`37`, `3B`, `85`, etc.
2. The console whitelist (`SAFE` regex) only allows: `ATI ATRV ATDP ATDPN AT@1`, `01/02/06/09` + PID, `03`, `07`, `0A`, `21xx`, `22xxxx`. Keep it that way.
3. Never attempt Honda security access (seed/key), key guessing or leaked algorithms.
4. Any future "extended session" experiment must be opt-in, engine off, clearly labelled — and needs a better adapter.

## Adapter / protocol facts (proven on the car)

- Bus: ISO 15765-4 CAN, 29-bit, 500 kbaud (`ATDPN` → `A7`).
- **Working init:** `ATZ ATE0 ATL0 ATS0 ATH1 ATSP0 ATCAF1`, then `0100` with a long timeout (protocol search).
- **Do NOT use** `ATCP`/`ATSH`/`ATCRA` on this clone — physical addressing and receive filters made every request return NO DATA.
- Requests are **functional broadcast**; replies are split per ECU by CAN source using headers (`demux()`):
  - `18DAF110` = Engine ECU (ID 10), `18DAF11E` = Gearbox ECU (ID 1E), `18DAF1B4` = windscreen camera (ID B4, Honda 36130-T1G-G020).
- The classic-Bluetooth link drops after ~10 s idle: a keep-alive `ATRV` runs every ~3 s of silence.
- Typical request rate ~4–8/s. Survey of all standard data takes ~10 s.

## Standard OBD support (from surveys)

- Engine supports 01: 01 04 05 0B 0C 0D 0F 10 11 1C 21 23 2C 2D 45 47 49 4A 4C. 06 MIDs: 01 02 31 41 42 85 90 B2. 09: 02 04 06 0A 0B (0B = diesel IUPR, not 08).
- Gearbox supports 01: 01 04 05 0C 0D 1F 21 30 31 33 41 42 49 4A. 09: 04 06 0A.
- Service `0A` (permanent DTCs) → NO DATA on this EU car (expected).
- Calibration IDs: engine 37805-R5Z-G590, gearbox 28101-5LH-E020.

## Honda-specific data found (service 22, broadcast, default session)

Sweeps done: F180–F19F, 0100–01FF, 1000–10FF, 2000–20FF, 3000–3FFF, 4000–40FF, service 21 00–FF.
Only these answer:
- Engine `22 300D` (block). Byte 6 = vehicle speed km/h, byte 7 = system voltage ×0.1. Other bytes unidentified.
- Gearbox `22 3080`–`3088`, `3093`–`3096`, `309F`.
  - **`3083` (decoded, see `parseGb3083`)**: bytes 4–5 speed km/h; 10–11 turbine (input) rpm; 12–13 output shaft rpm; **byte 14 ATF temperature = A−40 °C (validated: equals coolant at cold start, 10 °C/10 °C)**; byte 15 voltage ×0.1.
  - **Gear = turbine ÷ output matched to ZF 9HP ratios** 4.70, 2.84, 1.91, 1.38, 1.00, 0.81, 0.70, 0.58, 0.48 (tolerance 0.06). Confirmed on several drives (`gearOf`).
  - `3087` bytes 4–19 = ASCII gearbox serial number (16 chars). Bytes 20–21 looked like gear on one drive but stayed `02 F8` on others — **not** a gear source; shown only as a raw status code.
  - `3085`/`3086` change while driving (likely clutch pressure/torque); undecoded.
- Standard UDS identity DIDs (F187, F189, F18C…) → NRC 31 from the engine; only F190 (VIN) and F181 (software ID) answer.
- DPF soot/regeneration data is **not** reachable without a dealer session.

## Page structure (index.html)

- `/* PARSERS-START */ … /* PARSERS-END */` holds pure functions (frames, demux, payload, bitmap, parseDtcs, decodeReadiness, PIDS, parseMode06, parseGb3083, parseGb3087, gearOf, svcPhaseOf, makeShiftDetector). **Keep parsers in this block** — `tests/parsers.test.js` extracts and tests it.
- Transport: `command()` queue over `transport` (serial or BLE), `handleData()` buffers until `>`.
- Cards: connection, live data, drive dashboard, ATF service mode, gearbox live, fault codes, readiness, survey, Honda discovery (probe / sweep / watch / console), log.
- Overlays: `#drive` (full-screen dashboard, Shift focus fast mode, trip + shifts CSV) and `#svc` (ATF level-check guide).

## Working rules

- After any change: run `node tests/parsers.test.js` and a syntax check
  (`sed -n '/<script>/,/<\/script>/p' index.html | sed '1d;$d' > /tmp/a.js && node --check /tmp/a.js`).
- Bump the version in three places: header text `Personal diagnostic prototype · vX`, `<title>`, `const VERSION`.
- Commit with a clear message and push to `main`; GitHub Pages redeploys in about a minute.
- Never add a feature that sends a non-whitelisted request. When in doubt, ask Dcad.
- Findings and car history live in `docs/findings.md` — update it when something new is learned.
