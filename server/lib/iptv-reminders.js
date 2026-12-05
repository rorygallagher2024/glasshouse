/*
 * lib/iptv-reminders.js - reminders for Internet TV programmes to come.
 *
 * The owner asks, from Home's guide or search, to be told when a programme
 * starts. A minute before it does, fire(reminder) is called (lib/iptv hands
 * it on to the TV: a question with Watch, lib/ask). Kept in reminders.json
 * beside Internet TV's settings, so they last over a restart; one whose
 * programme ended while the TV was off goes unsaid.
 *
 * Strict ES5: the server runs under node 0.12 on the TV.
 */
var fs = require('fs');

var LEAD_MS = 60000;
var CHECK_MS = 15000;
var MAX = 50;
var TITLE_MAX = 120;
var ID_RE = /^p[0-9a-f]{6,12}:[a-z][0-9a-z]{1,24}$/;

var file = null;
var nowMs = Date.now;
/** @type {function(Object): void} */
var fireFn = function () {};
var list = [];
var timer = null, started = false;

function init(opts) {
  opts = opts || {};
  file = opts.file || null;
  if (opts.nowMs) nowMs = opts.nowMs;
  if (opts.fire) fireFn = opts.fire;
  list = load();
}

function valid(r) {
  return r && typeof r.id === 'string' && ID_RE.test(r.id) && typeof r.start === 'number' && typeof r.end === 'number' &&
    r.end > r.start && typeof r.title === 'string';
}

function load() {
  if (!file) return [];
  try {
    var raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.prototype.toString.call(raw) === '[object Array]' ? raw.filter(valid).slice(0, MAX) : [];
  } catch (e) { return []; }
}

function save() {
  if (!file) return;
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify(list), { encoding: 'utf8', mode: 384 });
    fs.renameSync(file + '.tmp', file);
  } catch (e) { console.error('iptv: could not save the reminders: ' + e.message); }
}

function same(a, b) { return a.id === b.id && a.start === b.start; }

/*
 * { id: 'pl:key', start, end, title, on }: on false takes it away. Only a
 * programme still to start; 50 at most.
 */
function set(body) {
  var r = body && { id: String(body.id || ''), start: Number(body.start), end: Number(body.end),
    title: String(body.title || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, TITLE_MAX) };
  if (!valid(r) || !(r.start > 0)) return { ok: false, error: 'reminder' };
  var had = list.some(function (x) { return same(x, r); });
  if (body.on === false) {
    if (had) { list = list.filter(function (x) { return !same(x, r); }); save(); arm(); }
    return { ok: true, reminders: all() };
  }
  if (r.start <= nowMs()) return { ok: false, error: 'started' };
  if (!had) {
    if (list.length >= MAX) return { ok: false, error: 'full', max: MAX };
    list.push(r);
    list.sort(function (a, b) { return a.start - b.start; });
    save();
  }
  arm();
  return { ok: true, reminders: all() };
}

function all() {
  return list.map(function (r) { return { id: r.id, start: r.start, end: r.end, title: r.title }; });
}

/*
 * Each one due is said once and taken off; one whose programme has ended,
 * the TV having been off, is taken off unsaid.
 */
function check() {
  var t = nowMs(), due = [], keep = [];
  list.forEach(function (r) {
    if (r.end <= t) return;
    if (r.start - LEAD_MS <= t) due.push(r);
    else keep.push(r);
  });
  if (keep.length === list.length) return;
  list = keep;
  save();
  arm();
  due.forEach(function (r) {
    try { fireFn(r); } catch (e) { console.error('iptv: reminder: ' + e.message); }
  });
}

/*
 * The check runs only while a reminder is waiting: a TV with none, as most
 * are, has no timer for them.
 */
function arm() {
  if (started && list.length && !timer) {
    timer = setInterval(check, CHECK_MS);
    if (timer.unref) timer.unref();
  } else if ((!started || !list.length) && timer) {
    clearInterval(timer);
    timer = null;
  }
}

function start() {
  stop();
  started = true;
  check();
  arm();
}

function stop() {
  started = false;
  arm();
}

module.exports = {
  LEAD_MS: LEAD_MS,
  init: init,
  set: set,
  all: all,
  check: check,
  armed: function () { return !!timer; },
  start: start,
  stop: stop
};
