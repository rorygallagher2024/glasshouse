'use strict';
/*
 * lib/chime.js - a sound with a notification or a camera card
 *
 * Off unless config.notificationSound is on. A message can say otherwise in
 * its "sound": true plays the chime, false keeps it silent, and a name plays
 * that sound. Sounds are looked up by name in SOUNDS, so one added later needs
 * nothing new from an automation.
 *
 * Played by lib/tvspeaker, over whatever is on, at the TV's volume (heard over
 * iPlayer on webOS 6.5.3, sound out over ARC).
 * Strict ES5 for Node 0.12.2 on webOS 4.
 */
var path = require('path');

var DEFAULT = 'chime';
var SOUNDS = {
  chime: 'chime.mp3',
  doorbell: 'doorbell.mp3',
  alert: 'alert.mp3',
  ping: 'ping.mp3'
};
var DIR = path.join(__dirname, '..', 'assets', 'sounds');

var config = null;
/** @type {typeof import('./tvspeaker') | null} */
var tvSpeaker = null;
var tvOnFn = function () { return true; };

function init(opts) {
  opts = opts || {};
  config = opts.config || null;
  tvSpeaker = opts.tvSpeaker || null;
  tvOnFn = typeof opts.tvOn === 'function' ? opts.tvOn : function () { return true; };
}

function enabled() {
  return !!config && config.notificationSound === true;
}

// The chosen default sound name, validated against SOUNDS.
function defaultSound() {
  var name = config && typeof config.notificationSoundName === 'string'
    ? config.notificationSoundName.trim().toLowerCase() : '';
  return Object.prototype.hasOwnProperty.call(SOUNDS, name) ? name : DEFAULT;
}

// The name of the sound a message's "sound" asks for, or '' for none.
function soundFor(sound) {
  var fallback = defaultSound();
  // Home Assistant templates can hand over a boolean as text.
  var said = String(sound === undefined || sound === null ? '' : sound).trim().toLowerCase();
  if (!said) return enabled() ? fallback : '';
  if (/^(false|off|no|0)$/.test(said)) return '';
  if (/^(true|on|yes|1)$/.test(said)) return fallback;
  if (Object.prototype.hasOwnProperty.call(SOUNDS, said)) return said;
  // A misspelt name must not silence a doorbell.
  console.log('chime: no sound named ' + JSON.stringify(said.substring(0, 40)) + ', playing ' + fallback);
  return fallback;
}

// cb(true) where the TV can play one.
function available(cb) {
  if (!tvSpeaker) return cb(false);
  tvSpeaker.available(cb);
}

// Plays what a message's "sound" asks for. Nothing while the TV is off, or
// over a voice reply or another chime.
function play(sound) {
  var name = soundFor(sound);
  if (!name || !tvSpeaker || !tvOnFn()) return;
  var speaker = tvSpeaker;
  speaker.available(function (yes) {
    if (!yes) return console.log('chime: this TV cannot play one');
    if (speaker.isPlaying()) return;
    speaker.playFile(path.join(DIR, SOUNDS[name]), function (err) {
      if (err) console.error('chime: ' + err);
    });
  });
}

/*
 * A notification's payload as { text, sound }: plain text, or JSON with a
 * "message" and a "sound". Anything else that parses is shown as it was sent.
 */
function parseNotice(payload) {
  var text = String(payload || ''), o = null;
  if (/^\s*\{/.test(text)) {
    try { o = JSON.parse(text); } catch (e) { /* plain text */ }
  }
  if (o && (typeof o.message === 'string' || typeof o.message === 'number')) {
    return { text: String(o.message), sound: o.sound };
  }
  return { text: text, sound: undefined };
}

module.exports = {
  init: init,
  enabled: enabled,
  defaultSound: defaultSound,
  soundFor: soundFor,
  available: available,
  play: play,
  parseNotice: parseNotice,
  DIR: DIR,
  SOUNDS: SOUNDS
};
