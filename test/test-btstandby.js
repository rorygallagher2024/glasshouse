/**
 * test/test-btstandby.js - LG's Bluetooth services stopped while the TV is
 * off, for TVs whose Quick Start+ suspend they hold up (#1995)
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var bt = require('../server/lib/btstandby');

console.log('Running test-btstandby.js ...');

var dir = path.join(os.tmpdir(), 'btstandby-' + process.pid);
fs.mkdirSync(dir);
var stoppedFile = path.join(dir, 'stopped');
var calls = [];
function exec(cmd, args, opts, cb) { calls.push(cmd + ' ' + args.join(' ')); cb(null); }
function start(version) { bt.init({ stateDir: dir, stoppedFile: stoppedFile, webosVersion: version, exec: exec }); }
function setEnabled(on) { var out; bt.setEnabled(on, function (r) { out = r; }); return out; }

// 1. Offered on webOS 11 only, and off until switched on
start('10.3.1');
assert.strictEqual(bt.offered(), false);
assert.strictEqual(setEnabled(true).ok, false, 'not offered, not switched on');
start('11.2.0');
assert.strictEqual(bt.offered(), true);
assert.strictEqual(bt.enabled(), false, 'off by default');
bt.powerChanged('Active Standby');
assert.deepEqual(calls, [], 'off: the services are left alone');
console.log('  ✓ offered on webOS 11 only, and off by default');

// 2. On: stopped as the screen goes off, started as it comes on, once each
assert.ok(setEnabled(true).ok);
assert.strictEqual(bt.enabled(), true);
bt.powerChanged('Active Standby');
bt.powerChanged('Active Standby');
assert.deepEqual(calls, ['systemctl stop webos-bluetooth-service asc'], 'stopped once');
assert.ok(bt.stopped());
bt.powerChanged('Screen Saver');
bt.powerChanged('Active');
bt.powerChanged('Active');
assert.deepEqual(calls.slice(1), ['systemctl start webos-bluetooth-service asc'], 'started once');
assert.ok(!bt.stopped());
console.log('  ✓ stopped as the TV goes off and started as it comes on');

// 3. Switched off while stopped, they start at once; a server that stopped
// with them stopped starts them at its first reading of the TV on.
calls = [];
bt.powerChanged('Active Standby');
assert.ok(setEnabled(false).ok);
assert.deepEqual(calls, ['systemctl stop webos-bluetooth-service asc', 'systemctl start webos-bluetooth-service asc']);
assert.strictEqual(bt.enabled(), false);
calls = [];
fs.writeFileSync(stoppedFile, '');
start('11.2.0');
bt.powerChanged('Active');
assert.deepEqual(calls, ['systemctl start webos-bluetooth-service asc'], 'left stopped: started again, setting off or not');
console.log('  ✓ switched off, or left stopped by an earlier server, the services start again');

fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
fs.rmdirSync(dir);
console.log('test-btstandby.js passed');
