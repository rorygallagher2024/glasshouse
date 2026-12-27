/**
 * test/test-iptvstart.js - Start on Glasshouse IPTV (lib/iptvstart): the TV's
 * input opens Glasshouse IPTV after a switch-on, leaving it never opens it
 * again, the last physical input is the TV's own again while it is on, and
 * the input's page has it to open where the server does not answer
 *
 * Strict ES5: runs on node 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var iptvStart = require('../server/lib/iptvstart');

console.log('Running test-iptvstart.js ...');

var IPTV = 'com.tvweb.iptv', APP = 'com.tvweb.homeinput', LIVE = 'com.webos.app.livetv';
var dir = path.join(os.tmpdir(), 'iptvstart-' + process.pid);
fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'index.html'), '');
var page = path.join(dir, 'start.js');
process.on('exit', function () {
  fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
  fs.rmdirSync(dir);
});

var tv;
var input = {
  APP: APP,
  added: function () { return true; },
  physicalApp: function () { return tv.physical; },
  keepLast: function (cb) { tv.last = APP; cb(true); },
  restoreLast: function (cb) { if (tv.last === APP && tv.physical) tv.last = tv.physical; cb(true); }
};
function start(opts) {
  tv = { on: true, last: APP, physical: LIVE, front: '', launched: [], wanted: true, refuse: false, installed: true, reallyOn: false, powerReads: 0 };
  Object.keys(opts || {}).forEach(function (k) { tv[k] = opts[k]; });
  iptvStart.init({
    input: input,
    launch: function (id, params, cb) {
      if (tv.refuse === true || tv.refuse === id) return cb({ ok: false });
      tv.launched.push(id);
      cb({ ok: true });
    },
    wanted: function () { return tv.wanted; },
    installed: function (cb) { cb(tv.installed); },
    readPower: function (cb) { tv.powerReads++; cb(tv.reallyOn); },
    pageDir: dir,
    settleMs: 100,
    openingMs: 50,
    checkMs: 40,
    restartMs: 500
  });
  if (!tv.on) iptvStart.power(false);
}
function front(id) { iptvStart.foreground(id); }
function power(on) { tv.on = on; iptvStart.power(on); }
function open() {
  var got = null;
  iptvStart.open(function (r) { got = r; });
  return got;
}
function after(ms, fn) { setTimeout(fn, ms); }

function opensAndNeverAgain(next) {
  start({ on: false });
  assert.deepEqual(open(), { ok: true, wait: true, asleep: true }, 'nothing opened in standby');
  assert.deepEqual(tv.launched, []);
  front(IPTV);
  power(true);
  // As the TV wakes, IPTV can still be named in front from before standby.
  front(APP);
  assert.deepEqual(open(), { ok: true, opened: true });
  assert.deepEqual(tv.launched, [IPTV]);
  assert.strictEqual(tv.last, LIVE, 'closing an app goes to the last physical input, not back to IPTV');
  assert.deepEqual(open(), { ok: true, wait: true }, 'asked again while IPTV opens, nothing is opened over it');
  front(IPTV);
  after(60, function () {
    // The TV opens the input once more as IPTV closes, whether or not it named the change first.
    assert.deepEqual(open(), { ok: true, opened: true });
    front('');
    front(APP);
    open();
    assert.deepEqual(tv.launched, [IPTV, LIVE, LIVE], 'IPTV is not opened again');
    after(11000, function () {
      front(APP);
      open();
      assert.strictEqual(tv.launched[3], IPTV, 'chosen in LG\'s input list later, it opens');
      power(false);
      assert.strictEqual(tv.last, APP, 'the last input again once the TV is off');
      power(true);
      front(APP);
      open();
      assert.strictEqual(tv.launched[4], IPTV, 'and IPTV opens at the next switch-on');
      console.log('  ✓ opens once per switch-on, and leaving it never opens it again');
      next();
    });
  });
}

function anotherAppFirst(next) {
  start({ on: false });
  power(true);
  front('netflix');
  after(150, function () {
    assert.strictEqual(tv.last, LIVE, 'switched on with an app\'s own key, IPTV does not follow the app');
    assert.deepEqual(tv.launched, []);
    start({ on: false });
    power(true);
    front(APP);
    after(150, function () {
      assert.strictEqual(tv.last, APP, 'left alone while its page waits in front');
      console.log('  ✓ the last input is put back where something else opened');
      next();
    });
  });
}

function serverStarts(next) {
  start();
  front(LIVE);
  iptvStart.synced();
  assert.strictEqual(fs.readFileSync(page, 'utf8'), 'window.glasshouseStart = {"fallback":"' + LIVE + '"};\n');
  after(150, function () {
    assert.strictEqual(tv.last, LIVE, 'a server started again while the TV is on');
    start({ on: false, last: LIVE });
    iptvStart.synced();
    assert.strictEqual(tv.last, APP, 'and one started in standby has the TV start on IPTV');
    tv.physical = 'com.webos.app.hdmi2';
    power(true);
    power(false);
    assert.ok(/hdmi2/.test(fs.readFileSync(page, 'utf8')), 'the page follows the last physical input');
    tv.physical = '';
    power(true);
    power(false);
    assert.ok(/livetv/.test(fs.readFileSync(page, 'utf8')), 'Live TV where none is known');
    tv.wanted = false;
    iptvStart.synced();
    assert.ok(!fs.existsSync(page), 'and has none once switched off');
    console.log('  ✓ a server start keeps what is watched, and the page knows what to open by itself');
    next();
  });
}

// Asked for soon after a switch-on, with the last physical input still to be put back.
function restartsOnIptv(next) {
  start({ on: false });
  power(true);
  front(APP);
  open();
  front(IPTV);
  iptvStart.restarting();
  tv.last = APP;
  after(200, function () {
    assert.strictEqual(tv.last, APP, 'the TV starts on IPTV after a restart as well');
    after(500, function () {
      assert.strictEqual(tv.last, LIVE, 'put back where the restart did not come');
      console.log('  ✓ a restart just after the TV is on starts on IPTV');
      next();
    });
  });
}

// As a C1 (webOS 6.5.3) did: the input's page comes to the front, and is the last input, after IPTV's launch is answered.
function pageAfterTheLaunch(next) {
  start({ on: false });
  power(true);
  open();
  assert.deepEqual(open(), { ok: true, wait: true }, 'the page asking twice at once opens IPTV once');
  front(APP);
  tv.last = APP;
  front(IPTV);
  assert.strictEqual(tv.last, LIVE, 'put back as IPTV comes to the front');
  tv.last = APP;
  after(60, function () {
    assert.strictEqual(tv.last, LIVE, 'and looked at again');
    assert.deepEqual(tv.launched, [IPTV]);
    start({ on: false });
    power(true);
    front(LIVE);
    assert.strictEqual(tv.last, APP, 'another app in front first leaves the TV to open the input');
    front(APP);
    front('netflix');
    assert.strictEqual(tv.last, LIVE, 'an app opened over the waiting page');
    console.log('  ✓ the last input is the TV\'s own again whenever the page came to the front');
    next();
  });
}

// IPTV still named in front from before standby, and slow to come up again.
function slowToOpen(next) {
  start({ physical: '' });
  front(IPTV);
  power(false);
  power(true);
  open();
  front(APP);
  after(60, function () {
    open();
    assert.deepEqual(tv.launched, [IPTV, IPTV], 'asked for again, with nothing opened over it');
    start({ on: false, reallyOn: null });
    assert.deepEqual(open(), { ok: true, wait: true }, 'no answer about the power state is not standby');
    assert.deepEqual(open(), { ok: true, wait: true });
    console.log('  ✓ IPTV slow to open is not taken for left');
    next();
  });
}

function serverHeldUp(next) {
  start();
  front(LIVE);
  iptvStart.open(function (r) { assert.deepEqual(r, { ok: true, wait: true }); }, Date.now() - 60000);
  assert.deepEqual(tv.launched, [], 'an ask the page gave up on opens nothing');
  iptvStart.synced();
  assert.strictEqual(tv.last, LIVE, 'an input added while something is watched is not left the last one');
  console.log('  ✓ a server held up does not open IPTV over what the page opened');
  next();
}

function refused(next) {
  start({ refuse: true });
  assert.deepEqual(open(), { ok: true, wait: true }, 'a refused launch is asked for again');
  assert.strictEqual(tv.last, APP);
  tv.refuse = false;
  assert.deepEqual(open(), { ok: true, opened: true });
  start({ refuse: IPTV, installed: false });
  assert.deepEqual(open(), { ok: true, opened: true });
  assert.deepEqual(tv.launched, [LIVE], 'IPTV\'s app gone: the last physical input at once');
  console.log('  ✓ a refused launch is tried again, unless the app is gone');
  next();
}

function unknowns(next) {
  start({ physical: '' });
  open();
  front(IPTV);
  front('netflix');
  after(11000, function () {
    front(APP);
    open();
    assert.deepEqual(tv.launched, [IPTV, LIVE], 'with no physical input known, an app closing later does not open IPTV');
    start({ on: false });
    assert.strictEqual(open().asleep, true);
    assert.strictEqual(open().asleep, true);
    assert.strictEqual(tv.powerReads, 1, 'the power state is not read at each ask');
    tv.reallyOn = true;
    after(11000, function () {
      assert.deepEqual(open(), { ok: true, opened: true }, 'a missed switch-on is made up for');
      console.log('  ✓ copes with no physical input known and a missed power change');
      next();
    });
  });
}

opensAndNeverAgain(function () {
  anotherAppFirst(function () {
    serverStarts(function () {
      refused(function () { restartsOnIptv(function () { unknowns(function () { pageAfterTheLaunch(function () { serverHeldUp(function () { slowToOpen(function () { console.log('ALL test-iptvstart.js assertions passed!'); }); }); }); }); }); });
    });
  });
});
