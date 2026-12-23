/**
 * test/test-homerelay.js - The controller of the Magic Remote's Home relay on
 * webOS 2 and 3, and of the volume keys on webOS 11 (lib/homerelay): it runs the relay only while wanted, keeps
 * it alive, hands Home's presses on, and after three quick Home presses
 * leaves the remote with LG until it is switched on again.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var EventEmitter = require('events').EventEmitter;
var relay = require('../server/lib/homerelay');

console.log('Running test-homerelay.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-homerelay-' + process.pid);
fs.mkdirSync(dir);
var bin = path.join(dir, 'homerelay');
fs.writeFileSync(bin, '');

var children = [];
var presses = [];
var steps = [];
var names = [relay.SOURCE, relay.SIBLING, 'LGE RCU'];

function fakeSpawn(file, args) {
  assert.strictEqual(file, bin);
  var child = new EventEmitter();
  child.written = '';
  child.args = args;
  child.stdin = new EventEmitter();
  child.stdin.write = function (s) { child.written += s; };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = function () { child.emit('exit', null, 'SIGTERM'); };
  children.push(child);
  return child;
}

relay.init({
  bin: bin,
  spawn: fakeSpawn,
  deviceNames: function () { return names; },
  onHome: function (down) { presses.push(down); },
  onVolume: function (by) { steps.push(by); }
});

function last() { return children[children.length - 1]; }

assert.strictEqual(relay.available(), true, 'available with the binary and both devices');
names = [relay.SOURCE, 'LGE RCU'];
assert.strictEqual(relay.available(), false, 'not without the sibling device');
names = [relay.SOURCE, relay.SIBLING];

relay.want(true);
assert.strictEqual(children.length, 1, 'wanted: started');
assert.ok(last().written.indexOf('P') === 0, 'a keepalive straight away');
assert.strictEqual(relay.running(), false, 'not running before READY');
last().stdout.emit('data', 'DEVICE /dev/input/event3 LGE M-RCU - Builtin [1]\nREA');
last().stdout.emit('data', 'DY\nHOME 1\nHO');
last().stdout.emit('data', 'ME 0\n');
assert.strictEqual(relay.running(), true, 'running after READY');
assert.deepEqual(presses, [true, false], 'Home down and up handed on, across chunks');
relay.want(true);
assert.strictEqual(children.length, 1, 'wanting it again starts no second one');

// The remote went away (standby): it waits to start again.
last().emit('exit', 25, null);
assert.strictEqual(relay.status().state, 'waiting');
assert.strictEqual(relay.status().why, 'no-remote');
relay.want(false);
assert.strictEqual(relay.status().state, 'off', 'switched off while waiting');

// Three quick presses: given back to LG until wanted again.
relay.want(true);
assert.strictEqual(children.length, 2);
last().stdout.emit('data', 'READY\nHOME 1\nHOME 0\nRELEASED\n');
last().emit('exit', 27, null);
assert.strictEqual(relay.status().state, 'released');
assert.strictEqual(relay.running(), false);
relay.want(false);
relay.want(true);
assert.strictEqual(children.length, 3, 'switched off and on again: started again');

// Switching off asks it to stop.
last().stdout.emit('data', 'READY\n');
relay.want(false);
assert.ok(/Q$/.test(last().written), 'Q sent to stop it');
last().emit('exit', 0, null);
assert.strictEqual(relay.status().state, 'off');

// Devices that do not match: never on this TV.
relay.want(true);
last().stdout.emit('data', 'FAIL mismatch\n');
last().emit('exit', 12, null);
assert.strictEqual(relay.status().state, 'unavailable');
assert.strictEqual(relay.status().why, 'mismatch');
relay.want(false);

// The volume keys alone, with Home left to LG.
relay.wantVolume(true);
assert.deepEqual(last().args, ['volume'], 'run for the volume keys');
last().stdout.emit('data', 'MODE volume\nREADY\nVOL 1\nVOL -1\n');
assert.deepEqual(steps, [1, -1]);
assert.strictEqual(relay.status().state, 'running');
assert.strictEqual(relay.running(), false, 'Home is not going through it');
relay.want(false);
assert.ok(!/Q$/.test(last().written), 'Glasshouse Home switched off leaves it running');
relay.wantVolume(false);
assert.ok(/Q$/.test(last().written), 'not wanted: stopped');
last().emit('exit', 0, null);

// A relay from before the volume keys takes Home whatever it is asked: stopped, and not started for them again.
relay.wantVolume(true);
var before = children.length;
last().stdout.emit('data', 'READY\n');
assert.ok(/Q$/.test(last().written), 'let go at once');
last().emit('exit', 0, null);
assert.strictEqual(relay.status().state, 'off');
relay.wantVolume(true);
assert.strictEqual(children.length, before, 'not run again for the volume keys');
relay.want(true);
assert.strictEqual(children.length, before + 1, 'but still for Home');
assert.deepEqual(last().args, [], 'as before the volume keys');
last().stdout.emit('data', 'READY\n');
assert.strictEqual(relay.running(), true);
relay.want(false);
last().emit('exit', 0, null);

fs.unlinkSync(bin);
assert.strictEqual(relay.available(), false, 'not without the binary');
fs.rmdirSync(dir);

console.log('  ✓ runs only while wanted, hands Home on, waits for the remote, and stays with LG after three quick presses');
console.log('  ✓ takes the volume keys without Home, and not with a relay from before them');
console.log('test-homerelay.js OK');
process.exit(0);
