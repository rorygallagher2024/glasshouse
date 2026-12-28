'use strict';
/*
 * lib/network.js - System-level Wi-Fi, IPv4 and DNS management.
 *
 * Strict ES5: runs on Node 0.12 (webOS 4) and older without Promises, Set, URL,
 * or dns.promises. Every write call goes through luna-send (privileged root
 * role, never anonymous palmbus) or busctl for ConnMan D-Bus where available.
 *
 * Safety rules:
 * - Never auto-applies static IP or DNS presets on startup or install.
 * - DHCP is always the safe default.
 * - Wi-Fi passphrases are never logged, cached, saved to disk, or returned.
 * - IPv6 configuration is read-only and never modified.
 * - Existing saved Wi-Fi credentials are never overwritten without explicit
 *   overwriteSaved confirmation.
 * - IPv4 changes snapshot the prior config and arm a confirm-or-rollback timer.
 * - Per-app DNS and DoH (lib/appdns.js, lib/doh.js) are completely separate.
 */
var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var util = require('./util');
var msg = require('./say').msg;

var DEFAULT_ROLLBACK_MS = 30000;
var MAX_DNS_SERVERS = 3;
// Temporary safety lock pending upstream maintainer guidance: prevent switching
// the TV to a different Wi-Fi SSID through Glasshouse Network Manager.
var WIFI_SWITCHING_LOCKED = true;
var BUSCTL_PATH = '/usr/bin/busctl';
var BUSCTL_TIMEOUT_MS = 4000;
var BUS_SOCKETS = ['/run/dbus/system_bus_socket', '/var/run/dbus/system_bus_socket'];

var PRESET_CLOUDFLARE_DNS = ['1.1.1.1', '1.0.0.1'];
var PRESET_STATIC_IPV4 = {
  id: 'static_192_168_1_3',
  ip: '192.168.1.3',
  netmask: '255.255.255.0',
  gateway: '192.168.1.1',
  dns: PRESET_CLOUDFLARE_DNS.slice(0)
};

var lunaFn = null;
var execFileFn = childProcess.execFile;
var existsFn = fs.existsSync;
var statFn = fs.statSync;
var nowFn = Date.now;
var setTimerFn = setTimeout;
var clearTimerFn = clearTimeout;
var stateDir = '/var/lib/tvweb';
var backupFile = path.join(stateDir, 'network-backup.json');
var prefsFile = path.join(stateDir, 'network-prefs.json');
var rollbackMs = DEFAULT_ROLLBACK_MS;
var busctlAvailable = null;

// Learned service namespaces & method casing across webOS 2–11.
var cmService = 'com.webos.service.connectionmanager';
var cmStatusMethod = 'getStatus';
var wifiService = 'com.webos.service.wifi';
var wifiListMethod = 'getNetworks';

// Active rollback state when a manual IPv4 change awaits confirmation.
var pendingRollback = null;
// Last automatic rollback failure (non-secret diagnostic), surfaced in getStatus().
var lastRollbackFailure = null;
// Learned per-method capability outcomes: 'supported' | 'unsupported'.
var learnedMethods = {};
var learnedBusctl = {};
var connmanReachable = false;
var connmanLastError = null;

function noteMethodResult(key, reply) {
  if (!reply) return;
  if (reply.returnValue !== false) {
    learnedMethods[key] = 'supported';
    return;
  }
  if (isServiceMissing(reply) || isUnknownMethod(reply) || /denied|permission|not authorized/i.test(String(reply.errorText || ''))) {
    learnedMethods[key] = 'unsupported';
  }
}

function noteBusctlResult(key, err) {
  if (!err) {
    learnedBusctl[key] = 'supported';
    return;
  }
  if (/denied|permission|not authorized|unknown method|no such|invalid|read[- ]?only/i.test(String(err.message || ''))) {
    learnedBusctl[key] = 'unsupported';
  }
}

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  execFileFn = opts.execFile || childProcess.execFile;
  existsFn = opts.existsSync || fs.existsSync;
  statFn = opts.statSync || fs.statSync;
  nowFn = opts.now || Date.now;
  setTimerFn = opts.setTimeout || setTimeout;
  clearTimerFn = opts.clearTimeout || clearTimeout;
  stateDir = opts.stateDir || '/var/lib/tvweb';
  backupFile = path.join(stateDir, 'network-backup.json');
  prefsFile = path.join(stateDir, 'network-prefs.json');
  rollbackMs = typeof opts.rollbackMs === 'number' && opts.rollbackMs > 0 ? opts.rollbackMs : DEFAULT_ROLLBACK_MS;
  busctlAvailable = typeof opts.hasBusctl === 'boolean' ? opts.hasBusctl : null;
  if (opts.cmService) cmService = opts.cmService;
  if (opts.wifiService) wifiService = opts.wifiService;
  if (opts.cmStatusMethod) cmStatusMethod = opts.cmStatusMethod;
  if (opts.wifiListMethod) wifiListMethod = opts.wifiListMethod;
  cancelRollbackTimer();
  pendingRollback = null;
  lastRollbackFailure = null;
  learnedMethods = {};
  learnedBusctl = {};
  connmanReachable = false;
  connmanLastError = null;
}

function resetLearned() {
  cmService = 'com.webos.service.connectionmanager';
  cmStatusMethod = 'getStatus';
  wifiService = 'com.webos.service.wifi';
  wifiListMethod = 'getNetworks';
  busctlAvailable = null;
  lastRollbackFailure = null;
  learnedMethods = {};
  learnedBusctl = {};
  connmanReachable = false;
  connmanLastError = null;
}

function cancelRollbackTimer() {
  if (pendingRollback && pendingRollback.timer) {
    try { clearTimerFn(pendingRollback.timer); } catch (e) {}
    pendingRollback.timer = null;
  }
}

function isServiceMissing(reply) {
  if (!reply || reply.returnValue !== false) return false;
  return /Service does not exist|not (?:be )?listed|LSHUB_NOT_LSTED|no such service/i.test(String(reply.errorText || ''));
}

function isUnknownMethod(reply) {
  if (!reply || reply.returnValue !== false) return false;
  return /Unknown method/i.test(String(reply.errorText || ''));
}

function errorTextOf(reply, fallback) {
  if (reply && typeof reply.errorText === 'string' && reply.errorText.trim()) return reply.errorText.trim();
  if (reply && typeof reply.errorCode !== 'undefined') return 'error ' + String(reply.errorCode);
  return fallback || msg('srv.net.unknownError', 'network request failed');
}

function callLunaRaw(uri, payload, cb) {
  if (!lunaFn) return cb({ returnValue: false, errorText: 'Luna service unavailable' });
  lunaFn(uri, payload || {}, function (reply) {
    cb(reply || null);
  });
}

function callCm(method, payload, cb) {
  var uri = cmService + '/' + method;
  callLunaRaw(uri, payload, function (reply) {
    if (isServiceMissing(reply)) {
      var alt = cmService === 'com.webos.service.connectionmanager'
        ? 'com.palm.connectionmanager'
        : 'com.webos.service.connectionmanager';
      if (alt !== cmService) {
        callLunaRaw(alt + '/' + method, payload, function (reply2) {
          if (reply2 && !isServiceMissing(reply2)) cmService = alt;
          cb(reply2, alt);
        });
        return;
      }
    }
    cb(reply, cmService);
  });
}

function callWifi(method, payload, cb) {
  var uri = wifiService + '/' + method;
  callLunaRaw(uri, payload, function (reply) {
    if (isServiceMissing(reply)) {
      var alt = wifiService === 'com.webos.service.wifi'
        ? 'com.palm.wifi'
        : 'com.webos.service.wifi';
      if (alt !== wifiService) {
        callLunaRaw(alt + '/' + method, payload, function (reply2) {
          if (reply2 && !isServiceMissing(reply2)) wifiService = alt;
          cb(reply2, alt);
        });
        return;
      }
    }
    cb(reply, wifiService);
  });
}

function hasBusctl() {
  if (busctlAvailable !== null) return busctlAvailable;
  try {
    busctlAvailable = !!existsFn(BUSCTL_PATH);
  } catch (e) {
    busctlAvailable = false;
  }
  return busctlAvailable;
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
  var fullArgs = busctlPrefix().concat(args);
  execFileFn(BUSCTL_PATH, fullArgs, { timeout: BUSCTL_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, function (err, stdout, stderr) {
    if (err) {
      var detail = String(stderr || err.message || 'busctl failed').trim();
      return cb(new Error(detail), null);
    }
    cb(null, String(stdout || ''));
  });
}

// Strict IPv4 parsing and subnet math (ES5, unsigned 32-bit via >>> 0).
function parseIPv4(str) {
  if (typeof str !== 'string') return null;
  var s = str.trim();
  var parts = s.split('.');
  if (parts.length !== 4) return null;
  var num = 0;
  for (var i = 0; i < 4; i++) {
    if (!/^\d{1,3}$/.test(parts[i])) return null;
    if (parts[i].length > 1 && parts[i].charAt(0) === '0') return null;
    var octet = parseInt(parts[i], 10);
    if (octet < 0 || octet > 255) return null;
    num = ((num << 8) | octet) >>> 0;
  }
  return num;
}

function isValidIPv4(str) {
  return parseIPv4(str) !== null;
}

function isUsableHostIPv4(str) {
  var n = parseIPv4(str);
  if (n === null) return false;
  var first = (n >>> 24) & 255;
  if (first === 0 || first === 127 || first >= 224) return false;
  return true;
}

function isValidNetmask(str) {
  var n = parseIPv4(str);
  if (n === null || n === 0 || n === 0xffffffff) return false;
  // Valid contiguous mask: inverted mask + 1 must be a power of two.
  var inv = (~n) >>> 0;
  if ((inv & (inv + 1)) !== 0) return false;
  // Reject /31 and /32 for standard TV LAN configs.
  if (inv < 2) return false;
  return true;
}

function validateIPv4Config(input) {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: msg('srv.net.badParams', 'invalid IPv4 settings') };
  }
  var method = String(input.method || '').toLowerCase();
  if (method === 'dhcp') return { ok: true, method: 'dhcp' };
  if (method !== 'manual') {
    return { ok: false, error: msg('srv.net.badMethod', 'IPv4 method must be dhcp or manual') };
  }
  var address = typeof input.address === 'string' ? input.address.trim() : '';
  var netmask = typeof input.netmask === 'string' ? input.netmask.trim() : '';
  var gateway = typeof input.gateway === 'string' ? input.gateway.trim() : '';
  if (!isUsableHostIPv4(address)) {
    return { ok: false, error: msg('srv.net.badIp', 'enter a valid IPv4 address') };
  }
  if (!isValidNetmask(netmask)) {
    return { ok: false, error: msg('srv.net.badNetmask', 'enter a valid subnet mask') };
  }
  if (!isUsableHostIPv4(gateway)) {
    return { ok: false, error: msg('srv.net.badGateway', 'enter a valid gateway address') };
  }
  var ipNum = parseIPv4(address);
  var maskNum = parseIPv4(netmask);
  var gwNum = parseIPv4(gateway);
  var networkNum = (ipNum & maskNum) >>> 0;
  var broadcastNum = (networkNum | ((~maskNum) >>> 0)) >>> 0;
  if (ipNum === networkNum || ipNum === broadcastNum) {
    return { ok: false, error: msg('srv.net.ipIsNetOrBcast', 'IP address cannot be the network or broadcast address') };
  }
  if (gwNum === networkNum || gwNum === broadcastNum) {
    return { ok: false, error: msg('srv.net.gwIsNetOrBcast', 'gateway cannot be the network or broadcast address') };
  }
  if (((gwNum & maskNum) >>> 0) !== networkNum) {
    return { ok: false, error: msg('srv.net.gwOutsideSubnet', 'gateway must be in the same subnet as the IP address') };
  }
  if (gwNum === ipNum) {
    return { ok: false, error: msg('srv.net.gwEqualsIp', 'gateway cannot be the same as the IP address') };
  }
  return { ok: true, method: 'manual', address: address, netmask: netmask, gateway: gateway };
}

function validateDnsList(input) {
  var raw = [];
  if (Array.isArray(input)) {
    raw = input;
  } else if (typeof input === 'string') {
    raw = input.split(/[\s,;]+/);
  } else if (input === null || input === undefined) {
    return { ok: true, dns: [] };
  } else {
    return { ok: false, error: msg('srv.net.badDns', 'enter valid IPv4 DNS addresses') };
  }
  var dns = [];
  for (var i = 0; i < raw.length; i++) {
    var item = typeof raw[i] === 'string' ? raw[i].trim() : '';
    if (!item) continue;
    if (!isValidIPv4(item) || item === '0.0.0.0') {
      return { ok: false, error: msg('srv.net.badDnsAddr', 'not a valid IPv4 DNS address: {address}', { address: item }) };
    }
    if (dns.indexOf(item) === -1) dns.push(item);
  }
  if (dns.length > MAX_DNS_SERVERS) {
    return { ok: false, error: msg('srv.net.tooManyDns', 'at most {n} DNS servers can be set', { n: MAX_DNS_SERVERS }) };
  }
  return { ok: true, dns: dns };
}

function checkSubnetMismatch(current, target) {
  if (!current || !target || target.method !== 'manual') return null;
  if (!isValidIPv4(current.address) || !isValidNetmask(current.netmask)) return null;
  var curNet = (parseIPv4(current.address) & parseIPv4(current.netmask)) >>> 0;
  var tgtNet = (parseIPv4(target.address) & parseIPv4(target.netmask)) >>> 0;
  var curMask = parseIPv4(current.netmask);
  var tgtMask = parseIPv4(target.netmask);
  if (curNet !== tgtNet || curMask !== tgtMask || (current.gateway && current.gateway !== target.gateway)) {
    return {
      currentAddress: current.address,
      currentNetmask: current.netmask,
      currentGateway: current.gateway || null,
      targetAddress: target.address,
      targetNetmask: target.netmask,
      targetGateway: target.gateway
    };
  }
  return null;
}

// Preferences stored on disk (never contains Wi-Fi passphrases).
function readPrefs() {
  var p = util.readJson(prefsFile, null);
  if (!p || typeof p !== 'object') return { wifiReconnectOnBoot: false, lastWifiSsid: null };
  var last = typeof p.lastWifiSsid === 'string' && p.lastWifiSsid && p.lastWifiSsid.length <= 32 ? p.lastWifiSsid : null;
  return { wifiReconnectOnBoot: !!p.wifiReconnectOnBoot, lastWifiSsid: last };
}

function writePrefs(p) {
  var prev = readPrefs();
  var last = p && Object.prototype.hasOwnProperty.call(p, 'lastWifiSsid')
    ? (typeof p.lastWifiSsid === 'string' && p.lastWifiSsid && p.lastWifiSsid.length <= 32 ? p.lastWifiSsid : null)
    : prev.lastWifiSsid;
  util.writeJsonAtomic(prefsFile, {
    wifiReconnectOnBoot: p && Object.prototype.hasOwnProperty.call(p, 'wifiReconnectOnBoot')
      ? !!p.wifiReconnectOnBoot
      : prev.wifiReconnectOnBoot,
    lastWifiSsid: last
  });
}

/*
 * Central management-path safety check.
 * Returns { verified: true } ONLY when an independent Ethernet connection is
 * positively confirmed as connected with a usable IPv4 address (and, when
 * ConnMan is reachable with services, corroborated by a ready/online ethernet
 * service). Missing, intermediate, ambiguous, or contradictory states fail closed.
 */
function evaluateEthernetPath(cmReply, cmServices) {
  if (!cmReply || cmReply.returnValue === false) {
    return { verified: false, reason: 'connection status unavailable' };
  }
  var wired = cmReply.wired && typeof cmReply.wired === 'object' ? cmReply.wired : null;
  if (!wired) {
    return { verified: false, reason: 'no Ethernet status reported' };
  }
  if (wired.state !== 'connected') {
    return { verified: false, reason: 'Ethernet is not connected' };
  }
  if (!isUsableHostIPv4(wired.ipAddress)) {
    return { verified: false, reason: 'Ethernet has no usable IPv4 address' };
  }
  if (hasBusctl() && connmanReachable && Array.isArray(cmServices) && cmServices.length > 0) {
    var ethSvcs = cmServices.filter(function (s) { return s.type === 'ethernet'; });
    if (ethSvcs.length > 0) {
      var anyOnline = ethSvcs.some(function (s) { return s.connected === true; });
      if (!anyOnline) {
        return { verified: false, reason: 'ConnMan reports Ethernet is not online' };
      }
    }
  }
  return { verified: true, reason: null };
}

function checkEthernetManagementPath(cb) {
  getRawCmStatus(function (cmReply) {
    getConnmanServices(function (cmServices) {
      cb(evaluateEthernetPath(cmReply, cmServices), cmReply, cmServices);
    });
  });
}

// Backup snapshot (never contains Wi-Fi passphrases).
function readBackup() {
  var b = util.readJson(backupFile, null);
  return b && typeof b === 'object' ? b : null;
}

function writeBackup(snap) {
  if (!snap || typeof snap !== 'object') return;
  var safe = {
    savedAt: nowFn(),
    iface: snap.iface || null,
    interfaceName: snap.interfaceName || null,
    ssid: snap.ssid || null,
    method: snap.method || 'dhcp',
    address: snap.address || null,
    netmask: snap.netmask || null,
    gateway: snap.gateway || null,
    dns: Array.isArray(snap.dns) ? snap.dns.slice(0, MAX_DNS_SERVERS) : []
  };
  util.writeJsonAtomic(backupFile, safe);
}

function clearBackup() {
  try { fs.unlinkSync(backupFile); } catch (e) {}
}

// Extract DNS array from a webOS connectionmanager interface block.
function extractDns(block) {
  var list = [];
  if (!block || typeof block !== 'object') return list;
  var keys = ['dns1', 'dns2', 'dns3'];
  for (var i = 0; i < keys.length; i++) {
    var v = block[keys[i]];
    if (typeof v === 'string' && v.trim() && isValidIPv4(v.trim()) && list.indexOf(v.trim()) === -1) {
      list.push(v.trim());
    }
  }
  if (Array.isArray(block.dns)) {
    for (var j = 0; j < block.dns.length; j++) {
      var d = block.dns[j];
      if (typeof d === 'string' && d.trim() && isValidIPv4(d.trim()) && list.indexOf(d.trim()) === -1) {
        list.push(d.trim());
      }
    }
  }
  return list;
}

function normalizeStatusReply(cm) {
  cm = cm && typeof cm === 'object' ? cm : {};
  var wifi = cm.wifi && typeof cm.wifi === 'object' ? cm.wifi : null;
  var wired = cm.wired && typeof cm.wired === 'object' ? cm.wired : null;
  var wifiConnected = !!(wifi && (wifi.state === 'connected' || wifi.ipAddress));
  var wiredConnected = !!(wired && (wired.state === 'connected' || wired.ipAddress));
  var activeKind = wifiConnected ? 'wifi' : (wiredConnected ? 'wired' : null);
  var active = activeKind === 'wifi' ? wifi : (activeKind === 'wired' ? wired : null);
  var ipv6 = null;
  if (active && active.ipv6 && typeof active.ipv6 === 'object') {
    ipv6 = {
      method: active.ipv6.method || null,
      address: active.ipv6.ipAddress || active.ipv6.address || null,
      prefixLength: typeof active.ipv6.prefixLength === 'number' ? active.ipv6.prefixLength : null,
      gateway: active.ipv6.gateway || null
    };
  }
  return {
    internet: typeof cm.isInternetConnectionAvailable === 'boolean' ? cm.isInternetConnectionAvailable : null,
    httpInternet: typeof cm.isInternetHttpConnectionAvailable === 'boolean' ? cm.isInternetHttpConnectionAvailable : null,
    active: activeKind ? {
      type: activeKind,
      interfaceName: active.interfaceName || null,
      state: active.state || (active.ipAddress ? 'connected' : 'disconnected'),
      method: active.method || 'dhcp',
      address: active.ipAddress || null,
      netmask: active.netmask || null,
      gateway: active.gateway || null,
      dns: extractDns(active),
      ssid: activeKind === 'wifi' ? (active.ssid || null) : null,
      ipv6: ipv6
    } : null,
    wifi: wifi ? {
      state: wifi.state || 'disconnected',
      ssid: wifi.ssid || null,
      interfaceName: wifi.interfaceName || null,
      method: wifi.method || 'dhcp',
      address: wifi.ipAddress || null,
      netmask: wifi.netmask || null,
      gateway: wifi.gateway || null,
      dns: extractDns(wifi),
      ipv6: activeKind === 'wifi' ? ipv6 : null
    } : null,
    wired: wired ? {
      state: wired.state || 'disconnected',
      interfaceName: wired.interfaceName || null,
      method: wired.method || 'dhcp',
      address: wired.ipAddress || null,
      netmask: wired.netmask || null,
      gateway: wired.gateway || null,
      dns: extractDns(wired)
    } : null
  };
}

function getRawCmStatus(cb) {
  callCm(cmStatusMethod, {}, function (reply) {
    if (cmStatusMethod === 'getStatus' && isUnknownMethod(reply)) {
      cmStatusMethod = 'getstatus';
      callCm(cmStatusMethod, {}, function (reply2) {
        cb(reply2);
      });
      return;
    }
    cb(reply);
  });
}

// Classify a ConnMan string-array property without collapsing absent vs empty vs filtered-only.
function classifyNameserverProp(props, key) {
  if (!Object.prototype.hasOwnProperty.call(props, key) || !props[key] || !Array.isArray(props[key].data)) {
    return { present: false, empty: false, filteredOnly: false, servers: [] };
  }
  var raw = props[key].data;
  if (raw.length === 0) {
    return { present: true, empty: true, filteredOnly: false, servers: [] };
  }
  var valid = [];
  for (var i = 0; i < raw.length; i++) {
    if (typeof raw[i] === 'string' && isValidIPv4(raw[i].trim()) && valid.indexOf(raw[i].trim()) === -1) {
      valid.push(raw[i].trim());
    }
  }
  return {
    present: true,
    empty: false,
    filteredOnly: valid.length === 0,
    servers: valid
  };
}

// Parse ConnMan GetServices JSON (never expose raw entries or credentials).
function parseConnmanServices(raw) {
  var rows;
  try {
    var parsed = JSON.parse(raw);
    rows = parsed && parsed.data && parsed.data[0];
  } catch (e) {
    return [];
  }
  if (!Array.isArray(rows)) return [];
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
    var strength = props.Strength && typeof props.Strength.data === 'number' ? props.Strength.data : null;
    var favorite = !!(props.Favorite && props.Favorite.data);
    var autoConnect = props.AutoConnect && typeof props.AutoConnect.data === 'boolean' ? props.AutoConnect.data : null;
    var securityList = props.Security && Array.isArray(props.Security.data) ? props.Security.data : [];
    var eth = props.Ethernet && props.Ethernet.data;
    var ifaceName = eth && eth.Interface && typeof eth.Interface.data === 'string' ? eth.Interface.data : null;
    var nsInfo = classifyNameserverProp(props, 'Nameservers');
    var nsCfgInfo = classifyNameserverProp(props, 'Nameservers.Configuration');
    out.push({
      path: servicePath,
      type: type || '',
      ssid: type === 'wifi' && typeof name === 'string' ? name : null,
      state: state || '',
      connected: state === 'ready' || state === 'online',
      strength: strength,
      saved: favorite,
      autoConnect: autoConnect,
      security: securityList.length ? String(securityList[0]) : 'none',
      interfaceName: ifaceName,
      nameservers: nsInfo.servers,
      nameserversInfo: nsInfo,
      nameserversConfig: nsCfgInfo.servers,
      nameserversConfigInfo: nsCfgInfo
    });
  }
  return out;
}

function getConnmanServices(cb) {
  if (!hasBusctl()) {
    connmanReachable = false;
    connmanLastError = 'busctl unavailable';
    return cb([]);
  }
  execBusctl(['--json=short', 'call', 'net.connman', '/', 'net.connman.Manager', 'GetServices'], function (err, stdout) {
    if (err || !stdout) {
      connmanReachable = false;
      connmanLastError = (err && err.message) || 'ConnMan GetServices failed';
      return cb([]);
    }
    connmanReachable = true;
    connmanLastError = null;
    cb(parseConnmanServices(stdout));
  });
}

function normalizeSecurity(entry) {
  if (!entry || typeof entry !== 'object') return 'none';
  if (typeof entry.securityType === 'string' && entry.securityType) return entry.securityType.toLowerCase();
  if (Array.isArray(entry.availableSecurityTypes) && entry.availableSecurityTypes.length) {
    return String(entry.availableSecurityTypes[0]).toLowerCase();
  }
  if (entry.security && typeof entry.security === 'string') return entry.security.toLowerCase();
  if (entry.security && typeof entry.security === 'object' && typeof entry.security.securityType === 'string') {
    return entry.security.securityType.toLowerCase();
  }
  return 'none';
}

function normalizeWifiEntry(raw, cmBySsid) {
  if (!raw || typeof raw !== 'object') return null;
  var info = raw.networkInfo && typeof raw.networkInfo === 'object' ? raw.networkInfo : raw;
  var ssid = typeof info.ssid === 'string' ? info.ssid : (typeof info.displayName === 'string' ? info.displayName : '');
  if (!ssid) return null;
  var cm = cmBySsid && cmBySsid[ssid];
  var signal = null;
  if (typeof info.signalStrength === 'number') signal = info.signalStrength;
  else if (typeof info.signalLevel === 'number') signal = info.signalLevel;
  else if (typeof info.signalBars === 'number') signal = info.signalBars * 25;
  else if (cm && typeof cm.strength === 'number') signal = cm.strength;

  var security = normalizeSecurity(info);
  if (security === 'none' && cm && cm.security) security = cm.security;
  var secured = security !== 'none' && security !== 'open' && security !== '';
  var connected = !!(
    info.connectState === 'ipConfigured' ||
    info.connectState === 'associated' ||
    info.connected === true ||
    (cm && cm.connected)
  );
  var saved = !!(info.profileId || info.saved || (cm && cm.saved));
  return {
    ssid: ssid,
    security: secured ? security : 'none',
    secured: secured,
    signal: signal,
    connected: connected,
    saved: saved,
    autoConnect: cm ? cm.autoConnect : null,
    servicePath: cm ? cm.path : null
  };
}

function sortWifiList(list) {
  return list.sort(function (a, b) {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    if (a.saved !== b.saved) return a.saved ? -1 : 1;
    var sa = typeof a.signal === 'number' ? a.signal : -1;
    var sb = typeof b.signal === 'number' ? b.signal : -1;
    if (sa !== sb) return sb - sa;
    return a.ssid.toLowerCase().localeCompare(b.ssid.toLowerCase());
  });
}

function mergeWifiLists(lunaReply, cmServices) {
  var cmBySsid = {};
  var i;
  for (i = 0; i < cmServices.length; i++) {
    if (cmServices[i].type === 'wifi' && cmServices[i].ssid) {
      cmBySsid[cmServices[i].ssid] = cmServices[i];
    }
  }
  var bySsid = {};
  var found = lunaReply && Array.isArray(lunaReply.foundNetworks) ? lunaReply.foundNetworks : [];
  for (i = 0; i < found.length; i++) {
    var entry = normalizeWifiEntry(found[i], cmBySsid);
    if (entry && !bySsid[entry.ssid]) bySsid[entry.ssid] = entry;
  }
  // Include ConnMan Wi-Fi services missed by Luna (or when Luna lacks the list).
  for (i = 0; i < cmServices.length; i++) {
    var s = cmServices[i];
    if (s.type !== 'wifi' || !s.ssid || bySsid[s.ssid]) continue;
    var sec = s.security || 'none';
    bySsid[s.ssid] = {
      ssid: s.ssid,
      security: sec,
      secured: sec !== 'none' && sec !== 'open' && sec !== '',
      signal: s.strength,
      connected: s.connected,
      saved: s.saved,
      autoConnect: s.autoConnect,
      servicePath: s.path
    };
  }
  var list = [];
  for (var k in bySsid) {
    if (Object.prototype.hasOwnProperty.call(bySsid, k)) list.push(bySsid[k]);
  }
  return sortWifiList(list);
}

function capEntry(status, reason) {
  return { status: status, reason: reason || null };
}

function lunaWriteCap(key, label) {
  if (!lunaFn) return capEntry('unavailable', 'Luna service unavailable');
  if (learnedMethods[key] === 'supported') return capEntry('supported', null);
  if (learnedMethods[key] === 'unsupported') return capEntry('unsupported', label + ' is not supported on this firmware');
  return capEntry('unknown', label + ' has not been verified on this TV yet');
}

/*
 * Capability discovery never performs writes. Finding busctl or a D-Bus
 * property does NOT prove the TV authorises executing a write method, so
 * unprobed write capabilities report 'unknown' rather than 'supported'.
 */
function connmanWriteCap(key, label, hasRequiredProp, missingReason, lunaFallbackKey) {
  if (learnedBusctl[key] === 'supported') return capEntry('supported', null);
  if (learnedBusctl[key] === 'unsupported') {
    if (lunaFallbackKey && lunaFn && learnedMethods[lunaFallbackKey] !== 'unsupported') {
      return lunaWriteCap(lunaFallbackKey, label);
    }
    return capEntry('unsupported', label + ' was denied or is unsupported by ConnMan');
  }
  if (!hasBusctl()) {
    return lunaFallbackKey ? lunaWriteCap(lunaFallbackKey, label) : capEntry('unavailable', 'Requires ConnMan busctl on this TV');
  }
  if (!connmanReachable) {
    if (lunaFallbackKey && lunaFn) return lunaWriteCap(lunaFallbackKey, label);
    return capEntry('unavailable', connmanLastError || 'ConnMan service is unavailable');
  }
  if (hasRequiredProp === false) {
    if (lunaFallbackKey && lunaFn) return lunaWriteCap(lunaFallbackKey, label);
    return capEntry('unsupported', missingReason || (label + ' property is missing on this TV'));
  }
  return capEntry('unknown', label + ' is exposed by ConnMan, but write authorisation is not verified');
}

function buildCapabilityReport(cmReply, cmServices) {
  var bus = hasBusctl();
  var statusOk = !!(cmReply && cmReply.returnValue !== false);
  var savedWifiServices = cmServices.filter(function (s) { return s.type === 'wifi' && s.saved; });
  var hasAutoProp = savedWifiServices.length === 0 ? null : savedWifiServices.some(function (s) { return typeof s.autoConnect === 'boolean'; });
  var hasDnsCfgProp = cmServices.length === 0 ? null : cmServices.some(function (s) { return !!(s.nameserversConfigInfo && s.nameserversConfigInfo.present); });
  return {
    status: statusOk ? capEntry('supported', null) : capEntry('unavailable', 'connectionmanager status did not answer'),
    wifiScan: lunaWriteCap('wifiScan', 'Wi-Fi scan'),
    wifiConnect: lunaWriteCap('wifiConnect', 'Wi-Fi connect'),
    wifiDisconnect: connmanWriteCap('wifiDisconnect', 'Wi-Fi disconnect', null, null, 'wifiDisconnect'),
    wifiSaved: (bus && connmanReachable && cmServices.length > 0) ? capEntry('supported', null) : lunaWriteCap('wifiSaved', 'Saved Wi-Fi list'),
    wifiForget: connmanWriteCap('wifiForget', 'Forget Wi-Fi network', null, null, 'wifiForget'),
    autoConnect: connmanWriteCap('autoConnect', 'Auto-connect', hasAutoProp, 'AutoConnect property is missing on saved Wi-Fi services', null),
    dhcp: lunaWriteCap('setipv4', 'DHCP configuration'),
    staticIpv4: lunaWriteCap('setipv4', 'Static IPv4 configuration'),
    dns: lunaWriteCap('setdns', 'DNS configuration'),
    dnsReset: connmanWriteCap('dnsReset', 'DNS reset', hasDnsCfgProp, 'Nameservers.Configuration property is missing on ConnMan services', 'setdns')
  };
}

function buildCapabilities(cmReply, cmServices) {
  var bus = hasBusctl();
  var report = buildCapabilityReport(cmReply, cmServices);
  var statusOk = !!(cmReply && cmReply.returnValue !== false);
  return {
    status: statusOk,
    wifiScan: report.wifiScan.status !== 'unavailable' && report.wifiScan.status !== 'unsupported',
    wifiSaved: report.wifiSaved.status !== 'unavailable' && report.wifiSaved.status !== 'unsupported',
    wifiConnect: report.wifiConnect.status !== 'unavailable' && report.wifiConnect.status !== 'unsupported',
    wifiDisconnect: report.wifiDisconnect.status !== 'unavailable' && report.wifiDisconnect.status !== 'unsupported',
    wifiForget: report.wifiForget.status !== 'unavailable' && report.wifiForget.status !== 'unsupported',
    autoConnect: report.autoConnect.status !== 'unavailable' && report.autoConnect.status !== 'unsupported',
    ipv4: report.dhcp.status !== 'unavailable' && report.dhcp.status !== 'unsupported',
    dns: report.dns.status !== 'unavailable' && report.dns.status !== 'unsupported',
    dnsReset: report.dnsReset.status !== 'unavailable' && report.dnsReset.status !== 'unsupported',
    ipv6Preserved: true,
    busctl: bus,
    connmanReachable: connmanReachable,
    cmService: cmService,
    wifiService: wifiService,
    report: report
  };
}

function pendingRollbackInfo() {
  if (!pendingRollback) return null;
  var remaining = Math.max(0, pendingRollback.expiresAt - nowFn());
  return {
    active: true,
    expiresAt: pendingRollback.expiresAt,
    remainingMs: remaining,
    target: pendingRollback.target
  };
}

function extractSavedFromLuna(reply, cmBySsid) {
  var found = reply && Array.isArray(reply.foundNetworks) ? reply.foundNetworks : [];
  var bySsid = {};
  for (var i = 0; i < found.length; i++) {
    var entry = normalizeWifiEntry(found[i], cmBySsid);
    // Only entries actually marked saved by the TV (never scanned-only APs).
    if (entry && entry.saved && !bySsid[entry.ssid]) {
      bySsid[entry.ssid] = entry;
    }
  }
  var list = [];
  for (var k in bySsid) {
    if (Object.prototype.hasOwnProperty.call(bySsid, k)) list.push(bySsid[k]);
  }
  return sortWifiList(list);
}

function findMatchingConnmanService(cmServices, active) {
  if (!active || !cmServices.length) return null;
  for (var i = 0; i < cmServices.length; i++) {
    var s = cmServices[i];
    if (active.type === 'wifi' && active.ssid && s.type === 'wifi' && s.ssid === active.ssid) return s;
    if (active.interfaceName && s.interfaceName === active.interfaceName) return s;
    if (active.type === 'wired' && s.type === 'ethernet' && s.connected) return s;
  }
  return null;
}

function mergeDnsFromConnman(st, cmServices) {
  var targets = [st.active, st.wifi, st.wired];
  for (var i = 0; i < targets.length; i++) {
    var t = targets[i];
    if (!t) continue;
    if (Array.isArray(t.dns) && t.dns.length > 0) {
      t.dnsSource = 'luna';
      continue;
    }
    var cm = findMatchingConnmanService(cmServices, t);
    if (!cm) {
      t.dns = Array.isArray(t.dns) ? t.dns : [];
      t.dnsSource = 'unavailable';
      continue;
    }
    var ns = cm.nameserversInfo || { present: false, empty: false, filteredOnly: false, servers: [] };
    var cfg = cm.nameserversConfigInfo || { present: false, empty: false, filteredOnly: false, servers: [] };
    if (ns.servers.length > 0) {
      // Effective DNS reported by ConnMan.
      t.dns = ns.servers.slice(0, MAX_DNS_SERVERS);
      t.dnsSource = 'connman';
    } else if (cfg.servers.length > 0) {
      // Configured DNS only (not confirmed effective when Nameservers is absent/empty).
      t.dns = cfg.servers.slice(0, MAX_DNS_SERVERS);
      t.dnsSource = 'connman-configured';
    } else if (ns.filteredOnly || cfg.filteredOnly) {
      t.dns = [];
      t.dnsSource = 'unsupported';
    } else if (ns.present && ns.empty) {
      t.dns = [];
      t.dnsSource = 'empty';
    } else {
      t.dns = [];
      t.dnsSource = 'unavailable';
    }
  }
}

function getStatus(cb) {
  getRawCmStatus(function (cmReply) {
    getConnmanServices(function (cmServices) {
      var st = normalizeStatusReply(cmReply);
      mergeDnsFromConnman(st, cmServices);

      var cmBySsid = {};
      var saved = [];
      for (var i = 0; i < cmServices.length; i++) {
        var s = cmServices[i];
        if (s.type === 'wifi' && s.ssid) cmBySsid[s.ssid] = s;
        if (s.type === 'wifi' && s.ssid && s.saved) {
          saved.push({
            ssid: s.ssid,
            security: s.security || 'none',
            secured: s.security !== 'none' && s.security !== 'open' && s.security !== '',
            connected: s.connected,
            signal: s.strength,
            autoConnect: s.autoConnect,
            servicePath: s.path
          });
        }
      }

      function finish(savedList) {
        sortWifiList(savedList);
        var backup = readBackup();
        var eth = evaluateEthernetPath(cmReply, cmServices);
        var prefs = readPrefs();
        if (st.wifi && st.wifi.state === 'connected' && st.wifi.ssid && prefs.lastWifiSsid !== st.wifi.ssid) {
          prefs.lastWifiSsid = st.wifi.ssid;
          writePrefs({ lastWifiSsid: st.wifi.ssid });
        }
        cb({
          ok: true,
          status: st,
          capabilities: buildCapabilities(cmReply, cmServices),
          savedWifi: savedList,
          prefs: prefs,
          presets: {
            dnsCloudflare: PRESET_CLOUDFLARE_DNS.slice(0),
            staticIpv4: {
              id: PRESET_STATIC_IPV4.id,
              ip: PRESET_STATIC_IPV4.ip,
              netmask: PRESET_STATIC_IPV4.netmask,
              gateway: PRESET_STATIC_IPV4.gateway,
              dns: PRESET_STATIC_IPV4.dns.slice(0)
            }
          },
          pendingRollback: pendingRollbackInfo(),
          lastRollbackFailure: lastRollbackFailure,
          rollbackMs: rollbackMs,
          ethernetVerified: eth.verified,
          ethernetReason: eth.reason,
          wifiSwitchingLocked: WIFI_SWITCHING_LOCKED && !eth.verified,
          disconnectLocked: !eth.verified,
          hasBackup: !!backup
        });
      }

      if (saved.length > 0 || !lunaFn) return finish(saved);

      // Fallback when ConnMan is unavailable or returned no saved Wi-Fi networks.
      callWifi(wifiListMethod, {}, function (reply) {
        if (wifiListMethod === 'getNetworks' && isUnknownMethod(reply)) {
          wifiListMethod = 'getnetworks';
          return callWifi(wifiListMethod, {}, function (reply2) {
            finish(extractSavedFromLuna(reply2, cmBySsid));
          });
        }
        finish(extractSavedFromLuna(reply, cmBySsid));
      });
    });
  });
}

function scanWifi(cb) {
  callWifi('findnetworks', {}, function (reply) {
    noteMethodResult('wifiScan', reply);
    var scanError = null;
    if (!reply || reply.returnValue === false) {
      scanError = errorTextOf(reply, msg('srv.net.scanFailed', 'could not scan for Wi-Fi networks'));
    }
    getConnmanServices(function (cmServices) {
      var networks = mergeWifiLists(reply, cmServices);
      if (scanError && networks.length === 0) {
        return cb({ ok: false, error: scanError, networks: [] });
      }
      cb({ ok: true, networks: networks, warning: scanError });
    });
  });
}

function listWifi(cb) {
  callWifi(wifiListMethod, {}, function (reply) {
    if (wifiListMethod === 'getNetworks' && isUnknownMethod(reply)) {
      wifiListMethod = 'getnetworks';
      return callWifi(wifiListMethod, {}, function (reply2) {
        getConnmanServices(function (cmServices) {
          cb({ ok: true, networks: mergeWifiLists(reply2, cmServices) });
        });
      });
    }
    getConnmanServices(function (cmServices) {
      cb({ ok: true, networks: mergeWifiLists(reply, cmServices) });
    });
  });
}

function findConnmanWifiBySsid(ssid, cb) {
  getConnmanServices(function (services) {
    for (var i = 0; i < services.length; i++) {
      if (services[i].type === 'wifi' && services[i].ssid === ssid) return cb(services[i]);
    }
    cb(null);
  });
}

function isSafeServicePath(p) {
  return typeof p === 'string' && /^\/net\/connman\/service\/[A-Za-z0-9_]+$/.test(p);
}

function connectWifiInternal(opts, cb) {
  opts = opts || {};
  var ssid = typeof opts.ssid === 'string' ? opts.ssid : '';
  if (!ssid || ssid.length > 32) {
    return cb({ ok: false, error: msg('srv.net.badSsid', 'enter a valid Wi-Fi network name') });
  }
  var password = typeof opts.password === 'string' ? opts.password : '';
  var secType = typeof opts.securityType === 'string' ? opts.securityType.toLowerCase().trim() : '';
  var isOpen = secType === 'none' || secType === 'open';
  var hidden = !!opts.hidden;
  var overwriteSaved = !!opts.overwriteSaved;

  if (!isOpen && password) {
    var isHexPsk = /^[0-9a-fA-F]{64}$/.test(password);
    if (!isHexPsk && (password.length < 8 || password.length > 63)) {
      return cb({ ok: false, error: msg('srv.net.badPassword', 'Wi-Fi password must be 8 to 63 characters') });
    }
  }

  findConnmanWifiBySsid(ssid, function (savedSvc) {
    if (savedSvc && savedSvc.saved && password && !overwriteSaved) {
      return cb({
        ok: false,
        needsOverwriteConfirm: true,
        error: msg('srv.net.confirmOverwrite', 'This network is already saved. Confirm to replace its password.')
      });
    }

    var payload = { ssid: ssid };
    if (hidden) payload.wasCreatedWithJoinOther = true;
    if (!isOpen && password) {
      payload.security = {
        securityType: secType && secType !== 'auto' ? secType : 'psk',
        simpleSecurity: { passKey: password }
      };
    }

    // Clear password reference before async callback completes.
    password = '';

    callWifi('connect', payload, function (reply) {
      noteMethodResult('wifiConnect', reply);
      payload.security = null;
      if (!reply || reply.returnValue === false) {
        return cb({
          ok: false,
          error: errorTextOf(reply, msg('srv.net.connectFailed', 'could not connect to Wi-Fi network'))
        });
      }
      // Best-effort: enable native ConnMan AutoConnect for newly configured saved networks.
      if (opts.autoConnect !== false && hasBusctl()) {
        findConnmanWifiBySsid(ssid, function (svc) {
          if (svc && isSafeServicePath(svc.path) && svc.autoConnect === false) {
            execBusctl(['call', 'net.connman', svc.path, 'net.connman.Service', 'SetProperty', 'sv', 'AutoConnect', 'b', 'true'], function () {
              cb({ ok: true, ssid: ssid });
            });
            return;
          }
          cb({ ok: true, ssid: ssid });
        });
        return;
      }
      cb({ ok: true, ssid: ssid });
    });
  });
}

/*
 * Connect to a Wi-Fi network.
 * While WIFI_SWITCHING_LOCKED is enabled, switching to a different SSID (or
 * connecting when Wi-Fi state is disconnected/unknown) is allowed ONLY when
 * an independent Ethernet management path is positively verified.
 */
function connectWifi(opts, cb) {
  opts = opts || {};
  var ssid = typeof opts.ssid === 'string' ? opts.ssid : '';
  if (!ssid || ssid.length > 32) {
    return cb({ ok: false, error: msg('srv.net.badSsid', 'enter a valid Wi-Fi network name') });
  }
  if (!WIFI_SWITCHING_LOCKED) return connectWifiInternal(opts, cb);

  checkEthernetManagementPath(function (eth, cmReply) {
    var st = normalizeStatusReply(cmReply);
    var currentSsid = st.wifi && st.wifi.state === 'connected' && st.wifi.ssid ? st.wifi.ssid : null;
    if (currentSsid && ssid === currentSsid) {
      return connectWifiInternal(opts, cb);
    }
    if (!eth.verified) {
      return cb({
        ok: false,
        switchingLocked: true,
        ethernetVerified: false,
        error: msg('srv.net.switchingLocked', 'Switching to a different Wi-Fi network requires a verified Ethernet connection.')
      });
    }
    connectWifiInternal(opts, cb);
  });
}

/*
 * Validate a client-supplied servicePath / ssid against freshly discovered
 * ConnMan services so a caller cannot target Ethernet, unknown/stale paths,
 * unsaved profiles (when requireSaved is true), or mismatched SSIDs.
 */
function resolveConnmanWifi(opts, requireSaved, cb) {
  var rawPath = typeof opts.servicePath === 'string' && opts.servicePath.trim() ? opts.servicePath.trim() : null;
  var ssid = typeof opts.ssid === 'string' ? opts.ssid : '';
  if (rawPath && !isSafeServicePath(rawPath)) {
    return cb({ ok: false, rejected: true, error: msg('srv.net.badServicePath', 'invalid network service path') });
  }
  if (!hasBusctl()) {
    if (rawPath) {
      return cb({ ok: false, rejected: false, connmanUnavailable: true, error: msg('srv.net.connmanUnavailable', 'ConnMan service is unavailable') });
    }
    return cb({ ok: false, rejected: false, connmanUnavailable: true, error: null });
  }
  getConnmanServices(function (services) {
    if (!connmanReachable) {
      return cb({ ok: false, rejected: false, connmanUnavailable: true, error: connmanLastError || msg('srv.net.connmanUnavailable', 'ConnMan service is unavailable') });
    }
    var svc = null;
    var i;
    if (rawPath) {
      for (i = 0; i < services.length; i++) {
        if (services[i].path === rawPath) { svc = services[i]; break; }
      }
      if (!svc) {
        return cb({ ok: false, rejected: true, error: msg('srv.net.serviceNotFound', 'network service not found') });
      }
      if (svc.type !== 'wifi') {
        return cb({ ok: false, rejected: true, error: msg('srv.net.notWifiService', 'selected service is not a Wi-Fi network') });
      }
      if (ssid && svc.ssid !== ssid) {
        return cb({ ok: false, rejected: true, error: msg('srv.net.ssidMismatch', 'Wi-Fi network name does not match the selected service') });
      }
      if (requireSaved && !svc.saved) {
        return cb({ ok: false, rejected: true, error: msg('srv.net.notSavedWifi', 'selected Wi-Fi network is not saved') });
      }
      return cb({ ok: true, service: svc });
    }
    if (ssid) {
      for (i = 0; i < services.length; i++) {
        if (services[i].type === 'wifi' && services[i].ssid === ssid) { svc = services[i]; break; }
      }
      if (!svc) {
        return cb({ ok: false, rejected: false, connmanUnavailable: false, error: msg('srv.net.wifiNotFound', 'saved Wi-Fi network not found') });
      }
      if (requireSaved && !svc.saved) {
        return cb({ ok: false, rejected: true, error: msg('srv.net.notSavedWifi', 'selected Wi-Fi network is not saved') });
      }
      return cb({ ok: true, service: svc });
    }
    cb({ ok: false, rejected: false, connmanUnavailable: false, error: null });
  });
}

function disconnectWifi(opts, cb) {
  opts = opts || {};
  var rawPath = typeof opts.servicePath === 'string' && opts.servicePath.trim() ? opts.servicePath.trim() : null;
  var ssid = typeof opts.ssid === 'string' ? opts.ssid : '';

  function viaLuna(targetSsid) {
    callWifi('disconnect', targetSsid ? { ssid: targetSsid } : {}, function (reply) {
      noteMethodResult('wifiDisconnect', reply);
      if (!reply || reply.returnValue === false) {
        return cb({
          ok: false,
          error: errorTextOf(reply, msg('srv.net.disconnectFailed', 'could not disconnect Wi-Fi'))
        });
      }
      cb({ ok: true });
    });
  }

  function viaBusctl(svc) {
    execBusctl(['call', 'net.connman', svc.path, 'net.connman.Service', 'Disconnect'], function (err) {
      noteBusctlResult('wifiDisconnect', err);
      if (err) return viaLuna(svc.ssid || ssid);
      cb({ ok: true });
    });
  }

  checkEthernetManagementPath(function (eth) {
    if (!eth.verified) {
      return cb({
        ok: false,
        disconnectLocked: true,
        ethernetVerified: false,
        error: msg('srv.net.disconnectLocked', 'Disconnecting Wi-Fi requires a verified Ethernet connection so remote access is not lost.')
      });
    }
    if (rawPath || (ssid && hasBusctl())) {
      return resolveConnmanWifi(opts, false, function (res) {
        if (res.rejected || rawPath) {
          if (!res.ok || !res.service) return cb({ ok: false, error: res.error || msg('srv.net.serviceNotFound', 'network service not found') });
        }
        if (res.ok && res.service) return viaBusctl(res.service);
        viaLuna(ssid);
      });
    }
    viaLuna(ssid);
  });
}

function reconnectWifi(opts, cb) {
  opts = opts || {};
  var ssid = typeof opts.ssid === 'string' ? opts.ssid : '';
  if (ssid) return connectWifi({ ssid: ssid, securityType: 'auto' }, cb);
  getRawCmStatus(function (cmReply) {
    var st = normalizeStatusReply(cmReply);
    var target = (st.wifi && st.wifi.ssid) || null;
    if (target) return connectWifi({ ssid: target, securityType: 'auto' }, cb);
    getConnmanServices(function (services) {
      for (var i = 0; i < services.length; i++) {
        if (services[i].type === 'wifi' && services[i].saved && services[i].ssid) {
          return connectWifi({ ssid: services[i].ssid, securityType: 'auto' }, cb);
        }
      }
      cb({ ok: false, error: msg('srv.net.noSavedWifi', 'no saved Wi-Fi network found') });
    });
  });
}

function forgetWifi(opts, cb) {
  opts = opts || {};
  var rawPath = typeof opts.servicePath === 'string' && opts.servicePath.trim() ? opts.servicePath.trim() : null;
  var ssid = typeof opts.ssid === 'string' ? opts.ssid : '';
  if (!ssid && !rawPath) {
    return cb({ ok: false, error: msg('srv.net.badSsid', 'enter a valid Wi-Fi network name') });
  }

  function viaLuna(targetSsid) {
    callWifi('deletenetwork', targetSsid ? { ssid: targetSsid } : {}, function (reply) {
      noteMethodResult('wifiForget', reply);
      if (!reply || reply.returnValue === false) {
        return cb({
          ok: false,
          error: errorTextOf(reply, msg('srv.net.forgetFailed', 'could not remove saved Wi-Fi network'))
        });
      }
      cb({ ok: true, ssid: targetSsid || null });
    });
  }

  function viaBusctl(svc) {
    execBusctl(['call', 'net.connman', svc.path, 'net.connman.Service', 'Remove'], function (err) {
      noteBusctlResult('wifiForget', err);
      if (err) return viaLuna(svc.ssid || ssid);
      cb({ ok: true, ssid: svc.ssid || ssid || null });
    });
  }

  if (rawPath || (ssid && hasBusctl())) {
    return resolveConnmanWifi(opts, true, function (res) {
      if (res.rejected || rawPath) {
        if (!res.ok || !res.service) return cb({ ok: false, error: res.error || msg('srv.net.serviceNotFound', 'network service not found') });
      }
      if (res.ok && res.service) return viaBusctl(res.service);
      viaLuna(ssid);
    });
  }
  viaLuna(ssid);
}

function setAutoConnect(opts, cb) {
  opts = opts || {};
  if (typeof opts.wifiReconnectOnBoot === 'boolean' && !opts.ssid && !opts.servicePath) {
    writePrefs({ wifiReconnectOnBoot: opts.wifiReconnectOnBoot });
    return cb({ ok: true, prefs: readPrefs() });
  }
  if (learnedBusctl.autoConnect === 'unsupported') {
    return cb({ ok: false, capability: 'autoConnect', status: 'unsupported', error: msg('srv.net.autoConnectUnsupported', 'automatic connection toggle is not supported on this TV') });
  }
  if (!hasBusctl()) {
    return cb({ ok: false, capability: 'autoConnect', status: 'unavailable', error: msg('srv.net.autoConnectUnsupported', 'automatic connection toggle is not supported on this TV') });
  }
  var enabled = !!opts.enabled;
  var ssid = typeof opts.ssid === 'string' ? opts.ssid : '';

  if (!opts.servicePath && !ssid) {
    return cb({ ok: false, error: msg('srv.net.badSsid', 'enter a valid Wi-Fi network name') });
  }
  resolveConnmanWifi(opts, true, function (res) {
    if (!res.ok || !res.service) {
      return cb({ ok: false, capability: 'autoConnect', error: res.error || msg('srv.net.wifiNotFound', 'saved Wi-Fi network not found') });
    }
    var svc = res.service;
    execBusctl(['call', 'net.connman', svc.path, 'net.connman.Service', 'SetProperty', 'sv', 'AutoConnect', 'b', enabled ? 'true' : 'false'], function (err) {
      noteBusctlResult('autoConnect', err);
      if (err) {
        return cb({ ok: false, capability: 'autoConnect', error: err.message || msg('srv.net.autoConnectFailed', 'could not update automatic connection') });
      }
      if (typeof opts.wifiReconnectOnBoot === 'boolean') {
        writePrefs({ wifiReconnectOnBoot: opts.wifiReconnectOnBoot });
      }
      cb({ ok: true, ssid: svc.ssid || ssid || null, enabled: enabled, prefs: readPrefs() });
    });
  });
}

/*
 * Narrow, private boot-time reconnection helper.
 * Runs only when wifiReconnectOnBoot is enabled and the TV has no active
 * network connection. Reconnects strictly to prefs.lastWifiSsid (never an
 * arbitrary saved network, never client input, never writes config at boot).
 */
function start(cb) {
  var done = typeof cb === 'function' ? cb : function () {};
  var prefs = readPrefs();
  if (!prefs.wifiReconnectOnBoot) return done({ ok: false, skipped: true, reason: 'disabled' });
  if (!prefs.lastWifiSsid) return done({ ok: false, skipped: true, reason: 'no_previous_profile' });

  getRawCmStatus(function (cmReply) {
    var st = normalizeStatusReply(cmReply);
    if (st.active) return done({ ok: false, skipped: true, reason: 'already_connected' });

    var target = prefs.lastWifiSsid;
    if (hasBusctl()) {
      return resolveConnmanWifi({ ssid: target }, true, function (res) {
        if (!res.ok || !res.service) {
          var errMsg = res.error || msg('srv.net.bootProfileNotFound', 'previously configured saved Wi-Fi profile not found');
          console.error('network: boot reconnect skipped for ' + target + ': ' + errMsg);
          return done({ ok: false, ssid: target, error: errMsg });
        }
        reconnectSavedWifi(target, function (r) {
          if (r && r.ok) console.log('network: boot reconnect succeeded for ' + target);
          else console.error('network: boot reconnect failed for ' + target + ': ' + ((r && r.error) || 'unknown error'));
          done(r);
        });
      });
    }
    reconnectSavedWifi(target, function (r) {
      if (r && r.ok) console.log('network: boot reconnect succeeded for ' + target);
      else console.error('network: boot reconnect failed for ' + target + ': ' + ((r && r.error) || 'unknown error'));
      done(r);
    });
  });
}

function buildTargetFields(opts, active) {
  var payload = {};
  var iface = opts.interfaceName || (active && active.interfaceName) || null;
  var ssid = opts.ssid || (active && active.type === 'wifi' ? active.ssid : null);
  if (ssid) payload.ssid = ssid;
  if (iface) payload.interfaceName = iface;
  return payload;
}

function clearConnmanDns(active, cb) {
  if (!hasBusctl()) return cb(false, 'busctl unavailable');
  getConnmanServices(function (cmServices) {
    if (!connmanReachable) return cb(false, connmanLastError || 'ConnMan unavailable');
    var cm = findMatchingConnmanService(cmServices, active);
    if (!cm || !isSafeServicePath(cm.path)) return cb(false, 'ConnMan service not found');
    execBusctl(['call', 'net.connman', cm.path, 'net.connman.Service', 'SetProperty', 'sv', 'Nameservers.Configuration', 'as', '0'], function (err) {
      noteBusctlResult('dnsReset', err);
      if (err) return cb(false, err.message);
      cb(true, null);
    });
  });
}

function resetDnsToAuto(opts, active, cb) {
  clearConnmanDns(active, function (clearedByConnman, connmanErr) {
    if (clearedByConnman) return cb({ ok: true, method: 'connman', details: { connmanError: null, lunaError: null } });
    var dnsPayload = buildTargetFields(opts, active);
    dnsPayload.dns = [];
    callCm('setdns', dnsPayload, function (dnsReply) {
      noteMethodResult('setdns', dnsReply);
      if (!dnsReply || dnsReply.returnValue === false) {
        var lunaErr = errorTextOf(dnsReply, msg('srv.net.dnsResetFailed', 'DNS servers could not be cleared'));
        var combined = connmanErr ? ('ConnMan: ' + connmanErr + '; Luna: ' + lunaErr) : lunaErr;
        return cb({
          ok: false,
          error: combined,
          details: { connmanError: connmanErr || null, lunaError: lunaErr }
        });
      }
      cb({ ok: true, method: 'luna', details: { connmanError: connmanErr || null, lunaError: null } });
    });
  });
}

function reconnectSavedWifi(ssid, cb) {
  // Never pass a password here: reconnects strictly using existing saved credentials
  // for rollback recovery of the TV's original snapshot SSID.
  connectWifiInternal({ ssid: ssid, securityType: 'auto', autoConnect: false }, function (rc) {
    if (rc && rc.ok) return cb({ ok: true, method: 'luna', error: null });
    var lunaErr = (rc && rc.error) || msg('srv.net.reconnectFailed', 'Wi-Fi did not reconnect');
    if (!hasBusctl()) return cb({ ok: false, method: 'luna', error: lunaErr });
    findConnmanWifiBySsid(ssid, function (svc) {
      if (!svc || !svc.saved || !isSafeServicePath(svc.path)) {
        return cb({ ok: false, method: 'luna', error: lunaErr });
      }
      execBusctl(['call', 'net.connman', svc.path, 'net.connman.Service', 'Connect'], function (err) {
        if (err) return cb({ ok: false, method: 'connman', error: 'Luna: ' + lunaErr + '; ConnMan: ' + err.message });
        cb({ ok: true, method: 'connman', error: null });
      });
    });
  });
}

function applySnapshot(snap, cb) {
  if (!snap || typeof snap !== 'object') {
    return cb({ ok: false, error: msg('srv.net.noBackup', 'no previous network configuration saved') });
  }
  var ipv4Payload = { method: snap.method === 'manual' ? 'manual' : 'dhcp' };
  if (snap.ssid) ipv4Payload.ssid = snap.ssid;
  if (snap.interfaceName) ipv4Payload.interfaceName = snap.interfaceName;
  if (ipv4Payload.method === 'manual') {
    if (!isUsableHostIPv4(snap.address) || !isValidNetmask(snap.netmask) || !isUsableHostIPv4(snap.gateway)) {
      ipv4Payload.method = 'dhcp';
    } else {
      ipv4Payload.address = snap.address;
      ipv4Payload.netmask = snap.netmask;
      ipv4Payload.gateway = snap.gateway;
    }
  }
  callCm('setipv4', ipv4Payload, function (reply) {
    noteMethodResult('setipv4', reply);
    var ipv4Ok = !!(reply && reply.returnValue !== false);
    var ipv4Err = ipv4Ok ? null : errorTextOf(reply, msg('srv.net.rollbackFailed', 'could not restore previous IPv4 settings'));

    function finish(dnsErr, reconOk, reconErr, dnsDetails) {
      var reconnectStatus = reconOk === null ? 'not_required' : (reconOk ? 'reconnected' : 'failed');
      var allOk = ipv4Ok && !dnsErr && (reconOk !== false);
      var anyOk = ipv4Ok || !dnsErr || reconOk === true;
      var parts = [];
      if (ipv4Err) parts.push(ipv4Err);
      if (dnsErr) parts.push(dnsErr);
      if (reconErr) parts.push(reconErr);
      var combined = parts.length ? parts.join('; ') : null;
      cb({
        ok: allOk,
        partial: !allOk && anyOk,
        ipv4Restored: ipv4Ok,
        dnsRestored: !dnsErr,
        reconnected: reconOk === true,
        reconnectStatus: reconnectStatus,
        errors: { ipv4: ipv4Err, dns: dnsErr, reconnect: reconErr || null },
        dnsDetails: dnsDetails || null,
        warning: combined,
        error: allOk ? null : combined,
        restored: snap
      });
    }

    function maybeReconnect(dnsErr, dnsDetails) {
      if (!snap.ssid) return finish(dnsErr, null, null, dnsDetails);
      getRawCmStatus(function (cmReply) {
        var st = normalizeStatusReply(cmReply);
        var stillConnected = !!(st.wifi && st.wifi.state === 'connected' && st.wifi.ssid === snap.ssid);
        if (stillConnected) return finish(dnsErr, null, null, dnsDetails);
        reconnectSavedWifi(snap.ssid, function (rc) {
          finish(dnsErr, !!(rc && rc.ok), rc && rc.ok ? null : (rc && rc.error), dnsDetails);
        });
      });
    }

    if (Array.isArray(snap.dns) && snap.dns.length > 0) {
      var dnsPayload = { dns: snap.dns };
      if (snap.ssid) dnsPayload.ssid = snap.ssid;
      if (snap.interfaceName) dnsPayload.interfaceName = snap.interfaceName;
      callCm('setdns', dnsPayload, function (dnsReply) {
        noteMethodResult('setdns', dnsReply);
        var dnsErr = !dnsReply || dnsReply.returnValue === false
          ? errorTextOf(dnsReply, msg('srv.net.dnsRestoreFailed', 'previous IPv4 restored, but DNS could not be restored'))
          : null;
        maybeReconnect(dnsErr, null);
      });
    } else {
      resetDnsToAuto({ ssid: snap.ssid, interfaceName: snap.interfaceName }, { type: snap.iface, ssid: snap.ssid, interfaceName: snap.interfaceName }, function (dr) {
        maybeReconnect(dr.ok ? null : dr.error, dr.details || null);
      });
    }
  });
}

function rollbackNow(cb) {
  cancelRollbackTimer();
  var snap = (pendingRollback && pendingRollback.backup) || readBackup();
  pendingRollback = null;
  if (!snap) {
    // Fallback to DHCP when no snapshot is available.
    return restoreDhcp({}, cb);
  }
  applySnapshot(snap, cb);
}

function confirmChange(cb) {
  if (!pendingRollback) return cb({ ok: true, confirmed: false });
  cancelRollbackTimer();
  pendingRollback = null;
  cb({ ok: true, confirmed: true });
}

function armRollbackTimer(backup, target) {
  cancelRollbackTimer();
  var expiresAt = nowFn() + rollbackMs;
  pendingRollback = {
    backup: backup,
    target: target,
    expiresAt: expiresAt,
    timer: setTimerFn(function () {
      var snap = pendingRollback && pendingRollback.backup;
      pendingRollback = null;
      if (snap) {
        console.log('network: static IPv4 change not confirmed, rolling back');
        applySnapshot(snap, function (res) {
          if (!res || !res.ok) {
            lastRollbackFailure = { at: nowFn(), error: (res && (res.error || res.warning)) || 'rollback failed', partial: !!(res && res.partial) };
            console.error('network: automatic rollback failed: ' + lastRollbackFailure.error);
          } else {
            lastRollbackFailure = null;
          }
        });
      } else {
        console.log('network: static IPv4 change not confirmed, restoring DHCP');
        restoreDhcp({}, function (res) {
          if (!res || !res.ok) {
            lastRollbackFailure = { at: nowFn(), error: (res && (res.error || res.warning)) || 'DHCP rollback failed', partial: !!(res && res.partial) };
            console.error('network: automatic DHCP rollback failed: ' + lastRollbackFailure.error);
          } else {
            lastRollbackFailure = null;
          }
        });
      }
    }, rollbackMs)
  };
}

function setIPv4(opts, cb) {
  opts = opts || {};
  var v = validateIPv4Config(opts);
  if (!v.ok) return cb(v);

  getRawCmStatus(function (cmReply) {
    var st = normalizeStatusReply(cmReply);
    var active = st.active || st.wifi || st.wired;
    if (v.method === 'manual' && !opts.confirmMismatch) {
      var mismatch = checkSubnetMismatch(active, v);
      if (mismatch) {
        return cb({
          ok: false,
          warning: 'subnetMismatch',
          requiresConfirm: true,
          mismatch: mismatch,
          error: msg('srv.net.subnetMismatch', 'The selected IP address or gateway does not match the current network subnet. Confirm to apply anyway.')
        });
      }
    }

    var snap = active ? {
      iface: active.type || null,
      interfaceName: active.interfaceName || null,
      ssid: active.ssid || null,
      method: active.method || 'dhcp',
      address: active.address || null,
      netmask: active.netmask || null,
      gateway: active.gateway || null,
      dns: active.dns || []
    } : null;
    if (snap) writeBackup(snap);

    var payload = buildTargetFields(opts, active);
    payload.method = v.method;
    if (v.method === 'manual') {
      payload.address = v.address;
      payload.netmask = v.netmask;
      payload.gateway = v.gateway;
    }

    callCm('setipv4', payload, function (reply) {
      noteMethodResult('setipv4', reply);
      if (!reply || reply.returnValue === false) {
        return cb({
          ok: false,
          error: errorTextOf(reply, msg('srv.net.ipv4Failed', 'could not update IPv4 settings'))
        });
      }
      if (v.method === 'manual') {
        armRollbackTimer(snap, {
          method: 'manual',
          address: v.address,
          netmask: v.netmask,
          gateway: v.gateway
        });
      } else {
        cancelRollbackTimer();
        pendingRollback = null;
      }
      cb({
        ok: true,
        method: v.method,
        pendingRollback: pendingRollbackInfo()
      });
    });
  });
}

function setDns(opts, cb) {
  opts = opts || {};
  var v = validateDnsList(opts.dns);
  if (!v.ok) return cb(v);

  getRawCmStatus(function (cmReply) {
    var st = normalizeStatusReply(cmReply);
    var active = st.active || st.wifi || st.wired;
    var snap = active ? {
      iface: active.type || null,
      interfaceName: active.interfaceName || null,
      ssid: active.ssid || null,
      method: active.method || 'dhcp',
      address: active.address || null,
      netmask: active.netmask || null,
      gateway: active.gateway || null,
      dns: active.dns || []
    } : null;
    if (snap) writeBackup(snap);

    var payload = buildTargetFields(opts, active);
    payload.dns = v.dns;

    if (v.dns.length === 0) {
      return resetDnsToAuto(opts, active, function (dr) {
        if (!dr.ok) return cb({ ok: false, error: dr.error });
        cb({ ok: true, dns: [] });
      });
    }

    callCm('setdns', payload, function (reply) {
      noteMethodResult('setdns', reply);
      if (!reply || reply.returnValue === false) {
        return cb({
          ok: false,
          error: errorTextOf(reply, msg('srv.net.dnsFailed', 'could not update DNS servers'))
        });
      }
      cb({ ok: true, dns: v.dns });
    });
  });
}

function restoreDhcp(opts, cb) {
  opts = opts || {};
  cancelRollbackTimer();
  pendingRollback = null;
  getRawCmStatus(function (cmReply) {
    var st = normalizeStatusReply(cmReply);
    var active = st.active || st.wifi || st.wired;
    var payload = buildTargetFields(opts, active);
    payload.method = 'dhcp';
    callCm('setipv4', payload, function (reply) {
      noteMethodResult('setipv4', reply);
      if (!reply || reply.returnValue === false) {
        return cb({
          ok: false,
          error: errorTextOf(reply, msg('srv.net.dhcpFailed', 'could not restore DHCP'))
        });
      }
      resetDnsToAuto(opts, active, function (dr) {
        var dnsWarn = dr.ok ? null : dr.error;
        if (dr.ok) clearBackup();
        cb({
          ok: dr.ok,
          partial: !dr.ok,
          ipv4Restored: true,
          dnsReset: dr.ok,
          dnsDetails: dr.details || null,
          method: 'dhcp',
          warning: dnsWarn,
          error: dnsWarn
        });
      });
    });
  });
}

module.exports = {
  init: init,
  start: start,
  resetLearned: resetLearned,
  getStatus: getStatus,
  scanWifi: scanWifi,
  listWifi: listWifi,
  connectWifi: connectWifi,
  disconnectWifi: disconnectWifi,
  reconnectWifi: reconnectWifi,
  forgetWifi: forgetWifi,
  setAutoConnect: setAutoConnect,
  setIPv4: setIPv4,
  setDns: setDns,
  restoreDhcp: restoreDhcp,
  confirmChange: confirmChange,
  rollbackNow: rollbackNow,
  validateIPv4Config: validateIPv4Config,
  validateDnsList: validateDnsList,
  checkSubnetMismatch: checkSubnetMismatch,
  parseConnmanServices: parseConnmanServices,
  PRESET_CLOUDFLARE_DNS: PRESET_CLOUDFLARE_DNS,
  PRESET_STATIC_IPV4: PRESET_STATIC_IPV4
};
