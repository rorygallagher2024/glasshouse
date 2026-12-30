'use strict';
/*
 * lib/nativekeyfilter.js - webOS 11 native Weston key filter loader and event
 * listener (native/keyfilter/keyfilter.c)
 *
 * Prepends a content-hashed copy of bin/libglasshouse-keys.so to configd's
 * com.webos.surfacemanager.keyFiltersCpp, which Weston's
 * starfish-keyfilters.so hot-reloads with no compositor restart. The .so reads
 * the intercepted key list and AF_UNIX listener path from
 * /run/tvweb/keyfilter/config.bin and fails open (NextPolicy) whenever the file
 * is missing, invalid, or the listener does not answer with a 1-byte 'A'
 * acknowledgement in time.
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
var DEFAULT_RUN_DIR = '/run/tvweb/keyfilter';
var DEFAULT_CONFIG_PATH = path.join(DEFAULT_RUN_DIR, 'config.bin');
var LEGACY_CONFIG_PATH = '/tmp/glasshouse-keyfilter.bin';

var KF_MAGIC = 0x464B4847;
var KF_VERSION = 1;
var KF_MAX_KEYS = 64;
var KF_SOCK_MAX = 64;
var KF_HEADER_SIZE = 80;
var KF_EVENT_SIZE = 16;
var KF_ACK_ACCEPT = 0x41; // 'A'
var KF_ACK_HOLD = 0x48;   // 'H'
var KF_ACK_NEXT = 0x4E;   // 'N'
var ACK_ACCEPT_BUF = util.allocBuffer(1);
ACK_ACCEPT_BUF[0] = KF_ACK_ACCEPT;
var ACK_HOLD_BUF = util.allocBuffer(1);
ACK_HOLD_BUF[0] = KF_ACK_HOLD;
var ACK_NEXT_BUF = util.allocBuffer(1);
ACK_NEXT_BUF[0] = KF_ACK_NEXT;
var DEFAULT_PASS_MS = 250;

var lunaFn = null;
var stateDir = '/var/lib/tvweb';
var binPath = DEFAULT_BIN;
var configPath = DEFAULT_CONFIG_PATH;
var sockPath = '';
/** @type {function(number, number, Object=): void} */
var onKeyFn = function () {};
/** @type {function(number, Object=): void} */
var onCancelFn = function () {};
/** @type {function(number): boolean} */
var needsReleaseFn = function () { return false; };
var passMs = DEFAULT_PASS_MS;

/** @type {import('net').Server | null} */
var server = null;
/** @type {import('net').Server | null} */
var pendingServer = null;
var heldConns = [];
var starting = false;
var startWaiters = [];
var nonce = 0;
var wantedCodes = [];
var bypassed = {};
var bypassTimers = [];
var bypassGen = 0;
var isActive = false;
var generation = 0;
var codesGen = 0;
var chainBusy = false;
var chainInFlightSo = '';
var chainInFlightWaiters = [];
var chainNextWaiters = [];
var chainRestoreQueue = [];

function defaultSockPath(dir) {
  return path.join(dir || DEFAULT_RUN_DIR, 'keys-' + process.pid + '.sock');
}

function isSharedDir(dir) {
  var norm = path.resolve(dir);
  return norm === '/' || norm === '/tmp' || norm === '/run' || norm === '/var/run';
}

function ensurePrivateDir(dir) {
  var norm = path.resolve(dir);
  var parent = path.dirname(norm);
  if (!fs.existsSync(parent)) {
    util.mkdirp(parent);
    if (parent === '/run/tvweb') {
      try { fs.chmodSync(parent, parseInt('755', 8)); } catch (e) {}
    }
  }
  util.mkdirp(norm);
  if (!isSharedDir(norm)) {
    fs.chmodSync(norm, parseInt('700', 8));
  }
}

function cleanStaleSockets(dir) {
  if (isSharedDir(dir)) return;
  try {
    fs.readdirSync(dir).forEach(function (name) {
      if (name.indexOf('keys-') === 0 && name.slice(-5) === '.sock') {
        util.unlinkQuiet(path.join(dir, name));
      }
    });
  } catch (e) {}
}

function clearBypassTimers() {
  bypassGen++;
  bypassTimers.forEach(function (t) { clearTimeout(t); });
  bypassTimers = [];
  bypassed = {};
}

function removeHeldConn(conn) {
  var idx = heldConns.indexOf(conn);
  if (idx !== -1) heldConns.splice(idx, 1);
}

function stopServer() {
  clearBypassTimers();
  var conns = heldConns;
  heldConns = [];
  conns.forEach(function (c) {
    try { c.destroy(); } catch (e) {}
  });
  var srv = server;
  server = null;
  var pend = pendingServer;
  pendingServer = null;
  starting = false;
  var waiters = startWaiters;
  startWaiters = [];
  if (srv) {
    try { srv.close(); } catch (e) {}
  }
  if (pend && pend !== srv) {
    try { pend.close(); } catch (e) {}
  }
  if (sockPath) util.unlinkQuiet(sockPath);
  waiters.forEach(function (fn) { fn(false); });
}

function stop() {
  generation++;
  codesGen++;
  isActive = false;
  var inFlight = chainInFlightWaiters;
  var queued = chainNextWaiters;
  var restoreQueued = chainRestoreQueue;
  chainBusy = false;
  chainInFlightSo = '';
  chainInFlightWaiters = [];
  chainNextWaiters = [];
  chainRestoreQueue = [];
  stopServer();
  util.unlinkQuiet(configPath);
  util.unlinkQuiet(LEGACY_CONFIG_PATH);
  inFlight.forEach(function (fn) { fn(false); });
  queued.forEach(function (w) { w.cb(false); });
  restoreQueued.forEach(function (fn) { fn(false); });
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
  onCancelFn = typeof opts.onCancel === 'function' ? opts.onCancel : function () {};
  needsReleaseFn = typeof opts.needsRelease === 'function' ? opts.needsRelease : function () { return false; };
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
    ensurePrivateDir(path.dirname(configPath));
    util.unlinkQuiet(tmp);
    fs.writeFileSync(tmp, buf, { mode: parseInt('600', 8) });
    fs.chmodSync(tmp, parseInt('600', 8));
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
  var closing = false;
  var writeFailed = false;
  var peerClosed = false;
  var heldState = null;
  try { conn.setTimeout(200, function () { conn.destroy(); }); } catch (e) {}
  conn.on('error', function () {
    writeFailed = true;
  });
  function cancelHeld(skipReleasing) {
    if (heldState && !heldState.dispatched) {
      heldState.cancelled = true;
      return;
    }
    if (heldState && heldState.dispatched && !heldState.released && !(skipReleasing && heldState.releasing) && !heldState.cancelled) {
      heldState.cancelled = true;
      onCancelFn(heldState.code, heldState);
    }
  }
  conn.on('end', function () {
    peerClosed = true;
    cancelHeld(true);
  });
  conn.on('close', function () {
    peerClosed = true;
    removeHeldConn(conn);
    cancelHeld(false);
  });
  conn.on('data', function (chunk) {
    if (overflow || closing) return;
    if (got + chunk.length > KF_EVENT_SIZE) {
      overflow = true;
      conn.destroy();
      return;
    }
    chunk.copy(buf, got);
    got += chunk.length;
    if (got !== KF_EVENT_SIZE) return;
    var magic = buf.readUInt32LE(0);
    var pktNonce = buf.readUInt32LE(4);
    var code = buf.readUInt32LE(8);
    var ev = buf.readUInt32LE(12);
    if (magic !== KF_MAGIC || pktNonce !== (nonce >>> 0) || ev > 2) {
      closing = true;
      conn.destroy();
      return;
    }
    if (heldState) {
      closing = true;
      if (code !== heldState.code || ev !== 1) {
        conn.destroy();
        return;
      }
      if (!isActive || wantedCodes.indexOf(code) === -1) {
        try { conn.end(ACK_NEXT_BUF); } catch (e) { conn.destroy(); }
        return;
      }
      var curHeld = heldState;
      curHeld.releasing = true;
      var relFired = false;
      try {
        conn.write(ACK_ACCEPT_BUF, function (err) {
          if (relFired || err || writeFailed) return;
          relFired = true;
          curHeld.released = true;
          removeHeldConn(conn);
          onKeyFn(code, 1, curHeld);
        });
        conn.end();
      } catch (e) {
        writeFailed = true;
        try { conn.destroy(); } catch (e2) {}
      }
      return;
    }
    if (!isActive || wantedCodes.indexOf(code) === -1 || bypassed[code]) {
      closing = true;
      try { conn.end(ACK_NEXT_BUF); } catch (e) { conn.destroy(); }
      return;
    }
    var track = needsReleaseFn(code);
    if (track && ev === 1) {
      closing = true;
      try { conn.end(ACK_NEXT_BUF); } catch (e) { conn.destroy(); }
      return;
    }
    if (track && ev === 0) {
      got = 0;
      buf.fill(0);
      heldState = { code: code, dispatched: false, releasing: false, released: false, cancelled: false };
      heldConns.push(conn);
      try { conn.setTimeout(0); } catch (e) {}
      var st = heldState;
      try {
        conn.write(ACK_HOLD_BUF, function (err) {
          if (st.dispatched || err || writeFailed || st.cancelled || peerClosed) return;
          st.dispatched = true;
          onKeyFn(code, 0, st);
        });
      } catch (e) {
        writeFailed = true;
        st.cancelled = true;
        try { conn.destroy(); } catch (e2) {}
      }
      return;
    }
    closing = true;
    var fired = false;
    try {
      conn.write(ACK_ACCEPT_BUF, function (err) {
        if (fired || err || writeFailed) return;
        fired = true;
        onKeyFn(code, ev, null);
      });
      conn.end();
    } catch (e) {
      writeFailed = true;
      try { conn.destroy(); } catch (e2) {}
    }
  });
}

function startServer(cb) {
  if (server) return cb(true);
  startWaiters.push(cb);
  if (starting) return;
  starting = true;
  nonce = crypto.randomBytes(4).readUInt32LE(0);
  var srv = net.createServer(handleConn);
  pendingServer = srv;
  var settled = false;
  function settle(ok) {
    if (settled) return;
    settled = true;
    if (pendingServer === srv) pendingServer = null;
    starting = false;
    var waiters = startWaiters;
    startWaiters = [];
    waiters.forEach(function (fn) { fn(ok); });
  }
  srv.on('error', function (err) {
    if (pendingServer !== srv && server !== srv) return;
    if (!settled) {
      console.log('nativekeyfilter: socket error on ' + sockPath + ': ' + err.message);
      if (server === srv) server = null;
      util.unlinkQuiet(sockPath);
      settle(false);
    }
  });
  srv.on('listening', function () {
    if (pendingServer !== srv) {
      try { srv.close(); } catch (e) {}
      return;
    }
    pendingServer = null;
    server = srv;
    try { fs.chmodSync(sockPath, parseInt('600', 8)); } catch (e) {}
    settle(true);
  });
  try {
    ensurePrivateDir(path.dirname(sockPath));
    cleanStaleSockets(path.dirname(sockPath));
    util.unlinkQuiet(sockPath);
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

function flushChainNext() {
  if (chainRestoreQueue.length > 0) {
    var restoreWaiters = chainRestoreQueue;
    chainRestoreQueue = [];
    runChainRestore(restoreWaiters);
    return;
  }
  if (chainNextWaiters.length > 0) {
    var next = chainNextWaiters;
    chainNextWaiters = [];
    var nextSo = next[next.length - 1].so;
    runChainEnsure(nextSo, next.map(function (w) { return w.cb; }));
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
    chainBusy = false;
    chainInFlightSo = '';
    chainInFlightWaiters = [];
    if (ok && chainRestoreQueue.length === 0 && wantedCodes.length > 0 && server) isActive = true;
    flushChainNext();
    settled.forEach(function (fn) { fn(ok); });
  }
  lunaFn('com.webos.service.config/getConfigs', { configNames: [CHAIN_KEY] }, function (r) {
    if (gen !== generation) return;
    var list = r && r.configs && r.configs[CHAIN_KEY];
    if (!Array.isArray(list)) return done(false);
    if (list.length > 0 && isOurs(list[0]) && list[0].file === targetSo && !list.slice(1).some(isOurs)) {
      if (chainRestoreQueue.length === 0) dropOldRuntimeCopies(targetSo);
      return done(true);
    }
    var nextList = [{ handler: HANDLER, file: targetSo }].concat(list.filter(function (e) { return !isOurs(e); }));
    var configs = {};
    configs[CHAIN_KEY] = nextList;
    lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (w) {
      if (gen !== generation) return;
      if (!(w && w.returnValue)) return done(false);
      if (chainRestoreQueue.length === 0) dropOldRuntimeCopies(targetSo);
      console.log('nativekeyfilter: loaded ' + path.basename(targetSo) + ' into ' + CHAIN_KEY);
      done(true);
    });
  });
}

function runChainRestore(waiters) {
  chainBusy = true;
  chainInFlightSo = '';
  chainInFlightWaiters = waiters;
  var gen = generation;
  function done(ok) {
    if (gen !== generation) return;
    var settled = chainInFlightWaiters;
    chainBusy = false;
    chainInFlightSo = '';
    chainInFlightWaiters = [];
    flushChainNext();
    settled.forEach(function (fn) { fn(ok); });
  }
  if (!lunaFn) {
    if (chainNextWaiters.length === 0) dropOldRuntimeCopies(null);
    return done(false);
  }
  lunaFn('com.webos.service.config/getConfigs', { configNames: [CHAIN_KEY] }, function (r) {
    if (gen !== generation) return;
    var list = r && r.configs && r.configs[CHAIN_KEY];
    if (!Array.isArray(list)) {
      if (chainNextWaiters.length === 0) dropOldRuntimeCopies(null);
      return done(false);
    }
    if (!inChain(list)) {
      if (chainNextWaiters.length === 0) dropOldRuntimeCopies(null);
      return done(true);
    }
    var rest = list.filter(function (e) { return !isOurs(e); });
    var configs = {};
    configs[CHAIN_KEY] = rest;
    lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (w) {
      if (gen !== generation) return;
      var ok = !!(w && w.returnValue);
      if (ok) {
        if (chainNextWaiters.length === 0) dropOldRuntimeCopies(null);
        console.log('nativekeyfilter: removed from ' + CHAIN_KEY);
      }
      done(ok);
    });
  });
}

function ensureInChain(cb) {
  if (!lunaFn) return cb(false);
  var runtimeSo = ensureRuntimeSo();
  if (!runtimeSo) return cb(false);
  if (chainBusy) {
    if (runtimeSo === chainInFlightSo && chainRestoreQueue.length === 0) chainInFlightWaiters.push(cb);
    else chainNextWaiters.push({ so: runtimeSo, cb: cb });
    return;
  }
  runChainEnsure(runtimeSo, [cb]);
}

function setCodes(codes, cb) {
  cb = cb || function () {};
  var myCodesGen = ++codesGen;
  wantedCodes = normalCodes(codes);
  if (wantedCodes.length === 0) {
    isActive = false;
    util.unlinkQuiet(configPath);
    stopServer();
    var staleEnsures = chainNextWaiters;
    chainNextWaiters = [];
    staleEnsures.forEach(function (w) { w.cb(false); });
    return cb(true);
  }
  startServer(function (ok) {
    if (!ok || wantedCodes.length === 0) {
      if (myCodesGen === codesGen) {
        isActive = false;
        util.unlinkQuiet(configPath);
      }
      return cb(false);
    }
    if (!writeConfig()) {
      if (myCodesGen === codesGen) {
        isActive = false;
        stopServer();
      }
      return cb(false);
    }
    ensureInChain(function (chainOk) {
      if (!chainOk && myCodesGen === codesGen) {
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
  var myBypassGen = bypassGen;
  bypassed[code] = (bypassed[code] || 0) + 1;
  writeConfig();
  var restored = false;
  function release() {
    if (restored || myBypassGen !== bypassGen) return;
    restored = true;
    if (bypassed[code] > 1) bypassed[code]--;
    else delete bypassed[code];
    writeConfig();
  }
  function removeTimer(t) {
    var idx = bypassTimers.indexOf(t);
    if (idx !== -1) bypassTimers.splice(idx, 1);
  }
  function armTimer() {
    var timer = setTimeout(function () {
      removeTimer(timer);
      release();
    }, passMs);
    if (timer.unref) timer.unref();
    bypassTimers.push(timer);
  }
  var fallback = setTimeout(function () {
    removeTimer(fallback);
    release();
  }, Math.max(passMs * 4, 2000));
  if (fallback.unref) fallback.unref();
  bypassTimers.push(fallback);
  injectFn(function (ok) {
    removeTimer(fallback);
    clearTimeout(fallback);
    if (!restored && myBypassGen === bypassGen) armTimer();
    cb(!!ok);
  });
}

function restore(cb) {
  cb = cb || function () {};
  codesGen++;
  wantedCodes = [];
  isActive = false;
  util.unlinkQuiet(configPath);
  util.unlinkQuiet(LEGACY_CONFIG_PATH);
  stopServer();
  var staleEnsures = chainNextWaiters;
  chainNextWaiters = [];
  staleEnsures.forEach(function (w) { w.cb(false); });
  if (chainBusy) {
    chainRestoreQueue.push(cb);
    return;
  }
  runChainRestore([cb]);
}

module.exports = {
  CHAIN_KEY: CHAIN_KEY,
  HANDLER: HANDLER,
  KF_MAGIC: KF_MAGIC,
  KF_VERSION: KF_VERSION,
  KF_HEADER_SIZE: KF_HEADER_SIZE,
  KF_EVENT_SIZE: KF_EVENT_SIZE,
  KF_ACK_ACCEPT: KF_ACK_ACCEPT,
  KF_ACK_HOLD: KF_ACK_HOLD,
  KF_ACK_NEXT: KF_ACK_NEXT,
  DEFAULT_RUN_DIR: DEFAULT_RUN_DIR,
  DEFAULT_CONFIG_PATH: DEFAULT_CONFIG_PATH,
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
