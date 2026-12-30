'use strict';
/*
 * lib/boothook.js - waiting for the boot hook to finish with the TV
 * Strict ES5 for Node 0.10 on webOS 2.
 *
 * With Glasshouse Home on, 50-tvweb.sh starts this server before it puts Home
 * in LG's Home's place, so the two run side by side for a few seconds. Both
 * mount Home and the screen saver and have sam read them again, so the server
 * leaves those until the hook's file is gone. The file is in /tmp, which a
 * restart of the TV clears, and one left by a hook that was cut short is
 * waited for no longer than MAX_WAIT_MS.
 */
var fs = require('fs');
var monotonicMs = require('./util').monotonicMs;

var FILE = '/tmp/glasshouse-boot-hook';
var POLL_MS = 250;
// The hook waits up to 20 s for sam to answer in each of its steps.
var MAX_WAIT_MS = 90000;

/**
 * Calls fn once the hook has finished: at once where it is not running.
 * @param {function(): void} fn
 * @param {{file?: string, pollMs?: number, maxWaitMs?: number}} [opts] for the tests
 */
function after(fn, opts) {
  opts = opts || {};
  var file = opts.file || FILE, pollMs = opts.pollMs || POLL_MS, maxWaitMs = opts.maxWaitMs || MAX_WAIT_MS;
  if (!fs.existsSync(file)) return fn();
  var since = monotonicMs();
  (function check() {
    setTimeout(function () {
      var waited = monotonicMs() - since;
      if (!fs.existsSync(file)) {
        console.log('boot: the boot hook finished ' + (waited / 1000).toFixed(1) + ' s after this server started');
        return fn();
      }
      if (waited < maxWaitMs) return check();
      console.error('boot: the boot hook did not finish; going on without it');
      try { fs.unlinkSync(file); } catch (e) { /* gone meanwhile */ }
      fn();
    }, pollMs);
  })();
}

// Whether it is still at work, for what a caller would rather not start meanwhile.
function busy() { return fs.existsSync(FILE); }

module.exports = { after: after, busy: busy };
