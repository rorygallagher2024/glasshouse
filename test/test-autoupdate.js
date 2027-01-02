/**
 * test-autoupdate.js - lib/autoupdate.js: a release installed without asking
 * once it is three days old: while the TV is off where it keeps running, or
 * just after it is switched on where it sleeps or stops. Not while something
 * is recorded or a channel plays, three times at most, and never together with
 * Ask on the TV. The updater picks the newest release that is old enough.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var auto = require('../server/lib/autoupdate');
var updater = require('../server/lib/updater');

var DAY = 24 * 3600 * 1000;
var waiting = [];
var config, release, installed, toasts, saved, busy, offline, clock, result, onFresh, expectedAge;

function setup(update, over) {
  config = { allowControl: true, update: { check: true, auto: true } };
  for (var u in update || {}) config.update[u] = update[u];
  release = '0.204.0';
  installed = [];
  toasts = [];
  saved = [];
  busy = false;
  offline = false;
  clock = 1000;
  result = { ok: true, updated: true };
  onFresh = function () {};
  var d = config.update.autoDelayDays;
  expectedAge = (typeof d === 'number' && d % 1 === 0 && d >= 0 && d <= 30 ? d : 3) * DAY;
  var opts = {
    config: config,
    updater: {
      isBusy: function () { return false; },
      freshen: function (cb) { onFresh(); cb(offline ? new Error('offline') : null); },
      settledRelease: function (age, now) {
        assert.strictEqual(age, expectedAge);
        assert.strictEqual(now, clock);
        return offline ? null : release;
      },
      newerReleases: function () { return waiting; }
    },
    writeSettings: function (patch, cb) { saved.push(patch); cb(null); },
    install: function (version, cb) { installed.push(version); cb(result); },
    toast: function (text) { toasts.push(text); },
    busy: function () { return busy; },
    now: function () { return clock; },
    offMs: 5, hourlyMs: 5, wakeDelayMs: 1, busyRetryMs: 1
  };
  for (var k in over || {}) opts[k] = over[k];
  auto.init(opts);
}

function waitFor(what, fn, then) {
  var tries = 0;
  var timer = setInterval(function () {
    if (!fn()) { if (++tries > 4000) throw new Error('never: ' + what); return; }
    clearInterval(timer);
    then();
  }, 1);
}
// Long enough for any timer here to have run.
function settle(then) { setTimeout(then, 60); }

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function next() {
  var s = steps.shift();
  if (!s) return console.log('ALL test-autoupdate.js assertions passed!');
  s.fn(function () { console.log('  \u2713 ' + s.name); next(); });
}

step('the dashboard is told what installs next, and from when', function (done) {
  setup();
  assert.deepEqual(auto.next(), { version: '0.204.0', at: 0 }, 'its wait is over');
  release = null;
  assert.strictEqual(auto.next(), null, 'nothing is out');
  clock = 10 * DAY;
  waiting = [{ version: '0.206.0', published: 9 * DAY }, { version: '0.205.0', published: 8 * DAY }, { version: '0.204.1', published: 0 }];
  assert.deepEqual(auto.next(), { version: '0.205.0', at: 11 * DAY }, 'the first whose wait ends, and none without a date');
  config.update.autoTried = { version: '0.205.0', tries: 3 };
  assert.deepEqual(auto.next(), { version: '0.206.0', at: 12 * DAY }, 'not one given up on');
  setup({ autoDelayDays: 7 });
  release = null;
  clock = 10 * DAY;
  assert.deepEqual(auto.next(), { version: '0.205.0', at: 15 * DAY }, 'by the wait that was chosen');
  config.update.auto = false;
  assert.strictEqual(auto.next(), null, 'switched off');
  waiting = [];
  done();
});

step('installed while the TV is off, with no toast', function (done) {
  setup();
  auto.onOff();
  waitFor('an install', function () { return installed.length; }, function () {
    assert.deepEqual(installed, ['0.204.0']);
    assert.deepEqual(toasts, []);
    assert.deepEqual(saved, [{ update: { autoTried: { version: '0.204.0', tries: 1 } } }], 'counted before it starts');
    done();
  });
});

step('a release out while the TV is off is found at a later look', function (done) {
  setup();
  release = null;
  var looks = 0;
  onFresh = function () { if (++looks === 3) release = '0.205.0'; };
  auto.onOff();
  waitFor('an install', function () { return installed.length; }, function () {
    assert.deepEqual(installed, ['0.205.0']);
    done();
  });
});

step('a TV switched straight back on is left alone', function (done) {
  setup(null, { offMs: 30 });
  auto.onOff();
  clock += 10;
  auto.onWake(false);
  settle(function () {
    assert.deepEqual(installed, []);
    done();
  });
});

step('a TV that slept is updated after it is switched on, with a toast', function (done) {
  setup(null, { offMs: 100000 });
  auto.onOff();
  clock += 8 * 3600 * 1000;
  auto.onWake(false);
  waitFor('an install', function () { return installed.length; }, function () {
    assert.deepEqual(installed, ['0.204.0']);
    assert.ok(/0\.204\.0/.test(toasts[0]));
    done();
  });
});

step('so is one that stops altogether, and one whose network comes up late', function (done) {
  setup();
  offline = true;
  var looks = 0;
  onFresh = function () { if (++looks === 3) offline = false; };
  auto.onWake(true);
  waitFor('an install', function () { return installed.length; }, function () {
    assert.strictEqual(looks, 3);
    done();
  });
});

step('a TV that kept running while off is not updated after it is switched on', function (done) {
  setup();
  release = null;
  var looks = 0;
  onFresh = function () { looks++; };
  auto.onOff();
  waitFor('a look', function () { return looks; }, function () {
    clock += DAY;
    release = '0.204.0';
    auto.onWake(false);
    settle(function () {
      assert.deepEqual(installed, []);
      done();
    });
  });
});

step('switched on as GitHub answers: nothing is installed', function (done) {
  setup();
  onFresh = function () { auto.onWake(false); };
  auto.onOff();
  settle(function () {
    assert.deepEqual(installed, []);
    done();
  });
});

step('a recording, or a channel playing, is waited for', function (done) {
  setup();
  busy = true;
  auto.onWake(true);
  settle(function () {
    assert.deepEqual(installed, []);
    setup();
    busy = true;
    var looks = 0;
    onFresh = function () { if (++looks === 4) busy = false; };
    auto.onWake(true);
    waitFor('an install', function () { return installed.length; }, done);
  });
});

step('a release that will not install is tried three times, and the next one afresh', function (done) {
  setup();
  result = { ok: false, error: 'download failed' };
  var failed = [], real = console.error;
  console.error = function (line) { failed.push(line); };
  auto.onOff();
  waitFor('three tries', function () { return installed.length === 3; }, function () {
    settle(function () {
      assert.strictEqual(installed.length, 3);
      release = '0.205.0';
      waitFor('the next release', function () { return installed.length === 4; }, function () {
        console.error = real;
        assert.strictEqual(installed[3], '0.205.0');
        assert.ok(/download failed/.test(failed[0]));
        done();
      });
    });
  });
});

step('off unless switched on, with the daily check and controls', function (done) {
  var cases = [{ auto: false }, { check: false }];
  cases.forEach(function (c) { setup(c); assert.strictEqual(auto.due(), null); });
  setup();
  config.allowControl = false;
  assert.strictEqual(auto.due(), null);
  setup({ auto: false });
  auto.onOff();
  settle(function () {
    assert.deepEqual(installed, []);
    done();
  });
});

step('switching it on switches Ask on the TV off', function (done) {
  setup({ auto: false, askOnTv: true });
  auto.setEnabled(true, function (r) {
    assert.ok(r.ok);
    assert.deepEqual(saved, [{ update: { auto: true, askOnTv: false } }]);
    assert.strictEqual(config.update.askOnTv, false);
    auto.setEnabled(false, function () {
      assert.deepEqual(saved[1], { update: { auto: false } }, 'switched off, it leaves the other alone');
      done();
    });
  });
});

step('the newest release out for the chosen wait is chosen, and a withdrawn one is not', function (done) {
  var now = Date.UTC(2027, 0, 10);
  function rel(version, days, pre) {
    return { tag_name: 'v' + version, prerelease: !!pre, published_at: new Date(now - days * DAY).toISOString() };
  }
  function pick(list, ageDays) {
    updater.UPDATE.releases = updater.readReleases(list, '0.1.0').releases;
    return updater.settledRelease(ageDays * DAY, now);
  }
  updater.init({ version: '0.1.0' });
  assert.strictEqual(pick([rel('0.5.0', 1), rel('0.4.0', 2.9), rel('0.3.0', 3), rel('0.2.0', 9)], 3), '0.3.0');
  assert.strictEqual(pick([rel('0.5.0', 1), rel('0.4.0', 2.9), rel('0.3.0', 3), rel('0.2.0', 9)], 2), '0.4.0');
  assert.strictEqual(pick([rel('0.5.0', 1), rel('0.4.0', 2.9), rel('0.3.0', 3), rel('0.2.0', 9)], 5), '0.2.0');
  assert.strictEqual(pick([rel('0.5.0', 1), rel('0.3.0', 3, true), rel('0.2.0', 9)], 3), '0.2.0');
  assert.strictEqual(pick([rel('0.5.0', 1)], 3), null);
  assert.strictEqual(pick([rel('0.1.0', 30)], 3), null);
  assert.strictEqual(pick([{ tag_name: 'v0.9.0' }], 3), null, 'a release with no date is not assumed to be old');
  assert.strictEqual(pick([{ tag_name: 'v0.9.0' }], 0), '0.9.0', 'straight away does not need a date');
  assert.strictEqual(pick([rel('0.9.1', -1), rel('0.9.0', 2)], 0), '0.9.1', 'straight away ignores a clock behind published_at');
  assert.strictEqual(pick([rel('0.9.2', 0, true), rel('0.1.0', 30)], 0), null, 'straight away still skips prereleases and non-newer versions');
  done();
});

step('custom autoDelayDays is passed through and invalid values fall back to 3 days', function (done) {
  [0, 1, 2, 5, 7].forEach(function (d) {
    setup({ autoDelayDays: d });
    assert.strictEqual(auto.delayDays(), d);
    assert.strictEqual(auto.due(), '0.204.0');
  });
  [-1, 1.5, 31, 'bad'].forEach(function (bad) {
    setup({ autoDelayDays: bad });
    assert.strictEqual(auto.delayDays(), 3);
    assert.strictEqual(auto.due(), '0.204.0');
  });
  done();
});

step('setDelayDays saves valid days, rejects invalid ones, and survives toggling', function (done) {
  setup({ autoDelayDays: 3 });
  var inputs = [0, 2, '0', '2', 30];
  var bads = [-1, 1.5, 31, '', true, null, 'abc'];
  var i = 0;
  function nextGood() {
    if (i >= inputs.length) {
      var before = saved.length;
      bads.forEach(function (bad) {
        auto.setDelayDays(bad, function (r) {
          assert.strictEqual(r.ok, false);
          assert.ok(r.error);
        });
      });
      assert.strictEqual(saved.length, before, 'rejected values do not write settings');
      auto.setEnabled(false, function (r1) {
        assert.ok(r1.ok);
        assert.strictEqual(config.update.autoDelayDays, 30);
        auto.setEnabled(true, function (r2) {
          assert.ok(r2.ok);
          assert.strictEqual(config.update.autoDelayDays, 30);
          done();
        });
      });
      return;
    }
    var val = inputs[i++];
    var want = typeof val === 'string' ? parseInt(val, 10) : val;
    auto.setDelayDays(val, function (r) {
      assert.ok(r.ok);
      assert.strictEqual(config.update.autoDelayDays, want);
      assert.deepEqual(saved[saved.length - 1], { update: { autoDelayDays: want } });
      nextGood();
    });
  }
  nextGood();
});

next();
