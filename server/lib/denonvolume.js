/*
 * lib/denonvolume.js - a Denon AVR's volume read over its local HTTP status API
 *
 * Some TVs do not make the HDMI-CEC volume reports available. A configured
 * receiver supplies the level instead, reading once when ARC becomes active and
 * again after each TV volume-key message until its change has settled.
 *
 * Strict ES5: runs on node 0.12.
 */
var net = require('net');
var childProcess = require('child_process');
var fs = require('fs');

var STATUS_PATH = '/goform/formMainZone_MainZoneXmlStatusLite.xml';
var FIRST_MS = 150;
var READ_MS = 250;
var SETTLE_MS = 1200;
var KEY_CAUSE = /^(volume|mute|unmute)/i;
var execFile = childProcess.execFile;

/** @type {function(): ({host: string} | null)} */
var targetFn = function () { return null; };
var SubscriptionCtor = null;
var sub = null;
var onLevel = null;
var timer = null;
var last = null;
var keyAt = 0;
var burst = false;
var unshown = false;
var shown = '';
var lastLevel = -1;
var lastMuted = false;
var keyWasSeen = false;
var powered = true;
var generation = 0;
var followedHost = '';

function curlCandidates() {
  var paths = ['/usr/bin/curl', '/bin/curl', '/usr/local/bin/curl', '/opt/bin/curl',
    '/var/lib/webosbrew/bin/curl', '/media/developer/bin/curl', '/home/root/bin/curl', 'curl'];
  return paths.filter(function (file) { return file === 'curl' || fs.existsSync(file); });
}

function validHost(host) {
  if (typeof host !== 'string' || !host || host.length > 253) return false;
  if (net.isIPv4(host)) {
    var parts = host.split('.').map(Number);
    if (parts.join('.') !== host) return false;
    return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168);
  }
  if (/^[0-9.]+$/.test(host)) return false;
  var lower = host.toLowerCase();
  if (lower !== host && /[A-Z]/.test(host)) host = lower;
  if (host[host.length - 1] === '.') host = host.slice(0, -1);
  return host.indexOf(':') === -1 && host.indexOf('/') === -1 &&
    host.split('.').every(function (label) {
      return !!label && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label);
    });
}

function element(xml, name) {
  var match = new RegExp('<(?:[\\w-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?' + name + '>', 'i').exec(xml);
  return match ? match[1] : null;
}

function parseStatus(xml) {
  var volumeXml = element(xml, 'MasterVolume');
  var valueXml = volumeXml === null ? '' : element(volumeXml, 'value');
  var value = Number(valueXml);
  if (!/^-?\d+(?:\.\d+)?$/.test(String(valueXml).trim()) || !isFinite(value) || value < -80 || value > 20) {
    return null;
  }
  var mute = element(xml, 'Mute');
  mute = mute === null ? element(xml, 'MuteZone1') : mute;
  var muteValue = mute === null ? '' : String(element(mute, 'value') || '').trim().toLowerCase();
  if (muteValue !== 'on' && muteValue !== 'off' && muteValue !== '1' && muteValue !== '0' && muteValue !== '') {
    return null;
  }
  return { level: Math.max(0, Math.min(100, value + 80)),
    muted: muteValue === 'on' || muteValue === '1' };
}

function request(host, done) {
  if (!validHost(host)) return done('address');
  var url = 'http://' + host + ':8080' + STATUS_PATH;
  var clients = curlCandidates();
  var index = 0;
  function attempt() {
    if (index >= clients.length) return done('unreachable');
    var file = clients[index++];
    execFile(file, ['-4', '-sS', '--max-time', '3', '--max-filesize', '65536', '--', url],
      { timeout: 4000, maxBuffer: 65536 }, function (error, stdout, stderr) {
      if (error) {
        console.error('denonvolume: ' + file + ' failed for ' + host + ': ' +
          (error.code || error.signal || error.message) + (stderr ? ' - ' + String(stderr).trim() : ''));
        return attempt();
      }
      var result = parseStatus(String(stdout));
      if (result) return done(null, result);
      console.error('denonvolume: ' + file + ' returned invalid status XML for ' + host);
      done('invalid');
    });
  }
  attempt();
}

function clearTimer() {
  generation++;
  clearTimeout(timer);
  timer = null;
}

function wait(fn, ms) {
  clearTimeout(timer);
  timer = setTimeout(fn, ms);
  if (timer.unref) timer.unref();
}

function apply(result, quiet) {
  lastMuted = !!result.muted;
  lastLevel = result.level;
  var key = result.level + (lastMuted ? ' muted' : '');
  if (!quiet && key === shown && !unshown) return;
  shown = key;
  if (!quiet) unshown = false;
  if (onLevel) onLevel({ level: result.level, muted: lastMuted, quiet: quiet === true });
}

function readQuietly() {
  var target = targetFn();
  if (!target || !powered || burst) return;
  var mine = ++generation;
  var keyBefore = keyAt;
  request(target.host, function (error, result) {
    if (mine !== generation || keyBefore !== keyAt || error || !onLevel ||
      !targetFn() || target.host !== targetFn().host) return;
    apply(result, true);
  });
}

function noAnswer() {
  clearTimer();
  burst = false;
  unshown = false;
  shown = '';
  lastLevel = -1;
  lastMuted = false;
  if (onLevel) onLevel({ level: -1, muted: false });
}

function read() {
  var target = targetFn();
  if (!target || !powered) return noAnswer();
  var mine = ++generation;
  request(target.host, function (error, result) {
    if (mine !== generation) return;
    if (error) return noAnswer();
    if (!targetFn() || target.host !== targetFn().host) return;
    apply(result, false);
    if (Date.now() - keyAt >= SETTLE_MS) {
      burst = false;
      timer = null;
      return;
    }
    wait(read, READ_MS);
  });
}

function keyPressed() {
  var target = targetFn();
  if (!target || !powered) return;
  keyWasSeen = true;
  keyAt = Date.now();
  unshown = true;
  if (burst) return;
  burst = true;
  wait(read, FIRST_MS);
}

function isKey(before, now, cause) {
  if (now.soundOutput !== before.soundOutput) return false;
  if (KEY_CAUSE.test(cause || '')) return true;
  if (now.volume !== before.volume || now.muteStatus !== before.muteStatus) return true;
  return JSON.stringify(now) === JSON.stringify(before);
}

function audioMessage(r) {
  var now = r && r.returnValue !== false && r.volumeStatus;
  if (!now) return;
  var before = last;
  last = now;
  if (!before) return readQuietly();
  if (isKey(before, now, String(now.cause || r.cause || ''))) keyPressed();
}

function start(opts) {
  stop();
  onLevel = opts.onLevel;
  keyWasSeen = false;
  shown = '';
  last = null;
  followedHost = targetFn() ? targetFn().host : '';
  if (!SubscriptionCtor) return;
  sub = new SubscriptionCtor('com.webos.service.audio/master/getVolume', { subscribe: true }, null,
    { message: audioMessage, close: function () { last = null; } });
  sub.start();
  readQuietly();
}

function stop() {
  clearTimer();
  burst = false;
  unshown = false;
  onLevel = null;
  last = null;
  if (sub) { sub.stop(); sub = null; }
}

function init(opts) {
  opts = opts || {};
  stop();
  SubscriptionCtor = opts.subscription || null;
  targetFn = typeof opts.target === 'function' ? opts.target : function () { return null; };
  if (opts.execFile) execFile = opts.execFile;
  else execFile = childProcess.execFile;
  powered = true;
}

function powerChanged(on) {
  powered = !!on;
  if (!powered) {
    clearTimer();
    burst = false;
    unshown = false;
  }
  else if (onLevel) readQuietly();
}

module.exports = {
  init: init,
  start: start,
  stop: stop,
  read: request,
  validHost: validHost,
  parseStatus: parseStatus,
  identify: request,
  target: function () { return targetFn(); },
  targetChanged: function () {
    var target = targetFn();
    return !!onLevel && followedHost !== (target ? target.host : '');
  },
  powerChanged: powerChanged,
  keySeen: function () { return keyWasSeen; },
  STATUS_PATH: STATUS_PATH,
  FIRST_MS: FIRST_MS,
  SETTLE_MS: SETTLE_MS
};
