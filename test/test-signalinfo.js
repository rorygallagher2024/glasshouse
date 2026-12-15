/**
 * test/test-signalinfo.js - The signal info overlay: what it shows from a
 * stats reading, its settings and what each does to the app, and that the
 * automatic showing launches it on a change of signal only (lib/signalinfo.js).
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var waitFor = require('./wait-for').waitFor;
var fs = require('fs');
var os = require('os');
var path = require('path');

var signalInfo = require('../server/lib/signalinfo');
var stats = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'stats-c4-webos9-hdr.json'), 'utf8'));

console.log('Running test-signalinfo.js ...');

var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'signalinfo-')) : path.join(os.tmpdir(), 'signalinfo-' + process.pid);
if (!fs.existsSync(dir)) fs.mkdirSync(dir);
var launches = [], installs = [], removes = [], installed = false, allowed = true, keyed = false, current = stats, subs = [];
function FakeSubscription(uri) { this.uri = uri; this.handlers = {}; subs.push(this); }
FakeSubscription.prototype.start = function () {};
function luna(uri, params, cb) {
  if (uri === 'com.webos.applicationManager/launch') launches.push(params.params);
  process.nextTick(function () { cb({ returnValue: true }); });
}
function setUp(restartMs) {
  launches = []; installs = []; removes = []; subs = [];
  signalInfo.init({
    luna: luna, stateDir: dir, Subscription: FakeSubscription, settleMs: 1, restartMs: restartMs,
    stats: function (cb) { cb(current); },
    picture: function (kind, port, cb) {
      cb({ ok: true, signal: { bits: 10, allm: false }, mode: { display: 'HDR Eco' }, light: 100, oled: true });
    },
    app: function (action, cb) {
      (action === 'install' ? installs : removes).push(action);
      installed = action === 'install';
      cb({ ok: true });
    },
    allowed: function () { return allowed; }, keyed: function () { return keyed; }, on: function () { return true; },
    exists: function () { return installed; }
  });
}

// What it shows, from a C4's HDR10 reading.
var built = signalInfo.build(stats, { signal: { bits: 10 }, mode: { display: 'HDR Eco' }, light: 100, oled: true });
assert.strictEqual(built.input, 'HDMI 1');
assert.strictEqual(built.width, 3840);
assert.strictEqual(built.height, 2160);
assert.strictEqual(built.hz, 60);
assert.strictEqual(built.hdr, 'HDR10');
assert.strictEqual(built.colorimetry, 'BT2020_RGBORYCbCr');
assert.strictEqual(built.chroma, 'YCbCr 4:2:2');
assert.strictEqual(built.bits, 10);
assert.strictEqual(built.maxCll, 1004);
assert.strictEqual(built.maxFall, 751);
assert.strictEqual(built.masteringMax, 1000);
assert.strictEqual(built.link, 'TMDS (6G)');
assert.strictEqual(built.hdcp, 'HDCP 2.3');
assert.strictEqual(built.allm, false);
assert.strictEqual(built.vrr, false);
assert.strictEqual(built.mode, 'HDR Eco');
assert.strictEqual(built.light, 100);

// A source that gave no MaxCLL or MaxFALL has none shown; a reading with nothing in it builds with nulls.
var noMeta = JSON.parse(JSON.stringify(stats));
noMeta.signal_format.max_cll = 0;
noMeta.signal_format.max_fall = 0;
assert.strictEqual(signalInfo.build(noMeta, null).maxCll, null);
assert.strictEqual(signalInfo.build(noMeta, null).bits, null);
assert.strictEqual(signalInfo.build({}, null).width, null);
assert.notStrictEqual(signalInfo.signatureOf(built), signalInfo.signatureOf(signalInfo.build({}, null)));

var steps = [];
function add(fn) { steps.push(fn); }
function run(i) {
  if (i >= steps.length) return console.log('test-signalinfo.js passed');
  try { steps[i](function () { setTimeout(function () { run(i + 1); }, 10); }); }
  catch (e) { console.error('  ✗ ' + e.message); process.exit(1); }
}

// Settings: defaults, saved values, refused values.
add(function (next) {
  setUp();
  var s = signalInfo.settings();
  assert.deepStrictEqual(s, {
    enabled: false, mode: 'auto', corner: 'tr', background: 'black',
    markers: false, grid: true, cross: false, safeAction: false, safeTitle: false,
    pitch: 120, colour: 'white', thickness: 2, aspect: 'off'
  });
  signalInfo.configure({ mode: 'sideways' }, function (r) {
    assert.strictEqual(r.ok, false);
    signalInfo.configure({ enabled: true, mode: 'always', corner: 'bl', background: 'glass' }, function (r2) {
      assert.strictEqual(r2.ok, true);
      var saved = signalInfo.settings();
      assert.deepStrictEqual([saved.enabled, saved.mode, saved.corner, saved.background], [true, 'always', 'bl', 'glass']);
      assert.deepStrictEqual(installs, ['install'], 'the app goes on with the switch');
      signalInfo.configure({ enabled: false }, function (r3) {
        assert.strictEqual(r3.ok, true);
        assert.deepStrictEqual(removes, ['remove'], 'and off with it');
        next();
      });
    });
  });
});

// A key keeps the app while the switch is off.
add(function (next) {
  setUp();
  installed = true;
  keyed = true;
  signalInfo.configure({ enabled: true }, function () {
    signalInfo.configure({ enabled: false }, function () {
      assert.deepStrictEqual(removes, [], 'a key still opens it');
      keyed = false;
      next();
    });
  });
});

// Not offered: nothing is opened or changed.
add(function (next) {
  setUp();
  allowed = false;
  signalInfo.open(function (r) {
    assert.strictEqual(r.ok, false);
    signalInfo.configure({ enabled: true }, function (r2) {
      assert.strictEqual(r2.ok, false);
      allowed = true;
      next();
    });
  });
});

// Opening puts the app on first where it is not there.
add(function (next) {
  setUp();
  installed = false;
  signalInfo.open(function (r) {
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(installs, ['install']);
    assert.deepStrictEqual(launches, [{ press: true }]);
    next();
  });
});

// Auto: the first reading is the baseline; a change launches the app, the same reading does not; a screen saver or the TV off holds it back.
add(function (next) {
  setUp();
  installed = true;
  signalInfo.configure({ enabled: true, mode: 'auto' }, function () {
    launches = [];
    signalInfo.start();
    var sub = subs[0];
    assert.strictEqual(sub.uri, 'com.webos.service.videooutput/getStatus');
    sub.handlers.message({});
    setTimeout(function () {
      assert.deepStrictEqual(launches, [], 'the first reading is the baseline');
      sub.handlers.message({});
      setTimeout(function () {
        assert.deepStrictEqual(launches, [], 'the same signal shows nothing');
        current = JSON.parse(JSON.stringify(stats));
        current.signal_timing = { width: 1920, height: 1080, refresh_hz: 24 };
        current.source_frame_rate = { hz: 24, vrr_type: 'off', port: 'HDMI1' };
        sub.handlers.message({});
        setTimeout(function () {
          assert.deepStrictEqual(launches, [{ auto: true }], 'a new format launches the overlay');
          current = JSON.parse(JSON.stringify(current));
          current.signal_timing = { width: 3840, height: 2160, refresh_hz: 60 };
          current.screenSaver = true;
          sub.handlers.message({});
          setTimeout(function () {
            assert.strictEqual(launches.length, 1, 'not while a screen saver runs');
            current = stats;
            next();
          }, 20);
        }, 20);
      }, 20);
    }, 20);
  });
});

// Auto: the signal at the moment it is switched on is the baseline, so the first change after it shows; a position change keeps the baseline.
add(function (next) {
  setUp();
  installed = true;
  current = stats;
  // From Off, as the saved settings of the step before are Auto already.
  signalInfo.configure({ enabled: true, mode: 'off' }, function () {
  signalInfo.configure({ mode: 'auto' }, function () {
    setTimeout(function () {
      launches = [];
      signalInfo.start();
      signalInfo.configure({ corner: 'bl' }, function () {
        current = JSON.parse(JSON.stringify(stats));
        current.signal_timing = { width: 1920, height: 1080, refresh_hz: 24 };
        current.source_frame_rate = { hz: 24, vrr_type: 'off', port: 'HDMI1' };
        subs[0].handlers.message({});
        setTimeout(function () {
          assert.deepStrictEqual(launches, [{ auto: true }], 'the first message after switching on is a change');
          current = stats;
          next();
        }, 20);
      });
    }, 20);
  });
  });
});

// Off: a change launches nothing.
add(function (next) {
  setUp();
  installed = true;
  signalInfo.configure({ enabled: true, mode: 'off' }, function () {
    launches = [];
    signalInfo.start();
    subs[0].handlers.message({});
    setTimeout(function () {
      current = JSON.parse(JSON.stringify(stats));
      current.signal_timing = { width: 1280, height: 720, refresh_hz: 50 };
      subs[0].handlers.message({});
      setTimeout(function () {
        assert.deepStrictEqual(launches, []);
        next();
      }, 20);
    }, 20);
  });
});

// The overlay's data, with the picture details only on an HDMI input.
add(function (next) {
  setUp();
  current = stats;
  signalInfo.read(function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.on, true);
    assert.strictEqual(r.screenSaver, false);
    assert.strictEqual(r.signal.mode, 'HDR Eco');
    current = JSON.parse(JSON.stringify(stats));
    current.app_id = 'netflix';
    signalInfo.read(function (r2) {
      assert.strictEqual(r2.signal.mode, null, 'no picture details off an input');
      current = null;
      signalInfo.read(function (r3) {
        assert.strictEqual(r3.ok, false);
        next();
      });
    });
  });
});

// Markers: the app goes on with them alone, they are kept up with no strip, and refused values are refused.
add(function (next) {
  setUp();
  installed = false;
  signalInfo.configure({ enabled: false, markers: true, grid: false, cross: true, safeAction: true, safeTitle: true, pitch: 60, colour: 'cyan', thickness: 4, aspect: '2.39' }, function (r) {
    assert.strictEqual(r.ok, true);
    var s = signalInfo.settings();
    assert.deepStrictEqual([s.markers, s.grid, s.cross, s.safeAction, s.safeTitle, s.pitch, s.colour, s.thickness, s.aspect],
      [true, false, true, true, true, 60, 'cyan', 4, '2.39']);
    assert.deepStrictEqual(installs, ['install'], 'the app goes on for the markers alone');
    assert.strictEqual(s.enabled, false, 'and the strip stays off');
    signalInfo.configure({ pitch: 100 }, function (r2) {
      assert.strictEqual(r2.ok, false);
      signalInfo.configure({ colour: 'pink' }, function (r3) {
        assert.strictEqual(r3.ok, false);
        signalInfo.configure({ aspect: '5:4' }, function (r4) {
          assert.strictEqual(r4.ok, false);
          assert.strictEqual(signalInfo.settings().pitch, 60, 'a refused value changes nothing');
          removes = [];
          signalInfo.configure({ markers: false }, function (r5) {
            assert.strictEqual(r5.ok, true);
            assert.deepStrictEqual(removes, ['remove'], 'the app goes when neither the markers nor the strip are on');
            next();
          });
        });
      });
    });
  });
});

// The Markers key switches the layer each press, and the app goes on and off with it.
add(function (next) {
  setUp();
  installed = false;
  removes = [];
  signalInfo.configure({ enabled: false, markers: false }, function () {
    installs = [];
    signalInfo.toggleMarkers(function (r) {
      assert.strictEqual(r.ok, true);
      assert.strictEqual(signalInfo.settings().markers, true, 'on');
      assert.deepStrictEqual(installs, ['install']);
      signalInfo.toggleMarkers(function (r2) {
        assert.strictEqual(r2.ok, true);
        assert.strictEqual(signalInfo.settings().markers, false, 'and off');
        assert.deepStrictEqual(removes, ['remove']);
        next();
      });
    });
  });
});

// Markers on with the app not running: it is opened for them, with no strip asked for.
add(function (next) {
  setUp(1);
  installed = true;
  current = stats;
  signalInfo.configure({ markers: true }, function (r) {
    assert.strictEqual(r.ok, true);
    signalInfo.start();
    subs.filter(function (x) { return x.uri === 'com.webos.applicationManager/running'; })[0]
      .handlers.message({ running: [{ id: 'com.webos.app.hdmi1' }] });
    waitFor(function () { return launches.some(function (p) { return p && p.markers === true && p.always === false; }); }, function () {
      signalInfo.configure({ markers: false }, function () { next(); });
    }, 'a launch for the markers only');
  });
});

run(0);
