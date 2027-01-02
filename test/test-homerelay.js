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

// Without the Magic Remote's two devices it is not run for the volume keys, until they are there.
var both = names.splice(1, 1);
var without = children.length;
relay.wantVolume(true);
assert.strictEqual(children.length, without);
names.push(both[0]);

// Nor without its program, which the log says once.
var logged = [];
var log = console.log;
console.log = function (line) { logged.push(line); };
relay.init({ bin: path.join(dir, 'missing') });
relay.wantVolume(true);
relay.wantVolume(true);
relay.init({ bin: bin });
console.log = log;
assert.strictEqual(children.length, without);
assert.deepEqual(logged, ['homerelay: unavailable (no binary)']);

// A stop can cancel a pending volume start before the relay grabs the remote.
relay.wantVolume(true);
assert.strictEqual(children.length, without, 'volume does not fork in the caller');
relay.wantVolume(false);
setTimeout(function () {
  assert.strictEqual(children.length, without, 'cancelled before the timer fired');
  relay.wantVolume(true);
  relay.wantVolume(true);
  setTimeout(volumeStarted, 0);
}, 0);

function volumeStarted() {
  assert.strictEqual(children.length, without + 1, 'one start for repeated volume reports');
  // Ask for volume again while the old process is stopping.
  relay.wantVolume(false);
  relay.wantVolume(true);
  last().emit('exit', 0, null);
  assert.strictEqual(children.length, without + 1, 'never fork for volume in an exit callback');
  setTimeout(volumeRestarted, 0);
}

function volumeRestarted() {
  assert.strictEqual(children.length, without + 2);
  assert.deepEqual(last().args, ['volume'], 'run for the volume keys');
  last().stdout.emit('data', 'MODE volume\nREADY\nVOL 1\nVOL -1\n');
  assert.deepEqual(steps, [1, -1]);
  assert.strictEqual(relay.status().state, 'running');
  assert.strictEqual(relay.running(), false, 'Home is not going through it');
  assert.strictEqual(relay.holds(), true, 'but the remote is held');
  relay.want(false);
  assert.ok(!/Q$/.test(last().written), 'Glasshouse Home switched off leaves it running');
  relay.wantVolume(false);
  assert.ok(/Q$/.test(last().written), 'not wanted: stopped');
  last().stdout.emit('data', 'VOL 1\nVOL -1\nVOL mute\n');
  assert.deepEqual(steps, [1, -1, 1, -1], 'hand soundbar steps back to the TV while stopping, never take Mute');
  last().emit('exit', 0, null);

  relay.wantVolume(true);
  setTimeout(oldRelay, 0);
}

function oldRelay() {
  // A relay from before the volume keys takes Home whatever it is asked: stopped, and not started for them again.
  var startedBefore = children.length;
  last().stdout.emit('data', 'READY\n');
  assert.ok(/Q$/.test(last().written), 'let go at once');
  last().emit('exit', 0, null);
  assert.strictEqual(relay.status().state, 'off');
  relay.wantVolume(true);
  assert.strictEqual(children.length, startedBefore, 'not run again for the volume keys');
  relay.want(true);
  assert.strictEqual(children.length, startedBefore + 1, 'but still for Home');
  assert.deepEqual(last().args, [], 'as before the volume keys');
  last().stdout.emit('data', 'READY\n');
  assert.strictEqual(relay.running(), true);
  relay.want(false);
  last().emit('exit', 0, null);
  barHandover();
}

function barHandover() {
  // Glasshouse Home gives way to Glasshouse Bar: asked for again while it stops, it starts once that has ended.
  relay.want(true);
  last().stdout.emit('data', 'READY\n');
  var before = children.length;
  relay.want(false);
  relay.want(true, 'bar');
  assert.strictEqual(children.length, before, 'not two at once');
  last().emit('exit', 0, null);
  assert.strictEqual(children.length, before + 1, 'started for the Bar as the other ended');
  relay.want(false);
  assert.ok(!/Q$/.test(last().written), 'Glasshouse Home not wanting it leaves the Bar\'s alone');
  last().stdout.emit('data', 'READY\nHOME 1\nHOME 0\nRELEASED\n');
  last().emit('exit', 27, null);
  assert.strictEqual(relay.status().state, 'released');
  relay.init({ releasedMs: 0 });
  relay.want(false, 'bar');
  relay.want(true, 'bar');
  last().stdout.emit('data', 'READY\nRELEASED\n');
  last().emit('exit', 27, null);
  var count = children.length;
  setTimeout(function () {
    assert.strictEqual(children.length, count + 1, 'the Bar has the button again after a while');
    relay.want(false, 'bar');
    last().emit('exit', 0, null);
    early();
    finish();
  }, 50);
}

// webOS 2: the server's takes over the one the boot hook started (early-home.sh).
function early() {
  var notice = path.join(dir, 'early-home.json');
  var ran = null;
  relay.setNotice('com.webos.app.home', 'Starting');
  relay.init({ notice: notice });
  relay.setNotice('com.webos.app.home', 'Starting');
  assert.strictEqual(fs.existsSync(notice), false, 'no notice where the boot hook does not start it');
  relay.init({ early: function () { return true; }, spawn: function (file, args) { ran = [file].concat(args); return fakeSpawn(bin); } });
  relay.setNotice('com.webos.app.home', 'Starting');
  assert.deepEqual(JSON.parse(fs.readFileSync(notice, 'utf8')), { sourceId: 'com.webos.app.home', message: 'Starting' });
  relay.setNotice('com.webos.app.home', '');
  assert.strictEqual(fs.existsSync(notice), false, 'and none once Glasshouse Bar is not chosen');
  presses = [];
  relay.want(true, 'bar');
  assert.strictEqual(ran[0], 'sh');
  assert.ok(/early-home\.sh$/.test(ran[1]) && fs.existsSync(ran[1]));
  assert.strictEqual(ran[2], 'join');
  last().stdout.emit('data', 'READY\nPRESSED\n');
  assert.deepEqual(presses, [true, false], 'a press before the server was up counts once it is');
  // The shell ends with 0 whatever the relay it took over said.
  last().stdout.emit('data', 'EXIT 25\n');
  last().emit('exit', 0, null);
  assert.strictEqual(relay.status().why, 'no-remote', 'the relay\'s own reason');
  relay.want(false, 'bar');
  console.log('  ✓ on webOS 2 it takes over the one started at boot, with a press made meanwhile');
}

function finish() {
// Other buttons held back (webOS 2), with Home left to LG while nothing wants it.
var keys = [];
relay.want(false);
relay.want(false, 'bar');
if (last()) last().emit('exit', 0, null);
relay.init({ onKey: function (code, down) { keys.push(code + (down ? ' down' : ' up')); } });
var count = children.length;
assert.strictEqual(relay.canHoldKeys(), false, 'a program built before it could');
relay.holdKeys([362]);
assert.strictEqual(children.length, count, 'is not started for it');
fs.writeFileSync(bin, 'READY KEY %d 1');
relay.init({ bin: bin });
assert.strictEqual(relay.canHoldKeys(), true);
relay.holdKeys([362, 398]);
assert.strictEqual(children.length, count + 1, 'started for the buttons alone');
assert.ok(/hK362,398\n$/.test(last().written), 'told of them, with Home left to LG: ' + last().written);
last().stdout.emit('data', 'READY\nKEY 362 1\nKEY 36');
last().stdout.emit('data', '2 0\n');
assert.deepEqual(keys, ['362 down', '362 up'], 'each press and release handed on');
assert.strictEqual(relay.running(), false, 'Home is still LG\'s');
relay.want(true, 'bar');
assert.ok(/HK362,398\n$/.test(last().written), 'Home taken too, by the one running');
assert.strictEqual(relay.running(), true);
relay.holdKeys([]);
assert.ok(/HK\n$/.test(last().written), 'the buttons given back, Home kept');
relay.want(false, 'bar');
assert.ok(/Q$/.test(last().written), 'nothing wanted: stopped');
last().emit('exit', 0, null);
assert.strictEqual(relay.status().state, 'off');

assert.strictEqual(relay.installed(), true);
fs.unlinkSync(bin);
assert.strictEqual(relay.installed(), false);
assert.strictEqual(relay.available(), false, 'not without the binary');
fs.rmdirSync(dir);

console.log('  ✓ runs only while wanted, hands Home on, waits for the remote, and stays with LG after three quick presses');
console.log('  ✓ takes the volume keys without Home, and not with a relay from before them');
console.log('  ✓ Glasshouse Bar takes it over from Glasshouse Home, and has it again after three quick presses');
console.log('  ✓ holds back other buttons where its program can, and leaves Home to LG while only those are wanted');
console.log('test-homerelay.js OK');
process.exit(0);
}
