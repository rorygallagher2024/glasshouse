/*
 * lib/saversettings.js - the settings a screen saver declares in its
 * saver.json, which the Screensaver tab shows under it
 *
 * They are declared as a launcher's and an add-on's are (lib/settingfields).
 * Each option of the saver's choices can start them at values of its own. What
 * the owner changes is kept per saver and option, and follows the option's own
 * value in __TVWEB_CHOICE__ as &key=value. So a Glasshouse without this
 * module, which ignores the list, still runs the saver with its options.
 *
 * The values end up inside QML, so everything read here, from saver.json, a
 * request or the file on the TV, is held to what the setting takes.
 *
 * Strict ES5 for node 0.12 on webOS 4.
 */
var fs = require('fs');
var settingfields = require('./settingfields');
var writeJsonAtomic = require('./util').writeJsonAtomic;

var STORE_FILE = '/var/lib/tvweb/screensaver-settings.json';
// What can stand in the QML and between two &s as it is.
var SELECT_VALUE = /^[\w.-]+$/;

function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

// saver.json's settings, or null for none that can be shown. Free text is not
// among them, as it would be written into the QML.
function read(list) {
  var out = settingfields.fields(list).filter(function (f) {
    if (f.options) return f.options.every(function (o) { return SELECT_VALUE.test(o.value); });
    return f.type !== 'text';
  });
  return out.length ? out : null;
}

// The values of { key: value } that the settings take.
function allowed(fields, values) {
  var out = {};
  if (!isObject(values)) return out;
  fields.forEach(function (f) {
    if (has(values, f.key) && settingfields.value(f, values[f.key])) out[f.key] = values[f.key];
  });
  return out;
}

function optionOf(e, choice) {
  return e.choices.options.filter(function (o) { return o.id === choice; })[0] || { value: '', start: {} };
}

// The settings with the option's own values as their defaults.
function fieldsFor(e, choice) {
  return settingfields.merged(e.settings, optionOf(e, choice).start).map(function (f) {
    f.default = f.value;
    delete f.value;
    return f;
  });
}

function readStore() {
  try {
    var all = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    return isObject(all) ? all : {};
  } catch (e) { return {}; }
}

// What the owner changed for one option, leaving out what an updated saver no
// longer has or allows, and what is now the option's own.
function changed(e, choice, fields) {
  var saver = readStore()[e.id];
  var kept = isObject(saver) && has(saver, choice) ? allowed(fields, saver[choice]) : {};
  fields.forEach(function (f) { if (has(kept, f.key) && settingfields.same(kept[f.key], f.default)) delete kept[f.key]; });
  return kept;
}

// As the QML is given it: a toggle as 1 or 0, a multiselect with commas between
// its values, and a color without its #, which an option's own value cannot
// have either.
function written(v) {
  if (Array.isArray(v)) return v.join(',');
  return typeof v === 'boolean' ? (v ? '1' : '0') : String(v).replace('#', '');
}

// The option's value for the QML, with the owner's changes after it.
function choiceValue(e, choice) {
  var value = optionOf(e, choice).value;
  if (!e.settings) return value;
  var own = changed(e, choice, fieldsFor(e, choice));
  return [value].concat(Object.keys(own).map(function (key) { return key + '=' + written(own[key]); }))
    .filter(Boolean).join('&');
}

// For the dashboard: the settings with their values, and what the QML is
// given, for the saver's own preview page.
function describe(e, choice) {
  var fields = fieldsFor(e, choice);
  return { fields: settingfields.merged(fields, changed(e, choice, fields)), value: choiceValue(e, choice) };
}

/*
 * Keeps { key: value } for one option of a saver, null putting a setting back
 * to the option's own. Returns what was wrong, or ''.
 */
function save(e, choice, values) {
  if (!isObject(values)) return 'values must be an object';
  var fields = fieldsFor(e, choice), next = changed(e, choice, fields);
  for (var key in values) {
    if (!has(values, key)) continue;
    var f = fields.filter(function (x) { return x.key === key; })[0];
    if (!f) return e.id + ' has no setting named ' + key;
    if (values[key] === null || settingfields.same(values[key], f.default)) { delete next[key]; continue; }
    if (!settingfields.value(f, values[key])) return 'not a value ' + key + ' can have';
    next[key] = values[key];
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
  allowed: allowed,
  choiceValue: choiceValue,
  describe: describe,
  save: save
};
