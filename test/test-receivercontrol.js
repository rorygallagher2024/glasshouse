/* Receiver add-ons, from saved permissions to the ARC bar and the remote. */
'use strict';
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var EventEmitter = require('events').EventEmitter;
var receiver = require('../server/lib/receiverlevel');
var bar = require('../server/lib/speakerbar');
var addons = require('../server/lib/addons');

var source = { port: 8080, path: '/status.xml', volume: 'Level', mute: 'Mute', value: 'v', offset: 80 };
var commands = { volumeUp: '/key.xml?UP', volumeDown: '/key.xml?DOWN', muteOn: '/key.xml?ON', muteOff: '/key.xml?OFF' };
var toggle = { key: 'receiverControlEnabled', type: 'toggle', label: 'Control volume' };
var raw = {
  api: 4, permissions: ['receiverVolume'], volumeSource: source, volumeControl: commands,
  settings: [toggle, { key: 'receiverAddress', type: 'text', label: 'Address' },
    { key: 'receiverEnabled', type: 'toggle', label: 'Read level' }]
};
function manifest() { return addons.parseManifest(JSON.stringify(raw)); }
assert.strictEqual(manifest().volumeControl, undefined, 'a reader cannot send commands');
raw.permissions = ['receiverControl'];
assert.ok(manifest().error, 'control also needs a reader');
raw.permissions.push('receiverVolume');
toggle.default = true;
assert.ok(manifest().error, 'no package opt-in');
toggle.default = false;
['//other/key.xml?UP', '/a/../key.xml?UP', 'http://other/key.xml?UP', '/key.xml?UP&other',
  '/key.xml?UP\r\nX: 1', '/key.xml?%0A', null].forEach(function (value) {
  commands.volumeUp = value;
  assert.ok(manifest().error);
});
commands.volumeUp = '/key.xml?UP';
commands.power = '/key.xml?POWER';
assert.ok(manifest().error);
delete commands.power;
assert.deepEqual(manifest().volumeControl, commands);

var steps = { key: 'receiverVolumeSteps', type: 'select', label: 'Volume step',
  options: [{ value: '1' }, { value: '2' }], default: '2' };
raw.settings.push(steps);
assert.ok(manifest().error, 'two commands require an explicit choice');
steps.default = '1';
steps.options.push({ value: '3' });
assert.ok(manifest().error, 'only one or two native steps');
steps.options.pop();

var handlers = {};
function Sub(uri, params, id, hooks) {
  var key = /getVolume$/.test(uri) ? 'audio' : 'output';
  this.start = function () { handlers[key] = hooks; };
  this.stop = function () { delete handlers[key]; };
}
var requests = [];
var realTimeout = global.setTimeout, realClear = global.clearTimeout;
var now = 1000, realNow = Date.now;
Date.now = function () { return now; };
var scheduled = [];
global.setTimeout = function (fn, ms) {
  var timer = { fire: fn, ms: ms };
  scheduled.push(timer);
  return timer;
};
global.clearTimeout = function (timer) {
  var i = scheduled.indexOf(timer);
  if (i >= 0) scheduled.splice(i, 1);
};
function settle(expectedDelay) {
  assert.strictEqual(requests.length, 0, 'an immediate read can still report the previous press');
  assert.strictEqual(scheduled.length, 1);
  var timer = scheduled.shift();
  assert.strictEqual(timer.ms, expectedDelay || 90);
  timer.fire();
}
var get = http.get;
http.get = function (opts, respond) {
  assert.strictEqual(opts.host, '192.168.88.22');
  assert.strictEqual(opts.port, 8080);
  var req = new EventEmitter();
  req.abort = function () { req.aborted = true; };
  req.path = opts.path;
  req.respond = respond;
  requests.push(req);
  return req;
};
function answer(expected, body, status) {
  var req = requests.shift();
  assert.ok(req, 'expected ' + expected);
  assert.strictEqual(req.path, expected);
  var res = new EventEmitter();
  res.statusCode = status || 200;
  res.setEncoding = function () {};
  req.respond(res);
  if (body) res.emit('data', body);
  res.emit('end');
  return req;
}
function level(value, muted) {
  return answer('/status.xml', '<Level><v>' + value + '</v></Level><Mute><v>' + (muted ? 'on' : 'off') + '</v></Mute>');
}
function output(name) { handlers.output.message({ settings: { soundOutput: name } }); }
function initial() { handlers.audio.message({ volumeStatus: { soundOutput: 'external_arc' } }); }

var root = path.join(os.tmpdir(), 'tvweb-receiver-' + process.pid);
var base = path.join(root, 'addons');
var dir = path.join(base, 'amp');
var meta = path.join(dir, 'meta.json');
var revoked = false, cec = false;
var params = { receiverAddress: '192.168.88.22', receiverEnabled: true };
function save(settings) {
  addons.setSettings('amp', settings, function (r) { assert.ok(r.ok); });
}
fs.mkdirSync(root);
fs.mkdirSync(base);
fs.mkdirSync(dir);
try {
  fs.writeFileSync(meta, JSON.stringify({ id: 'amp', manifest: manifest() }));
  addons.init({ stateDir: root, revoked: function () { return revoked ? { reason: 'test' } : null; },
    receiverChanged: function (target, allowed) {
      receiver.configure(target, Sub, allowed);
      bar.refresh();
    } });
  var quietLevel;
  bar.init({ setLevel: function (value, muted, quiet) { quietLevel = quiet; }, subscription: Sub, enabled: function () { return true; }, receiver: receiver,
    cecVolume: { hasLog: function () { return true; }, start: function () { cec = true; }, stop: function () { cec = false; } } });
  save(params);
  assert.ok(!cec && !receiver.controllable(), 'the receiver is first even in read-only mode');
  save({ receiverControlEnabled: true });
  assert.ok(!cec);
  output('external_arc');
  assert.ok(!handlers.audio, 'no request in standby');
  bar.powerChanged('Active');
  initial();
  assert.strictEqual(bar.receiverKeys(), null, 'no keys until the level is known');
  level(-42.5, false);
  assert.strictEqual(bar.level(), 37.5);
  assert.strictEqual(bar.directVolume(), null, 'no absolute slider control');
  var key = bar.receiverKeys();
  var interruptReadback = function (steps, delay) {
    key(-1);
    for (var i = 0; i < steps; i++) answer(commands.volumeDown);
    var timer = scheduled[0];
    assert.strictEqual(timer.ms, delay);
    key(1);
    assert.strictEqual(scheduled.indexOf(timer), -1, 'the next press cancels the wait');
    assert.strictEqual(requests.length, 1, 'the next write starts before time advances');
    for (i = 0; i < steps; i++) answer(commands.volumeUp);
    settle(delay);
    level(-42.5, false);
  };
  interruptReadback(1, 90);
  now += 500;
  key(-1);
  answer(commands.volumeDown);
  now += 160;
  key(-1);
  answer(commands.volumeDown);
  level(-43, false);
  assert.strictEqual(bar.level(), 37, 'a hold shows progress before release');
  now += 160;
  key(-1);
  answer(commands.volumeDown);
  var sample = requests.shift();
  assert.strictEqual(sample.path, source.path);
  now += 50;
  key(-1);
  answer(commands.volumeDown);
  assert.strictEqual(requests.length, 0, 'no second outstanding progress read');
  var release = scheduled.filter(function (t) { return t.ms === 90; })[0];
  global.clearTimeout(release);
  release.fire();
  assert.ok(sample.aborted, 'a slow progress read cannot overwrite the final level');
  level(-44, false);
  settle(400);
  level(-44.5, false);
  assert.strictEqual(bar.level(), 35.5, 'correct a partial reading after release');
  assert.strictEqual(scheduled.length, 0, 'no idle polling');
  now += 500;
  key(1);
  key(1);
  key(1);
  assert.strictEqual(requests.length, 1, 'one write at a time');
  answer(commands.volumeUp);
  answer(commands.volumeUp);
  settle();
  level(-41.5, false);
  assert.strictEqual(bar.level(), 38.5, 'read back the real level after a hold');
  key(-1);
  answer(commands.volumeDown);
  settle();
  var old = requests.shift();
  key(0);
  assert.ok(old.aborted, 'an earlier read cannot confirm a later key');
  level(-42, true);
  answer(commands.muteOff);
  settle();
  level(-42, false);
  key(0);
  level(-42, false);
  answer(commands.muteOn);
  settle();
  assert.strictEqual(bar.receiverMuted(), false, 'a sent command is not confirmation');
  level(-42, true);
  assert.strictEqual(bar.receiverMuted(), true);
  receiver.checkMute();
  level(-42, false);
  assert.strictEqual(quietLevel, true, 'a check does not show the volume bar');
  assert.strictEqual(bar.receiverMuted(), false, 'unmuted on the receiver');
  receiver.checkMute();
  assert.strictEqual(requests.length, 0);
  key(0);
  level(-42, false);
  answer(commands.muteOn);
  settle();
  level(-42, true);
  receiver.checkMute();
  var checking = requests.shift();
  key(0);
  assert.ok(checking.aborted, 'a background check does not delay a press');
  level(-42, true);
  answer(commands.muteOff);
  settle();
  level(-42, false);

  assert.strictEqual(addons.values('amp').receiverVolumeSteps, '1');
  ['3', 2, '0'].forEach(function (value) {
    addons.setSettings('amp', { receiverVolumeSteps: value }, function (result) { assert.ok(!result.ok); });
  });
  save({ receiverVolumeSteps: '2' });
  assert.strictEqual(addons.values('amp').receiverVolumeSteps, '2');
  assert.strictEqual(bar.receiverKeys(), key, 'changing only the step keeps the remote ready');
  key(0);
  level(-42.5, true);
  answer(commands.muteOff);
  settle();
  level(-42.5, false);
  interruptReadback(2, 260);
  key(1);
  assert.strictEqual(requests.length, 1);
  answer(commands.volumeUp);
  answer(commands.volumeUp);
  settle(260);
  level(-41.5, false);
  assert.strictEqual(bar.level(), 38.5, 'a double step preserves the half step');
  settle(400);
  level(-41.5, false);
  assert.strictEqual(scheduled.length, 0);
  now += 500;
  key(-1);
  answer(commands.volumeDown);
  answer(commands.volumeDown);
  now += 160;
  key(-1);
  answer(commands.volumeDown);
  level(-42, false);
  assert.strictEqual(bar.level(), 38.5, 'a paired hold skips the intermediate half step');
  answer(commands.volumeDown);
  now += 160;
  key(-1);
  answer(commands.volumeDown);
  level(-43.5, false);
  assert.strictEqual(bar.level(), 36.5, 'progress preserves the fractional start');
  answer(commands.volumeDown);
  settle(260);
  level(-44, false);
  assert.strictEqual(bar.level(), 36.5, 'a partial result waits for confirmation');
  settle(400);
  level(-44.5, false);
  assert.strictEqual(bar.level(), 35.5);
  now += 500;
  key(-1);
  key(-1);
  key(-1);
  for (var i = 0; i < 4; i++) {
    assert.strictEqual(requests.length, 1, 'one write at a time during a hold');
    answer(commands.volumeDown);
  }
  settle(260);
  level(-43.5, false);
  key(0);
  level(-43.5, false);
  answer(commands.muteOn);
  settle();
  level(-43.5, true);
  key(0);
  level(-43.5, true);
  answer(commands.muteOff);
  settle();
  level(-43.5, false);

  key(1);
  key(1);
  answer(commands.volumeUp);
  answer(commands.volumeUp, '', 500);
  assert.strictEqual(requests.length, 0, 'no replay of a partially completed step');
  assert.strictEqual(bar.receiverKeys(), null);
  assert.ok(cec && !handlers.audio, 'CEC takes over when the receiver is lost');
  settle(3000);
  level(-44, false);
  assert.ok(!cec && handlers.audio, 'a valid probe restores the reader');
  output('tv_speaker');
  output('external_arc');
  initial();
  level(-43, false);
  bar.receiverKeys()(1);
  save({ receiverVolumeSteps: null });
  assert.ok(answer(commands.volumeUp).aborted, 'changing step size cancels an in-flight pair');
  initial();
  level(-42.5, false);
  key = bar.receiverKeys();
  key(1);
  answer(commands.volumeUp);
  settle();
  level(-42, false);

  save({ receiverVolumeSteps: '2' });
  assert.strictEqual(bar.receiverKeys(), key);
  key(1);
  key(1);
  answer(commands.volumeUp, '', 302);
  assert.strictEqual(requests.length, 0, 'no redirect, retry or queued write');
  assert.strictEqual(bar.receiverKeys(), null);
  assert.strictEqual(bar.level(), null);
  assert.ok(cec && !handlers.audio, 'CEC takes over when the receiver is lost');
  settle(3000);
  level(-44, false);
  assert.ok(!cec && handlers.audio, 'a valid probe restores the reader');
  output('tv_speaker');
  output('external_arc');
  initial();
  level(-44, true);
  assert.strictEqual(bar.receiverMuted(), true, 'quiet initial reading');
  key(1);
  assert.strictEqual(requests.length, 0, 'no late press from the previous session');
  bar.receiverKeys()(0);
  output('bt_soundbar');
  assert.strictEqual(bar.receiverMuted(), false, 'leaving ARC releases dimming');
  assert.ok(level(-44, false).aborted, 'switching output cancels the mute read');
  assert.strictEqual(requests.length, 0, 'no mute after leaving ARC');
  output('external_arc');
  initial();
  level(-44, false);
  key = bar.receiverKeys();
  key(-1);
  key(-1);
  bar.powerChanged('Suspend');
  assert.ok(answer(commands.volumeDown).aborted);
  assert.strictEqual(requests.length, 0);
  bar.powerChanged('Active');
  initial();
  answer('/status.xml', 'invalid');
  assert.strictEqual(bar.receiverKeys(), null);
  assert.ok(cec && !handlers.audio, 'CEC takes over when the receiver is lost');
  settle(3000);
  level(-44, false);
  assert.ok(!cec && handlers.audio, 'a valid probe restores the reader');
  output('tv_speaker');
  output('external_arc');
  initial();
  level(-44, false);
  key = bar.receiverKeys();
  key(1);
  revoked = true;
  answer(commands.volumeUp);
  assert.strictEqual(bar.receiverKeys(), null);
  assert.strictEqual(requests.length, 0);
  revoked = false;
  // An older package may have no step selector while the saved value survives.
  raw.settings.pop();
  fs.writeFileSync(meta, JSON.stringify({ id: 'amp', manifest: manifest() }));
  save(params);
  initial();
  level(-44, false);
  key = bar.receiverKeys();
  key(-1);
  answer(commands.volumeDown);
  settle();
  level(-44.5, false);
  revoked = true;
  key(1);
  assert.strictEqual(bar.receiverKeys(), null);
  assert.strictEqual(requests.length, 0);
  revoked = false;
  save({ receiverControlEnabled: false });
  assert.ok(!cec && !receiver.controllable(), 'the receiver stays first with control disabled');
  initial();
  level(-44, true);
  assert.strictEqual(bar.receiverMuted(), false, 'a read-only receiver does not take over dimming');
  save({ receiverControlEnabled: true });
  initial();
  level(-44, true);
  assert.strictEqual(bar.receiverMuted(), true);
  receiver.checkMute();
  answer('/status.xml', '', 503);
  assert.strictEqual(bar.receiverMuted(), false, 'a failed check releases dimming');
  save({ receiverAddress: '127.0.0.1', receiverControlEnabled: true });
  assert.ok(!receiver.available());
  // At minimum the next Volume Up must still reach the receiver.
  bar.stop();
  var seen = [];
  var xml = { port: source.port, path: source.path, volume: 'MasterVolume', mute: 'Mute', value: 'v', offset: 80 };
  receiver.configure({ id: 'amp', ip: params.receiverAddress, xml: xml, control: commands }, Sub, function () { return true; });
  var master = function (db, power) {
    var tag = power ? '<Power><v>' + power + '</v></Power>' : '';
    answer(source.path, tag + '<MasterVolume><v>' + db + '</v></MasterVolume><Mute><v>off</v></Mute>');
  };
  var connect = function (db, power) {
    receiver.start({ onLevel: function (v) { seen.push(v.level); } });
    initial();
    master(db, power);
  };
  connect('--', 'ON');
  assert.deepEqual(seen, [0]);
  receiver.controller()(1);
  master('--', 'ON');
  answer(commands.volumeUp);
  settle();
  master(-79.5, 'ON');
  assert.deepEqual(seen, [0, 0.5]);
  receiver.controller()(-1);
  master(-79.5, 'ON');
  answer(commands.volumeDown);
  settle();
  master('---', 'ON');
  assert.strictEqual(receiver.controller(), null, 'other non-numeric levels still release the keys');
  connect('--', null);
  assert.strictEqual(receiver.controller(), null, 'the minimum needs explicit power confirmation');
  ['--', -42].forEach(function (db) {
    connect(db, 'OFF');
    assert.strictEqual(receiver.controller(), null, 'standby cannot acquire control');
    connect(db, 'ON');
    settle(5000);
    master(db, 'ON');
    settle(5000);
    master(db, 'OFF');
    assert.strictEqual(receiver.controller(), null, 'standby releases idle keys');
    assert.strictEqual(scheduled.length, 0);
    [1, -1, 0].forEach(function (dir) {
      connect(db, 'ON');
      receiver.controller()(dir);
      master(db, 'OFF');
      assert.strictEqual(requests.length, 0, 'no command while off');
      assert.strictEqual(receiver.controller(), null);
    });
  });
  // A confirmed pair must rearm standby detection even if it needs no redraw.
  receiver.configure({ id: 'amp', ip: params.receiverAddress, xml: xml, control: commands, steps: 2 }, Sub, function () { return true; });
  connect(-42, 'ON');
  receiver.controller()(-1);
  master(-42, 'ON');
  answer(commands.volumeDown);
  answer(commands.volumeDown);
  settle(260);
  master(-43, 'ON');
  settle(400);
  master(-43, 'ON');
  settle(5000);
  master(-43, 'OFF');
  assert.strictEqual(receiver.controller(), null);
  connect(-42, 'ON');
  receiver.stop();
  assert.strictEqual(scheduled.length, 0, 'stop cancels the idle check');
} finally {
  bar.stop();
  receiver.stop();
  Date.now = realNow;
  global.setTimeout = realTimeout;
  global.clearTimeout = realClear;
  http.get = get;
  fs.unlinkSync(meta);
  if (fs.existsSync(path.join(dir, 'settings.json'))) fs.unlinkSync(path.join(dir, 'settings.json'));
  fs.rmdirSync(dir);
  fs.rmdirSync(base);
  fs.rmdirSync(root);
}
// The relay can start immediately or on the next turn of the event loop.
var relay = require('../server/lib/homerelay');
var bin = root + '-relay';
var sent = [];
var finished = false;
var savedCount = 0;
process.on('exit', function () {
  fs.unlinkSync(bin);
  assert.ok(finished, 'the relay started and released the remote');
});
function spawn(file, args) {
  assert.deepEqual(args, ['volume', 'mute']);
  var child = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = function () {};
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  process.nextTick(function () {
    child.stdout.emit('data', 'MODE volume\n');
    assert.strictEqual(savedCount, 0, 'wait until the remote is held');
    child.stdout.emit('data', 'READY\n');
    assert.strictEqual(savedCount, 1, 'finish saving once the relay is ready');
    relay.afterReceiverStart(function () { savedCount++; });
    assert.strictEqual(savedCount, 2, 'no wait with a running receiver relay');
    child.stdout.emit('data', 'VOL 1\nVOL -1\nVOL mute\n');
    relay.wantVolume(false);
    child.stdout.emit('data', 'VOL 1\nVOL mute\n');
    child.emit('exit', 0, null);
    assert.deepEqual(sent, [1, -1, 0], 'no late presses after the keys are released');
    finished = true;
    console.log('test-receivercontrol.js passed');
    process.exit(0);
  });
  return child;
}
fs.writeFileSync(bin, 'MODE volume');
relay.init({ bin: bin, spawn: spawn, deviceNames: function () { return [relay.SOURCE, relay.SIBLING]; },
  onVolume: function (dir, handler) { handler(dir); } });
assert.strictEqual(relay.canMute(), false);
fs.writeFileSync(bin, 'VOL mute');
relay.init({ bin: bin });
assert.strictEqual(relay.canMute(), true);
relay.afterReceiverStart(function () { savedCount++; });
relay.wantVolume(true, function (dir) { sent.push(dir); });
