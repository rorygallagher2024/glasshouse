// The companion app and the web dashboard share IDs and playback controls.
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var writeJsonAtomic = require('./util').writeJsonAtomic;
var APP = 'com.tvweb.multiviewprobe';
var MANIFEST = '/media/developer/apps/usr/palm/applications/' + APP + '/appinfo.json';
var PUBLIC = [
  { id: 'public-trt', name: 'TRT World' },
  { id: 'public-france24', name: 'France 24' },
  { id: 'public-aljazeera', name: 'Al Jazeera' },
  { id: 'public-recordnews', name: 'Record News' }
];
var PANE_STATES = ['opening', 'playing', 'retrying', 'format', 'unavailable'];
var file = '';
var layout = null;
var pending = null;
var player = null;
var browserUnsupported = false;

function load(configFile) {
  var next = configFile ? path.join(path.dirname(configFile), 'iptv-multiview.json') : '';
  if (layout && next === file) return;
  file = next;
  layout = { revision: 0, channels: PUBLIC.map(function (c) { return c.id; }), native: null };
  player = pending = null;
  browserUnsupported = false;
  if (!file) return;
  try {
    if (fs.statSync(file).size > 4096) return;
    var saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof saved.revision === 'number' && validLayout(saved)) layout = saved;
  } catch (e) {}
}

function validKey(id) {
  return typeof id === 'string' && (/^p[0-9a-z]{1,24}:[a-z][0-9a-z]{1,24}$/.test(id) ||
    PUBLIC.some(function (c) { return c.id === id; }));
}

function validLayout(body) {
  return Array.isArray(body.channels) && body.channels.length === 4 &&
    body.channels.every(function (id, index) { return validKey(id) && body.channels.indexOf(id) === index; }) &&
    (body.native === null || body.channels.indexOf(body.native) !== -1);
}

function installed() {
  // Older prototypes loaded their own settings and could not receive dashboard controls.
  try {
    if (fs.statSync(MANIFEST).size > 8192) return false;
    var manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    var version = /^([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(manifest.version);
    return manifest.id === APP && !!version && (+version[1] > 0 || +version[2] > 0 || +version[3] >= 4);
  } catch (e) { return false; }
}

function running() {
  return player && Date.now() - player.at < 6500 ? player.status : null;
}

function watching() {
  var active = running();
  return !!(active && active.playing && active.panes.indexOf('playing') !== -1);
}

function command() {
  if (pending && Date.now() - pending.at >= 25000) pending = null;
  return pending;
}

function info(configFile, writable) {
  load(configFile);
  return { ok: true, available: installed() && !browserUnsupported, writable: !!writable, layout: layout,
    playback: running(), starting: !!(command() && pending.action === 'watch'), publicChannels: PUBLIC };
}

function error(code) { return { ok: false, error: code }; }

function save(body, known) {
  if (!file) return error('storage');
  if (body.revision !== layout.revision) return error('layout-changed');
  if (!validLayout(body)) return error('invalid-layout');
  var unknown = body.channels.some(function (id) {
    return !PUBLIC.some(function (c) { return c.id === id; }) &&
      layout.channels.indexOf(id) === -1 && !known.some(function (c) {
        return c.id === id && !c.missing && !c.drm && !c.headers && !c.unsupported;
      });
  });
  if (unknown) return error('unknown-channel');
  if (body.native && body.native.indexOf(':') === -1) return error('invalid-layout');
  var next = { revision: layout.revision + 1, channels: body.channels, native: body.native };
  try { writeJsonAtomic(file, next, 384, true); } catch (e) { return error('storage'); }
  layout = next;
  return { ok: true, layout: layout };
}

function poll(body) {
  browserUnsupported = body.supported === false;
  if (browserUnsupported) {
    player = pending = null;
    return { ok: true, layout: layout, command: null };
  }
  var incoming = body.playback || {};
  var playing = incoming.playing === true && Array.isArray(incoming.channels) &&
    incoming.channels.length === 4 && incoming.channels.every(validKey);
  if (command() && body.ack === pending.id) pending = null;
  player = {
    at: Date.now(),
    status: {
      playing: playing,
      starting: incoming.starting === true,
      channels: playing ? incoming.channels : [],
      audible: playing && isPane(incoming.audible) ? incoming.audible : null,
      panes: playing ? incoming.channels.map(function (_, i) {
        var state = Array.isArray(incoming.panes) ? incoming.panes[i] : null;
        return PANE_STATES.indexOf(state) === -1 ? 'opening' : state;
      }) : []
    }
  };
  return { ok: true, layout: layout, command: command() };
}

function isPane(value) { return typeof value === 'number' && value >= 0 && value < 4 && value % 1 === 0; }

function update(configFile, body, local, lineup, launch, cb) {
  load(configFile);
  if (!installed()) return cb(error('companion-unavailable'));
  if (body.action === 'poll') return cb(local ? poll(body) : error('tv-only'));
  if (browserUnsupported) return cb(error('companion-unavailable'));
  if (body.action === 'save') return cb(save(body, lineup()));
  var action = body.action;
  if (action !== 'watch' && action !== 'stop' && action !== 'audio') return cb(error('invalid-action'));
  if (action === 'watch' && body.revision !== layout.revision) return cb(error('layout-changed'));
  var active = running();
  if (action === 'audio' && (!active || !active.playing || !isPane(body.pane))) return cb(error('not-watching'));
  if (action === 'stop' && !(active && (active.playing || active.starting)) &&
      !(command() && pending.action === 'watch')) {
    return cb({ ok: true });
  }
  var next = { id: crypto.randomBytes(8).toString('hex'), action: action, at: Date.now(),
    pane: isPane(body.pane) ? body.pane : null };
  pending = next;
  if (action !== 'watch') return cb({ ok: true });
  launch(APP, function (result) {
    if (result && result.ok) return cb({ ok: true });
    if (pending === next) pending = null;
    cb(error('launch-failed'));
  });
}

module.exports = { info: info, update: update, watching: watching };
