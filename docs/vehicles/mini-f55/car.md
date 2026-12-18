# MINI Cooper F55 2021 1.5 petrol — car facts

Profile: `profiles/mini-f55-2021-b38-petrol.js`. History and drive analyses: `findings.md` in this folder.
Purpose: a health baseline, then routine maintenance and monitoring.

- 2021 MINI Cooper 5-door (F55), B38 1.5 l three-cylinder turbo petrol, 100 kW, front-wheel drive, 6-speed manual,
  right-hand drive (Europe). VIN, registration and build details deliberately not stored (public repo).
- Auto-detect: VIN make `WMW` + model code `32D…` (characters 1–6, which is all a saved session keeps).
  Other MINI models (e.g. `WMWXR…`) stay on the generic profile.
- Mileage and service history: not yet recorded.

## Expected adapter / protocol behaviour (to be proven on the car)

- Bus: ISO 15765-4 CAN, **11-bit**, 500 kbaud. The engine (DME) answers on `7E8`. No special set-up: the standard
  init (`ATZ ATE0 ATL0 ATS0 ATH1 ATSP0 ATCAF1`) and `demux()` already handle 11-bit replies.
- Standard OBD (services 01, 02, 03, 06, 07, 09, 0A) should work on day one with the Vgate.
- BMW/MINI manufacturer data is **not** reached by broadcast: each module has to be addressed through the gateway.
  That needs the OBDLink CX and an addressing extension confined to this profile (CLAUDE.md safety rule 6). Not built.
- Read-only only: no coding or retrofits (BimmerCode-style), no service resets, no clearing codes.

## What the profile does

- Drive dashboard tiles: coolant, intake air, battery, load, short- and long-term fuel trim, throttle, catalyst
  temperature. Tiles whose PID the engine does not list as supported (0100/0120 bitmaps) are hidden and not polled.
- Trip CSV: `t,speed,gear,rpm,coolant,intake,volts,load,stft,ltft,throttle,cat_temp` (columns never change; a hidden
  tile's column is left empty).
- rpm arc to 6,500 rpm, green from 3,000, red from 5,500.
- No gearbox-oil, shift, DPF or IUPR-0B features (they are diesel / automatic only).
- Gear estimate: road speed ÷ engine speed (km/h per 1000 rpm). The table starts **empty**, so the gear shows "—".
  It learns from steady driving on real drives (never from a replay), stored in the tablet's browser only; the
  "Gear estimate" card shows progress and can forget it. Once all six are known, fix them in `GEAR_RATIOS` in the
  profile, either from the card or with `python3 tools/learn-gear-ratios.py <trip CSVs>`.

## Petrol monitors to watch

- Readiness: catalyst, evaporative system (EVAP), O2 sensor, O2 sensor heater, plus misfire, fuel system and
  comprehensive components. Heated catalyst, secondary air and A/C are normally "not supported".
- Mode 06: catalyst (MID 21), O2 sensors (01–), sensor heaters (41–), EVAP (39–3D), misfire (A1 general,
  A2–A4 cylinders 1–3). Watch each value's margin to its limit over time, not just pass/fail.
- Fuel trims: long-term within about ±10 % is normal; beyond ±20 % points to an air leak (+) or fuelling fault (−).
- Misfire counts per cylinder (Mode 06 A2–A4): any steady rise on one cylinder → coil, plug or injector.

## Dashboard limits (expected, to be proven)

- Coolant: warning 113 °C, alarm 118 °C. The B38's map-controlled thermostat runs hotter than the CR-V
  (around 105–110 °C in light running is normal).
- Charging: warning only below 12.2 V with the engine running. BMW's alternator control lets the voltage sit around
  12.5 V while cruising and charge harder on the overrun, so 12.5–13 V on its own is not a fault.
- Fuel trim: long-term ±10 % amber, ±20 % red with a banner. Catalyst: 900 °C amber, 1,000 °C red with a banner.

## To be proven on the first session

1. ECUs answering 0100 (expect `7E8` only, maybe `7E9`), protocol (`ATDPN` → expect `6`).
2. Supported 01 PIDs; whether 06/07, 3C and 0E are present.
3. Readiness monitor set and Mode 06 MIDs.
4. Whether service 22 identification (F180–F19F) answers on broadcast at all (expect not).
5. Coolant and voltage behaviour on a normal drive, to confirm or move the limits above.

## First session checklist

1. Ignition on, engine running, Vgate connected, profile "Auto-detect" (it should switch to the MINI profile).
2. Survey (identity off), fault codes, readiness, identification probe.
3. Download the survey JSON and discovery JSON; tap **Save session for replay**.
4. Put the replay in `replays/mini-f55-2021.json`, list it in `replays/index.json`, run the tests (no full VIN, no serials).
