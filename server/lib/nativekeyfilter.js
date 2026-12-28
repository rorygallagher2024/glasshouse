'use strict';
/*
 * lib/nativekeyfilter.js - webOS 11 native Weston key filter loader and event
 * listener (native/keyfilter/keyfilter.c)
 *
 * Prepends a content-hashed copy of bin/libglasshouse-keys.so to configd's
 * com.webos.surfacemanager.keyFiltersCpp, which Weston's starfish-keyfilters.so
 * hot-reloads with no compositor restart. The .so reads the intercepted key
 * list and AF_UNIX listener path from /tmp/glasshouse-keyfilter.bin and fails
 * open (NextPolicy) whenever the file is missing, invalid, or the listener is
 * not answering.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var fs = require('fs');
var net = require('net');
var path = require('path');
var util = require('./util');

var CHAIN_KEY = 'com.webos.surfacemanager.keyFiltersCpp';
var HANDLER = 'handleGlasshouseKeys';
var SO_PREFIX = 'libglasshouse-keys-';
var SO_SUFFIX = '.so';
var DEFAULT_BIN = path.join(__dirname, '..', 'bin', 'libglasshouse-keys.so');
var DEFAULT_CONFIG_PATH = '/tmp/glasshouse-keyfilter.bin';

var KF_MAGIC = 0x464B4847;
var KF_VERSION = 1;
var KF_MAX_KEYS = 64;
var KF_SOCK_MAX = 64;
var KF_HEADER_SIZE = 80;
var KF_EVENT_SIZE = 16;
var DEFAULT_PASS_MS = 250;

var lunaFn = null;
var stateDir = '/var/lib/tvweb';
var binPath = DEFAULT_BIN;
var configPath = DEFAULT_CONFIG_PATH;
var sockPath = '';
/** @type {function(number, number): void} */
var onKeyFn = function () {};
var passMs = DEFAULT_PASS_MS;

/** @type {import('net').Server | null} */
var server = null;
var starting = false;
var startWaiters = [];
var nonce = 0;
var wantedCodes = [];
var bypassed = {};
var bypassTimers = [];
var isActive = false;
var generation = 0;
var chainBusy = false;
var chainInFlightSo = '';
var chainInFlightWaiters = [];
var chainNextWaiters = [];

function defaultSockPath(dir) {
  return path.join(dir || '/tmp', 'glasshouse-keys-' + process.pid + '.sock');
}

function clearBypassTimers() {
  bypassTimers.forEach(function (t) { clearTimeout(t); });
  bypassTimers = [];
  bypassed = {};
}

function stopServer() {
  clearBypassTimers();
  var srv = server;
  server = null;
  starting = false;
  var waiters = startWaiters;
  startWaiters = [];
  if (srv) {
    try { srv.close(); } catch (e) {}
  }
  if (sockPath) util.unlinkQuiet(sockPath);
  waiters.forEach(function (fn) { fn(false); });
}

function stop() {
  generation++;
  isActive = false;
  var inFlight = chainInFlightWaiters;
  var queued = chainNextWaiters;
  chainBusy = false;
  chainInFlightSo = '';
  chainInFlightWaiters = [];
  chainNextWaiters = [];
  stopServer();
  util.unlinkQuiet(configPath);
  inFlight.forEach(function (fn) { fn(false); });
  queued.forEach(function (w) { w.cb(false); });
}

/**
 * @param {Object} [opts]
 */
function init(opts) {
  stop();
  opts = opts || {};
  lunaFn = opts.luna || null;
  stateDir = opts.stateDir || '/var/lib/tvweb';
  binPath = opts.binPath || DEFAULT_BIN;
  configPath = opts.configPath || DEFAULT_CONFIG_PATH;
  sockPath = opts.sockPath || defaultSockPath(opts.sockDir);
  onKeyFn = typeof opts.onKey === 'function' ? opts.onKey : function () {};
  passMs = typeof opts.passMs === 'number' ? opts.passMs : DEFAULT_PASS_MS;
  wantedCodes = [];
  isActive = false;
}

function installed() {
  return fs.existsSync(binPath);
}

function isOurs(entry) {
  if (!entry || entry.handler !== HANDLER || typeof entry.file !== 'string') return false;
  var base = path.basename(entry.file);
  return base.indexOf(SO_PREFIX) === 0 && base.slice(-SO_SUFFIX.length) === SO_SUFFIX;
}

function inChain(list) {
  return Array.isArray(list) && list.some(isOurs);
}

function holdsCode(code) {
  return isActive && wantedCodes.indexOf(code) !== -1;
}

function active() {
  return isActive && !!server;
}

function listRuntimeCopies() {
  var out = [];
  try {
    fs.readdirSync(stateDir).forEach(function (name) {
      if (name.indexOf(SO_PREFIX) === 0 && name.slice(-SO_SUFFIX.length) === SO_SUFFIX) {
        out.push(path.join(stateDir, name));
      }
    });
  } catch (e) {}
  return out;
}

function hasRuntimeFiles() {
  return listRuntimeCopies().length > 0;
}

function dropOldRuntimeCopies(keepPath) {
  listRuntimeCopies().forEach(function (full) {
    if (!keepPath || full !== keepPath) util.unlinkQuiet(full);
  });
}

function normalCodes(list) {
  var out = [];
  (Array.isArray(list) ? list : []).forEach(function (c) {
    if (typeof c === 'number' && c > 0 && Math.floor(c) === c && out.indexOf(c) === -1) {
      out.push(c);
    }
  });
  out.sort(function (a, b) { return a - b; });
  return out.slice(0, KF_MAX_KEYS);
}

function encodeConfig(cfgNonce, cfgSockPath, codes) {
  var list = normalCodes(codes);
  if (typeof cfgSockPath !== 'string' || cfgSockPath.charAt(0) !== '/') {
    throw new Error('keyfilter socket path must be absolute');
  }
  var sockBuf = util.toBuffer(cfgSockPath, 'utf8');
  if (sockBuf.length === 0 || sockBuf.length >= KF_SOCK_MAX) {
    throw new Error('keyfilter socket path length out of range');
  }
  var buf = util.allocBuffer(KF_HEADER_SIZE + list.length * 4);
  buf.fill(0);
  buf.writeUInt32LE(KF_MAGIC >>> 0, 0);
  buf.writeUInt32LE(KF_VERSION >>> 0, 4);
  buf.writeUInt32LE(cfgNonce >>> 0, 8);
  buf.writeUInt32LE(list.length >>> 0, 12);
  sockBuf.copy(buf, 16);
  for (var i = 0; i < list.length; i++) {
    buf.writeUInt32LE(list[i] >>> 0, KF_HEADER_SIZE + i * 4);
  }
  return buf;
}

function writeConfig() {
  var activeCodes = wantedCodes.filter(function (c) { return !bypassed[c]; });
  if (!server || activeCodes.length === 0) {
    util.unlinkQuiet(configPath);
    return true;
  }
  var tmp = configPath + '.tmp';
  try {
    var buf = encodeConfig(nonce, sockPath, activeCodes);
    util.mkdirp(path.dirname(configPath));
    fs.writeFileSync(tmp, buf, { mode: parseInt('644', 8) });
    try { fs.chmodSync(tmp, parseInt('644', 8)); } catch (e) {}
    fs.renameSync(tmp, configPath);
    return true;
  } catch (e) {
    util.unlinkQuiet(tmp);
    console.log('nativekeyfilter: could not write ' + configPath + ': ' + e.message);
    return false;
  }
}

function handleConn(conn) {
  var buf = util.allocBuffer(KF_EVENT_SIZE);
  var got = 0;
  var overflow = false;
  var done = false;
  try { conn.setTimeout(200, function () { conn.destroy(); }); } catch (e) {}
  conn.on('error', function () {});
  conn.on('data', function (chunk) {
    if (overflow) return;
    if (got + chunk.length > KF_EVENT_SIZE) {
      overflow = true;
      conn.destroy();
      return;
    }
    chunk.copy(buf, got);
    got += chunk.length;
  });
  conn.on('end', function () {
    if (done || overflow || got !== KF_EVENT_SIZE) return;
    done = true;
    var magic = buf.readUInt32LE(0);
    var pktNonce = buf.readUInt32LE(4);
    var code = buf.readUInt32LE(8);
    var ev = buf.readUInt32LE(12);
    if (magic !== KF_MAGIC || pktNonce !== (nonce >>> 0) || ev > 2) return;
    onKeyFn(code, ev);
  });
}

function startServer(cb) {
  if (server) return cb(true);
  startWaiters.push(cb);
  if (starting) return;
  starting = true;
  util.unlinkQuiet(sockPath);
  nonce = crypto.randomBytes(4).readUInt32LE(0);
  var srv = net.createServer(handleConn);
  var settled = false;
  function settle(ok) {
    if (settled) return;
    settled = true;
    starting = false;
    var waiters = startWaiters;
    startWaiters = [];
    waiters.forEach(function (fn) { fn(ok); });
  }
  srv.on('error', function (err) {
    if (!settled) {
      console.log('nativekeyfilter: socket error on ' + sockPath + ': ' + err.message);
      server = null;
      util.unlinkQuiet(sockPath);
      settle(false);
    }
  });
  srv.on('listening', function () {
    server = srv;
    try { fs.chmodSync(sockPath, parseInt('666', 8)); } catch (e) {}
    settle(true);
  });
  try {
    util.mkdirp(path.dirname(sockPath));
    srv.listen(sockPath);
  } catch (e) {
    console.log('nativekeyfilter: could not listen on ' + sockPath + ': ' + e.message);
    settle(false);
  }
}

function ensureRuntimeSo() {
  var buf, hash, target;
  try {
    buf = fs.readFileSync(binPath);
    hash = crypto.createHash('sha256').update(buf).digest('hex');
    target = path.join(stateDir, SO_PREFIX + hash.slice(0, 8) + SO_SUFFIX);
    if (fs.existsSync(target)) {
      var existing = fs.readFileSync(target);
      if (crypto.createHash('sha256').update(existing).digest('hex') === hash) return target;
    }
    util.mkdirp(stateDir);
    var tmp = target + '.tmp';
    fs.writeFileSync(tmp, buf, { mode: parseInt('755', 8) });
    try { fs.chmodSync(tmp, parseInt('755', 8)); } catch (e) {}
    fs.renameSync(tmp, target);
    return target;
  } catch (e) {
    console.log('nativekeyfilter: could not stage library: ' + e.message);
    return null;
  }
}

function runChainEnsure(targetSo, waiters) {
  chainBusy = true;
  chainInFlightSo = targetSo;
  chainInFlightWaiters = waiters;
  var gen = generation;
  function done(ok) {
    if (gen !== generation) return;
    var settled = chainInFlightWaiters;
    var next = chainNextWaiters;
    chainBusy = false;
    chainInFlightSo = '';
    chainInFlightWaiters = [];
    chainNextWaiters = [];
    if (ok && wantedCodes.length > 0 && server) isActive = true;
    if (next.length > 0) {
      var nextSo = next[next.length - 1].so;
      runChainEnsure(nextSo, next.map(function (w) { return w.cb; }));
    }
    settled.forEach(function (fn) { fn(ok); });
  }
  lunaFn('com.webos.service.config/getConfigs', { configNames: [CHAIN_KEY] }, function (r) {
    if (gen !== generation) return;
    var list = r && r.configs && r.configs[CHAIN_KEY];
    if (!Array.isArray(list)) return done(false);
    if (list.length > 0 && isOurs(list[0]) && list[0].file === targetSo && !list.slice(1).some(isOurs)) {
      dropOldRuntimeCopies(targetSo);
      return done(true);
    }
    var nextList = [{ handler: HANDLER, file: targetSo }].concat(list.filter(function (e) { return !isOurs(e); }));
    var configs = {};
    configs[CHAIN_KEY] = nextList;
    lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (w) {
      if (gen !== generation) return;
      if (!(w && w.returnValue)) return done(false);
      dropOldRuntimeCopies(targetSo);
      console.log('nativekeyfilter: loaded ' + path.basename(targetSo) + ' into ' + CHAIN_KEY);
      done(true);
    });
  });
}

function ensureInChain(cb) {
  if (!lunaFn) return cb(false);
  var runtimeSo = ensureRuntimeSo();
  if (!runtimeSo) return cb(false);
  if (chainBusy) {
    if (runtimeSo === chainInFlightSo) chainInFlightWaiters.push(cb);
    else chainNextWaiters.push({ so: runtimeSo, cb: cb });
    return;
  }
  runChainEnsure(runtimeSo, [cb]);
}

function setCodes(codes, cb) {
  cb = cb || function () {};
  wantedCodes = normalCodes(codes);
  if (wantedCodes.length === 0) {
    isActive = false;
    util.unlinkQuiet(configPath);
    stopServer();
    return cb(true);
  }
  startServer(function (ok) {
    if (!ok) {
      isActive = false;
      util.unlinkQuiet(configPath);
      return cb(false);
    }
    if (!writeConfig()) {
      isActive = false;
      stopServer();
      return cb(false);
    }
    ensureInChain(function (chainOk) {
      if (!chainOk) {
        isActive = false;
        util.unlinkQuiet(configPath);
        stopServer();
      }
      cb(chainOk);
    });
  });
}

function passThrough(code, injectFn, cb) {
  cb = cb || function () {};
  if (typeof injectFn !== 'function') return cb(false);
  bypassed[code] = (bypassed[code] || 0) + 1;
  writeConfig();
  var restored = false;
  function release() {
    if (restored) return;
    restored = true;
    if (bypassed[code] > 1) bypassed[code]--;
    else delete bypassed[code];
    writeConfig();
  }
  var timer = setTimeout(function () {
    var idx = bypassTimers.indexOf(timer);
    if (idx !== -1) bypassTimers.splice(idx, 1);
    release();
  }, passMs);
  if (timer.unref) timer.unref();
  bypassTimers.push(timer);
  injectFn(function (ok) {
    cb(!!ok);
  });
}

function restore(cb) {
  cb = cb || function () {};
  wantedCodes = [];
  isActive = false;
  util.unlinkQuiet(configPath);
  stopServer();
  if (!lunaFn) {
    dropOldRuntimeCopies(null);
    return cb(false);
  }
  lunaFn('com.webos.service.config/getConfigs', { configNames: [CHAIN_KEY] }, function (r) {
    var list = r && r.configs && r.configs[CHAIN_KEY];
    if (!Array.isArray(list)) {
      dropOldRuntimeCopies(null);
      return cb(false);
    }
    if (!inChain(list)) {
      dropOldRuntimeCopies(null);
      return cb(true);
    }
    var rest = list.filter(function (e) { return !isOurs(e); });
    var configs = {};
    configs[CHAIN_KEY] = rest;
    lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (w) {
      var ok = !!(w && w.returnValue);
      if (ok) {
        dropOldRuntimeCopies(null);
        console.log('nativekeyfilter: removed from ' + CHAIN_KEY);
      }
      cb(ok);
    });
  });
}

module.exports = {
  CHAIN_KEY: CHAIN_KEY,
  HANDLER: HANDLER,
  KF_MAGIC: KF_MAGIC,
  KF_VERSION: KF_VERSION,
  KF_HEADER_SIZE: KF_HEADER_SIZE,
  KF_EVENT_SIZE: KF_EVENT_SIZE,
  init: init,
  installed: installed,
  hasRuntimeFiles: hasRuntimeFiles,
  isOurs: isOurs,
  inChain: inChain,
  holdsCode: holdsCode,
  active: active,
  encodeConfig: encodeConfig,
  setCodes: setCodes,
  passThrough: passThrough,
  restore: restore,
  stop: stop
};
