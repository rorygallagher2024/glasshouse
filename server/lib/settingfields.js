/**
 * lib/settingfields.js - settings a launcher, an add-on or a screen saver
 * declares, which the dashboard draws as a form: toggles, choices, lists to
 * tick, numbers, colors and short text, each with a label in English and any
 * other languages.
 *
 * fields(list) checks what was declared and keeps what can be drawn; value(f,
 * v) says whether v is a value field f takes, and same(a, b) whether two
 * values are one.
 *
 * Strict ES5: runs on node 0.12.
 */

var MAX_SETTINGS = 30;
var MAX_OPTIONS = 64;
var MAX_UNIT = 8;
var MAX_SETTING_TEXT = 500;
var SETTING_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
var SETTING_TYPES = { toggle: true, select: true, multiselect: true, number: true, color: true, text: true };
var COLOR = /^#[0-9a-f]{6}$/;
var LANG_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;

// "Text" or { en: "Text", fr: "Texte" }: English needed, each language cut to max.
function text(v, max, needed) {
  if (typeof v === 'string') v = { en: v };
  if (!v || typeof v !== 'object' || Array.isArray(v)) return needed ? null : undefined;
  var out = {};
  Object.keys(v).forEach(function (lang) {
    var t = typeof v[lang] === 'string' ? v[lang].replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
    if (t && LANG_CODE.test(lang)) out[lang] = t;
  });
  if (!out.en) return needed ? null : undefined;
  return out;
}

function hasOption(options, v) {
  return options.some(function (o) { return o.value === v; });
}

// The options of a select or a multiselect that can be shown, each value once.
function optionList(list) {
  var out = [];
  if (!Array.isArray(list)) return out;
  list.forEach(function (o) {
    if (out.length >= MAX_OPTIONS || !o || typeof o !== 'object') return;
    if (typeof o.value !== 'string' || !o.value || o.value.length > 100 || hasOption(out, o.value)) return;
    var label = text(o.label === undefined ? o.value : o.label, 80, true);
    if (label) out.push({ value: o.value, label: label });
  });
  return out;
}

// Whether v is a list of the options' values, each once at most.
function ticked(options, v) {
  return Array.isArray(v) && v.every(function (x, i) { return hasOption(options, x) && v.indexOf(x) === i; });
}

// One declared setting, checked, or null to leave it out.
function field(raw, seen) {
  if (!raw || typeof raw !== 'object' || !SETTING_TYPES[raw.type]) return null;
  if (typeof raw.key !== 'string' || !SETTING_KEY.test(raw.key) || seen[raw.key]) return null;
  var label = text(raw.label, 80, true);
  if (!label) return null;
  var f = { key: raw.key, type: raw.type, label: label };
  var help = text(raw.help, 300, false);
  if (help) f.help = help;
  var group = text(raw.group, 80, false);
  if (group) f.group = group;
  if (raw.type === 'toggle') {
    f.default = raw.default === true;
  } else if (raw.type === 'select') {
    f.options = optionList(raw.options);
    if (!f.options.length) return null;
    f.default = hasOption(f.options, raw.default) ? raw.default : f.options[0].value;
  } else if (raw.type === 'multiselect') {
    f.options = optionList(raw.options);
    if (!f.options.length) return null;
    f.default = ticked(f.options, raw.default) ? raw.default : [];
  } else if (raw.type === 'number') {
    var num = function (v) { return typeof v === 'number' && isFinite(v) ? v : null; };
    var min = num(raw.min), max = num(raw.max), step = num(raw.step);
    if (min !== null && max !== null && min > max) return null;
    if (min !== null) f.min = min;
    if (max !== null) f.max = max;
    if (step !== null && step > 0) f.step = step;
    // Without both ends it stays a box to type in.
    if (raw.slider === true && min !== null && max !== null) {
      if (!f.step) f.step = 1;
      if (max - min >= f.step) f.slider = true;
    }
    if (typeof raw.unit === 'string' && raw.unit && raw.unit.length <= MAX_UNIT) f.unit = raw.unit;
    var d = num(raw.default);
    if (d === null) d = min !== null ? min : 0;
    if (min !== null && d < min) d = min;
    if (max !== null && d > max) d = max;
    f.default = d;
  } else if (raw.type === 'color') {
    var color = typeof raw.default === 'string' ? raw.default.toLowerCase() : '';
    f.default = COLOR.test(color) ? color : '#ffffff';
  } else {
    var maxLength = typeof raw.maxLength === 'number' && raw.maxLength >= 1 ? Math.min(Math.floor(raw.maxLength), MAX_SETTING_TEXT) : 200;
    f.maxLength = maxLength;
    var placeholder = text(raw.placeholder, 120, false);
    if (placeholder) f.placeholder = placeholder;
    f.default = typeof raw.default === 'string' && raw.default.length <= maxLength ? raw.default : '';
  }
  seen[raw.key] = true;
  return f;
}

// A declared list, checked: [] for none or anything that is not a list.
function fields(list) {
  var out = [], seen = {};
  if (!Array.isArray(list)) return out;
  list.forEach(function (raw) {
    if (out.length >= MAX_SETTINGS) return;
    var f = field(raw, seen);
    if (f) out.push(f);
  });
  return out;
}

// Whether v is a value field f takes.
function value(f, v) {
  if (f.type === 'toggle') return typeof v === 'boolean';
  if (f.type === 'select') return hasOption(f.options, v);
  if (f.type === 'multiselect') return ticked(f.options, v);
  if (f.type === 'color') return typeof v === 'string' && COLOR.test(v);
  if (f.type === 'number') {
    if (typeof v !== 'number' || !isFinite(v)) return false;
    if ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) return false;
    // Steps counted from min (or 0), allowing for binary fractions such as 0.1.
    if (f.step) {
      var n = (v - (f.min || 0)) / f.step;
      if (Math.abs(n - Math.round(n)) > 1e-9) return false;
    }
    return true;
  }
  return typeof v === 'string' && v.length <= f.maxLength && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
}

// Whether two values a field takes are the same: a multiselect's in any order.
function same(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && a.every(function (x) { return b.indexOf(x) !== -1; });
}

// Each field's saved value where it is one the field takes, else its default.
function merged(list, saved) {
  saved = saved && typeof saved === 'object' ? saved : {};
  return list.map(function (f) {
    var copy = {};
    for (var k in f) if (Object.prototype.hasOwnProperty.call(f, k)) copy[k] = f[k];
    copy.value = Object.prototype.hasOwnProperty.call(saved, f.key) && value(f, saved[f.key]) ? saved[f.key] : f.default;
    return copy;
  });
}

module.exports = {
  text: text,
  field: field,
  fields: fields,
  value: value,
  same: same,
  merged: merged,
  LANG_CODE: LANG_CODE
};
