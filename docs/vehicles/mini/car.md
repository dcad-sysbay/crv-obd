# MINI Cooper (petrol) — car facts

Status: planned. No profile yet; use the **generic** profile until discovery is done.

## Known

- MINI Cooper, petrol.

## To confirm (Dcad)

- Year and generation (R56-era 2007–2013, or F56-era 2014 onwards). Model code is on the registration document.
- Manual or automatic (and which gearbox).
- Engine (e.g. 1.6 Prince N16/N18, or 1.5 B38 three-cylinder).

## Expected (to be proven on the car)

- Standard OBD on 11-bit CAN: engine ECU replies from `7E8`. The generic profile should give codes, readiness,
  monitor tests and live data on day one.
- BMW/MINI manufacturer data is reached by addressing each module directly through the gateway, not by broadcast.
  The Vgate clone is unlikely to manage this; the OBDLink CX is the adapter to use. Any addressing AT commands must stay
  inside the MINI profile and be tested on replay first (see CLAUDE.md safety rule 6).
- No coding (BimmerCode-style) — read-only only.

## First session checklist

1. Generic profile, ignition on, engine running: survey, fault codes, readiness, identification probe.
2. Tap **Save session for replay** and add the file to `replays/` (check: no full VIN, no serials).
3. Start `findings.md` in this folder with what was found.
