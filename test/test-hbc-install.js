/**
 * test/test-hbc-install.js - The Homebrew Channel app's installer, run several
 * times at once as an update from inside the app runs it twice, moves every
 * server file into place; a run waits for a live lock and takes over one left
 * by a run that is gone; a move cut short keeps the old version so the next
 * run does it again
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
// Whether anything is there, a link whose target is gone included.
function there(p) { try { fs.lstatSync(p); return true; } catch (e) { return false; } }
// The run's stage folders, .hbc-stage.<pid>, and the single one of earlier versions.
function stages(d) { return fs.readdirSync(d).filter(function (n) { return /^\.hbc-stage/.test(n); }); }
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

/*
 * cb(res, how): res the JSON line the run printed last, or null; how says how
 * it ended (exit code or signal, time taken, and the end of its stderr and
 * stdout), for a check that fails to show why. 'close' rather than 'exit':
 * 'exit' can come before the last of the output has been read.
 */
function run(t, cb) {
  var env = {};
  for (var k in process.env) env[k] = process.env[k];
  env.TVWEB_DIR = t.d;
  env.TVWEB_HOOKDIR = t.hooks;
  env.TVWEB_LOCK = t.lock;
  var out = '', err = '', started = Date.now(), killed = false;
  var p = child.spawn('sh', [path.join(t.app, 'payload', 'install.sh')], { env: env });
  p.stdout.on('data', function (b) { out += b; });
  p.stderr.on('data', function (b) { err += b; });
  p.on('error', function (e) { err += 'spawn failed: ' + e.message + '\n'; });
  var timer = setTimeout(function () { killed = true; p.kill('SIGKILL'); }, 30000);
  p.on('close', function (code, signal) {
    clearTimeout(timer);
    var lines = out.replace(/\s+$/, '').split('\n');
    var res = null;
    try { res = JSON.parse(lines[lines.length - 1]); } catch (e) {}
    var tail = function (text) { text = text.replace(/\s+$/, ''); return text.length > 400 ? '...' + text.slice(-400) : text; };
    var how = (signal ? 'killed by ' + signal + (killed ? ' after 30 s' : '') : 'exit ' + code) +
      ' after ' + (Date.now() - started) + ' ms' +
      (err.replace(/\s+$/, '') ? '; stderr: ' + JSON.stringify(tail(err)) : '') +
      (!res && out.replace(/\s+$/, '') ? '; stdout: ' + JSON.stringify(tail(out)) : '');
    cb(res, how);
  });
}

// The run's ending, after a check's text, where its result is not what was wanted.
function because(ok, how) { return ok ? '' : ' [' + how + ']'; }

function missing(t) {
  var src = path.join(t.app, 'payload', 'server');
  var bad = [];
  ['tvweb.js', 'lib/zz-new.js'].concat(fs.readdirSync(path.join(src, 'lib')).map(function (n) { return 'lib/' + n; }))
    .forEach(function (rel) {
      if (read(path.join(t.d, rel)) !== read(path.join(src, rel))) bad.push(rel);
    });
  return bad;
}

// Four at once, not only the two an update makes, so a lock that lets two
// through shows more often.
var RACERS = 4;

function raced(done) {
  var t = setUp('race');
  write(path.join(t.app, 'payload', 'server', 'config.json'), '{}\n');
  var keep = JSON.stringify({sonos: {id: 'fixture'}, host: '127.0.0.1'});
  write(path.join(t.d, 'config.json'), keep);
  var results = [], hows = [];
  function one(res, how) {
    results.push(res);
    hows.push(how);
    if (results.length < RACERS) return;
    check(read(path.join(t.d, 'config.json')) === keep, 'preserve owner config even with a stale payload copy');
    var bad = missing(t);
    var all = results.every(function (r) { return r && r.ok; });
    var whyNot = because(all, hows.map(function (h, i) { return (i + 1) + ': ' + h; }).join(' | '));
    check(bad.length === 0, RACERS + ' runs at once leave every file of the new version in place' +
      (bad.length ? ' (' + bad.length + ' not: ' + bad.slice(0, 3).join(', ') + ')' + whyNot : ''));
    check(all, 'every run reports success' + whyNot);
    var actions = results.map(function (r) { return r && r.action; }).sort().join(',');
    var want = ['started', 'started', 'started', 'upgraded'].slice(4 - RACERS).join(',');
    check(actions === want, 'one run upgrades and the others find it done (' + actions + ')' + because(actions === want, hows.join(' | ')));
    check(!there(t.lock), 'the lock is gone afterwards');
    check(!stages(t.d).length, 'the stages are gone afterwards' + (stages(t.d).length ? ' (' + stages(t.d).join(', ') + ')' : ''));
    done();
  }
  for (var i = 0; i < RACERS; i++) run(t, one);
}

function firstInstall(done) {
  var t = setUp('fresh');
  rmrf(t.d);
  var stale = path.join(t.app, 'payload', 'server', 'config.json');
  write(stale, '{"sonos":{"id":"old"}}');
  run(t, function (res, how) {
    var ok = !!(res && res.ok && res.action === 'installed');
    check(ok, 'first install completes with a stale settings file in the package' + because(ok, how));
    var cfg = JSON.parse(read(path.join(t.d, 'config.json')) || '{}');
    check(cfg.host === undefined && !cfg.sonos, 'first install starts with web dashboard open and fresh settings');
    check(there(path.join(t.d, '.setup-pending')), 'first install still marks first-run setup pending');
    check(there(stale), 'the installer leaves the source package alone');
    done();
  });
}

function staleLock(done) {
  var t = setUp('stale');
  // A pid no process has: the highest Linux hands out, or far past it elsewhere.
  fs.symlinkSync('4194303', t.lock);
  // And the stages it and a run of an earlier version left.
  write(path.join(t.d, '.hbc-stage.4194303', 'lib', 'm0.js'), '// half copied\n');
  write(path.join(t.d, '.hbc-stage', 'tvweb.js'), '// half copied\n');
  var started = Date.now();
  run(t, function (res, how) {
    var ok = !!(res && res.ok && res.action === 'upgraded');
    check(ok, 'a lock left by a run that is gone is taken over' + because(ok, how));
    check(Date.now() - started < 5000, 'without waiting for it');
    check(missing(t).length === 0, 'and the update is complete');
    check(!stages(t.d).length, 'and the stages left behind are gone (' + stages(t.d).join(', ') + ')');
    check(!there(t.lock), 'the lock is gone afterwards');
    done();
  });
}

// A folder where the lock goes, as earlier versions made one: never a lock now.
function folderInWay(done) {
  var t = setUp('folder');
  write(path.join(t.lock, 'pid'), process.pid + '\n');
  run(t, function (res, how) {
    var ok = !!(res && res.ok && res.action === 'upgraded');
    check(ok, 'a folder in the lock\'s place is cleared, not waited for' + because(ok, how));
    check(!there(t.lock), 'and nothing is left there');
    done();
  });
}

function liveLock(done) {
  var t = setUp('live');
  // Held by this process, which is running, and let go after two seconds.
  fs.symlinkSync(String(process.pid), t.lock);
  setTimeout(function () { rmrf(t.lock); }, 2000);
  var started = Date.now();
  run(t, function (res, how) {
    var took = Date.now() - started;
    var ok = !!(res && res.ok && res.action === 'upgraded');
    check(ok, 'a run waits for a lock that is held and then installs' + because(ok, how));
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
  run(t, function (res, how) {
    var ok = !!(res && res.ok === false && /did not move/.test(res.error || ''));
    check(ok, 'a file left behind fails the install (' + (res && res.error) + ')' + because(ok, how));
    check(/'1\.0\.0'/.test(read(path.join(t.d, 'tvweb.js')) || ''), 'and tvweb.js keeps the old version, so the next run does it again');
    check(!there(t.lock), 'the lock is gone afterwards');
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
series([raced, firstInstall, staleLock, folderInWay, liveLock, cutShort], function () {
  rmrf(root);
  if (failures) {
    console.log(failures + ' test-hbc-install.js assertion(s) FAILED\n');
    process.exit(1);
  }
  console.log('ALL test-hbc-install.js assertions passed!\n');
});
