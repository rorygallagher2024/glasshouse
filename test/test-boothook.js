/**
 * test/test-boothook.js - the server waits for the boot hook where both would
 * change the same things, and the hook starts it early only with Home on.
 */
// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var boothook = require('../server/lib/boothook');

console.log('Running test-boothook.js ...');

var file = path.join(os.tmpdir(), 'boothook-' + process.pid);
var fast = { file: file, pollMs: 5, maxWaitMs: 60 };
var log = console.log, error = console.error;
function quiet(on) { console.log = on ? function () {} : log; console.error = on ? function () {} : error; }

var ran = 0;
boothook.after(function () { ran++; }, fast);
assert.strictEqual(ran, 1, 'at once without the hook');

fs.writeFileSync(file, '');
quiet(true);
boothook.after(function () { ran++; }, fast);
assert.strictEqual(ran, 1, 'not while it runs');
setTimeout(function () {
  assert.strictEqual(ran, 1);
  fs.unlinkSync(file);
  setTimeout(function () {
    assert.strictEqual(ran, 2, 'once it has finished');
    fs.writeFileSync(file, '');
    boothook.after(function () { ran++; }, fast);
    setTimeout(function () {
      quiet(false);
      assert.strictEqual(ran, 3, 'nor for ever, for a hook cut short');
      assert.strictEqual(fs.existsSync(file), false);
      hook();
      ownApp();
      console.log('  \u2713 waits for the boot hook, and not for ever');
      console.log('ALL test-boothook.js assertions passed!\n');
    }, 200);
  }, 30);
}, 20);

// The order in 50-tvweb.sh: the file, the server, Home, the screen saver, the file gone.
function hook() {
  var sh = fs.readFileSync(path.join(__dirname, '..', 'server', '50-tvweb.sh'), 'utf8');
  assert.ok(sh.indexOf('hook_busy=/tmp/glasshouse-boot-hook\n') > 0, 'the file the server looks for');
  var order = ['  : > "$hook_busy"\n  start_server\n', 'mount --bind "$homestage" "$homeapp"', 'mount --bind /var/lib/tvweb/screensaver',
    'rm -f "$hook_busy"\n[ "$home_on" -eq 1 ] || start_server\n'].map(function (s) { return sh.indexOf(s); });
  assert.ok(order[0] > 0);
  for (var i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], 'step ' + i + ' of the hook comes in its place');
  // Nothing after the server's start may leave before the file is taken away.
  assert.strictEqual((sh.slice(order[0], order[3]).match(/^\s*exit\b/gm) || []).length, 0);
}

// Which TVs the hook opens Home's own app on, as lib/home.js isStandalone has it by version.
function ownApp() {
  var sh = fs.readFileSync(path.join(__dirname, '..', 'server', '50-tvweb.sh'), 'utf8');
  var from = sh.indexOf('webos_minor=$('), to = sh.indexOf('# Only Glasshouse Home\'s own staged copy');
  assert.ok(from > 0 && to > from);
  var part = sh.slice(from, to).split('/etc/starfish-release').join('/nonexistent');
  var want = { '4.4.3': '1 0', '6.5.3': '1 0', '7.6.0': '0 1', '8.3.1': '0 1', '8.4.0': '1 0', '8.10.0': '1 0', '9.2.2': '0 1', '10.4.1': '0 1', '11.2.0': '0 1' };
  var left = Object.keys(want).length;
  // Not spawnSync, which Node 0.10 does not have.
  Object.keys(want).forEach(function (version) {
    var issue = path.join(os.tmpdir(), 'boothook-issue-' + process.pid + '-' + version);
    fs.writeFileSync(issue, 'webOS TV ' + version + ' \\n \\l\n');
    var script = 'webos_major=' + version.split('.')[0] + '\n' + part.split('/etc/issue').join(issue) + 'echo "$home_own $home_os"';
    require('child_process').execFile('/bin/sh', ['-c', script], function (err, stdout) {
      fs.unlinkSync(issue);
      assert.ifError(err);
      assert.strictEqual(String(stdout).trim(), want[version], version);
      if (--left === 0) console.log('  \u2713 the hook opens Home\'s own app on webOS 2 to 6 and from 8.4');
    });
  });
}
