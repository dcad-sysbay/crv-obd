# OBD Workshop

Read-only Web Serial / Web Bluetooth OBD-II tool for my cars. A generic core reads standard OBD data from any car;
vehicle profiles add each car's own decoded data and tools.

- Live page: https://dcad-sysbay.github.io/obd-workshop/ (Chrome on Android; iPhone browsers are not supported)
- Try it without a car: https://dcad-sysbay.github.io/obd-workshop/?replay=replays/crv-2015-diesel.json
- Project guide for Claude: `CLAUDE.md`
- Cars: `docs/vehicles/crv/` (2015 Honda CR-V 1.6 i-DTEC), `docs/vehicles/mini-f55/` (2021 MINI Cooper F55 1.5 petrol, manual)
- Previous single-file CR-V version: `legacy/crv-v0.10.html`
- Tests: `node tests/parsers.test.js && node tests/safety.test.js && node tests/replay.test.js`
