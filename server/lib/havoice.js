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
 * in an overlay, which asks for the state (cardState()) while it is up, as on
 * webOS 4. LG's voice input there answers startStreaming with deviceType
 * alone with errorCode 10000, and takes the remote by its id from getDevices
 * (a C6, webOS 11.1, with an MR26GC; the stream is the same 16 kHz PCM).
 *
 * webOS 4 has no voice input service (a B8, webOS 4.4.3). There the remote's
 * microphone comes through lginput2 (com.webos.service.mrcu), the service
 * LG's voice search (nlp) also reads it from: voice/setSharedMemory "alloc"
 * names a 3072-byte buffer in /dev/shm, voice/sendCommand 0 starts the remote
 * streaming and 1 stops it, and voice/subscribeAudioStatus answers
 * { state: "sending", audioSize: 3072 } each time lginput2 has written the
 * next 96 ms of 16 kHz, 16-bit mono PCM into the buffer. The buffer is the
 * one nlp holds: "alloc" only hands back its name, and "free" would unlink
 * it from under nlp, so it is never sent. The remote's microphone only hears
 * while its button is held, and it stops by itself after about 15 s.
 */
var fs = require('fs');
var net = require('net');
var path = require('path');
var crypto = require('crypto');
var msg = require('./say').msg;
var allocBuffer = require('./util').allocBuffer;
var monotonicMs = require('./util').monotonicMs;

var VOICE_KEY = 'glasshouse.voice';
var VOICE_INPUT = 'com.webos.service.voiceinput';
var VOICE_INPUT_BIN = '/usr/sbin/voiceinput';
// The stream's owner is the sender's luna service name, and only it may stop
// the stream (a webOS 5.6 CX answers stopStreaming from another name with 4000
// permission fail). luna-send names each process com.webos.lunasend-<pid>, so
// both the start subscription and every stop call use this fixed name instead.
// A name under com.webos.lunasend-* is allowed to call voiceinput's private API.
var VOICE_SERVICE = 'com.webos.lunasend-havoice';
var MRCU = 'com.webos.service.mrcu';
var MRCU_BIN = '/usr/sbin/lginput2';
var SHM_DIR = '/dev/shm';
var SHM_NAME = /^libMRCU-shm-\d+$/;
var SHM_SIZE = 3072;
// The remote leaves its microphone shut when sendCommand 0 reaches it just
// after the button's own press (about 60 ms later on a B8), and opens it when
// the command comes a while after: so the start waits this long after the press.
var MRCU_START_DELAY_MS = 600;
var mrcuStartDelayMs = MRCU_START_DELAY_MS;
var SAMPLE_RATE = 16000;
// Shorter than this is a tap: nothing is sent, and the card says to hold it.
var MIN_SPEECH_BYTES = SAMPLE_RATE * 2 * 0.4;
var MAX_LISTEN_MS = 12000;
// LG's limit on one stream, counted from when it opened. A press soon after
// another is given the stream already running, so the limit can pass early in it.
var STREAM_LIMIT_MS = 10000;
// How long LG's reason may come after its socket has closed.
var REASON_WAIT_MS = 250;
var ANSWER_WAIT_MS = 20000;
// A press this soon after an answer goes on with the same conversation, so
// "Which lamp?" can be answered. Home Assistant forgets one after 5 minutes.
var FOLLOW_UP_MS = 60000;
var followUpMs = FOLLOW_UP_MS;
var conversation = null;   // { id, pipeline, at } of the last answer
var LEVEL_EVERY_MS = 120;
// No state lasts longer than this: the card is gone 20 s after an answer at the latest
// (lib/voicecard). What was said is then cleared.
var CLEAR_MS = 30000;
var clearMs = CLEAR_MS;
var clearTimer = null;
var ASK_S = 60;
var askModule = null;
var asked = null;   // { id, address } of the question up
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
var mrcuBin = MRCU_BIN;
var shmDir = SHM_DIR;
var netConnect = net.connect;
var keys = null;
/** @type {typeof import('./tvspeaker')} */
var tvSpeaker = null;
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
var prepareCardFn = function () {};
var micPress = 0;
var micDown = false;
var remoteId = '';
var writing = false;
var pending = null;
// The card's last state, for the input bar's app, which draws the card where the filter cannot (webOS 4 and 11).
var latest = null;

function init(opts) {
  opts = opts || {};
  stopSession();
  lunaFn = opts.luna || null;
  SubscriptionCtor = opts.subscription || null;
  ha = opts.ha || null;
  inputBin = opts.voiceInputBin || VOICE_INPUT_BIN;
  mrcuBin = opts.mrcuBin || MRCU_BIN;
  shmDir = opts.shmDir || SHM_DIR;
  mrcuStartDelayMs = typeof opts.mrcuStartDelayMs === 'number' ? opts.mrcuStartDelayMs : MRCU_START_DELAY_MS;
  netConnect = opts.connect || net.connect;
  followUpMs = typeof opts.followUpMs === 'number' ? opts.followUpMs : FOLLOW_UP_MS;
  conversation = null;
  micWaitMs = typeof opts.micWaitMs === 'number' ? opts.micWaitMs : MIC_WAIT_MS;
  micRetryMs = typeof opts.micRetryMs === 'number' ? opts.micRetryMs : MIC_RETRY_MS;
  keys = opts.remoteKeys || null;
  tvSpeaker = opts.tvSpeaker || null;
  askModule = opts.ask || null;
  asked = null;
  clearMs = typeof opts.clearMs === 'number' ? opts.clearMs : CLEAR_MS;
  clearTimeout(clearTimer);
  settingsFile = opts.stateDir ? path.join(opts.stateDir, 'havoice.json') : '';
  nativeFn = typeof opts.native === 'function' ? opts.native : function () { return false; };
  watchMicFn = typeof opts.watchMic === 'function' ? opts.watchMic : function () {};
  openCardFn = typeof opts.openCard === 'function' ? opts.openCard : function () {};
  prepareCardFn = typeof opts.prepareCard === 'function' ? opts.prepareCard : function () {};
  writing = false;
  pending = null;
  micPress = 0;
  micDown = false;
  remoteId = '';
  latest = null;
}

// webOS 11: the button is read while the switch is on and voice can work there.
function start() {
  if (nativeFn()) watchMicFn(readSettings().mic && available());
  // The address set up before voice asked about one (see addressAllowed) goes on as it was.
  var st = readSettings();
  if (settingsFile && st.address === null) {
    st.address = addressNow();
    try { writeSettings(st); } catch (e) { console.error('havoice: could not save the settings: ' + e.message); }
  }
  // What was said before a restart.
  if (available()) forget();
}

/*
 * Where the remote's microphone comes from: 'voiceinput' (LG's voice input,
 * webOS 5 and later), 'mrcu' (lginput2's voice buffer, webOS 4) or ''.
 */
function micSource() {
  if (fs.existsSync(inputBin)) return 'voiceinput';
  if (fs.existsSync(mrcuBin)) return 'mrcu';
  return '';
}

/*
 * Whether this TV can have it: a way to the remote's microphone, and a key
 * filter that can hold the key and draw the card (lib/remotekeys). Elsewhere
 * every part of it stays hidden.
 */
function supported() {
  if (!micSource()) return false;
  return !keys || !keys.haVoiceKeyable || keys.haVoiceKeyable() || nativeFn();
}

// Where it can work: LG's voice input on the TV and Home Assistant set up.
function available() {
  return supported() && !!(ha && ha.configured && ha.configured());
}

/*
 * The stored settings: pipeline, the Assist pipeline's id ('' for Home
 * Assistant's preferred one), mediaPlayer (a Home Assistant media_player.*
 * entity to speak replies on, THIS_TV for the TV's own sound, or '' for card
 * only), briefCard (dismiss the
 * on-screen card quickly once answered while speaking), and before, what the
 * microphone button did before the Voice switch set it ({ action } as
 * lib/remotekeys keeps it: null for LG's own, '' for nothing, or an id).
 */
/*
 * address, the Home Assistant address voice may go to. Anyone who can use the
 * dashboard can change where Home Assistant is, and what is said at the TV
 * would go there: so at the first press after a change the TV asks, and voice
 * waits until someone there allows it with the remote.
 */
function addressNow() { return ha && ha.address ? String(ha.address() || '') : ''; }
function addressAllowed() {
  var was = readSettings().address;
  return was === null || was === addressNow();
}

function askAddress(cb) {
  function no(text) { cb({ ok: false, error: text }); }
  var address = addressNow();
  if (asked) return no(msg('srv.haVoice.askFirst', 'Answer the question on the TV, then try again.'));
  if (!askModule) return no('not ready');
  if (askModule.busy()) return no(msg('srv.sideload.busy', 'Something else is being asked on the TV. Answer it, then try again.'));
  var id = 'voice-' + crypto.randomBytes(8).toString('hex');
  asked = { id: id, address: address };
  askModule.ask({
    id: id,
    title: msg('srv.haVoice.askTitle', 'Send voice requests to this Home Assistant?'),
    message: msg('srv.haVoice.askMessage', '{address} is new. What you say with the microphone button goes there, so allow it only if you set it up.',
                 { address: address.replace(/^https?:\/\/(?:[^\/@]*@)?/i, '').replace(/\/.*$/, '') }),
    options: [
      { id: 'allow', label: msg('srv.sideload.allow', 'Allow') },
      { id: 'refuse', label: msg('srv.sideload.refuse', 'Don\'t allow') }
    ],
    focus: 1,
    keyDelay: 2,
    timeout: ASK_S
  }, function (r) {
    if ((!r || !r.ok) && asked && asked.id === id) asked = null;
  }, { remoteOnly: true });
  console.log('havoice: asking on the TV about a new Home Assistant address');
  no(msg('srv.haVoice.askFirst', 'Answer the question on the TV, then try again.'));
}

// The end of a question (lib/ask.js); true when it was this one's.
function onAskEvent(ev) {
  if (!asked || !ev || ev.id !== asked.id) return false;
  var address = asked.address;
  asked = null;
  var yes = ev.event_type === 'answer' && ev.choice === 'allow';
  console.log('havoice: the new address was ' + (yes ? '' : 'not ') + 'allowed on the TV');
  if (!yes) return true;
  var st = readSettings();
  st.address = address;
  try { writeSettings(st); } catch (e) { console.error('havoice: could not save the settings: ' + e.message); }
  return true;
}

var MEDIA_PLAYER_ID = /^media_player\.[a-z0-9_]+$/;
var THIS_TV = 'tv';
function speakerId(v) { return typeof v === 'string' && (v === THIS_TV || MEDIA_PLAYER_ID.test(v)); }

function readSettings() {
  var out = { pipeline: '', mediaPlayer: '', briefCard: false, before: null, hasBefore: false, mic: false, address: null };
  if (!settingsFile) return out;
  try {
    var j = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (j && typeof j.pipeline === 'string') out.pipeline = j.pipeline;
    if (j && speakerId(j.mediaPlayer)) out.mediaPlayer = j.mediaPlayer;
    if (j && typeof j.briefCard === 'boolean') out.briefCard = j.briefCard;
    out.mic = !!(j && j.mic === true);
    if (j && typeof j.address === 'string') out.address = j.address;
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
  if (v.mediaPlayer) out.mediaPlayer = v.mediaPlayer;
  if (v.briefCard) out.briefCard = true;
  if (v.hasBefore) out.before = { action: v.before };
  if (v.mic) out.mic = true;
  if (v.address !== null) out.address = v.address;
  var tmp = settingsFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out));
  fs.renameSync(tmp, settingsFile);
}

/*
 * For the dashboard's Voice section: cb({ ok, supported, configured, on,
 * keys: [names set to it], micKey, pipeline, pipelines, preferred,
 * pipelinesError, mediaPlayer, mediaPlayers, mediaPlayersError, briefCard }).
 * The pipelines and media players come from Home Assistant when it answers.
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
    micElsewhere: micElsewhere(),
    pipeline: st.pipeline,
    pipelines: [],
    preferred: '',
    pipelinesError: '',
    mediaPlayer: st.mediaPlayer,
    mediaPlayers: [],
    mediaPlayersError: '',
    // Whether the TV can speak the reply itself (lib/tvspeaker).
    tvSpeaker: false,
    briefCard: !!st.briefCard
  };
  if (!out.supported || !out.configured) return cb(out);
  var left = 0;
  function done() { if (--left === 0) cb(out); }
  if (ha.assistPipelines) left++;
  if (ha.list) left++;
  if (tvSpeaker) left++;
  if (!left) return cb(out);
  if (tvSpeaker) tvSpeaker.available(function (yes) { out.tvSpeaker = yes; done(); });
  if (ha.assistPipelines) {
    ha.assistPipelines(function (err, r) {
      if (err) out.pipelinesError = err;
      else { out.pipelines = r.pipelines; out.preferred = r.preferred; }
      done();
    });
  }
  if (ha.list) {
    ha.list(function (r) {
      if (!r || !r.ok || !Array.isArray(r.entities)) {
        out.mediaPlayersError = (r && r.error) || 'unavailable';
      } else {
        out.mediaPlayers = r.entities.filter(function (e) {
          return e && typeof e.id === 'string' && MEDIA_PLAYER_ID.test(e.id) && e.playMedia && !e.unavailable;
        }).map(function (e) {
          var item = { id: e.id, name: e.name || e.id };
          if (e.area) item.area = e.area;
          return item;
        });
        out.mediaPlayers.sort(function (a, b) {
          var na = a.name.toLowerCase(), nb = b.name.toLowerCase();
          return na < nb ? -1 : na > nb ? 1 : 0;
        });
      }
      done();
    });
  }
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
    if (st.mic) prepareCardFn();
    else stopSession();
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

// A Home Assistant media_player.* entity to speak Assist's reply on, THIS_TV for the TV itself, or '' for card only.
function setMediaPlayer(entityId, cb) {
  if (typeof entityId !== 'string' || entityId.length > 200 || (entityId && !speakerId(entityId))) {
    return cb({ ok: false, error: msg('srv.haVoice.badMediaPlayer', 'That media player is not valid') });
  }
  var st = readSettings();
  st.mediaPlayer = entityId;
  try { writeSettings(st); } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  cb({ ok: true, mediaPlayer: entityId });
}

// Opt-in: dismiss the on-screen card quickly once answered while a speaker reads the reply.
function setBriefCard(brief, cb) {
  var st = readSettings();
  st.briefCard = !!brief;
  try { writeSettings(st); } catch (e) {
    return cb({ ok: false, error: msg('srv.remoteKeys.saveFailed', 'Could not save the change: {error}', { error: e.message }) });
  }
  cb({ ok: true, briefCard: st.briefCard });
}

/*
 * The card's state, for the filter: one setConfigs at a time, and only the
 * latest waiting behind it, so the levels while listening cannot queue up.
 */
function show(state) {
  state.at = Date.now();
  latest = state;
  clearTimeout(clearTimer);
  clearTimer = setTimeout(forget, clearMs);
  if (clearTimer.unref) clearTimer.unref();
  write(state);
}

// Nothing of what was said or answered stays on the TV. With no state the card does not open for it.
function forget() {
  latest = null;
  write({});
}

function write(state) {
  // webOS 11: the overlay asks for it (cardState()); there is no filter to follow glasshouse.voice.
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
    if (pending) write(pending);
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
// Whether a button is set to voice: the microphone opens for nothing else.
function switchedOn() {
  if (nativeFn()) return readSettings().mic;
  return !!(keys && keys.haVoiceKeys && keys.haVoiceKeys().length);
}

function press(n, cb) {
  cb = cb || function () {};
  if (!available() || !switchedOn()) return cb({ ok: false, error: msg('srv.haVoice.unavailable', 'Home Assistant voice is not available on this TV') });
  if (session && session.press === n) return cb({ ok: true });
  if (!addressAllowed()) {
    stopSession();
    return askAddress(function (r) {
      // The card is up already, but on webOS 11, where it opens for a press that was taken.
      if (!nativeFn()) show({ state: 'error', session: ++sessionNo, heard: '', reply: r.error });
      cb(r);
    });
  }
  stopSession();
  // A reply still being spoken stops for the next question.
  if (tvSpeaker) tvSpeaker.stop();
  var st = readSettings();
  var s = session = {
    press: n,
    pressedAt: Date.now(),
    no: ++sessionNo,
    bytes: 0,
    listening: true,
    answered: false,
    pipeline: st.pipeline,
    mediaPlayer: st.mediaPlayer,
    briefCard: !!(st.mediaPlayer && st.briefCard),
    // The pipeline's own speech is an MP3: a TV that plays only a WAV asks for one once it has the words.
    wav: st.mediaPlayer === THIS_TV && !!tvSpeaker && tvSpeaker.wants() === 'wav',
    source: micSource(),
    sub: null,
    sock: null,
    shm: null,
    run: null,
    heard: '',
    levelAt: 0,
    peak: 0,
    micUntil: 0,
    tries: 0,
    opening: false,
    reopened: false,
    timers: []
  };
  show({ state: 'listening', session: s.no, level: 0 });
  /** @type {any} */
  var opts = { sampleRate: SAMPLE_RATE, pipeline: st.pipeline, tts: !!st.mediaPlayer && !s.wav };
  if (conversation && conversation.pipeline === st.pipeline && monotonicMs() - conversation.at < followUpMs) opts.conversationId = conversation.id;
  s.run = ha.assistRun(opts, function (ev) { pipelineEvent(s, ev); });
  if (!SubscriptionCtor) {
    fail(s, msg('srv.haVoice.noMic', 'The remote\'s microphone did not answer'));
    return cb({ ok: false, error: 'no luna subscriptions' });
  }
  s.micUntil = Date.now() + micWaitMs;
  openMic(s);
  later(s, MAX_LISTEN_MS, function () { stopListening(s); });
  later(s, micWaitMs + 500, function () {
    if (s.listening && !micOpen(s)) micFailed(s, 'no answer');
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
    if (micDown || micElsewhere() || !readSettings().mic || !available()) return;
    micDown = true;
    micPress++;
    press(micPress, function (r) { if (r && r.ok) openCardFn(); });
  } else if (micDown) {
    micDown = false;
    release(micPress);
  }
}

/*
 * webOS 11: whether the Remote tab has the microphone (AI) button opening
 * something. That press is handled by the native key filter (lib/remotekeys),
 * so voice leaves it alone rather than both happening. Set to nothing, LG's
 * assistant is off and voice still listens. Checks legacy 'ai' as fallback.
 */
function micElsewhere() {
  return !!(nativeFn() && keys && keys.keyAction && (keys.keyAction('voice') || keys.keyAction('ai')));
}

// webOS 11: whether the switch has the microphone button listening, which keeps LG's voice input running.
function micOn() {
  return nativeFn() && readSettings().mic && available();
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
  if (s.source === 'mrcu') return openMrcu(s);
  if (!lunaFn) return startMic(s);
  if (nativeFn() && !remoteId) {
    return lunaFn(VOICE_INPUT + '/getDevices', {}, function (r) {
      var list = r && Array.isArray(r.devices) ? r.devices : [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].deviceType === 'remote' && typeof list[i].id === 'string') { remoteId = list[i].id; break; }
      }
      if (!remoteId) { s.opening = false; return micRetry(s, 'no remote among the voice devices'); }
      lunaFn(VOICE_INPUT + '/stopStreaming', micTarget(), function () { startMic(s); }, null, VOICE_SERVICE);
    });
  }
  lunaFn(VOICE_INPUT + '/stopStreaming', micTarget(), function () { startMic(s); }, null, VOICE_SERVICE);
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
  }, VOICE_SERVICE);
  sub.start();
}

// Not yet: asked again while there is time, as the remote's link may still be coming up.
function micRetry(s, why) {
  if (s.sub) { s.sub.stop(); s.sub = null; }
  // A remote paired again has another id: looked for afresh.
  if (nativeFn()) remoteId = '';
  if (Date.now() + micRetryMs > s.micUntil) return micFailed(s, why);
  later(s, micRetryMs, function () { if (s.listening && !micOpen(s) && !s.sub && !s.opening) openMic(s); });
}

// Whether the microphone's audio has a way in: LG's socket, or lginput2's buffer.
function micOpen(s) {
  return !!(s.sock || s.shm);
}

// Audio from the microphone, from either source: on to Home Assistant, and its level to the card.
function audioIn(s, chunk) {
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
}

/*
 * webOS 4: the status subscription first, so no block is missed, then the
 * buffer's name, then the remote is told to stream. Each "sending" is read
 * from the buffer at once, as lginput2 writes the next block over it.
 */
function openMrcu(s) {
  var sub = s.sub = new SubscriptionCtor(MRCU + '/voice/subscribeAudioStatus', { subscribe: true }, null, {
    message: function (r) { if (s.sub === sub) mrcuMessage(s, r); },
    close: function () { if (s.sub === sub && session === s && s.listening) { if (micOpen(s)) stopListening(s); else micRetry(s, 'closed'); } }
  });
  sub.start();
  lunaFn(MRCU + '/voice/setSharedMemory', { command: 'alloc' }, function (r) {
    if (session !== s || !s.listening || s.sub !== sub) return;
    var name = r && r.returnValue !== false && typeof r.shm_name === 'string' ? r.shm_name : '';
    if (!SHM_NAME.test(name)) { s.opening = false; return micRetry(s, 'no buffer (' + (r && (r.errorText || r.shm_name) || 'no answer') + ')'); }
    var fd;
    try { fd = fs.openSync(path.join(shmDir, name), 'r'); } catch (e) { s.opening = false; return micRetry(s, e.code || e.message); }
    s.shm = { fd: fd, buf: allocBuffer(SHM_SIZE) };
    var wait = Math.max(0, s.pressedAt + mrcuStartDelayMs - Date.now());
    later(s, wait, function () {
      if (!s.listening || !s.shm) return;
      lunaFn(MRCU + '/voice/sendCommand', { command: 0 }, function (c) {
        s.opening = false;
        if (session !== s || !s.listening) return;
        if (!c || c.returnValue === false) { closeShm(s); return micRetry(s, 'start refused (' + (c && c.errorText || 'no answer') + ')'); }
        if (s.tries > 1) console.log('havoice: the remote\'s microphone answered at try ' + s.tries);
      });
    });
  });
}

function mrcuMessage(s, r) {
  if (session !== s || !r || !s.listening) return;
  if (r.returnValue === false) {
    if (micOpen(s)) return stopListening(s);
    return micRetry(s, (r.errorCode || '') + ' ' + (r.errorText || ''));
  }
  if (r.state !== 'sending' || !s.shm) return;
  var size = Math.min(Number(r.audioSize) || 0, SHM_SIZE);
  // The remote stopped by itself (its own limit, or it went out of reach).
  if (!size) { if (s.bytes) stopListening(s); return; }
  var n;
  try { n = fs.readSync(s.shm.fd, s.shm.buf, 0, size, 0); } catch (e) { return stopListening(s); }
  if (n > 0) {
    // Copied: the run may hold it until Home Assistant has started.
    var chunk = allocBuffer(n);
    s.shm.buf.copy(chunk, 0, 0, n);
    audioIn(s, chunk);
  }
}

function closeShm(s) {
  if (!s.shm) return;
  try { fs.closeSync(s.shm.fd); } catch (e) {}
  s.shm = null;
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
    sock.on('data', function (chunk) { audioIn(s, chunk); });
    var closed = function (why) {
      if (session !== s || !s.listening || s.sock !== sock) return;
      later(s, REASON_WAIT_MS, function () { if (s.listening && s.sock === sock) micStopped(s, why); });
    };
    sock.on('error', function (e) { closed('socket error: ' + (e && e.message || '')); });
    sock.on('end', function () { closed('socket closed'); });
  }
  // LG stopped it: its own limit, a long silence, or the remote gone.
  if (r.state === 'voice stop' && s.listening) micStopped(s, typeof r.reason === 'string' ? r.reason : '');
}

/*
 * The microphone stopped with the button still down. When LG's limit was
 * counted from an earlier press (webOS 11.2, a 75QNED85TUA), it is opened
 * again, once, and what was said so far is kept. Otherwise the speech ends.
 */
function micStopped(s, why) {
  var held = Date.now() - s.pressedAt;
  var again = why === 'timeout occurs' && !s.reopened && held < STREAM_LIMIT_MS - 1000;
  console.log('havoice: the microphone stopped ' + (held / 1000).toFixed(1) + ' s into a press (' +
    (why || 'no reason given').slice(0, 80) + ')' + (again ? ', opened again' : ''));
  if (!again) return stopListening(s);
  s.reopened = true;
  s.sub.stop();
  s.sub = null;
  if (s.sock) { try { s.sock.destroy(); } catch (e) {} s.sock = null; }
  s.micUntil = Date.now() + micWaitMs;
  openMic(s);
}

function closeMic(s) {
  if (s.sub) { s.sub.stop(); s.sub = null; }
  if (s.sock) { try { s.sock.destroy(); } catch (e) {} s.sock = null; }
  if (s.source === 'mrcu') {
    // Stopped, never freed: the buffer is nlp's too.
    closeShm(s);
    if (lunaFn) lunaFn(MRCU + '/voice/sendCommand', { command: 1 }, function () {});
    return;
  }
  if (!lunaFn) return;
  var target = micTarget();
  function stop(tries) {
    lunaFn(VOICE_INPUT + '/stopStreaming', target, function (r) {
      // 2004 is already stopped. Retry briefly: luna-send releases the shared
      // service name as the subscription child stops, and the stop needs it.
      var done = r && (r.returnValue === true || r.errorCode === '2004');
      if (done || tries >= 4) return;
      setTimeout(function () {
        // Pressed again meanwhile: that press stops what is left, and this one would be in its way.
        if (!session || !session.listening) stop(tries + 1);
      }, 100);
    }, null, VOICE_SERVICE);
  }
  stop(1);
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
// The answer's words, as Home Assistant gives them to its text-to-speech.
function rawSpeechOf(data) {
  var r = data && data.intent_output && data.intent_output.response;
  var speech = r && r.speech;
  var text = speech && ((speech.plain && speech.plain.speech) || (speech.ssml && speech.ssml.speech));
  return typeof text === 'string' ? text.trim() : '';
}

/*
 * The reply for the card, less the directions some voices read from it, such
 * as ElevenLabs' [laughs] or [speaks softly]: one to three lower-case words in
 * square brackets. The speech is made by Home Assistant and keeps them.
 */
function speechOf(data) {
  return rawSpeechOf(data).replace(/\[[a-z]+(?: [a-z]+){0,2}\]\s*/g, '').trim();
}

function pipelineEvent(s, ev) {
  if (session !== s) return;
  var data = ev.data || {};
  if (ev.type === 'stt-end') {
    s.heard = (data.stt_output && typeof data.stt_output.text === 'string') ? data.stt_output.text.trim() : '';
    if (!s.listening) show({ state: 'thinking', session: s.no, heard: s.heard });
  } else if (ev.type === 'intent-end') {
    var reply = speechOf(data) || msg('srv.haVoice.done', 'Done');
    s.answered = true;
    var talk = data.intent_output && data.intent_output.conversation_id;
    conversation = typeof talk === 'string' && talk ? { id: talk, pipeline: s.pipeline, at: monotonicMs() } : null;
    var card = { state: 'done', session: s.no, heard: s.heard, reply: reply };
    if (s.briefCard) card.brief = true;
    show(card);
    if (!s.mediaPlayer || s.wav) endSession(s);
    if (s.wav) speakWav(rawSpeechOf(data), s.pipeline);
  } else if (ev.type === 'tts-end') {
    var ttsOut = data.tts_output || {};
    var mediaId = typeof ttsOut.media_id === 'string' ? ttsOut.media_id : '';
    var directUrl = typeof ttsOut.url === 'string' && ttsOut.url ? (ha && ha.resolveUrl ? ha.resolveUrl(ttsOut.url) : ttsOut.url) : '';
    var contentId = mediaId || directUrl;
    var contentType = typeof ttsOut.mime_type === 'string' && ttsOut.mime_type ? ttsOut.mime_type : 'music';
    if (s.mediaPlayer === THIS_TV) {
      speakOnTv(typeof ttsOut.url === 'string' ? ttsOut.url : '');
    } else if (s.mediaPlayer && contentId && ha && ha.callService) {
      var target = s.mediaPlayer;
      ha.callService('media_player', 'play_media', {
        entity_id: target,
        media_content_id: contentId,
        media_content_type: contentType,
        announce: true
      }, function (r) {
        if (!r || r.ok) return;
        // Some media players reject media-source:// or announce; retry once with the direct URL.
        if (mediaId && directUrl && directUrl !== contentId) {
          ha.callService('media_player', 'play_media', {
            entity_id: target,
            media_content_id: directUrl,
            media_content_type: 'music'
          }, function (r2) {
            if (r2 && !r2.ok) console.log('havoice: TTS playback failed on ' + target + ': ' + (r2.error || 'error'));
          });
          return;
        }
        console.log('havoice: TTS playback failed on ' + target + ': ' + (r.error || 'error'));
      });
    }
    endSession(s);
  } else if (ev.type === 'error') {
    var code = data.code || '';
    var text = code === 'stt-no-text-recognized' ? msg('srv.haVoice.notHeard', 'Nothing was heard')
      : (data.message || ev.message || msg('srv.haVoice.noAnswer', 'Home Assistant did not answer'));
    // If the written answer is already on screen, a TTS-stage failure shouldn't overwrite it.
    if (s.answered) {
      console.log('havoice: TTS failed: ' + text);
      endSession(s);
    } else {
      fail(s, text);
    }
  } else if (ev.type === 'run-end' && session === s) {
    endSession(s);
  }
}

// The reply's audio, fetched from Home Assistant and played on the TV.
function speakOnTv(rel) {
  if (!tvSpeaker || !rel || !ha || !ha.ttsAudio) return console.log('havoice: no reply to speak on the TV');
  ha.ttsAudio(rel, playReply);
}

// The same where the TV plays only a WAV, which Home Assistant is asked to make of the reply's words.
function speakWav(text, pipeline) {
  if (!text || !ha || !ha.ttsWav) return console.log('havoice: no reply to speak on the TV');
  var no = sessionNo;
  ha.ttsWav(text, pipeline, function (r) { if (no === sessionNo) playReply(r); });
}

function playReply(r) {
  if (!r || !r.ok) return console.log('havoice: could not fetch the reply\'s audio: ' + (r && r.error || 'no answer'));
  // A press since then has asked something else.
  if (session) return;
  tvSpeaker.play(r.body, function (err) {
    if (err) console.log('havoice: could not speak the reply on the TV: ' + err);
  });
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

/*
 * The card's last state ({ state, session, level, heard, reply, at }, or
 * null), with the labels the card shows while listening and thinking.
 */
function cardState() {
  return { ok: true, card: latest, labels: {
    listening: msg('srv.haVoice.listening', 'Listening\u2026'),
    thinking: msg('srv.haVoice.thinking', 'Thinking\u2026')
  } };
}

module.exports = {
  init: init,
  start: start,
  micKey: micKey,
  micOn: micOn,
  cardState: cardState,
  onAskEvent: onAskEvent,
  available: available,
  supported: supported,
  status: status,
  setOn: setOn,
  setPipeline: setPipeline,
  setMediaPlayer: setMediaPlayer,
  setBriefCard: setBriefCard,
  press: press,
  release: release,
  levelOf: levelOf,
  VOICE_KEY: VOICE_KEY,
  THIS_TV: THIS_TV,
  _stop: stopSession
};
