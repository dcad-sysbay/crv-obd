/* OBD Workshop — vehicle profile registry.
   A profile adds one car's manufacturer-specific cards, decoders and dashboard readings on top of the core.
   Profiles register themselves (profiles/*.js); the core picks one from the VIN or the user's choice. */
'use strict';
const PROFILES = [];
let activeProfile = null;
function registerProfile(p){ PROFILES.push(p); }
const profileById = id => PROFILES.find(p => p.id === id) || null;
// First profile whose match() accepts the car, else the generic profile.
function detectProfile(info){ return PROFILES.find(p => p.match && p.match(info)) || profileById('generic'); }
