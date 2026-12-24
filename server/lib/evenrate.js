/*
 * lib/evenrate.js - 60 frames a second behind a radio station ("radio60Hz")
 *
 * The TV keeps refreshing at the rate of the last video it played. After a
 * 50 Hz channel its pages are drawn 50 times a second, unevenly, as the web
 * engine makes 60. A silent, black 60 fps clip played first moves the TV to
 * 60, where it stays, through standby too. The clip takes the TV's one player,
 * so it comes before the station rather than under it.
 *
 * Off unless config.json has "radio60Hz": true. See "60 instead of 50" in
 * TV-RESEARCH.md.
 *
 * The same count gives the rate the Metrics tab shows (rate), on any setting.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var monotonicMs = require('./util').monotonicMs;

var FILE = '/proc/interrupts';
var SAMPLE_MS = 400;
// A reading is over at least this long, and starts again after a gap this long.
var READ_MS = 800, GAP_MS = 10000;
var USUAL = [24, 25, 30, 48, 50, 60, 72, 96, 100, 120, 144, 165];

var on = false;
var file = FILE;
var sampleMs = SAMPLE_MS;
var now = monotonicMs;
var was = null, hz = null;

// The refreshes of the layer pages are drawn on, counted since the TV started; null where the TV has no such count.
function count() {
  try {
    var line = /^\s*\d+:((?:\s+\d+)+)\s.*\bosd_irq\b/m.exec(fs.readFileSync(file, 'utf8'));
    return line ? line[1].trim().split(/\s+/).reduce(function (sum, n) { return sum + Number(n); }, 0) : null;
  } catch (e) { return null; }
}

// cb(true) while the TV refreshes at 50 or 100 Hz.
function low(cb) {
  var first = on ? count() : null, at = monotonicMs();
  if (first === null) return cb(false);
  setTimeout(function () {
    var last = count(), rate = last === null ? 0 : (last - first) * 1000 / (monotonicMs() - at);
    cb((rate > 90 && rate < 110) || (rate > 45 && rate < 55));
  }, sampleMs);
}

// How many times a second the screen is refreshed, since this was last asked; null where that is not known.
function rate() {
  var n = count(), at = now(), gone = was ? at - was.at : 0;
  if (n === null) return null;
  if (!was || gone > GAP_MS || n < was.n) {
    was = { n: n, at: at };
    hz = null;
  } else if (gone >= READ_MS) {
    hz = Math.round((n - was.n) * 1000 / gone) || null;
    // A count either way is the time the reading was taken, not the rate.
    USUAL.forEach(function (r) { if (hz !== null && Math.abs(hz - r) <= Math.max(1, r * 0.015)) hz = r; });
    was = { n: n, at: at };
  }
  return hz;
}

function init(opts) {
  on = opts.setting === true;
  file = opts.file || FILE;
  sampleMs = opts.sampleMs === undefined ? SAMPLE_MS : opts.sampleMs;
  now = opts.now || monotonicMs;
  was = hz = null;
}

module.exports = { init: init, low: low, rate: rate, on: function () { return on; } };
