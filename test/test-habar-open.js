'use strict';
/*
 * Opening the Home Assistant bar from the dashboard or a launcher: the app is
 * installed only where it is missing. Installing it at every opening took over
 * a second and threw away the page loaded ahead.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var haBar = require('../server/lib/habar');

var dir = path.join(os.tmpdir(), 'habar-open-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
process.on('exit', function () { try { fs.rmdirSync(dir); } catch (e) {} });

var steps = [], installed = false, installs = true, launches = true;
haBar.init({
  stateDir: dir,
  app: function (action, cb) {
    steps.push(action);
    if (action === 'install') { installed = installs; return cb(installs ? { ok: true } : { ok: false, error: 'no room' }); }
    cb({ ok: true, installed: installed });
  },
  luna: function (uri, payload, cb) {
    steps.push('launch ' + payload.id);
    cb({ returnValue: launches, errorText: launches ? undefined : 'not now' });
  }
});

function open(want, cb) {
  steps = [];
  haBar.open(function (r) {
    assert.deepEqual(steps, want);
    cb(r);
  });
}

// 1. Not on the TV yet: installed, then opened.
open(['status', 'install', 'launch com.tvweb.habar'], function (r) {
  assert.strictEqual(r.ok, true);
  // 2. On the TV: opened as it is.
  open(['status', 'launch com.tvweb.habar'], function (r2) {
    assert.strictEqual(r2.ok, true);
    // 3. The TV's reason where it will not open.
    launches = false;
    open(['status', 'launch com.tvweb.habar'], function (r3) {
      assert.deepEqual(r3, { ok: false, error: 'not now' });
      // 4. Missing, and it cannot be installed: nothing is launched.
      installed = installs = false;
      open(['status', 'install'], function (r4) {
        assert.deepEqual(r4, { ok: false, error: 'no room' });
        console.log('ALL test-habar-open.js assertions passed!');
      });
    });
  });
});
