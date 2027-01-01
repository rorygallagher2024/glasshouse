/**
 * test-updateask.js - lib/updateask.js: a new release asked about on the TV
 * after a wake, with Later focused, installed on Update now and followed on
 * the card a step at a time (a toast where the card cannot), and asked about
 * again only when left unanswered.
 */
var assert = require('assert');
var updateAsk = require('../server/lib/updateask');

var checks = 0, offline = 0;
var summary, asked, installed, installResult, saved, toasts, screenOn, config, otherQuestion;

function setup(over) {
  summary = { available: true, latest: '0.160.0', notes: 'Shorter waits after a wake. New screen savers.' };
  asked = [];
  installed = 0;
  installResult = { ok: true };
  saved = [];
  toasts = [];
  screenOn = true;
  otherQuestion = false;
  config = { allowControl: true, update: { check: true, askOnTv: true } };
  var opts = {
    config: config,
    updater: { isBusy: function () { return false; }, updateSummary: function () { return summary; }, freshen: function (cb) { checks++; cb(offline > 0 ? (offline--, new Error('offline')) : null); } },
    ask: {
      ask: function (q, cb) { asked.push(q); cb({ ok: true }); },
      busy: function () { return otherQuestion; }
    },
    writeSettings: function (patch, cb) { saved.push(patch); cb(null); },
    install: function (cb) { installed++; cb(installResult); },
    toast: function (text) { toasts.push(text); },
    screenOn: function () { return screenOn; },
    wakeDelayMs: 1,
    busyRetryMs: 1
  };
  for (var k in over || {}) opts[k] = over[k];
  updateAsk.init(opts);
}

function answer(eventType, choice) {
  return updateAsk.onAskEvent({ id: updateAsk.ASK_ID, event_type: eventType, choice: choice });
}

// Calls then() once fn() is true.
function waitFor(fn, then) {
  var timer = setInterval(function () {
    if (!fn()) return;
    clearInterval(timer);
    then();
  }, 1);
}

var steps = [];
function step(fn) { steps.push(fn); }
function next() {
  var fn = steps.shift();
  if (!fn) return console.log('ALL test-updateask.js assertions passed!');
  fn(next);
}

// Asked after a wake, with the release's own summary and Later focused.
step(function (done) {
  setup();
  updateAsk.onWake();
  waitFor(function () { return asked.length; }, function () {
    assert.strictEqual(asked[0].id, 'glasshouse-update');
    assert.strictEqual(asked[0].title, 'Glasshouse 0.160.0 is out');
    assert.strictEqual(asked[0].message, 'Shorter waits after a wake. New screen savers.');
    assert.deepEqual(asked[0].options.map(function (o) { return o.id; }), ['install', 'later']);
    assert.strictEqual(asked[0].focus, 1, 'Later has the focus');
    assert.strictEqual(updateAsk.maybeAsk(), 'no', 'one question at a time');

    // Update now installs it with a toast and is remembered.
    assert.strictEqual(answer('answer', 'install'), true);
    assert.strictEqual(installed, 1);
    assert.strictEqual(toasts.length, 1);
    assert.ok(/0\.160\.0/.test(toasts[0]));
    assert.deepEqual(saved, [{ update: { askedVersion: '0.160.0' } }]);
    assert.strictEqual(updateAsk.maybeAsk(), 'no', 'an answered release is not asked about again');
    done();
  });
});

// A failed install says so on the TV.
step(function (done) {
  setup();
  installResult = { ok: false, error: 'download failed' };
  assert.strictEqual(updateAsk.maybeAsk(), 'asked');
  answer('answer', 'install');
  assert.strictEqual(toasts.length, 2);
  assert.ok(/download failed/.test(toasts[1]));
  done();
});

// Later and Back are remembered too, without installing.
step(function (done) {
  setup();
  updateAsk.maybeAsk();
  answer('dismissed');
  assert.strictEqual(installed, 0);
  assert.strictEqual(toasts.length, 0);
  assert.strictEqual(config.update.askedVersion, '0.160.0');
  done();
});

// Unanswered: asked again the next time.
step(function (done) {
  setup();
  updateAsk.maybeAsk();
  answer('timeout');
  assert.strictEqual(saved.length, 0);
  assert.strictEqual(updateAsk.maybeAsk(), 'asked', 'a release left unanswered is asked about again');
  // Another question's events are not this module's.
  assert.strictEqual(updateAsk.onAskEvent({ id: 'cinema', event_type: 'answer', choice: 'yes' }), false);
  done();
});

// Not asked with the switch off, the daily check off, controls off, nothing newer or the picture off.
step(function (done) {
  setup();
  config.update.askOnTv = false;
  assert.strictEqual(updateAsk.maybeAsk(), 'no');
  config.update.askOnTv = true;
  config.update.check = false;
  assert.strictEqual(updateAsk.maybeAsk(), 'no', 'the daily check off');
  config.update.check = true;
  config.allowControl = false;
  assert.strictEqual(updateAsk.maybeAsk(), 'no');
  config.allowControl = true;
  screenOn = false;
  assert.strictEqual(updateAsk.maybeAsk(), 'no');
  screenOn = true;
  summary.available = false;
  assert.strictEqual(updateAsk.maybeAsk(), 'no');
  assert.strictEqual(asked.length, 0);
  done();
});

// Switching it on saves it and waits for a wake.
step(function (done) {
  setup();
  config.update.askOnTv = false;
  updateAsk.setEnabled(true, function (r) {
    assert.strictEqual(r.ok, true);
    assert.deepEqual(saved[0], { update: { askOnTv: true, auto: false } }, 'and the release is no longer installed without asking');
    assert.strictEqual(config.update.askOnTv, true);
    assert.strictEqual(asked.length, 0);
    done();
  });
});

// The daily check has not run, as on a TV just started: it is made first, and again until the network is up.
step(function (done) {
  setup();
  offline = 2;
  checks = 0;
  updateAsk.onWake();
  waitFor(function () { return asked.length; }, function () {
    assert.strictEqual(checks, 3);
    config.update.askOnTv = false;
    updateAsk.onWake();
    setTimeout(function () {
      assert.strictEqual(checks, 3, 'switched off, GitHub is not asked');
      done();
    }, 20);
  });
});

// Another question up at the wake: it waits for that one to go.
step(function (done) {
  setup();
  otherQuestion = true;
  updateAsk.onWake();
  setTimeout(function () {
    assert.strictEqual(asked.length, 0, 'not over another question');
    otherQuestion = false;
    waitFor(function () { return asked.length; }, function () {
      assert.strictEqual(asked[0].title, 'Glasshouse 0.160.0 is out');

      // A long summary is cut at a sentence to fit the card.
      var long = updateAsk.summaryOf({ notes: new Array(30).join('A sentence here. ') });
      assert.ok(long.length <= 190 && /\.$/.test(long));
      done();
    });
  }, 5);
});

// Update now followed on the card: a step for each of the updater's states.
step(function (done) {
  var shown = [], finishInstall = null;
  setup({
    ask: {
      ask: function (q, cb) { asked.push(q); cb({ ok: true }); },
      busy: function () { return false; },
      progress: function (id, p) { assert.strictEqual(id, 'glasshouse-update'); shown.push(p); return true; }
    },
    install: function (cb) { installed++; finishInstall = cb; },
    progressMs: 1
  });
  summary.state = 'checking';
  updateAsk.maybeAsk();
  answer('answer', 'install');
  assert.strictEqual(toasts.length, 0, 'no toast while the card follows it');
  assert.strictEqual(shown[0].title, 'Updating Glasshouse to 0.160.0');
  assert.strictEqual(shown[0].step, 1);
  assert.strictEqual(shown[0].steps, 4);
  assert.strictEqual(shown[0].doneText, 'Glasshouse 0.160.0 is installed');
  summary.state = 'downloading';
  waitFor(function () { return shown[shown.length - 1].step === 2; }, function () {
    summary.state = 'installing';
    waitFor(function () { return shown[shown.length - 1].step === 3; }, function () {
      summary.state = 'installed';
      finishInstall({ ok: true, updated: true });
      var last = shown[shown.length - 1];
      assert.strictEqual(last.step, 4);
      assert.strictEqual(last.state, 'restarting');

      // A failed install says so on the card, and in a toast for a card closed with Back.
      shown = [];
      setup({
        ask: { ask: function (q, cb) { cb({ ok: true }); }, busy: function () { return false; },
               progress: function (id, p) { shown.push(p); return true; } },
        install: function (cb) { cb({ ok: false, error: 'download failed' }); },
        progressMs: 1
      });
      updateAsk.maybeAsk();
      answer('answer', 'install');
      assert.strictEqual(shown[shown.length - 1].state, 'failed');
      assert.ok(/download failed/.test(shown[shown.length - 1].message));
      assert.strictEqual(toasts.length, 1);
      done();
    });
  });
});

next();
