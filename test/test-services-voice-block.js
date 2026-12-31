/*
 * test/test-services-voice-block.js - Voice Control & Microphone holds LG's
 * Alexa and ThinQ wake-word listeners on webOS 10's service block list while
 * it is off, keeping LG's own entries; leaves them off it without the list,
 * and while Home Assistant voice keeps voiceinput; and takes them off when
 * switched back on and for the uninstall.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var services = require('../server/lib/services');

console.log('Running test-services-voice-block.js ...');
// The services' waits use unref'd timers, which alone would let Node exit
// before the steps after them run: this keeps it going until the last one.
var alive = setInterval(function () {}, 1000);

var dir = path.join(os.tmpdir(), 'tvweb-services-voice-block-' + process.pid);
var root = path.join(dir, 'root'), tDir = path.join(dir, 'transient'), initDir = path.join(dir, 'init.d');
function mkdirp(d) { d.split('/').reduce(function (p, part) { p += part + '/'; if (part && !fs.existsSync(p)) fs.mkdirSync(p); return p; }, ''); }
function rmrf(p) {
  if (fs.statSync(p).isDirectory()) { fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); }); fs.rmdirSync(p); }
  else fs.unlinkSync(p);
}
var SERVICES_D = root + '/usr/share/luna-service2/services.d/';
[dir, tDir, initDir, root + '/etc/systemd/system', SERVICES_D, root + '/usr/bin'].forEach(mkdirp);
['voiceinput.service', 'voiceconductor.service', 'com.webos.service.microphone.service'].forEach(function (unit) {
  fs.writeFileSync(root + '/etc/systemd/system/' + unit, '[Unit]\n');
});
['com.webos.service.trigger.alexa', 'com.webos.service.trigger.thinq'].forEach(function (name) {
  fs.writeFileSync(SERVICES_D + name + '.service', '[D-BUS Service]\nType=dynamic\n');
});
var BLOCK = root + '/var/preferences/servicemanager/blocked-services.json';
var LG_OWN = 'com.webos.service.signlanguageavatar';
var ALEXA = 'com.webos.service.trigger.alexa', THINQ = 'com.webos.service.trigger.thinq';
function blocked() { return JSON.parse(fs.readFileSync(BLOCK, 'utf8')).blockedServices; }

var procs = {}, killed = [], keptList = [], woken = [];
function start() {
  services.init({
    stateDir: dir, initDir: initDir, stubRoot: root, transientDir: tDir,
    systemctl: '/fake/systemctl', stopWaitMs: 5, keepSettleMs: 0, lsmUnitPaths: [],
    run: function (cmd, args, cb) { setImmediate(function () { cb(null, '', ''); }); },
    running: function () { return procs; },
    kill: function (pid) {
      killed.push(pid);
      Object.keys(procs).forEach(function (k) { procs[k] = procs[k].filter(function (p) { return p !== pid; }); });
    },
    kept: function () { return keptList; },
    luna: function (uri, payload, cb) { woken.push(uri); setImmediate(cb); }
  });
}
start();

// A C2 (webOS 9.2.2) has no run-service: switched off as before, no list written.
services.toggleService('voice', true, function (webos9) {
  assert.strictEqual(webos9.ok, true, webos9.error);
  assert.strictEqual(fs.existsSync(BLOCK), false, 'no block list made without run-service');
  // Back on, voiceinput's audio helpers are called, which starts them.
  woken = [];
  services.toggleService('voice', false, function (on) {
    assert.strictEqual(on.ok, true, on.error);
    assert.deepEqual(woken.sort(), [
      'com.webos.service.voiceinput.hidraw/getDevices',
      'com.webos.service.voiceinput.preprocessor/getDevices',
      'com.webos.service.voiceinput.sound/getDevices'
    ], 'audio helpers started at the switch-on');
    fs.writeFileSync(root + '/usr/bin/run-service', '#!/bin/sh\n');
    mkdirp(path.dirname(BLOCK));
    fs.writeFileSync(BLOCK, JSON.stringify({ blockedServices: [LG_OWN] }));
    procs = { voiceinput_sound: [201], trigger_alexa: [202], trigger_thinq: [203] };
    killed = [];
    services.toggleService('voice', true, function (off) {
      assert.strictEqual(off.ok, true, off.error);
      assert.deepEqual(blocked(), [LG_OWN, ALEXA, THINQ], 'listeners held down beside LG\'s entry');
      assert.deepEqual(killed.sort(), [201, 202, 203], 'listeners stopped with the helpers');
      // Taken off the list by something else: put back at the next start.
      fs.writeFileSync(BLOCK, JSON.stringify({ blockedServices: [LG_OWN] }));
      start();
      assert.deepEqual(blocked(), [LG_OWN, ALEXA, THINQ], 'kept on the list at start');
      // A key set to Home Assistant voice keeps voiceinput, and its listeners with it.
      keptList = ['voiceinput.service'];
      services.applyKept(function () {
        assert.deepEqual(blocked(), [LG_OWN], 'released while voiceinput is kept');
        keptList = [];
        services.applyKept(function () {
          assert.deepEqual(blocked(), [LG_OWN, ALEXA, THINQ], 'held again once nothing keeps it');
          services.toggleService('voice', false, function (on) {
            assert.strictEqual(on.ok, true, on.error);
            assert.deepEqual(blocked(), [LG_OWN], 'released when switched on, LG\'s entry kept');
            services.toggleService('voice', true, function () {
              services.releaseBlocked();
              assert.deepEqual(blocked(), [LG_OWN], 'released for the uninstall');
              // A listener LG lists itself stays listed: only what Glasshouse added comes off.
              services.toggleService('voice', false, function () {
                fs.writeFileSync(BLOCK, JSON.stringify({ blockedServices: [LG_OWN, ALEXA] }));
                start();
                assert.deepEqual(blocked(), [LG_OWN, ALEXA], 'LG\'s own listing kept at start with voice on');
                services.toggleService('voice', true, function () {
                  assert.deepEqual(blocked(), [LG_OWN, ALEXA, THINQ], 'only the missing listener added');
                  services.toggleService('voice', false, function () {
                    assert.deepEqual(blocked(), [LG_OWN, ALEXA], 'only the added listener released');
                    services.toggleService('voice', true, function () {
                      services.releaseBlocked();
                      assert.deepEqual(blocked(), [LG_OWN, ALEXA], 'the uninstall leaves LG\'s listing');
                      rmrf(dir);
                      console.log('  ✓ Voice off holds the Alexa and ThinQ listeners on webOS 10\'s block list, except while Home Assistant voice keeps voiceinput');
                      console.log('  ✓ Only the listeners Glasshouse added come off the list');
                      console.log('  ✓ Switching voice on starts voiceinput\'s audio helpers');
                      console.log('ALL test-services-voice-block.js assertions passed!');
                      clearInterval(alive);
                    });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
});
