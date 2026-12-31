/*
 * lib/soundsystem.js - which make of network soundbar is the TV's
 *
 * One at a time: the volume buttons set a single soundbar, and one of another
 * make paired earlier must not get them when the one in use stops answering.
 * Pairings are kept as the choice changes, so going back asks for nothing.
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

/** @type {typeof import('./bosesetup')} */
var boseSetup = require('./bosesetup');

var MAKES = ['none', 'bose', 'lg', 'sonos'];

function valid(make) {
  return MAKES.indexOf(make) !== -1;
}

// Where none was chosen, as before there was a choice, it is the one paired. A Sonos
// before an LG, which only has its own settings changed: its volume goes over CEC.
function chosen(config) {
  if (valid(config.soundSystem)) return config.soundSystem;
  if (boseSetup.paired()) return 'bose';
  if (config.sonos && config.sonos.id) return 'sonos';
  return config.soundbar && config.soundbar.id ? 'lg' : 'none';
}

// The Sonos soundbar in use, { host, id }, or null.
function sonosTarget(config) {
  return chosen(config) === 'sonos' && config.sonos && config.sonos.id ? config.sonos : null;
}

// The soundbar whose volume is set over the network, or null for HDMI-CEC.
function volumeTarget(config) {
  return chosen(config) === 'bose' ? boseSetup.target() : sonosTarget(config);
}

module.exports = { MAKES: MAKES, valid: valid, chosen: chosen, sonosTarget: sonosTarget, volumeTarget: volumeTarget };
