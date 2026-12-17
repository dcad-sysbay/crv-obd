/* OBD Workshop — read-only allowlist. Pure: no DOM, no state.
   Every request goes through command() in core/transport.js, which refuses anything these functions reject.
   Matching is on the exact string that would be sent: no trimming, no upper-casing, no space removal.

   READ_REQUEST: requests that only read from the car (or the adapter's own identity/voltage).
     ATI ATRV ATDP ATDPN AT@1 · service 01/02/06/09 + 2–4 hex · 03 · 07 · 0A · 21xx · 22xxxx
   INIT_AT: adapter settings sent by initElm() only, exact match, never accepted outside initialisation.

   Do not widen either list without updating CLAUDE.md rule 2 and tests/safety.test.js. */
'use strict';
const READ_REQUEST = /^(ATI|ATRV|ATDP|ATDPN|AT@1)$|^(01|02|06|09)[0-9A-F]{2,4}$|^(03|07|0A)$|^21[0-9A-F]{2}$|^22[0-9A-F]{4}$/;
const INIT_AT = Object.freeze(['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATSP0', 'ATCAF1']);
const isAllowedRequest = cmd => typeof cmd === 'string' && READ_REQUEST.test(cmd);
const isAllowedInit = cmd => typeof cmd === 'string' && INIT_AT.includes(cmd);
