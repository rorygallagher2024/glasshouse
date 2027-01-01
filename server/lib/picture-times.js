/*
 * lib/picture-times.js - picture profiles used at a time of day.
 *
 * A saved picture (saved-pictures.js) can have a time, and from then until
 * another's time it is the one that is due, for its own dynamic range. LG
 * keeps the picture apart for each input, so it is used on each input once, as
 * that input comes on screen.
 *
 * It is used only where the picture on screen is a saved one. Anything else is
 * a picture its owner has saved nowhere, and writing over it would lose it. One
 * chosen by hand stays until the next time comes.
 *
 * Strict ES5: runs on node 0.10.
 */

var CHECK_MS = 60000;
// After a change of app, input or picture, for the TV to have settled.
var SETTLE_MS = 3000;
// Before this the TV's clock is not set yet.
var CLOCK_FLOOR_MS = Date.UTC(2020, 0, 1);
var TRIES = 3;

/** @type {any} */
var luna = null;
/** @type {any} */
var saved = null;
/** @type {any} */
var liveState = null;
var now = function () { return Date.now(); };
var settle = null;
var timer = null;
var busy = false;
var listening = false;
// How often the due picture could not be used on an input, by input and range.
var failed = {};

function minuteOf(clock) {
  var m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// US Naval Observatory solar coordinates, refined at the estimated crossing.
// Longitude is positive east. Use UTC, independent of the process timezone.
var DAY = 86400000;
var J2000 = Date.UTC(2000, 0, 1, 12);
function solarTime(rule, midnight) {
  var rad = Math.PI / 180, lat = rule.latitude * rad;
  var noon = 720 - 4 * rule.longitude;
  var minutes = noon;
  for (var pass = 0; pass < 2; pass++) {
    var days = (midnight - J2000) / DAY + minutes / 1440;
    var anomaly = (357.529 + 0.98560028 * days) * rad;
    var mean = (280.459 + 0.98564736 * days) % 360;
    var lon = (mean + 1.915 * Math.sin(anomaly) + 0.020 * Math.sin(2 * anomaly)) * rad;
    var tilt = (23.439 - 0.00000036 * days) * rad;
    var ra = Math.atan2(Math.cos(tilt) * Math.sin(lon), Math.cos(lon)) / rad;
    var dec = Math.asin(Math.sin(tilt) * Math.sin(lon));
    // Wrap the difference at the equinox, where atan2 can change by 360 degrees.
    var eq = 4 * ((mean - ra + 540) % 360 - 180);
    var angle = Math.acos((Math.cos(90.833 * rad) - Math.sin(lat) * Math.sin(dec)) /
      (Math.cos(lat) * Math.cos(dec))) / rad;
    if (!isFinite(angle)) return null; // No crossing during polar day or night.
    minutes = noon - eq + (rule.event === 'sunrise' ? -4 : 4) * angle;
  }
  return midnight + Math.round(minutes + rule.offset) * 60000;
}

function lastStart(rule, minute, at) {
  if (!rule || typeof rule === 'string') {
    var m = minuteOf(rule);
    return m === null ? null : Math.floor(at / 60000) * 60000 - ((minute - m + 1440) % 1440) * 60000;
  }
  // An event can cross UTC midnight at either end of the date line.
  // Search backwards, allowing for the offset and yesterday's late event.
  var midnight = Math.floor(at / DAY) * DAY;
  for (var i = 1; i >= -2; i--) {
    var start = solarTime(rule, midnight + i * DAY);
    if (start !== null && start <= at) return start;
  }
  return null;
}

// When a sunrise or sunset next comes after at, or null while there is none.
function next(rule, at) {
  var midnight = Math.floor(at / DAY) * DAY;
  for (var i = -1; i <= 2; i++) {
    var start = solarTime(rule, midnight + i * DAY);
    if (start !== null && start > at) return start;
  }
  return null;
}

// A new schedule never catches up an event from before it was set.
function due(pictures, range, minute, at) {
  /** @type {any} */
  var best = null;
  pictures.forEach(function (p) {
    if ((p.range || null) !== range) return;
    var start = lastStart(p.at, minute, at);
    if (start !== null && (!best || start > best.start)) best = { picture: p, start: start };
  });
  return best && best.start >= (best.picture.atSet || 0) ? best : null;
}

function systemOn() {
  var power = liveState && liveState.state.snapshot().power;
  return !power || power.systemOn !== false;
}

function check() {
  if (busy || !systemOn() || now() < CLOCK_FLOOR_MS) return;
  var pictures = saved.timed();
  if (!pictures.length) return;
  busy = true;
  var done = function () { busy = false; };
  luna('com.webos.service.systemservice/time/getSystemTime', {}, function (r) {
    var t = r && r.localtime;
    if (!t || typeof t.hour !== 'number' || typeof t.minute !== 'number') return done();
    saved.screen(function (on) {
      // on.id: the saved picture on screen, or null for one saved nowhere.
      if (!on || on.id === null) return done();
      var d = due(pictures, on.range, t.hour * 60 + t.minute, now());
      if (!d || d.start <= on.handled) return done();
      if (on.id === d.picture.id) { saved.handled(on.input, on.range, now()); return done(); }
      saved.apply(d.picture.id, function (res) {
        var slot = on.input + '/' + on.range;
        if (res && res.ok) {
          failed[slot] = 0;
          console.log('picture-times: ' + d.picture.called + ' is in use, as its time is ' + (d.picture.at.event || d.picture.at));
          return done();
        }
        console.error('picture-times: ' + d.picture.called + ' could not be used: ' + ((res && res.error) || 'no answer'));
        failed[slot] = (failed[slot] || 0) + 1;
        if (failed[slot] >= TRIES) { failed[slot] = 0; saved.handled(on.input, on.range, now()); }
        done();
      });
    });
  });
}

function soon() {
  if (settle || !saved.timed().length) return;
  settle = setTimeout(function () { settle = null; check(); }, SETTLE_MS);
  if (settle.unref) settle.unref();
}

function init(opts) {
  stop();
  luna = opts.luna;
  saved = opts.saved;
  liveState = opts.liveState || null;
  if (opts.now) now = opts.now;
  failed = {};
  busy = false;
}

function start() {
  if (timer) return;
  timer = setInterval(check, CHECK_MS);
  if (timer.unref) timer.unref();
  if (!liveState || listening) return;
  listening = true;
  liveState.state.onChange(function (ev) {
    if (!timer) return;
    if (ev.group === 'picture' || (ev.group === 'application' && ev.key === 'app') || (ev.group === 'power' && ev.key === 'systemOn')) soon();
  });
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
  if (settle) { clearTimeout(settle); settle = null; }
}

module.exports = {
  init: init,
  start: start,
  stop: stop,
  check: check,
  due: due,
  next: next
};
