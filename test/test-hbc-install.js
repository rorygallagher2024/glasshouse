/**
 * test/test-hbc-install.js - The Homebrew Channel app's installer, run twice at
 * once as an update from inside the app runs it, moves every server file into
 * place; a run waits for a live lock and takes over one left by a run that is
 * gone; a move cut short keeps the old version so the next run does it again
 *
 * Runs hbc/install.sh itself against an app and an install in a temporary
 * directory, with tvwebctl a stub that records what it was asked.
 *
 * Strict ES5: runs on node 0.12.
 */
var child = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-hbc-install.js ...');

if (process.platform === 'win32') {
  console.log('  - skipped: needs a POSIX shell');
  console.log('ALL test-hbc-install.js assertions passed!\n');
  process.exit(0);
}

var INSTALL = path.join(__dirname, '..', 'hbc', 'install.sh');
// Enough files that one run is still moving them when the other starts.
var FILES = 80;

var root = path.join(os.tmpdir(), 'hbc-install-' + process.pid);
var failures = 0;

function check(ok, what) {
  if (ok) console.log('  ok - ' + what);
  else { console.log('  FAIL - ' + what); failures++; }
}

function rmrf(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (n) { rmrf(path.join(p, n)); });
    fs.rmdirSync(p);
  } else fs.unlinkSync(p);
}
function mkdirp(p) {
  if (fs.existsSync(p)) return;
  mkdirp(path.dirname(p));
  fs.mkdirSync(p);
}
function write(p, text) { mkdirp(path.dirname(p)); fs.writeFileSync(p, text); }
function read(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } }

// tvwebctl as the install has it: says the server is running once started.
var CTL = '#!/bin/sh\n' +
  'd=$(dirname "$0")\n' +
  'echo "$1" >> "$d/ctl.log"\n' +
  'case "$1" in start|restart) : > "$d/up" ;; status) [ -f "$d/up" ] && echo running ;; esac\n';

function server(dir, version) {
  write(path.join(dir, 'tvweb.js'), "var TVWEB_VERSION = '" + version + "';\n");
  write(path.join(dir, 'tvwebctl'), CTL);
  fs.chmodSync(path.join(dir, 'tvwebctl'), 493);
  for (var i = 0; i < FILES; i++) {
    write(path.join(dir, 'lib', 'm' + i + '.js'), '// v' + version + ' module ' + i + '\n');
  }
}

// An app carrying version 2.0.0, and an install of 1.0.0 to update.
function setUp(name) {
  var base = path.join(root, name);
  var app = path.join(base, 'app');
  var d = path.join(base, 'tvweb');
  write(path.join(app, 'payload', 'install.sh'), fs.readFileSync(INSTALL, 'utf8'));
  server(path.join(app, 'payload', 'server'), '2.0.0');
  write(path.join(app, 'payload', 'server', '50-tvweb.sh'), '#!/bin/sh\n');
  // Only in the new version, as lib/volumeoverlay.js was in v0.179.0.
  write(path.join(app, 'payload', 'server', 'lib', 'zz-new.js'), '// new\n');
  server(d, '1.0.0');
  write(path.join(d, 'config.json'), '{}\n');
  return { app: app, d: d, hooks: path.join(base, 'init.d'), lock: path.join(base, 'install.lock') };
}

function run(t, cb) {
  var env = {};
  for (var k in process.env) env[k] = process.env[k];
  env.TVWEB_DIR = t.d;
  env.TVWEB_HOOKDIR = t.hooks;
  env.TVWEB_LOCK = t.lock;
  var out = '';
  var p = child.spawn('sh', [path.join(t.app, 'payload', 'install.sh')], { env: env });
  p.stdout.on('data', function (b) { out += b; });
  var timer = setTimeout(function () { p.kill('SIGKILL'); }, 30000);
  p.on('exit', function (code) {
    clearTimeout(timer);
    var lines = out.replace(/\s+$/, '').split('\n');
    var res = null;
    try { res = JSON.parse(lines[lines.length - 1]); } catch (e) {}
    cb(res, code);
  });
}

function missing(t) {
  var src = path.join(t.app, 'payload', 'server');
  var bad = [];
  ['tvweb.js', 'lib/zz-new.js'].concat(fs.readdirSync(path.join(src, 'lib')).map(function (n) { return 'lib/' + n; }))
    .forEach(function (rel) {
      if (read(path.join(t.d, rel)) !== read(path.join(src, rel))) bad.push(rel);
    });
  return bad;
}

function raced(done) {
  var t = setUp('race');
  var results = [];
  function one(res) {
    results.push(res);
    if (results.length < 2) return;
    var bad = missing(t);
    check(bad.length === 0, 'two runs at once leave every file of the new version in place' +
      (bad.length ? ' (' + bad.length + ' not: ' + bad.slice(0, 3).join(', ') + ')' : ''));
    check(results[0] && results[0].ok && results[1] && results[1].ok, 'both runs report success');
    var actions = results.map(function (r) { return r && r.action; }).sort().join(',');
    check(actions === 'started,upgraded', 'one run upgrades and the other finds it done (' + actions + ')');
    check(!fs.existsSync(t.lock), 'the lock is gone afterwards');
    check(!fs.existsSync(path.join(t.d, '.hbc-stage')), 'the stage is gone afterwards');
    done();
  }
  run(t, one);
  run(t, one);
}

function staleLock(done) {
  var t = setUp('stale');
  // A pid no process has: the highest Linux hands out, or far past it elsewhere.
  write(path.join(t.lock, 'pid'), '4194303\n');
  var started = Date.now();
  run(t, function (res) {
    check(res && res.ok && res.action === 'upgraded', 'a lock left by a run that is gone is taken over');
    check(Date.now() - started < 5000, 'without waiting for it');
    check(missing(t).length === 0, 'and the update is complete');
    done();
  });
}

function liveLock(done) {
  var t = setUp('live');
  // Held by this process, which is running, and let go after two seconds.
  write(path.join(t.lock, 'pid'), process.pid + '\n');
  setTimeout(function () { rmrf(t.lock); }, 2000);
  var started = Date.now();
  run(t, function (res) {
    var took = Date.now() - started;
    check(res && res.ok && res.action === 'upgraded', 'a run waits for a lock that is held and then installs');
    check(took >= 1800, 'it really waited, in whole seconds (' + took + ' ms)');
    check(missing(t).length === 0, 'and the update is complete');
    done();
  });
}

function cutShort(done) {
  var t = setUp('cut');
  // A file where the new version has a folder, so the move of lib/sub/x.js fails.
  write(path.join(t.app, 'payload', 'server', 'lib', 'sub', 'x.js'), '// new\n');
  write(path.join(t.d, 'lib', 'sub'), 'not a folder\n');
  run(t, function (res) {
    check(res && res.ok === false && /did not move/.test(res.error || ''), 'a file left behind fails the install (' + (res && res.error) + ')');
    check(/'1\.0\.0'/.test(read(path.join(t.d, 'tvweb.js')) || ''), 'and tvweb.js keeps the old version, so the next run does it again');
    check(!fs.existsSync(t.lock), 'the lock is gone afterwards');
    done();
  });
}

// One at a time, each in its own folder.
function series(steps, done) {
  if (!steps.length) return done();
  steps[0](function () { series(steps.slice(1), done); });
}

rmrf(root);
mkdirp(root);
series([raced, staleLock, liveLock, cutShort], function () {
  rmrf(root);
  if (failures) {
    console.log(failures + ' test-hbc-install.js assertion(s) FAILED\n');
    process.exit(1);
  }
  console.log('ALL test-hbc-install.js assertions passed!\n');
});
