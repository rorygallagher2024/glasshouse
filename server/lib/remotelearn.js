/* One local catalogue entry and one cancellable button read. */
var fs = require('fs');
var path = require('path');
var logs = require('./logs');
var remotes = require('./remotes');
var util = require('./util');
var buttons = require('./remotebuttons');

var NUMBER = 'number';
var DIGIT = /^(?:(?:NUMERIC|NUMPAD|KP|NUM|DIGIT|NUMBER)_?)?[0-9]$/;
var BASIC = {
  power: 'Power', home: 'Home', back: 'Back', ok: 'OK', up: 'Up', down: 'Down',
  left: 'Left', right: 'Right', volumeup: 'Volume up', volumedown: 'Volume down', mute: 'Mute', play: 'Play', pause: 'Pause'
};
var EVDEV = {
  28: 'ok', 102: 'home', 103: 'up', 105: 'left', 106: 'right', 108: 'down',
  113: 'mute', 114: 'volumedown', 115: 'volumeup', 116: 'power', 139: 'settings',
  158: 'back', 412: 'back', 164: 'pause', 207: 'play', 272: 'ok', 352: 'ok', 773: 'home'
};
var LOG_NAMES = {
  PREVIOUS: 'back', ENTER: 'ok', ADVANCE_SETTING: 'settings', INPUT_HUB: 'homehub',
  VOLUME_UP: 'volumeup', VOLUME_DOWN: 'volumedown', RAKUTEN: 'rakutentv',
  LIST: 'programlist', USP: 'movies'
};
var CLICK = /\blginput2\b.*?\bNL_(?:NON_LIST_)?BUTTON_CLICK\b.*"button_type"\s*:\s*"([A-Z0-9_]+)"/;
var SOURCE = /"remote_type"\s*:\s*"(LGE (?:MR[A-Z0-9._-]*|[MW]-RCU[^"]*|RCU|IR)|IR)"/i;

function object(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
function validCode(code) { return typeof code === 'number' && code % 1 === 0 && code > 0 && code < 256 && code !== 62 && code !== 63; }
function canonical(name) {
  var id = remotes.normalizeName(name);
  return /^MR[A-Z0-9._-]{0,40}$/.test(id) ? 'LGE ' + id : 'LGE RCU';
}

function clearPlace(positions, key) {
  delete positions[key];
  Object.keys(positions).forEach(function (slot) { if (positions[slot] === key) delete positions[slot]; });
}

function create(opts) {
  var file = path.join(opts.stateDir, 'remote-layout.json');
  var read = opts.read || fs.readFileSync;
  var write = opts.write || util.writeJsonAtomic;
  var later = opts.setTimeout || setTimeout, clear = opts.clearTimeout || clearTimeout;
  var stat = opts.stat || fs.statSync, readLines = opts.readLines || logs.readLines;
  var observeNative = opts.observeNative || buttons.observe;
  var messages = opts.messages || '/var/log/messages';
  var keys = Object.create(null), logNames = Object.create(null), extras = [], entry = null, waiting = false;
  Object.keys(BASIC).forEach(function (key) { logNames[key.toUpperCase()] = key; });
  opts.keys.forEach(function (def) {
    if (def.number || def.qtKey || def.key === 'multikeyhold') return;
    keys[def.key] = def;
    if (def.radioOnly) { extras.push(def.key); return; }
    [def.key.toUpperCase(), def.lg, def.log].forEach(function (name) {
      if (name) logNames[name.replace(/^(?:(?:RF|IR)_)?KEY_/, '')] = def.key;
    });
  });
  function place(key) {
    return typeof key === 'string' && ((keys[key] && !keys[key].radioOnly) || Object.prototype.hasOwnProperty.call(BASIC, key));
  }
  function slot(key) { return place(key) || (typeof key === 'string' && /^num[0-9]$/.test(key)); }
  function map(value, test, keyTest) {
    return object(value) && Object.keys(value).every(function (key) { return keyTest(key) && test(value[key]); });
  }
  function label(value) { return typeof value === 'string' && value.length <= 48 && !/[\x00-\x1f\x7f]/.test(value); }
  // STB Power needs LG's setup alert as well as a physical press.
  // A raw radio mapping would bypass the configured set-top box check.
  function canLearnRadio(key) { return key !== 'stb' && !!keys[key]; }
  function valid(value) {
    if (!(object(value) && typeof value.id === 'string' && /^[A-Z0-9._-]{1,48}$/.test(value.id) &&
      label(value.title) && Array.isArray(value.names) && value.names.length === 1 &&
      typeof value.names[0] === 'string' && canonical(value.names[0]) === value.names[0] &&
      typeof value.firmware === 'string' && /^[0-9.]{0,32}$/.test(value.firmware) &&
      map(value.radio, validCode, canLearnRadio) &&
      (value.pending === undefined || map(value.pending, function (v) { return v === true; }, function (k) { return keys[k] && value.radio[k]; })) &&
      map(value.positions, place, slot) &&
      map(value.labels, label, function (key) { return slot(key) || (extras.indexOf(key) !== -1 && value.radio[key]); }))) return false;
    var builtin = (remotes.find(value.names[0]) || {}).radio || {};
    return extras.every(function (key) {
      var code = value.radio[key];
      return !code || (!Object.keys(builtin).some(function (id) { return builtin[id] === code; }) &&
        !Object.keys(value.radio).some(function (id) { return id !== key && value.radio[id] === code; }));
    });
  }
  // Also the allow-list for the backup and the clipboard. Catalogue keys are evidence.
  function clean(value) {
    var measured = {};
    Object.keys(value.radio).concat(Object.keys(value.positions).map(function (key) { return value.positions[key]; }))
      .forEach(function (key) { if (keys[key]) measured[key] = 'measured'; });
    var result = { id: value.id, title: value.title, names: value.names, keys: measured, labels: value.labels,
      positions: value.positions, radio: value.radio, firmware: value.firmware, pending: {} };
    Object.keys(value.pending || {}).forEach(function (key) { if (value.radio[key]) result.pending[key] = true; });
    return result;
  }
  try {
    var saved = JSON.parse(read(file, 'utf8'));
    if (valid(saved)) entry = clean(saved);
  } catch (e) { /* No local entry yet. */ }

  function name() { return canonical(opts.name() || (entry && entry.names[0])); }
  function layout() { return entry && entry.names[0] === name() ? entry : null; }
  function firmware() {
    var value = opts.firmware();
    return typeof value === 'string' && /^[0-9.]{1,32}$/.test(value) ? value : '';
  }
  function radio() {
    var local = layout();
    if (!local || !local.firmware || local.firmware !== firmware()) return null;
    var active = {};
    Object.keys(local.radio).forEach(function (key) {
      if (!local.pending[key]) active[key] = local.radio[key];
    });
    return Object.keys(active).length ? { names: local.names, radio: active, firmware: local.firmware } : null;
  }
  function save(value) {
    if (value && value.pending) {
      Object.keys(value.pending).forEach(function (id) { if (!value.radio || !value.radio[id]) delete value.pending[id]; });
    }
    if (value !== null && !valid(value)) return { ok: false, error: 'invalid' };
    value = value && clean(value);
    try {
      // Which extra buttons lose their place, worked out before the file changes.
      var gone = [];
      if (opts.clearExtras && entry) {
        var sameRemote = value && value.names[0] === entry.names[0];
        gone = extras.filter(function (key) {
          return entry.radio[key] && (!sameRemote || value.radio[key] !== entry.radio[key]);
        });
      }
      write(file, value, 384, true);
      // Only a layout that was saved takes their actions with it.
      if (opts.clearExtras && entry) opts.clearExtras(gone);
    } catch (e) { return { ok: false, error: 'save' }; }
    entry = value;
    opts.changed();
    return { ok: true, layout: view() };
  }
  function view() {
    var local = layout();
    return local ? { labels: local.labels, positions: local.positions, learned: Object.keys(local.radio),
      pending: Object.keys(local.firmware === firmware() ? local.pending : local.radio) } : null;
  }
  function draft(model) {
    var local = entry && entry.names[0] === model ? entry : null;
    var catalog = remotes.find(model, opts.about().country);
    var value = local ? JSON.parse(JSON.stringify(local)) : { id: catalog ? catalog.id : remotes.normalizeName(model),
      title: catalog && catalog.title.length <= 48 ? catalog.title : model, names: [model], labels: {}, positions: {}, radio: {} };
    // A firmware change invalidates evidence, not assignments. Reactivate only
    // codes the owner has verified again, without forgetting the other slots.
    if (!local) value.pending = {};
    if (value.firmware !== firmware()) {
      value.firmware = firmware();
      Object.keys(value.radio).forEach(function (id) { value.pending[id] = true; });
    }
    return value;
  }
  function putAt(value, at, signal) {
    Object.keys(value.positions).forEach(function (slot) {
      if (value.positions[slot] === signal) delete value.positions[slot];
    });
    if (at === signal) delete value.positions[at];
    else value.positions[at] = signal;
    delete value.radio[at];
  }
  function edit(body) {
    var value = draft(name()), key = body.place;
    if (body.op === 'copy') {
      var tv = opts.about();
      return { ok: true, copy: { remote: clean(layout() || value), tv: { model: tv.model, webos: tv.webos, country: tv.country } } };
    }
    if (body.op === 'reset' && key === undefined) return save(null);
    if (entry && !layout()) return { ok: false, error: 'remote' };
    if (!slot(key) && !(extras.indexOf(key) !== -1 && value.radio[key])) return { ok: false, error: 'place' };
    if (body.op === 'place' && place(body.key) && slot(key)) {
      putAt(value, key, body.key);
      delete value.labels[key];
    }
    else if (body.op === 'rename' && label(body.label) && body.label.trim()) value.labels[key] = body.label.trim();
    else if (body.op === 'reset') {
      delete value.labels[key];
      clearPlace(value.positions, key);
      delete value.radio[key];
    } else return { ok: false, error: 'invalid' };
    return save(value);
  }

  function canLearnExtra() {
    if (!firmware() || (entry && !layout())) return false;
    return !opts.radioName || opts.radioName() === name();
  }
  function listen(key, reply, addExtra) {
    if (addExtra && key !== undefined) return reply({ ok: false, error: 'place' });
    if (key !== undefined && !slot(key)) return reply({ ok: false, error: 'place' });
    if (addExtra && !canLearnExtra()) return reply({ ok: false, error: 'unavailable' });
    if (waiting) { reply({ ok: false, error: 'busy' }); return; }
    waiting = true;
    var done = false, deadline, poll, settle, native, received, reportedModel, offset = 0, ino = null;
    try { var info = stat(messages); offset = info.size; ino = String(info.ino); } catch (e) {}
    var selected = name();
    function finish(answer) {
      if (done) return;
      done = true;
      waiting = false;
      clear(deadline); clear(poll); clear(settle);
      opts.observeHid(null);
      observeNative(null);
      if (answer) reply(answer);
    }
    function result() {
      if (native === NUMBER || (received && /^num[0-9]$/.test(received.key || ''))) return finish({ ok: true, number: true });
      var signal = native && native !== '?' ? native : !native && received && received.key;
      // webOS 11 offers the microphone as its AI key, unless the native key filter offers it as itself.
      if (signal === 'voice' && parseInt(opts.about().webos, 10) >= 11 && !(opts.nativeFilter && opts.nativeFilter())) signal = 'ai';
      // webOS also handles this press. Adding a radio action would run both.
      if (native === '?' || (signal === 'stb' && !opts.stbAvailable())) return finish({ ok: true, unsupported: true });
      if (key === undefined && (!addExtra || signal)) return finish({ ok: true, key: signal || undefined, unknown: !signal,
        title: keys[signal] ? keys[signal].title : BASIC[signal] });
      var model = (received && received.model) || reportedModel || selected;
      if (selected !== 'LGE RCU' && selected !== model) return finish({ ok: false, error: 'remote' });
      if (entry && entry.names[0] !== model) return finish({ ok: false, error: 'remote' });
      var value = draft(model);
      if (native && signal) {
        // Another key's place changes the drawing for both, so the person says yes first (op 'place').
        if (key !== signal) return finish({ ok: true, confirm: signal });
        putAt(value, key, signal);
        delete value.labels[key];
        return finish(save(value));
      }
      if (!received || received.brief || native) return finish({ ok: true, unknown: true });
      if (!validCode(received.code)) return finish({ ok: true, unknown: true });
      if (!value.firmware) return finish({ ok: false, error: 'firmware' });
      if (addExtra) {
        key = extras.filter(function (id) { return value.pending[id] && value.radio[id] === received.code; })[0] ||
          extras.filter(function (id) { return !value.radio[id]; })[0];
        if (!key) return finish({ ok: false, error: 'full' });
      }
      if (!canLearnRadio(key)) return finish({ ok: false, error: 'place' });
      Object.keys(value.radio).forEach(function (id) {
        if (id === key || value.radio[id] !== received.code) return;
        delete value.radio[id];
        if (extras.indexOf(id) !== -1) delete value.labels[id];
      });
      delete value.pending[key];
      value.radio[key] = received.code;
      if (!addExtra) delete value.labels[key]; // It named the button that was there before.
      clearPlace(value.positions, key);
      var savedLayout = save(value);
      finish(addExtra && savedLayout.ok ? { ok: true, layout: savedLayout.layout, key: key } : savedLayout);
    }
    function ready() {
      // The evdev event and lginput2 log may arrive on either side of the radio report.
      if (settle === undefined) settle = later(result, 280);
    }
    function fromLog() {
      var readout = readLines(messages, offset, ino, 32768, true);
      if (readout) {
        offset = readout.end;
        ino = readout.ino;
        readout.text.split('\n').some(function (line) {
          var match = CLICK.exec(line), source = match && SOURCE.exec(line);
          if (!source || (selected !== 'LGE RCU' && canonical(source[1]) !== 'LGE RCU' && canonical(source[1]) !== selected)) return false;
          var logName = match[1].replace(/^(?:(?:RF|IR)_)?KEY_/, '');
          if (!reportedModel) reportedModel = canonical(source[1]);
          var found = DIGIT.test(logName) ? NUMBER : logNames[logName] || LOG_NAMES[logName];
          if (native !== NUMBER) native = found || native || '?';
          ready();
          return native === NUMBER;
        });
      }
      if (!done) poll = later(fromLog, 60);
    }
    deadline = later(function () { finish({ ok: true }); }, 20000);
    poll = later(fromLog, 60);
    observeNative(function (code) {
      if (native === NUMBER) return;
      var digit = (code >= 2 && code <= 11) || (code >= 512 && code <= 521) ||
        [71, 72, 73, 75, 76, 77, 79, 80, 81, 82].indexOf(code) !== -1;
      var found = EVDEV[code] || buttons.BUTTON_CODES[code] || opts.evdevKey(code);
      native = digit || /^num[0-9]$/.test(found || '') ? NUMBER : native && native !== '?' ? native : place(found) ? found : '?';
      ready();
    });
    opts.observeHid(function (report) { if (!received) { received = report; ready(); } });
    return function () { finish(null); };
  }
  return { view: view, canLearnExtra: canLearnExtra, radio: radio, valid: valid, save: save, backup: function () { return entry; }, edit: edit, listen: listen };
}

/** @type {ReturnType<typeof create> | null} */
var feature = null;
module.exports = { create: create, init: function (opts) { feature = create(opts); }, feature: function () { return feature; } };
