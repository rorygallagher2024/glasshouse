/**
 * test/test-bosenotice.js - a Bose sign-in that ended is said on the TV once,
 * after a wake and only with the picture on
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var assert = require('assert');
var clock = require('./fake-clock');
clock.install();
var notice = require('../server/lib/bosenotice');

var ended = false, told = 0, toasts = 0, screen = true, works = true;
notice.init({
  setup: { untold: function () { return ended && !told; }, told: function () { told++; } },
  toast: function (text, cb) { assert(/Bose/.test(text)); toasts++; cb({ ok: works }); },
  screenOn: function () { return screen; }
});
function after(minutes, fn) { setTimeout(fn, minutes * 60000); }

notice.onWake();
after(5, function () {
  assert.strictEqual(toasts, 0, 'nothing to say');
  ended = true;
  after(60, function () {
    assert.strictEqual(toasts, 0, 'not while something is watched');
    screen = false;
    notice.onWake();
    after(5, function () {
      assert.strictEqual(toasts, 0);
      screen = true;
      works = false;
      notice.onWake();
      after(5, function () {
        assert.strictEqual(toasts, 1);
        assert.strictEqual(told, 0, 'one the TV refused is said again');
        works = true;
        ended = false;
        notice.onWake();
        // Bose is reached only once the network is up.
        setTimeout(function () { ended = true; }, 50000);
        after(5, function () {
          assert.strictEqual(toasts, 2);
          assert.strictEqual(told, 1);
          notice.onWake();
          after(5, function () {
            assert.strictEqual(toasts, 2, 'once');
            console.log('test-bosenotice.js passed');
          });
        });
      });
    });
  });
});
