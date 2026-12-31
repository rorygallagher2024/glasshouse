/**
 * test/test-settingsbar.js - Glasshouse Settings overlay (lib/settingsbar.js)
 *
 * Strict ES5: runs on node 0.10 / 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var settingsBar = require('../server/lib/settingsbar');

console.log('Running test-settingsbar.js ...');

var lunaCalls = [];
var lgsCalls = [];
var controlCalls = [];
var wanted = true;
var tvOn = true;
var asked = null;
var extraRows = [];
var reads = [];
var mode = 'cinema';
var dimInput = 'hdmi2';
var dimRange = 'hdr';
var soundOut = 'external_arc';
var dir = path.join(os.tmpdir(), 'settingsbar-' + process.pid);
fs.mkdirSync(dir);

function fakeLuna(uri, params, cb) {
  lunaCalls.push({ uri: uri, params: params });
  if (uri === 'com.webos.service.settings/getSystemSettings') {
    return cb({ returnValue: true, settings: { sleepTimer: '30' } });
  }
  cb({ returnValue: true });
}

var fakeLgs = {
  ROWS: [
    { id: 'gamma', title: 'Gamma', section: 'picture', group: 'brightness' },
    { id: 'pictureMode', section: 'picture', group: 'mode' },
    { id: 'sharpness', section: 'picture', group: 'clarity' },
    { id: 'contrast', section: 'picture', group: 'brightness' },
    { id: 'wbRedGain', section: 'picture', group: 'whiteBalance' },
    { id: 'cmsHueRed', section: 'picture', group: 'cms' },
    { id: 'gameGenre', section: 'game' },
    { id: 'blackStabilizer', section: 'game' }
  ],
  collect: function (sections, cb, ttl, descTtl, only) {
    asked = { sections: sections, only: only };
    reads.push(sections.join());
    cb({
      ok: true,
      dimensions: { picture: { input: dimInput, dynamicRange: dimRange, pictureMode: mode } },
      rows: extraRows.concat([
        { id: 'pictureMode', title: 'Picture mode', type: 'choice', value: 'cinema',
          choices: [{ value: 'cinema', label: 'Cinema' }, { value: 'filmMaker', label: 'Filmmaker Mode' }] },
        { id: 'backlight', title: 'Panel brightness', type: 'number', value: 80, min: 0, max: 100 },
        { id: 'contrast', title: 'Contrast', type: 'number', value: 85, min: 0, max: 100 },
        { id: 'energySaving', title: 'Energy saving', type: 'choice', value: 'off',
          choices: [{ value: 'off', label: 'Off' }, { value: 'auto', label: 'Auto' }] },
        { id: 'eyeComfortMode', title: 'Reduce blue light', type: 'switch', on: false },
        { id: 'soundOutput', title: 'Sound out', type: 'choice', value: soundOut,
          choices: [{ value: 'tv_speaker', label: 'TV Speaker' }, { value: 'external_arc', label: 'HDMI ARC' }] }
      ]).filter(function (r) { return only.indexOf(r.id) !== -1; })
    });
  },
  set: function (id, value, cb) {
    lgsCalls.push({ id: id, value: value });
    cb({ ok: true });
  }
};

var fakeControls = {
  doControl: function (action, value, cb) {
    controlCalls.push({ action: action, value: value });
    cb({ ok: true });
  }
};

// 1. Compatibility across webOS versions.
settingsBar.init({
  luna: fakeLuna,
  lgsettings: fakeLgs,
  controls: fakeControls,
  home: { surfaceTone: function () { return 'blue-grey'; } },
  webosVersion: '9.2.2',
  wanted: function () { return wanted; },
  on: function () { return tvOn; },
  clockHour12: function () { return true; },
  inputNames: function () { return { hdmi1: 'PC', hdmi2: 'Apple TV' }; },
  delaysMs: 5
});
assert.strictEqual(settingsBar.allowed(), true, 'allowed on webOS 9');
assert.strictEqual(settingsBar.standing(), 'tried');
assert.strictEqual(settingsBar.summary().allowed, true);

settingsBar.init({ webosVersion: '3.9.0' });
assert.strictEqual(settingsBar.allowed(), false, 'not offered on webOS 3');
settingsBar.init({ webosVersion: '11.2.0' });
assert.strictEqual(settingsBar.allowed(), false, 'not offered on webOS 11 without native support');
assert.strictEqual(settingsBar.offered(), false);
assert.strictEqual(settingsBar.summary().allowed, false);
settingsBar.init({ webosVersion: '11.2.0', native: function () { return true; } });
assert.strictEqual(settingsBar.allowed(), false, 'still not filter-allowed on webOS 11');
assert.strictEqual(settingsBar.offered(), true, 'offered on webOS 11 when guidepatch supports Settings');
assert.strictEqual(settingsBar.summary().allowed, true);
settingsBar.init({ webosVersion: '11.2.0', native: function () { return false; } });
console.log('  ✓ webOS compatibility gating');

// Restore valid webOS 9 init for state and act tests.
settingsBar.init({
  luna: fakeLuna,
  lgsettings: fakeLgs,
  controls: fakeControls,
  home: { surfaceTone: function () { return 'blue-grey'; }, transparentBars: function () { return true; }, animateOverlays: function () { return true; } },
  webosVersion: '9.2.2',
  wanted: function () { return wanted; },
  on: function () { return tvOn; },
  clockHour12: function () { return true; },
  inputNames: function () { return { hdmi1: 'PC', hdmi2: 'Apple TV' }; },
  stateDir: dir,
  delaysMs: 5
});

// 2. state() returns the controls it comes with (no contrast), in order, and context.
var st = null;
settingsBar.state(function (r) { st = r; });
assert.ok(st && st.ok);
assert.deepEqual(st.rows.map(function (r) { return r.id; }), ['pictureMode', 'backlight', 'energySaving', 'eyeComfortMode', 'morePicture', 'soundOutput', 'sleepTimer', 'screenOff']);
assert.strictEqual(st.view, 'main');
assert.strictEqual(st.rows[4].view, 'picture', 'a row that opens the Picture page');
assert.deepEqual(asked, { sections: ['picture', 'sound'], only: ['pictureMode', 'backlight', 'energySaving', 'eyeComfortMode', 'soundOutput'] },
  'only the settings shown are read');
assert.strictEqual(st.rows[1].step, 5);
assert.strictEqual(st.rows[3].type, 'choice');
assert.strictEqual(st.rows[3].value, false);
assert.strictEqual(st.rows[3].choices.length, 2);
assert.strictEqual(st.context, 'Apple TV · HDR');
assert.strictEqual(st.rows[6].value, '30');
assert.strictEqual(st.rows[6].values.indexOf('15'), -1, 'LG rejects 15 min sleep timer');
assert.strictEqual(st.clockHour12, true);
assert.strictEqual(st.surfaceTone, 'blue-grey');
assert.strictEqual(st.animate, true, 'the Appearance tab\'s Animations');
assert.strictEqual(st.transparentBars, true);
assert.ok(typeof st.page === 'string' && st.page.length > 0);
console.log('  ✓ state() returns simple rows (without contrast), sleep timer, context, and tone');

// 3. act() dispatches lgsettings, sleepTimer, screenOff, lgSettings, and rejects unknown.
var res = null;
settingsBar.act({ id: 'pictureMode', value: 'filmMaker' }, function (r) { res = r; });
assert.strictEqual(res.ok, true);
settingsBar.act({ id: 'backlight', value: 75 }, function (r) { res = r; });
assert.strictEqual(res.ok, true);
settingsBar.act({ id: 'eyeComfortMode', value: true }, function (r) { res = r; });
assert.strictEqual(res.ok, true);
assert.deepEqual(lgsCalls, [
  { id: 'pictureMode', value: 'filmMaker' },
  { id: 'backlight', value: 75 },
  { id: 'eyeComfortMode', value: true }
]);

settingsBar.act({ id: 'sleepTimer', value: '60' }, function (r) { res = r; });
assert.strictEqual(res.ok, true);
settingsBar.act({ id: 'screenOff' }, function (r) { res = r; });
assert.strictEqual(res.ok, true);
assert.deepEqual(controlCalls, [
  { action: 'sleepTimer', value: '60' },
  { action: 'screenOff', value: true }
]);

lunaCalls.length = 0;
settingsBar.act({ id: 'lgSettings' }, function (r) { res = r; });
assert.strictEqual(res.ok, true);
assert.strictEqual(lunaCalls[0].uri, 'com.webos.applicationManager/launch');
assert.strictEqual(lunaCalls[0].params.id, 'com.palm.app.settings');

settingsBar.act({ id: 'wbPoints', value: 50 }, function (r) { res = r; });
assert.strictEqual(res.ok, false, 'a setting the drawer never shows is not accepted');
console.log('  ✓ act() routes all simple controls and rejects unknown ones');

// 3b. The Picture and Game pages.
var gameRows = [
  { id: 'gameGenre', title: 'Game genre', type: 'choice', value: 'FPS', choices: [{ value: 'FPS', label: 'FPS' }] },
  { id: 'blackStabilizer', title: 'Black stabilizer', type: 'number', value: 10, min: 0, max: 20 }
];
function ids(r) { return r.rows.map(function (x) { return x.id; }); }
extraRows = [{ id: 'sharpness', title: 'Sharpness', type: 'number', value: 10, min: 0, max: 50, group: 'clarity' },
  { id: 'gamma', title: 'Gamma', type: 'choice', value: 'medium', choices: [{ value: 'medium', label: 'Medium' }], group: 'brightness' }];
settingsBar.state(function (r) { st = r; }, 'picture');
assert.strictEqual(st.view, 'picture');
assert.deepEqual(asked.only, ['pictureMode', 'gamma', 'contrast', 'sharpness'], 'by group, without white balance and colour management');
assert.deepEqual(ids(st), ['pictureMode', 'gamma', 'contrast', 'sharpness']);
assert.strictEqual(st.rows[2].step, 1, 'by ones, to tune by');
assert.deepEqual(st.rows.map(function (x) { return x.group; }), [undefined, 'Brightness', undefined, 'Clarity']);

// webOS 2: read from the press that opens the page, and given to its first question once.
reads = [];
settingsBar.readAhead();
assert.strictEqual(reads.length, 1);
st = null;
settingsBar.state(function (r) { st = r; }, '', 'main');
assert.strictEqual(st.view, 'main');
assert.strictEqual(st.rows.length, 8);
assert.strictEqual(reads.length, 1, 'the answer already read');
settingsBar.state(function (r) { st = r; }, '', 'main');
assert.strictEqual(reads.length, 2, 'then read as usual');
settingsBar.readAhead();
settingsBar.state(function (r) { st = r; }, 'picture');
assert.strictEqual(st.view, 'picture', 'another page is not given it');
// Asked before the TV has answered: given it when it comes.
var held = null, collect = fakeLgs.collect;
fakeLgs.collect = function (sections, cb) { var a = arguments; held = function () { collect.apply(fakeLgs, a); }; };
settingsBar.readAhead();
st = null;
settingsBar.state(function (r) { st = r; }, '', 'main');
assert.strictEqual(st, null);
held();
assert.strictEqual(st.view, 'main');
fakeLgs.collect = collect;

// A game mode on a TV with no Game Optimizer: tried once, then not read again.
mode = 'game';
reads = [];
settingsBar.state(function (r) { st = r; }, '', 'main');
assert.strictEqual(st.view, 'main');
assert.strictEqual(reads.length, 2);
settingsBar.state(function (r) { st = r; }, '', 'game');
assert.strictEqual(reads.length, 3, 'not read again');
assert.strictEqual(ids(st)[0], 'pictureMode', 'and no row for it');

// The frame rate drawn over the game, first on the Game page where the TV can draw it.
var corner = '', offered = false;
settingsBar.init({ frameCounter: {
  get: function (cb) { cb({ offered: offered, corner: corner }); },
  set: function (value, cb) { corner = value === 'off' ? '' : value; cb({ ok: true }); }
} });
extraRows = gameRows;
settingsBar.state(function (r) { st = r; }, 'game');
assert.deepEqual(ids(st), ['gameGenre', 'blackStabilizer']);
offered = true;
settingsBar.act({ id: 'frameCounter', value: 'right' }, function (r) { assert.ok(r.ok); });
settingsBar.state(function (r) { st = r; }, 'game');
assert.deepEqual(ids(st), ['frameCounter', 'gameGenre', 'blackStabilizer']);
assert.strictEqual(st.rows[0].value, 'right');
offered = false;

// With it, the Game page comes first in a game mode, whatever was open last.
extraRows = gameRows;
settingsBar.state(function (r) { st = r; }, 'game');
assert.deepEqual(ids(st), ['gameGenre', 'blackStabilizer']);
settingsBar.state(function (r) { st = r; }, '', 'main');
assert.strictEqual(st.view, 'game');
reads = [];
settingsBar.state(function (r) { st = r; }, '', 'game');
assert.strictEqual(st.view, 'game');
assert.deepEqual(reads, ['picture,game'], 'one read where it opened on Game last');
settingsBar.state(function (r) { st = r; }, 'main');
assert.strictEqual(st.view, 'main');
assert.strictEqual(st.rows[0].view, 'game', 'a row back to it');
settingsBar.state(function (r) { st = r; });
assert.strictEqual(st.view, 'main', 'a page from before an update gets the page it knows');
mode = 'cinema';
reads = [];
settingsBar.state(function (r) { st = r; }, '', 'main');
assert.strictEqual(st.view, 'main');
assert.strictEqual(ids(st).indexOf('game'), -1);
assert.strictEqual(reads.length, 1, 'outside a game mode nothing more is read');
settingsBar.state(function (r) { st = r; }, '', 'game');
assert.strictEqual(st.view, 'main', 'the game over, the main page again');

lgsCalls.length = 0;
settingsBar.act({ id: 'blackStabilizer', value: 12 }, function (r) { res = r; });
settingsBar.act({ id: 'gamma', value: 'medium' }, function (r) { res = r; });
assert.deepEqual(lgsCalls, [{ id: 'blackStabilizer', value: 12 }, { id: 'gamma', value: 'medium' }]);
settingsBar.act({ id: 'wbRedGain', value: 5 }, function (r) { res = r; });
assert.strictEqual(res.ok, false, 'white balance is not on the page');

settingsBar.live(-120, function (r) { res = r; });
assert.strictEqual(res.ok, false, 'no frame rate without the reader');
settingsBar.init({ game: { frameRate: function () {}, live: function (app, since) { return { ok: true, app: app, since: since }; } } });
settingsBar.live(-120, function (r) { res = r; });
assert.deepEqual(res, { ok: true, app: '', since: -120 });
console.log('  ✓ the Picture and Game pages');

// 3b. The Bluetooth page, reached from under Sound output while that is Bluetooth.
var btAsked = [], btList = { ok: true, available: true, devices: [{ address: 'aa:bb:cc:dd:ee:01', name: 'Headphones', state: 'connected' }, { address: 'aa:bb:cc:dd:ee:02', name: '', state: 'disconnected' }],
  scan: { running: true, found: [{ address: 'aa:bb:cc:dd:ee:03', name: 'Speaker' }], error: '' } };
settingsBar.init({ btAudio: {
  list: function (cb) { btAsked.push('list'); cb(btList); },
  act: function (action, address, cb) { btAsked.push(action + ' ' + address); cb(action === 'connect' ? 409 : 202, action === 'connect' ? { ok: false, error: 'busy' } : { ok: true, devices: [] }); }
} });
function hasBluetooth() { settingsBar.state(function (r) { st = r; }, 'main'); return ids(st).indexOf('bluetooth') === ids(st).indexOf('soundOutput') + 1; }
assert.strictEqual(hasBluetooth(), false, 'not with the sound out over ARC');
soundOut = 'bt_soundbar';
assert.strictEqual(hasBluetooth(), true, 'under Sound output');
soundOut = 'tv_speaker_bluetooth';
assert.strictEqual(hasBluetooth(), true, 'with the TV speaker too');
soundOut = 'external_arc';
assert.deepEqual(btAsked, [], 'the panel opening asks the Bluetooth service nothing');
settingsBar.state(function (r) { st = r; }, 'bluetooth');
assert.strictEqual(st.view, 'bluetooth');
assert.deepEqual(st.rows.map(function (r) { return [r.id, r.type, r.title, r.state]; }), [
  ['bt:aa:bb:cc:dd:ee:01', 'device', 'Headphones', 'connected'], ['bt:aa:bb:cc:dd:ee:02', 'device', 'Unnamed device', 'disconnected'],
  ['bt:aa:bb:cc:dd:ee:03', 'device', 'Speaker', 'found'], ['btScan', 'scan', 'Find devices', undefined]]);
assert.strictEqual(st.rows[3].running, true);
btList = { ok: false, error: 'not read' };
settingsBar.state(function (r) { st = r; }, 'bluetooth');
assert.deepEqual([st.ok, st.error, st.rows.length], [true, 'not read', 1], 'a list that cannot be read says so');
btList = { ok: true, available: false, devices: [] };
settingsBar.state(function (r) { st = r; }, 'bluetooth');
assert.deepEqual([st.rows.length, st.error], [0, undefined], 'no scan where the TV has no such service');
btAsked = [];
settingsBar.act({ id: 'btDevice', value: 'aa:bb:cc:dd:ee:03', action: 'pair' }, function (r) { res = r; });
assert.strictEqual(res.ok, true);
settingsBar.act({ id: 'btDevice', value: 'aa:bb:cc:dd:ee:02', action: 'connect' }, function (r) { res = r; });
assert.deepEqual([res.ok, res.error], [false, 'busy']);
settingsBar.act({ id: 'btScan' }, function (r) { res = r; });
settingsBar.act({ id: 'btDevice', value: 'aa:bb:cc:dd:ee:01', action: 'remove' }, function (r) { res = r; });
assert.strictEqual(res.ok, false, 'removing a device stays on the dashboard');
assert.deepEqual(btAsked, ['pair aa:bb:cc:dd:ee:03', 'connect aa:bb:cc:dd:ee:02', 'scan undefined']);
// Chosen with no device connected, the TV is not asked to change; with one, or where it does not say, it is.
[['none', 0], ['paired', 0], ['connected', 1], [null, 1]].forEach(function (c) {
  settingsBar.init({ btAudio: { list: function () {}, act: function () {}, device: function (cb) { cb(c[0]); } } });
  lgsCalls.length = 0;
  settingsBar.act({ id: 'soundOutput', value: 'bt_soundbar' }, function (r) { res = r; });
  assert.deepEqual([res.ok, !!res.noDevice, lgsCalls.length], [true, !c[1], c[1]], 'Bluetooth with ' + c[0]);
  lgsCalls.length = 0;
  settingsBar.act({ id: 'soundOutput', value: 'tv_speaker_bluetooth' }, function (r) { res = r; });
  assert.strictEqual(lgsCalls.length, 1, 'surround speakers are not in the paired list');
});
settingsBar.init({ btAudio: null });
console.log('  ✓ the Bluetooth page');

// 4. The owner's own choice of controls.
assert.strictEqual(settingsBar.hasChoice(), false);
[undefined, 'contrast', ['contrast', 'contrast'], ['wbPoints'], ['toString'], [1]].forEach(function (bad) {
  assert.strictEqual(settingsBar.choose(bad).ok, false, 'refused: ' + JSON.stringify(bad));
});
assert.strictEqual(settingsBar.choose(['screenOff', 'sharpness', 'signalInfo', 'colorTemperature', 'avSync']).ok, true);
assert.strictEqual(settingsBar.hasChoice(), true);
// A TV without the colour temperature slider has the list; the signal overlay is not on this one.
extraRows = [
  { id: 'sharpness', title: 'Sharpness', type: 'number', value: 10, min: 0, max: 50 },
  { id: 'whiteBalanceColorTemperature', title: 'Colour temperature', type: 'choice', value: 'warm50', choices: [], active: false }
];
lunaCalls.length = 0;
settingsBar.state(function (r) { st = r; });
assert.deepEqual(st.rows.map(function (r) { return r.id; }), ['screenOff', 'sharpness', 'colorTemperature'], 'in the chosen order, those this TV has');
assert.strictEqual(st.rows[1].step, 1, 'a short range by ones');
assert.strictEqual(st.rows[2].greyed, true);
assert.strictEqual(st.context, 'Apple TV · HDR', 'the heading stays');
dimInput = 'hdmi1_pc';
dimRange = 'hdrALLM';
settingsBar.state(function (r) { st = r; });
assert.strictEqual(st.context, 'PC · HDR · Low latency', 'hdmi1_pc resolves input name and hdrALLM formats cleanly');
dimInput = 'hdmi3_pc';
dimRange = 'dolbyHdrALLM';
settingsBar.state(function (r) { st = r; });
assert.strictEqual(st.context, 'HDMI 3 · Dolby Vision · Low latency', 'unnamed hdmi3_pc falls back to HDMI 3');
var liveInputs = { hdmi1: 'PC', hdmi2: 'Apple TV' };
settingsBar.init({ inputNames: liveInputs });
dimInput = 'hdmi1_pc';
dimRange = 'hdrALLM';
settingsBar.state(function (r) { st = r; });
assert.strictEqual(st.context, 'PC · HDR · Low latency', 'plain inputNameMap object (as tvweb.js passes) is read');
liveInputs.hdmi1 = 'Gaming PC';
settingsBar.state(function (r) { st = r; });
assert.strictEqual(st.context, 'Gaming PC · HDR · Low latency', 'later updates to inputNameMap are seen');
liveInputs.hdmi1 = 'PC';
dimInput = 'hdmi2';
dimRange = 'hdr';
assert.strictEqual(lunaCalls.length, 0, 'the sleep timer is not read where it is not shown');
lgsCalls.length = 0;
settingsBar.act({ id: 'colorTemperature', value: 'cool50' }, function (r) { res = r; });
assert.deepEqual(lgsCalls, [{ id: 'whiteBalanceColorTemperature', value: 'cool50' }], 'written under the name this TV has');
controlCalls.length = 0;
settingsBar.act({ id: 'signalInfo' }, function (r) { res = r; });
assert.deepEqual(controlCalls, [{ action: 'signalInfo', value: 'show' }]);

var listed = null;
settingsBar.list(function (r) { listed = r; });
assert.deepEqual(listed.shown, ['screenOff', 'sharpness', 'signalInfo', 'colorTemperature', 'avSync']);
assert.strictEqual(listed.own, true);
assert.strictEqual(listed.preview.context, 'Apple TV · HDR');
assert.deepEqual(listed.preview.values.sharpness, { label: '10', percent: 20, greyed: false });
assert.strictEqual(listed.preview.values.colorTemperature.greyed, true);
assert.strictEqual(listed.preview.values.avSync, undefined);
var now = {};
listed.controls.forEach(function (c) { now[c.id] = c.now; });
assert.strictEqual(now.sharpness, true);
assert.strictEqual(now.avSync, false, 'one shown that this TV does not offer now can still be removed');
assert.ok(!('gamma' in now), 'one not shown that this TV does not offer is not listed');

settingsBar.choose([]);
settingsBar.state(function (r) { st = r; });
assert.deepEqual(st.rows, [], 'none at all leaves LG Settings alone');
fs.writeFileSync(path.join(dir, 'settingsbar.json'), JSON.stringify({ controls: ['nosuch', 'contrast', 'contrast', 7] }));
assert.deepEqual(settingsBar.chosen(), ['contrast'], 'what a later version no longer has is left out');
settingsBar.choose(null);
assert.strictEqual(settingsBar.hasChoice(), false, 'reset');
fs.unlinkSync(path.join(dir, 'settingsbar.json'));
fs.rmdirSync(dir);
console.log('  ✓ choosing and ordering the controls');

// 5. Preload scheduling after close.
lunaCalls.length = 0;
settingsBar.runningChanged({ running: [{ id: settingsBar.APP }] });
settingsBar.runningChanged({ running: [] });
setTimeout(function () {
  var preloads = lunaCalls.filter(function (c) {
    return c.uri === 'com.webos.applicationManager/launch' && c.params.id === settingsBar.APP && c.params.preload === 'full';
  });
  assert.strictEqual(preloads.length, 1, 'preloads after closing when wanted and TV on');
  var bt = settingsBar.barText('en');
  assert.strictEqual(bt['settingsbar.lgSettings'], 'LG Settings');
  console.log('  ✓ preload after close and barText()');
  console.log('test-settingsbar.js: all passed');
}, 30);
