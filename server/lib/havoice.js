'use strict';
/*
 * Home Assistant voice: a remote key held down sends what is said into it to
 * Home Assistant's Assist, which acts on it as any Assist request, and the
 * TV shows that it listens, what was heard and Home Assistant's answer.
 *
 * The remote's microphone is LG's voice input service: startStreaming with
 * { deviceType: 'remote', subscribe: true } answers with a socket path, and
 * the socket carries 16 kHz, 16-bit mono PCM from the remote until
 * stopStreaming, LG's own 10 s limit or a long silence, when it answers with
 * state "voice stop" (a C2, webOS 9.2.2). The audio goes to Home Assistant as
 * it arrives (lib/haentity's assistRun), so the answer comes about a second
 * after the key is let go. LG's voice assistant is not used: its terms never
 * show, and it can stay switched off (lib/services keeps the voice input
 * running for this alone).
 *
 * The key filter (lib/remotekeys) shows the card at once on the press and
 * posts the press and release here (routes.js, /api/havoice). Each state is
 * written to the configd value glasshouse.voice as { state, session, level,
 * heard, reply, at }, which the filter follows to draw the card
 * (lib/voicecard): listening with the microphone's level, thinking with what
 * was heard, then done with the answer, or error.
 *
 * webOS 11 loads no JS key filter, so there the microphone button alone is
 * used: its press and release are read from the remote's input device
 * (lib/remotebuttons, code 428), and the card is drawn by the input bar's app
 * in an overlay, which asks for the state (card()) while it is up. LG's voice
 * input there answers startStreaming with deviceType alone with errorCode
 * 10000, and takes the remote by its id from getDevices (a C6, webOS 11.1,
 * with an MR26GC; the stream is the same 16 kHz PCM).
 */
var fs = require('fs');
var net = require('net');
var path = require('path');
var msg = require('./say').msg;

var VOICE_KEY = 'glasshouse.voice';
var VOICE_INPUT = 'com.webos.service.voiceinput';
var VOICE_INPUT_BIN = '/usr/sbin/voiceinput';
var SAMPLE_RATE = 16000;
// Shorter than this is a tap: nothing is sent, and the card says to hold it.
var MIN_SPEECH_BYTES = SAMPLE_RATE * 2 * 0.4;
var MAX_LISTEN_MS = 12000;
var ANSWER_WAIT_MS = 20000;
var LEVEL_EVERY_MS = 120;
// The remote's microphone link comes up only around a press when the remote
// has slept: until it does, startStreaming answers "fail to find voice device"
// (errorCode 2000). It is asked again every MIC_RETRY_MS while the key is
// held, for up to MIC_WAIT_MS.
var MIC_RETRY_MS = 250;
var MIC_WAIT_MS = 4000;
var micWaitMs = MIC_WAIT_MS;
var micRetryMs = MIC_RETRY_MS;

var lunaFn = null;
var SubscriptionCtor = null;
var ha = null;
var inputBin = VOICE_INPUT_BIN;
var netConnect = net.connect;
var keys = null;
var settingsFile = '';
// The key the Voice switch sets: the remote's microphone button.
var MIC_KEY = 'voice';
var session = null;
var sessionNo = 0;
// webOS 11 (nativeFn): the microphone button read from the input device, the
// card drawn by the overlay (openCardFn), the remote asked for by its id.
var nativeFn = function () { return false; };
/** @type {function(boolean): void} */
var watchMicFn = function () {};
var openCardFn = function () {};
var micPress = 0;
var micDown = false;
var remoteId = '';
var card = null;
var writing = false;
var pending = null;

function init(opts) {
  opts = opts || {};
  stopSession();
  lunaFn = opts.luna || null;
  SubscriptionCtor = opts.subscription || null;
  ha = opts.ha || null;
  inputBin = opts.voiceInputBin || VOICE_INPUT_BIN;
  netConnect = opts.connect || net.connect;
  micWaitMs = typeof opts.micWaitMs === 'number' ? opts.micWaitMs : MIC_WAIT_MS;
  micRetryMs = typeof opts.micRetryMs === 'number' ? opts.micRetryMs : MIC_RETRY_MS;
  keys = opts.remoteKeys || null;
  settingsFile = opts.stateDir ? path.join(opts.stateDir, 'havoice.json') : '';
  nativeFn = typeof opts.native === 'function' ? opts.native : function () { return false; };
  watchMicFn = typeof opts.watchMic === 'function' ? opts.watchMic : function () {};
  openCardFn = typeof opts.openCard === 'function' ? opts.openCard : function () {};
  writing = false;
  pending = null;
  micPress = 0;
  micDown = false;
  remoteId = '';
  card = null;
}

// webOS 11: the button is read while the switch is on and voice can work there.
function start() {
  if (nativeFn()) watchMicFn(readSettings().mic && available());
}

/*
 * Whether this TV can have it: LG's voice input, which the remote's
 * microphone comes through, and a key filter that can hold the key and draw
 * the card (lib/remotekeys). Elsewhere every part of it stays hidden.
 */
function supported() {
  if (!fs.existsSync(inputBin)) return false;
  return !keys || !keys.haVoiceKeyable || keys.haVoiceKeyable() || nativeFn();
}

// Where it can work: LG's voice input on the TV and Home Assistant set up.
function available() {
  return supported() && !!(ha && ha.configured && ha.configured());
}

/*
 * The stored settings: pipeline, the Assist pipeline's id ('' for Home
 * Assistant's preferred one), and before, what the microphone button did
 * before the Voice switch set it ({ action } as lib/remotekeys keeps it:
 * null for LG's own, '' for nothing, or an id).
 */
function readSettings() {
  var out = { pipeline: '', before: null, hasBefore: false, mic: false };
  if (!settingsFile) return out;
  try {
    var j = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (j && typeof j.pipeline === 'string') out.pipeline = j.pipeline;
    out.mic = !!(j && j.mic === true);
    if (j && j.before && Object.prototype.hasOwnProperty.call(j.before, 'action')) {
      out.hasBefore = true;
      out.before = typeof j.before.action === 'string' ? j.before.action : null;
    }
  } catch (e) { /* none yet */ }
  return out;
}

function writeSettings(v) {
  if (!settingsFile) return;
  var out = { pipeline: v.pipeline || '' };
  if (v.hasBefore) out.before = { action: v.before };
  if (v.mic) out.mic = true;
  var tmp = settingsFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out));
  fs.renameSync(tmp, settingsFile);
}

/*
 * For the dashboard's Voice section: cb({ ok, supported, configured, on,
 * keys: [names set to it], micKey, pipeline, pipelines, preferred,
 * pipelinesError }). The pipelines come from Home Assistant when it answers.
 */
function status(cb) {
  var st = readSettings();
  var native = nativeFn();
  var names = native ? (st.mic ? [MIC_KEY] : []) : keys && keys.haVoiceKeys ? keys.haVoiceKeys() : [];
  var out = {
    ok: true,
    supported: supported(),
    configured: !!(ha && ha.configured && ha.configured()),
    on: names.length > 0 && available(),
    keys: names,
    micKey: names.indexOf(MIC_KEY) !== -1,
    // webOS 11: only the microphone button, and no other key can be set to it.
    micOnly: native,
    pipeline: st.pipeline,
    pipelines: [],
    preferred: '',
    pipelinesError: ''
  };
  if (!out.supported || !out.configured || !ha.assistPipelines) return cb(out);
  ha.assistPipelines(function (err, r) {
    if (err) out.pipelinesError = err;
    else { out.pipelines = r.pipelines; out.preferred = r.preferred; }
    cb(out);
  });
}

/*
 * The Voice switch. On sets the microphone button to Home Assistant voice,
 * remembering what it did; off puts that back, and sets any other key set to
 * Home Assistant voice back to LG's own. cb({ ok, error }).
 */
function setOn(on, cb) {
  var st = readSettings();
  if (nativeFn()) {
    if (on && !available()) return cb({ ok: false, error: msg('srv.haVoice.unavailable', 'Home Assistant voice is not available on this TV') });
    st.mic = !!on;
    try { writeSettings(st); } catch (e) {
      return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
    }
    watchMicFn(st.mic);
    if (!st.mic) stopSession();
    return cb({ ok: true });
  }
  if (!keys) return cb({ ok: false, error: 'no remote keys' });
  if (on) {
    if (!available()) return cb({ ok: false, error: msg('srv.haVoice.unavailable', 'Home Assistant voice is not available on this TV') });
    var now = keys.keyAction(MIC_KEY);
    if (now === keys.HA_VOICE) return cb({ ok: true });
    return keys.setRemoteKey(MIC_KEY, 'open', keys.HA_VOICE, function (r) {
      if (!r || !r.ok) return cb(r || { ok: false });
      st.hasBefore = true;
      st.before = now === undefined ? null : now;
      try { writeSettings(st); } catch (e) { /* the key is set; only the way back is lost */ }
      cb({ ok: true });
    });
  }
  var names = keys.haVoiceKeys();
  (function next(i) {
    if (i >= names.length) {
      st.hasBefore = false;
      st.before = null;
      try { writeSettings(st); } catch (e) {}
      return cb({ ok: true });
    }
    var name = names[i];
    var back = name === MIC_KEY && st.hasBefore ? st.before : null;
    function lg() { keys.setRemoteKey(name, 'lg', '', function () { next(i + 1); }); }
    if (back === null || back === keys.HA_VOICE) return lg();
    keys.setRemoteKey(name, back === '' ? 'nothing' : 'open', back, function (r) {
      if (r && r.ok) return next(i + 1);
      lg();
    });
  })(0);
}

// The Assist pipeline voice uses: an id Home Assistant lists, or '' for its preferred one. cb({ ok, error }).
function setPipeline(id, cb) {
  if (typeof id !== 'string' || id.length > 200) return cb({ ok: false, error: msg('srv.haVoice.badPipeline', 'That pipeline is not in Home Assistant') });
  var st = readSettings();
  function store() {
    st.pipeline = id;
    try { writeSettings(st); } catch (e) {
      return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
    }
    cb({ ok: true, pipeline: id });
  }
  if (!id || !ha || !ha.assistPipelines) return store();
  ha.assistPipelines(function (err, r) {
    if (err || !r.pipelines.some(function (pl) { return pl.id === id; })) {
      return cb({ ok: false, error: msg('srv.haVoice.badPipeline', 'That pipeline is not in Home Assistant') });
    }
    store();
  });
}

/*
 * The card's state, for the filter: one setConfigs at a time, and only the
 * latest waiting behind it, so the levels while listening cannot queue up.
 */
function show(state) {
  state.at = Date.now();
  card = state;
  // webOS 11: the overlay asks for it (card()); there is no filter to follow glasshouse.voice.
  if (nativeFn()) return;
  pending = state;
  if (writing || !lunaFn) return;
  var next = pending;
  pending = null;
  writing = true;
  var configs = {};
  configs[VOICE_KEY] = next;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function () {
    writing = false;
    if (pending) show(pending);
  });
}

// The level of a chunk of 16-bit samples, 0 to 1, on a scale that suits a voice.
function levelOf(buf) {
  var n = Math.floor(buf.length / 2);
  if (!n) return 0;
  var sum = 0;
  for (var i = 0; i < n * 2; i += 2) {
    var v = buf.readInt16LE(i);
    sum += v * v;
  }
  var rms = Math.sqrt(sum / n);
  // About 30 is the silence of a C2's remote, and a few thousand a voice.
  var db = 20 * Math.log(Math.max(rms, 1) / 32768) / Math.LN10;
  return Math.max(0, Math.min(1, (db + 55) / 40));
}

/*
 * The key went down: listening starts, and the speech goes to Home Assistant.
 * press is the filter's count, to match the release. cb({ ok, error }).
 */
function press(n, cb) {
  cb = cb || function () {};
  if (!available()) return cb({ ok: false, error: msg('srv.haVoice.unavailable', 'Home Assistant voice is not available on this TV') });
  if (session && session.press === n) return cb({ ok: true });
  stopSession();
  var s = session = {
    press: n,
    no: ++sessionNo,
    bytes: 0,
    listening: true,
    sub: null,
    sock: null,
    run: null,
    heard: '',
    levelAt: 0,
    peak: 0,
    micUntil: 0,
    tries: 0,
    opening: false,
    timers: []
  };
  show({ state: 'listening', session: s.no, level: 0 });
  s.run = ha.assistRun({ sampleRate: SAMPLE_RATE, pipeline: readSettings().pipeline }, function (ev) { pipelineEvent(s, ev); });
  if (!SubscriptionCtor) {
    fail(s, msg('srv.haVoice.noMic', 'The remote\'s microphone did not answer'));
    return cb({ ok: false, error: 'no luna subscriptions' });
  }
  s.micUntil = Date.now() + micWaitMs;
  openMic(s);
  later(s, MAX_LISTEN_MS, function () { stopListening(s); });
  later(s, micWaitMs + 500, function () {
    if (s.listening && !s.sock) micFailed(s, 'no answer');
  });
  cb({ ok: true });
}

/*
 * webOS 11: the microphone button going down or up on the remote's input
 * device. A press while the switch is off, or a release with no press, is left
 * alone. The overlay opens on the press.
 */
function micKey(down) {
  if (!nativeFn()) return;
  if (down) {
    if (micDown || !readSettings().mic || !available()) return;
    micDown = true;
    micPress++;
    press(micPress, function (r) { if (r && r.ok) openCardFn(); });
  } else if (micDown) {
    micDown = false;
    release(micPress);
  }
}

// webOS 11: whether the switch has the microphone button listening, which keeps LG's voice input running.
function micOn() {
  return nativeFn() && readSettings().mic && available();
}

// webOS 11: the card's state, for the overlay that draws it.
function cardState() {
  var out = { state: 'none', session: 0 };
  var k;
  if (card) for (k in card) out[k] = card[k];
  out.labels = { listening: msg('srv.haVoice.listening', 'Listening\u2026'), thinking: msg('srv.haVoice.thinking', 'Thinking\u2026') };
  return out;
}

// The key came up: what was said so far is all Home Assistant gets.
function release(n, cb) {
  cb = cb || function () {};
  if (session && session.press === n) stopListening(session);
  cb({ ok: true });
}

function later(s, ms, fn) {
  var t = setTimeout(function () { if (session === s) fn(); }, ms);
  if (t.unref) t.unref();
  s.timers.push(t);
}

/*
 * A stream LG's voice input has opened stays its until stopStreaming, even
 * once its subscription is gone: every startStreaming meanwhile answers
 * "socket create fail" (errorCode 3000). So each start comes after a stop,
 * which also clears one left by an earlier press or a retry.
 */
function openMic(s) {
  s.tries = (s.tries || 0) + 1;
  s.opening = true;
  if (!lunaFn) return startMic(s);
  if (nativeFn() && !remoteId) {
    return lunaFn(VOICE_INPUT + '/getDevices', {}, function (r) {
      var list = r && Array.isArray(r.devices) ? r.devices : [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].deviceType === 'remote' && typeof list[i].id === 'string') { remoteId = list[i].id; break; }
      }
      if (!remoteId) { s.opening = false; return micRetry(s, 'no remote among the voice devices'); }
      lunaFn(VOICE_INPUT + '/stopStreaming', micTarget(), function () { startMic(s); });
    });
  }
  lunaFn(VOICE_INPUT + '/stopStreaming', micTarget(), function () { startMic(s); });
}

// The remote, as LG's voice input takes it: by its id on webOS 11, by its type before.
function micTarget() {
  return nativeFn() && remoteId ? { id: remoteId } : { deviceType: 'remote' };
}

function startMic(s) {
  s.opening = false;
  if (session !== s || !s.listening || s.sock || s.sub) return;
  var params = micTarget();
  params.subscribe = true;
  var sub = s.sub = new SubscriptionCtor(VOICE_INPUT + '/startStreaming', params, null, {
    message: function (r) { if (s.sub === sub) micMessage(s, r); },
    close: function () { if (s.sub === sub && session === s && s.listening && !s.sock) micRetry(s, 'closed'); }
  });
  sub.start();
}

// Not yet: asked again while there is time, as the remote's link may still be coming up.
function micRetry(s, why) {
  if (s.sub) { s.sub.stop(); s.sub = null; }
  // A remote paired again has another id: looked for afresh.
  if (nativeFn()) remoteId = '';
  if (Date.now() + micRetryMs > s.micUntil) return micFailed(s, why);
  later(s, micRetryMs, function () { if (s.listening && !s.sock && !s.sub && !s.opening) openMic(s); });
}

function micFailed(s, why) {
  console.log('havoice: the remote\'s microphone did not answer after ' + (s.tries || 0) + ' tries (' + why + ')');
  fail(s, msg('srv.haVoice.noMic', 'The remote\'s microphone did not answer'));
}

function micMessage(s, r) {
  if (session !== s || !r) return;
  if (r.returnValue === false) {
    if (s.sock || !s.listening) return;
    return micRetry(s, (r.errorCode || '') + ' ' + (r.errorText || ''));
  }
  if (typeof r.socketPath === 'string' && r.socketPath && !s.sock && s.listening) {
    if (s.tries > 1) console.log('havoice: the remote\'s microphone answered at try ' + s.tries);
    var sock = s.sock = netConnect(r.socketPath);
    sock.on('data', function (chunk) {
      if (session !== s || !s.listening) return;
      s.bytes += chunk.length;
      s.run.audio(chunk);
      s.peak = Math.max(s.peak, levelOf(chunk));
      var now = Date.now();
      if (now - s.levelAt >= LEVEL_EVERY_MS) {
        s.levelAt = now;
        show({ state: 'listening', session: s.no, level: Math.round(s.peak * 100) / 100 });
        s.peak = 0;
      }
    });
    sock.on('error', function () { if (session === s && s.listening) stopListening(s); });
    sock.on('end', function () { if (session === s && s.listening) stopListening(s); });
  }
  // LG stopped it: its own limit, a long silence, or the remote gone.
  if (r.state === 'voice stop' && s.listening) stopListening(s);
}

function closeMic(s) {
  if (s.sub) { s.sub.stop(); s.sub = null; }
  if (s.sock) { try { s.sock.destroy(); } catch (e) {} s.sock = null; }
  if (lunaFn) lunaFn(VOICE_INPUT + '/stopStreaming', micTarget(), function () {});
}

function stopListening(s) {
  if (!s.listening) return;
  s.listening = false;
  closeMic(s);
  if (s.bytes < MIN_SPEECH_BYTES) {
    s.run.stop();
    return fail(s, msg('srv.haVoice.hold', 'Hold the button while you speak'));
  }
  s.run.end();
  show({ state: 'thinking', session: s.no, heard: s.heard });
  later(s, ANSWER_WAIT_MS, function () { fail(s, msg('srv.haVoice.noAnswer', 'Home Assistant did not answer')); });
}

// The answer Home Assistant gives, as its own Assist would say it.
function speechOf(data) {
  var r = data && data.intent_output && data.intent_output.response;
  var speech = r && r.speech;
  var text = speech && ((speech.plain && speech.plain.speech) || (speech.ssml && speech.ssml.speech));
  return typeof text === 'string' ? text.trim() : '';
}

function pipelineEvent(s, ev) {
  if (session !== s) return;
  var data = ev.data || {};
  if (ev.type === 'stt-end') {
    s.heard = (data.stt_output && typeof data.stt_output.text === 'string') ? data.stt_output.text.trim() : '';
    if (!s.listening) show({ state: 'thinking', session: s.no, heard: s.heard });
  } else if (ev.type === 'intent-end') {
    var reply = speechOf(data) || msg('srv.haVoice.done', 'Done');
    show({ state: 'done', session: s.no, heard: s.heard, reply: reply });
    endSession(s);
  } else if (ev.type === 'error') {
    var code = data.code || '';
    var text = code === 'stt-no-text-recognized' ? msg('srv.haVoice.notHeard', 'Nothing was heard')
      : (data.message || ev.message || msg('srv.haVoice.noAnswer', 'Home Assistant did not answer'));
    fail(s, text);
  } else if (ev.type === 'run-end' && session === s) {
    endSession(s);
  }
}

function fail(s, text) {
  if (session !== s) return;
  if (s.listening) { s.listening = false; closeMic(s); }
  if (s.run) s.run.stop();
  show({ state: 'error', session: s.no, heard: s.heard, reply: text });
  endSession(s);
}

function endSession(s) {
  s.timers.forEach(clearTimeout);
  s.timers = [];
  if (session === s) session = null;
}

function stopSession() {
  if (!session) return;
  var s = session;
  if (s.listening) { s.listening = false; closeMic(s); }
  if (s.run) s.run.stop();
  endSession(s);
}

module.exports = {
  init: init,
  start: start,
  micKey: micKey,
  micOn: micOn,
  card: cardState,
  available: available,
  supported: supported,
  status: status,
  setOn: setOn,
  setPipeline: setPipeline,
  press: press,
  release: release,
  levelOf: levelOf,
  VOICE_KEY: VOICE_KEY,
  _stop: stopSession
};
