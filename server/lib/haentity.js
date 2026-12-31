/*
 * lib/haentity.js - one Home Assistant entity's state and attributes
 *
 * The read behind a screen saver's own values. Glasshouse holds the token in
 * config.json, a screen saver asks this server, and this asks Home Assistant,
 * so no token reaches a saver's QML. Nothing here interprets the answer: only
 * the saver knows whether 9.1112 hours should read 9h 07m.
 *
 * Strict ES5: runs on node 0.12.
 */
var msg = require('./say').msg;
var fs = require('fs');
var path = require('path');
var http = require('http');
var https = require('https');
var url = require('url');
var crypto = require('crypto');
var zlib = require('zlib');
var allocBuffer = require('./util').allocBuffer;
var tlsCurves = require('./util').tlsCurves;
var trustedCa = require('./trusted-ca');
var readTrustedCa = trustedCa.read;
var isCertificateRefused = trustedCa.isCertificateRefused;

var TIMEOUT_MS = 5000;
var LIST_TIMEOUT_MS = 8000;
var MAX_BYTES = 65536;
// Every entity with all its attributes: 2.2 MB for one install, under 4 MB for
// 4,557 entities in another. Parsed whole, so it is held in memory at once.
var MAX_LIST_BYTES = 8 * 1024 * 1024;
// A day's history for an entity card, at most: parsed on the TV.
var HISTORY_MAX_BYTES = 2 * 1024 * 1024;
var WS_BACKOFF_MS = 2000;
var WS_MAX_BACKOFF_MS = 30000;
// How long a watched entity's cache entry is kept once nothing has asked for
// it: long enough to survive a slow screen saver tick, short enough that a
// removed bar entity stops being pushed to.
var WATCH_TTL_MS = 10 * 60 * 1000;
// A bar or a screen saver asks for its entities together, so a change to
// what is watched waits this long before the subscription is made again.
var RESUBSCRIBE_MS = 200;

/*
 * updateMode: "websocket" (the default) keeps a connection open to Home
 * Assistant, which pushes each change to the entities Glasshouse uses, with
 * REST answering until it is up and while it reconnects. "polling", set only
 * in config.json, never opens it: every read is a REST request, as before
 * the socket existed, for a setup where it misbehaves.
 */
var cfg = { enabled: true, url: '', token: '', tlsRejectUnauthorized: true, updateMode: 'websocket' };
// Origins where a fallback to mqtt-ca.pem worked. Unknown origins start with
// the TV's built-in roots, so a public certificate stays trusted while the
// file holds a private root for MQTT.
var caOrigins = {};
var lastStatus = { ok: null, message: '', error: '', checkedAt: 0 };
// For the Home Assistant tab's connection strip, as the MQTT one shows its broker:
// how long Home Assistant last took to answer, and when an entity was last read.
var lastLatencyMs = null;
var lastReadAt = 0;

/*
 * Entities read() or readMany() has been asked for, each with when it was
 * last asked for (watchedAt) and, once known, its state (cache). The socket
 * subscribes to state triggers for the watched ids only, so Home Assistant
 * filters its changes rather than sending every entity's to the TV, and the
 * push keeps the cache current. read() answers from the cache only for an id
 * the confirmed subscription covers (wsSubscribed); any other read, and every
 * read while the socket is down, is a REST request. The cache is dropped with
 * the socket, as changes made while it was down never arrive.
 */
var watchedAt = {};
var cache = {};
var stateListeners = {};
var wsBackoffMs = WS_BACKOFF_MS;
var ws = null;
var wsAttempt = null;
var wsAuthed = false;
var wsReconnectTimer = null;
var wsNextId = 1;
// The subscription in force, and the one asked for and not yet answered.
var wsSubscribeId = 0;
var wsSubscribed = {};
var wsPending = null;
var wsResubTimer = null;
// A change to the watched ids while a subscription is unanswered waits for
// it; a refused one is not asked again until the socket reconnects. Where
// subscribe_trigger is refused as unauthorized (non-admin token), the socket
// falls back to subscribe_events (state_changed) once for its lifetime.
var wsResubAgain = false;
var wsRefused = false;
var wsEventsFallback = false;
// Home Assistant's own ping, for the Connection box's response time where
// reads come from the push and no longer measure it, and to notice a
// connection that died without closing.
var WS_PING_MS = 30000;
var wsPingTimer = null;
var wsPingSentAt = 0;
var wsPingId = 0;
// Commands sent over the socket that wait for their result (cameraHls), by id.
var wsCalls = {};
var WS_CALL_MS = 10000;
// The TV's device in Home Assistant, found by its MQTT identifier: Assist
// takes a request that names no room to be about that device's area.
var tvMqttId = null;
var tvDeviceId = '';

function isEnabled(ha) {
  if (!ha) return false;
  if (typeof ha.enabled === 'boolean') return ha.enabled;
  return !!(ha.url || ha.token);
}

function init(opts) {
  opts = opts || {};
  caOrigins = {};
  areaCache = null;
  areaWaiting = null;
  refusedFile = opts.stateDir ? path.join(opts.stateDir, 'ha-areas-refused.json') : '';
  areaRefused = readRefusal();
  var ha = (opts.config && opts.config.homeAssistant) || {};
  cfg = {
    enabled: isEnabled(ha),
    url: typeof ha.url === 'string' ? ha.url.replace(/\/+$/, '') : '',
    token: typeof ha.token === 'string' ? ha.token : '',
    tlsRejectUnauthorized: ha.tlsRejectUnauthorized !== false,
    updateMode: ha.updateMode === 'polling' ? 'polling' : 'websocket'
  };
  lastStatus = { ok: null, message: '', error: '', checkedAt: 0 };
  lastLatencyMs = null;
  lastReadAt = 0;
  watchedAt = {};
  cache = {};
  stateListeners = {};
  wsBackoffMs = typeof opts.wsBackoffMs === 'number' ? opts.wsBackoffMs : WS_BACKOFF_MS;
  tvMqttId = opts.tvMqttId || null;
  wsStop();
  applyUpdateMode();
}

function hasCredentials() {
  return !!(/^https?:\/\//i.test(cfg.url) && cfg.token);
}

function configured() {
  return !!(cfg.enabled && hasCredentials());
}

function originKey(parsed) {
  var protocol = String(parsed.protocol || '').toLowerCase();
  var port = parsed.port || (protocol === 'https:' ? 443 : 80);
  return protocol + '//' + String(parsed.hostname || '').toLowerCase() + ':' + port;
}

function rememberedCa(parsed) {
  if (!Object.prototype.hasOwnProperty.call(caOrigins, originKey(parsed))) return undefined;
  return readTrustedCa();
}

function rememberCa(parsed) {
  caOrigins[originKey(parsed)] = true;
}

function applyHttpsTrust(reqOpts, verifyTls, ca) {
  reqOpts.rejectUnauthorized = verifyTls;
  if (ca) reqOpts.ca = ca;
  if (tlsCurves) reqOpts.ecdhCurve = tlsCurves;
}

/**
 * Turns a low-level Node/OpenSSL socket failure into a clear message for logs
 * and the dashboard, hiding raw file paths and cipher/record stack strings.
 */
function formatRequestError(e, host, isHttps, verifyTls) {
  var code = /** @type {any} */ (e);
  var errCode = (code && code.code) ? String(code.code) : '';
  var errMsg = (e && e.message) ? String(e.message) : String(e || '');

  if (errCode === 'ECONNREFUSED') {
    return 'Home Assistant refused the connection at ' + host + '. Check the address and port.';
  }
  if (errCode === 'ENOTFOUND' || errCode === 'EAI_AGAIN') {
    return 'Could not find ' + host + ' on the network. Check the address.';
  }
  if (errCode === 'EHOSTUNREACH' || errCode === 'ENETUNREACH') {
    return 'Could not reach ' + host + ' on the network. Check the address and that Home Assistant is running.';
  }
  if (errCode === 'ETIMEDOUT') {
    return 'Home Assistant at ' + host + ' did not answer in time.';
  }
  if (isHttps) {
    if (/unrecognized name/i.test(errMsg)) {
      return 'The HTTPS server rejected the hostname ' + host + '. Use the domain name on its certificate, or http:// on the local network.';
    }
    if (/handshake failure|protocol version|unsupported protocol|no protocols available|no ciphers/i.test(errMsg)) {
      return 'Could not agree on an HTTPS protocol or cipher with ' + host + '. Try http:// on the local network, or allow TLS 1.2 on the proxy.';
    }
    if (/wrong version number|ssl3_get_record|packet length too long|http request/i.test(errMsg) || errCode === 'EPROTO') {
      return 'Home Assistant is not using HTTPS on this address. Try http:// instead.';
    }
    if (/socket hang up/i.test(errMsg) || errCode === 'ECONNRESET') {
      return 'Home Assistant closed the HTTPS connection. If it is not using HTTPS, try http:// instead.';
    }
    if (/^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|ERR_TLS_CERT_ALTNAME_INVALID)$/.test(errCode) || /certificate|self[- ]signed|altname/i.test(errMsg)) {
      return verifyTls
        ? 'Home Assistant\'s HTTPS certificate could not be verified. For a self-signed or LAN IP certificate, turn off Verify certificate.'
        : 'Home Assistant\'s HTTPS certificate was rejected.';
    }
  } else if (/socket hang up/i.test(errMsg) || errCode === 'ECONNRESET') {
    return 'Home Assistant closed the connection unexpectedly.';
  }

  var firstLine = errMsg.split('\n')[0].replace(/:?\.\.\/openssl[^\n]*/i, '').trim();
  return firstLine ? 'Could not reach Home Assistant (' + firstLine + ').' : 'Could not reach Home Assistant.';
}

/**
 * Performs a bounded GET request against Home Assistant's REST API and parses JSON.
 */
function requestHaJson(targetUrl, token, opts, cb) {
  var maxBytes = (opts && opts.maxBytes) || MAX_BYTES;
  var timeoutMs = (opts && opts.timeoutMs) || TIMEOUT_MS;
  var label = (opts && opts.label) || 'Home Assistant';
  var parsed = url.parse(targetUrl);
  var isHttps = parsed.protocol === 'https:';
  var lib = isHttps ? https : http;
  var verifyTls = opts && typeof opts.rejectUnauthorized === 'boolean'
    ? opts.rejectUnauthorized
    : (cfg.tlsRejectUnauthorized !== false);
  var answered = false;
  var startedAt = Date.now();
  var triedCaFallback = false;
  var currentReq = null;

  function fail(error, tooLarge, status) {
    if (answered) return;
    answered = true;
    var out = { ok: false, error: error };
    if (tooLarge) out.tooLarge = true;
    if (status) out.status = status;
    cb(out);
  }

  var method = (opts && opts.method) || 'GET';
  var payload = (opts && opts.body !== undefined) ? JSON.stringify(opts.body) : null;
  var headers = {
    'Accept': opts && opts.raw ? '*/*' : 'application/json'
  };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (payload !== null) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(payload, 'utf8');
  }

  function makeReqOpts(ca) {
    /** @type {https.RequestOptions} */
    var reqOpts = {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.path,
      method: method,
      headers: headers
    };
    if (isHttps) applyHttpsTrust(reqOpts, verifyTls, ca);
    return reqOpts;
  }

  function start(ca) {
    if (answered) return;
    var usedCa = !!ca;
    var req = lib.request(makeReqOpts(ca), function (res) {
      if (answered || req !== currentReq) {
        if (res && res.resume) res.resume();
        return;
      }
      if (isHttps && usedCa) rememberCa(parsed);
      var chunks = [];
      var bytes = 0;
      res.on('data', function (chunk) {
        if (answered) return;
        bytes += chunk.length;
        if (bytes <= maxBytes) return chunks.push(chunk);
        // Stop downloading the rest of an answer that will be refused anyway.
        if (res.statusCode >= 200 && res.statusCode < 300) {
          fail(label + ' answered more than ' + maxBytes + ' bytes', true);
          req.abort();
        }
      });
      res.on('end', function () {
        if (answered || req !== currentReq) return;
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return fail(res.statusCode === 401
            ? 'Home Assistant refused the token (401)'
            : (res.statusCode === 404 && opts && opts.entityId)
              ? 'no entity ' + opts.entityId + ' (404)'
              : 'Home Assistant answered ' + res.statusCode + (opts && opts.entityId ? ' for ' + opts.entityId : ''),
            false, res.statusCode);
        }
        if (bytes > maxBytes) return fail(label + ' answered more than ' + maxBytes + ' bytes', true);
        if (opts && opts.raw) {
          answered = true;
          return cb({ ok: true, body: Buffer.concat(chunks), type: String(res.headers['content-type'] || ''), ms: Date.now() - startedAt });
        }
        var body;
        try {
          // Joined as bytes first: a character split across two chunks would
          // otherwise decode as two replacement characters.
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch (e) {
          return fail(label + ' did not answer JSON');
        }
        answered = true;
        cb({ ok: true, body: body, ms: Date.now() - startedAt });
      });
    });
    currentReq = req;

    req.setTimeout(timeoutMs, function () {
      if (answered || req !== currentReq) return;
      answered = true;
      req.abort();
      cb({ ok: false, error: 'Home Assistant did not answer within ' + timeoutMs + ' ms' + (opts && opts.entityId ? ' for ' + opts.entityId : '') });
    });
    req.on('error', function (e) {
      if (answered || req !== currentReq) return;
      if (isHttps && verifyTls && !usedCa && !triedCaFallback && isCertificateRefused(e)) {
        var nextCa = readTrustedCa();
        if (nextCa && nextCa.length) {
          triedCaFallback = true;
          currentReq = null;
          return start(nextCa);
        }
      }
      fail(formatRequestError(e, parsed.hostname, isHttps, verifyTls));
    });
    if (payload !== null) req.write(payload);
    req.end();
  }

  start(rememberedCa(parsed));
}

/*
 * Relays a camera's live picture to res, as Home Assistant's MJPEG stream
 * (/api/camera_proxy_stream), so the TV's page gets it without the token.
 * Ends when either side does. cb(error) once, with '' when the stream
 * started; a stream that never starts is answered 502 here.
 *
 * The doorbell of the first install measured (a UniFi G4 Doorbell Pro) sent
 * 2 frames a second of about 108 KB, its first byte 0.1 s after the request.
 */
function streamCamera(entityId, req, res, cb, onFrame) {
  cb = cb || function () {};
  if (!configured()) {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    res.end('Home Assistant API not set up');
    return cb('not configured');
  }
  var parsed = url.parse(cfg.url + '/api/camera_proxy_stream/' + encodeURIComponent(entityId));
  var isHttps = parsed.protocol === 'https:';
  var lib = isHttps ? https : http;
  var verifyTls = cfg.tlsRejectUnauthorized !== false;
  var done = false;
  var piped = null;
  var current = null;
  var triedCaFallback = false;

  function writeFailure(code, text) {
    if (!res.headersSent) {
      res.writeHead(code, { 'Content-Type': 'text/plain' });
      res.end(text);
    } else {
      res.end();
    }
    cb(text);
  }

  function fail(code, text) {
    if (done) return;
    done = true;
    writeFailure(code, text);
  }

  function makeReqOpts(ca) {
    /** @type {https.RequestOptions} */
    var reqOpts = {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.path,
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + cfg.token }
    };
    if (isHttps) applyHttpsTrust(reqOpts, verifyTls, ca);
    return reqOpts;
  }

  function start(ca) {
    if (done) return;
    var usedCa = !!ca;
    var upstream = lib.request(makeReqOpts(ca), function (up) {
      if (done || upstream !== current) {
        if (up && up.resume) up.resume();
        return;
      }
      if (isHttps && usedCa) rememberCa(parsed);
      if (up.statusCode !== 200) {
        up.resume();
        return fail(502, 'Home Assistant answered ' + up.statusCode + ' for ' + entityId);
      }
      done = true;
      upstream.setTimeout(0);
      var ct = String(up.headers['content-type'] || 'multipart/x-mixed-replace');
      res.writeHead(200, {
        'Content-Type': ct,
        'Cache-Control': 'no-store'
      });
      if (typeof onFrame === 'function') {
        var bm = /boundary=([^;\s]+)/i.exec(ct);
        var boundary = bm ? bm[1].replace(/^"|"$/g, '') : '';
        if (boundary) {
          var tail = '';
          up.on('data', function (chunk) {
            var text = tail + chunk.toString('binary');
            var idx = 0;
            while ((idx = text.indexOf(boundary, idx)) !== -1) {
              onFrame();
              idx += boundary.length;
            }
            tail = text.length > boundary.length ? text.slice(text.length - boundary.length) : text;
          });
        }
      }
      piped = up;
      up.pipe(res);
      cb('');
    });
    current = upstream;
    upstream.setTimeout(TIMEOUT_MS, function () {
      if (done || upstream !== current) return;
      done = true;
      upstream.abort();
      writeFailure(504, 'Home Assistant did not start the camera within ' + TIMEOUT_MS + ' ms');
    });
    upstream.on('error', function (e) {
      if (done || upstream !== current) return;
      if (isHttps && verifyTls && !usedCa && !triedCaFallback && isCertificateRefused(e)) {
        var nextCa = readTrustedCa();
        if (nextCa && nextCa.length) {
          triedCaFallback = true;
          return start(nextCa);
        }
      }
      fail(502, formatRequestError(e, parsed.hostname, isHttps, verifyTls));
    });
    upstream.end();
  }

  // The page closed, or the response was ended here: nothing more is read
  // from Home Assistant. The final state is set before aborting so the abort
  // error cannot trigger a CA retry.
  function stop() {
    done = true;
    if (piped) piped.unpipe(res);
    if (current) current.abort();
  }
  req.on('close', stop);
  res.on('close', stop);
  res.on('finish', stop);
  start(rememberedCa(parsed));
}

/*
 * Home Assistant's HLS stream of a camera, as its dashboard plays it: cb('',
 * path), path the stream's folder ('/api/hls/<token>/'), or cb(why). Asked
 * over the socket (camera/stream), which has no REST equivalent, so it needs
 * updateMode "websocket" and the socket up. The stream's own token in the
 * path is all its files need: Home Assistant serves them without the API
 * token, and stops the stream once nothing has read it for a while.
 */
var HLS_FOLDER = /^\/api\/hls\/([a-f0-9]+)\/master_playlist\.m3u8$/;
function cameraHls(entityId, cb) {
  if (!ws || !wsAuthed) return cb('no websocket connection to Home Assistant');
  var id = wsNextId++;
  wsCalls[id] = {
    cb: function (err, result) {
      if (err) return cb(err);
      var m = HLS_FOLDER.exec(String(result && result.url || ''));
      cb(m ? '' : 'Home Assistant gave no HLS address', m ? '/api/hls/' + m[1] + '/' : undefined);
    },
    timer: setTimeout(function () {
      if (!wsCalls[id]) return;
      delete wsCalls[id];
      cb('Home Assistant did not start the stream within ' + WS_CALL_MS + ' ms');
    }, WS_CALL_MS)
  };
  if (wsCalls[id].timer.unref) wsCalls[id].timer.unref();
  wsSend(ws, { id: id, type: 'camera/stream', entity_id: entityId, format: 'hls' });
}

/*
 * A command over the socket that answers once: cb('', result) or cb(why).
 */
function wsCommand(message, cb) {
  if (!ws || !wsAuthed) return cb('no websocket connection to Home Assistant');
  var id = wsNextId++;
  wsCalls[id] = {
    cb: cb,
    timer: setTimeout(function () {
      if (!wsCalls[id]) return;
      delete wsCalls[id];
      cb('Home Assistant did not answer ' + message.type + ' within ' + WS_CALL_MS + ' ms');
    }, WS_CALL_MS)
  };
  if (wsCalls[id].timer.unref) wsCalls[id].timer.unref();
  message.id = id;
  wsSend(ws, message);
}

// Home Assistant has no command for one device by its identifier, so its list is read.
function findTvDevice() {
  var mqttId = tvMqttId ? tvMqttId() : '';
  if (!mqttId) return;
  wsCommand({ type: 'config/device_registry/list' }, function (err, devices) {
    if (err || !Array.isArray(devices)) return;
    devices.forEach(function (d) {
      if ((d.identifiers || []).some(function (i) { return i[0] === 'mqtt' && i[1] === mqttId; })) tvDeviceId = d.id;
    });
  });
}

// Subscriptions that send events after their result (camera/webrtc/offer), by id.
var wsSubs = {};

/*
 * A camera's WebRTC session through Home Assistant (camera/webrtc/offer), as
 * its dashboard plays a camera with no HLS stream, such as a Ring live view.
 * onEvent(ev) gets each event: { type: 'session', session_id }, { type:
 * 'answer', answer }, { type: 'candidate', candidate }, { type: 'error',
 * code, message }, or { type: 'closed', message } when the socket goes.
 * Returns stop(), which ends the subscription.
 */
function cameraWebRtc(entityId, offer, onEvent) {
  if (!ws || !wsAuthed) { onEvent({ type: 'error', message: 'no websocket connection to Home Assistant' }); return function () {}; }
  var id = wsNextId++;
  var live = true;
  wsSubs[id] = onEvent;
  wsCalls[id] = {
    cb: function (err) { if (err && live) { live = false; delete wsSubs[id]; onEvent({ type: 'error', message: err }); } },
    timer: setTimeout(function () {
      if (!wsCalls[id]) return;
      var call = wsCalls[id];
      delete wsCalls[id];
      call.cb('Home Assistant did not take the WebRTC offer within ' + WS_CALL_MS + ' ms');
    }, WS_CALL_MS)
  };
  if (wsCalls[id].timer.unref) wsCalls[id].timer.unref();
  wsSend(ws, { id: id, type: 'camera/webrtc/offer', entity_id: entityId, offer: offer });
  return function stop() {
    if (!live) return;
    live = false;
    delete wsSubs[id];
    if (ws && wsAuthed) wsSend(ws, { id: wsNextId++, type: 'unsubscribe_events', subscription: id });
  };
}

/*
 * One run of Home Assistant's Assist pipeline from speech (assist_pipeline/run
 * from the stt stage to the intent stage), for lib/havoice: what Home Assistant
 * heard is acted on as any Assist request is, with the pipeline the owner
 * chose there. Audio is 16 kHz, 16-bit mono PCM, sent as binary frames headed
 * by the handler id run-start gives; audio sent before then is held. end()
 * sends the empty frame that tells Home Assistant the speech is over.
 * onEvent(ev) gets each pipeline event ({ type, data }), then { type: 'error',
 * message } should the run be refused or the socket go. Returns { audio(buf),
 * end(), stop() }.
 */
function assistRun(options, onEvent) {
  options = options || {};
  var live = true, handler = null, held = [], ended = false;
  var idle = { audio: function () {}, end: function () {}, stop: function () {} };
  if (!ws || !wsAuthed) {
    onEvent({ type: 'error', message: msg('srv.haVoice.notConnected', 'Home Assistant is not connected') });
    return idle;
  }
  var id = wsNextId++;
  function finish() {
    live = false;
    delete wsSubs[id];
    held = [];
  }
  function frame(buf) {
    if (!ws || !wsAuthed || handler === null) return;
    var head = allocBuffer(1);
    head[0] = handler;
    try { ws.write(encodeWsFrame(Buffer.concat([head, buf]), 2)); } catch (e) { /* closing anyway */ }
  }
  wsSubs[id] = function (ev) {
    if (!live) return;
    if (ev.type === 'run-start') {
      var data = ev.data || {};
      handler = data.runner_data && typeof data.runner_data.stt_binary_handler_id === 'number' ? data.runner_data.stt_binary_handler_id : null;
      held.forEach(frame);
      held = [];
      if (ended) frame(allocBuffer(0));
    }
    if (ev.type === 'run-end' || ev.type === 'closed') finish();
    if (ev.type === 'closed') return onEvent({ type: 'error', message: ev.message });
    onEvent(ev);
    // Voice switched on, or the TV announced, since the socket opened: known for the next request.
    if (ev.type === 'run-end' && !tvDeviceId) findTvDevice();
  };
  wsCalls[id] = {
    cb: function (err) {
      if (err && live) {
        finish();
        onEvent({ type: 'error', message: err });
      }
    },
    timer: setTimeout(function () {
      if (!wsCalls[id]) return;
      var call = wsCalls[id];
      delete wsCalls[id];
      call.cb('Home Assistant did not start the voice pipeline within ' + WS_CALL_MS + ' ms');
    }, WS_CALL_MS)
  };
  if (wsCalls[id].timer.unref) wsCalls[id].timer.unref();
  var run = { id: id, type: 'assist_pipeline/run', start_stage: 'stt', end_stage: options.tts ? 'tts' : 'intent',
    // The key's release ends the speech, not Home Assistant's silence detection,
    // which ended a request at a pause between words (0.7 s of quiet).
    input: { sample_rate: options.sampleRate || 16000, no_vad: true }, timeout: options.timeoutSec || 30 };
  if (options.conversationId) run.conversation_id = options.conversationId;
  if (options.pipeline) run.pipeline = options.pipeline;
  if (tvDeviceId) run.device_id = tvDeviceId;
  wsSend(ws, run);
  return {
    // Large chunks are cut to stay inside a 16-bit frame length.
    audio: function (buf) {
      if (!live || ended || !buf || !buf.length) return;
      for (var i = 0; i < buf.length; i += 8192) {
        var part = buf.slice(i, i + 8192);
        if (handler === null) held.push(part);
        else frame(part);
      }
    },
    end: function () {
      if (!live || ended) return;
      ended = true;
      if (handler !== null) frame(allocBuffer(0));
    },
    stop: function () {
      if (!live) return;
      finish();
      if (ws && wsAuthed) wsSend(ws, { id: wsNextId++, type: 'unsubscribe_events', subscription: id });
    }
  };
}

/*
 * Home Assistant's Assist pipelines, for Home Assistant voice's choice:
 * cb(err, { pipelines: [{ id, name, language }], preferred }) with err '' when
 * it answered.
 */
function assistPipelines(cb) {
  wsCommand({ type: 'assist_pipeline/pipeline/list' }, function (err, result) {
    if (err) return cb(err, null);
    var list = result && Array.isArray(result.pipelines) ? result.pipelines : [];
    cb('', {
      pipelines: list.filter(function (pl) { return pl && typeof pl.id === 'string'; }).map(function (pl) {
        return {
          id: pl.id,
          name: typeof pl.name === 'string' && pl.name ? pl.name : pl.id,
          language: typeof pl.language === 'string' ? pl.language : '',
          tts: !!(typeof pl.tts_engine === 'string' && pl.tts_engine)
        };
      }),
      preferred: result && typeof result.preferred_pipeline === 'string' ? result.preferred_pipeline : ''
    });
  });
}

/*
 * A media player's picture, the album cover of what it plays, through Home
 * Assistant's own proxy for it, which takes the token as any other request
 * does: cb({ ok, body: Buffer, type }) or cb({ ok: false, error }).
 */
var PICTURE_MAX_BYTES = 1536 * 1024;
function mediaPicture(entityId, cb) {
  if (!/^media_player\.[a-z0-9_]+$/.test(String(entityId || ''))) return cb({ ok: false, error: 'not a media player' });
  if (!configured()) return cb({ ok: false, error: 'Home Assistant is not configured' });
  requestHaJson(cfg.url + '/api/media_player_proxy/' + entityId, cfg.token,
    { raw: true, maxBytes: PICTURE_MAX_BYTES, label: entityId + "'s picture", entityId: entityId }, cb);
}

// Text-to-speech audio Home Assistant made (an /api/tts_proxy/ address), as { ok, body, type }.
var TTS_MAX_BYTES = 4 * 1024 * 1024;
function ttsAudio(rel, cb) {
  if (!configured()) return cb({ ok: false, error: 'Home Assistant is not configured' });
  var full = resolveUrl(rel);
  if (!/^https?:\/\//i.test(full)) return cb({ ok: false, error: 'not an address' });
  // Home Assistant may name another address for it, which gets no token.
  requestHaJson(full, sameOrigin(full, cfg.url) ? cfg.token : '', { raw: true, maxBytes: TTS_MAX_BYTES, label: 'the spoken reply' }, cb);
}

function sameOrigin(a, b) {
  var x = url.parse(a), y = url.parse(b);
  function port(u) { return u.port || (u.protocol === 'https:' ? '443' : '80'); }
  return x.protocol === y.protocol && x.hostname === y.hostname && port(x) === port(y);
}

function resolveUrl(rel) {
  if (typeof rel !== 'string' || !rel) return '';
  if (/^https?:\/\//i.test(rel)) return rel;
  if (rel.charAt(0) === '/' && cfg && cfg.url) return cfg.url + rel;
  return rel;
}

// The TV's own ICE candidate for a session cameraWebRtc started.
function cameraWebRtcCandidate(entityId, sessionId, candidate, cb) {
  wsCommand({ type: 'camera/webrtc/candidate', entity_id: entityId, session_id: sessionId, candidate: candidate }, cb || function () {});
}

// The ICE servers and options Home Assistant gives a camera's WebRTC client.
function cameraWebRtcConfig(entityId, cb) {
  wsCommand({ type: 'camera/webrtc/get_client_config', entity_id: entityId }, cb);
}

/*
 * How Home Assistant's dashboard can play a camera (camera/capabilities):
 * cb('', types), types such as ['hls', 'web_rtc'], or cb(why).
 */
function cameraStreamTypes(entityId, cb) {
  wsCommand({ type: 'camera/capabilities', entity_id: entityId }, function (err, result) {
    if (err) return cb(err);
    var types = result && result.frontend_stream_types;
    cb('', Array.isArray(types) ? types.filter(function (t) { return typeof t === 'string'; }) : []);
  });
}

// The files of Home Assistant's HLS stream, as it names them in its playlists.
var HLS_WAIT_MS = 30000;
var HLS_FILE = /^(master_playlist\.m3u8|playlist\.m3u8|init\.mp4|segment\/\d+(\.\d+)?\.m4s)$/;

/*
 * Relays one file of a camera's HLS stream (folder from cameraHls) to res.
 * query carries a low-latency playlist's _HLS_msn and _HLS_part, which Home
 * Assistant holds the answer for until that part exists.
 */
function relayHls(folder, file, query, req, res) {
  if (!configured() || !/^\/api\/hls\/[a-f0-9]+\/$/.test(folder) || !HLS_FILE.test(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }
  var q = [];
  ['_HLS_msn', '_HLS_part'].forEach(function (k) {
    if (query && /^\d{1,9}$/.test(String(query[k]))) q.push(k + '=' + query[k]);
  });
  var parsed = url.parse(cfg.url + folder + file + (q.length ? '?' + q.join('&') : ''));
  var isHttps = parsed.protocol === 'https:';
  var lib = isHttps ? https : http;
  var verifyTls = cfg.tlsRejectUnauthorized !== false;
  var replied = false;
  var responded = false;
  var current = null;
  var triedCaFallback = false;

  function fail() {
    if (replied) return;
    replied = true;
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end();
  }

  function makeReqOpts(ca) {
    /** @type {https.RequestOptions} */
    var reqOpts = { hostname: parsed.hostname, port: parsed.port || (isHttps ? 443 : 80), path: parsed.path, method: 'GET' };
    if (isHttps) applyHttpsTrust(reqOpts, verifyTls, ca);
    return reqOpts;
  }

  function start(ca) {
    if (replied) return;
    var usedCa = !!ca;
    var upstream = lib.request(makeReqOpts(ca), function (up) {
      if (replied || responded || upstream !== current) {
        if (up && up.resume) up.resume();
        return;
      }
      if (isHttps && usedCa) rememberCa(parsed);
      responded = true;
      upstream.setTimeout(0);
      var headers = { 'Cache-Control': 'no-store' };
      if (up.headers['content-type']) headers['Content-Type'] = up.headers['content-type'];
      // Home Assistant gzips its playlists whether or not that was asked for,
      // and the TV's player reads them only plain.
      var coding = String(up.headers['content-encoding'] || '').toLowerCase();
      var body = coding === 'gzip' ? up.pipe(zlib.createGunzip()) : coding === 'deflate' ? up.pipe(zlib.createInflate()) : up;
      if (body === up && up.headers['content-length']) headers['Content-Length'] = up.headers['content-length'];
      body.on('error', function () { res.end(); });
      res.writeHead(up.statusCode === 200 ? 200 : up.statusCode === 404 ? 404 : 502, headers);
      body.pipe(res);
    });
    current = upstream;
    // Home Assistant holds the first playlist until the stream's first segment
    // exists, which waits for the camera's next keyframe, and a low-latency
    // playlist until its part does.
    upstream.setTimeout(HLS_WAIT_MS, function () {
      if (replied || responded || upstream !== current) return;
      replied = true;
      upstream.abort();
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end();
    });
    upstream.on('error', function (e) {
      if (replied || upstream !== current) return;
      if (!responded && isHttps && verifyTls && !usedCa && !triedCaFallback && isCertificateRefused(e)) {
        var nextCa = readTrustedCa();
        if (nextCa && nextCa.length) {
          triedCaFallback = true;
          return start(nextCa);
        }
      }
      if (responded) {
        replied = true;
        res.end();
        return;
      }
      fail();
    });
    upstream.end();
  }

  res.on('close', function () {
    replied = true;
    if (current) current.abort();
  });
  start(rememberedCa(parsed));
}

// A cache entry as read() hands it back, or null for one not yet seeded.
function fromCache(entityId) {
  var hit = cache[entityId];
  if (!hit) return null;
  return { ok: true, entity: entityId, state: hit.state, attributes: hit.attributes, updated: hit.updated, changed: hit.changed || '' };
}

// Whether read() may answer entityId from the cache rather than asking Home
// Assistant: only while the socket's subscription covers it, so the push
// keeps it current. A cache entry has to exist too; the subscription seeds one.
function cacheIsLive(entityId) {
  return cfg.updateMode === 'websocket' && wsAuthed && wsSubscribed[entityId] === true;
}

function stateSignature(result) {
  if (!result || !result.ok) return 'error:' + ((result && result.error) || 'unknown');
  return JSON.stringify([result.state, result.attributes || {}, result.updated || '', result.changed || '']);
}

function notifyStateListener(entityId, watcher, result) {
  var signature = stateSignature(result);
  if (watcher.signature === signature) return;
  watcher.signature = signature;
  try {
    watcher.onState(result);
  } catch (e) {
    console.error('haentity: state listener for ' + entityId + ' failed: ' + e.message);
  }
}

function notifyState(entityId, result) {
  var listeners = stateListeners[entityId];
  if (!listeners) return;
  listeners.slice().forEach(function (watcher) {
    notifyStateListener(entityId, watcher, result);
  });
}

/*
 * Fetches entityId from Home Assistant directly, bypassing the cache, and
 * caches a successful answer. Shared by read()'s cache miss and the seed
 * reads once a subscription is confirmed.
 */
function fetchAndCache(entityId, cb) {
  requestHaJson(cfg.url + '/api/states/' + entityId, cfg.token, { maxBytes: MAX_BYTES, label: entityId, entityId: entityId }, function (r) {
    if (!r.ok) {
      if (!/^no entity /.test(r.error || '')) {
        lastStatus = { ok: false, message: '', error: r.error || 'Error', checkedAt: Date.now() };
      }
      notifyState(entityId, r);
      return cb(r);
    }
    lastStatus = { ok: true, message: lastStatus.message || 'Connected to Home Assistant', error: '', checkedAt: Date.now() };
    lastLatencyMs = r.ms;
    lastReadAt = Date.now();
    var body = r.body;
    if (!body || typeof body.state !== 'string') return cb({ ok: false, error: entityId + ' has no state' });
    var entity = {
      ok: true,
      entity: entityId,
      state: body.state,
      attributes: body.attributes && typeof body.attributes === 'object' ? body.attributes : {},
      updated: typeof body.last_updated === 'string' ? body.last_updated : '',
      // When the state itself last changed, as Home Assistant's card shows it.
      changed: typeof body.last_changed === 'string' ? body.last_changed : ''
    };
    // A change pushed while this request was out is newer than its answer.
    var held = cache[entityId];
    if (held && held.updated && entity.updated && held.updated > entity.updated) return cb(fromCache(entityId));
    cache[entityId] = { state: entity.state, attributes: entity.attributes, updated: entity.updated, changed: entity.changed };
    notifyState(entityId, entity);
    cb(entity);
  });
}

/*
 * read(entityId, cb) - cb({ ok: true, entity, state, attributes }) with the
 * entity as Home Assistant reports it, or cb({ ok: false, error }) in words fit
 * for a log line. The token is never included in an error.
 */
function read(entityId, cb) {
  cb = cb || function () {};
  if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(String(entityId || ''))) {
    return cb({ ok: false, error: 'not an entity id: ' + String(entityId).slice(0, 60) });
  }
  if (!configured()) {
    return cb({
      ok: false,
      error: msg('srv.ha.notConfiguredWhere', 'Home Assistant is not configured: set it in the MQTT tab or config.json')
    });
  }
  var known = Object.prototype.hasOwnProperty.call(watchedAt, entityId);
  watchedAt[entityId] = Date.now();
  if (cacheIsLive(entityId)) {
    var hit = fromCache(entityId);
    if (hit) {
      lastReadAt = Date.now();
      notifyState(entityId, hit);
      return cb(hit);
    }
  }
  if (!known || (wsAuthed && !wsSubscribed[entityId])) wsScheduleResubscribe();
  fetchAndCache(entityId, cb);
}

/*
 * Watches one entity's state and attributes. The initial read and later
 * WebSocket pushes use the same callback; read() keeps the watch current when
 * the WebSocket is unavailable or polling mode is selected.
 */
function watchState(entityId, onState) {
  var id = String(entityId || '');
  if (typeof onState !== 'function') throw new TypeError('a state listener is required');
  if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id)) {
    onState({ ok: false, error: 'not an entity id' });
    return function () {};
  }
  var watcher = { onState: onState, signature: null };
  if (!stateListeners[id]) stateListeners[id] = [];
  stateListeners[id].push(watcher);
  watchedAt[id] = Date.now();
  read(id, function (result) {
    notifyStateListener(id, watcher, result);
  });
  return function () {
    var listeners = stateListeners[id];
    if (!listeners) return;
    var index = listeners.indexOf(watcher);
    if (index !== -1) listeners.splice(index, 1);
    if (!listeners.length) delete stateListeners[id];
  };
}

function update(ha) {
  ha = ha || {};
  if (typeof ha.enabled === 'boolean') cfg.enabled = ha.enabled;
  else if ((typeof ha.url === 'string' && ha.url) || (typeof ha.token === 'string' && ha.token)) cfg.enabled = true;
  if (typeof ha.url === 'string') cfg.url = ha.url.replace(/\/+$/, '');
  if (typeof ha.token === 'string') cfg.token = ha.token;
  if (typeof ha.tlsRejectUnauthorized === 'boolean') cfg.tlsRejectUnauthorized = ha.tlsRejectUnauthorized;
  if (ha.updateMode === 'websocket' || ha.updateMode === 'polling') cfg.updateMode = ha.updateMode;
  lastStatus = { ok: null, message: '', error: '', checkedAt: 0 };
  lastLatencyMs = null;
  lastReadAt = 0;
  // A new address or token: the open socket was made with the old ones.
  wsStop();
  wsBackoffMs = WS_BACKOFF_MS;
  applyUpdateMode();
}

// Drops a watched id nothing has asked for in a while, so a removed bar
// entity or an old screen saver's reading stops being pushed to. Returns
// whether any was dropped.
function forgetStaleWatches() {
  var cutoff = Date.now() - WATCH_TTL_MS;
  var dropped = false;
  for (var id in watchedAt) {
    if (stateListeners[id] && stateListeners[id].length) continue;
    if (watchedAt[id] < cutoff) {
      delete watchedAt[id];
      delete cache[id];
      dropped = true;
    }
  }
  return dropped;
}

function watchedIds() {
  var ids = [];
  for (var id in watchedAt) ids.push(id);
  return ids;
}

// ------------------------------------------------------------ websocket push

function bufferFromString(text) {
  var buffer = allocBuffer(Buffer.byteLength(text, 'utf8'));
  buffer.write(text, 0, buffer.length, 'utf8');
  return buffer;
}

// One client frame (text by default), masked as the protocol requires.
function encodeWsFrame(payload, opcode) {
  var length = payload.length;
  var headerLength = length < 126 ? 2 : 4;
  var frame = allocBuffer(headerLength + 4 + length);
  var mask = crypto.randomBytes(4);
  frame[0] = 0x80 | (opcode || 1);
  if (length < 126) frame[1] = 0x80 | length;
  else {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(length, 2);
  }
  mask.copy(frame, headerLength);
  for (var i = 0; i < length; i++) frame[headerLength + 4 + i] = payload[i] ^ mask[i % 4];
  return frame;
}

/*
 * Takes Home Assistant's own (unmasked) frames in as they arrive. onFrame
 * (opcode, payload) is called for each whole message, with a fragmented one
 * joined; it returns false once the socket is no use.
 */
function WsFrameReader(onFrame) {
  // Two header bytes, up to eight length bytes and an optional four-byte mask.
  this.header = allocBuffer(14);
  this.headerUsed = 0;
  this.headerSize = 2;
  this.payload = null;
  this.used = 0;
  this.fragments = [];
  this.fragmentOpcode = 0;
  this.onFrame = onFrame;
}

WsFrameReader.prototype.startFrame = function () {
  var b = this.header;
  var length = b[1] & 0x7f;
  if (length === 126) length = b.readUInt16BE(2);
  else if (length === 127) {
    if (b.readUInt32BE(2) !== 0) return false;
    length = b.readUInt32BE(6);
  }
  if (length > MAX_LIST_BYTES) return false;
  this.payload = allocBuffer(length);
  this.used = 0;
  return true;
};

WsFrameReader.prototype.finishFrame = function () {
  var b = this.header, payload = this.payload;
  var finalFragment = (b[0] & 0x80) !== 0;
  var opcode = b[0] & 0x0f;
  if (b[1] & 0x80) {
    var maskOffset = this.headerSize - 4;
    for (var i = 0; i < payload.length; i++) payload[i] ^= b[maskOffset + (i % 4)];
  }
  this.payload = null;
  this.headerUsed = 0;
  this.headerSize = 2;

  // Control frames can arrive between the parts of a fragmented message.
  if (opcode >= 8) return this.onFrame(opcode, payload) !== false;
  if (opcode !== 0) {
    this.fragments.length = 0;
    this.fragmentOpcode = opcode;
    if (finalFragment) return this.onFrame(opcode, payload) !== false;
  }
  this.fragments.push(payload);
  if (!finalFragment) return true;
  var whole = Buffer.concat(this.fragments);
  this.fragments = [];
  return this.onFrame(this.fragmentOpcode, whole) !== false;
};

WsFrameReader.prototype.push = function (chunk) {
  var at = 0;
  while (at < chunk.length) {
    if (!this.payload) {
      while (this.headerUsed < this.headerSize) {
        if (at === chunk.length) return true;
        this.header[this.headerUsed++] = chunk[at++];
        if (this.headerUsed === 2) {
          var size = this.header[1] & 0x7f;
          this.headerSize += size === 126 ? 2 : size === 127 ? 8 : 0;
          if (this.header[1] & 0x80) this.headerSize += 4;
        }
      }
      if (!this.startFrame()) return false;
    }
    // Fill one frame across reads instead of copying the prefix again on every chunk.
    var count = Math.min(chunk.length - at, this.payload.length - this.used);
    if (count) chunk.copy(this.payload, this.used, at, at + count);
    this.used += count;
    at += count;
    if (this.used === this.payload.length && !this.finishFrame()) return false;
  }
  return true;
};

function wsSend(socket, message) {
  try { socket.write(encodeWsFrame(bufferFromString(JSON.stringify(message)))); } catch (e) { /* closing anyway */ }
}

// A ping still unanswered when the next is due means the connection is gone.
function wsPing() {
  if (!ws || !wsAuthed) return;
  if (wsPingSentAt) return wsScheduleReconnect();
  if (forgetStaleWatches()) wsScheduleResubscribe();
  wsPingId = wsNextId++;
  wsPingSentAt = Date.now();
  wsSend(ws, { id: wsPingId, type: 'ping' });
}

function wsStop() {
  clearTimeout(wsReconnectTimer);
  wsReconnectTimer = null;
  var attempt = wsAttempt;
  wsAttempt = null;
  if (attempt) attempt.abort();
  clearInterval(wsPingTimer);
  wsPingTimer = null;
  wsPingSentAt = 0;
  wsAuthed = false;
  tvDeviceId = '';
  clearTimeout(wsResubTimer);
  wsResubTimer = null;
  wsSubscribeId = 0;
  wsSubscribed = {};
  wsPending = null;
  wsResubAgain = false;
  wsRefused = false;
  wsEventsFallback = false;
  var subs = wsSubs;
  wsSubs = {};
  Object.keys(subs).forEach(function (id) { subs[id]({ type: 'closed', message: 'the connection to Home Assistant closed' }); });
  var calls = wsCalls;
  wsCalls = {};
  Object.keys(calls).forEach(function (id) {
    clearTimeout(calls[id].timer);
    calls[id].cb('the connection to Home Assistant closed');
  });
  // Changes made while the socket was down never arrive, so nothing cached
  // before it is trusted after it: reads go to REST until it is back.
  cache = {};
  if (ws) {
    var socket = ws;
    ws = null;
    socket.removeAllListeners();
    try { socket.destroy(); } catch (e) {}
  }
}

function wsScheduleReconnect() {
  // error then close on the same dead socket would otherwise double the
  // backoff and schedule two reconnects for one drop.
  if (wsReconnectTimer) return;
  wsStop();
  if (cfg.updateMode !== 'websocket' || !configured()) return;
  wsReconnectTimer = setTimeout(wsConnect, wsBackoffMs);
  if (wsReconnectTimer.unref) wsReconnectTimer.unref();
  wsBackoffMs = Math.min(wsBackoffMs * 2, WS_MAX_BACKOFF_MS);
}

/*
 * Subscribes to a state trigger for every watched id, so Home Assistant sends
 * a change to one of those (its state or any attribute) and nothing else. The
 * new subscription is asked for before the old one is dropped, so no change
 * falls between them. subscribe_trigger is in Home Assistant's documented
 * WebSocket API (admin-only in Home Assistant); on an unauthorized refusal the
 * socket falls back to subscribe_events (state_changed) and filters locally to
 * watched ids.
 */
function wsResubscribe() {
  wsResubTimer = null;
  if (!ws || !wsAuthed || wsRefused) return;
  if (wsPending) { wsResubAgain = true; return; }
  forgetStaleWatches();
  var ids = watchedIds();
  var old = wsSubscribeId;
  if (!ids.length) {
    if (old) wsSend(ws, { id: wsNextId++, type: 'unsubscribe_events', subscription: old });
    wsSubscribeId = 0;
    wsSubscribed = {};
    wsPending = null;
    return;
  }
  if (wsEventsFallback && old) {
    var prev = wsSubscribed;
    wsSubscribed = {};
    for (var i = 0; i < ids.length; i++) {
      wsSubscribed[ids[i]] = true;
      if (!prev[ids[i]]) fetchAndCache(ids[i], function () {});
    }
    return;
  }
  var id = wsNextId++;
  if (wsEventsFallback) {
    wsPending = { id: id, ids: ids, old: 0, mode: 'events' };
    wsSend(ws, { id: id, type: 'subscribe_events', event_type: 'state_changed' });
    return;
  }
  wsPending = { id: id, ids: ids, old: old, mode: 'trigger' };
  wsSend(ws, { id: id, type: 'subscribe_trigger', trigger: { platform: 'state', entity_id: ids } });
}

function wsScheduleResubscribe() {
  if (!ws || !wsAuthed || wsRefused || wsResubTimer) return;
  wsResubTimer = setTimeout(wsResubscribe, RESUBSCRIBE_MS);
  if (wsResubTimer.unref) wsResubTimer.unref();
}

// Home Assistant's answer to subscribe_trigger or subscribe_events.
function wsSubscribeResult(message) {
  var pending = wsPending;
  wsPending = null;
  var again = wsResubAgain;
  wsResubAgain = false;
  if (!message.success) {
    if (pending.mode === 'trigger' && message.error && message.error.code === 'unauthorized') {
      console.log('haentity: subscribe_trigger is unauthorized (non-admin token); falling back to state_changed events');
      wsEventsFallback = true;
      wsResubscribe();
      return;
    }
    var why = message.error && message.error.message ? message.error.message : 'no reason given';
    console.error('haentity: Home Assistant refused the state subscription (' + why + '); reads stay with REST');
    wsRefused = true;
    return;
  }
  if (again) wsScheduleResubscribe();
  var was = wsSubscribed;
  wsSubscribeId = pending.id;
  wsSubscribed = {};
  for (var i = 0; i < pending.ids.length; i++) wsSubscribed[pending.ids[i]] = true;
  if (pending.old) wsSend(ws, { id: wsNextId++, type: 'unsubscribe_events', subscription: pending.old });
  // An id read over REST before it was covered may have changed since:
  // read once more, now that a later change will be pushed.
  for (var j = 0; j < pending.ids.length; j++) {
    if (!was[pending.ids[j]]) fetchAndCache(pending.ids[j], function () {});
  }
}

// cache[entity_id] from a state trigger's to_state or state_changed's new_state, for a watched id.
function wsHandleEvent(message) {
  var ev = message && message.event;
  if (!ev) return;
  var entityId, newState;
  if (ev.variables && ev.variables.trigger) {
    entityId = ev.variables.trigger.entity_id;
    newState = ev.variables.trigger.to_state;
  } else if (ev.event_type === 'state_changed' && ev.data) {
    entityId = ev.data.entity_id;
    newState = ev.data.new_state;
  }
  if (typeof entityId !== 'string' || !Object.prototype.hasOwnProperty.call(watchedAt, entityId)) return;
  if (!newState || typeof newState.state !== 'string') {
    delete cache[entityId];
    notifyState(entityId, { ok: false, error: 'Home Assistant returned no state for ' + entityId });
    return;
  }
  var result = {
    ok: true,
    entity: entityId,
    state: newState.state,
    attributes: newState.attributes && typeof newState.attributes === 'object' ? newState.attributes : {},
    updated: typeof newState.last_updated === 'string' ? newState.last_updated : '',
    changed: typeof newState.last_changed === 'string' ? newState.last_changed : ''
  };
  cache[entityId] = {
    state: newState.state,
    attributes: result.attributes,
    updated: result.updated,
    changed: result.changed
  };
  notifyState(entityId, result);
}

function wsConnect() {
  wsReconnectTimer = null;
  if (cfg.updateMode !== 'websocket' || !configured() || ws) return;
  var openedUrl = cfg.url;
  var parsed = url.parse(cfg.url);
  var isHttps = parsed.protocol === 'https:';
  var lib = isHttps ? https : http;
  var verifyTls = cfg.tlsRejectUnauthorized !== false;
  var triedCaFallback = false;
  var current = null;
  var attempt = {
    stopped: false,
    req: null,
    abort: function () {
      attempt.stopped = true;
      var req = attempt.req;
      attempt.req = null;
      if (req) { try { req.abort(); } catch (e) {} }
    }
  };
  wsAttempt = attempt;

  function makeReqOpts(ca) {
    /** @type {https.RequestOptions} */
    var reqOpts = {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      // Behind a reverse proxy at a path, as the REST calls are (cfg.url + '/api/...').
      path: (parsed.pathname || '').replace(/\/+$/, '') + '/api/websocket',
      headers: {
        Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64')
      },
      agent: false
    };
    if (isHttps) applyHttpsTrust(reqOpts, verifyTls, ca);
    return reqOpts;
  }

  function connect(ca) {
    if (attempt.stopped) return;
    var usedCa = !!ca;
    var req = lib.request(makeReqOpts(ca));
    attempt.req = req;
    current = req;
    req.on('upgrade', function (res, socket, head) {
      if (attempt.stopped || req !== current || cfg.updateMode !== 'websocket' || cfg.url !== openedUrl || !configured()) {
        return socket.destroy();
      }
      // The request handed its socket to ws; aborting it on stop would hit the
      // upgraded socket, which wsStop destroys itself.
      attempt.req = null;
      if (isHttps && usedCa) rememberCa(parsed);
      ws = socket;
      var reader = new WsFrameReader(function (opcode, payload) {
        // A protocol ping is answered with a pong frame carrying its payload,
        // or the server's heartbeat closes the connection.
        if (opcode === 9) { try { ws.write(encodeWsFrame(payload, 10)); } catch (e) {} return true; }
        if (opcode === 8) { wsScheduleReconnect(); return false; }
        if (opcode !== 1) return true;
        var message = null;
        try { message = JSON.parse(payload.toString('utf8')); } catch (e) { return true; }
        if (message.type === 'auth_required') {
          wsSend(ws, { type: 'auth', access_token: cfg.token });
        } else if (message.type === 'auth_ok') {
          wsAuthed = true;
          wsBackoffMs = WS_BACKOFF_MS;
          wsResubscribe();
          findTvDevice();
          wsPing();
          clearInterval(wsPingTimer);
          wsPingTimer = setInterval(wsPing, WS_PING_MS);
          if (wsPingTimer.unref) wsPingTimer.unref();
        } else if (message.type === 'pong' && message.id === wsPingId && wsPingSentAt) {
          lastLatencyMs = Date.now() - wsPingSentAt;
          wsPingSentAt = 0;
          lastStatus = { ok: true, message: lastStatus.message || 'Connected to Home Assistant', error: '', checkedAt: Date.now() };
        } else if (message.type === 'auth_invalid') {
          console.error('haentity: Home Assistant refused the websocket token');
          wsScheduleReconnect();
          return false;
        } else if (message.type === 'result' && wsPending && message.id === wsPending.id) {
          wsSubscribeResult(message);
        } else if (message.type === 'result' && wsCalls[message.id]) {
          var call = wsCalls[message.id];
          delete wsCalls[message.id];
          clearTimeout(call.timer);
          if (message.success) call.cb('', message.result);
          else call.cb((message.error && message.error.message) || 'refused');
        } else if (message.type === 'event' && wsSubs[message.id]) {
          wsSubs[message.id](message.event || {});
        } else if (message.type === 'event') {
          wsHandleEvent(message);
        }
        return true;
      });
      function receive(chunk) {
        if (!reader.push(chunk) && ws === socket) wsScheduleReconnect();
      }
      socket.on('data', receive);
      socket.on('error', wsScheduleReconnect);
      socket.on('close', wsScheduleReconnect);
      // Bytes the server wrote right after its 101 response can arrive in the
      // same packet, already consumed by the HTTP parser rather than left for
      // a 'data' event.
      if (head && head.length) receive(head);
    });
    req.on('response', function (res) {
      res.resume();
      if (attempt.stopped || req !== current) return;
      attempt.req = null;
      if (isHttps && usedCa) rememberCa(parsed);
      wsScheduleReconnect();
    });
    req.on('error', function (e) {
      if (attempt.stopped || req !== current) return;
      attempt.req = null;
      if (isHttps && verifyTls && !usedCa && !triedCaFallback && isCertificateRefused(e)) {
        var nextCa = readTrustedCa();
        if (nextCa && nextCa.length &&
            cfg.updateMode === 'websocket' && cfg.url === openedUrl && configured() && !ws) {
          triedCaFallback = true;
          return connect(nextCa);
        }
      }
      wsScheduleReconnect();
    });
    req.end();
  }

  connect(rememberedCa(parsed));
}

// Opens the socket where cfg.updateMode wants it, or closes it.
function applyUpdateMode() {
  if (cfg.updateMode === 'websocket' && configured()) { if (!ws && !wsReconnectTimer) wsConnect(); }
  else wsStop();
}

function test(opts, cb) {
  cb = cb || function () {};
  opts = opts || {};
  var testUrl = typeof opts.url === 'string' && opts.url ? opts.url.replace(/\/+$/, '') : cfg.url;
  // The saved token goes only to the saved address: a test of another one
  // brings its own, or the token would be handed to whatever address is named.
  var testToken = (typeof opts.token === 'string' && opts.token) ? opts.token
    : testUrl === cfg.url ? cfg.token : '';
  var testVerify = typeof opts.tlsRejectUnauthorized === 'boolean'
    ? opts.tlsRejectUnauthorized
    : (cfg.tlsRejectUnauthorized !== false);

  if (!/^https?:\/\//i.test(testUrl)) {
    return cb({ ok: false, error: 'URL must start with http:// or https://' });
  }
  // Nor without the certificate check it was saved with.
  if (!testVerify && cfg.tlsRejectUnauthorized !== false && testToken && !opts.token && /^https:/i.test(testUrl)) {
    return cb({ ok: false, error: msg('srv.ha.tokenForUnchecked', 'Enter the token too when you switch the certificate check off.') });
  }
  if (!testToken) {
    return cb({ ok: false, error: cfg.token && testUrl !== cfg.url
      ? 'Enter the token to test an address other than the saved one'
      : 'A Long-Lived Access Token is required' });
  }

  requestHaJson(testUrl + '/api/', testToken, { maxBytes: MAX_BYTES, label: 'Home Assistant', rejectUnauthorized: testVerify }, function (r) {
    if (!r.ok) {
      if (cfg.enabled && testUrl === cfg.url) {
        lastStatus = { ok: false, message: '', error: r.error || 'Connection failed', checkedAt: Date.now() };
      }
      return cb(r);
    }
    var body = r.body;
    var okMsg = (body && body.message) || 'Connected to Home Assistant';
    if (cfg.enabled && testUrl === cfg.url) {
      lastStatus = { ok: true, message: okMsg, error: '', checkedAt: Date.now() };
      lastLatencyMs = r.ms;
    }
    cb({ ok: true, message: okMsg });
  });
}

function status() {
  var st = !cfg.enabled ? 'disabled'
    : !hasCredentials() ? 'unconfigured'
    : lastStatus.ok === true ? 'connected'
    : lastStatus.ok === false ? 'error'
    : 'unknown';
  return {
    enabled: cfg.enabled,
    configured: configured(),
    hasCredentials: hasCredentials(),
    state: st,
    error: lastStatus.error || '',
    message: lastStatus.message || '',
    checkedAt: lastStatus.checkedAt || null,
    latencyMs: st === 'connected' ? lastLatencyMs : null,
    // How long ago a screen saver last read an entity, as the MQTT box's last publish.
    lastReadMs: lastReadAt ? Date.now() - lastReadAt : null,
    updateMode: cfg.updateMode,
    // Only meaningful in websocket mode: whether Home Assistant is pushing
    // state changes right now, or a request/reconnect is still in flight.
    wsConnected: cfg.updateMode === 'websocket' ? wsAuthed : null
  };
}

/**
 * Fetches available entities (id, friendly name, unit) from Home Assistant without states.
 */
/*
 * Each entity's area, as Home Assistant's own pickers group them: an
 * entity's area, or its device's. One template request (Home Assistant's
 * REST API has no area list), kept for AREA_CACHE_MS. cb(areas) with
 * { entity_id: area name }, empty if Home Assistant would not render it.
 *
 * /api/template is admin-only, and Home Assistant counts its refusal of a
 * non-admin token as a failed login, towards its IP ban where one is set
 * (#2272). So a refusal is kept for that address and token, and not asked
 * again until either changes; the list comes without areas. Loads made while
 * one request is out share its answer, so they add no request of their own.
 *
 * The refusal is kept on disk too, as a hash of the address and token (never
 * the token), so a restart (a reboot, LG's daily restart, an update) does not
 * ask again: each start cost one failed login and one Home Assistant
 * notification (#2327). It is asked again after AREA_REFUSED_MS, should the
 * same token's user have been made an admin.
 */
var AREA_REFUSED_MS = 7 * 24 * 3600 * 1000;
var refusedFile = '';
function readRefusal() {
  if (!refusedFile) return null;
  try {
    var r = JSON.parse(fs.readFileSync(refusedFile, 'utf8'));
    if (r && typeof r.key === 'string' && typeof r.at === 'number' && Date.now() - r.at < AREA_REFUSED_MS && r.at <= Date.now()) return r.key;
  } catch (e) {}
  return null;
}
function keepRefusal(key) {
  if (!refusedFile) return;
  try { fs.writeFileSync(refusedFile, JSON.stringify({ key: key, at: Date.now() }), { mode: 384 }); } catch (e) {}
}
var AREA_CACHE_MS = 10 * 60 * 1000;
var AREA_TEMPLATE = '[{% for s in states %}{% set a = area_name(s.entity_id) %}' +
  '{% if a %}{{ [s.entity_id, a] | to_json }},{% endif %}{% endfor %}null]';
var areaCache = null;
var areaRefused = null;
var areaWaiting = null;
function areaKey() { return crypto.createHash('sha256').update(cfg.url + '\n' + cfg.token).digest('hex'); }
function areasFor(cb) {
  var key = areaKey();
  if (areaRefused === key) return cb({});
  if (areaCache && areaCache.key === key && Date.now() - areaCache.at < AREA_CACHE_MS) return cb(areaCache.areas);
  if (areaWaiting && areaWaiting.key === key) return areaWaiting.cbs.push(cb);
  var waiting = areaWaiting = { key: key, cbs: [cb] };
  requestHaJson(cfg.url + '/api/template', cfg.token, { method: 'POST', body: { template: AREA_TEMPLATE },
    maxBytes: MAX_LIST_BYTES, timeoutMs: LIST_TIMEOUT_MS, label: 'Home Assistant' }, function (r) {
    if (areaWaiting === waiting) areaWaiting = null;
    var areas = {};
    if (r.ok && Array.isArray(r.body)) {
      for (var i = 0; i < r.body.length; i++) {
        var pair = r.body[i];
        if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') areas[pair[0]] = pair[1];
      }
      areaCache = { key: key, at: Date.now(), areas: areas };
    } else if (r.status === 401 || r.status === 403) {
      if (areaRefused !== key) console.log('haentity: areas need an admin token (Home Assistant refused /api/template); the entity list comes without them');
      areaRefused = key;
      keepRefusal(key);
    }
    waiting.cbs.forEach(function (fn) { fn(areas); });
  });
}

function list(cb) {
  cb = cb || function () {};
  if (!configured()) {
    return cb({ ok: false, error: msg('srv.ha.notConfigured', 'Home Assistant is not configured') });
  }
  var areas = null, states = null;
  areasFor(function (a) { areas = a; if (states) finishList(states, areas, cb); });
  requestHaJson(cfg.url + '/api/states', cfg.token, { maxBytes: MAX_LIST_BYTES, timeoutMs: LIST_TIMEOUT_MS, label: 'Home Assistant' }, function (r) {
    states = r;
    if (areas) finishList(states, areas, cb);
  });
}

function finishList(r, areas, cb) {
  if (r.tooLarge) {
    // Home Assistant answered, so the connection is fine: only the picker is lost.
    return cb({ ok: false, error: msg('srv.ha.tooManyEntities',
      'Home Assistant has more entities than the TV can list (over {mb} MB): type entity IDs instead, such as sensor.outdoor_temperature',
      { mb: MAX_LIST_BYTES / 1024 / 1024 }) });
  }
  if (!r.ok) {
    lastStatus = { ok: false, message: '', error: r.error || 'Error', checkedAt: Date.now() };
    return cb(r);
  }
  if (!Array.isArray(r.body)) {
    lastStatus = { ok: false, message: '', error: msg('srv.ha.noEntityList', 'Home Assistant did not return an entity list'), checkedAt: Date.now() };
    return cb({ ok: false, error: msg('srv.ha.noEntityList', 'Home Assistant did not return an entity list') });
  }
  lastStatus = { ok: true, message: lastStatus.message || 'API running.', error: '', checkedAt: Date.now() };
  lastLatencyMs = r.ms;
  var out = [];
  for (var i = 0; i < r.body.length; i++) {
    var item = r.body[i];
    if (!item || typeof item.entity_id !== 'string') continue;
    var attrs = item.attributes && typeof item.attributes === 'object' ? item.attributes : {};
    var entry = {
      id: item.entity_id,
      name: typeof attrs.friendly_name === 'string' ? attrs.friendly_name : '',
      unit: typeof attrs.unit_of_measurement === 'string' ? attrs.unit_of_measurement : ''
    };
    // Whether it is there at all, so the picker can sort it last; never its
    // state, which this list does not give out (anyone who can reach the
    // dashboard could read every lock and presence through it).
    if (item.state === 'unavailable') entry.unavailable = true;
    // A camera with a stream (CameraEntityFeature.STREAM), which the camera
    // card can play as video on a TV that can.
    if (/^camera\./.test(item.entity_id) && (Number(attrs.supported_features) & 2)) entry.video = true;
    // A media player that can play media or announcements (PLAY_MEDIA | MEDIA_ANNOUNCE),
    // for Home Assistant voice TTS replies.
    if (/^media_player\./.test(item.entity_id) && (Number(attrs.supported_features) & (512 | 1048576))) entry.playMedia = true;
    if (areas[item.entity_id]) entry.area = areas[item.entity_id];
    out.push(entry);
  }
  out.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
  cb({ ok: true, entities: out });
}

/*
 * readMany(ids, cb) - cb({ ok, entities: { id: { state, attributes,
 * updated } }, errors: { id: message } }). One request per entity, all in
 * flight together: a saver asking for eight values should wait for the
 * slowest, not for eight timeouts in turn.
 */
function readMany(ids, cb) {
  cb = cb || function () {};
  var out = {};
  var errors = {};
  var left = ids.length;
  if (!left) return cb({ ok: true, entities: out, errors: errors });
  for (var i = 0; i < ids.length; i++) {
    (function (id) {
      read(id, function (r) {
        if (r.ok) {
          out[id] = { state: r.state, attributes: r.attributes, updated: r.updated, changed: r.changed };
        } else {
          errors[id] = r.error || 'Home Assistant did not answer';
        }
        if (--left === 0) cb({ ok: true, entities: out, errors: errors });
      });
    })(ids[i]);
  }
}

/**
 * Calls a Home Assistant service (POST /api/services/<domain>/<service>).
 */
function callService(domain, service, data, cb) {
  cb = cb || function () {};
  domain = String(domain || '');
  service = String(service || '');
  if (!/^[a-z0-9_]+$/.test(domain) || !/^[a-z0-9_]+$/.test(service)) {
    return cb({ ok: false, error: 'not a service name: ' + domain + '.' + service });
  }
  if (!configured()) {
    return cb({
      ok: false,
      error: msg('srv.ha.notConfiguredWhere', 'Home Assistant is not configured: set it in the MQTT tab or config.json')
    });
  }
  var label = domain + '.' + service;
  requestHaJson(cfg.url + '/api/services/' + domain + '/' + service, cfg.token, {
    method: 'POST',
    body: data && typeof data === 'object' ? data : {},
    maxBytes: MAX_LIST_BYTES,
    timeoutMs: TIMEOUT_MS,
    label: label
  }, function (r) {
    if (!r.ok) {
      // HTTP 400 means Home Assistant answered and rejected this call; don't mark HA unreachable.
      if (r.status !== 400) lastStatus = { ok: false, message: '', error: r.error || 'Error', checkedAt: Date.now() };
      return cb(r);
    }
    // Not the link's response time: a service call answers once the device
    // has acted, about a second for a light behind a PLC against 10 to 20 ms
    // for a read, so it would read as a slow connection.
    lastStatus = { ok: true, message: lastStatus.message || 'Connected to Home Assistant', error: '', checkedAt: Date.now() };
    cb({ ok: true, changed: Array.isArray(r.body) ? r.body : [] });
  });
}

/*
 * history(entityId, sinceMs, attributes, cb) - cb({ ok: true, changes: [[ms, state], ...] })
 * with the entity's state at sinceMs and each change after it, oldest first,
 * from Home Assistant's recorder (GET /api/history/period), without
 * attributes. With attributes named, as a climate entity's
 * current_temperature and temperature, it is asked with them, Home
 * Assistant's significant changes only, and series.<name> holds each one's
 * changes the same way. A sensor read every 30 s gives about 2,900 changes
 * a day. untilMs, where given, ends the period. An answer over
 * HISTORY_MAX_BYTES is refused rather than parsed.
 */
function history(entityId, sinceMs, attributes, cb, untilMs) {
  if (typeof attributes === 'function') { untilMs = cb; cb = attributes; attributes = []; }
  cb = cb || function () {};
  attributes = Array.isArray(attributes) ? attributes : [];
  if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(String(entityId || ''))) {
    return cb({ ok: false, error: 'not an entity id: ' + String(entityId).slice(0, 60) });
  }
  if (!configured()) {
    return cb({
      ok: false,
      error: msg('srv.ha.notConfiguredWhere', 'Home Assistant is not configured: set it in the MQTT tab or config.json')
    });
  }
  var start = new Date(sinceMs).toISOString();
  requestHaJson(cfg.url + '/api/history/period/' + encodeURIComponent(start) +
    '?filter_entity_id=' + encodeURIComponent(entityId) + (attributes.length ? '' : '&minimal_response&no_attributes') +
    (untilMs ? '&end_time=' + encodeURIComponent(new Date(untilMs).toISOString()) : ''), cfg.token, {
    maxBytes: HISTORY_MAX_BYTES,
    label: entityId + ' history',
    entityId: entityId
  }, function (r) {
    if (!r.ok) return cb(r);
    var list = Array.isArray(r.body) && Array.isArray(r.body[0]) ? r.body[0] : [];
    var changes = [], series = {}, a;
    for (a = 0; a < attributes.length; a++) series[attributes[a]] = [];
    var add = function (into, at, value) {
      if (into.length && into[into.length - 1][1] === value) return;
      into.push([Math.max(at, sinceMs), value]);
    };
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || typeof e.state !== 'string') continue;
      var changedAt = typeof e.last_changed === 'string' ? Date.parse(e.last_changed) : NaN;
      if (isFinite(changedAt)) add(changes, changedAt, e.state);
      // An attribute moves without the state: last_changed stays, last_updated does not.
      var updatedAt = typeof e.last_updated === 'string' ? Date.parse(e.last_updated) : changedAt;
      if (!isFinite(updatedAt)) continue;
      var attrs = e.attributes && typeof e.attributes === 'object' ? e.attributes : {};
      for (a = 0; a < attributes.length; a++) {
        var v = attrs[attributes[a]];
        add(series[attributes[a]], updatedAt, v === undefined || v === null ? 'unavailable' : String(v));
      }
    }
    cb({ ok: true, changes: changes, series: series });
  });
}

/*
 * statistics(entityId, sinceMs, cb, period) - a reading's means from Home
 * Assistant's long-term statistics (recorder/statistics_during_period, over
 * the socket), 5-minute unless period says 'hour':
 * cb({ ok: true, changes: [[ms, value], ...] }), 288 for a day,
 * where history() would bring every reading. Only an entity with a
 * state_class has them: cb({ ok: false }) otherwise, and without the socket.
 */
function statistics(entityId, sinceMs, cb, period) {
  cb = cb || function () {};
  if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(String(entityId || ''))) return cb({ ok: false, error: 'not an entity id' });
  wsCommand({
    type: 'recorder/statistics_during_period',
    start_time: new Date(sinceMs).toISOString(),
    statistic_ids: [entityId],
    period: period || '5minute',
    types: ['mean']
  }, function (err, result) {
    var rows = !err && result && Array.isArray(result[entityId]) ? result[entityId] : [];
    var changes = [];
    for (var i = 0; i < rows.length; i++) {
      // start is milliseconds from Home Assistant 2023.3 on, a time before.
      var at = typeof rows[i].start === 'number' ? rows[i].start : Date.parse(rows[i].start);
      if (!isFinite(at) || typeof rows[i].mean !== 'number') continue;
      changes.push([Math.max(at, sinceMs), String(rows[i].mean)]);
    }
    cb(changes.length ? { ok: true, changes: changes } : { ok: false, error: err || 'no statistics' });
  });
}

module.exports = {
  WsFrameReader: WsFrameReader,
  init: init,
  read: read,
  watchState: watchState,
  history: history,
  statistics: statistics,
  readMany: readMany,
  list: list,
  callService: callService,
  streamCamera: streamCamera,
  cameraHls: cameraHls,
  cameraWebRtc: cameraWebRtc,
  assistRun: assistRun,
  assistPipelines: assistPipelines,
  resolveUrl: resolveUrl,
  ttsAudio: ttsAudio,
  mediaPicture: mediaPicture,
  cameraWebRtcCandidate: cameraWebRtcCandidate,
  cameraWebRtcConfig: cameraWebRtcConfig,
  cameraStreamTypes: cameraStreamTypes,
  relayHls: relayHls,
  configured: configured,
  // Where requests go, '' for none.
  address: function () { return cfg.url || ''; },
  hasCredentials: hasCredentials,
  update: update,
  test: test,
  status: status
};
