# Honda CR-V 2015 1.6 i-DTEC — car facts

Profile: `profiles/honda-crv-2015-diesel.js`. History and drive analyses: `findings.md` in this folder.

- 2015 Honda CR-V 1.6 i-DTEC 160 PS, AWD, 9-speed automatic (ZF 9HP48), Ireland. VIN deliberately not stored (public repo).
- Adapter: Vgate iCar Pro, reports `ELM327 v1.5` (clone), classic Bluetooth only (SPP), shows as `CBT.`.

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
