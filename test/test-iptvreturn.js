'use strict';
// lib/iptvreturn: which apps go back to the IPTV channel they were opened over.
var assert = require('assert');
var waitFor = require('./wait-for').waitFor;
var ret = require('../server/lib/iptvreturn');

console.log('Running test-iptvreturn.js ...');

var IPTV = 'com.tvweb.iptv', HOME = 'com.tvweb.home', TV = 'com.webos.app.livetv';
var on = null, time = 0;
function start() {
  on = null;
  ret.init({
    playing: function () { return on; },
    isPlayer: function (id) { return id === IPTV || id === HOME; },
    isLauncher: function (id) { return id === HOME || id === 'com.webos.app.home'; },
    isInput: function (id) { return id === TV || id === 'com.webos.app.hdmi1'; },
    now: function () { return time; }
  });
}
function watch(app) {
  ret.foreground(app);
  on = { id: 'p1:c7', stoppedAgo: 0 };
}
var BACK = { app: IPTV, params: { glasshouse: 'play', pl: 'p1', key: 'c7' } };

start();
watch(IPTV);
ret.foreground('youtube', 400);
assert.deepEqual(ret.closed('youtube'), BACK);
assert.strictEqual(ret.closed('youtube'), null, 'once');
console.log('  ✓ an app opened over a channel goes back to it');

start();
watch(IPTV);
on.stoppedAgo = 100;
assert.strictEqual(ret.closed(IPTV, true), null);
on.stoppedAgo = 1000;
ret.foreground('youtube', 1100);
assert.deepEqual(ret.closed('youtube'), BACK, 'Glasshouse IPTV closed as the app started, before it was in front');

start();
watch(IPTV);
on.stoppedAgo = 6000;
ret.foreground('youtube', 6500);
assert.deepEqual(ret.closed('youtube'), BACK, 'stopped by the app as it loaded');
start();
watch(IPTV);
on.stoppedAgo = 6000;
ret.foreground('youtube', 400);
assert.strictEqual(ret.closed('youtube'), null, 'stopped before the app was launched: the guide was on');
start();
ret.foreground(IPTV);
ret.foreground('youtube', 400);
assert.strictEqual(ret.closed('youtube'), null, 'nothing played');
console.log('  ✓ only where the channel was on until then');

start();
watch(IPTV);
ret.foreground(HOME);
on = { id: 'p1:c7', stoppedAgo: 60000 };
ret.foreground('youtube', 400);
assert.deepEqual(ret.closed('youtube'), BACK);
[[50000, BACK], [70000, null]].forEach(function (c) {
  start();
  watch(IPTV);
  ret.foreground(HOME);
  on = { id: 'p1:c7', stoppedAgo: c[0] };
  time += c[0];
  ret.foreground('youtube', 400);
  assert.deepEqual(ret.closed('youtube'), c[1], 'after ' + c[0] / 1000 + ' s at Glasshouse Home');
});
start();
watch(HOME);
ret.foreground('youtube', 400);
assert.deepEqual(ret.closed('youtube'), { app: HOME, params: BACK.params }, 'played in Glasshouse Home itself');
// Played in Glasshouse Home, back to its rows, then an app: still within the minute.
[[7000, 30000, BACK], [70000, 90000, null], [40000, 30000, null], [19800, 20000, null]].forEach(function (c) {
  start();
  ret.foreground(HOME);
  on = { id: 'p1:c7', shownAgo: c[0] + 10000, stoppedAgo: c[0] };
  time += c[1];
  ret.foreground('youtube', 400);
  assert.deepEqual(ret.closed('youtube'), c[2] && { app: HOME, params: BACK.params },
    'stopped ' + c[0] / 1000 + ' s ago, Home in front for ' + c[1] / 1000 + ' s');
});
// Home in front for 30 s, a channel on in it from 25 to 20 s ago.
function playedInHome() {
  ret.foreground(HOME);
  on = { id: 'p1:c7', shownAgo: 25000, stoppedAgo: 20000 };
  time += 30000;
}
start();
playedInHome();
ret.forget();
time += 1000;
ret.foreground('youtube', 400);
assert.strictEqual(ret.closed('youtube'), null, 'not after standby');
// Glasshouse IPTV closed, its word that the channel stopped lost, and one opened in Home just before Home was in front.
[[10000, null], [2000, null], [100, HOME]].forEach(function (c) {
  start();
  watch(IPTV);
  time += 10000;
  ret.closed(IPTV, false);
  time += 1000;
  ret.foreground(HOME);
  time += 20000;
  on = c[1] ? { id: 'p1:c7', shownAgo: 20000 + c[0], stoppedAgo: 5000 } : { id: 'p1:c7', shownAgo: 21000 + c[0], stoppedAgo: 0 };
  ret.foreground('youtube', 400);
  var back = ret.closed('youtube');
  assert.strictEqual(back && back.app, c[1], 'came up ' + c[0] + ' ms before');
});
start();
playedInHome();
ret.foreground('com.webos.app.home');
time += 45000;
ret.foreground('youtube', 400);
assert.strictEqual(ret.closed('youtube'), null, 'a minute from the channel, through another launcher too');
[[30000, IPTV], [90000, HOME]].forEach(function (c) {
  start();
  watch(IPTV);
  ret.foreground(HOME);
  time += c[0];
  on = { id: 'p1:c7', shownAgo: 25000, stoppedAgo: 5000 };
  ret.foreground('youtube', 400);
  assert.strictEqual(ret.closed('youtube').app, c[1], 'the same channel in both, ' + c[0] / 1000 + ' s after Glasshouse IPTV');
});
console.log('  ✓ through Glasshouse Home, and from its own player');

[[TV, 'youtube'], ['netflix', 'youtube'], ['netflix', HOME, 'youtube'], [HOME, TV, HOME, 'youtube'], [IPTV]].forEach(function (path) {
  start();
  watch(IPTV);
  path.forEach(function (id, i) {
    ret.foreground(id, 400);
    if (!i) on = { id: 'p1:c7', stoppedAgo: 60000 };
  });
  assert.strictEqual(ret.closed(path[path.length - 1]), null, path.join(' > '));
});
console.log('  ✓ not once an input or another app was in front between');

start();
watch(IPTV);
assert.strictEqual(ret.closed(IPTV), null, 'left closed');
ret.foreground('youtube', 400);
assert.strictEqual(ret.closed('youtube'), null, 'and an app after it does not open it again');
console.log('  ✓ Glasshouse IPTV closed by its viewer stays closed');


// sam's launch lines, as a C1 (webOS 6.5.3) wrote them.
var fs = require('fs'), os = require('os'), path = require('path');
var log = path.join(os.tmpdir(), 'tvweb-iptvreturn-' + process.pid + '.log');
function samLine(at, launch) {
  return new Date(at).toISOString().replace('Z', '123Z') + ' [100.5] user.info sam [] SAM NL_APP_LAUNCH_BEGIN ' + JSON.stringify(launch) + '\n';
}
var HDMI = 'com.webos.app.hdmi1', T = Date.UTC(2026, 11, 26);
var BY_SAM = { app_id: HDMI, caller_app_id: 'last_input_handler', mode: 'last_input' };
ret.init({ playing: function () { return null; }, isPlayer: function () { return false; }, isLauncher: function () { return false; },
  isInput: function () { return false; }, now: function () { return T; }, systemLog: log });
assert.strictEqual(ret.samLaunchedAsLast(HDMI), null, 'no log');
[
  [samLine(T - 5, BY_SAM), true, 'sam, for an app that left'],
  [samLine(T - 5, BY_SAM) + 'another line\n', true, 'with other lines after it'],
  [samLine(T - 2000, BY_SAM) + samLine(T - 5, { app_id: HDMI, caller_id: 'com.tvweb.inputbar', mode: 'normal' }), false, 'chosen in the input bar'],
  [samLine(T - 60000, BY_SAM), null, 'an earlier one'],
  [samLine(T - 5, { app_id: 'youtube', mode: 'normal' }), null, 'another app'],
  ['no launch\n', null, 'none']
].forEach(function (c) {
  fs.writeFileSync(log, c[0]);
  assert.strictEqual(ret.samLaunchedAsLast(HDMI), c[1], c[2]);
});
var BY_APP = { app_id: HDMI, caller_id: 'netflix', mode: 'normal' };
var BY_EIM = { app_id: HDMI, caller_id: 'com.webos.service.eim', mode: 'normal' };
[
  [samLine(T - 5, BY_APP), true, 'opened by the app being left'],
  [samLine(T - 500, BY_APP) + samLine(T - 5, BY_EIM), true, 'and repeated by eim'],
  [samLine(T - 5, BY_EIM), false, 'eim alone'],
  [samLine(T - 9000, BY_APP) + samLine(T - 5, BY_EIM), false, 'long after the app did'],
  [samLine(T - 500, { app_id: 'com.webos.app.hdmi2', caller_id: 'netflix' }) + samLine(T - 5, BY_EIM), false, 'another input'],
  [samLine(T - 500, { app_id: HDMI, caller_id: 'com.tvweb.inputbar' }) + samLine(T - 5, BY_EIM), false, 'chosen, then repeated by eim']
].forEach(function (c) {
  fs.writeFileSync(log, c[0]);
  assert.strictEqual(ret.samLaunchedAsLast(HDMI, 'netflix'), c[1], c[2]);
});
fs.writeFileSync(log, samLine(T - 5, BY_APP));
assert.strictEqual(ret.samLaunchedAsLast(HDMI, 'amazon'), false, 'another app opened it');
['com.webos.app.homeconnect', 'com.palm.app.settings', 'com.tvweb.dashboard'].forEach(function (id) {
  fs.writeFileSync(log, samLine(T - 5, { app_id: HDMI, caller_id: id }));
  assert.strictEqual(ret.samLaunchedAsLast(HDMI, id), false, 'chosen in ' + id);
});
fs.unlinkSync(log);
console.log('  ✓ an input sam opened by itself is told from one someone chose');

// The TV's last input, answered at once.
var eim = { lastSourceId: 'HDMI_2', lastSourceAppId: 'com.webos.app.hdmi2', physicalLastSourceId: 'HDMI_2', physicalLastSourceAppId: 'com.webos.app.hdmi2' };
var silent = 0, marker = log + '.marker', there = true;
function tvInput(uri, p, cb) {
  if (silent && silent--) return cb(silent % 2 ? { returnValue: false } : null);
  if (/setLastInput$/.test(uri)) { eim.lastSourceId = p.type; eim.lastSourceAppId = p.appId; return cb({ returnValue: true }); }
  cb(eim);
}
function initInput() {
  ret.init({ playing: function () { return null; }, isPlayer: function () { return false; }, isLauncher: function () { return false; },
    isInput: function () { return false; }, luna: tvInput, releaseMs: 5, marker: marker, inputThere: function () { return there; } });
}
// A time for what is to stay as it is; what is to change is waited for.
function soon(fn) { setTimeout(fn, 15); }
function until(app, fn) { waitFor(function () { return eim.lastSourceAppId === app; }, fn, app + ' as the last input'); }
initInput();
ret.holdLastInput(IPTV, true);
assert.strictEqual(eim.lastSourceAppId, IPTV);
assert.ok(fs.existsSync(marker), 'marked for tvwebctl and the next start');
ret.holdLastInput(IPTV, false);
ret.holdLastInput(IPTV, true);
soon(function () {
  assert.strictEqual(eim.lastSourceAppId, IPTV, 'kept for the next app');
  ret.holdLastInput(IPTV, false);
  until('com.webos.app.hdmi2', function () {
    assert.deepEqual([eim.lastSourceId, eim.lastSourceAppId], ['HDMI_2', 'com.webos.app.hdmi2'], 'put back');
    ret.holdLastInput(IPTV, true);
    ret.holdLastInput(IPTV, false);
    eim.lastSourceId = 'HDMI_3';
    eim.lastSourceAppId = 'com.webos.app.hdmi3';
    soon(function () {
      assert.strictEqual(eim.lastSourceAppId, 'com.webos.app.hdmi3', 'an input opened meanwhile stays the last one');
      eim.lastSourceId = 'MVPD_IP';
      eim.lastSourceAppId = IPTV;
      fs.writeFileSync(marker, '');
      initInput();
      ret.releaseLeftOver(IPTV);
      until('com.webos.app.hdmi2', function () {
        assert.strictEqual(eim.lastSourceAppId, 'com.webos.app.hdmi2', 'left by a server that stopped');
        assert.ok(!fs.existsSync(marker));
        ret.holdLastInput(IPTV, true);
        ret.leaveLastInput();
        soon(function () {
          assert.strictEqual(eim.lastSourceAppId, IPTV, 'left to the input the TV starts on');
          silent = 2;
          ret.holdLastInput(IPTV, false, true);
          assert.strictEqual(eim.lastSourceAppId, IPTV);
          until('com.webos.app.hdmi2', function () {
            assert.strictEqual(eim.lastSourceAppId, 'com.webos.app.hdmi2', 'tried again where the TV gave no answer');
            eim.lastSourceId = 'MVPD_IP';
            eim.lastSourceAppId = 'com.tvweb.homeinput';
            ret.holdLastInput(IPTV, true);
            there = false;
            var told = false;
            ret.releaseLastInput(IPTV, function () { told = true; });
            assert.strictEqual(eim.lastSourceAppId, 'com.webos.app.hdmi2', 'not one that is gone');
            assert.ok(told);
            console.log('  ✓ Glasshouse IPTV is the last input only while an app opened over it is in front');
            console.log('ALL test-iptvreturn.js assertions passed!');
          });
        });
      });
    });
  });
});
