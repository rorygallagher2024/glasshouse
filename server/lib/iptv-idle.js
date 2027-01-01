'use strict';

var fs = require('fs');
var path = require('path');

function no() { return false; }
function none() { return null; }
function empty() { return []; }
function zero() { return 0; }

// An existing installation may have reminders, recordings or tuner channels
// even without a playlist. Leave its entire startup path alone.
function open(root) {
  var dir = path.join(root, 'iptv');
  try {
    if (fs.readdirSync(dir).some(function (name) { return /\.json$/.test(name); })) return require('./iptv');
  } catch (e) {
    if (e.code !== 'ENOENT') return require('./iptv');
  }

  var opts, timer, running = false, tunerReady = false;
  /** @type {typeof import('./iptv')} */
  var player;

  // Home, MQTT and the remote keep the same object for the server's lifetime.
  function activate() {
    if (player) return player;
    clearTimeout(timer);
    player = require('./iptv');
    player.init(opts);
    Object.keys(player).forEach(function (key) { api[key] = player[key]; });
    if (running) player.start(tunerReady);
    return player;
  }

  function discover() {
    if (!running || player || !opts.tunerSupported || !opts.tunerSupported()) return;
    // Use the tuner's normal filtering and shared in-flight read. Opening
    // the guide during discovery hands its result to the full module.
    var tuner = require('./iptv-tuner');
    try { fs.mkdirSync(dir, 448); } catch (e) { /* already exists or read-only */ }
    tuner.init({ file: path.join(dir, 'tv-channels.json'), luna: opts.luna,
      supported: opts.tunerSupported, onChange: function () {
        if (!running) return;
        // Keep the in-memory list even if the cache could not be written.
        tunerReady = true;
        activate();
      } });
    tuner.freshen();
  }

  // Passive reads on a TV with no saved state must not open the player.
  var api = {
    init: function (settings) { opts = settings; },
    start: function () {
      if (running) return;
      running = true;
      timer = setTimeout(discover, opts.tunerFirstMs === undefined ? 45000 : opts.tunerFirstMs);
    },
    stop: function () { running = false; clearTimeout(timer); },
    woke: function () {},
    activate: activate,
    lastTv: function () { return { id: null, at: 0 }; },
    inFront: no, watching: no, radioUnderSaver: no, recordingWithin: no,
    hasPlaylists: no, onHome: no, tunerHere: no, tunerOn: no, tunerLocked: no,
    tunerHereItem: none, tunerItem: none, tunerLogo: none, logoPath: none,
    lastOnScreen: none, nowPlaying: none, watchedTv: no, channelCard: none,
    haChannels: empty, rowItems: empty, revision: zero, playedAt: zero,
    timeshiftMode: function () { return 'off'; },
    rowStatus: function () {
      return { count: 0, lineup: 0, lineupRevision: 0, playlists: 0,
        tuner: false, tunerHere: false, tunerLogos: false, label: null,
        state: null, since: null, timeshift: false, timeshiftMode: 'off', tsFirst: false };
    },
    front: function (on) { if (on) activate().front(true); },
    lineup: function () { return activate().lineup(); },
    setOrder: function (ids) { activate().setOrder(ids); },
    validTimeshiftMode: function (mode) { return activate().validTimeshiftMode(mode); },
    setTimeshift: function (body) { return activate().setTimeshift(body); }
  };
  return api;
}

module.exports = { open: open };
