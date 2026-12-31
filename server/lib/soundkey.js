'use strict';
/*
 * A remote key set to Sound output: each press moves the sound to the next of
 * the outputs ticked on the Remote tab, in the TV's own order, and names it on
 * the TV. Only ticked outputs are used, as moving to one with nothing on it
 * leaves the TV silent. Moving the sound takes the TV up to a few seconds, so
 * presses meanwhile move the name on, and the last one named is what is set.
 *
 * Strict ES5 for node 0.10 and 0.12.
 */
var names = require('./names');
var msg = require('./say').msg;

var config = {};
var luna = null;
var control = null;
/** @type {function(string): void} */
var toastFn = function () {};
var offeredFn = function (cb) { cb([]); };
/** @type {function(string): void} */
var chosenFn = function () {};
var busy = false;
var target = '';
var waiting = 0;   // presses made while the output in use was being read

function init(opts) {
  config = opts.config;
  luna = opts.luna;
  control = opts.control;
  if (opts.toast) toastFn = opts.toast;
  if (opts.offered) offeredFn = opts.offered;
  if (opts.chosen) chosenFn = opts.chosen;
  busy = false;
  waiting = 0;
}

function display(id) { return names.soundOutput(id).display; }

function ticked() {
  return Array.isArray(config.soundOutputButton) ? config.soundOutputButton : [];
}

// The outputs to tick: those the TV offers, and any ticked it does not offer now.
// WOWCAST is left out, as it needs a soundbar paired first.
function choices(cb) {
  offeredFn(function (offered) {
    var on = ticked();
    var ids = offered.concat(on.filter(function (id) { return offered.indexOf(id) === -1; }));
    cb(ids.filter(function (id) { return !names.wowcastOutput(id); }).map(function (id) {
      return { id: id, title: display(id), on: on.indexOf(id) !== -1 };
    }));
  });
}

function after(ids, id, steps) {
  var at = ids.map(display).indexOf(display(id));
  // One in use that is not ticked: the first press goes to the first ticked.
  return ids[(at + steps) % ids.length];
}

function press() {
  var ids = ticked();
  if (!luna || !control || !config.allowControl) return;
  if (ids.length < 2) return toastFn(msg('srv.soundKey.pick', 'Tick at least two sound outputs on Glasshouse\u2019s Remote tab first.'));
  if (busy) {
    if (!target) { waiting++; return; }
    target = after(ids, target, 1);
    return toastFn(display(target));
  }
  busy = true;
  target = '';
  waiting = 1;
  luna('com.webos.service.settings/getSystemSettings', { category: 'sound', keys: ['soundOutput'] }, function (r) {
    target = after(ids, r && r.settings && r.settings.soundOutput, waiting);
    toastFn(display(target));
    move();
  });
}

function move() {
  var to = target;
  chosenFn(to);
  control('soundOutput', to, function (r) {
    if (target !== to) return move();
    busy = false;
    if (r && r.ok) return;
    console.log('soundkey: the TV did not change to ' + to);
    toastFn(msg('srv.soundKey.failed', 'The TV did not change the sound output.'));
  });
}

module.exports = { init: init, press: press, choices: choices };
