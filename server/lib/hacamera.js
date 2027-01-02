/*
 * lib/hacamera.js - a Home Assistant camera on the TV's screen, as for a
 * doorbell's ring
 *
 * Home Assistant sends the card to <prefix>/command/haCamera as JSON:
 *
 *   {"id": "doorbell", "title": "Someone's at the door", "message": "Front door",
 *    "camera": "camera.front_door", "position": "top-right", "size": "large",
 *    "options": [{"id": "unlock", "label": "Unlock"}], "focus": 0, "timeout": 30}
 *
 * The camera app (assets/hacamera-app/), an overlay like the question app,
 * shows a card in a corner over the picture with the camera's live picture
 * and a button for each option. Without options it has none, and OK or Back
 * dismisses it. What became of it goes back on <prefix>/events/haCamera, the
 * event entity's topic: event_type "answer" with the option's id in
 * "choice", "dismissed" for Back, "timeout" when left alone, "replaced" when
 * another card or a question (lib/ask.js) took its place, as the TV shows
 * one of the two at a time, "closed" when
 * <prefix>/command/haCameraClose took it away, or "failed" when the TV would
 * not show it.
 *
 * "size": "compact" makes the card a short banner, the picture beside the
 * text rather than over it, for a ring that should not cover a third of the
 * screen. "size": "full" fills the screen with the picture, the title over
 * its top.
 *
 * "sound" is whether the card comes with a chime, or which (lib/chime.js).
 *
 * "extend": false leaves out the button that starts the card's timeout again.
 *
 * "polite": true leaves a camera the viewer opened to watch where it is: the
 * card is not shown, and Home Assistant hears "failed".
 *
 * "video": false keeps the picture as Home Assistant's stills, and "video":
 * true plays it whatever the TV's own picture does. Without either, a TV whose
 * picture goes black under a playing video (#2523) goes back to the stills by
 * itself: watchPicture() below.
 *
 * "keyDelay": 2 has the card ignore the remote for its first 2 seconds (up
 * to 10), so a key pressed just as it comes up, meant for the app behind it,
 * neither answers nor dismisses it. Without it the card takes keys at once.
 *
 * The Home Assistant bar (lib/habar.js) opens a card of its own for a camera
 * on it, to watch: watch() below. Home Assistant hears nothing of those.
 *
 * The page reads the picture from /api/hacamera/stream with the card's
 * random token, handed to the app in its launch parameters: the server asks
 * Home Assistant for the camera's MJPEG stream with its own token, which
 * never reaches the page, and only while the card stands. That shows at
 * once, but Home Assistant makes it from stills for a camera with no MJPEG
 * of its own, at most 2 a second. The page then asks for the camera's HLS
 * stream (/api/hacamera/hls-start), Home Assistant's full-rate video, and
 * plays it in place of the stills once it runs. Its files are relayed under
 * /api/hacamera/hls/<card token>/, so the stream's own address stays here.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var util = require('./util');

var APP = 'com.tvweb.hacamera';
var MAX_OPTIONS = 4;
var MAX_TEXT = 200;
var MAX_LABEL = 40;
var DEFAULT_TIMEOUT_S = 30;
var MAX_TIMEOUT_S = 600;
// A camera the viewer opened to watch stands longer than a card sent to them.
var WATCH_TIMEOUT_S = 3600;
var MAX_KEY_DELAY_S = 10;
var POSITIONS = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
var SIZES = ['large', 'compact', 'full'];
var CAMERA_ID = /^camera\.[a-z0-9_]+$/;
// The server ends the card itself this long after the page should have, for
// a page that never opened or never got its answer back.
var GRACE_MS = 5000;
// The page asks for its card every second. This long without a word, another
// app has taken its place on the screen.
var SILENT_MS = 5000;
// The same for a page that has not asked yet, which a cold start keeps waiting.
var OPEN_MS = 30000;
// The TV's picture is looked at this often as a pop-up card's video starts,
// and again soon after it read black, for as long as the page waits for video.
var LOOK_MS = 1000;
var CONFIRM_MS = 300;
var LOOK_FOR_MS = 30000;
// The picture has this long to come back once the video has stopped.
var BACK_MS = 4000;
// The cards in a row whose video blacked the picture out before later ones
// keep the stills. One can be chance: a source changing to HDR as it starts.
var BLACKOUTS = 2;

var lunaFn = null;
var tvAppFn = null;
// Whether Home Assistant's API is set up, which the camera's picture needs.
var haReadyFn = function () { return true; };
// Called as a card goes up: the TV shows one overlay of this kind at a time.
var onShowFn = function () {};
// Plays what a card's "sound" asks for, once the card is up.
/** @type {function(*): void} */
var chimeFn = function () {};
/** @type {function(Object): void} */
var publishFn = function () {};
// The TV's webOS version's major number, for videoOnTv().
var webosMajor = 0;
// Where the blackouts are kept, and the TV's software version now, or ''.
var stateFile = '';
var softwareFn = function () { return ''; };
var installed = null;   // whether the app is on the TV, once looked at
var pending = null;     // { id, title, message, camera, position, size, options, focus, timeout, keyDelay, seq, token }
var backstop = null;
var silence = null;
var seq = 0;
// tvpower counts minutes without a button press, not the card's live video, and
// would start the screen saver over a camera being watched.
var saver = require('./saverhold').create('glasshouse-camera');
// The window manager would close the card after two minutes without a press.
var overlayStay = require('./overlaystay');

function trimmed(v, max) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().substring(0, max);
}

// The card as sent, or { error } with what was wrong in it. A camera name
// that is missing or not a camera entity, a typo in an automation, leaves the
// card without a picture, with why in "warning", so the alert still shows.
function parse(raw, longestS) {
  var c = raw;
  if (typeof raw === 'string') {
    try { c = JSON.parse(raw); } catch (e) { return { error: 'not JSON' }; }
  }
  if (!c || typeof c !== 'object') return { error: 'not an object' };
  var camera = trimmed(c.camera, 255).toLowerCase();
  var warning = '';
  if (!camera) warning = 'no camera';
  else if (!CAMERA_ID.test(camera)) {
    warning = 'camera ' + JSON.stringify(trimmed(c.camera, 80)) + ' is not a camera entity';
    camera = '';
  }
  var options = [];
  (Array.isArray(c.options) ? c.options : []).forEach(function (o, i) {
    if (options.length >= MAX_OPTIONS) return;
    if (typeof o === 'string') o = { id: o, label: o };
    if (!o || typeof o !== 'object') return;
    var label = trimmed(o.label || o.title || o.id, MAX_LABEL);
    var id = trimmed(o.id || label || ('option' + (i + 1)), MAX_LABEL);
    if (label) options.push({ id: id, label: label });
  });
  var timeout = parseInt(c.timeout, 10);
  if (!(timeout > 0)) timeout = DEFAULT_TIMEOUT_S;
  if (timeout > (longestS || MAX_TIMEOUT_S)) timeout = longestS || MAX_TIMEOUT_S;
  var focus = parseInt(c.focus, 10);
  if (!(focus >= 0 && focus < options.length)) focus = 0;
  var keyDelay = parseFloat(c.keyDelay);
  if (!(keyDelay > 0)) keyDelay = 0;
  if (keyDelay > MAX_KEY_DELAY_S) keyDelay = MAX_KEY_DELAY_S;
  var position = trimmed(c.position, 20).toLowerCase();
  if (POSITIONS.indexOf(position) === -1) position = 'top-right';
  var size = trimmed(c.size, 20).toLowerCase();
  if (SIZES.indexOf(size) === -1) size = 'large';
  var title = trimmed(c.title, MAX_TEXT), message = trimmed(c.message, MAX_TEXT);
  if (!camera && !title && !message) return { error: warning + ', and no title or message' };
  return {
    warning: warning,
    card: {
      id: trimmed(c.id, MAX_LABEL) || 'camera',
      title: title,
      message: message,
      camera: camera,
      position: position,
      size: size,
      options: options,
      focus: focus,
      timeout: timeout,
      keyDelay: keyDelay,
      extend: c.extend !== false,
      polite: c.polite === true,
      sound: c.sound,
      video: c.video !== false,
      // Asked for by name: played even where it blacks out the TV's picture.
      alwaysVideo: c.video === true
    }
  };
}

function finish(eventType, choice) {
  if (!pending) return false;
  var c = pending;
  pending = null;
  stopWebRtc(c);
  clearTimeout(backstop);
  backstop = null;
  // The app closes itself just after its card: not started again into that.
  warmedAt = Date.now() - WARM_AGAIN_MS + WARM_AFTER_CARD_MS;
  clearTimeout(silence);
  silence = null;
  letGo();
  // A card opened from the bar is the viewer's own: Home Assistant asked for none.
  if (c.quiet) return true;
  var out = { event_type: eventType, id: c.id };
  if (choice) {
    out.choice = choice.id;
    out.label = choice.label;
  }
  publishFn(out);
  return true;
}

/*
 * On webOS 10 an app launched with its card came up about 2 s later (in the
 * TV's log); started out of sight and then sent the card, it is up at once.
 */
function launch(c, cb) {
  startAhead(function () {
    // Over before the TV answered: launched now, it would take the place of a later card.
    if (pending !== c) return cb(true);
    lunaFn('com.webos.applicationManager/launch', { id: APP, params: { card: c.seq, token: c.token } }, function (r) {
      cb(!!(r && r.returnValue), r);
    });
  });
}

// Keeps the TV from covering or closing the card while it is on the screen.
function holdOn(c) {
  c.silent = false;
  saver.hold(c.until - Date.now());
  if (c.timeout * 1000 >= overlayStay.LG_MS) overlayStay.hold();
}
function letGo() {
  saver.release();
  overlayStay.release();
}

function waitForWord(c, ms) {
  clearTimeout(silence);
  silence = setTimeout(function () {
    if (pending !== c) return;
    c.silent = true;
    letGo();
  }, ms);
  if (silence.unref) silence.unref();
}
// The page asked for its card, so it is on the screen, again if it was silent.
function heard(c) {
  waitForWord(c, SILENT_MS);
  if (c.silent) holdOn(c);
}

// The server's own end of the card, its timeout after it went up or was last restarted.
function armBackstop(c) {
  clearTimeout(backstop);
  backstop = setTimeout(function () {
    if (pending === c) finish('timeout');
  }, c.timeout * 1000 + GRACE_MS);
  if (backstop.unref) backstop.unref();
  c.until = Date.now() + c.timeout * 1000 + GRACE_MS;
  holdOn(c);
}

/*
 * The camera app started out of sight, so that the card asked for next does
 * not wait for the app to start. The app closes itself where none follows;
 * WARM_AGAIN_MS is short of its own wait, so it is asked for again in time.
 * On webOS 10 only: webOS 4 loses a card that arrives before the app has
 * loaded, and a launch with the card is quick there.
 */
var WARM_AGAIN_MS = 80000, WARM_AFTER_CARD_MS = 2500;
var warmedAt = 0;
function startAhead(cb) {
  if (webosMajor !== 10 || Date.now() - warmedAt < WARM_AGAIN_MS) return cb();
  warmedAt = Date.now();
  lunaFn('com.webos.applicationManager/launch', { id: APP, preload: 'full', params: { warm: true } }, cb);
}

function warm() {
  if (!pending && lunaFn) startAhead(function () {});
}

// Shows a card; cb({ ok, error }). quiet: what becomes of it is not published.
function show(raw, cb, quiet) {
  cb = cb || function () {};
  var parsed = parse(raw, quiet ? WATCH_TIMEOUT_S : 0);
  if (!parsed.card) return cb({ ok: false, error: parsed.error });
  if (!lunaFn) return cb({ ok: false, error: 'not ready' });
  if (parsed.warning) console.log('hacamera: ' + parsed.card.id + ': ' + parsed.warning + ', shown without a picture');
  // Without Home Assistant's API the card would open with no picture: it is
  // refused here, and Home Assistant told, instead.
  if (parsed.card.camera && !haReadyFn()) {
    if (!quiet) publishFn({ event_type: 'failed', id: parsed.card.id });
    return cb({ ok: false, error: 'Home Assistant API not set up in Glasshouse' });
  }
  // One behind another app is not being watched, so it gives way.
  if (parsed.card.polite && pending && pending.quiet && !pending.silent) {
    if (!quiet) publishFn({ event_type: 'failed', id: parsed.card.id });
    return cb({ ok: false, error: 'a camera is being watched' });
  }
  onShowFn();
  finish('replaced');
  var c = parsed.card;
  if (quiet) c.quiet = true;
  c.wantsVideo = c.video;
  if (watched(c) && blackouts() >= BLACKOUTS) c.video = false;
  c.seq = ++seq;
  c.token = crypto.randomBytes(16).toString('hex');
  pending = c;
  armBackstop(c);

  function go() {
    launch(c, function (ok, r) {
      if (ok) {
        if (pending === c && !silence) waitForWord(c, OPEN_MS);
        // Not for a camera the viewer opened.
        if (pending === c && !c.quiet) chimeFn(c.sound);
        return cb({ ok: true });
      }
      console.log('hacamera: launch refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer'));
      if (pending === c) finish('failed');
      cb({ ok: false, error: 'the TV would not open the camera card' });
    });
  }
  if (installed === true || !tvAppFn) return go();
  // Installed the first time it is needed; the install leaves it in place
  // for the next card.
  tvAppFn('status', function (st) {
    if (st && st.installed) { installed = true; return go(); }
    tvAppFn('install', function (r) {
      installed = !!(r && r.ok);
      if (!installed) {
        console.log('hacamera: app could not be installed');
        if (pending === c) finish('failed');
        return cb({ ok: false, error: 'the camera app could not be put on the TV' });
      }
      go();
    });
  });
}

/*
 * A camera to watch, from the Home Assistant bar: the card with the camera
 * alone, titled with its name, in a window at the top right or full
 * screen, for WATCH_TIMEOUT_S unless closed first.
 */
var WATCH_ID = 'habar';
function watch(camera, title, full, cb) {
  show({
    id: WATCH_ID, camera: camera, title: title, size: full ? 'full' : 'large',
    position: 'top-right', timeout: WATCH_TIMEOUT_S
  }, cb, true);
}

/*
 * Whether the TV's browser can play a camera's video:
 * - webOS 8+ (Chromium 94+): WebCodecs VideoDecoder and MediaStreamTrackProcessor
 *   decode HLS and WebRTC onto a canvas in pop-up and full-screen cards.
 * - webOS 4-7 (Chromium 53-87): native <video> plays WebRTC streams inside
 *   Chromium's UI layer (pop-up and full screen) and HLS in full screen.
 * Older TVs (webOS 2-3) keep the stills.
 */
function canvasVideoOnTv() {
  return webosMajor >= 8;
}
function videoOnTv() {
  return webosMajor >= 4;
}

/*
 * On webOS 4 to 7 the page's <video> can take the TV's one video output: the
 * TV then mutes its own picture, sound playing on, until the video stops (an
 * OLED55A16LA on webOS 6 with HDR10 on HDMI, #2523). An OLED65B8SLC on webOS
 * 4.4.3 draws the video with the page instead, and its picture stays; it has
 * no videooutput service, so nothing is read there and the video plays on.
 *
 * So the picture is looked at while a pop-up card's video starts. Gone black
 * twice running, the card goes back to the stills. The picture coming back
 * then shows the video was the cause, which is kept in stateFile, for the TV's
 * present software only, so an update to it tries the video again.
 */
function watched(c) {
  return !!c.camera && c.video && !c.alwaysVideo && c.size !== 'full' && videoOnTv() && !canvasVideoOnTv();
}
function software() {
  return String(softwareFn() || '');
}
function blackouts() {
  var s = stateFile ? util.readJson(stateFile, null) : null;
  if (!s || !(s.blackouts > 0)) return 0;
  var now = software();
  return now && s.software !== now ? 0 : s.blackouts;
}
function keepBlackouts(n) {
  if (!stateFile || blackouts() === n) return;
  try { util.writeJsonAtomic(stateFile, { blackouts: n, software: software() }); } catch (e) {
    console.log('hacamera: could not keep what the video did to the picture: ' + e.message);
  }
}
// The main picture as { context, black, ours }, or null with none on screen.
function mainPicture(cb) {
  lunaFn('com.webos.service.videooutput/getStatus', {}, function (r) {
    var v = (r && Array.isArray(r.video) ? r.video : []).filter(function (x) { return x && x.sink === 'MAIN'; })[0];
    cb(v && v.connected === true ? { context: v.context, black: v.muted === true, ours: v.appId === APP } : null);
  });
}
function later(fn, ms) {
  var t = setTimeout(fn, ms);
  if (t.unref) t.unref();
}
function watchPicture(c, rtc) {
  var before = null, suspect = false, until = Date.now() + LOOK_FOR_MS;
  function here() { return pending === c && c.webrtc === rtc; }
  function look() {
    if (!here()) return;
    mainPicture(function (p) {
      if (!here()) return;
      if (before !== null && p && (p.ours || (p.black && p.context === before))) {
        if (suspect) return blackedOut(c, before);
        suspect = true;
        return later(look, CONFIRM_MS);
      }
      suspect = false;
      if (p && !p.black && !p.ours) before = p.context;
      if (Date.now() < until) return later(look, LOOK_MS);
      // Home Assistant's end took the call, and the picture has stayed.
      if (before !== null && rtc.events.some(function (ev) { return ev.type === 'answer'; })) keepBlackouts(0);
    });
  }
  look();
}
function blackedOut(c, context) {
  console.log('hacamera: ' + c.camera + ': the video blacked out the TV\'s picture; back to stills');
  c.video = false;
  c.tookPicture = true;
  // The page hears its session has ended, and shows the stills.
  stopWebRtc(c);
  var until = Date.now() + BACK_MS;
  (function look() {
    mainPicture(function (p) {
      if (p && !p.black && p.context === context) return keepBlackouts(Math.min(blackouts() + 1, BLACKOUTS));
      if (Date.now() < until) later(look, CONFIRM_MS);
    });
  })();
}

// Takes the card away, as when the door was answered elsewhere: id, where
// given, must be the card's. The page closes at its next look.
function close(id) {
  id = trimmed(id, MAX_LABEL);
  if (!pending || (id && id !== pending.id)) return false;
  return finish('closed');
}

function tokenMatches(token) {
  return !!pending && typeof token === 'string' && token.length > 0 && token === pending.token;
}

// What the page shows: the card waiting, or null, for its token only.
function current(token) {
  if (!tokenMatches(token)) return null;
  heard(pending);
  var mjpegLive = !!(pending.mjpegFrames >= 2 && (Date.now() - pending.mjpegLastAt) < 10000);
  return {
    seq: pending.seq, id: pending.id, title: pending.title, message: pending.message, picture: !!pending.camera,
    position: pending.position, size: pending.size, options: pending.options, focus: pending.focus, timeout: pending.timeout,
    extend: pending.extend,
    video: pending.video,
    keyDelay: pending.keyDelay || 0,
    // Opened from the bar to watch: no countdown shown.
    watch: !!pending.quiet,
    // True while Home Assistant's MJPEG relay is actively delivering multiple frames.
    live: mjpegLive
  };
}

function noteMjpegFrame(token) {
  if (!tokenMatches(token)) return;
  pending.mjpegFrames = (pending.mjpegFrames || 0) + 1;
  pending.mjpegLastAt = Date.now();
}

// The camera entity of the card waiting, for its token only, or ''.
function cameraFor(token) {
  return tokenMatches(token) ? pending.camera : '';
}

// The folder of Home Assistant's HLS stream for the card waiting (haentity's
// cameraHls), kept with the card so it goes with it.
function setHls(token, folder) {
  if (tokenMatches(token)) pending.hls = folder;
}
function hlsFor(token) {
  return tokenMatches(token) && pending.hls || '';
}
// True the first time the card's video takes a segment, for the log.
function firstSegment(token) {
  if (!tokenMatches(token) || pending.hlsPlaying) return false;
  pending.hlsPlaying = true;
  return true;
}

/*
 * The card's WebRTC session (haentity's cameraWebRtc), for a camera Home
 * Assistant plays only that way: the page sends its offer and candidates
 * here, and polls for Home Assistant's answer and candidates. Ends with the
 * card.
 */
function startWebRtc(token, start) {
  if (!tokenMatches(token)) return null;
  var c = pending;
  stopWebRtc(c);
  var rtc = { sessionId: '', events: [], waiting: [], stop: null, early: [] };
  c.webrtc = rtc;
  rtc.stop = start(function (ev) {
    if (c.webrtc !== rtc) return;
    if (ev.type === 'session') {
      rtc.sessionId = ev.session_id || '';
      var early = rtc.early;
      rtc.early = [];
      early.forEach(function (f) { f(); });
    }
    rtc.events.push(ev);
    var w = rtc.waiting;
    rtc.waiting = [];
    w.forEach(function (f) { f(); });
  });
  if (watched(c)) watchPicture(c, rtc);
  return rtc;
}
function webRtcFor(token) {
  return tokenMatches(token) && pending.webrtc || null;
}
function stopWebRtc(c) {
  if (!c || !c.webrtc) return;
  var rtc = c.webrtc;
  c.webrtc = null;
  if (rtc.stop) rtc.stop();
  rtc.waiting.forEach(function (f) { f(); });
  rtc.waiting = [];
}

/*
 * From the page: the card's restart button, pressed to keep watching. Its
 * whole timeout starts again; Home Assistant hears nothing until it ends.
 */
function restart(token) {
  if (!tokenMatches(token) || pending.extend === false) return false;
  armBackstop(pending);
  return true;
}

/*
 * From the page: a card made full screen, or put back in its window. Returns
 * whether it may play video at that size, or null for a card that keeps its
 * size: a compact one, or one with no camera.
 */
function resize(token, full) {
  if (!tokenMatches(token) || !pending.camera || pending.size === 'compact') return null;
  pending.size = full ? 'full' : 'large';
  pending.video = pending.wantsVideo;
  if (watched(pending) && (pending.tookPicture || blackouts() >= BLACKOUTS)) pending.video = false;
  return { video: pending.video };
}

/*
 * From the page: choice is an option's id, or empty with how it ended
 * ('dismissed' or 'timeout'). A token that is not the card waiting's is an
 * answer to one already replaced, or not from the app, and is dropped.
 */
function answer(token, choice, how) {
  if (!tokenMatches(token)) return false;
  if (choice) {
    var picked = pending.options.filter(function (o) { return o.id === choice; })[0];
    if (!picked) return false;
    return finish('answer', picked);
  }
  return finish(how === 'timeout' ? 'timeout' : 'dismissed');
}

/*
 * opts: luna (call), tvApp(action, cb) the app's install script,
 * publish(event) what became of the card, to MQTT, haReady() whether Home
 * Assistant's API is set up, onShow() as a card goes up, webos the TV's
 * webOS version, stateFile where the blackouts are kept, software() the TV's
 * software version, or '' while unknown.
 */
function init(opts) {
  opts = opts || {};
  if (opts.luna) {
    lunaFn = opts.luna;
    overlayStay.init({ luna: lunaFn });
  }
  saver.init(opts);
  if (typeof opts.tvApp === 'function') tvAppFn = opts.tvApp;
  if (typeof opts.publish === 'function') publishFn = opts.publish;
  if (typeof opts.haReady === 'function') haReadyFn = opts.haReady;
  if (typeof opts.onShow === 'function') onShowFn = opts.onShow;
  if (typeof opts.chime === 'function') chimeFn = opts.chime;
  if (opts.stateFile) stateFile = opts.stateFile;
  if (typeof opts.software === 'function') softwareFn = opts.software;
  if (opts.webos) webosMajor = parseInt(String(opts.webos), 10) || 0;
}

// The app is reinstalled by a release; it is looked at again before the next card.
function forgetInstalled() {
  installed = null;
}

module.exports = {
  APP: APP,
  EVENT_TYPES: ['answer', 'dismissed', 'timeout', 'replaced', 'closed', 'failed'],
  init: init,
  parse: parse,
  show: show,
  watch: watch,
  resize: resize,
  warm: warm,
  videoOnTv: videoOnTv,
  canvasVideoOnTv: canvasVideoOnTv,
  noteMjpegFrame: noteMjpegFrame,
  current: current,
  // Whether a card is up, and not behind another app.
  busy: function () { return !!pending && !pending.silent; },
  cameraFor: cameraFor,
  setHls: setHls,
  startWebRtc: startWebRtc,
  webRtcFor: webRtcFor,
  hlsFor: hlsFor,
  firstSegment: firstSegment,
  answer: answer,
  restart: restart,
  close: close,
  // The card up gives way to another overlay: 'replaced'.
  replace: function () { return finish('replaced'); },
  forgetInstalled: forgetInstalled
};
