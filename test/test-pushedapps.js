/**
 * test/test-pushedapps.js - automatic removal of newly pushed LG stub apps:
 * existing baseline stubs are left alone, new removable internal stubs under
 * appsDir are uninstalled, non-stubs / system paths / protected apps are
 * ignored, forgotten/uninstalled stubs are caught if re-pushed, and failed
 * removals stop after MAX_RETRIES.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var pushedApps = require('../server/lib/pushedapps');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-pushedapps.js ...');

var tmpDir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'pushedapps-'))
  : path.join(os.tmpdir(), 'pushedapps-' + process.pid + '-' + Date.now());
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir);
var stateDir = path.join(tmpDir, 'state');
var appsDir = path.join(tmpDir, 'apps');
fs.mkdirSync(stateDir);
fs.mkdirSync(appsDir);

function rmrf(p) {
  if (!fs.existsSync(p)) return;
  if (fs.statSync(p).isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

function makeStub(id, title, overrides) {
  var obj = {
    id: id,
    title: title,
    type: 'stub',
    internalInstallationOnly: true,
    removable: true,
    folderPath: path.join(appsDir, id)
  };
  if (overrides) {
    Object.keys(overrides).forEach(function (k) { obj[k] = overrides[k]; });
  }
  return obj;
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function next() {
  var s = steps.shift();
  if (!s) {
    pushedApps.stop();
    rmrf(tmpDir);
    console.log('test-pushedapps.js passed');
    return process.exit(0);
  }
  s.fn(function () { console.log('  ✓ ' + s.name); next(); });
}

var currentApps = [];
var uninstallCalls = [];
var uninstallFailFor = {};
var removedNotifications = [];
var cfg = { allowControl: true };

function setup() {
  uninstallCalls = [];
  uninstallFailFor = {};
  removedNotifications = [];
  cfg.allowControl = true;
  pushedApps.init({
    config: cfg,
    stateDir: stateDir,
    appsDir: appsDir,
    pollMs: 0,
    debounceMs: 10,
    startDelayMs: 0,
    isProtected: function (id) { return id === 'protected.stub'; },
    listApps: function (cb) { cb({ returnValue: true, apps: currentApps.slice() }); },
    uninstall: function (id, cb) {
      uninstallCalls.push(id);
      if (uninstallFailFor[id]) return cb({ ok: false, error: 'uninstall refused' });
      currentApps = currentApps.filter(function (a) { return a.id !== id; });
      cb({ ok: true, id: id });
    },
    onRemoved: function (item) { removedNotifications.push(item.id); }
  });
}

step('on by default where no choice is saved; switched off, it stays off at the next start', function (done) {
  var file = path.join(stateDir, pushedApps.STATE_FILE);
  try { fs.unlinkSync(file); } catch (e) {}
  currentApps = [makeStub('com.already.there', 'Already There')];
  setup();
  pushedApps.start();
  assert.strictEqual(pushedApps.status().enabled, true, 'a TV with no saved choice switches it on');
  assert.strictEqual(pushedApps.status().baselineCount, 1, 'with the stubs already there left alone');
  assert.ok(fs.existsSync(file), 'and saves it');
  currentApps.push(makeStub('com.new.push', 'New Push'));
  pushedApps.checkNow(function () {
    assert.deepEqual(uninstallCalls, ['com.new.push'], 'only the new push is removed');
    pushedApps.setEnabled(false, function (r) {
      assert.ok(r.ok);
      setup();
      pushedApps.start();
      assert.strictEqual(pushedApps.status().enabled, false, 'switched off stays off');
      // Control off: nothing is saved, so the next start tries again.
      fs.unlinkSync(file);
      setup();
      cfg.allowControl = false;
      pushedApps.start();
      assert.strictEqual(pushedApps.status().enabled, false);
      assert.ok(!fs.existsSync(file), 'nothing saved where it could not switch on');
      pushedApps.stop();
      done();
    });
  });
});

step('switching on snapshots existing stubs into baseline and leaves them alone', function (done) {
  currentApps = [
    makeStub('com.fvp.uktv', 'U'),
    makeStub('shortcutcopilot', 'Copilot')
  ];
  setup();
  pushedApps.setEnabled(true, function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.status.enabled, true);
    assert.strictEqual(r.status.baselineCount, 2);
    assert.deepEqual(uninstallCalls, []);
    pushedApps.checkNow(function () {
      assert.deepEqual(uninstallCalls, [], 'baseline stubs are not removed');
      done();
    });
  });
});

step('newly pushed removable internal stub is auto-removed while non-stubs, system stubs, non-removable stubs, and protected IDs are ignored', function (done) {
  currentApps.push(
    makeStub('com.new.promo', 'New Promo'),
    makeStub('com.normal.web', 'Regular Web App', { type: 'web' }),
    makeStub('com.system.stub', 'System Stub', { folderPath: '/mnt/otncabi/usr/palm/applications/com.system.stub' }),
    makeStub('com.fixed.stub', 'Non-removable Stub', { removable: false }),
    makeStub('com.store.promo', 'Non-internal Stub', { internalInstallationOnly: false }),
    makeStub('protected.stub', 'Protected Stub')
  );
  pushedApps.checkNow(function () {
    assert.deepEqual(uninstallCalls, ['com.new.promo']);
    assert.deepEqual(removedNotifications, ['com.new.promo']);
    var st = pushedApps.status();
    assert.strictEqual(st.removed.length, 1);
    assert.strictEqual(st.removed[0].id, 'com.new.promo');
    assert.strictEqual(st.removed[0].title, 'New Promo');
    assert.ok(currentApps.some(function (a) { return a.id === 'com.fvp.uktv'; }), 'baseline stub stayed');
    assert.ok(currentApps.some(function (a) { return a.id === 'com.normal.web'; }));
    assert.ok(currentApps.some(function (a) { return a.id === 'com.system.stub'; }));
    assert.ok(currentApps.some(function (a) { return a.id === 'com.fixed.stub'; }));
    assert.ok(currentApps.some(function (a) { return a.id === 'com.store.promo'; }));
    assert.ok(currentApps.some(function (a) { return a.id === 'protected.stub'; }));
    done();
  });
});

step('forgetting or pruning a baseline stub catches it if LG pushes it again', function (done) {
  uninstallCalls = [];
  removedNotifications = [];
  // Simulate manual uninstall of com.fvp.uktv and forget()
  currentApps = currentApps.filter(function (a) { return a.id !== 'com.fvp.uktv'; });
  assert.strictEqual(pushedApps.forget('com.fvp.uktv'), true);
  assert.strictEqual(pushedApps.status().baselineCount, 1);

  // Also test disappearing from listApps without forget() prunes shortcutcopilot
  currentApps = currentApps.filter(function (a) { return a.id !== 'shortcutcopilot'; });
  pushedApps.checkNow(function () {
    assert.strictEqual(pushedApps.status().baselineCount, 0);
    // LG re-pushes both
    currentApps.push(makeStub('com.fvp.uktv', 'U'), makeStub('shortcutcopilot', 'Copilot'));
    pushedApps.checkNow(function () {
      assert.deepEqual(uninstallCalls.sort(), ['com.fvp.uktv', 'shortcutcopilot']);
      done();
    });
  });
});

step('failed removals stop retrying after MAX_RETRIES in a session', function (done) {
  uninstallCalls = [];
  currentApps.push(makeStub('com.stubborn.app', 'Stubborn'));
  uninstallFailFor['com.stubborn.app'] = true;

  function runChecks(n, cb) {
    if (n === 0) return cb();
    pushedApps.checkNow(function () { runChecks(n - 1, cb); });
  }
  runChecks(5, function () {
    assert.strictEqual(uninstallCalls.filter(function (id) { return id === 'com.stubborn.app'; }).length, 3);
    done();
  });
});

step('allowControl false refuses toggling and skips removal', function (done) {
  uninstallCalls = [];
  cfg.allowControl = false;
  pushedApps.setEnabled(false, function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(pushedApps.status().enabled, true);
    pushedApps.checkNow(function () {
      assert.deepEqual(uninstallCalls, []);
      done();
    });
  });
});

step('state persists across stop, init, and start and turns off cleanly', function (done) {
  uninstallCalls = [];
  cfg.allowControl = true;
  // Save only com.stubborn.app in list -> will be baseline? Wait: baseline was 0, so init()+start() resets retry count and tries once more
  currentApps = [makeStub('com.restarted.stub', 'Restarted Stub')];
  pushedApps.stop();
  setup();
  assert.strictEqual(pushedApps.status().enabled, true);
  assert.ok(pushedApps.status().removed.length >= 3);
  pushedApps.start();
  waitFor(function () { return uninstallCalls.length === 1; }, function () {
    assert.deepEqual(uninstallCalls, ['com.restarted.stub']);
    pushedApps.setEnabled(false, function (r) {
      assert.strictEqual(r.ok, true);
      assert.strictEqual(r.status.enabled, false);
      assert.strictEqual(r.status.baselineCount, 0);
      done();
    });
  }, 'start removes unbaselined stub');
});

step('falls back to appinfo.json when listApps omits internalInstallationOnly', function (done) {
  var dirFallback = path.join(appsDir, 'com.fallback.stub');
  var dirFalse = path.join(appsDir, 'com.fallback.false');
  fs.mkdirSync(dirFallback);
  fs.mkdirSync(dirFalse);
  fs.writeFileSync(path.join(dirFallback, 'appinfo.json'), JSON.stringify({ id: 'com.fallback.stub', type: 'stub', internalInstallationOnly: true }), 'utf8');
  fs.writeFileSync(path.join(dirFalse, 'appinfo.json'), JSON.stringify({ id: 'com.fallback.false', type: 'stub', internalInstallationOnly: false }), 'utf8');

  var omittedTrue = makeStub('com.fallback.stub', 'Fallback Stub');
  delete omittedTrue.internalInstallationOnly;
  var omittedFalse = makeStub('com.fallback.false', 'Fallback False');
  delete omittedFalse.internalInstallationOnly;
  var omittedMissing = makeStub('com.fallback.missing', 'Fallback Missing');
  delete omittedMissing.internalInstallationOnly;

  currentApps = [];
  setup();
  pushedApps.setEnabled(true, function (r) {
    assert.strictEqual(r.ok, true);
    currentApps = [omittedTrue, omittedFalse, omittedMissing];
    pushedApps.checkNow(function () {
      assert.deepEqual(uninstallCalls, ['com.fallback.stub']);
      assert.ok(currentApps.some(function (a) { return a.id === 'com.fallback.false'; }));
      assert.ok(currentApps.some(function (a) { return a.id === 'com.fallback.missing'; }));
      done();
    });
  });
});

next();
