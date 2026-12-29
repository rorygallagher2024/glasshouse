'use strict';
/*
 * lib/network.js - Transactional whole-TV DNS configuration.
 *
 * Strict ES5: runs on Node 0.12 (webOS 4) and older without Promises, Set, URL,
 * or dns.promises. Uses busctl or dbus-send (ConnMan 1.12 on webOS 4.5 lacks
 * busctl) for ConnMan D-Bus, and luna-send (privileged root role, never
 * anonymous palmbus) for status reads and fallback only.
 *
 * Separate from per-app DNS and DoH (lib/appdns.js, lib/doh.js).
 */
var dgram = require('dgram');
var dgramMod = dgram;
var fs = require('fs');
var net = require('net');
var path = require('path');
var childProcess = require('child_process');
var util = require('./util');
var allocBuffer = util.allocBuffer;
var writeJsonAtomic = util.writeJsonAtomic;
var unlinkQuiet = util.unlinkQuiet;
var msg = require('./say').msg;

var MAX_DNS_SERVERS = 3;
var DNS_PORT = 53;
var BUSCTL_PATH = '/usr/bin/busctl';
var DBUS_SEND_PATHS = ['/usr/bin/dbus-send', '/bin/dbus-send'];
var CONNMANCTL_PATHS = ['/usr/bin/connmanctl', '/bin/connmanctl'];
var HIGH_LATENCY_MS = 250;
var BUSCTL_TIMEOUT_MS = 4000;
var BUS_SOCKETS = ['/run/dbus/system_bus_socket', '/var/run/dbus/system_bus_socket'];
var DEFAULT_INTERNET_TARGETS = [
  { host: '1.1.1.1', port: 443 },
  { host: '8.8.8.8', port: 443 },
  { host: '9.9.9.9', port: 443 }
];
var DEFAULT_PROBE_HOST = 'example.com';
var DEFAULT_PROBE_TIMEOUT_MS = 2000;
var DEFAULT_PROBE_RETRIES = 1;
var DEFAULT_TX_TIMEOUT_MS = 15000;
var PRESET_CLOUDFLARE_DNS = ['1.1.1.1', '1.0.0.1'];

var lunaFn = null;
var execFileFn = childProcess.execFile;
var existsFn = fs.existsSync;
var statFn = fs.statSync;
var probeFn = null;
var internetProbeFn = null;
var internetTargets = DEFAULT_INTERNET_TARGETS;
var readFileFn = fs.readFileSync;
var resolvPath = '/etc/resolv.conf';
var nowFn = Date.now;
var setTimerFn = setTimeout;
var clearTimerFn = clearTimeout;
var probeHost = DEFAULT_PROBE_HOST;
var probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS;
var probeRetries = DEFAULT_PROBE_RETRIES;
var txTimeoutMs = DEFAULT_TX_TIMEOUT_MS;
var busctlAvailable = null;
var dbusSendAvailable = null;
var dbusSendPath = null;
var dbusSendWriteVerified = false;
var connmanctlAvailable = null;

// Learned service namespaces & method casing across webOS 2-11.
var cmService = 'com.webos.service.connectionmanager';
var cmStatusMethod = 'getStatus';
var learnedSetDns = null;            // 'supported' | 'unsupported' | null
var learnedConnmanCustom = null;     // 'supported' | 'unsupported' | null
var learnedConnmanAuto = null;       // 'supported' | 'unsupported' | null
var connmanReachable = false;
var connmanLastError = null;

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

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  execFileFn = opts.execFile || childProcess.execFile;
  existsFn = opts.existsSync || fs.existsSync;
  statFn = opts.statSync || fs.statSync;
  probeFn = typeof opts.probeDns === 'function' ? opts.probeDns : null;
  dgramMod = opts.dgram || dgram;
  internetProbeFn = typeof opts.probeInternet === 'function' ? opts.probeInternet : null;
  internetTargets = Array.isArray(opts.internetTargets) && opts.internetTargets.length
    ? opts.internetTargets
    : DEFAULT_INTERNET_TARGETS;
  readFileFn = typeof opts.readFileSync === 'function' ? opts.readFileSync : fs.readFileSync;
  resolvPath = typeof opts.resolvPath === 'string' && opts.resolvPath ? opts.resolvPath : '/etc/resolv.conf';
  nowFn = opts.now || Date.now;
  setTimerFn = opts.setTimeout || setTimeout;
  clearTimerFn = opts.clearTimeout || clearTimeout;
  probeHost = typeof opts.probeHost === 'string' && opts.probeHost.trim() ? opts.probeHost.trim() : DEFAULT_PROBE_HOST;
  probeTimeoutMs = typeof opts.probeTimeoutMs === 'number' && opts.probeTimeoutMs > 0 ? opts.probeTimeoutMs : DEFAULT_PROBE_TIMEOUT_MS;
  probeRetries = typeof opts.probeRetries === 'number' && opts.probeRetries >= 0 ? opts.probeRetries : DEFAULT_PROBE_RETRIES;
  txTimeoutMs = typeof opts.txTimeoutMs === 'number' && opts.txTimeoutMs > 0 ? opts.txTimeoutMs : DEFAULT_TX_TIMEOUT_MS;
  busctlAvailable = typeof opts.hasBusctl === 'boolean' ? opts.hasBusctl : null;
  dbusSendAvailable = typeof opts.hasDbusSend === 'boolean' ? opts.hasDbusSend : null;
  dbusSendPath = typeof opts.dbusSendPath === 'string' && opts.dbusSendPath ? opts.dbusSendPath : null;
  dbusSendWriteVerified = opts.dbusSendWriteVerified === true;
  connmanctlAvailable = typeof opts.hasConnmanctl === 'boolean' ? opts.hasConnmanctl : null;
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
  learnedSetDns = null;
  learnedConnmanCustom = null;
  learnedConnmanAuto = null;
  connmanReachable = false;
  connmanLastError = null;
}

function resetLearned() {
  cmService = 'com.webos.service.connectionmanager';
  cmStatusMethod = 'getStatus';
  busctlAvailable = null;
  dbusSendAvailable = null;
  dbusSendPath = null;
  dbusSendWriteVerified = false;
  learnedSetDns = null;
  learnedConnmanCustom = null;
  learnedConnmanAuto = null;
  connmanReachable = false;
  connmanLastError = null;
  // Intentionally do NOT clear criticalError: re-probing services does not resolve a failed rollback.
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

function hasConnmanctl() {
  if (connmanctlAvailable !== null) return connmanctlAvailable;
  for (var i = 0; i < CONNMANCTL_PATHS.length; i++) {
    try {
      if (existsFn(CONNMANCTL_PATHS[i])) {
        connmanctlAvailable = true;
        return true;
      }
    } catch (e) {}
  }
  connmanctlAvailable = false;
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

function isLoopbackOrMulticast(s) {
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
    if (!isValidDnsAddress(item) || isLoopbackOrMulticast(item)) {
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

function sameServerList(a, b) {
  var listA = Array.isArray(a) ? a : [];
  var listB = Array.isArray(b) ? b : [];
  if (listA.length !== listB.length) return false;
  for (var i = 0; i < listA.length; i++) {
    if (String(listA[i]).toLowerCase() !== String(listB[i]).toLowerCase()) return false;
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

// Parse `dbus-send --system --print-reply --dest=net.connman / net.connman.Manager.GetServices` output (ES5).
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
    connmanLastError = 'no ConnMan D-Bus transport (busctl/dbus-send unavailable)';
    return cb(null);
  }
  if (transport === 'busctl') {
    return execBusctl(['--json=short', 'call', 'net.connman', '/', 'net.connman.Manager', 'GetServices'], function (err, stdout) {
      if (err || !stdout) {
        connmanReachable = false;
        connmanLastError = (err && err.message) || 'ConnMan unavailable';
        return cb(null);
      }
      var parsed = parseConnmanServices(stdout);
      if (parsed === null) {
        connmanReachable = false;
        connmanLastError = 'malformed ConnMan response';
        return cb(null);
      }
      connmanReachable = true;
      connmanLastError = null;
      cb(parsed);
    });
  }
  execDbusSend(['--dest=net.connman', '/', 'net.connman.Manager.GetServices'], function (err, stdout) {
    if (err || !stdout) {
      connmanReachable = false;
      connmanLastError = (err && err.message) || 'ConnMan unavailable';
      return cb(null);
    }
    var parsed = parseDbusSendServices(stdout);
    if (parsed === null) {
      connmanReachable = false;
      connmanLastError = 'malformed ConnMan dbus-send response';
      return cb(null);
    }
    connmanReachable = true;
    connmanLastError = null;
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
    method: typeof block.method === 'string' ? block.method : null,
    dns: extractLunaDns(block)
  };
}

function findMatchingConnmanService(cmServices, active) {
  if (!Array.isArray(cmServices) || !cmServices.length) return null;
  var i;
  if (active) {
    for (i = 0; i < cmServices.length; i++) {
      var s = cmServices[i];
      if (active.type === 'wifi' && active.ssid && s.type === 'wifi' && s.ssid === active.ssid) return s;
      if (active.interfaceName && s.interfaceName === active.interfaceName) return s;
      if (active.type === 'wired' && s.type === 'ethernet' && s.connected) return s;
    }
    // Fail closed: do not fall back to an unrelated service when Luna names an active interface.
    return null;
  }
  for (i = 0; i < cmServices.length; i++) {
    if (cmServices[i].connected && (cmServices[i].type === 'ethernet' || cmServices[i].type === 'wifi')) {
      return cmServices[i];
    }
  }
  return null;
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
        presets: { cloudflare: PRESET_CLOUDFLARE_DNS.slice(0) },
        busy: !!activeTx,
        criticalError: criticalError
      });
    });
  });
}

function capStatus(learned, available, reason) {
  if (!available) return { status: 'unavailable', reason: reason };
  if (learned === 'supported') return { status: 'supported', reason: null };
  if (learned === 'unsupported') return { status: 'unsupported', reason: reason };
  return { status: 'unknown', reason: 'not verified on this TV yet' };
}

function buildCapabilities(cmReply, cm) {
  var transport = getConnmanTransport();
  var bus = transport !== 'none' && connmanReachable && !!cm && isSafeServicePath(cm.path);
  var readOk = !!(cm || (cmReply && cmReply.returnValue !== false));
  var customCap;
  var autoCap;
  if (!bus) {
    customCap = { status: 'unavailable', reason: 'requires ConnMan D-Bus (busctl or dbus-send) to verify DNS mode safely' };
    autoCap = { status: 'unavailable', reason: 'requires ConnMan D-Bus (busctl or dbus-send) to restore automatic DNS safely' };
  } else if (transport === 'dbus-send' && !dbusSendWriteVerified) {
    // Do not claim write or empty-array restore support until dbus-send encoding is verified on this TV.
    customCap = { status: 'unknown', reason: 'dbus-send variant:array:string write encoding is unverified on this TV' };
    autoCap = { status: 'unknown', reason: 'dbus-send empty-array / ClearProperty automatic DNS restore is unverified on this TV' };
  } else {
    customCap = capStatus(learnedConnmanCustom, true, 'ConnMan rejected DNS configuration');
    autoCap = capStatus(learnedConnmanAuto, true, 'ConnMan rejected automatic DNS reset');
  }
  return {
    read: { status: readOk ? 'supported' : 'unavailable', reason: readOk ? null : 'network status unavailable' },
    customDns: customCap,
    automaticDns: autoCap,
    connman: bus,
    transport: transport,
    transports: {
      busctl: hasBusctl(),
      dbusSend: hasDbusSend(),
      connmanctl: hasConnmanctl()
    },
    cmService: cmService
  };
}

// Build a minimal RFC 1035 UDP DNS A query packet (strict ES5, Node 0.12 compatible).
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

function stripZoneId(addr) {
  var s = String(addr || '').trim();
  var pct = s.indexOf('%');
  return pct !== -1 ? s.slice(0, pct) : s;
}

function isSafeInterfaceName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9._-]{1,32}$/.test(name);
}

// Parse an IPv6 address (without zone ID) into 8 16-bit hextets (strict ES5).
function parseIpv6Hextets(raw) {
  var s = stripZoneId(raw).toLowerCase();
  if (!s || net.isIP(s) !== 6) return null;
  // Convert trailing dotted-quad IPv4-mapped suffix into two hex hextets.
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

// RFC 4291 fe80::/10 link-local IPv6 check (first 10 bits equal 1111111010 -> 0xfe80..0xfebf).
function isLinkLocalIpv6(addr) {
  var h = parseIpv6Hextets(addr);
  if (!h) return false;
  return (h[0] & 0xffc0) === 0xfe80;
}

function sameIpAddress(a, b) {
  var sa = stripZoneId(a).replace(/^::ffff:/i, '').toLowerCase();
  var sb = stripZoneId(b).replace(/^::ffff:/i, '').toLowerCase();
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

function querySingleDnsServer(server, host, timeoutMs, retriesLeft, ifaceName, cb) {
  if (typeof ifaceName === 'function') {
    cb = ifaceName;
    ifaceName = null;
  }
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
  var isLinkLocal = family === 6 && isLinkLocalIpv6(server);
  var sendTarget = server;
  if (isLinkLocal) {
    if (!isSafeInterfaceName(ifaceName)) {
      return cb({ ok: false, code: 'unsupported', latencyMs: 0, error: 'link-local IPv6 DNS probe requires interface scope' });
    }
    sendTarget = server + '%' + ifaceName;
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
    if (!timed.ok && timed.code !== 'unsupported' && retriesLeft > 0) {
      return querySingleDnsServer(server, host, timeoutMs, retriesLeft - 1, ifaceName, cb);
    }
    cb(timed);
  }

  function isScopeUnsupportedErr(err) {
    return isLinkLocal && err && (err.code === 'EINVAL' || err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT');
  }

  try {
    socket = dgramMod.createSocket(family === 6 ? 'udp6' : 'udp4');
  } catch (e) {
    return finish({ ok: false, code: isLinkLocal ? 'unsupported' : 'unreachable', error: 'DNS socket unavailable' });
  }

  timer = setTimerFn(function () {
    finish({ ok: false, code: 'timeout', error: 'DNS query timed out' });
  }, timeoutMs);

  socket.on('error', function (err) {
    if (isScopeUnsupportedErr(err)) {
      return finish({ ok: false, code: 'unsupported', error: 'scoped link-local IPv6 DNS probe unsupported' });
    }
    finish({ ok: false, code: 'unreachable', error: 'DNS server unreachable' });
  });

  socket.on('message', function (reply, rinfo) {
    if (rinfo && typeof rinfo.address === 'string') {
      if (!sameIpAddress(rinfo.address, server)) return; // ignore spoofed or unrelated UDP replies
    }
    finish(parseDnsResponse(reply, txId));
  });

  try {
    socket.send(packet, 0, packet.length, DNS_PORT, sendTarget, function (err) {
      if (err) {
        if (isScopeUnsupportedErr(err)) {
          return finish({ ok: false, code: 'unsupported', error: 'scoped link-local IPv6 DNS probe unsupported' });
        }
        finish({ ok: false, code: 'unreachable', error: 'DNS server unreachable' });
      }
    });
  } catch (e) {
    finish({ ok: false, code: isScopeUnsupportedErr(e) ? 'unsupported' : 'unreachable', error: 'DNS server unreachable' });
  }
}

function probeDnsServers(servers, ifaceName, cb) {
  if (typeof ifaceName === 'function') {
    cb = ifaceName;
    ifaceName = null;
  }
  if (!Array.isArray(servers) || !servers.length) {
    return cb({ ok: false, code: 'no_servers', error: msg('srv.dns.noServersToProbe', 'no DNS servers available to verify'), results: [] });
  }
  var idx = 0;
  var failures = [];
  var unsupportedCount = 0;
  var results = [];
  function next() {
    if (idx >= servers.length) {
      if (failures.length) {
        return cb({ ok: false, code: results[results.length - 1].code || 'unreachable', error: failures.join('; '), failures: failures, unsupportedCount: unsupportedCount, results: results });
      }
      return cb({ ok: true, incomplete: unsupportedCount > 0, unsupportedCount: unsupportedCount, checked: servers.slice(0), results: results });
    }
    var srv = servers[idx++];
    querySingleDnsServer(srv, probeHost, probeTimeoutMs, probeRetries, ifaceName, function (r) {
      var isUnsupported = !!(r && !r.ok && r.code === 'unsupported');
      var entry = {
        server: srv,
        ok: !!(r && r.ok),
        latencyMs: r && typeof r.latencyMs === 'number' ? r.latencyMs : null,
        highLatency: !!(r && r.ok && typeof r.latencyMs === 'number' && r.latencyMs >= HIGH_LATENCY_MS),
        code: r && r.code ? r.code : (r && r.ok ? 'ok' : 'unreachable'),
        error: r && !r.ok ? (r.error || 'query failed') : null
      };
      results.push(entry);
      if (isUnsupported) unsupportedCount++;
      else if (!entry.ok) failures.push(srv + ': ' + entry.error);
      next();
    });
  }
  next();
}

// Verify at least one effective server answers (for automatic DNS health check).
function verifyAnyDnsAnswers(servers, ifaceName, cb) {
  if (typeof ifaceName === 'function') {
    cb = ifaceName;
    ifaceName = null;
  }
  if (!Array.isArray(servers) || !servers.length) {
    return cb({ ok: false, code: 'no_servers', error: msg('srv.dns.noServersToProbe', 'no DNS servers available to verify'), results: [] });
  }
  var idx = 0;
  var lastErr = 'query failed';
  var lastCode = 'unreachable';
  var unsupportedCount = 0;
  var failCount = 0;
  var results = [];
  function next() {
    if (idx >= servers.length) {
      if (failCount === 0 && unsupportedCount > 0) {
        return cb({ ok: true, incomplete: true, unsupportedCount: unsupportedCount, results: results });
      }
      return cb({ ok: false, code: lastCode, error: lastErr, results: results });
    }
    var srv = servers[idx++];
    querySingleDnsServer(srv, probeHost, probeTimeoutMs, probeRetries, ifaceName, function (r) {
      var isUnsupported = !!(r && !r.ok && r.code === 'unsupported');
      var entry = {
        server: srv,
        ok: !!(r && r.ok),
        latencyMs: r && typeof r.latencyMs === 'number' ? r.latencyMs : null,
        code: r && r.code ? r.code : (r && r.ok ? 'ok' : 'unreachable'),
        error: r && !r.ok ? (r.error || 'query failed') : null
      };
      results.push(entry);
      if (entry.ok) return cb({ ok: true, server: srv, latencyMs: entry.latencyMs, results: results });
      if (isUnsupported) unsupportedCount++;
      else failCount++;
      lastErr = entry.error || 'query failed';
      lastCode = entry.code || 'unreachable';
      next();
    });
  }
  next();
}

function applyDnsRaw(targetState, mode, servers, cb) {
  var list = mode === 'automatic' ? [] : servers.slice(0, MAX_DNS_SERVERS);
  var transport = getConnmanTransport();
  if (transport !== 'none' && connmanReachable && targetState.servicePath && isSafeServicePath(targetState.servicePath)) {
    if (transport === 'dbus-send' && !dbusSendWriteVerified) {
      return cb({
        ok: false,
        method: 'dbus-send',
        code: 'unverified_transport',
        error: msg('srv.dns.dbusSendUnverified', 'dbus-send DNS write encoding has not been verified on this TV')
      });
    }
    inFlightWrites++;
    var onDone = function (err) {
      inFlightWrites = Math.max(0, inFlightWrites - 1);
      if (err) {
        if (isPermissionDenied(err.message)) {
          if (mode === 'automatic') learnedConnmanAuto = 'unsupported';
          else learnedConnmanCustom = 'unsupported';
        }
        if (mode === 'automatic') {
          return cb({ ok: false, method: transport, error: 'ConnMan rejected automatic DNS reset' });
        }
        return cb({ ok: false, method: transport, error: 'ConnMan rejected DNS update' });
      }
      if (mode === 'automatic') learnedConnmanAuto = 'supported';
      else learnedConnmanCustom = 'supported';
      cb({ ok: true, method: transport });
    };
    if (transport === 'busctl') {
      var busctlArgs = ['call', 'net.connman', targetState.servicePath, 'net.connman.Service', 'SetProperty', 'sv', 'Nameservers.Configuration', 'as', String(list.length)].concat(list);
      return execBusctl(busctlArgs, onDone);
    }
    // Every address in `list` was already validated by isValidDnsAddress() (no commas or spaces).
    var dbusArgs = [
      '--dest=net.connman',
      targetState.servicePath,
      'net.connman.Service.SetProperty',
      'string:Nameservers.Configuration',
      'variant:array:string:' + list.join(',')
    ];
    return execDbusSend(dbusArgs, onDone);
  }

  // Automatic DNS cannot be assumed safe through Luna setdns: { dns: [] }.
  if (mode === 'automatic') {
    return cb({ ok: false, method: 'none', error: msg('srv.dns.autoUnsupported', 'automatic DNS restore requires ConnMan D-Bus on this TV') });
  }

  var payload = { dns: list };
  if (targetState.ssid) payload.ssid = targetState.ssid;
  if (targetState.interfaceName) payload.interfaceName = targetState.interfaceName;
  inFlightWrites++;
  callCm('setdns', payload, function (reply) {
    inFlightWrites = Math.max(0, inFlightWrites - 1);
    if (!reply || reply.returnValue === false) {
      var errTxt = reply && reply.errorText ? String(reply.errorText) : '';
      if (isServiceMissing(reply) || isUnknownMethod(reply) || isPermissionDenied(errTxt)) {
        learnedSetDns = 'unsupported';
      }
      return cb({ ok: false, method: 'luna', error: msg('srv.dns.applyFailed', 'DNS service rejected the configuration') });
    }
    learnedSetDns = 'supported';
    cb({ ok: true, method: 'luna' });
  });
}

function configMatches(actualState, mode, servers) {
  if (!actualState) return false;
  // Require ConnMan-verified configuration mode; never treat effective DNS alone as proof of mode.
  if (actualState.source !== 'connman') return false;
  if (mode === 'automatic') {
    return actualState.mode === 'automatic' && actualState.configuredServers.length === 0;
  }
  return actualState.mode === 'custom' && sameServerList(actualState.configuredServers, servers);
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
      error: msg('srv.dns.cannotRollback', 'original DNS state was unknown and could not be restored automatically')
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
        error: applyRes.error || msg('srv.dns.rollbackWriteFailed', 'failed to restore previous DNS configuration')
      });
    }
    readDnsState(function (after) {
      var cfgOk = !!(after && after.ok && configMatches(after.state, rbMode, rbServers));
      var probeList = rbMode === 'custom' ? rbServers : ((after && after.state && after.state.servers) || []);
      verifyAnyDnsAnswers(probeList, function (dnsRes) {
        var dnsOk = !!(dnsRes && dnsRes.ok);
        cb({
          attempted: true,
          ok: cfgOk && dnsOk,
          configVerified: cfgOk,
          dnsVerified: dnsOk,
          error: !cfgOk ? msg('srv.dns.rollbackVerifyFailed', 'restored DNS configuration did not match original state')
            : (!dnsOk ? msg('srv.dns.rollbackDnsFailed', 'original DNS restored, but DNS resolution check failed') : null)
        });
      });
    });
  });
}

function runDnsTransaction(op, targetMode, targetServers, cb) {
  beginTransaction(op, function (busyErr, tx) {
    if (busyErr) return cb(busyErr);
    var finished = false;

    function settle(result) {
      if (finished) return;
      finished = true;
      endTransaction(tx);
      cb(result);
    }

    tx.timer = setTimerFn(function () {
      if (finished) return;
      tx.timedOut = true;
      var timeoutMsg = msg('srv.dns.timeout', 'DNS transaction timed out before completion');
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
          error: msg('srv.dns.noConnection', 'no active network connection available for DNS configuration')
        });
      }
      var original = snap.state;
      if (original.mode === 'unknown') {
        return settle({
          ok: false,
          stage: 'read',
          error: msg('srv.dns.unknownState', 'current DNS mode cannot be verified safely; refusing to modify DNS')
        });
      }

      tx.applyStarted = true;
      applyDnsRaw(original, targetMode, targetServers, function (applyRes) {
        if (finished) return;
        if (!applyRes.ok) {
          return settle({
            ok: false,
            stage: 'apply',
            error: applyRes.error || msg('srv.dns.applyFailed', 'DNS service rejected the configuration')
          });
        }

        readDnsState(function (after) {
          if (finished) return;
          var cfgOk = !!(after && after.ok && configMatches(after.state, targetMode, targetServers));
          if (!cfgOk) {
            return performRollback(original, function (rb) {
              if (!rb.ok) {
                setCriticalError({ at: nowFn(), message: rb.error, expectedState: original.mode });
              }
              if (finished) return;
              settle({
                ok: false,
                stage: 'verify',
                error: msg('srv.dns.verifyMismatch', 'applied DNS configuration did not match the requested settings'),
                rollback: rb
              });
            });
          }

          var checkList = targetMode === 'custom' ? targetServers : (after.state.servers || []);
          var checkFn = targetMode === 'custom' ? probeDnsServers : verifyAnyDnsAnswers;
          checkFn(checkList, after.state.interfaceName, function (dnsRes) {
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
              checks: dnsRes && Array.isArray(dnsRes.results) ? dnsRes.results : [],
              verified: !dnsRes.incomplete,
              incomplete: !!dnsRes.incomplete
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

  // Preflight: perform an actual DNS query against every proposed server before modifying TV state.
  probeDnsServers(v.servers, function (probe) {
    if (!probe || !probe.ok) {
      return cb({
        ok: false,
        stage: 'preflight',
        code: probe && probe.code ? probe.code : 'unreachable',
        error: msg('srv.dns.preflightFailed', 'proposed DNS server did not answer a valid DNS query'),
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

// Parse nameserver lines from /etc/resolv.conf (strict ES5).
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

function isLoopbackAddress(addr) {
  var s = String(addr || '').trim().toLowerCase();
  return s === '127.0.0.1' || s === '::1' || s.indexOf('127.') === 0;
}

function checkResolverHealth(expectedServers) {
  var content;
  try {
    content = readFileFn(resolvPath, 'utf8');
  } catch (e) {
    return { status: 'unavailable', mode: 'unknown', servers: [], reason: 'resolv.conf unreadable' };
  }
  var servers = parseResolvConf(content);
  if (!servers.length) {
    return { status: 'fail', mode: 'empty', servers: [], reason: 'no nameservers listed in resolv.conf' };
  }
  var hasLoopback = false;
  for (var j = 0; j < servers.length; j++) {
    if (isLoopbackAddress(servers[j])) { hasLoopback = true; break; }
  }
  if (hasLoopback) {
    // ConnMan's built-in DNS proxy listens on 127.0.0.1 (seen on webOS 4.5 / LM57).
    return { status: 'pending_probe', mode: 'proxy', servers: servers, reason: null };
  }
  if (Array.isArray(expectedServers) && expectedServers.length > 0) {
    var matched = 0;
    for (var i = 0; i < expectedServers.length; i++) {
      if (servers.indexOf(String(expectedServers[i]).toLowerCase()) !== -1) matched++;
    }
    if (matched === 0) {
      return { status: 'mismatch', mode: 'direct', servers: servers, reason: 'resolv.conf does not match active DNS servers' };
    }
  }
  return { status: 'ok', mode: 'direct', servers: servers, reason: null };
}

// Multi-target TCP literal-IP reachability hint (no DNS dependency; not proof of full internet).
function checkInternetReachability(cb) {
  if (internetProbeFn) return internetProbeFn(cb);
  var idx = 0;
  var tried = 0;
  var startedAt = nowFn();
  function next() {
    if (idx >= internetTargets.length) {
      return cb({
        status: tried > 0 ? 'fail' : 'unavailable',
        latencyMs: null,
        targetsChecked: tried,
        error: tried > 0 ? 'all external TCP targets unreachable' : 'no internet targets configured'
      });
    }
    var target = internetTargets[idx++];
    var sock = null;
    var settled = false;
    var timer = null;
    tried++;
    function finish(ok) {
      if (settled) return;
      settled = true;
      if (timer) { try { clearTimerFn(timer); } catch (e) {} timer = null; }
      if (sock) { try { sock.destroy(); } catch (e) {} sock = null; }
      if (ok) {
        var elapsed = nowFn() - startedAt;
        return cb({ status: 'ok', latencyMs: elapsed >= 0 ? Math.round(elapsed) : 0, target: target.host + ':' + target.port, targetsChecked: tried, error: null });
      }
      next();
    }
    timer = setTimerFn(function () { finish(false); }, probeTimeoutMs);
    try {
      sock = net.connect({ host: target.host, port: target.port });
      sock.on('connect', function () { finish(true); });
      sock.on('error', function () { finish(false); });
    } catch (e) {
      finish(false);
    }
  }
  next();
}

/*
 * Independent read-only DNS & connectivity health report.
 * Probes local loopback proxy (when /etc/resolv.conf uses 127.0.0.1) separately
 * from upstream DNS servers, and never reports 'healthy' if essential checks
 * are unavailable or untested.
 */
function getHealth(cb) {
  readDnsState(function (snap) {
    if (!snap || !snap.ok || !snap.state) {
      return cb({ ok: false, error: msg('srv.dns.healthReadFailed', 'could not read network status') });
    }
    var st = snap.state;
    var netCheck = {
      status: st.connected ? 'ok' : 'fail',
      connected: !!st.connected,
      interfaceType: st.interfaceType,
      interfaceName: st.interfaceName,
      ssid: st.ssid
    };
    var resolverCheck = checkResolverHealth(st.servers);
    if (!st.connected) {
      return cb({
        ok: true,
        overall: 'offline',
        state: st,
        network: netCheck,
        resolver: resolverCheck,
        internet: { status: 'unavailable', latencyMs: null, error: 'no active connection' },
        dns: { status: 'unavailable', servers: [] }
      });
    }

    function afterResolverProbe(finalResolver) {
      checkInternetReachability(function (inet) {
        var targets = st.configuredServers && st.configuredServers.length ? st.configuredServers : (st.servers || []);
        if (!targets.length) {
          return cb({
            ok: true,
            overall: inet.status === 'fail' ? 'offline' : 'unknown',
            state: st,
            network: netCheck,
            resolver: finalResolver,
            internet: inet,
            dns: { status: 'unavailable', servers: [] }
          });
        }
        probeDnsServers(targets, st.interfaceName, function (probe) {
          var results = probe && Array.isArray(probe.results) ? probe.results : [];
          var okCount = 0;
          var unsupportedCount = 0;
          var failCount = 0;
          var anyHighLatency = false;
          for (var i = 0; i < results.length; i++) {
            if (results[i].ok) {
              okCount++;
              if (results[i].highLatency) anyHighLatency = true;
            } else if (results[i].code === 'unsupported') {
              unsupportedCount++;
            } else {
              failCount++;
            }
          }
          var dnsStatus = failCount > 0
            ? (okCount > 0 ? 'degraded' : 'fail')
            : (unsupportedCount > 0 ? 'incomplete' : (anyHighLatency ? 'degraded' : 'ok'));
          var overall = 'healthy';
          if (inet.status === 'fail' && dnsStatus === 'fail') {
            overall = 'offline';
          } else if (dnsStatus === 'fail' || finalResolver.status === 'fail') {
            overall = 'degraded';
          } else if (dnsStatus === 'degraded' || finalResolver.status === 'mismatch' || inet.status === 'fail') {
            overall = 'degraded';
          } else if (dnsStatus === 'incomplete' || finalResolver.status === 'unavailable' || inet.status === 'unavailable') {
            overall = 'unknown';
          }
          cb({
            ok: true,
            overall: overall,
            state: st,
            network: netCheck,
            resolver: finalResolver,
            internet: inet,
            dns: { status: dnsStatus, servers: results }
          });
        });
      });
    }

    if (resolverCheck.status === 'pending_probe') {
      var loopbackAddr = isLoopbackAddress(resolverCheck.servers[0]) ? resolverCheck.servers[0] : '127.0.0.1';
      return querySingleDnsServer(loopbackAddr, probeHost, probeTimeoutMs, probeRetries, function (lr) {
        afterResolverProbe({
          status: lr && lr.ok ? 'ok' : 'fail',
          mode: 'proxy',
          servers: resolverCheck.servers,
          latencyMs: lr && typeof lr.latencyMs === 'number' ? lr.latencyMs : null,
          code: lr && lr.code ? lr.code : (lr && lr.ok ? 'ok' : 'unreachable'),
          reason: lr && lr.ok ? null : ('local DNS proxy (' + loopbackAddr + ') failed: ' + ((lr && lr.error) || 'no reply'))
        });
      });
    }

    afterResolverProbe(resolverCheck);
  });
}

module.exports = {
  init: init,
  resetLearned: resetLearned,
  getStatus: readDnsState,
  getHealth: getHealth,
  setCustomDns: setCustomDns,
  restoreAutomaticDns: restoreAutomaticDns,
  validateDnsServers: validateDnsServers,
  buildDnsQueryPacket: buildDnsQueryPacket,
  parseDnsResponse: parseDnsResponse,
  parseConnmanServices: parseConnmanServices,
  parseDbusSendServices: parseDbusSendServices,
  parseResolvConf: parseResolvConf,
  isLinkLocalIpv6: isLinkLocalIpv6,
  sameIpAddress: sameIpAddress,
  PRESET_CLOUDFLARE_DNS: PRESET_CLOUDFLARE_DNS
};
