/*
 * lib/btstandby.js - LG's Bluetooth services stopped while the TV is off, so
 * Quick Start+ can suspend (#1995)
 *
 * On an OLED55C21LA (webOS 11, firmware 43.21.94) every Quick Start+ suspend
 * failed: tvpower asks its clients to prepare, LG's Bluetooth clients btmngr
 * and asc never answered, and after 8 s the TV rebooted (rebootByTimeout).
 * The owner found nothing else that helped, Glasshouse stopped included, but
 * with webos-bluetooth-service and asc stopped the TV suspended and resumed,
 * and the Magic Remote still woke it. With this on, they are stopped as the
 * screen goes off and started as it comes on. Off by default, and offered on
 * webOS 11 only: Bluetooth headphones, soundbars and gamepads drop while the
 * TV is off, and no Bluetooth device can wake it.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('child_process').execFile;

var UNITS = ['webos-bluetooth-service', 'asc'];
var STATE_FILE = 'bt-standby.json';
// In /tmp, so a restart of the TV, which starts the services itself, forgets it.
var STOPPED_FILE = '/tmp/tvweb-bt-stopped';

var stateDir = '/var/lib/tvweb';
var stoppedFile = STOPPED_FILE;
var webosVersion = '';
var execFn = execFile;

function init(opts) {
  opts = opts || {};
  stateDir = opts.stateDir || stateDir;
  stoppedFile = opts.stoppedFile || STOPPED_FILE;
  webosVersion = String(opts.webosVersion || '');
  execFn = opts.exec || execFile;
}

function offered() { return /^11\./.test(webosVersion); }

function enabled() {
  try { return JSON.parse(fs.readFileSync(path.join(stateDir, STATE_FILE), 'utf8')).enabled === true; } catch (e) { return false; }
}

function stopped() { return fs.existsSync(stoppedFile); }

function systemctl(verb, cb) {
  execFn('systemctl', [verb].concat(UNITS), { timeout: 20000 }, function (err) {
    if (err) console.error('btstandby: systemctl ' + verb + ' failed: ' + err.message);
    if (cb) cb(!err);
  });
}

function start(cb) {
  if (!stopped()) return cb && cb(true);
  try { fs.unlinkSync(stoppedFile); } catch (e) {}
  console.log('btstandby: starting LG\'s Bluetooth services again');
  systemctl('start', cb);
}

function stop(cb) {
  if (stopped()) return cb && cb(true);
  try { fs.writeFileSync(stoppedFile, ''); } catch (e) {}
  console.log('btstandby: stopping LG\'s Bluetooth services while the TV is off');
  systemctl('stop', cb);
}

/*
 * The TV's power state, 'Active', 'Active Standby' and so on, as it changes
 * and as first read at the server's start: services left stopped by a server
 * that stopped while the TV was off are started again then.
 */
function powerChanged(state) {
  if (state === 'Active') return start();
  if (state === 'Active Standby' && offered() && enabled()) stop();
}

function setEnabled(on, cb) {
  if (!offered()) return cb({ ok: false, error: 'not offered on this TV' });
  try {
    fs.writeFileSync(path.join(stateDir, STATE_FILE), JSON.stringify({ enabled: !!on }) + '\n');
  } catch (e) {
    return cb({ ok: false, error: e.message });
  }
  if (!on) return start(function () { cb({ ok: true }); });
  cb({ ok: true });
}

module.exports = {
  init: init,
  offered: offered,
  enabled: enabled,
  stopped: stopped,
  powerChanged: powerChanged,
  setEnabled: setEnabled,
  UNITS: UNITS
};
