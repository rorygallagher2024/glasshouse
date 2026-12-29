/*
 * lib/keyguard.js - which key presses are Glasshouse's own
 *
 * A question that lets something onto the TV (lib/sideload.js) has to be
 * answered by whoever holds the remote. The dashboard can press OK too, and
 * so can anyone on the network where it has no password, so while such a
 * question is up nothing here sends a key, a click or Enter: lib/luna.js,
 * lib/controls.js injectKey and lib/pointer.js each ask start() first.
 *
 * start() gives back what to call once the press has gone, so a press still
 * on its way is known (sending()) and the question waits for it.
 *
 * Strict ES5: runs on node 0.10.
 */
var monotonicMs = require('./util').monotonicMs;

var KEY_CALL = /\/(test\/sendKeyCode|sendEnterKey)$/;
// A press not heard of for this long is no longer on its way: a socket that closed may never say.
var LOST_MS = 30000;

var onTheWay = [];   // when each began
var heldFn = function () { return false; };

// Whether a call to the TV presses a key.
function isKeyCall(uri) { return KEY_CALL.test(String(uri)); }

// The function to call when the press has gone, or null: not now.
function start() {
  if (heldFn()) return null;
  var press = { at: monotonicMs() };
  onTheWay.push(press);
  return function () {
    var i = onTheWay.indexOf(press);
    if (i !== -1) onTheWay.splice(i, 1);
  };
}

module.exports = {
  isKeyCall: isKeyCall,
  start: start,
  sending: function () {
    var since = monotonicMs() - LOST_MS;
    onTheWay = onTheWay.filter(function (p) { return p.at > since; });
    return onTheWay.length > 0;
  },
  // fn() is true while only the remote may press keys.
  holdWhile: function (fn) { heldFn = fn; }
};
