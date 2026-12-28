/*
 * lib/sideload.js - allowing packages from anywhere (apps.sideload)
 *
 * With it on, anyone who can use the dashboard can install any package, as
 * root if they ask for it. So a phone or a computer cannot switch it on by
 * itself: the TV asks, and someone there allows it with the remote. That holds
 * with a password too, as anyone on the network can set the first one, and in
 * the TV's own browser, which the dashboard's pointer can work. Whoever holds the
 * token in config.json needs no question (routes.js sideloadVia). Switching it
 * off never asks.
 *
 * Strict ES5: runs on node 0.10.
 */
var crypto = require('crypto');
var msg = require('./say').msg;

var TIMEOUT_S = 60;

var config = {};
var askModule = null;
var writeSettings = null;
var screenOnFn = function () { return true; };
var otherCardFn = function () { return false; };

var asked = null;   // the id of the question up
var last = '';      // how the last one ended: 'allowed', 'refused' or 'unanswered'

function init(opts) {
  config = opts.config || {};
  askModule = opts.ask || null;
  writeSettings = opts.writeSettings || null;
  screenOnFn = opts.screenOn || function () { return true; };
  otherCardFn = opts.otherCard || function () { return false; };
  asked = null;
  last = '';
}

// cb(err)
function save(on, cb) {
  writeSettings({ apps: { sideload: on } }, function (err) {
    if (err) return cb(err);
    config.apps = config.apps || {};
    config.apps.sideload = on;
    if (on) console.warn('security: apps.sideload enabled; arbitrary IPK installations allowed');
    else console.log('apps: apps.sideload disabled');
    cb(null);
  });
}

// Asks on the TV; cb(error) once the question is up, or with why it is not. from: the address asking.
function request(from, cb) {
  if (asked) return cb(null);
  if (!askModule || !writeSettings) return cb('not ready');
  if (!screenOnFn()) return cb(msg('srv.sideload.tvOff', 'Switch the TV on first. This has to be allowed on its screen.'));
  if (askModule.busy() || otherCardFn()) return cb(msg('srv.sideload.busy', 'Something else is being asked on the TV. Answer it, then try again.'));
  // An id of its own each time: Home Assistant names its questions itself.
  var id = asked = 'apps-' + crypto.randomBytes(8).toString('hex');
  last = '';
  var address = String(from || '').replace(/^::ffff:/, '');
  askModule.ask({
    id: id,
    title: msg('srv.sideload.title', 'Allow apps from outside the catalog?'),
    message: address && address !== '127.0.0.1' && address !== '::1'
      ? msg('srv.sideload.message', '{address} is asking. Such apps can run anything on this TV, so allow it only if this was you.', { address: address })
      : msg('srv.sideload.messageTv', 'Such apps can run anything on this TV, so allow it only if this was you.'),
    options: [
      { id: 'allow', label: msg('srv.sideload.allow', 'Allow') },
      { id: 'refuse', label: msg('srv.sideload.refuse', 'Don\'t allow') }
    ],
    // As for an update: an OK pressed for something else changes nothing.
    focus: 1,
    keyDelay: 2,
    timeout: TIMEOUT_S
  }, function (r) {
    if (r && r.ok) return cb(null);
    if (asked === id) asked = null;
    cb(r && r.busy ? msg('srv.sideload.busy', 'Something else is being asked on the TV. Answer it, then try again.')
      : msg('srv.sideload.notShown', 'The question could not be shown on the TV.'));
  }, { remoteOnly: true });
  console.log('security: asking on the TV whether to allow packages from anywhere');
}

// The end of a question (lib/ask.js); true when it was this one's.
function onAskEvent(ev) {
  if (!asked || !ev || ev.id !== asked) return false;
  asked = null;
  last = ev.event_type === 'timeout' ? 'unanswered' : 'refused';
  if (ev.event_type === 'answer' && ev.choice === 'allow') {
    last = 'allowed';
    save(true, function (err) {
      if (!err) return;
      last = 'refused';
      console.error('security: could not save apps.sideload: ' + err.message);
    });
  } else console.log('security: packages from anywhere not allowed on the TV (' + ev.event_type + ')');
  return true;
}

module.exports = {
  init: init,
  save: save,
  request: request,
  onAskEvent: onAskEvent,
  // 'waiting' while the TV asks, then how it ended; '' before any.
  state: function () { return asked ? 'waiting' : last; }
};
