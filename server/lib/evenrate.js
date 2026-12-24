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
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var monotonicMs = require('./util').monotonicMs;

var FILE = '/proc/interrupts';
var SAMPLE_MS = 400;

var on = false;
var file = FILE;
var sampleMs = SAMPLE_MS;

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

function init(opts) {
  on = opts.setting === true;
  file = opts.file || FILE;
  sampleMs = opts.sampleMs === undefined ? SAMPLE_MS : opts.sampleMs;
}

module.exports = { init: init, low: low, on: function () { return on; } };
