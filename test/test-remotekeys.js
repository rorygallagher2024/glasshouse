/**
 * test/test-remotekeys.js - The remote's keys are changed through the
 * compositor's key filter chain: a filter put first in
 * com.webos.surfacemanager.keyFilters once, which reads what each key does
 * from the configd value glasshouse.remoteKeys, so a change never rewrites
 * the chain; and only the keys this TV's own filters name are offered
 *
 * Strict ES5: runs on node 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var rk = require('../server/lib/remotekeys');

console.log('Running test-remotekeys.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-remotekeys-' + process.pid);
var stateDir = path.join(dir, 'state');
var filtersDir = path.join(dir, 'KeyFilters');
fs.mkdirSync(dir);
fs.mkdirSync(stateDir);
fs.mkdirSync(filtersDir);
// A TV's filters name Netflix, Prime Video, the Movies button, Guide and two
// colour keys (as webOS 4 names only Yellow and Blue); no Disney+ key.
fs.writeFileSync(path.join(filtersDir, 'systemUi.js'), 'case Qt.Key_Super_L: case WebOS.Key_webOS_Yellow: case WebOS.Key_webOS_Blue: case WebOS.Key_webOS_Recent:');
fs.writeFileSync(path.join(filtersDir, 'appLaunch.js'), 'case WebOS.Key_webOS_Netflix: case WebOS.Key_webOS_Amazon: case WebOS.Key_webOS_USP: case WebOS.Key_webOS_TVGuide:');
fs.writeFileSync(path.join(filtersDir, 'notes.txt'), 'WebOS.Key_webOS_Disneyplus');

var FILTER = path.join(stateDir, 'remotekeys-filter.js');
var MAP = path.join(stateDir, 'remotekeys.json');
var LG = [
  { file: '/usr/lib/qt5/qml/KeyFilters/systemUi.js', handler: 'handleScreenSaver' },
  { file: '/usr/lib/qt5/qml/KeyFilters/appLaunch.js', handler: 'handleHotkeys' }
];
var APPS = [
  { id: 'youtube.leanback.v4', title: 'YouTube', visible: true },
  { id: 'netflix', title: 'Netflix', visible: true },
  { id: 'com.webos.app.hdmi2', title: 'HDMI2', visible: false },
  { id: 'com.webos.app.livetv', title: 'Live TV', visible: true }
];

// configd as the TV has it: the chain, every write to it, and our value.
var tv;
function freshTv() { tv = { chain: LG.slice(), chainWrites: 0, keys: undefined, keysWrites: 0 }; }
freshTv();
function luna(uri, params, cb) {
  var r = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    r.configs = {};
    r.configs[rk.CONFIG_KEY] = tv.chain.slice();
  } else if (uri === 'com.webos.service.config/setConfigs') {
    if (tv.keysWriteFails && params.configs[rk.MAP_KEY]) return process.nextTick(function () { cb({ returnValue: false }); });
    // tv.chainStops: the server stops as it writes the chain, so no answer comes.
    if (tv.chainStops && params.configs[rk.CONFIG_KEY]) return;
    if (params.configs[rk.CONFIG_KEY]) { tv.chain = params.configs[rk.CONFIG_KEY].slice(); tv.chainWrites++; }
    if (params.configs[rk.MAP_KEY]) { tv.keys = JSON.parse(JSON.stringify(params.configs[rk.MAP_KEY])); tv.keysWrites++; }
    if (params.configs['glasshouse.volumeHdr'] !== undefined) tv.hdr = params.configs['glasshouse.volumeHdr'];
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = APPS;
  } else if (uri === 'com.webos.service.settings/getSystemSettings') {
    r.settings = { backlight: String(tv.backlight) };
  } else if (uri === 'com.webos.service.settings/setSystemSettings' && params.settings && params.settings.backlight !== undefined) {
    tv.backlight = Number(params.settings.backlight);
  } else if (uri === 'com.webos.applicationManager/getAppInfo') {
    // A CX has no quick input picker, so no input switcher choice.
    r.returnValue = false;
  } else if (uri === 'com.webos.appInstallService/dev/remove') {
    tv.removed = (tv.removed || []).concat(params.id);
  }
  process.nextTick(function () { cb(r); });
}
// Screenshots, off until switched on (lib/screenshots.js).
var shotsOn = false;
rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
          screenshots: function () { return shotsOn; } });

function exists(p) { try { fs.statSync(p); return true; } catch (e) { return false; } }

// Runs the written filter as the compositor would. Its configd subscription is
// kept, so tell() hands it a value as configd would on a change.
// broken: 'launch' makes the launch throw, 'symbols' leaves WebOS undefined,
// 'timer' leaves genericTimer undefined. expire() runs the timers it set.
// extra: more of the compositor's objects, put over the ones here.
function loadFilter(broken, extra) {
  var launched = [];
  var sent = [];
  var subscribed = null;
  var powerCb = null;
  var mediaCb = null;
  var acbCb = null;
  var timers = [];
  var ctx = {
    genericTimer: { set: function (ms, fn) { timers.push({ ms: ms, fn: fn }); return timers.length; } },
    WebOS: { Key_webOS_Netflix: 1001, Key_webOS_Amazon: 1002, Key_webOS_TVGuide: 1003, Key_webOS_Red: 1004,
             Key_webOS_USP: 1005, Key_webOS_ChannelUp: 1006, Key_webOS_Multikey: 1010, Key_webOS_ScreenRemote: 1011 },
    Qt: { Key_Super_L: 2001, Key_Video: 2002, Key_Meta: 2003 },
    KeyPolicy: { NextPolicy: 'next', Accepted: 'accepted', NotAccepted: 'notAccepted' },
    lunaCall: {
      appId: 'com.webos.surfacemanager',
      // configd's keys, and tvpower's state, which the test sets with power().
      subscribe: function (service, method, payload, cb) {
        if (method === '/power/getPowerState') { powerCb = cb; return; }
        // The player's state, for a Play / Pause key; opened only once one is set. acb is webOS 4's (tv.acb).
        if (method === '/getForegroundAppInfo') {
          if (service === 'com.webos.media') mediaCb = cb;
          else if (tv.acb) acbCb = cb;
          else cb(JSON.stringify({ returnValue: false, errorText: 'Service does not exist: ' + service + '.' }));
          return;
        }
        // The speaker level's own subscription (lib/levelbar.js) is test-levelbar.js's.
        if (JSON.parse(payload).configNames[0] !== rk.MAP_KEY) return;
        subscribed = { service: service, method: method, payload: JSON.parse(payload), cb: cb };
      },
      // sam answers for LG's Home with the type tv.homeType gives.
      send: function (service, method, payload, cb) {
        sent.push({ uri: service + method, payload: JSON.parse(payload) });
        if (method === '/getAppInfo') cb(JSON.stringify({ returnValue: true, appInfo: { type: tv.homeType } }));
        else if (method === '/getSystemSettings' || method === '/setSystemSettings') {
          // tv.deferred holds the answers back, as the settings service is not instant.
          var answer = function () {
            if (method === '/getSystemSettings') return cb(JSON.stringify({ returnValue: true, settings: { backlight: String(tv.backlight) } }));
            tv.backlight = Number(JSON.parse(payload).settings.backlight);
            if (cb) cb(JSON.stringify({ returnValue: true }));
          };
          if (tv.deferred) tv.deferred.push(answer); else answer();
        }
        else if (service === 'org.webosbrew.piccap.service') {
          var piccapAnswer = function () {
            if (method === '/status') return cb && cb(JSON.stringify({ returnValue: true, isRunning: !!tv.piccapRunning }));
            if (method === '/start' || method === '/stop') tv.piccapRunning = method === '/start';
            if (cb) cb(JSON.stringify({ returnValue: true }));
          };
          if (tv.piccapHold && method === '/status') tv.piccapHold.push(piccapAnswer); else piccapAnswer();
        }
        else if (cb) cb(JSON.stringify({ returnValue: true }));
      }
    },
    applicationManager: { launch: function (id, params) {
      if (broken === 'launch') throw new Error('no such app');
      launched.push({ id: id, params: params });
    } },
    console: { info: function () {}, warn: function () {} }
  };
  Object.keys(extra || {}).forEach(function (k) { ctx[k] = extra[k]; });
  if (broken === 'symbols') delete ctx.WebOS;
  if (broken === 'timer') delete ctx.genericTimer;
  vm.runInNewContext(fs.readFileSync(FILTER, 'utf8') + '\nthis.handler = ' + rk.HANDLER + '; this.init = init;', ctx);
  ctx.init();
  function tell(value) {
    var configs = {};
    configs[rk.MAP_KEY] = value;
    subscribed.cb(JSON.stringify({ returnValue: true, configs: configs }));
  }
  tell(tv.keys);
  function expire() { timers.forEach(function (t) { t.fn(); }); }
  function power(state) { powerCb(JSON.stringify({ returnValue: true, state: state })); }
  // The foreground player's playState; a false state is off a player (none playing).
  function playState(state) {
    mediaCb(JSON.stringify({ returnValue: true, foregroundAppInfo: state ? [{ playState: state }] : [] }));
  }
  // The subscription dropping, as when com.webos.media restarts.
  function playStateDrop() { mediaCb(JSON.stringify({ returnValue: false })); }
  return { handle: ctx.handler, launched: launched, sent: sent, subscribed: subscribed, tell: tell,
           timers: timers, expire: expire, power: power,
           playState: playState, playStateDrop: playStateDrop,
           acbs: function (list) { acbCb(JSON.stringify({ returnValue: true, acbs: list })); },
           watchingMedia: function () { return mediaCb !== null; } };
}

// Each step takes next(); a failure ends the run.
var steps = [];
function step(fn) { steps.push(fn); }
function run(i) {
  if (i >= steps.length) return done();
  try {
    steps[i](function () { run(i + 1); });
  } catch (e) {
    console.error('  ✗ ' + e.message);
    process.exit(1);
  }
}
function guard(fn) {
  return function (arg) {
    try { fn(arg); } catch (e) { console.error('  ✗ ' + e.message); process.exit(1); }
  };
}

step(function (next) {
  rk.getRemoteKeys(guard(function (r) {
    assert.strictEqual(r.supported, true);
    assert.deepEqual(r.keys.map(function (k) { return k.key; }), ['netflix', 'amazon', 'movies', 'recent', 'guide', 'red', 'green', 'yellow', 'blue',
      'kbdF1', 'kbdF2', 'kbdF3', 'kbdF4', 'kbdF5', 'kbdF6', 'kbdF7', 'kbdF8', 'kbdF9', 'kbdF10', 'kbdF11', 'kbdF12']);
    assert.ok(r.keys.every(function (k) { return k.action === 'lg' && k.id === ''; }));
    assert.strictEqual(r.inChain, false);
    assert.deepEqual(r.choices.map(function (c) { return c.id; }),
      ['action:screenOff', 'action:powerOff', 'action:brightnessUp', 'action:brightnessDown', 'media:up', 'media:down', 'media:left', 'media:right', 'media:ok', 'media:play', 'media:pause', 'media:playpause', 'media:stop', 'media:rewind', 'media:fastForward',
       'media:volumeUp', 'media:volumeDown', 'media:mute', 'media:red', 'media:green', 'media:yellow', 'media:blue',
       'com.webos.app.hdmi1', 'com.webos.app.hdmi2', 'com.webos.app.livetv',
       'com.webos.app.home', 'netflix', 'youtube.leanback.v4']);
    console.log('  ✓ only the keys the TV\'s filters name are offered, each as LG has it, with the media controls, inputs, Home and apps a key can open');
    next();
  }));
});

var source = null;
step(function (next) {
  rk.setRemoteKey('netflix', 'open', 'youtube.leanback.v4', guard(function (s) {
    assert.strictEqual(s.ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).keys, { netflix: 'youtube.leanback.v4' });
    assert.deepEqual(tv.keys, { keys: { netflix: 'youtube.leanback.v4' } });
    assert.deepEqual(tv.chain[0], { file: FILTER, handler: rk.HANDLER });
    assert.deepEqual(tv.chain.slice(1), LG);
    assert.strictEqual(tv.chainWrites, 1);
    source = fs.readFileSync(FILTER, 'utf8');
    var f = loadFilter();
    assert.deepEqual(f.subscribed.payload, { configNames: [rk.MAP_KEY], subscribe: true });
    assert.strictEqual(f.handle(1001, true, false), 'accepted');
    assert.strictEqual(f.handle(1001, false, false), 'accepted');
    assert.strictEqual(f.handle(1001, true, true), 'accepted');
    assert.deepEqual(f.launched, [{ id: 'youtube.leanback.v4', params: '{}' }]);
    assert.strictEqual(f.handle(1002, true, false), 'next');
    assert.strictEqual(f.handle(2001, true, false), 'next');
    console.log('  ✓ the first key set puts the filter first in the chain, once; it opens the app once per press and consumes the release, and passes every other key on');
    next();
  }));
});

step(function (next) {
  // The Movies button on a 2020 remote: LG's own filters name it USP.
  rk.setRemoteKey('movies', 'open', 'netflix', guard(function (s) {
    assert.strictEqual(s.ok, true);
    var f = loadFilter();
    assert.strictEqual(f.handle(1005, true, false), 'accepted');
    assert.strictEqual(f.handle(1005, true, true), 'accepted');
    assert.strictEqual(f.handle(1005, false, false), 'accepted');
    assert.deepEqual(f.launched, [{ id: 'netflix', params: '{}' }], 'once per press, and the held key does not open it again');
    console.log('  ✓ the Movies button is offered where the TV\'s filters name it, and opens what it is set to once per press');
    next();
  }));
});

step(function (next) {
  var f = loadFilter();
  rk.setRemoteKey('guide', 'nothing', '', guard(function (s) {
    assert.strictEqual(s.ok, true);
    // The chain is not written again: that would reload every filter, LG's
    // included, and open the Game Dashboard on a TV in Game mode.
    assert.strictEqual(tv.chainWrites, 1);
    assert.strictEqual(fs.readFileSync(FILTER, 'utf8'), source);
    assert.deepEqual(tv.keys, { keys: { netflix: 'youtube.leanback.v4', movies: 'netflix', guide: '' } });
    assert.strictEqual(f.handle(1003, true, false), 'next');
    f.tell(tv.keys);
    assert.strictEqual(f.handle(1003, true, false), 'accepted');
    assert.strictEqual(f.launched.length, 0);
    console.log('  ✓ a later change goes to configd only, the filter file and the chain unchanged; the running filter takes it from its subscription');
    next();
  }));
});

step(function (next) {
  var f = loadFilter();
  // A message that cannot be read leaves the keys as they were.
  f.subscribed.cb('not json');
  assert.strictEqual(f.handle(1001, true, false), 'accepted');
  var f2 = loadFilter('launch');
  assert.strictEqual(f2.handle(1001, true, false), 'next');
  var f3 = loadFilter('symbols');
  assert.strictEqual(f3.handle(1001, true, false), 'next');
  assert.strictEqual(f3.handle(2001, true, false), 'next');
  console.log('  ✓ an error in the filter, a failed launch, a key name the firmware lacks or an unreadable value, passes keys on or keeps what was set');
  next();
});

step(function (next) {
  rk.getRemoteKeys(guard(function (r) {
    assert.deepEqual(r.keys.map(function (k) { return k.action + ':' + k.opens; }), ['open:YouTube', 'lg:', 'open:Netflix', 'lg:', 'nothing:',
      'lg:', 'lg:', 'lg:', 'lg:',
      'lg:', 'lg:', 'lg:', 'lg:', 'lg:', 'lg:', 'lg:', 'lg:', 'lg:', 'lg:', 'lg:', 'lg:']);
    assert.strictEqual(r.inChain, true);
    rk.setRemoteKey('disneyplus', 'open', 'netflix', guard(function (s1) {
      assert.strictEqual(s1.ok, false);
      rk.setRemoteKey('red', 'open', 'com.webos.app.browser', guard(function (s2) {
        assert.strictEqual(s2.ok, false);
        assert.deepEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).keys, { netflix: 'youtube.leanback.v4', movies: 'netflix', guide: '' });
        console.log('  ✓ the keys read back with what each does; a key the TV does not have, or an app not on it, is refused and changes nothing');
        next();
      }));
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('red', 'open', 'media:pause', guard(function (s1) {
    assert.strictEqual(s1.ok, true);
    rk.setRemoteKey('amazon', 'open', 'media:stop', guard(function (s2) {
      assert.strictEqual(s2.ok, true);
      rk.setRemoteKey('amazon', 'open', 'media:eject', guard(function (s3) {
        assert.strictEqual(s3.ok, false);
        var keyCodes = function (f) {
          return f.sent.filter(function (m) { return m.uri === 'com.webos.service.networkinput/test/sendKeyCode'; })
            .map(function (m) { return m.payload.keyCode; });
        };
        var f = loadFilter();
        assert.strictEqual(f.handle(1002, true, false), 'accepted');
        assert.strictEqual(f.handle(1002, false, false), 'accepted');
        assert.deepEqual(keyCodes(f), [128]);
        assert.strictEqual(f.handle(1004, true, false), 'accepted');
        assert.deepEqual(keyCodes(f), [128, 119]);
        assert.strictEqual(f.launched.length, 0);
        // Volume repeats while held, as the remote's own key does; mute does not.
        f.tell({ keys: { amazon: 'media:volumeUp', red: 'media:mute' } });
        f.handle(1002, true, false);
        f.handle(1002, true, true);
        f.handle(1002, false, false);
        f.handle(1004, true, false);
        f.handle(1004, true, true);
        assert.deepEqual(keyCodes(f).slice(2), [115, 115, 113]);
        // OK is KEY_ENTER, once per press and not while held, for a remote
        // whose own OK is the scroll wheel's press (#1513).
        f.tell({ keys: { red: 'media:ok' } });
        f.handle(1004, true, false);
        f.handle(1004, true, true);
        f.handle(1004, false, false);
        assert.deepEqual(keyCodes(f).slice(5), [28]);
        // Colour key target (#2164): sends evdev code (398-401) and passes the injected key through once
        // even when that colour key itself is remapped.
        f.tell({ keys: { amazon: 'media:red', red: 'media:blue' } });
        assert.strictEqual(f.handle(1002, true, false), 'accepted');
        assert.deepEqual(keyCodes(f).slice(6), [398]);
        assert.strictEqual(f.handle(1004, true, false), 'next');
        assert.strictEqual(f.handle(1004, false, false), 'next');
        assert.deepEqual(keyCodes(f).slice(6), [398]);
        rk.getRemoteKeys(guard(function (r) {
          var red = r.keys.filter(function (k) { return k.key === 'red'; })[0];
          assert.strictEqual(red.action, 'open');
          assert.strictEqual(red.opens, 'Pause');
          rk.setRemoteKey('red', 'lg', '', guard(function () {
            rk.setRemoteKey('amazon', 'lg', '', guard(function () {
              assert.deepEqual(tv.keys.keys, { netflix: 'youtube.leanback.v4', movies: 'netflix', guide: '' });
              console.log('  ✓ a key set to OK or a media control sends its key code once per press, or while held for volume; an unknown control is refused');
              next();
            }));
          }));
        }));
      }));
    }));
  }));
});

// Play / Pause pauses only while the foreground player is playing, plays for any
// other player state, and off a player sends OK on an HDMI input (where it
// reaches the device over CEC) and play elsewhere. It reads com.webos.media
// through a subscription the filter opens only once a key is set, and re-opens
// after a drop so a stale state cannot send pause for ever.
step(function (next) {
  var keyCodes = function (f) {
    return f.sent.filter(function (m) { return m.uri === 'com.webos.service.networkinput/test/sendKeyCode'; })
      .map(function (m) { return m.payload.keyCode; });
  };
  var f = loadFilter();
  assert.strictEqual(f.watchingMedia(), false, 'com.webos.media is left alone until a Play / Pause key is set');
  rk.setRemoteKey('red', 'open', 'media:playpause', guard(function (s) {
    assert.strictEqual(s.ok, true);
    f = loadFilter();
    assert.strictEqual(f.watchingMedia(), true, 'the subscription opens once a Play / Pause key is set');
    // Playing: pause (119). Held keys do not toggle again.
    f.playState('playing');
    f.handle(1004, true, false);
    f.handle(1004, true, true);
    assert.deepEqual(keyCodes(f), [119]);
    // Paused, and any in-between state (buffering), send play (207), not pause.
    f.playState('paused');
    f.handle(1004, true, false);
    f.playState('buffering');
    f.handle(1004, true, false);
    assert.deepEqual(keyCodes(f), [119, 207, 207]);
    // Off a player with no HDMI input in front: play, never OK (no menu select).
    f.playState(false);
    f.handle(1004, true, false);
    assert.deepEqual(keyCodes(f), [119, 207, 207, 207]);
    // A dropped subscription forgets the state: a player last seen playing does
    // not send pause for ever, and the next press re-subscribes.
    f.playState('playing');
    f.playStateDrop();
    f.handle(1004, true, false);
    assert.deepEqual(keyCodes(f), [119, 207, 207, 207, 207], 'play, not a stale pause');
    f.playState('playing');
    f.handle(1004, true, false);
    assert.deepEqual(keyCodes(f).slice(5), [119], 're-subscribed after the drop');
    // Off a player on an HDMI input: OK (28 = KEY_ENTER), which CEC carries on.
    var hdmi = loadFilter(null, { global: { isForegroundApp: function (id) { return id === 'com.webos.app.hdmi2'; } } });
    hdmi.playState(false);
    hdmi.handle(1004, true, false);
    assert.deepEqual(keyCodes(hdmi), [28]);
    // A player in front still pauses there, whatever the input: HDMI only decides
    // the off-a-player case.
    hdmi.playState('playing');
    hdmi.handle(1004, true, false);
    assert.deepEqual(keyCodes(hdmi), [28, 119]);
    // webOS 4 has no such call in com.webos.media, and acb says it. Live TV and an
    // HDMI input are always playing there, and are no player to pause.
    // Its filter hears nothing from com.webos.media, not even an error.
    tv.acb = true;
    var old = loadFilter();
    tv.acb = false;
    old.acbs([{ playerType: 'video', playStateNow: 'playing' }]);
    old.handle(1004, true, false);
    old.acbs([{ playerType: 'video', playStateNow: 'paused' }]);
    old.handle(1004, true, false);
    old.acbs([{ playerType: 'external input', playStateNow: 'playing' }]);
    old.handle(1004, true, false);
    old.acbs([{ playerType: 'tv', playStateNow: 'playing' }]);
    old.handle(1004, true, false);
    old.acbs([]);
    old.handle(1004, true, false);
    assert.deepEqual(keyCodes(old), [119, 207, 28, 207, 207]);
    // With acb answering, com.webos.media is not listened to.
    old.playState('playing');
    old.handle(1004, true, false);
    assert.strictEqual(keyCodes(old)[5], 207);
    // Set to a hold alone, the player is followed before the first one.
    var held = loadFilter();
    held.tell({ keys: { red: 'netflix' } });
    held.tell({ keys: {}, holds: { red: 'media:playpause' } });
    assert.strictEqual(held.watchingMedia(), true, 'a hold follows the player too');
    rk.setRemoteKey('red', 'lg', '', guard(function () {
      console.log('  ✓ Play / Pause pauses only while playing, plays for any other state, sends OK off a player on HDMI and play elsewhere, re-subscribing after a drop, on webOS 4 and for a hold too');
      next();
    }));
  }));
});

// #1085: one press blanks the panel, as the dashboard's Screen off does. The
// key's release woke a C2 when the press blanked it, so the release blanks it.
step(function (next) {
  rk.setRemoteKey('red', 'open', 'action:screenOff', guard(function (s) {
    assert.strictEqual(s.ok, true);
    var f = loadFilter();
    var offs = function () { return f.sent.filter(function (m) { return m.uri === 'com.webos.service.tvpower/power/turnOffScreen'; }).length; };
    f.power('Active');
    assert.strictEqual(f.handle(1004, true, false), 'accepted');
    assert.strictEqual(f.handle(1004, true, true), 'accepted');
    assert.strictEqual(offs(), 0, 'not on the press, nor while held');
    assert.strictEqual(f.handle(1004, false, false), 'accepted');
    assert.strictEqual(offs(), 1, 'on the release, once');
    assert.strictEqual(f.launched.length, 0);
    // With the screen off, the press wakes it, and its release does not blank it again,
    // though tvpower reports Active again before the release.
    f.power('Screen Off');
    f.handle(1004, true, false);
    f.power('Active');
    f.handle(1004, false, false);
    assert.strictEqual(offs(), 1);
    // A release with no press seen, such as one held over from before the filter loaded, does nothing.
    f.handle(1004, false, false);
    assert.strictEqual(offs(), 1);
    rk.getRemoteKeys(guard(function (r) {
      var red = r.keys.filter(function (k) { return k.key === 'red'; })[0];
      assert.strictEqual(red.opens, 'Screen off');
      rk.setRemoteKey('red', 'lg', '', guard(function () {
        console.log('  ✓ a key set to Screen off blanks the panel on its release, and a press while it is off only wakes it');
        next();
      }));
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function (up) {
    assert.strictEqual(up.ok, true);
    rk.setRemoteKey('netflix', 'open', 'action:brightnessDown', guard(function (down) {
      assert.strictEqual(down.ok, true);
      var f = loadFilter();
      var writes = function () { return f.sent.filter(function (m) { return m.uri === 'com.webos.service.settings/setSystemSettings'; }).length; };
      var reads = function () { return f.sent.filter(function (m) { return m.uri === 'com.webos.service.settings/getSystemSettings'; }).length; };
      // expire() runs every timer set so far; one tick runs those waiting and drops them.
      var tick = function () { var n = f.timers.length; f.expire(); f.timers.splice(0, n); };
      f.timers.length = 0;
      tv.backlight = 50;
      assert.strictEqual(f.handle(1004, true, false), 'accepted');
      assert.strictEqual(tv.backlight, 60, 'up one step on the press');
      // This remote sends no auto-repeat: the filter's own timer repeats while the key is down.
      f.handle(1004, true, true);
      assert.strictEqual(tv.backlight, 60, 'an auto-repeat is not a second press');
      tick();
      assert.strictEqual(tv.backlight, 70, 'a held key steps again on the timer');
      tick();
      assert.strictEqual(tv.backlight, 80, 'and again');
      assert.strictEqual(reads(), 1, 'a held key reads the level once, on the press; its repeats go on from what it wrote');
      f.handle(1004, false, false);
      assert.strictEqual(tv.backlight, 80, 'the release itself steps nothing');
      tick();
      assert.strictEqual(tv.backlight, 80, 'no step once the key is up');
      tv.backlight = 90;
      f.handle(1004, true, false);
      assert.strictEqual(tv.backlight, 100);
      assert.strictEqual(reads(), 2, 'a new press reads the level again');
      tick();
      assert.strictEqual(tv.backlight, 100, 'stops at the end of the range');
      f.handle(1004, false, false);
      tv.backlight = 50;
      f.handle(1004, true, false);
      f.handle(1004, false, false);
      assert.strictEqual(tv.backlight, 60);
      // A tap soon after another: the first press's timer must not step again.
      f.timers.length = 0;
      tv.backlight = 50;
      f.handle(1004, true, false);
      f.handle(1004, false, false);
      f.handle(1004, true, false);
      assert.strictEqual(tv.backlight, 70, 'the second tap is one step');
      // The first press's repeat timer fires with the second key still down: it must do nothing,
      // so only the second press's own repeat adds a step.
      tick();
      assert.strictEqual(tv.backlight, 80, 'a timer left from the first tap does not step again');
      f.handle(1004, false, false);
      // Taps while a step is still being written each count, one after another.
      f.timers.length = 0;
      tv.backlight = 50;
      tv.deferred = [];
      [1, 2, 3, 4].forEach(function () { f.handle(1004, true, false); f.handle(1004, false, false); });
      while (tv.deferred.length) tv.deferred.shift()();
      tv.deferred = null;
      tick();
      assert.strictEqual(tv.backlight, 90, 'four quick taps are four steps');
      assert.strictEqual(f.launched.length, 0, 'opens no app');
      tv.backlight = 98;
      f.handle(1004, true, false);
      assert.strictEqual(tv.backlight, 100, 'clamped to 100');
      var before = writes();
      f.handle(1004, true, false);
      assert.strictEqual(writes(), before, 'nothing written at the top');
      tv.backlight = 3;
      f.handle(1001, true, false);
      assert.strictEqual(tv.backlight, 0, 'down clamped to 0');
      rk.getRemoteKeys(guard(function (r) {
        assert.ok(r.choices.some(function (c) { return c.id === 'action:brightnessUp'; }));
        var red = r.keys.filter(function (k) { return k.key === 'red'; })[0];
        assert.strictEqual(red.opens, 'Brightness up');
        rk.setRemoteKey('red', 'lg', '', guard(function () {
          rk.setRemoteKey('netflix', 'lg', '', guard(function () {
            console.log('  ✓ Brightness up and down step the panel brightness in the filter, repeat while held, and stop at 0 and 100');
            next();
          }));
        }));
      }));
    }));
  }));
});

// On webOS 4 the compositor's lunaCall.send cancels its request at once and
// never calls back (#1815): the filter asks the server to step the brightness,
// and uses its own calls only where the server does not answer.
step(function (next) {
  rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function () {
    var posts = [];
    function ServerXhr() {}
    ServerXhr.down = false;
    ServerXhr.prototype.open = function (method, url) { this.method = method; this.url = url; };
    ServerXhr.prototype.setRequestHeader = function () {};
    ServerXhr.prototype.send = function (body) {
      var x = this, b = JSON.parse(body);
      posts.push({ url: x.url, body: b });
      if (ServerXhr.down) { x.readyState = 4; x.status = 0; x.responseText = ''; return x.onreadystatechange(); }
      rk.brightnessFromFilter(b.delta, b.from, function (r) {
        x.readyState = 4;
        x.status = r && r.ok ? 200 : 502;
        x.responseText = JSON.stringify(r);
        x.onreadystatechange();
      });
    };
    var f = loadFilter(null, { XMLHttpRequest: ServerXhr });
    var here = function () { return f.sent.filter(function (m) { return /^com\.webos\.service\.settings\//.test(m.uri); }).length; };
    var tick = function () { var n = f.timers.length; f.expire(); f.timers.splice(0, n); };
    f.timers.length = 0;
    tv.backlight = 50;
    f.handle(1004, true, false);
    setTimeout(guard(function () {
      assert.strictEqual(tv.backlight, 60, 'stepped by the server');
      assert.ok(/:\d+\/api\/remotekeys\/brightness$/.test(posts[0].url));
      assert.deepEqual(posts[0].body, { delta: 10, from: null }, 'the press asks it to read the level');
      assert.strictEqual(here(), 0, 'the compositor made no settings call of its own');
      tick();
      setTimeout(guard(function () {
        assert.strictEqual(tv.backlight, 70, 'a held key steps again');
        assert.strictEqual(posts[1].body.from, 60, 'from the level the server gave');
        f.handle(1004, false, false);
        tv.backlight = 95;
        f.handle(1004, true, false);
        setTimeout(guard(function () {
          assert.strictEqual(tv.backlight, 100);
          var asked = posts.length;
          tick();
          setTimeout(guard(function () {
            assert.strictEqual(posts.length, asked, 'at the top, the held key stops');
            f.handle(1004, false, false);
            // The server not answering: the compositor's own calls, as before.
            ServerXhr.down = true;
            f.timers.length = 0;
            tv.backlight = 50;
            f.handle(1004, true, false);
            f.handle(1004, false, false);
            assert.strictEqual(tv.backlight, 60, 'stepped by the compositor itself');
            assert.ok(here() > 0);
            rk.setRemoteKey('red', 'lg', '', guard(function () {
              console.log('  ✓ Brightness keys are stepped by the server, the filter\'s own calls only where it does not answer (#1815)');
              next();
            }));
          }), 30);
        }), 30);
      }), 30);
    }), 30);
  }));
});

// On webOS 4 the filter's XMLHttpRequest reaches the server but never hears
// back (an OLED65B8SLC, 4.4.3), so the filter only says when a Brightness key
// goes down and up, and the server steps it, repeats it while held and opens
// the bar. Elsewhere the filter is told nothing of it.
step(function (next) {
  var launches = [];
  function lunaSeen(uri, params, cb) {
    if (uri === 'com.webos.applicationManager/launch') launches.push(params);
    luna(uri, params, cb);
  }
  function setUp(version) {
    rk.init({ luna: lunaSeen, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
              webosVersion: version, inputBarApp: function (action, cb) { cb({ ok: true }); }, inputBarAllowed: function () { return true; },
              holdFirstMs: 40, holdRepeatMs: 20 });
  }
  setUp('9.2.2');
  rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function () {
    assert.strictEqual(tv.keys.serverHolds, undefined, 'not on webOS 9');
    setUp('4.4.3');
    rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function () {
      assert.strictEqual(tv.keys.serverHolds, true, 'on webOS 4');
      var posts = [];
      function DeafXhr() {}
      DeafXhr.prototype.open = function (method, url) { this.url = url; };
      DeafXhr.prototype.setRequestHeader = function () {};
      DeafXhr.prototype.onreadystatechange = null;
      DeafXhr.prototype.send = function (body) {
        var b = JSON.parse(body);
        posts.push({ url: this.url, body: b });
        // Reaches the server; its answer never reaches the filter.
        rk.brightnessHoldFromFilter(b, function () {});
      };
      var f = loadFilter(null, { XMLHttpRequest: DeafXhr });
      tv.backlight = 50;
      launches.length = 0;
      f.handle(1004, true, false);
      assert.ok(/:\d+\/api\/remotekeys\/brightness\/hold$/.test(posts[0].url));
      assert.strictEqual(posts[0].body.delta, 10);
      var press = posts[0].body.press;
      setTimeout(guard(function () {
        assert.strictEqual(tv.backlight, 60, 'the press steps at once');
        assert.strictEqual(launches.length, 1, 'the bar opens');
        assert.strictEqual(launches[0].id, 'com.tvweb.inputbar');
        assert.deepEqual(launches[0].params, { glasshouse: 'osd', kind: 'brightness', level: 60, style: 'lg' });
        setTimeout(guard(function () {
          assert.ok(tv.backlight >= 80, 'held, it repeats: ' + tv.backlight);
          assert.strictEqual(launches.length, 1, 'once for the press');
          f.handle(1004, false, false);
          assert.deepEqual(posts[posts.length - 1].body, { release: press });
          var held = tv.backlight;
          setTimeout(guard(function () {
            assert.strictEqual(tv.backlight, held, 'the release stops it');
            assert.strictEqual(f.sent.filter(function (m) { return /^com\.webos\.service\.settings\//.test(m.uri); }).length, 0, 'no settings call of the compositor\'s own');
            // A release that comes before its press: one step.
            tv.backlight = 50;
            rk.brightnessHoldFromFilter({ release: 500 }, function () {});
            rk.brightnessHoldFromFilter({ delta: -10, press: 500 }, function () {});
            // Two quick taps, each counting.
            setTimeout(guard(function () {
              assert.strictEqual(tv.backlight, 40, 'one step');
              f.handle(1004, true, false);
              f.handle(1004, false, false);
              f.handle(1004, true, false);
              f.handle(1004, false, false);
              setTimeout(guard(function () {
                assert.strictEqual(tv.backlight, 60, 'two taps, two steps');
                // Held at the top, it stops there.
                tv.backlight = 95;
                f.handle(1004, true, false);
                setTimeout(guard(function () {
                  assert.strictEqual(tv.backlight, 100);
                  f.handle(1004, false, false);
                  setUp('');
                  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir });
                  rk.setRemoteKey('red', 'lg', '', guard(function () {
                    console.log('  ✓ on webOS 4 the server steps a Brightness key, repeats it while held and opens the bar, as the filter hears no answer');
                    next();
                  }));
                }), 150);
              }), 60);
            }), 30);
          }), 120);
        }), 110);
      }), 15);
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function () {
    rk.getRemoteKeys(guard(function (before) {
      assert.strictEqual(before.brightnessStep, 10, 'ten points unless set');
      var refused = 0;
      var bad = [0, 51, 2.5, 'x', -5];
      (function refuse(i) {
        if (i === bad.length) return accepted();
        rk.setBrightnessStep(bad[i], guard(function (r) {
          assert.strictEqual(r.ok, false, String(bad[i]) + ' refused');
          refuse(i + 1);
        }));
      })(0);
      function accepted() {
        rk.setBrightnessStep(20, guard(function (r) {
          assert.strictEqual(r.ok, true);
          assert.strictEqual(tv.keys.brightnessStep, 20, 'sent to the filter with the keys');
          var f = loadFilter();
          tv.backlight = 30;
          f.handle(1004, true, false);
          assert.strictEqual(tv.backlight, 50, 'the filter steps by the set size');
          // Kept through a change of keys, and by a later update of the filter.
          rk.setRemoteKey('netflix', 'open', 'action:brightnessDown', guard(function () {
            assert.strictEqual(tv.keys.brightnessStep, 20);
            rk.getRemoteKeys(guard(function (after) {
              assert.strictEqual(after.brightnessStep, 20);
              rk.setRemoteKey('netflix', 'lg', '', guard(function () {
                rk.setRemoteKey('red', 'lg', '', guard(function () {
                  rk.setBrightnessStep(10, guard(function () {
                    console.log('  ✓ the brightness step is a setting from 1 to 50 that the filter follows and a change of keys keeps');
                    next();
                  }));
                }));
              }));
            }));
          }));
        }));
      }
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('red', 'open', 'action:powerOff', guard(function (s) {
    assert.strictEqual(s.ok, true);
    var f = loadFilter();
    var powerOffRequests = function () { return f.sent.filter(function (m) { return m.uri === 'com.webos.service.tvpower/power/powerOff'; }); };
    f.power('Active');
    assert.strictEqual(f.handle(1004, false, false), 'accepted');
    assert.strictEqual(powerOffRequests().length, 0, 'a release without a press does nothing');
    f.handle(1004, true, true);
    f.handle(1004, false, false);
    assert.strictEqual(powerOffRequests().length, 0, 'a repeat without a press does not arm the key');
    assert.strictEqual(f.handle(1004, true, false), 'accepted');
    assert.strictEqual(f.handle(1004, true, true), 'accepted');
    assert.strictEqual(powerOffRequests().length, 0, 'not on the press or while held');
    f.handle(1004, false, false);
    f.handle(1004, false, false);
    assert.strictEqual(powerOffRequests().length, 1, 'one power-off request on release');
    assert.deepEqual(powerOffRequests()[0].payload, { reason: 'remoteKey' });
    assert.strictEqual(f.launched.length, 0);
    assert.strictEqual(f.handle(9999, true, false), 'next');
    f.power('Screen Off');
    f.handle(1004, true, false);
    f.handle(1004, false, false);
    assert.strictEqual(powerOffRequests().length, 2, 'also switches off with the panel already blank');
    ['ScreenOff', 'Screen Saver', 'ScreenSaver', 'On'].forEach(function (state) {
      var before = powerOffRequests().length;
      f.power(state);
      f.handle(1004, true, false);
      f.handle(1004, false, false);
      assert.strictEqual(powerOffRequests().length, before + 1, 'switches off in ' + state);
    });
    var beforeWake = powerOffRequests().length;
    f.power('Active Standby');
    f.handle(1004, true, false);
    f.power('Active');
    f.handle(1004, false, false);
    assert.strictEqual(powerOffRequests().length, beforeWake, 'a press waking from standby does not switch off again');
    f.handle(1004, true, false);
    f.tell({ keys: { red: 'action:powerOff' } });
    f.handle(1004, false, false);
    assert.strictEqual(powerOffRequests().length, beforeWake, 'changing the mappings cancels a pending release');
    rk.getRemoteKeys(guard(function (r) {
      var red = r.keys.filter(function (k) { return k.key === 'red'; })[0];
      assert.strictEqual(red.opens, 'Power off');
      rk.setRemoteKey('red', 'lg', '', guard(function () {
        console.log('  ✓ Power off requests standby once on release, including with a blank panel, and does not undo a wake');
        next();
      }));
    }));
  }));
});

step(function (next) {
  var captures = [], watching = false, keyTablePath = path.join(stateDir, 'capture-keys');
  fs.writeFileSync(keyTablePath, '<IR_KEY_GUIDE> = 370; // Qt::Key_webOS_TVGuide=0x01200039\n');
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, keyTablePath: keyTablePath,
    screenshots: function () { return shotsOn; },
    takeScreenshot: function (id) { captures.push(id); },
    watchScreenshotKeys: function (on) { watching = on; }
  });
  rk.getRemoteKeys(guard(function (off) {
    assert.strictEqual(off.choices.some(function (c) { return c.kind === 'capture'; }), false);
    shotsOn = true;
    var red = 'capture:DISPLAY:1920x1080', guide = 'capture:VIDEO:960x540';
    rk.setRemoteKey('red', 'open', 'capture:DISPLAY:1280x720', guard(function (invalid) {
      assert.strictEqual(invalid.ok, false);
      rk.setRemoteKey('red', 'open', red, guard(function (set) {
        assert.strictEqual(set.ok, true);
        assert.strictEqual(watching, true);
        assert.strictEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).keys.red, red);
        var f = loadFilter();
        assert.strictEqual(f.handle(1004, true, false), 'accepted');
        assert.deepEqual(f.sent, [], 'the compositor consumes the mapping without capturing');
        rk.handleScreenshotKey(401);
        rk.handleScreenshotKey(398);
        assert.deepEqual(captures, [red], 'reuse the existing mapping for the color key');
        rk.setRemoteKey('guide', 'open', guide, guard(function (setGuide) {
          assert.strictEqual(setGuide.ok, true);
          rk.handleScreenshotKey(362);
          assert.deepEqual(captures, [red, guide], 'reuse the LG key table for other buttons');
          shotsOn = false;
          rk.screenshotsChanged(false, guard(function (disabled) {
            assert.strictEqual(disabled.ok, true);
            assert.strictEqual(watching, false);
            rk.handleScreenshotKey(398);
            assert.deepEqual(captures, [red, guide]);
            var savedKeys = JSON.parse(fs.readFileSync(MAP, 'utf8')).keys;
            assert.strictEqual(savedKeys.red, undefined);
            assert.strictEqual(savedKeys.guide, undefined);
            fs.unlinkSync(keyTablePath);
            console.log('  ✓ physical screenshot bindings use evdev codes, consume the mapped key and stop when switched off');
            next();
          }));
        }));
      }));
    }));
  }));
});

// Mapped MQTT actions follow the remapper's press/hold decision, including
// buttons that have no raw evdev event.
step(function (next) {
  var mqtt = false, events = [];
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir,
    homeAssistant: function () { return mqtt; },
    onHomeAssistantButton: function (button, action) { events.push({ button: button, action: action }); }
  });
  rk.getRemoteKeys(guard(function (off) {
    assert.ok(!off.choices.some(function (c) { return c.id === 'action:homeAssistant'; }));
    mqtt = true;
    rk.getRemoteKeys(guard(function (on) {
      assert.ok(on.keys.some(function (k) { return k.key === 'guide' && k.homeAssistant; }));
      assert.ok(on.choices.some(function (c) { return c.id === 'action:homeAssistant' && !c.pressOnly; }));
      rk.setRemoteKey('guide', 'open', 'action:homeAssistant', guard(function (press) {
        assert.strictEqual(press.ok, true);
        rk.setRemoteKey('guide', 'open', 'action:homeAssistant', guard(function (hold) {
          assert.strictEqual(hold.ok, true);
          assert.strictEqual(rk.homeAssistantMapped('guide'), true);
          var requests = [];
          var f = loadFilter(null, { XMLHttpRequest: function () {
            this.open = function (method, url) { assert.ok(/home-assistant$/.test(url)); };
            this.setRequestHeader = function () {};
            this.send = function (json) {
              var body = JSON.parse(json);
              requests.push({ button: body.button, action: body.action });
              assert.strictEqual(rk.homeAssistantFromFilter(body.button, body.action, body.hold), true);
            };
          } });
          f.timers.length = 0;
          f.handle(1003, true, false);
          assert.strictEqual(requests.length, 0, 'wait for release or hold');
          f.handle(1003, false, false);
          assert.deepEqual(requests, [{ button: 'guide', action: 'press' }]);
          f.handle(1003, true, false);
          f.expire();
          f.handle(1003, true, true);
          assert.deepEqual(requests, [{ button: 'guide', action: 'press' }, { button: 'guide', action: 'hold_start' }], 'hold starts before release');
          f.handle(1003, false, false);
          f.handle(1003, false, false);
          assert.deepEqual(requests, [{ button: 'guide', action: 'press' }, { button: 'guide', action: 'hold_start' }, { button: 'guide', action: 'hold_stop' }]);
          assert.deepEqual(events, requests);
          assert.strictEqual(f.launched.length, 0);
          // Some remotes send a distinct key for the hold itself.
          requests.length = 0;
          events.length = 0;
          var held = loadFilter(null, {
            WebOS: { Key_webOS_TVGuide: 1003, Key_webOS_ProgramList: 1007 },
            XMLHttpRequest: function () {
              this.open = function () {};
              this.setRequestHeader = function () {};
              this.send = function (json) {
                var body = JSON.parse(json);
                requests.push({ button: body.button, action: body.action });
                assert.strictEqual(rk.homeAssistantFromFilter(body.button, body.action, body.hold), true);
              };
            }
          });
          held.handle(1007, true, false);
          held.handle(1007, true, true);
          assert.deepEqual(requests, [{ button: 'guide', action: 'hold_start' }]);
          held.handle(1007, false, false);
          held.handle(1007, false, false);
          assert.deepEqual(requests, [{ button: 'guide', action: 'hold_start' }, { button: 'guide', action: 'hold_stop' }]);
          assert.deepEqual(events, requests);
          // A fresh physical down recovers if the previous up never arrived.
          requests.length = 0;
          events.length = 0;
          f.handle(1003, true, false);
          f.expire();
          f.handle(1003, true, false);
          f.expire();
          f.handle(1003, false, false);
          assert.deepEqual(events.map(function (e) { return e.action; }), ['hold_start', 'hold_stop', 'hold_start', 'hold_stop']);
          // webOS 4 sends requests without any reply callbacks. Reorder a
          // quick release ahead of its start, as independent requests can do.
          var pending = [];
          var delayed = loadFilter(null, { XMLHttpRequest: function () {
            this.open = function () {};
            this.setRequestHeader = function () {};
            this.send = function (json) { pending.push(JSON.parse(json)); };
          } });
          delayed.timers.length = 0;
          delayed.handle(1003, true, false);
          delayed.expire();
          delayed.handle(1003, false, false);
          assert.strictEqual(pending.length, 2, 'release does not depend on reply callbacks');
          assert.strictEqual(pending[0].hold, pending[1].hold, 'start and stop share a hold id');
          events.length = 0;
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop', pending[1].hold), true);
          assert.strictEqual(events.length, 0, 'an early stop waits for its paired start');
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_start', pending[0].hold), true);
          assert.deepEqual(events, [{ button: 'guide', action: 'hold_start' }, { button: 'guide', action: 'hold_stop' }]);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_start', pending[0].hold), false, 'no replay of completed holds');
          events.length = 0;
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_start', '1:0:1'), true);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_start', '1:0:2'), true, 'a lost stop cannot suppress the next hold');
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop', '1:0:1'), false, 'late old stop cannot stop the new hold');
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop', '1:0:2'), true);
          assert.deepEqual(events.map(function (e) { return e.action; }), ['hold_start', 'hold_stop', 'hold_start', 'hold_stop']);
          events.length = 0;
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop', '2:0:1'), true);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_start', '2:0:2'), true);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_start', '2:0:1'), false, 'a delayed older start cannot terminate a newer hold');
          assert.deepEqual(events.map(function (e) { return e.action; }), ['hold_start']);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop', '2:0:2'), true);
          assert.deepEqual(events.map(function (e) { return e.action; }), ['hold_start', 'hold_stop']);
          events.length = 0;
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_start', '3:0:1'), true);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop', '3:0:2'), true);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop', '3:0:1'), true, 'a matching stop still closes an active hold below the watermark');
          assert.deepEqual(events.map(function (e) { return e.action; }), ['hold_start', 'hold_stop']);
          assert.strictEqual(rk.homeAssistantFromFilter('red', 'press'), false);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'release'), false);
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'hold_stop'), false, 'no second stop');
          // With only the hold set, a short press still reaches Home Assistant,
          // beside what the press does on the TV; a hold sends no press.
          var both = fs.readFileSync(MAP, 'utf8');
          fs.writeFileSync(MAP, JSON.stringify({ keys: { guide: 'netflix' }, holds: { guide: 'action:homeAssistant', info: 'action:homeAssistant' } }));
          requests.length = 0;
          events.length = 0;
          var holdOnly = loadFilter(null, { XMLHttpRequest: function () {
            this.open = function () {};
            this.setRequestHeader = function () {};
            this.send = function (json) {
              var body = JSON.parse(json);
              assert.strictEqual(rk.homeAssistantFromFilter(body.button, body.action, body.hold), true);
            };
          } });
          holdOnly.tell({ keys: { guide: 'netflix' }, holds: { guide: 'action:homeAssistant' } });
          holdOnly.timers.length = 0;
          holdOnly.handle(1003, true, false);
          holdOnly.handle(1003, false, false);
          assert.deepEqual(events, [{ button: 'guide', action: 'press' }]);
          assert.strictEqual(holdOnly.launched.length, 1, 'the press keeps its own action');
          holdOnly.handle(1003, true, false);
          holdOnly.expire();
          holdOnly.handle(1003, false, false);
          assert.deepEqual(events.map(function (e) { return e.action; }), ['press', 'hold_start', 'hold_stop']);
          assert.strictEqual(rk.homeAssistantFromFilter('info', 'press'), false, 'no press from a button that never reported one');
          fs.writeFileSync(MAP, both);
          mqtt = false;
          assert.strictEqual(rk.homeAssistantFromFilter('guide', 'press'), false);
          rk.setRemoteKey('guide', 'lg', '', guard(function () {
            rk.setRemoteKey('guide', 'lg', '', guard(function () { next(); }), true);
          }));
        }), true);
      }));
    }));
  }));
});

step(function (next) {
  var savedMap = fs.readFileSync(MAP, 'utf8');
  var swapped = [];
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir,
    homeAssistant: function () { return true; },
    pairedRemote: function () { return { swappedHolds: swapped }; }
  });
  function map(keys, holds) { fs.writeFileSync(MAP, JSON.stringify({ keys: keys, holds: holds })); }
  assert.strictEqual(rk.homeAssistantSupported(), true, 'JavaScript mappings do not need a raw input device');
  map({}, { input: 'action:homeAssistant' });
  assert.strictEqual(rk.homeAssistantMapped('homehub'), true, 'held Input arrives as Home Hub');
  map({ homehub: 'youtube.leanback.v4' }, { input: 'action:homeAssistant' });
  assert.strictEqual(rk.homeAssistantMapped('homehub'), false, 'an explicitly mapped alias keeps precedence');
  map({ guide: 'action:homeAssistant' }, {});
  swapped = ['guide'];
  assert.strictEqual(rk.homeAssistantMapped('guide'), false, 'the own code is the hold on a swapped remote');
  assert.strictEqual(rk.homeAssistantMapped('programlist'), true, 'the alias is its mapped short press');
  map({ guide: 'youtube.leanback.v4' }, { guide: 'action:homeAssistant' });
  assert.strictEqual(rk.homeAssistantMapped('guide'), true);
  assert.strictEqual(rk.homeAssistantMapped('programlist'), false, 'the alias opens the press app');
  swapped = [];
  map({}, { guide: 'action:homeAssistant' });
  assert.strictEqual(rk.homeAssistantMapped('programlist'), true, 'a normal held Guide uses List');
  fs.writeFileSync(MAP, savedMap);
  next();
});

// A key can open LG's signal info overlay (tvhotkey, "freesync-info"), once on the press.
step(function (next) {
  // Not offered where the hotkey app has no signal info, as on webOS 4.
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1' }, stateDir: stateDir, filtersDir: filtersDir, signalInfo: function () { return false; } });
  rk.getRemoteKeys(guard(function (r) {
    assert.ok(!r.choices.some(function (c) { return c.id === 'action:signalInfo'; }), 'not offered without the overlay');
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1' }, stateDir: stateDir, filtersDir: filtersDir, signalInfo: function () { return true; } });
  rk.getRemoteKeys(guard(function (r2) {
    assert.ok(r2.choices.some(function (c) { return c.id === 'action:signalInfo'; }), 'offered with it');
  rk.setRemoteKey('red', 'open', 'action:signalInfo', guard(function (s) {
    assert.strictEqual(s.ok, true);
    var f = loadFilter();
    var before = f.launched.length;
    assert.strictEqual(f.handle(1004, true, false), 'accepted');
    assert.strictEqual(f.handle(1004, true, true), 'accepted');
    assert.strictEqual(f.handle(1004, false, false), 'accepted');
    assert.strictEqual(f.launched.length, before + 1, 'once, on the press');
    var last = f.launched[before];
    assert.strictEqual(last.id, 'com.webos.app.tvhotkey');
    assert.deepEqual(JSON.parse(last.params), { activateType: 'freesync-info' });
    rk.setRemoteKey('red', 'lg', '', guard(function () {
      console.log('  ✓ a key can open LG\'s signal info overlay, offered only where the TV has it');
      next();
    }));
  }));
  }));
  }));
});

// The Guide key can open Glasshouse Home's IPTV guide, where Home is on
// with a playlist: Home opens as the Home key opens it, asked for its guide.
step(function (next) {
  var on = false;
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
            homeGuide: function () { return on; } });
  rk.getRemoteKeys(guard(function (off) {
    assert.ok(!off.choices.some(function (c) { return c.id === 'action:homeGuide'; }), 'not without Glasshouse Home and a playlist');
    on = true;
    rk.getRemoteKeys(guard(function (r) {
      assert.ok(r.choices.some(function (c) { return c.id === 'action:homeGuide'; }));
      rk.setRemoteKey('guide', 'open', 'action:homeGuide', guard(function (s) {
        assert.strictEqual(s.ok, true);
        var f = loadFilter();
        assert.strictEqual(f.handle(1003, true, false), 'accepted', 'kept from LG\'s guide');
        assert.strictEqual(f.handle(1003, true, true), 'accepted');
        assert.strictEqual(f.handle(1003, false, false), 'accepted');
        assert.strictEqual(f.launched.length, 1, 'once, on the press');
        assert.strictEqual(f.launched[0].id, 'com.webos.app.home');
        var first = JSON.parse(f.launched[0].params);
        assert.ok(first.press, 'the relaunch carries a press ID');
        assert.strictEqual(first.from, undefined, 'no origin when the foreground is unknown');
        delete first.press;
        assert.deepEqual(first, { activateType: 'home', launchType: 'homeKey', glasshouse: 'guide' });
        f.tell({ keys: { guide: 'action:homeGuide' }, home: 'com.tvweb.home' });
        f.handle(1003, true, false);
        assert.equal(f.launched[1].id, 'com.tvweb.home', 'webOS 4 opens the standalone Home app');
        assert.equal(JSON.parse(f.launched[1].params).glasshouse, 'guide');
        var front = 'com.webos.app.hdmi2';
        var over = loadFilter(null, { global: { isForegroundApp: function (id) { return id === front; } } });
        over.tell({ keys: { guide: 'action:homeGuide' } });
        over.handle(1003, true, false);
        var opened = JSON.parse(over.launched[0].params);
        assert.strictEqual(opened.from, front);
        front = 'com.webos.app.settings';
        over.handle(1003, true, false);
        var nextPress = JSON.parse(over.launched[1].params);
        assert.strictEqual(nextPress.from, undefined, 'an unlisted app is omitted');
        assert.notStrictEqual(nextPress.press, opened.press);
        over.tell({ holds: { red: 'action:homeGuide' } });
        over.handle(1004, true, false);
        assert.strictEqual(over.launched.length, 2, 'the hold has not fired on key-down');
        front = 'netflix';
        over.timers.filter(function (timer) { return timer.ms === 600; })[0].fn();
        assert.strictEqual(over.launched.length, 3);
        assert.strictEqual(JSON.parse(over.launched[2].params).from, 'netflix');
        rk.getRemoteKeys(guard(function (after) {
          var guide = after.keys.filter(function (k) { return k.key === 'guide'; })[0];
          assert.strictEqual(guide.opens, 'Glasshouse IPTV guide');
          // Glasshouse Home switched off: Guide is LG's again, the choice kept for its return.
          on = false;
          rk.availabilityChanged();
          setTimeout(function () {
            assert.ok(!('guide' in tv.keys.keys), 'left to LG while unavailable');
            assert.strictEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).keys.guide, 'action:homeGuide', 'still saved');
            assert.strictEqual(loadFilter().handle(1003, true, false), 'next');
            rk.getRemoteKeys(guard(function (whileOff) {
              var g = whileOff.keys.filter(function (k) { return k.key === 'guide'; })[0];
              assert.strictEqual(g.opens, 'Glasshouse IPTV guide', 'saved guide keeps its label while unavailable');
              on = true;
              rk.availabilityChanged();
              setTimeout(function () {
                assert.strictEqual(tv.keys.keys.guide, 'action:homeGuide', 'back once available');
                rk.setRemoteKey('guide', 'lg', '', guard(function () {
                  console.log('  ✓ with Glasshouse Home on and a playlist, Guide can open its IPTV guide instead of LG\'s, and is LG\'s again while it cannot');
                  rk.setRemoteKey('guide', 'open', 'action:iptvGuideOnly', guard(function (saved) {
                    assert.strictEqual(saved.ok, true);
                    on = false;
                    rk.availabilityChanged();
                    setTimeout(function () {
                      rk.setRemoteKey('red', 'open', 'action:screenOff', guard(function (changed) {
                        assert.strictEqual(changed.ok, true);
                        assert.ok(!('guide' in tv.keys.keys));
                        on = true;
                        rk.availabilityChanged();
                        setTimeout(function () {
                          assert.strictEqual(tv.keys.keys.guide, 'action:iptvGuideOnly', 'playlist restored after another key changed');
                          assert.strictEqual(tv.keys.keys.red, 'action:screenOff');
                          rk.setRemoteKey('red', 'lg', '', guard(function () {
                            rk.setRemoteKey('guide', 'lg', '', guard(function () { next(); }));
                          }));
                        }, 50);
                      }));
                    }, 50);
                  }));
                }));
              }, 50);
            }));
          }, 50);
        }));
      }));
    }));
  }));
});

// webOS 4 with Glasshouse Home off (Glasshouse Bar the Home key's app): Guide
// opens Home's own app for its guide, put on the TV first where it is missing.
step(function (next) {
  var prepared = 0, ready = false;
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
            homeGuide: function () { return true; }, homeGuideApp: function () { return 'com.tvweb.home'; },
            prepareHomeGuide: function (cb) { prepared++; setTimeout(function () { cb(ready); }, 5); } });
  rk.setRemoteKey('guide', 'open', 'action:homeGuide', guard(function (refused) {
    assert.strictEqual(refused.ok, false, 'not set while Home\'s app cannot be put on the TV');
    assert.ok(/could not be put on the TV/.test(refused.error));
    ready = true;
    rk.setRemoteKey('guide', 'open', 'action:homeGuide', guard(function (s) {
      assert.strictEqual(s.ok, true);
      assert.strictEqual(prepared, 2);
      assert.strictEqual(tv.keys.guideApp, 'com.tvweb.home', 'the filter is told which app');
      var f = loadFilter();
      var front = false;
      var scoped = loadFilter(null, { global: { isForegroundApp: function (id) { return front && id === 'com.tvweb.iptv'; } } });
      scoped.tell({ keys: { guide: 'action:iptvGuideOnly' } });
      assert.strictEqual(scoped.handle(1003, true, false), 'next');
      front = true;
      assert.strictEqual(scoped.handle(1003, true, true), 'next');
      assert.strictEqual(scoped.handle(1003, false, false), 'next');
      assert.strictEqual(scoped.handle(1003, true, false), 'accepted');
      front = false;
      assert.strictEqual(scoped.handle(1003, true, true), 'accepted');
      assert.strictEqual(scoped.handle(1003, false, false), 'accepted');
      assert.strictEqual(scoped.handle(1003, true, false), 'next');
      assert.strictEqual(scoped.launched.length, 1);
      assert.strictEqual(scoped.launched[0].id, 'com.tvweb.iptv');
      assert.strictEqual(JSON.parse(scoped.launched[0].params).glasshouse, 'guide');
      var active = loadFilter(null, { global: { isForegroundApp: function (id) { return id === 'com.tvweb.iptv'; } } });
      active.tell({ keys: tv.keys.keys, guideApp: tv.keys.guideApp, home: 'com.tvweb.homebar' });
      active.handle(1003, true, false);
      assert.strictEqual(active.launched[0].id, 'com.tvweb.iptv');
      f.tell({ keys: tv.keys.keys, guideApp: tv.keys.guideApp, home: 'com.tvweb.homebar' });
      f.handle(1003, true, false);
      assert.strictEqual(f.launched[0].id, 'com.tvweb.home', 'Home\'s app, not the Home key\'s Glasshouse Bar');
      assert.strictEqual(JSON.parse(f.launched[0].params).glasshouse, 'guide');
      rk.setRemoteKey('guide', 'lg', '', guard(function () {
        assert.strictEqual(tv.keys.guideApp, undefined, 'only while Guide is set to it');
        rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir });
        console.log('  ✓ on webOS 4 with Glasshouse Home off, Guide opens Home\'s own app for its guide, put on the TV first');
        next();
      }));
    }));
  }));
});

step(function (next) {
  var writes = tv.chainWrites;
  rk.ensure(guard(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(tv.chainWrites, writes);
    // A configd reset: the chain LG's again.
    tv.chain = LG.slice();
    rk.ensure(guard(function (ok2) {
      assert.strictEqual(ok2, true);
      assert.strictEqual(tv.chainWrites, writes + 1);
      assert.deepEqual(tv.chain[0], { file: FILTER, handler: rk.HANDLER });
      // An older filter, from before an update: taken out and put back, so the
      // compositor reads the new file.
      fs.writeFileSync(FILTER, '/* an older filter */', 'utf8');
      rk.ensure(guard(function (ok3) {
        assert.strictEqual(ok3, true);
        assert.strictEqual(tv.chainWrites, writes + 3);
        assert.strictEqual(fs.readFileSync(FILTER, 'utf8'), source);
        assert.deepEqual(tv.chain[0], { file: FILTER, handler: rk.HANDLER });
        // An update the server stopped in the middle of: the old file stays
        // until the filter is out of the chain, so the next start still sees
        // it outdated and reloads it.
        fs.writeFileSync(FILTER, '/* an older filter */', 'utf8');
        tv.chainStops = true;
        rk.ensure(function () { throw new Error('the chain write never answered'); });
        setTimeout(function () {
          assert.strictEqual(fs.readFileSync(FILTER, 'utf8'), '/* an older filter */');
          tv.chainStops = false;
          var before = tv.chainWrites;
          rk.ensure(guard(function (ok4) {
            assert.strictEqual(ok4, true);
            assert.strictEqual(tv.chainWrites, before + 2);
            assert.strictEqual(fs.readFileSync(FILTER, 'utf8'), source);
            assert.deepEqual(tv.chain[0], { file: FILTER, handler: rk.HANDLER });
            console.log('  ✓ ensure() at start leaves an intact chain alone, puts a lost entry back, and reloads an outdated filter, even after a start that stopped part way');
            next();
          }));
        }, 50);
      }));
    }));
  }));
});

step(function (next) {
  var writes = tv.chainWrites;
  rk.setRemoteKey('netflix', 'lg', '', guard(function (s1) {
    assert.strictEqual(s1.ok, true);
    rk.setRemoteKey('movies', 'lg', '', guard(function (sm) {
      assert.strictEqual(sm.ok, true);
      rk.setRemoteKey('guide', 'lg', '', guard(function (s2) {
        assert.strictEqual(s2.ok, true);
        assert.ok(!exists(MAP));
        assert.deepEqual(tv.keys, { keys: {} });
        assert.strictEqual(tv.chainWrites, writes);
        assert.deepEqual(tv.chain[0], { file: FILTER, handler: rk.HANDLER });
        var f = loadFilter();
        assert.strictEqual(f.handle(1001, true, false), 'next');
        assert.strictEqual(f.handle(1003, true, false), 'next');
        assert.strictEqual(f.handle(1005, true, false), 'next');
        console.log('  ✓ every key back as LG has it empties the value and leaves the filter in place, passing every key on, with no chain write');
        next();
      }));
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('red', 'open', 'com.webos.app.hdmi2', guard(function (s) {
    assert.strictEqual(s.ok, true);
    var writes = tv.chainWrites;
    rk.restore(guard(function (ok) {
      assert.strictEqual(ok, true);
      assert.ok(!exists(MAP));
      assert.ok(!exists(FILTER));
      assert.deepEqual(tv.chain, LG);
      assert.deepEqual(tv.keys, { keys: {} });
      assert.strictEqual(tv.chainWrites, writes + 1);
      rk.restore(guard(function () {
        assert.strictEqual(tv.chainWrites, writes + 1);
        console.log('  ✓ restore() takes the filter out and deletes it, empties the value, and writes nothing more when it already has');
        next();
      }));
    }));
  }));
});

step(function (next) {
  // A key an earlier build set to its separate Glasshouse Home app, now gone.
  fs.writeFileSync(MAP, JSON.stringify({ keys: { amazon: 'com.tvweb.home', red: 'netflix' } }), 'utf8');
  rk.ensure(guard(function (ok) {
    assert.strictEqual(ok, true);
    var saved = JSON.parse(fs.readFileSync(MAP, 'utf8')).keys;
    assert.deepEqual(saved, { amazon: 'com.webos.app.home', red: 'netflix' });
    rk.getRemoteKeys(guard(function (r) {
      var amazon = r.keys.filter(function (k) { return k.key === 'amazon'; })[0];
      assert.strictEqual(amazon.opens, "LG's Home");
      rk.setRemoteKey('amazon', 'lg', '', guard(function () {
        rk.setRemoteKey('red', 'lg', '', guard(function () {
          console.log('  ✓ a key set to the Glasshouse Home app of earlier builds is set to Home at start');
          next();
        }));
      }));
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('netflix', 'open', 'com.webos.app.home', guard(function (s) {
    assert.ok(s.ok, s.error);
    assert.ok(rk.filterSource().indexOf('"activateType": "home", "launchType": "homeKey"') !== -1, 'opened as the Home key opens it');
    assert.ok(rk.filterSource().indexOf('"glasshouse": "bar", "press": ++glasshouseBarPress') !== -1, 'homebar launch carries a per-press sequence number');
    rk.setRemoteKey('netflix', 'lg', '', guard(function () {
      console.log('  ✓ a key can be set to Home, which the filter opens as the Home key does');
      rk.restore(guard(function () { next(); }));
    }));
  }));
});

step(function (next) {
  freshTv();
  rk.ensure(guard(function (ok) {
    assert.strictEqual(ok, true);
    assert.strictEqual(tv.chainWrites, 0);
    assert.strictEqual(tv.keysWrites, 0);
    assert.strictEqual(tv.keys, undefined);
    assert.ok(!exists(FILTER));
    console.log('  ✓ on a TV with no key ever set, a start writes nothing to configd, which could never forget it');
    next();
  }));
});

step(function (next) {
  fs.writeFileSync(path.join(filtersDir, 'regional.js'),
    'case WebOS.Key_webOS_Hulu: case WebOS.Key_webOS_IPlayer: case WebOS.Key_webOS_Globoplay: case WebOS.Key_webOS_Shahid: ' +
    'case WebOS.Key_webOS_IVI: case WebOS.Key_webOS_Okko: case WebOS.Key_webOS_Kinopoisk: case WebOS.Key_webOS_Shop: case WebOS.Key_webOS_Yandex:');
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
  var elsewhere = function (r) {
    return r.keys.filter(function (k) { return k.elsewhere; }).map(function (k) { return k.key; });
  };
  rk.getRemoteKeys(guard(function (unknown) {
    assert.deepEqual(elsewhere(unknown), []);
    fs.writeFileSync(path.join(stateDir, 'country'), 'GB\n');
    rk.getRemoteKeys(guard(function (gb) {
      assert.deepEqual(elsewhere(gb), ['hulu', 'globoplay', 'shahid', 'ivi', 'okko', 'kinopoisk', 'shop', 'yandex']);
      fs.writeFileSync(path.join(stateDir, 'country'), 'BR\n');
      rk.getRemoteKeys(guard(function (br) {
        assert.deepEqual(elsewhere(br), ['hulu', 'iplayer', 'shahid', 'ivi', 'okko', 'kinopoisk', 'shop', 'yandex']);
        fs.writeFileSync(path.join(stateDir, 'country'), 'AE\n');
        rk.getRemoteKeys(guard(function (ae) {
          assert.deepEqual(elsewhere(ae), ['hulu', 'iplayer', 'globoplay', 'ivi', 'okko', 'kinopoisk', 'shop', 'yandex']);
          fs.writeFileSync(path.join(stateDir, 'country'), 'RU\n');
          rk.getRemoteKeys(guard(function (ru) {
            assert.deepEqual(elsewhere(ru), ['hulu', 'iplayer', 'globoplay', 'shahid']);
            console.log('  ✓ a key only another country\'s remotes have is marked as from elsewhere, and none is before the country is known');
            next();
          }));
        }));
      }));
    }));
  }));
});

step(function (next) {
  // On webOS <=10 CH+ and CH- are offered where the filter names them, and a key set to open an app is consumed.
  var channelKeys = function (r) {
    return r.keys.filter(function (k) { return /^channel/.test(k.key); }).map(function (k) { return k.key; });
  };
  rk.getRemoteKeys(guard(function (without) {
    assert.deepEqual(channelKeys(without), []);
    fs.writeFileSync(path.join(filtersDir, 'channel.js'), 'case WebOS.Key_webOS_ChannelUp: case WebOS.Key_webOS_ChannelDown:');
    rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
    rk.getRemoteKeys(guard(function (withKeys) {
      assert.deepEqual(channelKeys(withKeys), ['channelup', 'channeldown']);
      rk.setRemoteKey('channelup', 'open', 'netflix', guard(function (s) {
        assert.strictEqual(s.ok, true);
        // The fake firmware has no ChannelDown symbol, as a remote without the key: left alone.
        var f = loadFilter();
        assert.strictEqual(f.handle(1006, true, false), 'accepted');
        assert.strictEqual(f.handle(1006, false, false), 'accepted');
        assert.deepEqual(f.launched, [{ id: 'netflix', params: '{}' }]);
        assert.strictEqual(f.handle(1007, true, false), 'next');
        rk.setRemoteKey('channelup', 'lg', '', guard(function () {
          assert.strictEqual(loadFilter().handle(1006, true, false), 'next');
          fs.unlinkSync(path.join(filtersDir, 'channel.js'));
          // A B8 (webOS 4.4): no filter names them, but the WebOS module defines them.
          var plugin = path.join(stateDir, 'libwebosglobalplugin.so');
          fs.writeFileSync(plugin, 'x\u0000Key_webOS_ChannelUp\u0000Key_webOS_ChannelDown\u0000Key_webOS_ChannelDash\u0000');
          rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, webosPlugin: plugin });
          rk.getRemoteKeys(guard(function (fromPlugin) {
            assert.deepEqual(channelKeys(fromPlugin), ['channelup', 'channeldown'], 'offered from the WebOS module where no filter names them');
            var others = function (r) { return r.keys.map(function (k) { return k.key; }).filter(function (k) { return !/^channel/.test(k); }); };
            assert.deepEqual(others(fromPlugin), others(without), 'only the channel keys are taken from the module');
            fs.writeFileSync(plugin, 'x\u0000Key_webOS_ChannelUpX\u0000');
            rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, webosPlugin: plugin });
            rk.getRemoteKeys(guard(function (none) {
              assert.deepEqual(channelKeys(none), [], 'a longer name is not taken for the key');
              fs.unlinkSync(plugin);
              rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
              console.log('  ✓ the channel keys are offered where a filter names them, or else where the WebOS module defines them; one set to an app is consumed and opens it, and As LG has it passes it on');
              next();
            }));
          }));
        }));
      }));
    }));
  }));
});

step(function (next) {
  // The ? and 123 buttons are filter keys where LG's filters name them, and there they can do nothing.
  var offered = function (r, name) { return r.keys.filter(function (k) { return k.key === name; })[0]; };
  rk.getRemoteKeys(guard(function (without) {
    assert.ok(!offered(without, 'multikey') && !offered(without, 'screenremote'), 'not where no filter names them');
    fs.writeFileSync(path.join(filtersDir, 'more.js'), 'case WebOS.Key_webOS_Multikey: case WebOS.Key_webOS_ScreenRemote:');
    rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
    rk.getRemoteKeys(guard(function (withKeys) {
      assert.ok(offered(withKeys, 'multikey'), 'the ? button where a filter names it');
      assert.ok(!offered(withKeys, 'multikey').noNothing, 'the filter can leave it doing nothing');
      assert.strictEqual(offered(withKeys, 'screenremote').title, '123 button');
      rk.setRemoteKey('multikey', 'nothing', '', guard(function (s) {
        assert.strictEqual(s.ok, true, s.error);
        var f = loadFilter();
        assert.strictEqual(f.handle(1010, true, false), 'accepted', 'a press is taken from LG');
        assert.strictEqual(f.handle(1010, false, false), 'accepted', 'and its release, so no hold starts');
        rk.setRemoteKey('screenremote', 'open', 'netflix', guard(function (s2) {
          assert.strictEqual(s2.ok, true, s2.error);
          var f2 = loadFilter();
          assert.strictEqual(f2.handle(1011, true, false), 'accepted', 'a press is taken, so LG shows no on-screen remote');
          assert.strictEqual(f2.handle(1011, false, false), 'accepted');
          rk.setRemoteKey('multikey', 'lg', '', guard(function () {
            rk.setRemoteKey('screenremote', 'lg', '', guard(function () {
              var f3 = loadFilter();
              assert.strictEqual(f3.handle(1010, true, false), 'next', 'As LG has it passes ? on');
              assert.strictEqual(f3.handle(1011, true, false), 'next', 'and 123');
              fs.unlinkSync(path.join(filtersDir, 'more.js'));
              rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
              console.log('  \u2713 the ? and 123 buttons are offered where the filters name them, can do nothing there, and As LG has it passes them on');
              next();
            }));
          }));
        }));
      }));
    }));
  }));
});

step(function (next) {
  // Home Hub is Qt.Key_Video in the filters: offered only where the TV's key table gives that plain Qt key to it.
  fs.writeFileSync(path.join(filtersDir, 'homehub.js'), 'case Qt.Key_Video:');
  var hubTable = path.join(__dirname, 'fixtures', 'lg-keytable-oled48c56lb-webos10.txt');
  var otherTable = path.join(stateDir, 'keycodes-other');
  var hasHub = function (r) { return r.keys.some(function (k) { return k.key === 'homehub'; }); };
  fs.writeFileSync(otherTable, '    <IR_KEY_SOMETHING_ELSE> = 1031; // Qt::Key_Video=0x010000f3\n');
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, keyTablePath: otherTable });
  rk.getRemoteKeys(guard(function (withOther) {
    assert.ok(!hasHub(withOther), 'not where Key_Video is another button');
    rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, keyTablePath: path.join(stateDir, 'no-such-table') });
    rk.getRemoteKeys(guard(function (withNone) {
      assert.ok(!hasHub(withNone), 'nor where there is no key table');
      fs.unlinkSync(otherTable);
      rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, keyTablePath: hubTable });
      rk.getRemoteKeys(guard(function (withHub) {
        assert.ok(withHub.keys.some(function (k) { return k.key === 'homehub' && k.title === 'Home Hub'; }), 'offered where the key table gives it Key_Video');
        rk.setRemoteKey('homehub', 'open', 'netflix', guard(function (s) {
          assert.strictEqual(s.ok, true, s.error);
          assert.strictEqual(loadFilter().handle(2002, true, false), 'accepted', 'a press is taken from LG');
          rk.setRemoteKey('homehub', 'lg', '', guard(function () {
            assert.strictEqual(loadFilter().handle(2002, true, false), 'next');
            fs.unlinkSync(path.join(filtersDir, 'homehub.js'));
            rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
            console.log('  \u2713 Home Hub is offered only where the key table gives Qt.Key_Video to it');
            next();
          }));
        }));
      }));
    }));
  }));
});

step(function (next) {
  // With the MR25GA selected, the microphone key goes by the name printed on it: AI.
  fs.writeFileSync(path.join(filtersDir, 'voice.js'), 'case WebOS.Key_webOS_Voice:');
  var mr25 = require('../server/lib/remotes').find('MR25GA');
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir,
    detectRemotes: function (cb) { cb({ auto: [mr25], detected: [] }); } });
  rk.getRemoteKeys(guard(function (r) {
    var mic = r.keys.filter(function (k) { return k.key === 'voice'; })[0];
    assert.strictEqual(mic.title, 'AI', 'the name on the remote');
    rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
    rk.getRemoteKeys(guard(function (plain) {
      assert.strictEqual(plain.keys.filter(function (k) { return k.key === 'voice'; })[0].title, 'Microphone', 'no remote known: its own name');
      fs.unlinkSync(path.join(filtersDir, 'voice.js'));
      console.log('  \u2713 the microphone key is named AI while the MR25GA is the remote in use');
      next();
    }));
  }));
});

step(function (next) {
  // The microphone button can be set, and says that voice control then no longer starts from it.
  fs.writeFileSync(path.join(filtersDir, 'voice.js'), 'case WebOS.Key_webOS_Voice:');
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
  rk.getRemoteKeys(guard(function (r) {
    var mic = r.keys.filter(function (k) { return k.key === 'voice'; })[0];
    assert.ok(mic, 'the microphone button is offered');
    assert.strictEqual(mic.title, 'Microphone');
    assert.strictEqual(mic.replacesVoice, true);
    fs.unlinkSync(path.join(filtersDir, 'voice.js'));
    console.log('  ✓ the microphone button is offered, noting that voice control no longer starts from it once set');
    next();
  }));
});

step(function (next) {
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: path.join(dir, 'missing') });
  rk.getRemoteKeys(guard(function (r) {
    assert.strictEqual(r.supported, false);
    console.log('  ✓ a TV without the filter files is not offered the keys');
    next();
  }));
});

step(function (next) {
  rk.setHome('com.tvweb.home', guard(function (s) {
    assert.strictEqual(s.ok, true);
    assert.strictEqual(tv.keys.home, 'com.tvweb.home');
    var f = loadFilter();
    assert.strictEqual(f.handle(2001, true, false), 'accepted');
    assert.strictEqual(f.handle(2001, false, false), 'accepted');
    assert.deepEqual(f.launched.map(function (l) { return l.id; }), ['com.tvweb.home']);
    var unlink = fs.unlinkSync;
    fs.unlinkSync = function (file) {
      if (file !== MAP) return unlink.apply(fs, arguments);
      var err = new Error('permission denied');
      err.code = 'EACCES';
      throw err;
    };
    rk.setHome('', guard(function (s2) {
      fs.unlinkSync = unlink;
      assert.strictEqual(s2.ok, false, 'a persisted Home override that could not be deleted is not a successful clear');
      assert.strictEqual(tv.keys.home, 'com.tvweb.home');
      rk.setHome('', guard(function (s3) {
        assert.strictEqual(s3.ok, true);
        assert.strictEqual(tv.keys.home, undefined);
        f.tell(tv.keys);
        assert.strictEqual(f.handle(2001, true, false), 'next');
        console.log('  \u2713 Glasshouse Home gives the Home key back, and reports a failed save without claiming it was cleared');
        next();
      }));
    }));
  }));
});

step(function (next) {
  rk.setStarting('Glasshouse Home is starting.', guard(function (s) {
    assert.strictEqual(s.ok, true);
    assert.strictEqual(tv.keys.starting, 'Glasshouse Home is starting.');
    tv.homeType = 'native';
    var f = loadFilter();
    // Before the boot hook has put Glasshouse Home in LG's Home's place.
    assert.strictEqual(f.handle(2001, true, false), 'accepted');
    assert.strictEqual(f.handle(2001, false, false), 'accepted', 'the release is kept from LG\'s filters too');
    assert.deepEqual(f.launched, []);
    var remote = f.sent.length;
    assert.strictEqual(f.handle(2003, true, false), 'accepted', 'nor does a press sent over the network open LG\'s Home');
    assert.strictEqual(f.handle(2003, false, false), 'accepted');
    f.sent.length = remote;
    var toast = f.sent.filter(function (c) { return c.uri === 'com.webos.notification/createToast'; });
    assert.strictEqual(toast.length, 1);
    assert.strictEqual(toast[0].payload.message, 'Glasshouse Home is starting.');
    // In place: the press opens Home, and later presses go to LG's filters as usual.
    tv.homeType = 'web';
    assert.strictEqual(f.handle(2001, true, false), 'accepted');
    assert.strictEqual(f.handle(2001, false, false), 'accepted');
    assert.deepEqual(f.launched.map(function (l) { return l.id; }), ['com.webos.app.home']);
    assert.strictEqual(f.handle(2001, true, false), 'next');
    assert.strictEqual(f.handle(2001, false, false), 'next');
    rk.setStarting('', guard(function (s2) {
      assert.strictEqual(s2.ok, true);
      assert.strictEqual(tv.keys.starting, undefined);
      tv.homeType = 'native';
      var g = loadFilter();
      assert.strictEqual(g.handle(2001, true, false), 'next', 'switched off, Home is LG\'s');
      console.log('  \u2713 while Glasshouse Home is on and not yet in place, Home stays where it is and says it is starting; once in place it opens Home');
      next();
    }));
  }));
});

step(function (next) {
  rk.setStarting('Glasshouse Home is starting.', guard(function () {
    tv.homeType = 'native';
    var f = loadFilter();
    assert.deepEqual(f.timers.map(function (t) { return t.ms; }), [90000]);
    assert.strictEqual(f.handle(2001, true, false), 'accepted');
    assert.strictEqual(f.handle(2001, false, false), 'accepted');
    // Glasshouse no longer runs: nothing takes the place or clears the notice.
    f.expire();
    assert.strictEqual(f.handle(2001, true, false), 'next', 'after 90 s Home goes on to LG\'s filters');
    assert.strictEqual(f.handle(2001, false, false), 'next');
    var g = loadFilter('timer');
    assert.strictEqual(g.handle(2001, true, false), 'next', 'without a timer to end it, Home is not held');
    rk.setStarting('', guard(function () {
      console.log('  \u2713 the starting notice holds Home for 90 s after the filter loads, and not at all without a timer');
      next();
    }));
  }));
});

step(function (next) {
  tv.keysWriteFails = true;
  rk.setStarting('Waiting for Home', guard(function (failed) {
    assert.strictEqual(failed.ok, false);
    tv.keysWriteFails = false;
    rk.setStarting('Waiting for Home', guard(function (retried) {
      assert.strictEqual(retried.ok, true);
      assert.strictEqual(tv.keys.starting, 'Waiting for Home');
      rk.setStarting('', guard(function () { next(); }));
    }));
  }));
});

// ---------------------------------------------------------------- input bar
// The Input key, which the CX's filters name too.
var bar = { calls: [], installs: true, allowed: true, pokes: 0, closes: false };
step(function (next) {
  fs.appendFileSync(path.join(filtersDir, 'appLaunch.js'), ' case WebOS.Key_webOS_InputSource:');
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    inputBarAllowed: function () { return bar.allowed; },
    inputBarPressCloses: function () { return bar.closes; },
    inputBarApp: function (action, cb) {
      bar.calls.push(action);
      process.nextTick(function () { cb({ ok: action !== 'install' || bar.installs }); });
    },
    onInputBarKey: function () { bar.pokes++; } });
  rk.getRemoteKeys(guard(function (r) {
    assert.ok(r.keys.some(function (k) { return k.key === 'input'; }), 'the Input key is offered');
    assert.ok(r.choices.some(function (c) { return c.id === 'com.tvweb.inputbar' && c.title === 'Input bar'; }), 'the bar is offered before its app is installed');
    bar.allowed = false;
    rk.getRemoteKeys(guard(function (r2) {
      assert.ok(!r2.choices.some(function (c) { return c.id === 'com.tvweb.inputbar'; }), 'not offered where lib/inputbar.js does not allow it');
      bar.allowed = true;
      console.log('  ✓ the input bar is offered where allowed, whether or not its app is installed yet');
      next();
    }));
  }));
});

step(function (next) {
  bar.installs = false;
  rk.setRemoteKey('input', 'open', 'com.tvweb.inputbar', guard(function (s) {
    assert.strictEqual(s.ok, false, 'refused when its app cannot be installed');
    assert.deepEqual(bar.calls, ['install']);
    assert.strictEqual(rk.opensInputBar(), false, 'the key is left as it was');
    bar.installs = true;
    rk.setRemoteKey('input', 'open', 'com.tvweb.inputbar', guard(function (s2) {
      assert.ok(s2.ok, s2.error);
      assert.deepEqual(bar.calls, ['install', 'install']);
      assert.strictEqual(rk.opensInputBar(), true);
      assert.strictEqual(bar.pokes, 1, 'the preloader is told');
      console.log('  ✓ choosing the bar installs its app first, and a failed install leaves the key as it was');
      next();
    }));
  }));
});

['blue', 'recent'].forEach(function (key) {
  step(function (next) {
    rk.setRemoteKey(key, 'open', 'action:appSwitcher', guard(function (r) {
      assert.ok(r.ok, r.error);
      var f = loadFilter(null, { WebOS: { Key_webOS_Blue: 2005, Key_webOS_Recent: 2006 } });
      var code = key === 'blue' ? 2005 : 2006;
      f.handle(code, true, false);
      f.handle(code, true, true);
      f.handle(code, false, false);
      assert.strictEqual(f.launched.length, 1);
      assert.strictEqual(f.launched[0].id, 'com.tvweb.inputbar');
      assert.strictEqual(JSON.parse(f.launched[0].params).glasshouse, 'switcher');
      rk.setRemoteKey(key, 'lg', '', guard(function (reset) {
        assert.ok(reset.ok);
        assert.ok(rk.opensInputBar());
        next();
      }));
    }));
  });
});

step(function (next) {
  var front = false, focusKeys = [];
  var extra = {
    WebOS: { Key_webOS_Netflix: 1001, Key_webOS_Amazon: 1002, Key_webOS_TVGuide: 1003, Key_webOS_Red: 1004,
             Key_webOS_USP: 1005, Key_webOS_InputSource: 1006 },
    Qt: { Key_Super_L: 2001, Key_Right: 3001 },
    global: {
      isForegroundApp: function (id) { return front && id === 'com.tvweb.inputbar'; },
      sendKeyToFocusWindow: function (key, pressed, code) { focusKeys.push([key, pressed, code]); }
    }
  };
  var f = loadFilter(null, extra);
  assert.strictEqual(f.handle(1006, true, false), 'accepted');
  f.handle(1006, false, false);
  assert.deepEqual(f.launched.map(function (l) { return l.id; }), ['com.tvweb.inputbar'], 'opened while not in front');
  front = true;
  f.handle(1006, true, false);
  f.handle(1006, true, true);
  f.handle(1006, false, false);
  assert.strictEqual(f.launched.length, 1, 'not opened again while in front');
  assert.deepEqual(focusKeys, [[3001, true, 106], [3001, false, 106]], 'handed to it as Right, held repeats left out');
  console.log('  ✓ the Input key opens the bar, and a press while it is in front goes to it as Right rather than relaunching it');

  // A further press set to close it (the Inputs tab).
  front = false;
  bar.closes = true;
  rk.inputBarPressChanged();
  setImmediate(guard(function () {
    assert.strictEqual(tv.keys.inputBarPressCloses, true, 'the filter is told');
    f = loadFilter(null, extra);
    focusKeys = [];
    f.handle(1006, true, false);
    f.handle(1006, false, false);
    front = true;
    f.handle(1006, true, false);
    f.handle(1006, true, true);
    f.handle(1006, false, false);
    assert.deepEqual(focusKeys, [], 'no Right');
    assert.deepEqual(f.launched.map(function (l) { return [l.id, JSON.parse(l.params)]; }),
      [['com.tvweb.inputbar', { pressCloses: true, press: 1 }], ['com.tvweb.inputbar', { pressCloses: true, press: 2 }]], 'one relaunch, which the page closes at');
    bar.closes = false;
    rk.inputBarPressChanged();
    setImmediate(guard(function () {
      assert.strictEqual(tv.keys.inputBarPressCloses, undefined, 'and told when it no longer does');
      console.log('  ✓ or relaunches it, for its page to close, where a further press is set to');
      next();
    }));
  }));
});

step(function (next) {
  rk.setRemoteKey('input', 'lg', '', guard(function (s) {
    assert.ok(s.ok, s.error);
    setImmediate(guard(function () {
      assert.deepEqual(bar.calls.slice(-1), ['remove'], 'the last key leaving the bar removes its app');
      rk.setRemoteKey('input', 'open', 'com.tvweb.inputbar', guard(function () {
        rk.dropInputBar(guard(function (ok) {
          assert.strictEqual(ok, true);
          assert.strictEqual(rk.opensInputBar(), false, 'dropInputBar sets its keys back as LG has them');
          setImmediate(guard(function () {
            assert.deepEqual(bar.calls.slice(-1), ['remove']);
            rk.setRemoteKey('input', 'open', 'com.tvweb.inputbar', guard(function () {
              tv.removed = [];
              rk.restore(guard(function (ok2) {
                assert.ok(ok2);
                assert.deepEqual(tv.removed, ['com.tvweb.inputbar'], 'restore() removes the bar app with the keys');
                console.log('  ✓ the bar\'s app is removed when no key opens it any more, by dropInputBar(), and by restore() at uninstall');
                next();
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

// ---------------------------------------------------------------- Glasshouse Bar on a key
// Beside Glasshouse Home, which keeps the Home key (#1499).
var hb = { calls: [], installs: true, allowed: true, launcher: false, pokes: 0 };
step(function (next) {
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    homeBarAllowed: function () { return hb.allowed; },
    homeBarApp: function (action, cb) {
      hb.calls.push(action);
      process.nextTick(function () { cb({ ok: action !== 'install' || hb.installs }); });
    },
    homeBarLauncher: function () { return hb.launcher; },
    onHomeBarKey: function () { hb.pokes++; } });
  rk.getRemoteKeys(guard(function (r) {
    assert.ok(r.choices.some(function (c) { return c.id === 'com.tvweb.homebar' && c.title === 'Glasshouse Bar'; }), 'Glasshouse Bar is offered');
    hb.allowed = false;
    rk.getRemoteKeys(guard(function (r2) {
      assert.ok(!r2.choices.some(function (c) { return c.id === 'com.tvweb.homebar'; }), 'not offered where the bars are not');
      hb.allowed = true;
      hb.installs = false;
      rk.setRemoteKey('input', 'open', 'com.tvweb.homebar', guard(function (s) {
        assert.strictEqual(s.ok, false, 'refused when its app cannot be installed');
        assert.strictEqual(rk.opensHomeBar(), false, 'the key is left as it was');
        hb.installs = true;
        rk.setRemoteKey('input', 'open', 'com.tvweb.homebar', guard(function (s2) {
          assert.ok(s2.ok, s2.error);
          assert.deepEqual(hb.calls, ['install', 'install']);
          assert.strictEqual(rk.opensHomeBar(), true);
          assert.strictEqual(hb.pokes, 1, 'lib/homebar is told, to keep it loaded');
          console.log('  ✓ Glasshouse Bar is offered for a key where the bars are, and choosing it installs its app first');
          next();
        }));
      }));
    }));
  }));
});

step(function (next) {
  var told = [];
  function TellXhr() {}
  TellXhr.prototype.open = function (method, url) { this.method = method; this.url = url; };
  TellXhr.prototype.setRequestHeader = function () {};
  TellXhr.prototype.send = function (body) { told.push({ method: this.method, url: this.url, body: JSON.parse(body) }); };
  var f = loadFilter(null, {
    WebOS: { Key_webOS_Netflix: 1001, Key_webOS_Amazon: 1002, Key_webOS_TVGuide: 1003, Key_webOS_Red: 1004,
             Key_webOS_USP: 1005, Key_webOS_InputSource: 1006 },
    Qt: { Key_Super_L: 2001, Key_Right: 3001 },
    global: { isForegroundApp: function () { return false; }, sendKeyToFocusWindow: function () {} },
    XMLHttpRequest: TellXhr
  });
  f.handle(1006, true, false);
  f.handle(1006, false, false);
  f.handle(1006, true, false);
  assert.deepEqual(f.launched.map(function (l) { return l.id; }), ['com.tvweb.homebar', 'com.tvweb.homebar']);
  var p1 = JSON.parse(f.launched[0].params), p2 = JSON.parse(f.launched[1].params);
  assert.strictEqual(p1.glasshouse, 'bar');
  assert.ok(p2.press > p1.press, 'each press numbered, as the Home key opens it, so a second press closes it');
  console.log('  ✓ the key opens Glasshouse Bar as the Home key does, a number for each press');
  assert.deepEqual(told.map(function (t) { return [t.method, t.url.replace(/:\d+\//, ':PORT/'), t.body.app, t.body.press]; }),
    [['POST', 'http://127.0.0.1:PORT/api/bar/press', 'com.tvweb.homebar', p1.press],
     ['POST', 'http://127.0.0.1:PORT/api/bar/press', 'com.tvweb.homebar', p2.press]]);
  console.log('  ✓ the server is told each press, with its number, to send again one the bar never had');
  next();
});

step(function (next) {
  hb.launcher = true;
  rk.setRemoteKey('input', 'lg', '', guard(function (s) {
    assert.ok(s.ok, s.error);
    setImmediate(guard(function () {
      assert.deepEqual(hb.calls, ['install', 'install'], 'its app stays while the Bar is the launcher');
      hb.calls = [];
      rk.setRemoteKey('input', 'open', 'com.tvweb.homebar', guard(function (s2) {
        assert.ok(s2.ok, s2.error);
        assert.deepEqual(hb.calls, [], 'nothing to install while the Bar is the launcher');
        hb.launcher = false;
        rk.setRemoteKey('input', 'nothing', '', guard(function (s3) {
          assert.ok(s3.ok, s3.error);
          setImmediate(guard(function () {
            assert.deepEqual(hb.calls, ['remove'], 'the last key leaving it removes its app');
            rk.setRemoteKey('input', 'open', 'com.tvweb.homebar', guard(function () {
              tv.removed = [];
              rk.restore(guard(function (ok) {
                assert.ok(ok);
                assert.deepEqual(tv.removed, ['com.tvweb.homebar'], 'restore() removes its app with the keys');
                console.log('  ✓ Glasshouse Bar\'s app is removed when no key opens it, unless it is the launcher, and by restore()');
                next();
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

// Glasshouse Home's choice: the Home key opens the Bar over an app or an input, and Home at a further press (#1699).
step(function (next) {
  var on = false, tvUp = false;
  hb.calls = [];
  hb.pokes = 0;
  tv.keys = undefined;
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    homeBarAllowed: function () { return hb.allowed; },
    homeBarApp: function (action, cb) { hb.calls.push(action); process.nextTick(function () { cb({ ok: true }); }); },
    homeBarLauncher: function () { return false; },
    homeOpensBar: function () { return on; },
    homeTv: function () { return tvUp; },
    onHomeBarKey: function () {
      hb.pokes++;
      if (hb.pokes === 1) setImmediate(guard(chosen));
    } });
  assert.strictEqual(rk.opensHomeBar(), false);
  on = true;
  rk.homeOpensBarChanged();
  function chosen() {
    assert.deepEqual(hb.calls, ['install'], 'its app is put on the TV first');
    assert.strictEqual(tv.keys.homeBar, true);
    assert.strictEqual(rk.opensHomeBar(), true, 'so lib/homebar keeps it loaded');
    var front = '', f = loadFilter(null, { global: { isForegroundApp: function (id) { return id === front; } } });
    f.power('Active');
    assert.strictEqual(f.handle(2001, true, false), 'accepted', 'over an app');
    assert.strictEqual(f.handle(2001, true, true), 'accepted', 'its repeats');
    front = 'com.webos.app.home';
    assert.strictEqual(f.handle(2001, false, false), 'accepted', 'and its release, whatever is in front by then');
    assert.strictEqual(f.launched.length, 1, 'opened once, on the press');
    assert.strictEqual(f.launched[0].id, 'com.tvweb.homebar');
    var p = JSON.parse(f.launched[0].params);
    assert.strictEqual(p.glasshouse, 'bar');
    assert.strictEqual(p.home, 'com.webos.app.home', 'the app a further press opens');
    front = '';
    assert.strictEqual(f.handle(2003, true, false), 'accepted', 'a press sent over the network does the same (#2713)');
    assert.strictEqual(f.handle(2003, false, false), 'accepted');
    assert.strictEqual(f.launched.length, 2);
    assert.strictEqual(f.launched.pop().id, 'com.tvweb.homebar');
    front = 'com.webos.app.home';
    assert.strictEqual(f.handle(2003, true, false), 'next', 'and is the TV\'s with Home in front');
    assert.strictEqual(f.handle(2003, false, false), 'next');
    assert.strictEqual(f.handle(2001, true, false), 'next', 'with Home in front the key is the TV\'s');
    assert.strictEqual(f.handle(2001, false, false), 'next');
    f.tell({ keys: {}, homeBar: true, homeTv: true });
    assert.strictEqual(f.handle(2001, true, false), 'accepted', 'but over TV & Radio, which Home draws, it opens the Bar');
    assert.strictEqual(f.handle(2001, false, false), 'accepted');
    assert.strictEqual(f.launched.pop().id, 'com.tvweb.homebar');
    f.tell({ keys: {}, homeBar: true });
    front = '';
    f.power('Screen Saver');
    assert.strictEqual(f.handle(2001, true, false), 'next', 'a press that ends a screen saver opens nothing');
    f.power('Active');
    assert.strictEqual(f.handle(2001, false, false), 'next');
    // On webOS 4 Glasshouse Home is an app of its own, which the Home key is set to.
    f.tell({ keys: {}, homeBar: true, home: 'com.tvweb.home' });
    f.handle(2001, true, false);
    assert.strictEqual(JSON.parse(f.launched[1].params).home, 'com.tvweb.home');
    f.handle(2001, false, false);
    f.tell({ keys: {} });
    assert.strictEqual(f.handle(2001, true, false), 'next', 'not chosen, the Home key is as it was');
    assert.strictEqual(f.launched.length, 2);
    assert.ok(!tv.keys.homeTv);
    tvUp = true;
    rk.homeTvChanged();
    assert.strictEqual(tv.keys.homeTv, true, 'the filter is told while TV & Radio is up');
    on = false;
    hb.calls = [];
    rk.homeOpensBarChanged();
    setTimeout(guard(function () {
      assert.ok(!tv.keys.homeTv && !tv.keys.homeBar, 'switched off, the Home key is told');
      assert.deepEqual(hb.calls, ['remove'], 'and the app removed');
      assert.strictEqual(rk.opensHomeBar(), false);
      console.log('  ✓ with Glasshouse Home\'s choice on, Home opens Glasshouse Bar over an app, and is the TV\'s with Home in front, in a screen saver or with the choice off');
      rk.restore(guard(function () { next(); }));
    }), 100);
  }
});

// A Brightness key shows its level in the bar's app, so that is put on the TV for it.
step(function (next) {
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    inputBarAllowed: function () { return bar.allowed; },
    inputBarApp: function (action, cb) {
      bar.calls.push(action);
      process.nextTick(function () { cb({ ok: action !== 'install' || bar.installs }); });
    },
    onInputBarKey: function () { bar.pokes++; } });
  bar.calls.length = 0;
  bar.allowed = false;
  rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function (s) {
    assert.ok(s.ok, s.error);
    assert.deepEqual(bar.calls, [], 'no app installed where the bar is not allowed');
    assert.strictEqual(tv.keys.osd, undefined, 'and the filter is not told to open it');
    bar.allowed = true;
    bar.pokes = 0;
    rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function (s2) {
      assert.ok(s2.ok, s2.error);
      assert.deepEqual(bar.calls, ['install'], 'the bar\'s app is put on the TV first');
      assert.strictEqual(bar.pokes, 1, 'the preloader is told');
      assert.strictEqual(rk.opensInputBar(), true, 'it counts as a key that needs the app');
      assert.strictEqual(tv.keys.osd, true, 'the filter is told to open it');
      var f = loadFilter();
      var tick = function () { var n = f.timers.length; f.expire(); f.timers.splice(0, n); };
      f.timers.length = 0;
      tv.backlight = 50;
      f.handle(1004, true, false);
      var opened = f.launched.filter(function (l) { return l.id === 'com.tvweb.inputbar'; });
      assert.strictEqual(opened.length, 1, 'the bar opens on the press');
      assert.deepEqual(JSON.parse(opened[0].params), { glasshouse: 'osd', kind: 'brightness', level: 60, style: 'lg' });
      tick();
      tick();
      assert.strictEqual(f.launched.length, 1, 'a held key opens it once: its page follows the level');
      f.handle(1004, false, false);
      f.handle(1004, true, false);
      assert.strictEqual(f.launched.length, 2, 'a new press opens it again');
      f.handle(1004, false, false);
      tv.backlight = 100;
      f.handle(1004, true, false);
      assert.deepEqual(JSON.parse(f.launched[f.launched.length - 1].params).level, 100, 'at the end of the range the level is still shown');
      f.handle(1004, false, false);
      rk.getBrightness(guard(function (b) {
        assert.deepEqual(b, { ok: true, level: 100, style: 'lg' });
        rk.setRemoteKey('red', 'lg', '', guard(function (s3) {
          assert.ok(s3.ok, s3.error);
          setImmediate(guard(function () {
            assert.deepEqual(bar.calls.slice(-1), ['remove'], 'the last key leaving takes the app off again');
            assert.strictEqual(rk.opensInputBar(), false);
            console.log('  ✓ a Brightness key puts the bar\'s app on the TV, opens it once for each press, and gives it up with the last key');
            next();
          }));
        }));
      }));
    }));
  }));
});

// The level bar's style is chosen on the Remote tab: LG's bar unless another is set.
step(function (next) {
  bar.allowed = true;
  rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function (s) {
    assert.ok(s.ok, s.error);
    assert.strictEqual(tv.keys.osdStyle, undefined, 'the default style is not kept');
    rk.getRemoteKeys(guard(function (r) {
      assert.strictEqual(r.brightnessBarStyle, 'lg');
      assert.strictEqual(r.brightnessBar, true, 'offered where the filter and the bar\'s app are');
      rk.setBrightnessBarStyle('bogus', guard(function (bad) {
        assert.strictEqual(bad.ok, false, 'an unknown style is refused');
        rk.setBrightnessBarStyle('horizontal', guard(function (h) {
          assert.ok(h.ok, h.error);
          assert.strictEqual(tv.keys.osdStyle, 'horizontal', 'the filter is told');
          rk.getBrightness(guard(function (b) {
            assert.strictEqual(b.style, 'horizontal', 'and the bar\'s page, while it follows the level');
            var f = loadFilter();
            tv.backlight = 50;
            f.handle(1004, true, false);
            var opened = f.launched.filter(function (l) { return l.id === 'com.tvweb.inputbar'; });
            assert.strictEqual(JSON.parse(opened[0].params).style, 'horizontal', 'each press opens the bar in that style');
            f.handle(1004, false, false);
            rk.setBrightnessBarStyle('vertical', guard(function (v) {
              assert.ok(v.ok, v.error);
              assert.strictEqual(tv.keys.osdStyle, 'vertical', 'the upright pill reaches the filter too');
              var f2 = loadFilter();
              tv.backlight = 50;
              f2.handle(1004, true, false);
              var opened2 = f2.launched.filter(function (l) { return l.id === 'com.tvweb.inputbar'; });
              assert.strictEqual(JSON.parse(opened2[0].params).style, 'vertical', 'and each press opens the bar in it');
              f2.handle(1004, false, false);
              rk.setBrightnessBarStyle('lg', guard(function (back) {
                assert.ok(back.ok, back.error);
                assert.strictEqual(tv.keys.osdStyle, undefined, 'back to the default, nothing kept');
                rk.setRemoteKey('red', 'lg', '', guard(function (off) {
                  assert.ok(off.ok, off.error);
                  console.log('  ✓ the level bar style is LG\'s by default, horizontal or vertical when chosen, refused when unknown, and reaches the filter and the page');
                  next();
                }));
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

// The receiver's volume bar: on puts the filter in the chain even with no key set, and reaches the filter.
step(function (next) {
  freshTv();
  bar.allowed = true;
  var ours = function () { return tv.chain.some(function (e) { return e && e.handler === rk.HANDLER; }); };
  rk.setSpeakerVolumeBar('yes', guard(function (bad) {
    assert.strictEqual(bad.ok, false, 'only true or false');
    rk.setSpeakerVolumeBar(true, guard(function (on) {
      assert.ok(on.ok, on.error);
      assert.ok(ours(), 'the filter goes in with no key set');
      assert.strictEqual(tv.keys.speakerBar, true, 'and is told');
      assert.strictEqual(rk.speakerBarOn(), true);
      rk.getVolumeSettings(guard(function (r) {
        assert.strictEqual(r.speakerVolumeBar, true);
        assert.strictEqual(r.speakerBarOffered, true);
        rk.setSpeakerVolume(25, guard(function (w) {
          assert.ok(w.ok, 'a level is written while on');
          bar.allowed = false;
          assert.strictEqual(rk.speakerBarOn(), false, 'not where the filter\'s bar cannot draw it');
          rk.setSpeakerVolume(26, guard(function (w2) {
            assert.strictEqual(w2.ok, false, 'and no level is written there');
            rk.setSpeakerVolumeBar(true, guard(function (refused) {
              assert.strictEqual(refused.ok, false, 'nor can it be switched on');
              bar.allowed = true;
              rk.setSpeakerVolumeBar(false, guard(function (off) {
                assert.ok(off.ok, off.error);
                assert.strictEqual(tv.keys.speakerBar, undefined, 'off, the filter is told');
                assert.strictEqual(rk.speakerBarOn(), false);
                console.log('  ✓ the receiver\'s volume bar is switched on and off, puts the filter in with no key set, and writes levels only where the filter\'s bar can draw them');
                next();
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

// Every key back at once: one save, the filter told, the apps only a key opened removed, and what else is kept left alone.
step(function (next) {
  freshTv();
  bar.allowed = true;
  try { fs.unlinkSync(MAP); } catch (e) {}
  rk.setRemoteKey('red', 'open', 'netflix', guard(function (red) {
    assert.ok(red.ok, red.error);
    rk.setRemoteKey('input', 'open', 'com.tvweb.inputbar', guard(function (input) {
      assert.ok(input.ok, input.error);
      rk.setBrightnessStep(20, guard(function (stepSet) {
        assert.ok(stepSet.ok, stepSet.error);
        bar.calls.length = 0;
        rk.resetKeys(guard(function (r) {
          assert.ok(r.ok, r.error);
          assert.strictEqual(rk.hasCustomKeys(), false);
          assert.strictEqual(tv.keys.red, undefined, 'the filter is told');
          assert.deepEqual(bar.calls, ['remove'], 'the input bar\'s app goes with its key');
          rk.getRemoteKeys(guard(function (now) {
            assert.ok(now.keys.every(function (k) { return k.action === 'lg'; }));
            assert.strictEqual(now.brightnessStep, 20, 'the brightness step is kept');
            rk.setBrightnessStep(10, guard(function () {
              console.log('  \u2713 every key goes back as LG has it at once, and the brightness step is kept');
              next();
            }));
          }));
        }));
      }));
    }));
  }));
});

// Without LG's CEC log (webOS 4 on a B8, webOS 5 on a CX) there is no sound system level to show:
// the setting is not offered, cannot be switched on, and one stored as on does nothing.
step(function (next) {
  freshTv();
  bar.allowed = true;
  var log = true;
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    cecLog: function () { return log; },
    inputBarAllowed: function () { return bar.allowed; },
    inputBarApp: function (action, cb) { process.nextTick(function () { cb({ ok: true }); }); },
    onInputBarKey: function () {} });
  rk.setSpeakerVolumeBar(true, guard(function (on) {
    assert.ok(on.ok, on.error);
    log = false;
    assert.strictEqual(rk.speakerBarOn(), false, 'stored as on, it does nothing without the log');
    rk.getVolumeSettings(guard(function (r) {
      assert.strictEqual(r.speakerBarOffered, false, 'not offered');
      rk.setSpeakerVolumeBar(true, guard(function (refused) {
        assert.strictEqual(refused.ok, false, 'nor switched on');
        log = true;
        rk.setSpeakerVolumeBar(false, guard(function (off) {
          assert.ok(off.ok, off.error);
          console.log('  ✓ without LG\'s CEC log the sound system\'s volume is not offered, cannot be switched on, and does nothing if stored as on');
          next();
        }));
      }));
    }));
  }));
});

// Without the log a paired Sonos gives the level, where the compositor's volume view is a file the bar can
// stand beside (not webOS 4); pairing or removing one puts a setting kept on into effect or takes it out.
step(function (next) {
  freshTv();
  bar.allowed = true;
  var paired = true, told = [];
  var view = path.join(dir, 'SonosStarfishVolume.qml');
  fs.writeFileSync(view, 'text: LS.audioService.volume');
  function init(file) {
    rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
      cecLog: function () { return false; }, soundbarPaired: function () { return paired; }, starfishVolume: file,
      speakerBarChanged: function (on) {
        told.push(on);
        if (told.length === 2) removed();
        if (told.length === 3) pairedAgain();
      },
      inputBarAllowed: function () { return bar.allowed; },
      inputBarApp: function (action, cb) { process.nextTick(function () { cb({ ok: true }); }); },
      onInputBarKey: function () {} });
  }
  init(path.join(dir, 'missing.qml'));
  rk.setSpeakerVolumeBar(true, guard(function (refused) {
    assert.strictEqual(refused.ok, false, 'not where the bar cannot be drawn');
    init(view);
    rk.getVolumeSettings(guard(function (r) {
      assert.strictEqual(r.speakerBarOffered, true);
      rk.setSpeakerVolumeBar(true, guard(function (on) {
        assert.ok(on.ok, on.error);
        assert.strictEqual(tv.keys.speakerBar, true);
        paired = false;
        rk.soundSystemChanged();
      }));
    }));
  }));
  function removed() {
    assert.strictEqual(tv.keys.speakerBar, undefined, 'the filter gives LG\'s bar back');
    paired = true;
    rk.soundSystemChanged();
  }
  function pairedAgain() {
    assert.strictEqual(tv.keys.speakerBar, true);
    assert.deepEqual(told, [true, false, true]);
    rk.setSpeakerVolumeBar(false, guard(function (off) {
      assert.ok(off.ok, off.error);
      rk.soundSystemChanged();
      fs.unlinkSync(view);
      assert.strictEqual(told.length, 4, 'nothing to do while switched off');
      console.log('  ✓ without the log a paired Sonos has the sound system\'s volume offered, where the bar can be drawn, and pairing or removing one takes effect at once');
      next();
    }));
  }
});

// The Linux CEC monitor is a source like a Sonos: offered only where the bar can be drawn (not webOS 4).
step(function (next) {
  freshTv();
  bar.allowed = true;
  var view = path.join(dir, 'MonitorStarfishVolume.qml');
  fs.writeFileSync(view, 'text: LS.audioService.volume');
  function init(file) {
    rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
      cecLog: function () { return false; }, cecMonitor: function () { return true; }, starfishVolume: file,
      inputBarAllowed: function () { return bar.allowed; },
      inputBarApp: function (action, cb) { process.nextTick(function () { cb({ ok: true }); }); },
      onInputBarKey: function () {} });
  }
  init(path.join(dir, 'missing.qml'));
  rk.setSpeakerVolumeBar(true, guard(function (refused) {
    assert.strictEqual(refused.ok, false, 'not where the bar cannot be drawn');
    init(view);
    rk.getVolumeSettings(guard(function (r) {
      assert.strictEqual(r.speakerBarOffered, true);
      fs.unlinkSync(view);
      console.log('  ✓ without the log the CEC monitor has the sound system\'s volume offered, only where the bar can be drawn');
      next();
    }));
  }));
});

// LG's notices in the bars' look: the filter goes in with no key set, and is told the colour.
step(function (next) {
  freshTv();
  var on = true, tone = 'black', transparent = false;
  var ours = function () { return tv.chain.some(function (e) { return e && e.handler === rk.HANDLER; }); };
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, notices: function () { return on; }, surfaceTone: function () { return tone; }, transparentBars: function () { return transparent; } });
  rk.noticesChanged();
  setTimeout(guard(function () {
    assert.ok(ours(), 'the filter goes in with no key set');
    assert.strictEqual(tv.keys.notices, true);
    assert.strictEqual(tv.keys.black, true, 'in the colour chosen');
    tone = 'blue-grey';
    transparent = true;
    rk.surfaceToneChanged();
    setTimeout(guard(function () {
      assert.strictEqual(tv.keys.blueGrey, true, 'and another as it is chosen');
      assert.strictEqual(tv.keys.noticesTransparent, true, 'transparency reaches the filter');
      on = false;
      rk.noticesChanged();
      setTimeout(guard(function () {
        assert.strictEqual(tv.keys.notices, undefined, 'switched off, the filter puts LG\'s look back');
        console.log('  \u2713 LG\'s notices take the bars\' look with no key set, follow the colour, and go back');
        next();
      }), 50);
    }), 50);
  }), 50);
});

// The TV's own volume in a look of Glasshouse's: offered only where LG's volume view is a file
// reading LS.audioService, puts the filter in with no key set, and has the server follow HDR.
step(function (next) {
  freshTv();
  var starfish = path.join(dir, 'StarfishVolume.qml');
  var picture = { hdr_mode: 'sdr' };
  var tone = 'graphite';
  var init = function () {
    // As the steps around this one have it, with LG's volume view and the picture engine added.
    rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
      starfishVolume: starfish, readPicture: function () { return picture; }, surfaceTone: function () { return tone; },
      inputBarAllowed: function () { return bar.allowed; },
      inputBarApp: function (action, cb) {
        bar.calls.push(action);
        process.nextTick(function () { cb({ ok: action !== 'install' || bar.installs }); });
      },
      onInputBarKey: function () { bar.pokes++; } });
  };
  try { fs.unlinkSync(MAP); } catch (e) {}
  init();
  var ours = function () { return tv.chain.some(function (e) { return e && e.handler === rk.HANDLER; }); };
  rk.getVolumeSettings(guard(function (none) {
    assert.strictEqual(none.volumeStyleOffered, false, 'not offered without LG\'s volume view (a B8, webOS 11)');
    assert.strictEqual(none.volumeStyle, 'lg');
    rk.setVolumeStyle('dial', guard(function (refused) {
      assert.strictEqual(refused.ok, false, 'nor can it be chosen there');
      fs.writeFileSync(starfish, 'BaseView { property int v: LS.audioService.volume }');
      init();
      rk.setVolumeStyle('round', guard(function (bad) {
        assert.strictEqual(bad.ok, false, 'only lg, dial or slim');
        rk.setVolumeStyle('dial', guard(function (on) {
          assert.ok(on.ok, on.error);
          assert.ok(ours(), 'the filter goes in with no key set');
          assert.strictEqual(tv.keys.volumeStyle, 'dial', 'and is told the look');
          assert.strictEqual(tv.keys.volumeHdrDim, undefined, 'dimming is on unless switched off');
          assert.strictEqual(tv.keys.blueGrey, undefined, 'graphite');
          tone = 'blue-grey';
          rk.surfaceToneChanged();
          assert.strictEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).volumeStyle, 'dial', 'kept in the file');
          assert.strictEqual(tv.hdr, false, 'the server follows HDR: SDR now');
          picture = { hdr_mode: 'hdr10' };
          setTimeout(function () {
            assert.strictEqual(tv.hdr, true, 'and writes it as HDR starts');
            assert.strictEqual(tv.keys.blueGrey, true, 'a colour chosen on the Appearance tab reaches the filter');
            assert.strictEqual(tv.keys.volumeStyle, 'dial', 'with the rest as it was');
            tone = 'black';
            rk.getVolumeSettings(guard(function (r) {
              assert.strictEqual(r.volumeStyleOffered, true);
              assert.strictEqual(r.volumeStyle, 'dial');
              assert.strictEqual(r.volumeHdrDim, true);
              rk.setVolumeHdrDim(false, guard(function (dimOff) {
                assert.ok(dimOff.ok, dimOff.error);
                assert.strictEqual(tv.keys.volumeHdrDim, false, 'dimming off reaches the filter');
                assert.strictEqual(tv.keys.blueGrey, undefined, 'and black in its place');
                assert.strictEqual(tv.keys.black, true);
                tone = 'graphite';
                assert.strictEqual(tv.hdr, false, 'and HDR is no longer followed, left as not HDR');
                rk.setVolumeStyle('slim', guard(function (slim) {
                  assert.ok(slim.ok, slim.error);
                  assert.strictEqual(tv.keys.volumeStyle, 'slim');
                  assert.strictEqual(tv.keys.black, undefined, 'and graphite again');
                  rk.setVolumeHdrDim(true, guard(function () {
                    rk.setVolumeStyle('lg', guard(function (back) {
                      assert.ok(back.ok, back.error);
                      assert.strictEqual(tv.keys.volumeStyle, undefined, 'LG\'s own: the filter leaves the volume alone');
                      assert.strictEqual(fs.existsSync(MAP), false, 'and nothing is kept');
                      console.log('  \u2713 the volume display is offered only where LG\'s volume view reads LS.audioService, puts the filter in, reaches it, and follows HDR while dimming is on');
                      init();
                      fs.unlinkSync(starfish);
                      next();
                    }));
                  }));
                }));
              }));
            }));
          }, 1200);
        }));
      }));
    }));
  }));
});

// The frame rate on screen: offered where the volume looks are, kept in the file, and told to the filter with no key set.
step(function (next) {
  freshTv();
  var starfish = path.join(dir, 'StarfishVolume.qml');
  var init = function () {
    rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir, starfishVolume: starfish,
      inputBarAllowed: function () { return bar.allowed; },
      inputBarApp: function (action, cb) {
        bar.calls.push(action);
        process.nextTick(function () { cb({ ok: action !== 'install' || bar.installs }); });
      },
      onInputBarKey: function () { bar.pokes++; } });
  };
  try { fs.unlinkSync(MAP); } catch (e) {}
  init();
  rk.getFrameCounter(guard(function (none) {
    assert.deepEqual(none, { offered: false, corner: '' });
    rk.setFrameCounter('left', guard(function (refused) {
      assert.strictEqual(refused.ok, false, 'not where the compositor cannot draw it');
      fs.writeFileSync(starfish, 'BaseView { property int v: LS.audioService.volume }');
      init();
      rk.setFrameCounter('middle', guard(function (bad) {
        assert.strictEqual(bad.ok, false);
        rk.setFrameCounter('left', guard(function (on) {
          assert.ok(on.ok, on.error);
          assert.ok(tv.chain.some(function (e) { return e && e.handler === rk.HANDLER; }), 'the filter goes in with no key set');
          assert.strictEqual(tv.keys.frameCounter, 'left');
          rk.setVolumeStyle('dial', guard(function () {
            assert.strictEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).frameCounter, 'left', 'kept when another setting changes');
            rk.setVolumeStyle('lg', guard(function () {
              rk.setFrameCounter('off', guard(function (off) {
                assert.ok(off.ok, off.error);
                assert.strictEqual(tv.keys.frameCounter, undefined);
                assert.strictEqual(fs.existsSync(MAP), false, 'and nothing is kept');
                init();
                fs.unlinkSync(starfish);
                counterItem();
                console.log('  \u2713 the frame rate on screen is offered only where it can be drawn, and made and taken off as it is set');
                next();
              }));
            }));
          }));
        }));
      }));
    }));
  }));
  // The filter's part, with a stand-in for the compositor's item.
  function counterItem() {
    var counter = require('../server/lib/framecounter'), made = 0, front = 'com.webos.app.hdmi2';
    var old = { objectName: counter.COUNTER, destroy: function () { old.gone = true; } };
    var host = { children: [old] };
    var box = require('vm').createContext({ console: console, views: { starfishVolume: { parent: host } }, glasshousePowerState: 'Active',
      global: { isForegroundApp: function (id) { return id === front; } },
      Qt: { createQmlObject: function (qml, parent) {
        assert.strictEqual(parent, host);
        made++;
        return { destroy: function () { this.gone = true; } };
      } } });
    require('vm').runInContext(counter.filterSource(8080) + '\nfunction set(value) {\n' + counter.filterConfig() + '\n}', box);
    var run = function (code) { return require('vm').runInContext(code, box); };
    run('set({})');
    assert.strictEqual(old.gone, true, 'one left by an earlier filter is taken off');
    assert.strictEqual(made, 0);
    run('set({ frameCounter: "right" })');
    run('set({ frameCounter: "left" })');
    assert.strictEqual(made, 1);
    assert.strictEqual(run('glasshouseCounter.corner'), 'left');
    assert.strictEqual(run('glasshouseCounter.inFront()'), true);
    front = 'netflix';
    assert.strictEqual(run('glasshouseCounter.inFront()'), false, 'nothing is asked over an app');
    front = 'com.webos.app.hdmi1';
    run('glasshousePowerState = "Screen Off"');
    assert.strictEqual(run('glasshouseCounter.inFront()'), false, 'nor with the screen off');
    run('var item = glasshouseCounter; set({})');
    assert.strictEqual(run('item.gone && glasshouseCounter === null'), true);
  }
});

// 'No bar': the keys still change the brightness, and nothing opens or stays on the TV for them.
step(function (next) {
  var barOpened = function (f) { return f.launched.filter(function (l) { return l.id === 'com.tvweb.inputbar'; }); };
  bar.calls.length = 0;
  bar.pokes = 0;
  bar.allowed = true;
  bar.installs = true;
  rk.setRemoteKey('red', 'open', 'action:brightnessUp', guard(function (s) {
    assert.ok(s.ok, s.error);
    assert.deepEqual(bar.calls, ['install']);
    assert.strictEqual(tv.keys.osd, true);
    rk.setBrightnessBarStyle('none', guard(function (n) {
      assert.ok(n.ok, n.error);
      assert.strictEqual(rk.opensInputBar(), false, 'no key needs the bar\'s app now');
      assert.strictEqual(tv.keys.osd, undefined, 'the filter is not told to open it');
      assert.strictEqual(tv.keys.osdStyle, undefined);
      assert.deepEqual(bar.calls, ['install', 'remove'], 'its app is taken off the TV');
      var f = loadFilter();
      tv.backlight = 50;
      f.handle(1004, true, false);
      assert.strictEqual(tv.backlight, 60, 'the key still changes the brightness');
      assert.deepEqual(barOpened(f), [], 'and opens no bar');
      f.handle(1004, false, false);
      bar.calls.length = 0;
      rk.setRemoteKey('netflix', 'open', 'action:brightnessDown', guard(function (d) {
        assert.ok(d.ok, d.error);
        assert.deepEqual(bar.calls, [], 'a Brightness key set while there is no bar installs no app');
        bar.installs = false;
        rk.setBrightnessBarStyle('lg', guard(function (refused) {
          assert.strictEqual(refused.ok, false, 'a bar is refused when its app cannot be put on the TV');
          rk.getRemoteKeys(guard(function (r) {
            assert.strictEqual(r.brightnessBarStyle, 'none', 'and the style is left as it was');
            bar.installs = true;
            bar.pokes = 0;
            rk.setBrightnessBarStyle('horizontal', guard(function (back) {
              assert.ok(back.ok, back.error);
              assert.strictEqual(bar.calls[bar.calls.length - 1], 'install', 'a style that shows a bar puts its app back first');
              assert.strictEqual(bar.pokes, 1, 'and tells the preloader');
              assert.strictEqual(rk.opensInputBar(), true);
              assert.strictEqual(tv.keys.osd, true);
              assert.strictEqual(tv.keys.osdStyle, 'horizontal');
              rk.setBrightnessBarStyle('lg', guard(function () {
                rk.setRemoteKey('red', 'lg', '', guard(function () {
                  rk.setRemoteKey('netflix', 'lg', '', guard(function () {
                    console.log('  ✓ no bar: a Brightness key changes the brightness and opens nothing, its app is taken off the TV and put back with the next style');
                    next();
                  }));
                }));
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

step(function (next) {
  var src = rk.filterSource();
  assert.ok(src.indexOf('codes["kbdF1"] = Qt.Key_F1') !== -1, 'F1 is in the map');
  assert.ok(src.indexOf('codes["kbdF12"] = Qt.Key_F12') !== -1, 'F12 is in the map');
  // The TV rewrites Ctrl chords before any filter runs, so nothing here waits on Ctrl.
  assert.strictEqual(src.indexOf('glasshouseCtrlKeyCodes'), -1, 'no Ctrl map is generated');
  assert.strictEqual(src.indexOf('Qt.Key_Control'), -1, 'the filter does not track Ctrl');
  console.log('  ✓ the F-keys are in the filter and nothing depends on Ctrl, which the TV rewrites');
  next();
});

// webOS 4's filter reaches no view to draw the voice card in, so the press opens the input bar's app for it.
step(function (next) {
  var src = rk.filterSource();
  assert.ok(src.indexOf('applicationManager.launch("com.tvweb.inputbar", JSON.stringify({ "glasshouse": "voice" }))') !== -1,
    'with no card made, the press opens the bar\'s app to draw it');
  console.log('  \u2713 where no voice card can be made, the press opens the input bar\'s app for it');
  next();
});

// webOS 11 has no JavaScript filters. A TV whose keys come from the WebOS module
// alone still has keys to set, but none of the F-keys: there is no filter of
// Glasshouse's for a keyboard key to be taken by.
step(function (next) {
  var nativeDir = path.join(dir, 'KeyFiltersNative');
  fs.mkdirSync(nativeDir);
  fs.writeFileSync(path.join(nativeDir, 'keyfilter.txt'), 'Qt.Key_F1 Qt.Key_F2');
  var plugin = path.join(stateDir, 'libpluginnofilter.so');
  fs.writeFileSync(plugin, 'x\u0000Key_webOS_ChannelUp\u0000Key_webOS_ChannelDown\u0000');
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: nativeDir, webosPlugin: plugin });
  rk.getRemoteKeys(guard(function (r) {
    var names = r.keys.map(function (k) { return k.key; });
    assert.deepEqual(names.filter(function (n) { return /^channel/.test(n); }), ['channelup', 'channeldown'],
      'the keys the WebOS module defines are still offered');
    assert.deepEqual(names.filter(function (n) { return /^kbd/.test(n); }), [], 'no keyboard keys without JavaScript filters');
    fs.unlinkSync(plugin);
    fs.unlinkSync(path.join(nativeDir, 'keyfilter.txt'));
    fs.rmdirSync(nativeDir);
    rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
    console.log('  ✓ where the key filters are not JavaScript, the module\'s keys are offered and no keyboard key is');
    next();
  }));
});

// The keys of the remotes in use: those on none of them are marked, only where all are known
step(function (next) {
  var known = { id: 'A', title: 'Remote A', complete: true, image: 'generic.png', keys: { netflix: 'measured', amazon: 'measured' } };
  var selected = [known];
  rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    detectRemotes: function (cb) { process.nextTick(function () { cb({ auto: selected, detected: [] }); }); } });
  rk.getRemoteKeys(guard(function (r) {
    var off = r.keys.filter(function (k) { return k.offRemote; }).map(function (k) { return k.key; });
    assert.ok(off.length > 0 && off.indexOf('netflix') === -1 && off.indexOf('amazon') === -1, 'keys the remote lacks are marked, its own are not');
    assert.ok(r.keys.some(function (k) { return k.key === 'kbdF1'; }), 'the F-keys are offered here');
    assert.ok(!off.some(function (n) { return /^kbd/.test(n); }), 'a keyboard\'s F-keys are on no remote, and never marked off one');
    assert.ok(off.indexOf('red') !== -1);
    assert.strictEqual(r.remotes.canFold, true);
    assert.strictEqual(r.remotes.folding, true);
    assert.deepEqual(r.remotes.selected, [{ id: 'A', title: 'Remote A', image: 'generic.png', numberKeys: null }], 'not known: null');
    assert.strictEqual(r.remotes.unknown, 0);
    assert.strictEqual(r.remotes.why, '', 'nothing to explain while it folds');
    rk.setRemoteKey('red', 'open', 'netflix', guard(function (s) {
      assert.ok(s.ok, s.error);
      rk.getRemoteKeys(guard(function (changed) {
        var red = changed.keys.filter(function (k) { return k.key === 'red'; })[0];
        assert.strictEqual(red.action, 'open');
        assert.strictEqual(red.offRemote, true, 'marked all the same: the page keeps a changed key in sight');
        selected = [known, null];
        rk.getRemoteKeys(guard(function (withUnknown) {
          assert.ok(!withUnknown.keys.some(function (k) { return k.offRemote; }), 'an unknown remote in use folds nothing');
          assert.strictEqual(withUnknown.remotes.canFold, false);
          assert.strictEqual(withUnknown.remotes.folding, false);
          assert.strictEqual(withUnknown.remotes.unknown, 1);
          assert.strictEqual(withUnknown.remotes.why, 'unknown', 'says why: a remote not in the catalogue');
          selected = [{ id: 'U', title: 'Unfinished', complete: false, keys: { netflix: 'measured' } }];
          rk.getRemoteKeys(guard(function (unfinished) {
            assert.ok(!unfinished.keys.some(function (k) { return k.offRemote; }), 'nor does an unfinished list');
            assert.strictEqual(unfinished.remotes.canFold, false);
            assert.strictEqual(unfinished.remotes.why, 'unfinished', 'says why: a list not finished');
            selected = [];
            rk.getRemoteKeys(guard(function (none) {
              assert.ok(!none.keys.some(function (k) { return k.offRemote; }), 'nor does no remote');
              assert.strictEqual(none.remotes.canFold, false);
              assert.strictEqual(none.remotes.why, 'none', 'says why: no remote known');
              rk.init({ luna: luna, inputNames: {}, stateDir: stateDir, filtersDir: filtersDir, detectRemotes: function () { throw new Error('lookup failed'); } });
              rk.getRemoteKeys(guard(function (failed) {
                assert.ok(failed.ok && !failed.keys.some(function (k) { return k.offRemote; }), 'a lookup that fails folds nothing');
                rk.setRemoteKey('red', 'lg', '', guard(function () {
                  console.log('  ✓ keys on none of the remotes in use are marked where every remote is known, and never otherwise');
                  next();
                }));
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

// Which remotes the tab is for: automatic (folds to what is in use) or all buttons.
step(function (next) {
  var detected = [{ name: 'LGE MR25GA', id: 'MR25GA', title: 'Magic Remote MR25GA', image: 'generic.png', current: true }];
  rk.init({ luna: luna, inputNames: {}, stateDir: stateDir, filtersDir: filtersDir,
    detectRemotes: function (cb) { cb({ auto: [{ id: 'A', title: 'Remote A', complete: true, keys: { netflix: 'measured' } }], detected: detected }); } });
  var file = path.join(stateDir, 'remotekeys.json');
  rk.getRemoteKeys(guard(function (r) {
    assert.strictEqual(r.remotes.mode, 'auto');
    assert.strictEqual(r.remotes.canFold, true);
    assert.strictEqual(r.remotes.folding, true, 'automatic follows what is in use');
    assert.deepEqual(r.remotes.detected, detected, 'what was detected, for the page to say');
    rk.setRemoteSelection('all', guard(function (a) {
      assert.ok(a.ok, a.error);
      assert.ok(fs.existsSync(file), 'kept with the keys');
      rk.getRemoteKeys(guard(function (all) {
        assert.strictEqual(all.remotes.mode, 'all');
        assert.strictEqual(all.remotes.canFold, true, 'the switch stays offered while folding is turned off');
        assert.strictEqual(all.remotes.folding, false, 'all buttons folds nothing');
        assert.ok(all.keys.some(function (k) { return k.offRemote; }), 'keys off the remote in use stay marked, so the page can still set them apart');
        assert.ok(!all.keys.filter(function (k) { return k.offRemote; }).some(function (k) { return k.key === 'netflix'; }), 'its own key is not marked');
        // Refused: no such mode
        rk.setRemoteSelection('some', guard(function (mode) {
          assert.strictEqual(mode.ok, false);
          // The choice survives changes to the keys
          rk.setRemoteKey('red', 'open', 'netflix', guard(function () {
            rk.setRemoteKey('red', 'lg', '', guard(function () {
              assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).remotes.mode, 'all', 'kept with every key as LG has it');
              rk.setRemoteSelection('auto', guard(function (back) {
                assert.ok(back.ok, back.error);
                assert.ok(!fs.existsSync(file), 'automatic is nothing kept, so no file where no key is set');
                console.log('  ✓ the remotes the tab is for are automatic or all buttons, kept with the keys and checked');
                next();
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

// Ambient light toggle: offered where PicCap is installed, flips /start or
// /stop in the filter without repeats, and drops out cleanly if PicCap goes.
step(function (next) {
  var piccapHere = true;
  tv.piccapRunning = false;
  tv.piccapHold = null;
  rk.init({
    luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    piccap: function () { return piccapHere; }
  });
  rk.availabilityChanged();
  rk.getRemoteKeys(guard(function (r) {
    assert.ok(r.choices.some(function (c) { return c.id === 'action:piccap' && c.kind === 'action' && c.title === 'Ambient light'; }),
      'Ambient light offered when PicCap is installed');
    rk.setRemoteKey('red', 'open', 'action:piccap', guard(function (s) {
      assert.ok(s.ok, s.error);
      assert.strictEqual(tv.keys.keys.red, 'action:piccap');
      var f = loadFilter();
      // Release and repeat do nothing; a press starts PicCap when stopped.
      assert.strictEqual(f.handle(1004, false, false), 'accepted');
      assert.strictEqual(f.handle(1004, true, true), 'accepted');
      assert.strictEqual(f.sent.length, 0, 'release and repeat ignored');
      assert.strictEqual(f.handle(1004, true, false), 'accepted');
      assert.strictEqual(tv.piccapRunning, true, 'started PicCap');
      // Next press stops PicCap when running.
      assert.strictEqual(f.handle(1004, true, false), 'accepted');
      assert.strictEqual(tv.piccapRunning, false, 'stopped PicCap');
      // Overlapping press while /status is in flight is ignored until it settles.
      tv.piccapHold = [];
      assert.strictEqual(f.handle(1004, true, false), 'accepted');
      assert.strictEqual(f.handle(1004, true, false), 'accepted');
      assert.strictEqual(tv.piccapHold.length, 1, 'busy guard drops overlapping press');
      tv.piccapHold.shift()();
      tv.piccapHold = null;
      assert.strictEqual(tv.piccapRunning, true, 'completed held toggle');
      // With the server answering, it toggles PicCap and the filter asks PicCap nothing (#1757).
      var posted = [], answer = 200;
      function FakeXhr() { this.readyState = 0; this.status = 0; }
      FakeXhr.prototype.open = function (method, url) { this.method = method; this.url = url; };
      FakeXhr.prototype.setRequestHeader = function (k, v) { this.type = v; };
      FakeXhr.prototype.send = function () {
        posted.push(this.method + ' ' + this.url + ' ' + this.type);
        this.readyState = 4; this.status = answer; this.onreadystatechange();
      };
      var fx = loadFilter(null, { XMLHttpRequest: FakeXhr });
      var before = tv.piccapRunning;
      assert.strictEqual(fx.handle(1004, true, false), 'accepted');
      assert.deepEqual(posted, ['POST http://127.0.0.1:8080/api/remotekeys/piccap application/json']);
      assert.strictEqual(tv.piccapRunning, before, 'PicCap left to the server');
      assert.ok(!fx.sent.some(function (x) { return /piccap/.test(x.uri); }), 'no call to PicCap from the compositor');
      // The server not answering: PicCap is asked from the filter, as before.
      answer = 0;
      var fy = loadFilter(null, { XMLHttpRequest: FakeXhr });
      assert.strictEqual(fy.handle(1004, true, false), 'accepted');
      assert.strictEqual(tv.piccapRunning, !before, 'toggled from the filter without the server');
      tv.piccapRunning = before;
      // Removing PicCap stops putting the key in configd while keeping the saved label.
      piccapHere = false;
      rk.availabilityChanged();
      setTimeout(guard(function () {
        assert.strictEqual(tv.keys.keys.red, undefined, 'omitted from active filter while PicCap is absent');
        rk.getRemoteKeys(guard(function (gone) {
          assert.ok(!gone.choices.some(function (c) { return c.id === 'action:piccap'; }), 'not offered when PicCap is absent');
          var red = gone.keys.filter(function (k) { return k.key === 'red'; })[0];
          assert.strictEqual(red.opens, 'Ambient light', 'keeps friendly title while missing');
          rk.setRemoteKey('red', 'lg', '', guard(function () {
            console.log('  ✓ Ambient light toggle toggles PicCap in the filter without repeats and hides when absent');
            // The server's side: the toggle it is given, its answer passed back.
            var toggles = 0;
            rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
              togglePiccap: function (cb) { toggles++; cb({ ok: true, isRunning: true }); } });
            rk.piccapFromFilter(guard(function (r) {
              assert.deepEqual([toggles, r.ok], [1, true]);
              rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir });
              rk.piccapFromFilter(guard(function (r2) {
                assert.strictEqual(r2.ok, false, 'no PicCap, no toggle');
                console.log('  ✓ the filter asks the server to toggle PicCap, and asks PicCap itself only where the server does not answer');
                next();
              }));
            }));
          }));
        }));
      }), 20);
    }));
  }));
});

// AirPlay (#3099): offered only where the TV has it, and opened by the server, by its app if its page is refused.
step(function (next) {
  var posted = [], sent = [], there = false, refuse = false;
  rk.init({ stateDir: stateDir, filtersDir: filtersDir, luna: function (uri, params, cb) {
    if (uri === 'airplay.service/showAirplayPage') { sent.push(uri); return cb(refuse ? { returnValue: false } : { returnValue: true }); }
    if (uri === 'com.webos.applicationManager/launch' && params.id === 'airplay') { sent.push('launch airplay'); return cb({ returnValue: true }); }
    luna(uri, params, uri !== 'com.webos.applicationManager/listApps' ? cb : function (r) {
      cb(there ? { returnValue: true, apps: r.apps.concat([{ id: 'airplay', title: 'AirPlay', visible: false }]) } : r);
    });
  } });
  var offered = function (r) { return r.choices.filter(function (c) { return c.id === 'action:airplay'; }).length; };
  rk.getRemoteKeys(guard(function (without) {
    assert.strictEqual(offered(without), 0, 'not offered on a TV without AirPlay');
    rk.setRemoteKey('red', 'open', 'action:airplay', guard(function (no) {
      assert.strictEqual(no.ok, false, 'nor accepted there');
      there = true;
      rk.getRemoteKeys(guard(function (withIt) {
        assert.strictEqual(offered(withIt), 1);
        rk.setRemoteKey('red', 'open', 'action:airplay', guard(function (r) {
          assert.ok(r.ok, r.error);
          function FakeXhr() {}
          FakeXhr.prototype.open = function (method, url) { this.url = method + ' ' + url; };
          FakeXhr.prototype.setRequestHeader = function () {};
          FakeXhr.prototype.send = function (body) { posted.push(this.url + ' ' + body); };
          var f = loadFilter(null, { XMLHttpRequest: FakeXhr });
          assert.strictEqual(f.handle(1004, true, false), 'accepted');
          assert.strictEqual(f.handle(1004, true, true), 'accepted');
          assert.strictEqual(f.handle(1004, false, false), 'accepted');
          assert.deepEqual(posted, ['POST http://127.0.0.1:8080/api/remotekeys/airplay {}']);
          rk.openAirPlayFromPress();
          assert.deepEqual(sent, ['airplay.service/showAirplayPage']);
          refuse = true;
          rk.openAirPlayFromPress();
          assert.deepEqual(sent.slice(1), ['airplay.service/showAirplayPage', 'launch airplay']);
          there = false;
          rk.getRemoteKeys(guard(function (after) {
            assert.strictEqual(after.keys.filter(function (k) { return k.key === 'red'; })[0].opens, 'AirPlay', 'a saved key keeps its name');
            rk.setRemoteKey('red', 'lg', '', guard(function () {
              rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
              console.log('  \u2713 AirPlay is offered where the TV has it, and opened by the server once for each press');
              next();
            }));
          }));
        }));
      }));
    }));
  }));
});

// Sound output (#1136): the filter only tells the server, once for each press, and the outputs to tick come with the keys.
step(function (next) {
  var presses = 0, posted = [];
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, soundKey: {
    press: function () { presses++; }, choices: function (cb) { cb([{ id: 'headphone', title: 'Headphone / AUX', on: true }]); }
  } });
  rk.getRemoteKeys(guard(function (before) {
    assert.ok(before.choices.some(function (c) { return c.id === 'action:soundOutput' && !c.pressOnly; }));
    assert.strictEqual(before.soundOutputs, undefined, 'nothing to tick until a key is set to it');
    rk.setRemoteKey('red', 'open', 'action:soundOutput', guard(function (r) {
      assert.ok(r.ok, r.error);
      function FakeXhr() {}
      FakeXhr.prototype.open = function (method, url) { this.url = method + ' ' + url; };
      FakeXhr.prototype.setRequestHeader = function () {};
      FakeXhr.prototype.send = function (body) { posted.push(this.url + ' ' + body); };
      var f = loadFilter(null, { XMLHttpRequest: FakeXhr });
      assert.strictEqual(f.handle(1004, true, false), 'accepted');
      assert.strictEqual(f.handle(1004, true, true), 'accepted');
      assert.strictEqual(f.handle(1004, false, false), 'accepted');
      assert.deepEqual(posted, ['POST http://127.0.0.1:8080/api/remotekeys/sound-output {}']);
      rk.soundOutputFromPress();
      assert.strictEqual(presses, 1);
      rk.getRemoteKeys(guard(function (after) {
        assert.deepEqual(after.soundOutputs, [{ id: 'headphone', title: 'Headphone / AUX', on: true }]);
        rk.setRemoteKey('red', 'lg', '', guard(function () {
          rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir });
          console.log('  \u2713 a key set to Sound output tells the server of each press');
          next();
        }));
      }));
    }));
  }));
});

step(function (next) {
  var profile = path.join(stateDir, 'oss_setting_info_stb.txt');
  var capture = 'capture:DISPLAY:1920x1080', captured = [], watching;
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, webosVersion: '4.4.3',
    pairedRemote: function () { return { id: 'MR18' }; }, stbSettingsDir: stateDir,
    watchStb: function (on) { watching = on; }, screenshots: function () { return true; },
    takeScreenshot: function (id) { captured.push(id); } });
  rk.setRemoteKey('stb', 'open', capture, guard(function (answer) {
    assert.ok(answer.ok && watching);
    assert.strictEqual(rk.stbAction(), capture);
    rk.handleScreenshotKey(1021);
    assert.deepEqual(captured, [], 'the button alone must not trigger capture');
    rk.runStbAction(capture);
    assert.deepEqual(captured, [capture]);
    fs.writeFileSync(profile, '');
    assert.strictEqual(rk.stbAction(), undefined);
    rk.runStbAction(capture);
    assert.deepEqual(captured, [capture], 'a new profile disables the mapping immediately');
    rk.getRemoteKeys(guard(function (result) {
      assert.ok(!result.keys.some(function (k) { return k.key === 'stb'; }));
      rk.setRemoteKey('stb', 'open', 'netflix', guard(function (blocked) {
        assert.strictEqual(blocked.ok, false);
        fs.unlinkSync(profile);
        rk.setRemoteKey('stb', 'lg', '', guard(function (reset) {
          assert.ok(reset.ok && !watching);
          next();
        }));
      }));
    }));
  }));
});

// A B8's MR18 (webOS 4.4.3): Text, T.Opt, Live Zoom, AD and the 123 button are
// offered from the WebOS module, and the number keys where LG's filters handle
// them; one that is set is taken and opens what it is set to.
step(function (next) {
  var plugin = path.join(stateDir, 'libwebosglobalplugin.so');
  var KEYS_SRC = ['Teletext', 'TextOption', 'LiveZoom', 'AudioDescription', 'ScreenRemote', 'ProgramList', 'ChannelDash', 'ChannelBack'];
  fs.writeFileSync(plugin, 'x\u0000' + KEYS_SRC.map(function (n) { return 'Key_webOS_' + n; }).join('\u0000') + '\u0000');
  var numbers = path.join(filtersDir, 'numbers.js');
  rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, webosPlugin: plugin });
  rk.getRemoteKeys(guard(function (r) {
    var keys = r.keys.map(function (k) { return k.key; });
    ['teletext', 'textoption', 'livezoom', 'ad', 'screenremote', 'programlist', 'dash', 'previouschannel'].forEach(function (k) { assert.ok(keys.indexOf(k) !== -1, k + ' offered from the module'); });
    assert.ok(keys.indexOf('num1') === -1, 'no number keys where LG\'s filters do not handle them');
    fs.writeFileSync(numbers, 'if (key >= Qt.Key_1 && key <= Qt.Key_9 || key === Qt.Key_0) {}');
    rk.init({ luna: luna, stateDir: stateDir, filtersDir: filtersDir, webosPlugin: plugin });
    rk.getRemoteKeys(guard(function (r2) {
      var nums = r2.keys.filter(function (k) { return /^num/.test(k.key); });
      assert.deepEqual(nums.map(function (k) { return k.title; }), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
      assert.ok(nums.every(function (k) { return k.numberKey === true; }), 'each says it takes the digit and Quick Access');
      rk.setRemoteKey('teletext', 'open', 'netflix', guard(function (a) {
        assert.ok(a.ok, a.error);
        rk.setRemoteKey('num5', 'open', 'youtube.leanback.v4', guard(function (b) {
          assert.ok(b.ok, b.error);
          var f = loadFilter(null, {
            WebOS: { Key_webOS_Teletext: 1201, Key_webOS_TextOption: 1202 },
            Qt: { Key_Super_L: 2001, Key_Video: 2002, Key_5: 53, Key_6: 54 }
          });
          assert.strictEqual(f.handle(1201, true, false), 'accepted');
          assert.strictEqual(f.handle(53, true, false), 'accepted');
          assert.deepEqual(f.launched.map(function (l) { return l.id; }), ['netflix', 'youtube.leanback.v4']);
          assert.strictEqual(f.handle(1202, true, false), 'next', 'T.Opt left to LG while it is not set');
          assert.strictEqual(f.handle(54, true, false), 'next', 'and the number keys not set');
          rk.setRemoteKey('teletext', 'lg', '', guard(function () {
            rk.setRemoteKey('num5', 'lg', '', guard(function () {
              fs.unlinkSync(plugin);
              fs.unlinkSync(numbers);
              rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir });
              console.log('  ✓ Text, T.Opt, Live Zoom, AD, the 123 button and the number keys are offered and taken where the TV can');
              next();
            }));
          }));
        }));
      }));
    }));
  }));
});

// Home is named by what it opens: LG's Home, or Glasshouse Home where it runs under LG's Home's id.
step(function (next) {
  rk.getRemoteKeys(guard(function (r) {
    var home = r.choices.filter(function (c) { return c.id === 'com.webos.app.home'; })[0];
    assert.deepEqual([home.title, home.icon], ["LG's Home", 'lgHome']);
    rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir, homeIsGlasshouse: function () { return true; } });
    rk.getRemoteKeys(guard(function (r2) {
      var gh = r2.choices.filter(function (c) { return c.id === 'com.webos.app.home'; })[0];
      assert.deepEqual([gh.title, gh.icon], ['Glasshouse Home', 'glasshouse']);
      rk.init({ luna: luna, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir });
      console.log('  ✓ the Home choice says whether it opens LG\'s Home or Glasshouse Home');
      next();
    }));
  }));
});

// Glasshouse Home with a Home Assistant tile that steps in focus: Channel up
// and down set to Brightness go to Home while it is in front, and set the
// brightness anywhere else.
step(function (next) {
  fs.writeFileSync(FILTER, rk.filterSource(), 'utf8');
  var front = true;
  var f = loadFilter(null, { global: { isForegroundApp: function (id) { return front && id === 'com.webos.app.home'; } } });
  var UP = 1006;
  f.tell({ keys: { channelup: 'action:brightnessUp' } });
  assert.strictEqual(f.handle(UP, true, false), 'accepted', 'brightness without the flag');
  f.tell({ keys: { channelup: 'action:brightnessUp' }, homeAdjust: true });
  assert.strictEqual(f.handle(UP, true, false), 'next', 'to Home while its tile is in focus');
  assert.strictEqual(f.handle(UP, false, false), 'next', 'the release too');
  front = false;
  assert.strictEqual(f.handle(UP, true, false), 'accepted', 'brightness once Home is not in front');
  front = true;
  f.tell({ keys: { red: 'action:brightnessUp' }, homeAdjust: true });
  assert.strictEqual(f.handle(1004, true, false), 'accepted', 'only the channel keys are handed to Home');

  // The server's side: written only with a channel key set to Brightness, and only on a change.
  fs.writeFileSync(MAP, JSON.stringify({ keys: { red: 'action:brightnessUp' } }), 'utf8');
  var before = tv.keysWrites;
  rk.setHomeAdjust(true, guard(function (r) {
    assert.strictEqual(r.changed, false, 'no channel key set to Brightness');
    assert.strictEqual(tv.keysWrites, before);
    fs.writeFileSync(MAP, JSON.stringify({ keys: { channelup: 'action:brightnessUp', channeldown: 'action:brightnessDown' } }), 'utf8');
    rk.setHomeAdjust(true, guard(function (r2) {
      assert.ok(r2.ok && r2.changed);
      assert.strictEqual(tv.keys.homeAdjust, true);
      assert.strictEqual(tv.keys.keys.channelup, 'action:brightnessUp', 'the keys written with it');
      var writes = tv.keysWrites;
      rk.setHomeAdjust(true, guard(function (r3) {
        assert.strictEqual(r3.changed, false);
        assert.strictEqual(tv.keysWrites, writes, 'not written again');
        rk.setHomeAdjust(false, guard(function (r4) {
          assert.ok(r4.ok && r4.changed);
          assert.strictEqual(tv.keys.homeAdjust, undefined);
          console.log('  ✓ Channel up and down set to Brightness step a Home Assistant tile in focus on Glasshouse Home');
          next();
        }));
      }));
    }));
  }));
});

step(function (next) {
  var ha = { calls: [], kept: true };
  rk.init({ luna: function (uri, payload, cb) {
    if (uri === 'com.webos.applicationManager/listApps') {
      return luna(uri, payload, function (r) {
        r.apps = r.apps.concat([{ id: 'com.tvweb.habar', title: 'Home Assistant Bar' }]);
        cb(r);
      });
    }
    luna(uri, payload, cb);
  }, inputNames: { hdmi1: 'HDMI 1', hdmi2: 'Apple TV' }, stateDir: stateDir, filtersDir: filtersDir,
    haBarAllowed: function () { return true; },
    haBarKept: function () { return ha.kept; },
    haBarApp: function (action, cb) {
      ha.calls.push(action);
      process.nextTick(function () { cb({ ok: true }); });
    } });
  rk.getRemoteKeys(guard(function (r) {
    assert.strictEqual(r.choices.filter(function (c) { return c.id === 'com.tvweb.habar'; }).length, 1,
      'Home Assistant bar offered once even when listed by listApps');
    rk.setRemoteKey('red', 'open', 'com.tvweb.habar', guard(function (s) {
      assert.ok(s.ok, s.error);
      rk.setRemoteKey('red', 'lg', '', guard(function (s2) {
        assert.ok(s2.ok, s2.error);
        setImmediate(guard(function () {
          assert.deepEqual(ha.calls, ['install'], 'kept when another trigger (Quick Access / Bar) uses Home Assistant bar');
          ha.kept = false;
          rk.setRemoteKey('red', 'open', 'com.tvweb.habar', guard(function () {
            rk.setRemoteKey('red', 'lg', '', guard(function () {
              setImmediate(guard(function () {
                assert.deepEqual(ha.calls, ['install', 'install', 'remove'], 'removed once nothing else uses Home Assistant bar');
                console.log('  ✓ Home Assistant bar is offered once in Remote keys and kept until nothing else uses it');
                next();
              }));
            }));
          }));
        }));
      }));
    }));
  }));
});

function done() {
  fs.readdirSync(filtersDir).forEach(function (f) { fs.unlinkSync(path.join(filtersDir, f)); });
  fs.rmdirSync(filtersDir);
  fs.readdirSync(stateDir).forEach(function (f) { fs.unlinkSync(path.join(stateDir, f)); });
  fs.rmdirSync(stateDir);
  fs.rmdirSync(dir);
  console.log('test-remotekeys.js passed');
  process.exit(0);
}

run(0);
