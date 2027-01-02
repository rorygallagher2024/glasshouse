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
// On a busy computer the short limit can pass before the first look below.
var patient = { file: file, pollMs: 5, maxWaitMs: 30000 };
var log = console.log, error = console.error;
function quiet(on) { console.log = on ? function () {} : log; console.error = on ? function () {} : error; }

var ran = 0;
boothook.after(function () { ran++; }, fast);
assert.strictEqual(ran, 1, 'at once without the hook');

fs.writeFileSync(file, '');
quiet(true);
boothook.after(function () { ran++; }, patient);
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
      opensAfterLgHome(false);
      opensAfterLgHome(true);
      opensOnWebos3(3, 'com.tvweb.home');
      opensOnWebos3(4, 'none');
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

// LG's Home, slow to close or not closing at all, is gone before Glasshouse Home is opened under its id (#2310).
function opensAfterLgHome(stubborn) {
  var children = require('child_process');
  var sh = fs.readFileSync(path.join(__dirname, '..', 'server', '50-tvweb.sh'), 'utf8');
  var from = sh.indexOf('app_in_front() {'), to = sh.indexOf('# Detach fully so upstart');
  assert.ok(from > 0 && to > from);
  var dir = path.join(os.tmpdir(), 'boothook-lg-' + process.pid + '-' + (stubborn ? 1 : 0));
  fs.mkdirSync(dir);
  fs.writeFileSync(dir + '/home.json', '{"lgAutoLaunch": "on"}');
  fs.writeFileSync(dir + '/bootd.log', "BootSequencer) 'com.webos.app.hdmi1' is foreground\n");
  var lg = children.spawn(process.execPath, ['-e', "process.on('SIGTERM', function () { " +
    (stubborn ? '' : 'setTimeout(process.exit, 300);') + " }); setInterval(function () {}, 1000); console.log('up');"]);
  lg.stdout.once('data', function () {
    var script = 'home_own=0\nusleep() { sleep 0.05; }\nalive() { kill -0 ' + lg.pid + ' 2>/dev/null; }\n' +
      'luna-send() {\n  case "$*" in\n' +
      '    *getPowerOnReason*) echo \'"reason": "remoteKey"\' ;;\n' +
      '    *getForegroundAppInfo*) if alive; then echo \'"appId": "com.webos.app.home"\'; else echo \'"appId": ""\'; fi ;;\n' +
      '    */launch*) if alive; then echo early; else echo after; fi >> "' + dir + '/launches"; echo \'"returnValue": true\' ;;\n' +
      '  esac\n}\n' +
      sh.slice(from, to).split('/var/lib/tvweb/home.json').join(dir + '/home.json')
        .split('/var/log/bootd.log').join(dir + '/bootd.log').split('/tmp/glasshouse-home-opened-at-boot').join(dir + '/opened') +
      '\nlg_home_pids() { echo ' + lg.pid + '; }\nstop_lg_home\nhome_open_at_boot\n';
    // A name with a dash is not a function in every sh.
    fs.writeFileSync(dir + '/hook.sh', script.split('luna-send').join('luna_send'));
    children.execFile('/bin/sh', [dir + '/hook.sh'], { timeout: 20000 }, function (err, stdout) {
      var launches = fs.existsSync(dir + '/launches') ? fs.readFileSync(dir + '/launches', 'utf8') : 'none';
      try { lg.kill('SIGKILL'); } catch (e) {}
      fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(dir + '/' + f); });
      fs.rmdirSync(dir);
      assert.ifError(err);
      assert.strictEqual(launches, 'after\n', 'Glasshouse Home opened once, after LG\'s Home had gone: ' + stdout);
      console.log('  \u2713 Glasshouse Home opens once LG\'s Home has gone' + (stubborn ? ', ended where it does not close' : ''));
    });
  });
}

// webOS 3's bootd names the input it starts on as Controller; no other version's hook looks for that (#2287).
function opensOnWebos3(major, want) {
  var sh = fs.readFileSync(path.join(__dirname, '..', 'server', '50-tvweb.sh'), 'utf8');
  var from = sh.indexOf('app_in_front() {'), to = sh.indexOf('# Detach fully so upstart');
  var dir = path.join(os.tmpdir(), 'boothook-3-' + process.pid + '-' + major);
  fs.mkdirSync(dir);
  fs.writeFileSync(dir + '/home.json', '{"lgAutoLaunch": "on"}');
  fs.writeFileSync(dir + '/bootd.log', "Controller) 'com.webos.app.hdmi1' is foreground\nController) 'com.webos.app.livetv' is foreground\n");
  var script = 'home_own=1\nwebos_major=' + major + '\nusleep() { :; }\nluna_send() {\n  case "$*" in\n' +
    '    *getPowerOnReason*) echo \'"reason": "remoteKey"\' ;;\n' +
    '    *getForegroundAppInfo*) echo \'"appId": "com.webos.app.hdmi1"\' ;;\n' +
    '    */launch*) echo "$*" >> "' + dir + '/launches"; echo \'"returnValue": true\' ;;\n  esac\n}\n' +
    sh.slice(from, to).split('/var/lib/tvweb/home.json').join(dir + '/home.json')
      .split('/var/log/bootd.log').join(dir + '/bootd.log').split('/tmp/glasshouse-home-opened-at-boot').join(dir + '/opened')
      .split('luna-send').join('luna_send') + '\nhome_open_at_boot\n';
  fs.writeFileSync(dir + '/hook.sh', script);
  require('child_process').execFile('/bin/sh', [dir + '/hook.sh'], { timeout: 20000 }, function (err, stdout) {
    var launches = fs.existsSync(dir + '/launches') ? fs.readFileSync(dir + '/launches', 'utf8') : 'none';
    fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(dir + '/' + f); });
    fs.rmdirSync(dir);
    assert.ifError(err);
    assert.ok(launches.indexOf(want) !== -1, 'webOS ' + major + ': ' + launches + stdout);
    console.log('  \u2713 a start logged as Controller ' + (want === 'none' ? 'is left alone on webOS ' : 'opens Glasshouse Home on webOS ') + major);
  });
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
