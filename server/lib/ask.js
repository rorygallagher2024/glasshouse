/*
 * lib/ask.js - a question on the TV's screen, answered with the remote
 *
 * Home Assistant sends a question to <prefix>/command/ask as JSON:
 *
 *   {"id": "cinema", "title": "Cinema mode?", "message": "Dim the lights",
 *    "options": [{"id": "yes", "label": "Yes"}, {"id": "no", "label": "No"}],
 *    "timeout": 25}
 *
 * The question app (assets/ask-app/), an overlay like the input bar, shows it
 * over the picture with a button for each option. The answer goes back on
 * <prefix>/events/ask, the event entity's topic: event_type "answer" with the
 * option's id in "choice", "dismissed" for Back, "timeout" when left alone,
 * "replaced" when another question came before it was answered, or "closed"
 * when <prefix>/command/askClose took it away, as when it was answered
 * elsewhere. The page asks every second whether its question still stands,
 * and closes when it does not.
 *
 * The app opens assets/ask.html from the server, as Glasshouse Home's app
 * opens home.html, so the card has Glasshouse's font and answers with a POST
 * behind the CSRF guard. Each question has a random token, handed to the app
 * in its launch parameters: reading the question and answering it need it, so
 * nothing else on the TV, such as a page counting through seq, can answer.
 *
 * A question can carry a Home Assistant camera, as a doorbell's ring does:
 *
 *   {"id": "door", "title": "Someone's at the door", "camera": "camera.front",
 *    "options": [{"id": "unlock", "label": "Unlock"}], "timeout": 30}
 *
 * The card then sits in a corner (position: top-right unless given) with the
 * camera's live picture, which the page reads from /api/ask/camera with the
 * question's token: the server asks Home Assistant for it with its own token,
 * which never reaches the page. A camera card needs no options; without any
 * it has no buttons, and OK or Back dismisses it.
 *
 * A question asked from the server itself can follow an answer with what
 * that answer set going: progress(id, ...) right after the answer turns the
 * card into a progress card, read from /api/ask/progress with the same token,
 * as the update question does while a release installs.
 *
 * Strict ES5: runs on node 0.12.
 */
var crypto = require('crypto');
var msg = require('./say').msg;

var APP = 'com.tvweb.ask';
var MAX_OPTIONS = 4;
var MAX_TEXT = 200;
var MAX_LABEL = 40;
var DEFAULT_TIMEOUT_S = 30;
var POSITIONS = ['top-right', 'top-left', 'bottom-right', 'bottom-left', 'bottom'];
var CAMERA_ID = /^camera\.[a-z0-9_]+$/;
var MAX_TIMEOUT_S = 600;
// The server answers "timeout" itself this long after the page should have,
// for a page that never opened or never got its answer back.
var GRACE_MS = 5000;

var lunaFn = null;
var tvAppFn = null;
/** @type {function(Object): void} */
var publishFn = function () {};
var installed = null;   // whether the app is on the TV, once looked at
var pending = null;     // { id, title, message, options, timeout, seq, token }
var backstop = null;
var seq = 0;
var answered = null;    // { id, token } of the question last answered
var shown = null;       // the progress card: { token, title, message, step, steps, state, doneText }
var shownTimer = null;
// A progress card left alone this long after its last change is dropped.
var PROGRESS_KEEP_MS = 5 * 60 * 1000;

function trimmed(v, max) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().substring(0, max);
}

// The question as sent, or null with what was wrong in it.
function parse(raw) {
  var q = raw;
  if (typeof raw === 'string') {
    var text = raw.trim();
    if (text.charAt(0) !== '{') q = { title: text };
    else {
      try { q = JSON.parse(text); } catch (e) { return { error: 'not JSON' }; }
    }
  }
  if (!q || typeof q !== 'object') return { error: 'not an object' };
  var title = trimmed(q.title || q.question, MAX_TEXT);
  var message = trimmed(q.message, MAX_TEXT);
  if (!title && !message) return { error: 'no title or message' };
  var options = [];
  (Array.isArray(q.options) ? q.options : []).forEach(function (o, i) {
    if (options.length >= MAX_OPTIONS) return;
    if (typeof o === 'string') o = { id: o, label: o };
    if (!o || typeof o !== 'object') return;
    var label = trimmed(o.label || o.title || o.id, MAX_LABEL);
    var id = trimmed(o.id || label || ('option' + (i + 1)), MAX_LABEL);
    if (label) options.push({ id: id, label: label });
  });
  var camera = trimmed(q.camera, 255).toLowerCase();
  if (camera && !CAMERA_ID.test(camera)) return { error: 'camera is not a camera entity' };
  if (!options.length && !camera) {
    options = [{ id: 'yes', label: msg('srv.ask.yes', 'Yes') }, { id: 'no', label: msg('srv.ask.no', 'No') }];
  }
  var position = trimmed(q.position, 20).toLowerCase();
  if (POSITIONS.indexOf(position) === -1) position = camera ? 'top-right' : 'bottom';
  var timeout = parseInt(q.timeout, 10);
  if (!(timeout > 0)) timeout = DEFAULT_TIMEOUT_S;
  if (timeout > MAX_TIMEOUT_S) timeout = MAX_TIMEOUT_S;
  var focus = parseInt(q.focus, 10);
  if (!(focus >= 0 && focus < options.length)) focus = 0;
  return {
    question: {
      id: trimmed(q.id, MAX_LABEL) || 'question',
      title: title,
      message: message,
      options: options,
      focus: focus,
      timeout: timeout,
      camera: camera,
      position: position
    }
  };
}

function finish(eventType, choice) {
  if (!pending) return false;
  var q = pending;
  pending = null;
  clearTimeout(backstop);
  backstop = null;
  var out = { event_type: eventType, id: q.id };
  if (choice) {
    out.choice = choice.id;
    out.label = choice.label;
  }
  publishFn(out);
  return true;
}

function launch(q, cb) {
  lunaFn('com.webos.applicationManager/launch', { id: APP, params: { ask: q.seq, token: q.token } }, function (r) {
    cb(!!(r && r.returnValue), r);
  });
}

// Shows a question; cb({ ok, error }).
function ask(raw, cb) {
  cb = cb || function () {};
  var parsed = parse(raw);
  if (!parsed.question) return cb({ ok: false, error: parsed.error });
  if (!lunaFn) return cb({ ok: false, error: 'not ready' });
  finish('replaced');
  var q = parsed.question;
  q.seq = ++seq;
  q.token = crypto.randomBytes(16).toString('hex');
  pending = q;
  backstop = setTimeout(function () {
    if (pending === q) finish('timeout');
  }, q.timeout * 1000 + GRACE_MS);
  if (backstop.unref) backstop.unref();

  function go() {
    launch(q, function (ok, r) {
      if (ok) return cb({ ok: true });
      console.log('ask: launch refused: ' + ((r && (r.errorText || r.errorCode)) || 'no answer'));
      if (pending === q) finish('failed');
      cb({ ok: false, error: 'the TV would not open the question' });
    });
  }
  if (installed === true || !tvAppFn) return go();
  // Installed the first time it is needed; the install leaves it in place
  // for the next question.
  tvAppFn('status', function (st) {
    if (st && st.installed) { installed = true; return go(); }
    tvAppFn('install', function (r) {
      installed = !!(r && r.ok);
      if (!installed) {
        console.log('ask: app could not be installed');
        if (pending === q) finish('failed');
        return cb({ ok: false, error: 'the question app could not be put on the TV' });
      }
      go();
    });
  });
}

// Takes the question away, as when it was answered on a phone: id, where
// given, must be the question's. The page closes at its next look.
function close(id) {
  id = trimmed(id, MAX_LABEL);
  if (!pending || (id && id !== pending.id)) return false;
  return finish('closed');
}

// Whether a question is on screen or waiting to be.
function busy() {
  return !!pending;
}

function tokenMatches(token) {
  return !!pending && typeof token === 'string' && token.length > 0 && token === pending.token;
}

// What the page shows: the question waiting, or null, for its token only.
function current(token) {
  if (!tokenMatches(token)) return null;
  return {
    seq: pending.seq, id: pending.id, title: pending.title, message: pending.message,
    options: pending.options, focus: pending.focus, timeout: pending.timeout,
    camera: !!pending.camera, position: pending.position
  };
}

// The camera entity of the question waiting, for its token only, or ''.
function cameraFor(token) {
  return tokenMatches(token) ? pending.camera : '';
}

/*
 * From the page: choice is an option's id, or empty with how it ended
 * ('dismissed' or 'timeout'). A token that is not the question waiting's is
 * an answer to one already replaced, or not from the app, and is dropped.
 */
function answer(token, choice, how) {
  if (!tokenMatches(token)) return false;
  if (choice) {
    var picked = pending.options.filter(function (o) { return o.id === choice; })[0];
    if (!picked) return false;
    answered = { id: pending.id, token: pending.token };
    return finish('answer', picked);
  }
  return finish(how === 'timeout' ? 'timeout' : 'dismissed');
}

/*
 * What the answer to question id set going, shown on its card in place of
 * the buttons: { title, message, step, steps, state ('working', 'restarting',
 * 'done' or 'failed'), doneText }. True when the card is still there to show
 * it, that is when id was the question last answered.
 */
function progress(id, p) {
  if (!answered || answered.id !== id || !p) return false;
  shown = {
    token: answered.token,
    title: trimmed(p.title, MAX_TEXT),
    message: trimmed(p.message, MAX_TEXT),
    step: Math.max(0, Number(p.step) || 0),
    steps: Math.max(1, Number(p.steps) || 1),
    state: /^(working|restarting|done|failed)$/.test(p.state) ? p.state : 'working',
    doneText: trimmed(p.doneText, MAX_TEXT)
  };
  clearTimeout(shownTimer);
  shownTimer = setTimeout(function () { shown = null; }, PROGRESS_KEEP_MS);
  if (shownTimer.unref) shownTimer.unref();
  return true;
}

// The progress card for the page holding token, or null.
function progressFor(token) {
  if (!shown || !token || token !== shown.token) return null;
  return {
    title: shown.title, message: shown.message, step: shown.step, steps: shown.steps,
    state: shown.state, doneText: shown.doneText
  };
}

/*
 * opts: luna (call), tvApp(action, cb) the app's install script,
 * publish(event) the answer to MQTT.
 */
function init(opts) {
  opts = opts || {};
  if (opts.luna) lunaFn = opts.luna;
  if (typeof opts.tvApp === 'function') tvAppFn = opts.tvApp;
  if (typeof opts.publish === 'function') publishFn = opts.publish;
}

// The app is reinstalled by a release; it is looked at again before the next question.
function forgetInstalled() {
  installed = null;
}

module.exports = {
  APP: APP,
  EVENT_TYPES: ['answer', 'dismissed', 'timeout', 'replaced', 'closed', 'failed'],
  init: init,
  parse: parse,
  ask: ask,
  current: current,
  cameraFor: cameraFor,
  busy: busy,
  answer: answer,
  progress: progress,
  progressFor: progressFor,
  close: close,
  forgetInstalled: forgetInstalled
};
