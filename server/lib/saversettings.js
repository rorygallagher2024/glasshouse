/*
 * lib/saversettings.js - the settings a screen saver declares in its
 * saver.json, which the Screensaver tab shows under it
 *
 * Each option of the saver's choices gives the settings their starting values.
 * What the owner changes is kept per saver and option, and follows the
 * option's own value in __TVWEB_CHOICE__ as &id=value. So a Glasshouse without
 * this module, which ignores the list, still runs the saver with its options.
 *
 * The values end up inside QML, so everything read here, from saver.json, a
 * request or the file on the TV, is held to the setting's own list or limits.
 *
 * Strict ES5 for node 0.12 on webOS 4.
 */
var fs = require('fs');
var say = require('./say');
var writeJsonAtomic = require('./util').writeJsonAtomic;

var STORE_FILE = '/var/lib/tvweb/screensaver-settings.json';
var SETTING_ID = /^[a-z][a-z0-9]{0,15}$/;
var LIST_VALUE = /^[\w.-]{1,32}$/;
var COLOR = /^[0-9a-f]{6}$/;
var MAX_SETTINGS = 24;
var MAX_LIST = 64;
var MAX_UNIT = 8;
// A slider's numbers, kept to what String() writes without an exponent.
var MAX_NUMBER = 100000;
var MIN_STEP = 0.01;

function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

// A slider's value on one of its steps, without 0.30000000000000004.
function onStep(s, v) {
  return Number((s.min + Math.round((v - s.min) / s.step) * s.step).toFixed(2));
}

// The value as this setting keeps it, or null where it cannot have it.
function cleanValue(s, v) {
  if (s.type === 'switch') return typeof v === 'boolean' ? v : null;
  if (s.type === 'color') return typeof v === 'string' && COLOR.test(v) ? v : null;
  if (s.type === 'list') {
    return s.options.some(function (o) { return o.value === v; }) ? v : null;
  }
  if (typeof v !== 'number' || !isFinite(v) || v < s.min || v > s.max) return null;
  return Math.min(s.max, onStep(s, v));
}

function readRange(m, s) {
  var step = m.step === undefined ? 1 : m.step;
  function number(v) { return typeof v === 'number' && Math.abs(v) <= MAX_NUMBER; }
  if (!number(m.min) || !number(m.max) || !number(step) || step < MIN_STEP || m.max - m.min < step) return false;
  if (m.unit !== undefined && (typeof m.unit !== 'string' || m.unit.length > MAX_UNIT)) return false;
  s.min = m.min;
  s.max = m.max;
  s.step = step;
  s.unit = m.unit || '';
  return true;
}

function readList(m, s, key, text) {
  if (!Array.isArray(m.options) || !m.options.length || m.options.length > MAX_LIST) return false;
  var seen = {};
  s.options = [];
  for (var i = 0; i < m.options.length; i++) {
    var o = m.options[i], name = isObject(o) && text(o.name);
    if (!name || typeof o.value !== 'string' || !LIST_VALUE.test(o.value) || has(seen, o.value)) return false;
    seen[o.value] = true;
    s.options.push({ value: o.value, label: say.define(key + '.' + o.value, name.en, name) });
  }
  return true;
}

/*
 * saver.json's settings as a list, or null where one of them is wrong.
 * text: screensavers.js's reader of a name, a string or a map by language.
 */
function read(list, saverId, text) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_SETTINGS) return null;
  var out = [], seen = {};
  for (var i = 0; i < list.length; i++) {
    var m = list[i], name = isObject(m) && text(m.name);
    if (!name || typeof m.id !== 'string' || !SETTING_ID.test(m.id) || has(seen, m.id)) return null;
    seen[m.id] = true;
    var key = 'saver.' + saverId + '.setting.' + m.id;
    var s = { id: m.id, type: m.type, label: say.define(key, name.en, name) };
    if (m.group !== undefined) {
      var group = text(m.group);
      if (!group) return null;
      s.group = say.define('saver.' + saverId + '.settings.' + group.en.toLowerCase().replace(/[^a-z0-9]+/g, '-'), group.en, group);
    }
    if (m.type === 'range') { if (!readRange(m, s)) return null; }
    else if (m.type === 'list') { if (!readList(m, s, key, text)) return null; }
    else if (m.type !== 'switch' && m.type !== 'color') return null;
    s.def = cleanValue(s, m['default']);
    if (s.def === null) return null;
    out.push(s);
  }
  return out;
}

// An option's starting values, checked: { id: value }, or null.
function readStart(settings, start) {
  var out = {};
  if (start === undefined) return out;
  if (!isObject(start)) return null;
  for (var id in start) {
    if (!has(start, id)) continue;
    var s = settings.filter(function (x) { return x.id === id; })[0];
    var v = s ? cleanValue(s, start[id]) : null;
    if (v === null) return null;
    out[id] = v;
  }
  return out;
}

function optionStart(e, choice) {
  var o = e.choices.options.filter(function (x) { return x.id === choice; })[0];
  return (o && o.start) || {};
}

function optionValue(e, choice) {
  var o = e.choices.options.filter(function (x) { return x.id === choice; })[0];
  return o ? o.value : '';
}

function startValue(e, choice, s) {
  var start = optionStart(e, choice);
  return has(start, s.id) ? start[s.id] : s.def;
}

function readStore() {
  try {
    var all = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    return isObject(all) ? all : {};
  } catch (e) { return {}; }
}

// What the owner changed for one option, leaving out what an updated saver no
// longer has or allows, and what is now the option's own.
function changed(e, choice) {
  var saver = readStore()[e.id];
  var kept = isObject(saver) && has(saver, choice) && isObject(saver[choice]) ? saver[choice] : {};
  var out = {};
  e.settings.forEach(function (s) {
    if (!has(kept, s.id)) return;
    var v = cleanValue(s, kept[s.id]);
    if (v !== null && v !== startValue(e, choice, s)) out[s.id] = v;
  });
  return out;
}

// The option's value for the QML, with the owner's changes after it.
function choiceValue(e, choice, value) {
  if (!e.settings) return value;
  var own = changed(e, choice);
  return [value].concat(Object.keys(own).map(function (id) {
    var v = own[id];
    return id + '=' + (typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  })).filter(Boolean).join('&');
}

// For the dashboard: the settings with their values, under their headings, and
// what the QML is given, for the saver's own preview page.
function describe(e, choice) {
  var own = changed(e, choice), groups = [];
  e.settings.forEach(function (s) {
    var group = groups.filter(function (g) { return g.label === s.group; })[0];
    if (!group) groups.push(group = { label: s.group, items: [] });
    group.items.push({
      id: s.id, type: s.type, label: s.label, options: s.options,
      min: s.min, max: s.max, step: s.step, unit: s.unit,
      value: has(own, s.id) ? own[s.id] : startValue(e, choice, s)
    });
  });
  return { groups: groups, changed: Object.keys(own).length > 0, value: choiceValue(e, choice, optionValue(e, choice)) };
}

/*
 * Keeps the values given, { id: value }, for one option of a saver; null in
 * their place puts the option's own back. Returns what was wrong, or ''.
 */
function save(e, choice, values) {
  var next = {};
  if (values !== null) {
    if (!isObject(values)) return 'values must be an object, or null';
    next = changed(e, choice);
    for (var id in values) {
      if (!has(values, id)) continue;
      var s = e.settings.filter(function (x) { return x.id === id; })[0];
      if (!s) return e.id + ' has no setting named ' + id;
      var v = cleanValue(s, values[id]);
      if (v === null) return 'not a value ' + id + ' can have';
      if (v === startValue(e, choice, s)) delete next[id];
      else next[id] = v;
    }
  }
  var all = readStore();
  var saver = isObject(all[e.id]) ? all[e.id] : {};
  if (Object.keys(next).length) saver[choice] = next;
  else delete saver[choice];
  if (Object.keys(saver).length) all[e.id] = saver;
  else delete all[e.id];
  try { writeJsonAtomic(STORE_FILE, all); }
  catch (err) { return 'could not save the settings: ' + err.message; }
  return '';
}

module.exports = {
  read: read,
  readStart: readStart,
  choiceValue: choiceValue,
  describe: describe,
  save: save
};
