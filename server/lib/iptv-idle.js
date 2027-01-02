'use strict';

var fs = require('fs');
var path = require('path');

function no() { return false; }
function none() { return null; }
function empty() { return []; }
function zero() { return 0; }

// Earlier builds saved the automatic tuner layout even on TVs where the
// guide had never been opened. Rebuild it with the saved section IDs and
// let the normal player handle any difference, including hidden channels.
function automaticLayout(file, tuner) {
  try {
    if (fs.statSync(file).size > 8192) return false;
    var lineup = require('./iptv-lineup');
    var saved = lineup.normalise(JSON.parse(fs.readFileSync(file, 'utf8')));
    var expected = lineup.empty();
    tuner.place(expected, lineup.addSection);
    if (expected.sections.length !== saved.sections.length) return false;
    expected.sections.forEach(function (s, i) { s.id = saved.sections[i].id; });
    return JSON.stringify(lineup.normalise(expected)) === JSON.stringify(saved);
  } catch (e) { return false; }
}

function open(root) {
  var dir = path.join(root, 'iptv'), files = [];
  try {
    files = fs.readdirSync(dir);
    if (files.some(function (name) {
      return /\.json$/.test(name) && name !== 'tv-channels.json' && name !== 'selection.json';
    })) return require('./iptv');
  } catch (e) {
    if (e.code !== 'ENOENT') return require('./iptv');
  }

  var opts, timer, running = false, revision = 0, count = 0;
  /** @type {typeof import('./iptv-tuner')} */
  var tuner;
  /** @type {typeof import('./iptv')} */
  var player;

  // Home, MQTT and the remote keep the same object for the server's lifetime.
  function activate() {
    if (player) return player;
    clearTimeout(timer);
    player = require('./iptv');
    player.init(opts);
    Object.keys(player).forEach(function (key) { api[key] = player[key]; });
    if (running) player.start(tuner ? revision : undefined);
    return player;
  }

  function readTuner() {
    tuner = require('./iptv-tuner');
    tuner.init({ file: path.join(dir, 'tv-channels.json'), luna: opts.luna,
      supported: opts.tunerSupported, onChange: function () {
        if (!running) return;
        count = tuner.status().channels;
        revision++;
        if (opts.onChange) opts.onChange();
      } });
    tuner.load(true);
    count = tuner.active() ? tuner.status().channels : 0;
  }

  function discover() {
    if (!running || player || !opts.tunerSupported || !opts.tunerSupported()) return;
    if (!tuner) readTuner();
    try { fs.mkdirSync(dir, 448); } catch (e) { /* already exists or read-only */ }
    tuner.freshen();
  }

  function available() { return count > 0; }
  function version() { return revision; }

  // Home and the remote need the guide tile, channel IDs and station
  // logos. None of these reads needs the stream player or guide workers.
  var api = {
    init: function (settings) { opts = settings; },
    start: function () {
      if (running) return;
      running = true;
      if (files.indexOf('tv-channels.json') !== -1) readTuner();
      if (files.indexOf('selection.json') !== -1 &&
          (!count || !automaticLayout(path.join(dir, 'selection.json'), tuner))) {
        activate();
        return;
      }
      if (count) return;
      timer = setTimeout(discover, opts.tunerFirstMs === undefined ? 45000 : opts.tunerFirstMs);
    },
    stop: function () { running = false; clearTimeout(timer); },
    woke: function () {},
    activate: activate,
    lastTv: function () { return { id: null, at: 0 }; },
    inFront: no, watching: no, radioUnderSaver: no, recordingWithin: no,
    hasPlaylists: available, onHome: no, tunerHere: no, tunerOn: available, tunerLocked: no,
    tunerHereItem: none,
    tunerItem: function (id) {
      var key = tuner && tuner.keyFor(id);
      return key ? tuner.ID + ':' + key : null;
    },
    tunerLogo: function (id) { return tuner ? tuner.channelLogo(id) : null; },
    logoPath: function (pl, id) { return tuner && pl === tuner.ID ? tuner.logoPath(String(id)) : null; },
    lastOnScreen: none, nowPlaying: none, radioPlaying: none, channelCard: none,
    watchedTv: function (id) { return available() && activate().watchedTv(id); },
    haChannels: empty, rowItems: empty, revision: version, playedAt: zero,
    timeshiftMode: function () { return 'off'; },
    rowStatus: function () {
      return { count: 0, lineup: count, lineupRevision: revision, playlists: 0,
        tuner: available(), tunerHere: false, tunerLogos: false, label: null,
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
