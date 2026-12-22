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
  ROWS: [{ id: 'gamma', title: 'Gamma' }],
  collect: function (sections, cb, ttl, descTtl, only) {
    asked = { sections: sections, only: only };
    cb({
      ok: true,
      dimensions: { picture: { input: 'hdmi2', dynamicRange: 'hdr', pictureMode: 'cinema' } },
      rows: extraRows.concat([
        { id: 'pictureMode', title: 'Picture mode', type: 'choice', value: 'cinema',
          choices: [{ value: 'cinema', label: 'Cinema' }, { value: 'filmMaker', label: 'Filmmaker Mode' }] },
        { id: 'backlight', title: 'Panel brightness', type: 'number', value: 80, min: 0, max: 100 },
        { id: 'contrast', title: 'Contrast', type: 'number', value: 85, min: 0, max: 100 },
        { id: 'energySaving', title: 'Energy saving', type: 'choice', value: 'off',
          choices: [{ value: 'off', label: 'Off' }, { value: 'auto', label: 'Auto' }] },
        { id: 'eyeComfortMode', title: 'Reduce blue light', type: 'switch', on: false },
        { id: 'soundOutput', title: 'Sound out', type: 'choice', value: 'external_arc',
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
  inputNames: function () { return { hdmi2: 'Apple TV' }; },
  delaysMs: 5
});
assert.strictEqual(settingsBar.allowed(), true, 'allowed on webOS 9');
assert.strictEqual(settingsBar.standing(), 'tried');
assert.strictEqual(settingsBar.summary().allowed, true);

settingsBar.init({ webosVersion: '3.9.0' });
assert.strictEqual(settingsBar.allowed(), false, 'not offered on webOS 3');
settingsBar.init({ webosVersion: '11.2.0' });
assert.strictEqual(settingsBar.allowed(), false, 'not offered on webOS 11');
console.log('  ✓ webOS compatibility gating');

// Restore valid webOS 9 init for state and act tests.
settingsBar.init({
  luna: fakeLuna,
  lgsettings: fakeLgs,
  controls: fakeControls,
  home: { surfaceTone: function () { return 'blue-grey'; }, transparentBars: function () { return true; } },
  webosVersion: '9.2.2',
  wanted: function () { return wanted; },
  on: function () { return tvOn; },
  clockHour12: function () { return true; },
  inputNames: function () { return { hdmi2: 'Apple TV' }; },
  stateDir: dir,
  delaysMs: 5
});

// 2. state() returns the controls it comes with (no contrast), in order, and context.
var st = null;
settingsBar.state(function (r) { st = r; });
assert.ok(st && st.ok);
assert.deepEqual(st.rows.map(function (r) { return r.id; }), ['pictureMode', 'backlight', 'energySaving', 'eyeComfortMode', 'soundOutput', 'sleepTimer', 'screenOff']);
assert.deepEqual(asked, { sections: ['picture', 'sound'], only: ['pictureMode', 'backlight', 'energySaving', 'eyeComfortMode', 'soundOutput'] },
  'only the settings shown are read');
assert.strictEqual(st.rows[1].step, 5);
assert.strictEqual(st.rows[3].type, 'choice');
assert.strictEqual(st.rows[3].value, false);
assert.strictEqual(st.rows[3].choices.length, 2);
assert.strictEqual(st.context, 'Apple TV · HDR');
assert.strictEqual(st.rows[5].value, '30');
assert.strictEqual(st.rows[5].values.indexOf('15'), -1, 'LG rejects 15 min sleep timer');
assert.strictEqual(st.clockHour12, true);
assert.strictEqual(st.surfaceTone, 'blue-grey');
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
