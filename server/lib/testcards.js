'use strict';
/*
 * lib/testcards.js - full-screen test cards at exact video levels, for checking a calibration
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
var HDR_KEY = 'tv.model.supportHDR';
var APP_ROOT = '/media/developer/apps/usr/palm/applications';
// How long after the page last asked it counts as closed, and after a launch before it has asked at all.
var GONE_MS = 4000;
var OPENING_MS = 15000;
// Renewed by each ask, so the saver is free again soon after the page has gone.
var SAVER_MS = 30000;


/** @type {any[]} */
var CARDS = [
  { id: 'black', title: msg('srv.lgs.brightness', 'Black level'), bars: [17, 18, 19, 20, 22, 24, 27, 31], ground: 16 },
  { id: 'white', title: msg('srv.testcard.white', 'White level'), bars: [232, 229, 226, 222, 217, 211, 204, 196], ground: 235 },
  { id: 'colour', title: msg('pic.colour', 'Colour'), holds: msg('srv.testcard.colour.holds', 'Bars at 75%, and six skin tones') },
  { id: 'grey', title: msg('srv.testcard.grey', 'Greyscale'), holds: msg('srv.testcard.grey.holds', '0 to 100% in steps of 10%, and a smooth ramp') },
  { id: 'sharpness', title: msg('srv.lgs.sharpness', 'Sharpness'), holds: msg('srv.testcard.sharpness.holds', 'Dark and light lines and rings on mid grey') }
];
CARDS.forEach(function (c) {
  if (c.bars) c.holds = msg('srv.testcard.bars', 'Bars at {bars} on {ground}', { bars: c.bars.join(', '), ground: c.ground });
});
// HDR10 at 10,000 nits, the most the format holds, so that every TV shows all it has: for reading peak brightness with a meter.
CARDS.push({ id: 'hdr-steps', hdr: true, title: msg('srv.testcard.steps', 'Highlights'), bars: [400, 600, 800, 1000, 1500, 2000, 4000, 10000],
  holds: msg('srv.testcard.steps.holds', 'Bars from 400 to 10,000 nits on black') });
[1, 2, 5, 10, 25, 50, 100].forEach(function (n) {
  CARDS.push({ id: 'hdr-' + n, hdr: true, title: msg('srv.testcard.window', '{n}% window', { n: n }),
    holds: n === 100 ? msg('srv.testcard.window.full', '10,000 nit white over the whole screen') : msg('srv.testcard.window.holds', '10,000 nit white on black') });
});

// What the remote does while a card is up, for the line under it.
var KEYS = [
  { key: 'card', label: msg('srv.testcard.key.card', 'Change card') },
  { key: 'ok', label: msg('srv.testcard.key.ok', 'Show or hide text') },
  { key: 'back', label: msg('home.recents.close', 'Close') }
];

var lunaFn = null;
var lunaCachedFn = null;
var installFn = null;
var appRoot = APP_ROOT;
var nowMs = Date.now;
var session = null;       // { card, from, until, closing } while a card is up

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  lunaCachedFn = opts.lunaCached || function (uri, payload, ttl, cb) { cb(null); };
  installFn = opts.install || null;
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

// The HDR cards are left out on a TV that does not say it has HDR.
function usable(cb) {
  lunaCachedFn('com.webos.service.config/getConfigs', { configNames: [HDR_KEY] }, 3600000, function (r) {
    var hdr = !!(r && r.configs && r.configs[HDR_KEY] === true);
    cb(CARDS.filter(function (c) { return hdr || !c.hdr; }));
  });
}

/** For the dashboards: the cards, and the one on the TV. */
function list(cb) {
  usable(function (cards) {
    cb({ cards: cards.map(function (c) { return { id: c.id, title: c.title, desc: c.holds, hdr: !!c.hdr }; }), showing: showing() });
  });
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

// Back to what was on the screen, before the page closes itself. LG's Home comes back on its own.
function leave(cb) {
  var from = session ? session.from : '';
  session = null;
  saver.release();
  if (!from || from === 'com.webos.app.home') return cb();
  lunaFn('com.webos.applicationManager/launch', { id: from }, function () { cb(); });
}

// What the page shows: the card, or { card: null } to close.
function page(cb) {
  if (!showing()) return leave(function () { cb({ card: null }); });
  session.until = nowMs() + GONE_MS;
  saver.hold(SAVER_MS);
  var card = find(session.card);
  usable(function (cards) {
    var at = cards.indexOf(card), n = cards.length;
    cb({ card: card.id, title: card.title, desc: card.holds, bars: card.bars, hdr: !!card.hdr,
      next: cards[(at + 1) % n].id, previous: cards[(at + n - 1) % n].id, keys: KEYS });
  });
}

module.exports = { APP: APP, CARDS: CARDS, init: init, list: list, showing: showing, show: show, page: page };
