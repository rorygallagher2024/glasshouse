/**
 * test/test-palmbus-timeout.js - what a palmbus call's timeout does: a retired
 * handle's socket numbers go to nothing the loop watches until the binding has
 * let go of them
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-palmbus-timeout.js ...');

// The binding: answers from the loop's poll phase, as its sockets do, and closes its sockets as it is unregistered.
var binding = path.join(os.tmpdir(), 'palmbus-timeout-' + process.pid + '.js');
fs.writeFileSync(binding, 'module.exports = { Handle: global.FakeHandle };');
process.env.TVWEB_PALMBUS = binding;
var handles = [];
global.FakeHandle = function () {
  this.fds = [0, 1, 2].map(function () { return fs.openSync('/dev/null', 'r'); });
  handles.push(this);
};
global.FakeHandle.prototype.unregister = function () { this.fds.forEach(function (fd) { fs.closeSync(fd); }); };
global.FakeHandle.prototype.call = function (uri) {
  var c = new EventEmitter();
  c.cancel = function () {};
  if (uri.indexOf('silent') === -1) fs.stat('/', function () { c.emit('response', { payload: function () { return '{"returnValue":true}'; } }); });
  return c;
};

var palmbus = require('../server/lib/palmbus');
palmbus.setKeepOnTimeout(false);
process.on('exit', function () { try { fs.unlinkSync(binding); } catch (e) {} });

// The handle is opened by a call that is answered.
palmbus.call('a/get', '{}', 1000, function (err) {
  assert.ifError(err);
  retired();
});

// No answer: the handle goes, and its numbers are not used again at once.
function retired() {
  if (!fs.existsSync('/proc/self/fd')) return console.log('test-palmbus-timeout.js passed (no /proc, so the numbers were not tried)');
  var old = handles[0].fds.slice();
  palmbus.call('silent/get', '{}', 20, function (err) {
    assert.ok(/no answer/.test(err.message), err.message);
    var next = [0, 1, 2, 3].map(function () { return fs.openSync('/dev/null', 'r'); });
    next.forEach(function (fd) { assert.strictEqual(old.indexOf(fd), -1, 'number ' + fd + ' used again at once'); });
    console.log('  ✓ a retired handle\'s socket numbers are held at first');
    var tries = 0;
    (function look() {
      var fd = fs.openSync('/dev/null', 'r');
      fs.closeSync(fd);
      if (old.indexOf(fd) === -1 && tries++ < 100) return setTimeout(look, 10);
      assert.ok(old.indexOf(fd) !== -1, 'given back');
      next.forEach(function (n) { fs.closeSync(n); });
      console.log('  ✓ and given back after');
      console.log('test-palmbus-timeout.js passed');
    })();
  });
}
