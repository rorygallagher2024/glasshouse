/*
 * Messages on the TV: quiet hours for those Home Assistant sends, and a list
 * of the last ones (config.messages).
 * Strict ES5 for Node 0.10 on webOS 2.
 *
 * In quiet hours a message from Home Assistant is listed rather than shown,
 * unless it was sent as urgent (command/notify/urgent). Nothing else is held
 * back: Glasshouse's own warnings, such as a screen-time limit's, LG's, and the
 * questions and cameras Home Assistant shows, which have cards of their own.
 *
 * The TV's own messages and its apps' are listed only when asked for (tv), as
 * hearing of them takes a process that stays running.
 */
var path = require('path');
var util = require('./util');
var screentime = require('./screentime');

var MAX = 50;
var TEXT_MAX = 300;
var SAVE_MS = 5000;
// The same message again this soon is the same one: LG repeats a refusal at
// each key press, and one Home Assistant sent comes back from the TV.
var SAME_MS = 60000;
// Before this the TV's clock is not set yet, so a message has no time.
var CLOCK_FLOOR_MS = Date.UTC(2020, 0, 1);
var DEFAULTS = { quietStart: '', quietEnd: '', tv: false };
var VALID = {
  quietStart: screentime.VALID.bedtimeStart,
  quietEnd: screentime.VALID.bedtimeEnd,
  tv: function (v) { return typeof v === 'boolean'; }
};

var config = null;
/** @type {function(string, any, function(any): void): void} */
var luna = null;
/** @type {function(string, any, function(any): void): void} */
var control = function (a, v, cb) { cb({ ok: false }); };
/** @type {function(string): string} */
var appTitle = function (id) { return id; };
/** @type {any} */
var Subscription = null;
var ownSource = '';
var file = '';
var now = function () { return Date.now(); };
var items = [];
var saveTimer = null;
/** @type {any} */
var subscription = null;
// The messages from Home Assistant on their way to the screen: the TV reports
// one before it answers the call that sent it.
var sending = [];

function settings() {
  var c = (config && config.messages) || {}, out = {};
  for (var k in DEFAULTS) out[k] = VALID[k](c[k]) ? c[k] : DEFAULTS[k];
  return out;
}

// The settings with patch's in place of theirs, or an error naming the first that is not valid.
function validate(patch) {
  var value = settings();
  if (!patch || typeof patch !== 'object') return { value: value, error: 'no settings' };
  for (var k in patch) {
    if (!VALID.hasOwnProperty(k)) return { value: value, error: 'unknown setting: ' + k };
    if (!VALID[k](patch[k])) return { value: value, error: 'invalid ' + k };
    value[k] = patch[k];
  }
  return { value: value, error: null };
}

function usable(i) {
  return !!(i && typeof i === 'object' && typeof i.text === 'string' && (i.kind === 'ha' || i.kind === 'own' || i.kind === 'tv'));
}

function save() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  // Its owner's alone: a message can say who is at the door.
  try { util.writeJsonAtomic(file, items, 384 /* 0600 */, true); } catch (e) {
    console.error('messages: the list could not be saved: ' + e.message);
  }
}

function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(save, SAVE_MS);
  if (saveTimer.unref) saveTimer.unref();
}

/*
 * Lists a message. kind: 'ha' from Home Assistant, 'own' from Glasshouse, 'tv'
 * from the TV or the app source. held: not shown, as it was quiet hours.
 */
function add(kind, source, text, held) {
  var at = now();
  text = String(text || '').slice(0, TEXT_MAX);
  if (!text) return;
  items.unshift({ at: at >= CLOCK_FLOOR_MS ? at : null, kind: kind, source: source, text: text, held: !!held });
  if (items.length > MAX) items.length = MAX;
  saveSoon();
}

// The text without the icon named before it, as the TV shows it.
function plain(text) { return String(text).replace(/^:(@\/[^:]+|[a-z0-9_-]+):\s*/i, ''); }

// cb(true) in quiet hours, by the TV's own clock. A TV that does not say what
// time it is shows the message.
function quiet(cb) {
  var s = settings();
  if (!s.quietStart || !s.quietEnd || !luna) return cb(false);
  luna('com.webos.service.systemservice/time/getSystemTime', {}, function (r) {
    var t = r && r.localtime;
    if (!t || typeof t.hour !== 'number' || typeof t.minute !== 'number') return cb(false);
    var w = screentime.bedtime({ bedtimeStart: s.quietStart, bedtimeEnd: s.quietEnd }, (t.hour * 60 + t.minute) * 60000);
    cb(!!(w && w.inside));
  });
}

/*
 * A message from Home Assistant: its text, or { type, text } where the topic
 * named a type. Shown, or held back in quiet hours: cb({ ok, held }).
 */
function fromHomeAssistant(value, cb) {
  var typed = !!value && typeof value === 'object';
  var urgent = typed && value.type === 'urgent';
  var send = urgent ? { type: 'standard', text: value.text } : value;
  var text = typed ? plain(value.text) : String(value);
  var show = function () {
    sending.push(text);
    control('toast', send, function (r) {
      sending.splice(sending.indexOf(text), 1);
      if (r && r.ok) add('ha', '', text, false);
      cb(r);
    });
  };
  if (urgent) return show();
  quiet(function (yes) {
    if (!yes) return show();
    add('ha', '', text, true);
    cb({ ok: true, held: true });
  });
}

// A message the TV says it is showing.
function shown(m) {
  if (!m || typeof m.message !== 'string' || !m.message) return;
  var source = typeof m.sourceId === 'string' ? m.sourceId : '';
  var own = source === ownSource;
  for (var s = 0; own && s < sending.length; s++) if (sending[s].slice(0, 120) === m.message.slice(0, 120)) return;
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (it.at === null || it.held || now() - it.at > SAME_MS) break;
    if (it.text.slice(0, 120) !== m.message.slice(0, 120)) continue;
    if (own ? it.kind !== 'tv' : it.source === source) return;
  }
  add(own ? 'own' : 'tv', own ? '' : source, m.message, false);
}

// Listens to the TV's messages, or stops, as the setting says.
function apply() {
  var on = settings().tv;
  if (on && !subscription && Subscription) {
    subscription = new Subscription('com.webos.notification/getToastNotification', { subscribe: true },
      'com.webos.surfacemanager', { message: shown });
    subscription.start();
  } else if (!on && subscription) {
    subscription.stop();
    subscription = null;
  }
}

function status() {
  return {
    settings: settings(),
    items: items.map(function (i) {
      return { at: i.at, kind: i.kind, text: i.text, held: !!i.held, app: i.kind === 'tv' ? appTitle(i.source) || i.source : '' };
    })
  };
}

function clear() {
  items = [];
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  util.unlinkQuiet(file);
}

function init(opts) {
  stop();
  config = opts.config;
  luna = opts.luna;
  control = opts.control;
  appTitle = opts.appTitle || appTitle;
  Subscription = opts.Subscription || null;
  ownSource = opts.ownSource || '';
  file = path.join(opts.stateDir || '/var/lib/tvweb', 'messages.json');
  if (opts.now) now = opts.now;
  var kept = util.readJson(file, []);
  items = Array.isArray(kept) ? kept.filter(usable).slice(0, MAX) : [];
  apply();
}

function stop() {
  if (saveTimer) save();
  if (subscription) { subscription.stop(); subscription = null; }
}

module.exports = {
  VALID: VALID,
  init: init,
  stop: stop,
  apply: apply,
  validate: validate,
  settings: settings,
  fromHomeAssistant: fromHomeAssistant,
  status: status,
  clear: clear
};
