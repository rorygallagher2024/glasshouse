'use strict';
/*
 * lib/testcards.js - full-screen test cards for setting the picture up by eye
 *
 * Each card is a short, still video (assets/testcards, made by
 * scripts/testcards). It has to be video: contrast, black level, colour
 * and sharpness act on the TV's video layer only, and a picture drawn on a web
 * page is laid over it untouched (measured on a C2 and a B8, TV-RESEARCH.md).
 *
 * A hidden app, com.tvweb.testcard, installed the first time a card is shown,
 * opens assets/testcard.html. The page asks which card to show twice a second,
 * which is also how it is told to close and how a closed one is noticed.
 *
 * Strict ES5: runs on node 0.10.
 */
var fs = require('fs');
var path = require('path');
var power = require('./power');
var msg = require('./say').msg;
// A still card counts as idle to the TV, which put its screen saver over one after two minutes.
var saver = require('./saverhold').create('glasshouse-testcard');

var APP = 'com.tvweb.testcard';
var APP_ROOT = '/media/developer/apps/usr/palm/applications';
// How long after the page last asked it counts as closed, and after a launch before it has asked at all.
var GONE_MS = 4000;
var OPENING_MS = 15000;
// Renewed by each ask, so the saver is free again soon after the page has gone.
var SAVER_MS = 30000;
// The value beside a card follows the dashboard's slider.
var ROWS_MS = 900;

/*
 * The cards in the order they are best worked through. `settings` are
 * lgsettings.js rows, the first being the one the remote's up and down change.
 */
var CARDS = [
  { id: 'black', settings: ['brightness'],
    title: msg('srv.lgs.brightness', 'Black level'),
    hint: msg('srv.testcard.black.hint', 'Raise it until bar 1 shows, then lower it until bar 1 only just disappears. The other bars should stay visible.') },
  { id: 'white', settings: ['contrast'],
    title: msg('srv.testcard.white', 'White level'),
    hint: msg('srv.testcard.white.hint', 'Raise it until bar 1 fades into the white, then lower it until you can just see it again.') },
  { id: 'colour', settings: ['color', 'tint'],
    title: msg('pic.colour', 'Colour'),
    hint: msg('srv.testcard.colour.hint', 'The skin tones should look natural, neither sunburnt nor pale. Most TVs need little or no change here.') },
  { id: 'grey', settings: ['colorTemperature', 'whiteBalanceColorTemperature', 'gamma'],
    title: msg('srv.testcard.grey', 'Grey steps'),
    hint: msg('srv.testcard.grey.hint', 'Every step should be a plain grey, with no blue, pink or green in it. Make it warmer or cooler until they are.') },
  { id: 'sharpness', settings: ['sharpness'],
    title: msg('srv.lgs.sharpness', 'Sharpness'),
    hint: msg('srv.testcard.sharpness.hint', 'Lower it until the lines and rings have no pale or dark outline around them.') }
];

// What the remote does while a card is up, for the line under it.
var KEYS = [
  { key: 'adjust', label: msg('srv.testcard.key.adjust', 'Adjust') },
  { key: 'card', label: msg('srv.testcard.key.card', 'Change card') },
  { key: 'ok', label: msg('srv.testcard.key.ok', 'Hide this text') },
  { key: 'back', label: msg('home.recents.close', 'Close') }
];

var lunaFn = null;
var installFn = null;
var collectFn = null;
var setFn = null;
var appRoot = APP_ROOT;
var nowMs = Date.now;
var session = null;       // { card, from, until, closing } while a card is up

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  installFn = opts.install || null;
  collectFn = opts.collect || null;
  setFn = opts.set || null;
  appRoot = opts.appRoot || APP_ROOT;
  nowMs = opts.now || require('./util').monotonicMs;
  saver.init({ luna: opts.luna, Subscription: opts.Subscription, busSubscribe: opts.busSubscribe });
  session = null;
}

function find(id) {
  for (var i = 0; i < CARDS.length; i++) if (CARDS[i].id === id) return CARDS[i];
  return null;
}

// The card on the screen, or null. A page that has stopped asking has gone.
function showing() {
  if (session && nowMs() > session.until) session = null;
  return session && !session.closing ? session.card : null;
}

/** For the dashboards: the cards, and the one on the TV. */
function list() {
  return { cards: CARDS.map(function (c) { return { id: c.id, title: c.title, hint: c.hint, settings: c.settings }; }), showing: showing() };
}

function installed() { return fs.existsSync(path.join(appRoot, APP, 'appinfo.json')); }

function fail(cb, text) { session = null; cb({ ok: false, error: text }); }

function launch(cb) {
  lunaFn('com.webos.applicationManager/launch', { id: APP }, function (r) {
    if (!r || !r.returnValue) return fail(cb, msg('srv.testcard.launch', 'The TV could not open the test card.'));
    cb({ ok: true, card: session && session.card });
  });
}

/**
 * Shows a card, or with null closes the one on the screen.
 * @param {?string} id
 * @param {function(Object): void} cb
 */
function show(id, cb) {
  if (id === null || id === '') {
    if (showing()) session.closing = true;
    return cb({ ok: true, card: null });
  }
  var card = find(id);
  if (!card) return cb({ ok: false, error: 'unknown test card' });
  // The page is already up and sees the change the next time it asks.
  if (showing()) { session.card = card.id; return cb({ ok: true, card: card.id }); }
  if (!lunaFn) return cb({ ok: false, error: 'unavailable' });
  lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
    var state = power.mapState(pw && pw.state);
    if (!state.screenOn && !power.isScreenSaver(state)) {
      return fail(cb, msg('srv.testcard.off', 'Turn the TV on first, then show the test card.'));
    }
    lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
      var from = fg && fg.appId !== APP ? String(fg.appId || '') : '';
      session = { card: card.id, from: from, until: nowMs() + OPENING_MS };
      if (installed() || !installFn) return launch(cb);
      installFn(function () {
        // An install can outlast the time a launch is given.
        session = { card: card.id, from: from, until: nowMs() + OPENING_MS };
        if (installed()) return launch(cb);
        fail(cb, msg('srv.testcard.install', 'The TV could not install the app that shows the test cards.'));
      });
    });
  });
}

// The card's own setting from the remote's up and down.
function adjust(value, cb) {
  var card = showing() && find(session.card);
  if (!card || !setFn || typeof value !== 'number' || !isFinite(value)) return cb({ ok: false, error: 'nothing to adjust' });
  setFn(card.settings[0], value, cb);
}

// Back to what was on the screen, before the page closes itself. LG's Home comes back on its own.
function leave(cb) {
  var from = session ? session.from : '';
  session = null;
  saver.release();
  if (!from || from === 'com.webos.app.home') return cb();
  lunaFn('com.webos.applicationManager/launch', { id: from }, function () { cb(); });
}

// What the page shows: the card with its settings as they are now, or { card: null } to close.
function page(cb) {
  if (!showing()) return leave(function () { cb({ card: null }); });
  session.until = nowMs() + GONE_MS;
  saver.hold(SAVER_MS);
  var card = find(session.card);
  var out = { card: card.id, title: card.title, hint: card.hint, at: CARDS.indexOf(card), of: CARDS.length,
    next: CARDS[(CARDS.indexOf(card) + 1) % CARDS.length].id,
    previous: CARDS[(CARDS.indexOf(card) + CARDS.length - 1) % CARDS.length].id, settings: [], keys: KEYS };
  if (!collectFn) return cb(out);
  collectFn('picture', function (r) {
    var rows = (r && r.rows) || [];
    card.settings.forEach(function (id) {
      rows.forEach(function (row) {
        if (row.id !== id || row.active === false) return;
        var s = { id: id, title: row.title };
        if (row.type === 'number') { s.value = row.value; s.min = row.min; s.max = row.max; }
        else (row.choices || []).forEach(function (c) { if (c.value === row.value) s.label = c.label; });
        out.settings.push(s);
      });
    });
    cb(out);
  }, ROWS_MS, 30000, card.settings);
}

module.exports = { APP: APP, CARDS: CARDS, init: init, list: list, showing: showing, show: show, page: page, adjust: adjust };
