/**
 * test/test-inputapps.js - LG's input apps closed once off screen a while:
 * never the one in front, beside it or in its process, Live TV only while TV
 * channels open in Glasshouse, and nothing while switched off
 *
 * Strict ES5: runs on node 0.10 and 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var inputApps = require('../server/lib/inputapps');

console.log('Running test-inputapps.js ...');
var P = 'com.webos.app.', IPTV = 'com.tvweb.iptv', WAIT = 5 * 60 * 1000;
var running, front, windows, closed, config, saved, here, tvOn, recording, asked, policy = [];

function setup(on) {
  running = { hdmi1: '11', hdmi2: '12', livetv: '13' };
  front = IPTV; windows = []; closed = []; saved = []; here = true; tvOn = true; recording = false; asked = 0;
  config = { inputs: { closeUnused: on } };
  inputApps.init({
    config: config,
    luna: function (uri, params, cb) {
      process.nextTick(function () {
        if (uri === 'com.webos.service.preloadmanager/getPreloadPolicy') return cb({ returnValue: true, applications: policy });
        asked++;
        if (uri === 'com.webos.applicationManager/getForegroundAppInfo') return cb({ returnValue: true, appId: front });
        if (uri === 'com.webos.surfacemanager/getForegroundAppInfo') return cb({ returnValue: true, foregroundAppInfo: windows.map(function (id) { return { appId: id }; }) });
        if (uri === 'com.webos.applicationManager/running') {
          return cb({ returnValue: true, running: Object.keys(running).map(function (k) { return { id: P + k, processid: running[k] }; }).concat([{ id: IPTV, processid: '20' }]) });
        }
        assert.strictEqual(uri, 'com.webos.applicationManager/closeByAppId');
        var id = params.id.replace(P, '');
        closed.push(id);
        delete running[id];
        cb({ returnValue: true });
      });
    },
    writeSettings: function (patch, cb) { saved.push(patch); cb(null); },
    tvInfo: function () { return { webos: '4.4.3' }; },
    tvOn: function () { return tvOn; },
    channelsHere: function () { return here; },
    recording: function () { return recording; }
  });
  inputApps.onAppChanged(front);
}
function show(id) { front = id; inputApps.onAppChanged(id); }
function after(ms, fn) { setTimeout(fn, ms); }

var steps = [
  function (next) {
    setup(false);
    inputApps.start();
    show(P + 'hdmi1');
    show(IPTV);
    after(WAIT * 3, function () {
      assert.deepEqual(closed, []);
      assert.strictEqual(asked, 0, 'the TV is not asked anything');
      console.log('  ✓ switched off, nothing is asked or closed');
      next();
    });
  },
  function (next) {
    setup(true);
    inputApps.start();
    after(WAIT - 1000, function () {
      assert.deepEqual(closed, [], 'the full wait from the start');
      after(2000, function () {
        assert.deepEqual(closed.sort(), ['hdmi1', 'hdmi2', 'livetv']);
        asked = 0;
        after(WAIT * 4, function () {
          assert.strictEqual(asked, 0, 'nothing is polled once they are closed');
          console.log('  ✓ each is closed after five minutes off screen, with no polling after');
          next();
        });
      });
    });
  },
  function (next) {
    setup(true);
    inputApps.start();
    show(P + 'hdmi2');
    after(WAIT + 1000, function () {
      assert.deepEqual(closed.sort(), ['hdmi1', 'livetv'], 'not the one in front');
      show(IPTV);
      after(WAIT - 1000, function () {
        assert.strictEqual(closed.length, 2);
        after(2000, function () {
          assert.deepEqual(closed.sort(), ['hdmi1', 'hdmi2', 'livetv']);
          console.log('  ✓ the one in front stays, and is closed five minutes after it leaves');
          next();
        });
      });
    });
  },
  function (next) {
    setup(true);
    inputApps.start();
    after(WAIT - 5000, function () {
      show(P + 'hdmi2');
      show(IPTV);
      after(10000, function () {
        assert.deepEqual(closed.sort(), ['hdmi1', 'livetv'], 'one opened meanwhile waits afresh');
        after(WAIT, function () {
          assert.strictEqual(closed.length, 3);
          console.log('  ✓ opening one starts its wait again');
          next();
        });
      });
    });
  },
  function (next) {
    setup(true);
    windows = [IPTV, P + 'hdmi1'];
    running.hdmi2 = '20';
    inputApps.start();
    after(WAIT + 1000, function () {
      assert.deepEqual(closed, ['livetv'], 'not one beside the app in front, nor in its process');
      windows = [];
      after(WAIT, function () {
        assert.deepEqual(closed, ['livetv', 'hdmi1'], 'looked at again later');
        front = '';
        console.log('  ✓ one on screen beside another app, or in its process, stays');
        next();
      });
    });
  },
  function (next) {
    setup(true);
    front = P + 'hdmi1';
    inputApps.start();
    after(WAIT + 1000, function () {
      assert.ok(closed.indexOf('hdmi1') === -1, 'the TV says it is in front, whatever was last heard');
      setup(true);
      here = false;
      inputApps.start();
      after(WAIT + 1000, function () {
        assert.ok(closed.indexOf('livetv') === -1, 'Live TV stays while LG plays the channels');
        setup(true);
        recording = true;
        inputApps.start();
        after(WAIT + 1000, function () {
          assert.ok(closed.indexOf('livetv') === -1, 'and while LG records');
          recording = false;
          after(WAIT, function () {
            assert.ok(closed.indexOf('livetv') !== -1);
            console.log('  ✓ Live TV is closed only while channels open in Glasshouse and nothing records');
            next();
          });
        });
      });
    });
  },
  function (next) {
    setup(true);
    inputApps.start();
    tvOn = false;
    after(WAIT + 1000, function () {
      assert.deepEqual(closed, [], 'nothing while the TV is off');
      tvOn = true;
      inputApps.start();
      after(WAIT + 1000, function () {
        assert.strictEqual(closed.length, 3);
        setup(false);
        inputApps.setEnabled(true, function (r) {
          assert.strictEqual(r.ok, true);
          assert.deepEqual(saved, [{ inputs: { closeUnused: true } }]);
          inputApps.summary(function (s) {
            assert.strictEqual(s.on, true);
            assert.strictEqual(s.standing, 'tried');
          });
          after(1000, function () {
            inputApps.setEnabled(false, function () {
              after(WAIT * 2, function () {
                assert.deepEqual(closed, [], 'switched off in time');
                console.log('  ✓ waits for the TV to be on, and switches on and off at once');
                next();
              });
            });
          });
        });
      });
    });
  },
  function (next) {
    policy = [{ id: 'youtube.leanback.v4', isEnabled: true }, { id: P + 'hdmi1', isEnabled: true }];
    setup(true);
    inputApps.start();
    inputApps.summary(function (s) {
      assert.strictEqual(s, null, 'not offered');
      show(P + 'hdmi1');
      show(IPTV);
      after(WAIT * 2, function () {
        assert.deepEqual(closed, []);
        inputApps.setEnabled(true, function (r) {
          assert.strictEqual(r.ok, false);
          assert.deepEqual(saved, []);
          inputApps.setEnabled(false, function (off) {
            assert.strictEqual(off.ok, true, 'but can always be switched off');
            console.log('  ✓ neither offered nor done where LG loads the inputs again itself');
            next();
          });
        });
      });
    });
  }
];
(function run(i) {
  if (i >= steps.length) return console.log('ALL test-inputapps.js assertions passed!');
  steps[i](function () { run(i + 1); });
})(0);
