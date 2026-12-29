/*
 * lib/bosenotice.js - says on the TV that a Bose soundbar's sign-in has ended
 *
 * Without it the volume goes on over CEC with nothing to tell why. A message, as
 * signing in again takes a phone or a computer. Only where Bose refused the
 * sign-in, not while it cannot be reached, only after a wake, so never in the
 * middle of something being watched, and once for each sign-in.
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var msg = require('./say').msg;

// After a wake the Home screen is still coming up, and the network, over which Bose says so.
var EVERY_MS = 20000;
var TIMES = 6;

/** @type {{ untold: function(): boolean, told: function(): void } | null} */
var setup = null;
/** @type {function(string, function(any): void): void} */
var toastFn = function () {};
var screenOnFn = function () { return false; };
var timer = null;

// opts.setup: untold() and told() of lib/bosesetup, opts.toast(text, cb({ ok })), opts.screenOn(): whether the picture is on.
function init(opts) {
  clearTimeout(timer);
  setup = opts.setup;
  toastFn = opts.toast;
  screenOnFn = opts.screenOn;
}

function look(left) {
  clearTimeout(timer);
  timer = setTimeout(function () {
    if (!setup || !screenOnFn()) return;
    if (!setup.untold()) return left > 1 && look(left - 1);
    toastFn(msg('srv.bose.signIn', 'The Bose soundbar\u2019s sign-in has ended. To sign in again, open Audio, then Network soundbar, on the Glasshouse web dashboard.'), function (r) {
      if (r && r.ok) setup.told();
    });
  }, EVERY_MS);
  if (timer.unref) timer.unref();
}

function onWake() {
  look(TIMES);
}

module.exports = { init: init, onWake: onWake };
