'use strict';
/*
 * lib/network.js - Transactional whole-TV DNS configuration.
 *
 * Strict ES5: runs on Node 0.12 (webOS 4) and older without Promises, Set, URL,
 * or dns.promises. Uses ConnMan D-Bus via busctl (or dbus-send for read-only
 * inspection where busctl is absent) and luna-send for active interface status.
 *
 * Separate from per-app DNS and DoH (lib/appdns.js, lib/doh.js).
 */
var dgram = require('dgram');
var dgramMod = dgram;
var fs = require('fs');
var net = require('net');
var path = require('path');
var children = require('./children');
var util = require('./util');
var allocBuffer = util.allocBuffer;
var writeJsonAtomic = util.writeJsonAtomic;
var unlinkQuiet = util.unlinkQuiet;
var msg = require('./say').msg;

var MAX_DNS_SERVERS = 3;
var DNS_PORT = 53;
var BUSCTL_PATH = '/usr/bin/busctl';
var DBUS_SEND_PATHS = ['/usr/bin/dbus-send', '/bin/dbus-send'];
var BUSCTL_TIMEOUT_MS = 4000;
var BUS_SOCKETS = ['/run/dbus/system_bus_socket', '/var/run/dbus/system_bus_socket'];
var DEFAULT_PROBE_HOST = 'example.com';
var DEFAULT_PROBE_TIMEOUT_MS = 2000;
var DEFAULT_PROBE_RETRIES = 1;
var DEFAULT_TX_TIMEOUT_MS = 15000;
var DEFAULT_SETTLE_DELAY_MS = 250;
var DEFAULT_SETTLE_ATTEMPTS = 4;

var DNS_PRESETS = {
  cloudflare: ['1.1.1.1', '1.0.0.1'],
  quad9: ['9.9.9.9', '149.112.112.112'],
  google: ['8.8.8.8', '8.8.4.4']
};

var lunaFn = null;
var execFileFn = children.execFile;
var existsFn = fs.existsSync;
var statFn = fs.statSync;
var readFileFn = fs.readFileSync;
var resolvPath = '/etc/resolv.conf';
var probeFn = null;
var nowFn = Date.now;
var setTimerFn = setTimeout;
var clearTimerFn = clearTimeout;
var probeHost = DEFAULT_PROBE_HOST;
var probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS;
var probeRetries = DEFAULT_PROBE_RETRIES;
var txTimeoutMs = DEFAULT_TX_TIMEOUT_MS;
var settleDelayMs = DEFAULT_SETTLE_DELAY_MS;
var settleAttempts = DEFAULT_SETTLE_ATTEMPTS;
var busctlAvailable = null;
var dbusSendAvailable = null;
var dbusSendPath = null;
var dbusSendWriteVerified = false;

// Learned service namespaces & method casing across webOS 2-11.
var cmService = 'com.webos.service.connectionmanager';
var cmStatusMethod = 'getStatus';
var learnedConnmanCustom = null;     // 'supported' | 'unsupported' | null
var learnedConnmanAuto = null;       // 'supported' | 'unsupported' | null
var connmanReachable = false;

// Transaction concurrency & failure state.
var activeTx = null;             // { id, op, startedAt, applyStarted, timedOut, timer } | null
var inFlightWrites = 0;          // OS-level DNS writes still executing
var nextTxId = 1;
var criticalStatePath = null;    // persisted across restarts when opts.stateDir is set
var criticalError = null;        // { at, message, expectedState } | null

function loadCriticalError() {
  if (!criticalStatePath) return null;
  try {
    var raw = fs.readFileSync(criticalStatePath, 'utf8');
    var parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.message === 'string' && parsed.message) {
      return {
        at: typeof parsed.at === 'number' ? parsed.at : 0,
        message: parsed.message,
        expectedState: typeof parsed.expectedState === 'string' ? parsed.expectedState : 'unknown'
      };
    }
  } catch (e) {}
  return null;
}

function setCriticalError(errObj) {
  criticalError = errObj || null;
  if (!criticalStatePath) return;
  try {
    if (criticalError) {
      writeJsonAtomic(criticalStatePath, criticalError);
    } else {
      unlinkQuiet(criticalStatePath);
    }
  } catch (e) {}
}

function dismissCriticalError() {
  setCriticalError(null);
  return { ok: true };
}

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  execFileFn = opts.execFile || children.execFile;
  existsFn = opts.existsSync || fs.existsSync;
  statFn = opts.statSync || fs.statSync;
  readFileFn = typeof opts.readFileSync === 'function' ? opts.readFileSync : fs.readFileSync;
  resolvPath = typeof opts.resolvPath === 'string' ? opts.resolvPath : '/etc/resolv.conf';
  probeFn = typeof opts.probeDns === 'function' ? opts.probeDns : null;
  dgramMod = opts.dgram || dgram;
  nowFn = opts.now || Date.now;
  setTimerFn = opts.setTimeout || setTimeout;
  clearTimerFn = opts.clearTimeout || clearTimeout;
  probeHost = typeof opts.probeHost === 'string' && opts.probeHost.trim() ? opts.probeHost.trim() : DEFAULT_PROBE_HOST;
  probeTimeoutMs = typeof opts.probeTimeoutMs === 'number' && opts.probeTimeoutMs > 0 ? opts.probeTimeoutMs : DEFAULT_PROBE_TIMEOUT_MS;
  probeRetries = typeof opts.probeRetries === 'number' && opts.probeRetries >= 0 ? opts.probeRetries : DEFAULT_PROBE_RETRIES;
  txTimeoutMs = typeof opts.txTimeoutMs === 'number' && opts.txTimeoutMs > 0 ? opts.txTimeoutMs : DEFAULT_TX_TIMEOUT_MS;
  settleDelayMs = typeof opts.settleDelayMs === 'number' && opts.settleDelayMs >= 0 ? opts.settleDelayMs : DEFAULT_SETTLE_DELAY_MS;
  settleAttempts = typeof opts.settleAttempts === 'number' && opts.settleAttempts >= 1 ? opts.settleAttempts : DEFAULT_SETTLE_ATTEMPTS;
  busctlAvailable = typeof opts.hasBusctl === 'boolean' ? opts.hasBusctl : null;
  dbusSendAvailable = typeof opts.hasDbusSend === 'boolean' ? opts.hasDbusSend : null;
  dbusSendPath = typeof opts.dbusSendPath === 'string' && opts.dbusSendPath ? opts.dbusSendPath : null;
  dbusSendWriteVerified = opts.dbusSendWriteVerified === true;
  criticalStatePath = typeof opts.stateDir === 'string' && opts.stateDir
    ? path.join(opts.stateDir, 'network-dns-critical.json')
    : null;
  if (opts.cmService) cmService = opts.cmService;
  if (opts.cmStatusMethod) cmStatusMethod = opts.cmStatusMethod;
  if (activeTx && activeTx.timer) {
    try { clearTimerFn(activeTx.timer); } catch (e) {}
  }
  activeTx = null;
  inFlightWrites = 0;
  criticalError = loadCriticalError();
  learnedConnmanCustom = null;
  learnedConnmanAuto = null;
  connmanReachable = false;
}

function resetLearned() {
  cmService = 'com.webos.service.connectionmanager';
  cmStatusMethod = 'getStatus';
  busctlAvailable = null;
  dbusSendAvailable = null;
  dbusSendPath = null;
  dbusSendWriteVerified = false;
  learnedConnmanCustom = null;
  learnedConnmanAuto = null;
  connmanReachable = false;
}

function isServiceMissing(reply) {
  if (!reply || reply.returnValue !== false) return false;
  return /Service does not exist|not (?:be )?listed|LSHUB_NOT_LSTED|no such service/i.test(String(reply.errorText || ''));
}

function isUnknownMethod(reply) {
  if (!reply || reply.returnValue !== false) return false;
  return /Unknown method/i.test(String(reply.errorText || ''));
}

function isPermissionDenied(text) {
  return /denied|permission|not authorized|unknown method|no such|read[- ]?only/i.test(String(text || ''));
}

function isSafeServicePath(p) {
  return typeof p === 'string' && /^\/net\/connman\/service\/[A-Za-z0-9_]+$/.test(p);
}

function callLunaRaw(uri, payload, cb) {
  if (!lunaFn) return cb({ returnValue: false, errorText: 'Luna service unavailable' });
  lunaFn(uri, payload || {}, function (reply) {
    cb(reply || null);
  });
}

function callCm(method, payload, cb) {
  callLunaRaw(cmService + '/' + method, payload, function (reply) {
    if (isServiceMissing(reply)) {
      var alt = cmService === 'com.webos.service.connectionmanager'
        ? 'com.palm.connectionmanager'
        : 'com.webos.service.connectionmanager';
      if (alt !== cmService) {
        return callLunaRaw(alt + '/' + method, payload, function (reply2) {
          if (reply2 && !isServiceMissing(reply2)) cmService = alt;
          cb(reply2);
        });
      }
    }
    cb(reply);
  });
}

function getRawCmStatus(cb) {
  callCm(cmStatusMethod, {}, function (reply) {
    if (cmStatusMethod === 'getStatus' && isUnknownMethod(reply)) {
      cmStatusMethod = 'getstatus';
      return callCm(cmStatusMethod, {}, cb);
    }
    cb(reply);
  });
}

function hasBusctl() {
  if (busctlAvailable !== null) return busctlAvailable;
  try { busctlAvailable = !!existsFn(BUSCTL_PATH); } catch (e) { busctlAvailable = false; }
  return busctlAvailable;
}

function getDbusSendPath() {
  if (dbusSendPath) return dbusSendPath;
  for (var i = 0; i < DBUS_SEND_PATHS.length; i++) {
    try {
      if (existsFn(DBUS_SEND_PATHS[i])) {
        dbusSendPath = DBUS_SEND_PATHS[i];
        return dbusSendPath;
      }
    } catch (e) {}
  }
  return DBUS_SEND_PATHS[0];
}

function hasDbusSend() {
  if (dbusSendAvailable !== null) return dbusSendAvailable;
  for (var i = 0; i < DBUS_SEND_PATHS.length; i++) {
    try {
      if (existsFn(DBUS_SEND_PATHS[i])) {
        dbusSendPath = DBUS_SEND_PATHS[i];
        dbusSendAvailable = true;
        return true;
      }
    } catch (e) {}
  }
  dbusSendAvailable = false;
  return false;
}

function getConnmanTransport() {
  if (hasBusctl()) return 'busctl';
  if (hasDbusSend()) return 'dbus-send';
  return 'none';
}

function execDbusSend(args, cb) {
  if (!hasDbusSend()) return cb(new Error('dbus-send unavailable'), null);
  execFileFn(getDbusSendPath(), ['--system', '--print-reply'].concat(args), { timeout: BUSCTL_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, function (err, stdout, stderr) {
    if (err) return cb(new Error(String(stderr || err.message || 'dbus-send failed').trim()), null);
    var out = String(stdout || '');
    if (/^\s*Error\s+/m.test(out)) return cb(new Error(out.trim()), null);
    cb(null, out);
  });
}

function busctlPrefix() {
  var args = [];
  if (process.env.DBUS_SYSTEM_BUS_ADDRESS) return args;
  for (var i = 0; i < BUS_SOCKETS.length; i++) {
    try {
      if (statFn(BUS_SOCKETS[i]).isSocket()) {
        args.push('--address=unix:path=' + BUS_SOCKETS[i]);
        break;
      }
    } catch (e) {}
  }
  return args;
}

function execBusctl(args, cb) {
  if (!hasBusctl()) return cb(new Error('busctl unavailable'), null);
  execFileFn(BUSCTL_PATH, busctlPrefix().concat(args), { timeout: BUSCTL_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, function (err, stdout, stderr) {
    if (err) return cb(new Error(String(stderr || err.message || 'busctl failed').trim()), null);
    cb(null, String(stdout || ''));
  });
}

// Parse an IPv6 address into 8 16-bit hextets for canonical comparison & range checks (strict ES5).
function parseIpv6Hextets(raw) {
  var s = String(raw || '').trim().toLowerCase();
  var pct = s.indexOf('%');
  if (pct !== -1) s = s.slice(0, pct);
  if (!s || net.isIP(s) !== 6) return null;
  var lastColon = s.lastIndexOf(':');
  if (lastColon !== -1 && s.indexOf('.') !== -1) {
    var v4 = s.slice(lastColon + 1);
    if (net.isIP(v4) !== 4) return null;
    var oct = v4.split('.');
    var hi = ((parseInt(oct[0], 10) << 8) | parseInt(oct[1], 10)).toString(16);
    var lo = ((parseInt(oct[2], 10) << 8) | parseInt(oct[3], 10)).toString(16);
    s = s.slice(0, lastColon + 1) + hi + ':' + lo;
  }
  var halves = s.split('::');
  if (halves.length > 2) return null;
  var left = halves[0] ? halves[0].split(':') : [];
  var right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  var missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;
  var out = [];
  var i;
  for (i = 0; i < left.length; i++) out.push(parseInt(left[i], 16));
  for (i = 0; i < missing; i++) out.push(0);
  for (i = 0; i < right.length; i++) out.push(parseInt(right[i], 16));
  return out.length === 8 ? out : null;
}

// RFC 4291 fe80::/10 link-local IPv6 check.
function isLinkLocalIpv6(addr) {
  var h = parseIpv6Hextets(addr);
  return !!(h && (h[0] & 0xffc0) === 0xfe80);
}

// Strict DNS server address validation (IPv4 and IPv6; rejects unspecified/malformed).
function isValidDnsAddress(str) {
  if (typeof str !== 'string') return false;
  var s = str.trim();
  if (!s || s.length > 64 || /[\s\/%]/.test(s)) return false;
  var family = net.isIP(s);
  if (family === 4) {
    if (s === '0.0.0.0' || s === '255.255.255.255') return false;
    var first = parseInt(s.split('.')[0], 10);
    if (first === 0 || first >= 224) return false;
    return true;
  }
  if (family === 6) {
    if (s === '::' || /^0(:0)*$/.test(s)) return false;
    return true;
  }
  return false;
}

// Reject loopback, multicast, and link-local IPv6 as custom DNS targets.
function isUnusableCustomDns(s) {
  var lower = String(s || '').trim().toLowerCase();
  var family = net.isIP(lower);
  if (family === 4) {
    var first = parseInt(lower.split('.')[0], 10);
    return first === 127 || first >= 224;
  }
  if (family === 6) {
    if (lower === '::1' || /^(0+:){7}0*1$/.test(lower)) return true;
    if (/^ff/i.test(lower)) return true;
    if (/^::ffff:127\./i.test(lower)) return true;
    if (isLinkLocalIpv6(lower)) return true;
  }
  return false;
}

function validateDnsServers(input) {
  var raw = [];
  if (Array.isArray(input)) {
    raw = input;
  } else if (typeof input === 'string') {
    raw = input.split(/[\s,;]+/);
  } else {
    return { ok: false, error: msg('srv.dns.badInput', 'enter one to three DNS server addresses') };
  }
  var servers = [];
  for (var i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== 'string') {
      return { ok: false, error: msg('srv.dns.badInput', 'enter one to three DNS server addresses') };
    }
    var item = raw[i].trim();
    if (!item) continue;
    if (!isValidDnsAddress(item) || isUnusableCustomDns(item)) {
      return { ok: false, error: msg('srv.dns.badAddress', 'invalid DNS server address: {address}', { address: item }) };
    }
    var lower = item.toLowerCase();
    if (servers.indexOf(lower) === -1) servers.push(lower);
  }
  if (servers.length === 0) {
    return { ok: false, error: msg('srv.dns.empty', 'enter at least one DNS server address') };
  }
  if (servers.length > MAX_DNS_SERVERS) {
    return { ok: false, error: msg('srv.dns.tooMany', 'at most {n} DNS servers can be set', { n: MAX_DNS_SERVERS }) };
  }
  return { ok: true, servers: servers };
}

function sameIpAddress(a, b) {
  var sa = String(a || '').trim().replace(/%.*$/, '').replace(/^::ffff:/i, '').toLowerCase();
  var sb = String(b || '').trim().replace(/%.*$/, '').replace(/^::ffff:/i, '').toLowerCase();
  var fa = net.isIP(sa);
  var fb = net.isIP(sb);
  if (fa === 4 && fb === 4) return sa === sb;
  if (fa === 6 && fb === 6) {
    var ha = parseIpv6Hextets(sa);
    var hb = parseIpv6Hextets(sb);
    if (!ha || !hb) return false;
    for (var i = 0; i < 8; i++) {
      if (ha[i] !== hb[i]) return false;
    }
    return true;
  }
  return sa === sb;
}

function sameServerList(a, b) {
  var listA = Array.isArray(a) ? a : [];
  var listB = Array.isArray(b) ? b : [];
  if (listA.length !== listB.length) return false;
  for (var i = 0; i < listA.length; i++) {
    if (!sameIpAddress(listA[i], listB[i])) return false;
  }
  return true;
}

function classifyStringArray(props, key) {
  if (!Object.prototype.hasOwnProperty.call(props, key) || !props[key] || !Array.isArray(props[key].data)) {
    return { present: false, empty: false, servers: [] };
  }
  var raw = props[key].data;
  var valid = [];
  for (var i = 0; i < raw.length; i++) {
    if (typeof raw[i] === 'string' && isValidDnsAddress(raw[i].trim())) {
      var addr = raw[i].trim().toLowerCase();
      if (valid.indexOf(addr) === -1) valid.push(addr);
    }
  }
  return { present: true, empty: raw.length === 0, servers: valid };
}

function parseConnmanServices(raw) {
  var rows;
  try {
    var parsed = JSON.parse(raw);
    rows = parsed && parsed.data && parsed.data[0];
  } catch (e) {
    return null;
  }
  if (!Array.isArray(rows)) return null;
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!Array.isArray(row) || row.length < 2) continue;
    var servicePath = typeof row[0] === 'string' ? row[0] : '';
    var props = row[1];
    if (!servicePath || !props || typeof props !== 'object') continue;
    var type = props.Type && props.Type.data;
    var name = props.Name && props.Name.data;
    var state = props.State && props.State.data;
    var eth = props.Ethernet && props.Ethernet.data;
    var ifaceName = eth && eth.Interface && typeof eth.Interface.data === 'string' ? eth.Interface.data : null;
    out.push({
      path: servicePath,
      type: type || '',
      ssid: type === 'wifi' && typeof name === 'string' ? name : null,
      state: state || '',
      connected: state === 'ready' || state === 'online',
      interfaceName: ifaceName,
      nameservers: classifyStringArray(props, 'Nameservers'),
      nameserversConfig: classifyStringArray(props, 'Nameservers.Configuration')
    });
  }
  return out;
}

function parseDbusSendStringArray(block, key) {
  var escaped = key.replace(/\./g, '\\.');
  var re = new RegExp('string\\s+"' + escaped + '"\\s+variant\\s+array\\s*\\[([\\s\\S]*?)\\]');
  var m = re.exec(block);
  if (!m) return { present: false, empty: false, servers: [] };
  var inner = m[1];
  var itemRe = /string\s+"([^"]*)"/g;
  var raw = [];
  var valid = [];
  var im;
  while ((im = itemRe.exec(inner)) !== null) {
    raw.push(im[1]);
    var trimmed = im[1].trim();
    if (isValidDnsAddress(trimmed)) {
      var lower = trimmed.toLowerCase();
      if (valid.indexOf(lower) === -1) valid.push(lower);
    }
  }
  return { present: true, empty: raw.length === 0, servers: valid };
}

function parseDbusSendField(block, key) {
  var escaped = key.replace(/\./g, '\\.');
  var re = new RegExp('string\\s+"' + escaped + '"\\s+variant\\s+string\\s+"((?:\\\\.|[^"\\\\])*)"');
  var m = re.exec(block);
  return m ? m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\') : '';
}

function isBalancedDbusOutput(text) {
  var inStr = false;
  var esc = false;
  var braces = 0;
  var brackets = 0;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (esc) { esc = false; continue; }
    if (inStr) {
      if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') braces++;
    else if (ch === '}') { braces--; if (braces < 0) return false; }
    else if (ch === '[') brackets++;
    else if (ch === ']') { brackets--; if (brackets < 0) return false; }
  }
  return !inStr && braces === 0 && brackets === 0;
}

function parseDbusSendServices(raw) {
  var text = String(raw || '');
  if (!isBalancedDbusOutput(text)) return null;
  if (!/object path\s+"\/net\/connman\/service\//.test(text)) {
    return /array\s*\[\s*\]/.test(text) ? [] : null;
  }
  var parts = text.split(/struct\s*\{\s*object path\s+"/);
  var out = [];
  for (var i = 1; i < parts.length; i++) {
    var chunk = parts[i];
    var pathEnd = chunk.indexOf('"');
    if (pathEnd <= 0) continue;
    var servicePath = chunk.slice(0, pathEnd);
    if (!isSafeServicePath(servicePath)) continue;
    var type = parseDbusSendField(chunk, 'Type');
    var name = parseDbusSendField(chunk, 'Name');
    var state = parseDbusSendField(chunk, 'State');
    var ifaceName = parseDbusSendField(chunk, 'Interface') || null;
    out.push({
      path: servicePath,
      type: type || '',
      ssid: type === 'wifi' && name ? name : null,
      state: state || '',
      connected: state === 'ready' || state === 'online',
      interfaceName: ifaceName,
      nameservers: parseDbusSendStringArray(chunk, 'Nameservers'),
      nameserversConfig: parseDbusSendStringArray(chunk, 'Nameservers.Configuration')
    });
  }
  return out;
}

function getConnmanServices(cb) {
  var transport = getConnmanTransport();
  if (transport === 'none') {
    connmanReachable = false;
    return cb(null);
  }
  if (transport === 'busctl') {
    return execBusctl(['--json=short', 'call', 'net.connman', '/', 'net.connman.Manager', 'GetServices'], function (err, stdout) {
      if (err || !stdout) {
        connmanReachable = false;
        return cb(null);
      }
      var parsed = parseConnmanServices(stdout);
      if (parsed === null) {
        connmanReachable = false;
        return cb(null);
      }
      connmanReachable = true;
      cb(parsed);
    });
  }
  execDbusSend(['--dest=net.connman', '/', 'net.connman.Manager.GetServices'], function (err, stdout) {
    if (err || !stdout) {
      connmanReachable = false;
      return cb(null);
    }
    var parsed = parseDbusSendServices(stdout);
    if (parsed === null) {
      connmanReachable = false;
      return cb(null);
    }
    connmanReachable = true;
    cb(parsed);
  });
}

function extractLunaDns(block) {
  var list = [];
  if (!block || typeof block !== 'object') return list;
  var keys = ['dns1', 'dns2', 'dns3'];
  for (var i = 0; i < keys.length; i++) {
    var v = block[keys[i]];
    if (typeof v === 'string' && isValidDnsAddress(v.trim())) {
      var addr = v.trim().toLowerCase();
      if (list.indexOf(addr) === -1) list.push(addr);
    }
  }
  if (Array.isArray(block.dns)) {
    for (var j = 0; j < block.dns.length; j++) {
      var d = block.dns[j];
      if (typeof d === 'string' && isValidDnsAddress(d.trim())) {
        var addr2 = d.trim().toLowerCase();
        if (list.indexOf(addr2) === -1) list.push(addr2);
      }
    }
  }
  return list;
}

function activeFromCmReply(cmReply) {
  if (!cmReply || cmReply.returnValue === false) return null;
  var wired = cmReply.wired && typeof cmReply.wired === 'object' ? cmReply.wired : null;
  var wifi = cmReply.wifi && typeof cmReply.wifi === 'object' ? cmReply.wifi : null;
  var wiredUp = !!(wired && (wired.state === 'connected' || wired.ipAddress));
  var wifiUp = !!(wifi && (wifi.state === 'connected' || wifi.ipAddress));
  var type = wiredUp ? 'wired' : (wifiUp ? 'wifi' : null);
  var block = type === 'wired' ? wired : (type === 'wifi' ? wifi : null);
  if (!block) return null;
  return {
    type: type,
    interfaceName: typeof block.interfaceName === 'string' ? block.interfaceName : null,
    ssid: type === 'wifi' && typeof block.ssid === 'string' ? block.ssid : null,
    dns: extractLunaDns(block)
  };
}

// Match the active connection, preferring connected services over stale profiles.
function findMatchingConnmanService(cmServices, active) {
  if (!Array.isArray(cmServices) || !cmServices.length) return null;
  var i;
  var s;
  if (active) {
    for (var pass = 0; pass < 2; pass++) {
      var requireConnected = pass === 0;
      for (i = 0; i < cmServices.length; i++) {
        s = cmServices[i];
        if (requireConnected && !s.connected) continue;
        if (active.type === 'wifi' && active.ssid && s.type === 'wifi' && s.ssid === active.ssid) return s;
        if (active.interfaceName && s.interfaceName === active.interfaceName) return s;
        if (active.type === 'wired' && s.type === 'ethernet' && s.connected) return s;
      }
    }
    return null;
  }
  for (i = 0; i < cmServices.length; i++) {
    s = cmServices[i];
    if (s.connected && (s.type === 'ethernet' || s.type === 'wifi')) return s;
  }
  return null;
}

function canWriteDns(cm) {
  var transport = getConnmanTransport();
  if (transport === 'none' || !connmanReachable || !cm || !isSafeServicePath(cm.path)) return false;
  if (transport === 'dbus-send' && !dbusSendWriteVerified) return false;
  return true;
}

function capStatus(learned, available, reason) {
  if (!available) return { status: 'unavailable', reason: reason };
  if (learned === 'supported') return { status: 'supported', reason: null };
  if (learned === 'unsupported') return { status: 'unsupported', reason: reason };
  return { status: 'supported', reason: null };
}

function buildCapabilities(cmReply, cm) {
  var transport = getConnmanTransport();
  var readOk = !!(cm || (cmReply && cmReply.returnValue !== false));
  var writable = canWriteDns(cm);
  var unavailableMsg = msg('srv.dns.unsupportedTv', 'Whole-TV DNS changes are not supported on this TV.');
  var customCap = writable
    ? capStatus(learnedConnmanCustom, true, msg('srv.dns.applyFailed', 'The TV rejected the DNS settings'))
    : { status: 'unavailable', reason: unavailableMsg };
  var autoCap = writable
    ? capStatus(learnedConnmanAuto, true, msg('srv.dns.autoFailed', 'The TV rejected restoring automatic DNS'))
    : { status: 'unavailable', reason: unavailableMsg };
  return {
    supported: writable && customCap.status !== 'unsupported',
    read: { status: readOk ? 'supported' : 'unavailable', reason: readOk ? null : msg('srv.dns.readUnavailable', 'Network status is unavailable') },
    customDns: customCap,
    automaticDns: autoCap,
    transport: transport
  };
}

function clonePresets() {
  return {
    cloudflare: DNS_PRESETS.cloudflare.slice(0),
    quad9: DNS_PRESETS.quad9.slice(0),
    google: DNS_PRESETS.google.slice(0)
  };
}

/*
 * Read the TV's current whole-TV DNS state without assuming empty means automatic.
 * mode is 'automatic' only when ConnMan explicitly reports Nameservers.Configuration = [];
 * 'custom' when ConnMan reports explicit configured servers; otherwise 'unknown'.
 */
function readDnsState(cb) {
  getRawCmStatus(function (cmReply) {
    getConnmanServices(function (cmServices) {
      var active = activeFromCmReply(cmReply);
      var cm = findMatchingConnmanService(cmServices, active);
      var mode = 'unknown';
      var configuredServers = [];
      var effectiveServers = [];
      var source = 'unavailable';

      if (cm) {
        source = 'connman';
        if (cm.nameserversConfig.present) {
          if (cm.nameserversConfig.empty) {
            mode = 'automatic';
            configuredServers = [];
          } else if (cm.nameserversConfig.servers.length > 0) {
            mode = 'custom';
            configuredServers = cm.nameserversConfig.servers.slice(0, MAX_DNS_SERVERS);
          }
        }
        if (cm.nameservers.servers.length > 0) {
          effectiveServers = cm.nameservers.servers.slice(0, MAX_DNS_SERVERS);
        }
      }
      if (effectiveServers.length === 0 && active && active.dns.length > 0) {
        effectiveServers = active.dns.slice(0, MAX_DNS_SERVERS);
        if (source === 'unavailable') source = 'luna';
      }

      var caps = buildCapabilities(cmReply, cm);
      cb({
        ok: true,
        supported: caps.supported,
        state: {
          mode: mode,
          servers: effectiveServers,
          configuredServers: configuredServers,
          source: source,
          connected: !!(active || (cm && cm.connected)),
          interfaceType: active ? active.type : (cm ? (cm.type === 'ethernet' ? 'wired' : cm.type) : null),
          interfaceName: active ? active.interfaceName : (cm ? cm.interfaceName : null),
          ssid: active ? active.ssid : (cm ? cm.ssid : null),
          servicePath: cm ? cm.path : null
        },
        capabilities: caps,
        presets: clonePresets(),
        busy: !!activeTx,
        criticalError: criticalError
      });
    });
  });
}

// Build a minimal RFC 1035 UDP DNS A query packet (strict ES5, Node 0.10+ compatible).
function buildDnsQueryPacket(txId, host) {
  var labels = String(host).replace(/\.$/, '').split('.');
  var len = 12 + 4 + 1;
  var i;
  for (i = 0; i < labels.length; i++) len += 1 + labels[i].length;
  var buf = allocBuffer(len);
  buf[0] = (txId >> 8) & 0xff;
  buf[1] = txId & 0xff;
  buf[2] = 0x01; // RD (recursion desired)
  buf[3] = 0x00;
  buf[4] = 0x00; buf[5] = 0x01; // QDCOUNT = 1
  var pos = 12;
  for (i = 0; i < labels.length; i++) {
    buf[pos++] = labels[i].length;
    for (var j = 0; j < labels[i].length; j++) {
      buf[pos++] = labels[i].charCodeAt(j) & 0xff;
    }
  }
  buf[pos++] = 0;
  buf[pos++] = 0; buf[pos++] = 1; // QTYPE = A
  buf[pos++] = 0; buf[pos++] = 1; // QCLASS = IN
  return buf;
}

// Validate an RFC 1035 DNS response packet strictly.
function parseDnsResponse(buf, expectedTxId) {
  if (!buf || buf.length < 12) return { ok: false, code: 'bad_response', error: 'malformed DNS response' };
  var id = ((buf[0] << 8) | buf[1]) & 0xffff;
  if (id !== expectedTxId) return { ok: false, code: 'bad_response', error: 'DNS response ID mismatch' };
  var qr = (buf[2] & 0x80) !== 0;
  if (!qr) return { ok: false, code: 'bad_response', error: 'not a DNS response' };
  var rcode = buf[3] & 0x0f;
  if (rcode !== 0) return { ok: false, code: 'no_answer', error: 'DNS server returned error code ' + rcode };
  var ancount = ((buf[6] << 8) | buf[7]) & 0xffff;
  if (ancount < 1) return { ok: false, code: 'no_answer', error: 'DNS response contained no answers' };
  return { ok: true };
}

function querySingleDnsServer(server, host, timeoutMs, retriesLeft, cb) {
  var startedAt = nowFn();
  function withTiming(result) {
    var r = result && typeof result === 'object' ? result : { ok: false, error: 'query failed' };
    var out = { ok: !!r.ok };
    if (typeof r.latencyMs === 'number' && r.latencyMs >= 0) {
      out.latencyMs = Math.round(r.latencyMs);
    } else {
      var elapsed = nowFn() - startedAt;
      out.latencyMs = elapsed >= 0 ? Math.round(elapsed) : 0;
    }
    if (r.code) out.code = r.code;
    if (!out.ok) out.error = r.error || 'query failed';
    return out;
  }

  if (probeFn) {
    return probeFn(server, host, timeoutMs, function (r) {
      cb(withTiming(r));
    });
  }
  var family = net.isIP(server);
  if (family !== 4 && family !== 6) {
    return cb({ ok: false, code: 'invalid_address', latencyMs: 0, error: 'invalid DNS address' });
  }
  var txId = Math.floor(Math.random() * 65535);
  var packet = buildDnsQueryPacket(txId, host);
  var socket = null;
  var settled = false;
  var timer = null;

  function finish(result) {
    if (settled) return;
    settled = true;
    if (timer) { try { clearTimerFn(timer); } catch (e) {} timer = null; }
    if (socket) { try { socket.close(); } catch (e) {} socket = null; }
    var timed = withTiming(result);
    if (!timed.ok && retriesLeft > 0) {
      return querySingleDnsServer(server, host, timeoutMs, retriesLeft - 1, cb);
    }
    cb(timed);
  }

  try {
    socket = dgramMod.createSocket(family === 6 ? 'udp6' : 'udp4');
  } catch (e) {
    return finish({ ok: false, code: 'unreachable', error: 'DNS socket unavailable' });
  }

  timer = setTimerFn(function () {
    finish({ ok: false, code: 'timeout', error: 'DNS query timed out' });
  }, timeoutMs);

  socket.on('error', function () {
    finish({ ok: false, code: 'unreachable', error: 'DNS server unreachable' });
  });

  socket.on('message', function (reply, rinfo) {
    if (rinfo && typeof rinfo.address === 'string') {
      if (!sameIpAddress(rinfo.address, server)) return;
    }
    finish(parseDnsResponse(reply, txId));
  });

  try {
    socket.send(packet, 0, packet.length, DNS_PORT, server, function (err) {
      if (err) finish({ ok: false, code: 'unreachable', error: 'DNS server unreachable' });
    });
  } catch (e) {
    finish({ ok: false, code: 'unreachable', error: 'DNS server unreachable' });
  }
}

function probeDnsServers(servers, cb) {
  if (!Array.isArray(servers) || !servers.length) {
    return cb({ ok: false, code: 'no_servers', error: msg('srv.dns.noServersToProbe', 'no DNS servers available to verify'), results: [] });
  }
  var idx = 0;
  var failures = [];
  var results = [];
  function next() {
    if (idx >= servers.length) {
      if (failures.length) {
        return cb({ ok: false, code: results[results.length - 1].code || 'unreachable', error: failures.join('; '), failures: failures, results: results });
      }
      return cb({ ok: true, checked: servers.slice(0), results: results });
    }
    var srv = servers[idx++];
    querySingleDnsServer(srv, probeHost, probeTimeoutMs, probeRetries, function (r) {
      var entry = {
        server: srv,
        ok: !!(r && r.ok),
        latencyMs: r && typeof r.latencyMs === 'number' ? r.latencyMs : null,
        code: r && r.code ? r.code : (r && r.ok ? 'ok' : 'unreachable'),
        error: r && !r.ok ? (r.error || 'query failed') : null
      };
      results.push(entry);
      if (!entry.ok) failures.push(srv + ': ' + entry.error);
      next();
    });
  }
  next();
}

function verifyAnyDnsAnswers(servers, cb) {
  if (!Array.isArray(servers) || !servers.length) {
    return cb({ ok: false, code: 'no_servers', error: msg('srv.dns.noServersToProbe', 'no DNS servers available to verify'), results: [] });
  }
  var idx = 0;
  var lastErr = 'query failed';
  var lastCode = 'unreachable';
  var results = [];
  function next() {
    if (idx >= servers.length) {
      return cb({ ok: false, code: lastCode, error: lastErr, results: results });
    }
    var srv = servers[idx++];
    querySingleDnsServer(srv, probeHost, probeTimeoutMs, probeRetries, function (r) {
      var entry = {
        server: srv,
        ok: !!(r && r.ok),
        latencyMs: r && typeof r.latencyMs === 'number' ? r.latencyMs : null,
        code: r && r.code ? r.code : (r && r.ok ? 'ok' : 'unreachable'),
        error: r && !r.ok ? (r.error || 'query failed') : null
      };
      results.push(entry);
      if (entry.ok) return cb({ ok: true, server: srv, latencyMs: entry.latencyMs, results: results });
      lastErr = entry.error || 'query failed';
      lastCode = entry.code || 'unreachable';
      next();
    });
  }
  next();
}

function parseResolvConf(text) {
  var lines = String(text || '').split(/\r?\n/);
  var servers = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/[#;].*$/, '').trim();
    var m = /^nameserver\s+(\S+)/i.exec(line);
    if (!m) continue;
    var addr = m[1].trim().toLowerCase();
    if (isValidDnsAddress(addr) && servers.indexOf(addr) === -1) servers.push(addr);
  }
  return servers;
}

function readLocalProxyAddress() {
  if (!resolvPath) return null;
  var content;
  try {
    content = readFileFn(resolvPath, 'utf8');
  } catch (e) {
    return null;
  }
  var servers = parseResolvConf(content);
  var ipv6Loop = null;
  for (var i = 0; i < servers.length; i++) {
    if (servers[i] === '127.0.0.1' || servers[i].indexOf('127.') === 0) return servers[i];
    if (servers[i] === '::1') ipv6Loop = '::1';
  }
  return ipv6Loop;
}

// Verify DNS after applying: when /etc/resolv.conf uses ConnMan's loopback DNS proxy,
// query the local proxy directly so the TV's actual forwarding path is tested.
function verifyPostApplyDns(targetMode, targetServers, effectiveServers, cb) {
  var localProxy = readLocalProxyAddress();
  if (localProxy) {
    return querySingleDnsServer(localProxy, probeHost, probeTimeoutMs, probeRetries, function (r) {
      var entry = {
        server: localProxy,
        ok: !!(r && r.ok),
        latencyMs: r && typeof r.latencyMs === 'number' ? r.latencyMs : null,
        code: r && r.code ? r.code : (r && r.ok ? 'ok' : 'unreachable'),
        error: r && !r.ok ? (r.error || 'local DNS proxy did not respond') : null
      };
      if (entry.ok) return cb({ ok: true, server: localProxy, latencyMs: entry.latencyMs, results: [entry] });
      cb({ ok: false, code: entry.code, error: entry.error, results: [entry] });
    });
  }
  if (targetMode === 'custom') return probeDnsServers(targetServers, cb);
  verifyAnyDnsAnswers(effectiveServers, cb);
}

function applyDnsRaw(targetState, mode, servers, cb) {
  var list = mode === 'automatic' ? [] : servers.slice(0, MAX_DNS_SERVERS);
  var transport = getConnmanTransport();
  if (transport === 'none' || !connmanReachable || !targetState.servicePath || !isSafeServicePath(targetState.servicePath)) {
    return cb({ ok: false, method: 'none', error: msg('srv.dns.unsupportedTv', 'Whole-TV DNS changes are not supported on this TV.') });
  }
  if (transport === 'dbus-send' && !dbusSendWriteVerified) {
    return cb({ ok: false, method: 'dbus-send', error: msg('srv.dns.unsupportedTv', 'Whole-TV DNS changes are not supported on this TV.') });
  }
  inFlightWrites++;
  var onDone = function (err) {
    inFlightWrites = Math.max(0, inFlightWrites - 1);
    if (err) {
      if (isPermissionDenied(err.message)) {
        if (mode === 'automatic') learnedConnmanAuto = 'unsupported';
        else learnedConnmanCustom = 'unsupported';
      }
      return cb({
        ok: false,
        method: transport,
        error: mode === 'automatic'
          ? msg('srv.dns.autoFailed', 'The TV rejected restoring automatic DNS')
          : msg('srv.dns.applyFailed', 'The TV rejected the DNS settings')
      });
    }
    if (mode === 'automatic') learnedConnmanAuto = 'supported';
    else learnedConnmanCustom = 'supported';
    cb({ ok: true, method: transport });
  };
  if (transport === 'busctl') {
    var busctlArgs = ['call', 'net.connman', targetState.servicePath, 'net.connman.Service', 'SetProperty', 'sv', 'Nameservers.Configuration', 'as', String(list.length)].concat(list);
    return execBusctl(busctlArgs, onDone);
  }
  var dbusArgs = [
    '--dest=net.connman',
    targetState.servicePath,
    'net.connman.Service.SetProperty',
    'string:Nameservers.Configuration',
    'variant:array:string:' + list.join(',')
  ];
  return execDbusSend(dbusArgs, onDone);
}

function configMatches(actualState, mode, servers) {
  if (!actualState || actualState.source !== 'connman') return false;
  if (mode === 'automatic') {
    return actualState.mode === 'automatic' && actualState.configuredServers.length === 0;
  }
  return actualState.mode === 'custom' && sameServerList(actualState.configuredServers, servers);
}

// Wait briefly for ConnMan to reflect the written property and (for automatic) repopulate DHCP DNS.
function waitForConfigReady(mode, servers, isCancelled, cb) {
  var attempt = 0;
  function check() {
    if (isCancelled && isCancelled()) return;
    attempt++;
    readDnsState(function (after) {
      if (isCancelled && isCancelled()) return;
      var matched = !!(after && after.ok && configMatches(after.state, mode, servers));
      var serversReady = mode !== 'automatic' || !!(after && after.state && after.state.servers && after.state.servers.length > 0);
      if ((matched && serversReady) || attempt >= settleAttempts) {
        return cb(after, matched);
      }
      if (settleDelayMs <= 0) return check();
      setTimerFn(check, settleDelayMs);
    });
  }
  check();
}

function beginTransaction(op, cb) {
  if (activeTx || inFlightWrites > 0) {
    return cb({
      ok: false,
      busy: true,
      error: msg('srv.dns.busy', 'another DNS change is already in progress')
    }, null);
  }
  var id = nextTxId++;
  var tx = { id: id, op: op, startedAt: nowFn(), applyStarted: false, timedOut: false, timer: null };
  activeTx = tx;
  return cb(null, tx);
}

function endTransaction(tx) {
  if (!tx) return;
  if (tx.timer) { try { clearTimerFn(tx.timer); } catch (e) {} tx.timer = null; }
  if (activeTx && activeTx.id === tx.id) activeTx = null;
}

function performRollback(originalState, cb) {
  if (!originalState || originalState.mode === 'unknown') {
    return cb({
      attempted: false,
      ok: false,
      configVerified: false,
      dnsVerified: false,
      error: msg('srv.dns.cannotRollback', 'previous DNS settings were unknown and could not be restored automatically')
    });
  }
  var rbMode = originalState.mode;
  var rbServers = rbMode === 'custom' ? originalState.configuredServers.slice(0, MAX_DNS_SERVERS) : [];
  applyDnsRaw(originalState, rbMode, rbServers, function (applyRes) {
    if (!applyRes.ok) {
      return cb({
        attempted: true,
        ok: false,
        configVerified: false,
        dnsVerified: false,
        error: applyRes.error || msg('srv.dns.rollbackWriteFailed', 'could not restore the previous DNS settings')
      });
    }
    waitForConfigReady(rbMode, rbServers, null, function (after, cfgOk) {
      var effServers = (after && after.state && after.state.servers) || [];
      verifyPostApplyDns(rbMode, rbServers, effServers, function (dnsRes) {
        var dnsOk = !!(dnsRes && dnsRes.ok);
        cb({
          attempted: true,
          ok: cfgOk && dnsOk,
          configVerified: cfgOk,
          dnsVerified: dnsOk,
          error: !cfgOk ? msg('srv.dns.rollbackVerifyFailed', 'restored DNS settings did not match the previous configuration')
            : (!dnsOk ? msg('srv.dns.rollbackDnsFailed', 'previous DNS settings were restored, but DNS check still failed') : null)
        });
      });
    });
  });
}

function runDnsTransaction(op, targetMode, targetServers, cb) {
  beginTransaction(op, function (busyErr, tx) {
    if (busyErr) return cb(busyErr);
    var finished = false;
    function isCancelled() { return finished; }

    function settle(result) {
      if (finished) return;
      finished = true;
      endTransaction(tx);
      cb(result);
    }

    tx.timer = setTimerFn(function () {
      if (finished) return;
      tx.timedOut = true;
      var timeoutMsg = msg('srv.dns.timeout', 'DNS change timed out before completion');
      if (tx.applyStarted) {
        setCriticalError({ at: nowFn(), message: timeoutMsg, expectedState: targetMode });
      }
      settle({
        ok: false,
        stage: 'timeout',
        error: timeoutMsg
      });
    }, txTimeoutMs);

    readDnsState(function (snap) {
      if (finished) return;
      if (!snap || !snap.ok || !snap.state || !snap.state.connected) {
        return settle({
          ok: false,
          stage: 'read',
          error: msg('srv.dns.noConnection', 'no active network connection available for DNS settings')
        });
      }
      var original = snap.state;
      if (original.mode === 'unknown') {
        return settle({
          ok: false,
          stage: 'read',
          error: msg('srv.dns.unknownState', 'current DNS mode could not be read safely; refusing to change DNS')
        });
      }

      tx.applyStarted = true;
      applyDnsRaw(original, targetMode, targetServers, function (applyRes) {
        if (finished) return;
        if (!applyRes.ok) {
          return settle({
            ok: false,
            stage: 'apply',
            error: applyRes.error || msg('srv.dns.applyFailed', 'The TV rejected the DNS settings')
          });
        }

        waitForConfigReady(targetMode, targetServers, isCancelled, function (after, cfgOk) {
          if (finished) return;
          if (!cfgOk) {
            return performRollback(original, function (rb) {
              if (!rb.ok) {
                setCriticalError({ at: nowFn(), message: rb.error, expectedState: original.mode });
              }
              if (finished) return;
              settle({
                ok: false,
                stage: 'verify',
                error: msg('srv.dns.verifyMismatch', 'applied DNS settings did not match what was requested'),
                rollback: rb
              });
            });
          }

          var effServers = (after && after.state && after.state.servers) || [];
          verifyPostApplyDns(targetMode, targetServers, effServers, function (dnsRes) {
            if (finished) return;
            if (!dnsRes || !dnsRes.ok) {
              return performRollback(original, function (rb) {
                if (!rb.ok) {
                  setCriticalError({ at: nowFn(), message: rb.error, expectedState: original.mode });
                }
                if (finished) return;
                settle({
                  ok: false,
                  stage: 'health',
                  error: msg('srv.dns.healthFailed', 'DNS resolution check failed after applying settings'),
                  checks: dnsRes && Array.isArray(dnsRes.results) ? dnsRes.results : [],
                  rollback: rb
                });
              });
            }
            setCriticalError(null);
            settle({
              ok: true,
              mode: targetMode,
              state: after.state,
              checks: dnsRes && Array.isArray(dnsRes.results) ? dnsRes.results : []
            });
          });
        });
      });
    });
  });
}

function setCustomDns(input, cb) {
  var v = validateDnsServers(input);
  if (!v.ok) return cb({ ok: false, stage: 'validate', code: 'invalid_address', error: v.error });

  // Preflight: verify every proposed server answers a real DNS query before modifying TV state.
  probeDnsServers(v.servers, function (probe) {
    if (!probe || !probe.ok) {
      return cb({
        ok: false,
        stage: 'preflight',
        code: probe && probe.code ? probe.code : 'unreachable',
        error: msg('srv.dns.preflightFailed', 'proposed DNS server did not answer a DNS query'),
        details: probe && probe.error ? probe.error : null,
        checks: probe && Array.isArray(probe.results) ? probe.results : []
      });
    }
    runDnsTransaction('custom', 'custom', v.servers, cb);
  });
}

function restoreAutomaticDns(cb) {
  runDnsTransaction('automatic', 'automatic', [], cb);
}

module.exports = {
  init: init,
  resetLearned: resetLearned,
  getStatus: readDnsState,
  setCustomDns: setCustomDns,
  restoreAutomaticDns: restoreAutomaticDns,
  dismissCriticalError: dismissCriticalError,
  validateDnsServers: validateDnsServers,
  buildDnsQueryPacket: buildDnsQueryPacket,
  parseDnsResponse: parseDnsResponse,
  parseConnmanServices: parseConnmanServices,
  parseDbusSendServices: parseDbusSendServices,
  parseResolvConf: parseResolvConf,
  isLinkLocalIpv6: isLinkLocalIpv6,
  sameIpAddress: sameIpAddress,
  DNS_PRESETS: DNS_PRESETS
};
