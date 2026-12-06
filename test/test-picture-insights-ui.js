var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

if (parseInt(process.versions.node.split('.')[0], 10) < 8) {
  console.log('Picture insights UI tests skipped: modern dashboard JavaScript needs Node 8+.');
  process.exit(0);
}

var pictureJs = fs.readFileSync(path.join(__dirname, '../server/assets/ui/picture.js'), 'utf8');

function makeEl() {
  return {
    innerHTML: '',
    textContent: '',
    hidden: false,
    open: false,
    disabled: false,
    dataset: {},
    querySelectorAll: function () { return []; },
    querySelector: function () { return null; }
  };
}

var els = {};
function getEl(id) {
  if (!els[id]) els[id] = makeEl();
  return els[id];
}

var ctx = {
  q: getEl,
  t: function (key, en, vars) {
    var s = en;
    if (vars) Object.keys(vars).forEach(function (k) { s = s.replace('{' + k + '}', vars[k]); });
    return s;
  },
  esc: function (s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  },
  sentence: function (s) { return s; },
  api: function (u) { return u; },
  activeTab: 'picture',
  lgsControl: function (r) { return '<select data-lgs="' + r.id + '"></select>'; },
  lgsRow: function (r) { return '<div class="prot-row">' + r.title + '</div>'; },
  lgsInactive: function () { return ''; },
  document: { activeElement: null },
  setTimeout: setTimeout,
  clearTimeout: clearTimeout
};
vm.runInNewContext(pictureJs, ctx, { filename: 'picture.js' });

// Sample rows matching vivid HDR/SDR with a Full-vs-Limited mismatch
var sampleRows = [
  { id: 'pictureMode', section: 'picture', group: 'mode', type: 'choice', title: 'Picture mode', value: 'vivid', choices: [{ value: 'vivid', label: 'Vivid' }] },
  { id: 'backlight', section: 'picture', group: 'brightness', type: 'number', title: 'Panel brightness', value: 100 },
  { id: 'dynamicContrast', section: 'picture', group: 'brightness', type: 'choice', title: 'Auto dynamic contrast', value: 'high', choices: [{ value: 'high', label: 'High' }] },
  { id: 'blackLevel', section: 'picture', group: 'brightness', type: 'choice', title: 'Video range', value: 'low', choices: [{ value: 'low', label: 'Limited' }, { value: 'high', label: 'Full' }] },
  { id: 'color', section: 'picture', group: 'colour', type: 'number', title: 'Colour depth', value: 70 },
  { id: 'sharpness', section: 'picture', group: 'clarity', type: 'number', title: 'Sharpness', value: 30 },
  { id: 'noiseReduction', section: 'picture', group: 'clarity', type: 'choice', title: 'Noise reduction', value: 'medium', choices: [{ value: 'medium', label: 'Medium' }] },
  { id: 'truMotionMode', section: 'picture', group: 'motion', type: 'choice', title: 'TruMotion', value: 'smooth', choices: [{ value: 'smooth', label: 'Smooth' }] }
];

var sampleLive = {
  signal: { width: 3840, height: 2160, refreshHz: 60, bitDepth: 10, colorSpace: 'RGB', quantization: 'full', maxCll: 1000, deviceName: 'Apple TV' },
  scaling: { sourceW: 3840, sourceH: 2160, outW: 3840, outH: 2160, cropped: false, native1to1: true },
  latency: { lowDelay: false, hdmi444: true },
  engine: { memc: { type: 3, blur: 7, judder: 7 }, panelHz: 120 }
};

ctx.renderPicture({
  ok: true, available: true, writable: true,
  dimension: { input: 'hdmi2', pictureMode: 'vivid', dynamicRange: 'hdr' },
  inputs: { hdmi2: 'Apple TV' },
  rows: sampleRows,
  live: sampleLive
}, false);

// Stage 1 assertions: 3 factual pills (no Accuracy guess), range mismatch alert, and 3 summary cards
assert.strictEqual(els['pic-fp'].hidden, false);
assert.strictEqual(els['pic-fp'].innerHTML.indexOf('Accuracy'), -1, 'guessed Accuracy pill is removed');
assert.ok(els['pic-fp'].innerHTML.indexOf('High luminance') !== -1);
assert.ok(els['pic-fp'].innerHTML.indexOf('Interpolated') !== -1);
assert.ok(els['pic-fp'].innerHTML.indexOf('Extra buffering') !== -1);
assert.ok(els['pic-fp'].innerHTML.indexOf('Range mismatch') !== -1, 'flags Full RGB sent into Limited Video range');

assert.strictEqual(els['pic-insights'].hidden, false);
assert.ok(els['pic-path'].innerHTML.indexOf('3840×2160 · 60 Hz') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('1:1 Native') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('MEMC blur 7, judder 7') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('Buffered path') !== -1);

// Stage 2 assertions: 5 stages, interactive click opens detail and toggles shut on second click
assert.strictEqual(els['pic-pipeline'].hidden, false);
assert.strictEqual(els['pic-pipeline'].innerHTML.indexOf('pic-stage-detail'), -1, 'detail is collapsed initially');
ctx.selectPictureStage('motion');
assert.ok(els['pic-pipeline'].innerHTML.indexOf('pic-stage-detail') !== -1, 'clicking Motion opens explainer');
assert.ok(els['pic-pipeline'].innerHTML.indexOf('synthesizes extra intermediate frames') !== -1);
ctx.selectPictureStage('motion');
assert.strictEqual(els['pic-pipeline'].innerHTML.indexOf('pic-stage-detail'), -1, 'clicking again collapses explainer');

// Stage 3 removed: Hardware engine fold never renders
assert.strictEqual(els['pic-groups'].innerHTML.indexOf('data-fold="engine"'), -1, 'Hardware engine fold removed');

// Plain-English Fast path when no buffering filters active
ctx.renderPicture({
  ok: true, available: true, writable: false,
  dimension: { input: 'hdmi2', pictureMode: 'game', dynamicRange: 'sdr' },
  inputs: { hdmi2: 'Console' },
  rows: [{ id: 'pictureMode', section: 'picture', group: 'mode', type: 'choice', title: 'Picture mode', value: 'game', choices: [{ value: 'game', label: 'Game' }] }],
  live: null
}, false);
assert.ok(els['pic-path'].innerHTML.indexOf('Fast path') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('No frame-buffering filters are switched on.') !== -1);
assert.strictEqual(els['pic-path'].innerHTML.indexOf('PQE'), -1, 'avoids PQE silicon jargon');

// Leftover TruMotion sliders while truMotionMode is off + inactive greyed-out NR stay clean
ctx.renderPicture({
  ok: true, available: true, writable: true,
  dimension: { input: 'hdmi2', pictureMode: 'dolbyHdrCinema', dynamicRange: 'dolbyHdr' },
  inputs: { hdmi2: 'Apple TV' },
  rows: [
    { id: 'pictureMode', section: 'picture', group: 'mode', type: 'choice', title: 'Picture mode', value: 'dolbyHdrCinema', choices: [{ value: 'dolbyHdrCinema', label: 'Dolby Vision Cinema' }] },
    { id: 'truMotionMode', section: 'picture', group: 'motion', type: 'choice', title: 'TruMotion', value: 'off', choices: [{ value: 'off', label: 'Off' }, { value: 'smooth', label: 'Smooth' }] },
    { id: 'truMotionJudder', section: 'picture', group: 'motion', type: 'number', title: 'Judder', value: 8 },
    { id: 'truMotionBlur', section: 'picture', group: 'motion', type: 'number', title: 'Blur', value: 10 },
    { id: 'realCinema', section: 'picture', group: 'motion', type: 'switch', title: 'Real Cinema', on: true },
    { id: 'noiseReduction', section: 'picture', group: 'clarity', type: 'choice', title: 'Noise reduction', value: 'high', active: false, choices: [{ value: 'high', label: 'High' }] }
  ],
  live: null
}, false);
assert.strictEqual(els['pic-fp'].innerHTML.indexOf('Interpolated'), -1, 'off truMotionMode with stored sliders must not read Interpolated');
assert.ok(els['pic-fp'].innerHTML.indexOf('24p pulldown') !== -1);
assert.strictEqual(els['pic-fp'].innerHTML.indexOf('warn'), -1, 'fingerprint pills omit warning color class');
assert.strictEqual(els['pic-path'].innerHTML.indexOf('warn'), -1, 'latency path omits warning color class');
assert.strictEqual(els['pic-path'].innerHTML.indexOf('Scale and crop'), -1, 'Card 2 never falls back to Scale and crop headline');
assert.ok(els['pic-path'].innerHTML.indexOf('<div class="audio-value">24p pulldown</div>') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('TruMotion: Off') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('Active processing: Real Cinema.') !== -1, 'latency card omits TruMotion and inactive NR');
assert.strictEqual(els['pic-path'].innerHTML.indexOf('Noise reduction'), -1, 'inactive greyed-out NR ignored');

// Standby TV must not show stale SDR or driver state as Incoming signal
ctx.renderPicture({
  ok: true, available: true, writable: true, standby: true,
  dimension: { input: 'hdmi3', pictureMode: 'eco', dynamicRange: 'sdr' },
  inputs: { hdmi3: 'HDMI 3' },
  rows: [{ id: 'pictureMode', section: 'picture', group: 'mode', type: 'choice', title: 'Picture mode', value: 'eco', choices: [{ value: 'eco', label: 'Eco' }] }],
  live: null
}, false);
assert.ok(els['pic-path'].innerHTML.indexOf('<div class="audio-value">TV is off</div>') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('The TV is in standby, so there is no active video signal.') !== -1);
assert.strictEqual(els['pic-path'].innerHTML.indexOf('<div class="audio-value">SDR</div>'), -1, 'standby must not claim SDR signal');

// TV on HDMI input with no active signal must show No signal, not SDR
ctx.renderPicture({
  ok: true, available: true, writable: true, standby: false,
  dimension: { input: 'hdmi3', pictureMode: 'eco', dynamicRange: 'sdr' },
  inputs: { hdmi3: 'HDMI 3' },
  rows: [{ id: 'pictureMode', section: 'picture', group: 'mode', type: 'choice', title: 'Picture mode', value: 'eco', choices: [{ value: 'eco', label: 'Eco' }] }],
  live: null
}, false);
assert.ok(els['pic-path'].innerHTML.indexOf('<div class="audio-value">No signal</div>') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('No active video signal on this HDMI input.') !== -1);
assert.strictEqual(els['pic-path'].innerHTML.indexOf('<div class="audio-value">SDR</div>'), -1, 'inactive HDMI must not claim SDR signal');

// TV on built-in apps shows dynamic range and explains HDMI-only timing
ctx.renderPicture({
  ok: true, available: true, writable: true, standby: false,
  dimension: { input: 'default', pictureMode: 'cinema', dynamicRange: 'dolbyHdr' },
  inputs: {},
  rows: [{ id: 'pictureMode', section: 'picture', group: 'mode', type: 'choice', title: 'Picture mode', value: 'cinema', choices: [{ value: 'cinema', label: 'Cinema' }] }],
  live: null
}, false);
assert.ok(els['pic-path'].innerHTML.indexOf('<div class="audio-value">Dolby Vision</div>') !== -1);
assert.ok(els['pic-path'].innerHTML.indexOf('Resolution and frame rate are only reported for HDMI inputs.') !== -1);

console.log('ALL test-picture-insights-ui.js assertions passed!');
