/**
 * test/test-speakerbar.js - an ARC receiver's volume as the volume bar: levels
 * are handed on only while switched on and while the sound goes out over ARC,
 * leaving ARC or switching off clears the level, and stopping lets go of the
 * CEC log and the sound output's subscription
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var speakerBar = require('../server/lib/speakerbar');

console.log('Running test-speakerbar.js ...');

var subs = [];
function FakeSub(uri, payload, appId, handlers) {
  this.uri = uri; this.payload = payload; this.handlers = handlers; this.running = false;
  subs.push(this);
}
FakeSub.prototype.start = function () { this.running = true; };
FakeSub.prototype.stop = function () { this.running = false; };

var cec = {
  following: false,
  onLevel: null,
  start: function (opts) { this.following = true; this.onLevel = opts.onLevel; return true; },
  stop: function () { this.following = false; }
};

var levels = [];
var on = true;
function start() {
  subs = []; levels = []; on = true;
  speakerBar.init({ cecVolume: cec, subscription: FakeSub, setLevel: function (l) { levels.push(l); }, enabled: function () { return on; } });
  speakerBar.refresh();
}
function output(value) { subs[subs.length - 1].handlers.message({ returnValue: true, settings: { soundOutput: value } }); }
function report(level, muted) { cec.onLevel({ level: level, muted: !!muted }); }

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }

step('switched on, it follows the CEC log and the sound output', function () {
  start();
  assert.strictEqual(cec.following, true);
  assert.strictEqual(subs.length, 1);
  assert.strictEqual(subs[0].uri, 'com.webos.service.settings/getSystemSettings');
  assert.deepEqual(subs[0].payload, { category: 'sound', keys: ['soundOutput'], subscribe: true });
  assert.strictEqual(subs[0].running, true);
  speakerBar.refresh();
  assert.strictEqual(subs.length, 1, 'a second refresh starts nothing more');
});

step('a level is handed on only over ARC or eARC, and a muted one never', function () {
  start();
  report(20);
  assert.deepEqual(levels, [], 'not before the output is known');
  output('external_arc');
  report(21);
  report(22, true);
  output('external_arc_sound_mode_sync');
  report(23);
  assert.deepEqual(levels, [21, 23]);
});

step('leaving ARC clears the level, and nothing is handed on until ARC is back', function () {
  start();
  output('external_arc');
  report(30);
  output('external_optical');
  report(31);
  output('bt_soundbar');
  output('tv_speaker');
  assert.deepEqual(levels, [30, -1, -1, -1], 'cleared at each output that is not ARC, so a level kept from before a restart is too');
  output('external_arc');
  report(32);
  assert.deepEqual(levels.slice(-1), [32]);
});

step('an answer without the output, or a closed subscription, hands nothing on', function () {
  start();
  output('external_arc');
  subs[0].handlers.message({ returnValue: false });
  report(40);
  subs[0].handlers.close();
  report(41);
  assert.deepEqual(levels, [40], 'a refusal changes nothing; once closed, no level is trusted');
});

step('switched off, it stops following and clears the level; on again, it starts again', function () {
  start();
  output('external_arc');
  on = false;
  speakerBar.refresh();
  assert.strictEqual(cec.following, false);
  assert.strictEqual(subs[0].running, false);
  assert.deepEqual(levels, [-1]);
  speakerBar.refresh();
  assert.deepEqual(levels, [-1], 'cleared once, not at every refresh while off');
  on = true;
  speakerBar.refresh();
  assert.strictEqual(cec.following, true);
  assert.strictEqual(subs.length, 2);
});

step('off from the start, nothing is followed or written', function () {
  subs = []; levels = []; on = false;
  speakerBar.init({ cecVolume: cec, subscription: FakeSub, setLevel: function (l) { levels.push(l); }, enabled: function () { return on; } });
  cec.following = false;
  speakerBar.refresh();
  assert.strictEqual(cec.following, false);
  assert.strictEqual(subs.length, 0);
  assert.deepEqual(levels, []);
});

step('shutdown, at the server\'s stop, lets go of both and clears the level', function () {
  start();
  output('external_arc');
  report(30);
  speakerBar.shutdown();
  assert.strictEqual(cec.following, false);
  assert.strictEqual(subs[0].running, false);
  assert.deepEqual(levels, [30, -1], 'a filter left running gives LG\'s bar back');
  speakerBar.shutdown();
  assert.deepEqual(levels, [30, -1], 'once only');
});

step('shutdown with the setting off writes nothing', function () {
  subs = []; levels = []; on = false;
  speakerBar.init({ cecVolume: cec, subscription: FakeSub, setLevel: function (l) { levels.push(l); }, enabled: function () { return on; } });
  speakerBar.refresh();
  speakerBar.shutdown();
  assert.deepEqual(levels, []);
});

step('going onto and off ARC is told, and a muted report handed over, where asked for', function () {
  var told = [], muted = [], fromSonos;
  subs = []; levels = []; on = true;
  speakerBar.init({ cecVolume: cec, subscription: FakeSub, setLevel: function (l) { levels.push(l); }, enabled: function () { return on; },
    following: function (now) { told.push(now); }, muted: function (l, sonos) { muted.push(l); fromSonos = sonos; } });
  speakerBar.refresh();
  output('tv_speaker');
  report(10, true);
  assert.deepEqual(told, [], 'nothing to tell before ARC');
  assert.deepEqual(muted, [], 'and no report is handed on');
  output('external_arc');
  output('external_arc_sound_mode_sync');
  assert.deepEqual(told, [true], 'once, not at each ARC value');
  report(12);
  report(12, true);
  assert.deepEqual(levels, [-1, 12]);
  assert.deepEqual(muted, [12]);
  assert.strictEqual(fromSonos, false, 'LG shows its own mute icon for one from the log');
  output('tv_speaker');
  assert.deepEqual(told, [true, false]);
  output('external_arc');
  on = false;
  speakerBar.refresh();
  assert.deepEqual(told, [true, false, true, false], 'switched off counts as leaving it');
});

step('the TV\'s Mute key is told on its own, muted or not, and draws no level', function () {
  var told = [];
  subs = []; levels = []; on = true;
  speakerBar.init({ cecVolume: cec, subscription: FakeSub, setLevel: function (l) { levels.push(l); }, enabled: function () { return on; },
    muted: function () { told.push('report'); }, muteKey: function (l, m) { told.push([l, m]); } });
  speakerBar.refresh();
  cec.onLevel({ level: 24, muted: true, muteKey: true });
  assert.deepEqual(told, [], 'not before ARC');
  output('external_arc');
  cec.onLevel({ level: 24, muted: true, muteKey: true });
  cec.onLevel({ level: 24, muted: false, muteKey: true });
  assert.deepEqual(told, [[24, true], [24, false]]);
  assert.deepEqual(levels, [], 'the filter\'s bar on older TVs leaves Mute to LG\'s icon');
});

step('the receiver\'s level is kept for the dashboards only while followed over ARC', function () {
  start();
  assert.strictEqual(speakerBar.level(), -1);
  output('external_arc');
  assert.strictEqual(speakerBar.level(), null, 'followed, but not known yet');
  report(16);
  assert.strictEqual(speakerBar.level(), 16);
  report(16, true);
  assert.strictEqual(speakerBar.level(), 16, 'muted, the level stays');
  output('tv_speaker');
  assert.strictEqual(speakerBar.level(), -1);
  output('external_arc');
  assert.strictEqual(speakerBar.level(), null, 'not until it reports again');
  report(18);
  on = false;
  speakerBar.refresh();
  assert.strictEqual(speakerBar.level(), -1);
});

step('a refresh while following tells again whether the sound goes out over ARC', function () {
  var told = [];
  subs = []; levels = []; on = true;
  speakerBar.init({ cecVolume: cec, subscription: FakeSub, setLevel: function (l) { levels.push(l); }, enabled: function () { return on; },
    following: function (now) { told.push(now); } });
  speakerBar.refresh();
  output('external_arc');
  assert.deepEqual(told, [true]);
  speakerBar.refresh();
  assert.deepEqual(told, [true, true], 'so a change in what it is followed for takes effect');
  assert.strictEqual(subs.length, 1, 'without starting again');
});

step('a configured Home Assistant media player takes priority and its reports are labeled', function () {
  var ha = {
    following: false,
    onLevel: null,
    target: function () { return true; },
    targetChanged: function () { return false; },
    start: function (opts) { this.following = true; this.onLevel = opts.onLevel; },
    stop: function () { this.following = false; }
  };
  var received = [];
  subs = []; levels = []; on = true;
  speakerBar.init({ cecVolume: cec, haVolume: ha, subscription: FakeSub,
    setLevel: function (level, muted, quiet, sonos, homeAssistant) {
      received.push([level, muted, sonos, homeAssistant]);
    }, enabled: function () { return on; } });
  speakerBar.refresh();
  assert.strictEqual(cec.following, false, 'the competing CEC source stays stopped');
  output('external_arc');
  assert.strictEqual(ha.following, true);
  ha.onLevel({ level: 42.5, muted: false });
  assert.deepEqual(received, [[42.5, false, false, true]]);
  speakerBar.shutdown();
});

steps.forEach(function (s) { s.fn(); console.log('  ✓ ' + s.name); });
console.log('test-speakerbar.js passed');
