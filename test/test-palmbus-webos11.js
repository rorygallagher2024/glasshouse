/**
 * test/test-palmbus-webos11.js - opening the handle on webOS 11, where the
 * legacy two-argument Handle(name, public) constructor is gone: lib/palmbus.js
 * falls back to constructing Handle("") inside vm.runInThisContext under one of
 * LG's allowlisted script paths, and the call it is passed is the filename that
 * reaches the constructor's stack.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-palmbus-webos11.js ...');

// The fallback builds the handle with vm.runInThisContext's options object
// (filename), added in node 0.12. webOS 11 runs node 20, and on node 0.10
// (webOS 2) the legacy constructor opens the handle so the fallback is never
// reached, so there is nothing to test there.
var nv = process.version.match(/^v(\d+)\.(\d+)/);
if (nv && +nv[1] === 0 && +nv[2] < 12) {
  console.log('  - skipped: vm.runInThisContext options need node 0.12 (this is ' + process.version + ')');
  console.log('ALL test-palmbus-webos11.js assertions passed!\n');
  process.exit(0);
}

// A binding like webOS 11's: the two-argument constructor throws as LG's does,
// the one-argument one opens and records the filename on its caller's stack.
var binding = path.join(os.tmpdir(), 'palmbus-webos11-' + process.pid + '.js');
fs.writeFileSync(binding,
  'global.FakeHandle = function (name, pub) {\n' +
  '  if (arguments.length === 2) { throw new Error("basic_string::_S_construct null not valid"); }\n' +
  '  global.openStack = new Error().stack;\n' +
  '};\n' +
  'global.FakeHandle.prototype.unregister = function () {};\n' +
  'global.FakeHandle.prototype.call = function () {\n' +
  '  var c = new (require("events").EventEmitter)();\n' +
  '  c.cancel = function () {};\n' +
  '  process.nextTick(function () { c.emit("response", { payload: function () { return \'{"returnValue":true,"via":"palmbus"}\'; } }); });\n' +
  '  return c;\n' +
  '};\n' +
  'module.exports = { Handle: global.FakeHandle };\n');
process.env.TVWEB_PALMBUS = binding;

// A stand-in for an LG allowlisted script: openUnderLgScript only tries paths
// that exist, and passes the first as the vm filename.
var script = path.join(os.tmpdir(), 'bootstrap-node-' + process.pid + '.js');
fs.writeFileSync(script, '// stand-in for /usr/palm/services/jsservicelauncher/bootstrap-node.js\n');
var missing = path.join(os.tmpdir(), 'does-not-exist-' + process.pid + '.js');
process.env.TVWEB_PALMBUS_SCRIPTS = missing + ':' + script;

process.on('exit', function () {
  try { fs.unlinkSync(binding); } catch (e) {}
  try { fs.unlinkSync(script); } catch (e) {}
});

var palmbus = require('../server/lib/palmbus');

assert.strictEqual(palmbus.available(), true, 'the handle opens through the webOS 11 fallback');
assert.strictEqual(palmbus.unavailableReason(), '', 'no reason to be unavailable once it opens');
console.log('  ✓ Handle("") opens when the legacy constructor throws');

assert.ok(global.openStack && global.openStack.indexOf(script) !== -1,
  'the constructor ran under the allowlisted script filename, got: ' + String(global.openStack).split('\n').slice(0, 3).join(' | '));
assert.strictEqual(global.openStack.indexOf(missing), -1, 'a path that does not exist is skipped');
console.log('  ✓ the handle is constructed under the allowlisted script path');

// The global the fallback used to hand the binding across is cleaned up.
assert.ok(!('tvwebPalmbusLib' in global) && !('tvwebPalmbusHandle' in global),
  'the fallback leaves no globals behind');
console.log('  ✓ no globals left behind');

palmbus.call('com.webos.service.tvpower/power/getPowerState', '{}', 1000, function (err, raw) {
  assert.ifError(err);
  assert.strictEqual(JSON.parse(raw).via, 'palmbus', 'the call goes through the opened handle');
  console.log('  ✓ a call goes through the handle the fallback opened');
  console.log('ALL test-palmbus-webos11.js assertions passed!\n');
  process.exit(0);
});
