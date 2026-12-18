/* Vehicle profile: any car — standard OBD-II only (services 01, 02, 03, 06, 07, 09, 0A).
   Used when no specific profile matches, and as the starting point for a new car. */
(() => {
'use strict';
registerProfile({
  id: 'generic',
  name: 'Any car · standard OBD only',
  short: 'Car',
  filePrefix: 'obd',
  vehicle: 'Not identified (generic OBD-II profile)',
  match: null,
  ecuNames: {},
  sweepPresets: `<optgroup label="Starting points">
<option value="22:F180:F19F" selected>22 · F180–F19F (identification)</option>
</optgroup>`,
  discoveryNote: 'No ranges swept on this car yet. Start with the identification range (F180–F19F). Some makes (BMW/MINI, VW group) only answer when each module is addressed directly, which this broadcast sweep does not do yet.',
  cardsHtml: '', overlaysHtml: '', buttons: [],
  // Standard PIDs only. Trip CSV: t,speed,gear,rpm,coolant,volts,load,intake
  dashboard: { tiles: ['coolant','volts','load','intake'], baroEcu: null, shiftDetector: null, sample: null },
  init(){}, stop(){}
});
})();
