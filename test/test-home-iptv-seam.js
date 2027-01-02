/**
 * test/test-home-iptv-seam.js - Home and its IPTV part agree on what
 * passes between them
 *
 * home.html loads home-iptv-ui.js only where a playlist is set up, and until
 * then calls stand-ins (IPTV_OFF). Every iptv.<name> the page calls needs a
 * stand-in and the module's own, or one of the two TVs, with and without a
 * playlist, finds it missing; every h.<name> the module reads needs handing
 * over in iptvHost(). Then runs the module's install() against a page made of
 * the host's names, to see it starts and gives back what it promises.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

console.log('Running test-home-iptv-seam.js ...');

var assets = path.join(__dirname, '..', 'server', 'assets');
var page = fs.readFileSync(path.join(assets, 'home.html'), 'utf8');
var mod = fs.readFileSync(path.join(assets, 'home-iptv-ui.js'), 'utf8');

function names(src, re) {
  var out = {};
  src.replace(re, function (m, before, n) { out[n] = true; return m; });
  return Object.keys(out).sort();
}
function block(src, from, to) {
  var i = src.indexOf(from), j = src.indexOf(to, i);
  assert.ok(i !== -1 && j !== -1, from.trim() + ' is there');
  return src.slice(i, j);
}
function keys(src) { return names(src, /^( {4,6})([A-Za-z_$][\w$]*):/gm); }
function missing(want, have) { return want.filter(function (n) { return have.indexOf(n) === -1; }); }

var called = names(page, /(^|[^\w$.'\/-])iptv\.([A-Za-z_$][\w$]*)/g);
var stubs = keys(block(page, '  var IPTV_OFF = {', '\n  };'));
var given = keys(block(mod, '    return {\n', '\n    };'));
var host = keys(block(page, '  function iptvHost() {', '\n  }\n'));
var read = names(mod, /(^|[^\w$.])h\.([A-Za-z_$][\w$]*)/g);

assert.ok(called.length > 30, 'the page calls IPTV through iptv');
assert.deepEqual(missing(called, stubs), [], 'every iptv.<name> the page calls has a stand-in');
assert.deepEqual(missing(called, given), [], 'every iptv.<name> the page calls is given by the module');
assert.deepEqual(missing(stubs, given), [], 'no stand-in is left for something the module no longer gives');
console.log('  ✓ every iptv.<name> Home calls has a stand-in and the module\'s own (' + called.length + ')');
assert.deepEqual(missing(read, host), [], 'every h.<name> the module reads is in iptvHost()');
assert.deepEqual(missing(host, read), [], 'iptvHost() hands over nothing the module does not read');
console.log('  ✓ every h.<name> the module reads is handed over (' + read.length + ')');

// The page holds nothing of the module's: its markup, styles and player are loaded with it.
['<section id="guide">', '<section id="adder">', '<div id="player"', '<script src="/assets/home-iptv.js">',
  '/* IPTV. Its tiles keep'].forEach(function (s) {
  assert.equal(page.indexOf(s), -1, s + ' is not in home.html');
});
console.log('  ✓ home.html carries none of IPTV\'s markup, styles or scripts');

// install() against a page with only what the host gives: it draws its markup and returns its calls.
(function () {
  var made = [];
  function el(id) {
    var e = { id: id, style: {}, children: [], className: '', listeners: {} };
    e.addEventListener = function (type, fn) { e.listeners[type] = fn; };
    e.appendChild = function (c) { e.children.push(c); return c; };
    // What the player's lists need: each row made in an element of its own, then put in place.
    Object.defineProperty(e, 'firstChild', { configurable: true, get: function () { return /^<div class="cl/.test(e.innerHTML) ? el() : null; } });
    e.insertBefore = function (c, before) { e.children.splice(before ? e.children.indexOf(before) : e.children.length, 0, c); };
    e.removeChild = function (c) { e.children = e.children.filter(function (o) { return o !== c; }); return c; };
    e.setAttribute = e.removeAttribute = function () {};
    e.getAttribute = function () { return null; };
    e.querySelector = function () { return null; };
    e.querySelectorAll = function () { return []; };
    return e;
  }
  var byIdMap = {}, banner = el('banner'), body = el('stage'), inserted = [];
  banner.parentNode = body;
  body.insertBefore = function (c) { inserted.push(c); };
  var holder = el('holder'), kids = [el('guide'), el('adder'), el('player')];
  Object.defineProperty(holder, 'innerHTML', { set: function (html) {
    holder.html = html;
    var left = kids.slice();
    Object.defineProperty(holder, 'firstChild', { configurable: true, get: function () { return left[0]; } });
    body.insertBefore = function (c) { inserted.push(c); left.shift(); };
  } });
  var starts = [], timers = [], stops = 0, holds = false;
  function schedule(fn, delay) {
    var timer = { fn: fn, delay: delay };
    timers.push(timer);
    return timer;
  }
  function cancel(timer) { if (timer) timer.cancelled = true; }
  var fakeStream = { play: function (it) { starts.push(it.id); }, state: { radio: false, seekTarget: null }, stop: function () { stops++; }, release: function () {}, syncTvText: function () {},
    holdTuner: function (it) { return !!it.tuner && holds; } };
  var win = {
    TVWebHomeIptv: { create: function () { return fakeStream; },
      bufferedAhead: function () { return 0; }, createCushionMemo: function () { return {}; } },
    localStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
    addEventListener: function () {}
  };
  var doc = {
    createElement: function () { var e = el(); made.push(e); return made.length === 1 ? holder : e; },
    querySelectorAll: function () { return []; },
    addEventListener: function () {}
  };
  var h = {};
  host.forEach(function (n) { h[n] = function () {}; });
  var asked = [];
  h.getJson = function (url) { asked.push(url); };
  h.pad = function (n) { return (n < 10 ? '0' : '') + n; };
  h.$ = function (id) { return byIdMap[id] || (byIdMap[id] = id === 'banner' ? banner : el(id)); };
  h.KEY = { left: 37, up: 38, right: 39, down: 40, ok: 13, back: 461 };
  h.$('bdBar').parentNode = el();
  h.state = {}; h.tilePreview = {}; h.previewState = {};
  h.t = function (k, en) { return en; };
  h.esc = function (s) { return String(s); };
  var run = new Function('window', 'document', 't', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'console',
    mod + '\nreturn window.TVWebHomeIptvUi;');
  var noop = function () {};
  var ui = run(win, doc, h.t, schedule, cancel, noop, noop, { log: noop, error: noop, warn: noop });
  assert.ok(ui && typeof ui.install === 'function', 'the module sets window.TVWebHomeIptvUi');
  win.TVWebIptvNames = require('../server/assets/iptv-names.js');
  win.TVWebIptvFinder = { install: function () {
    return { openFind: noop, close: noop, key: noop, click: noop, hover: noop, isTyping: noop };
  } };
  var api = ui.install(h);
  assert.deepEqual(Object.keys(api).sort(), given, 'install() gives back what it lists');
  assert.equal(inserted.length, 3, 'its three panels go before the banner');
  assert.ok(/Add channels/.test(holder.html), 'its markup is in the page\'s language');
  assert.equal(api.adder.open, false);
  console.log('  ✓ install() draws its panels and gives back its calls');

  // Just the classes and attributes the guide reads are materialised.
  var grid = h.$('gBody'), draws = 0;
  grid.clientHeight = 237;
  function node(classes, key, value) {
    var item = el();
    item.className = classes;
    item.getAttribute = function (attr) { return key === attr ? value : null; };
    item.classList = {
      add: function (name) { item.className += ' ' + name; },
      remove: function (name) {
        item.className = item.className.split(' ').filter(function (part) { return part !== name; }).join(' ');
      }
    };
    return item;
  }
  function hasClass(item, cls) { return item.className.split(' ').indexOf(cls) !== -1; }
  function parseRows(html) {
    return html.split(/(?=<div class="gr(?: focus)?" data-g=)/).filter(Boolean).map(function (part) {
      var r = /class="([^"]+)" data-g="(\d+)"/.exec(part);
      var row = node(r[1], 'data-g', r[2]), match;
      var cells = /class="(gc(?: [^"]*)?)"(?: data-s="(\d+)")?/g;
      while ((match = cells.exec(part))) row.children.push(node(match[1], 'data-s', match[2]));
      row.querySelector = function (selector) {
        var at = /data-s="(\d+)"/.exec(selector);
        return row.children.filter(function (c) {
          if (at) return c.getAttribute('data-s') === at[1];
          return hasClass(c, selector.split('.')[2]);
        })[0] || null;
      };
      return row;
    });
  }
  Object.defineProperty(grid, 'innerHTML', { set: function (html) {
    draws++;
    grid.children = parseRows(html);
  } });
  grid.removeChild = function (child) { grid.children.splice(grid.children.indexOf(child), 1); };
  grid.insertAdjacentHTML = function (where, html) {
    var rows = parseRows(html);
    assert.strictEqual(rows.length, 1);
    if (where === 'afterbegin') grid.children.unshift(rows[0]);
    else grid.children.push(rows[0]);
  };
  grid.querySelector = function (selector) {
    if (selector === '.gr.focus') return grid.children.filter(function (r) { return hasClass(r, 'focus'); })[0] || null;
    return null;
  };
  var guide = api.guide, start = 1800000000000;
  guide.open = true;
  guide.start = start;
  guide.at = start + 60000;
  guide.list = [0, 1, 2, 3].map(function (i) { return { id: 'tv:' + i, name: 'Channel ' + i }; });
  guide.byDay['tv:1'] = { sample: [
    { title: 'One', start: start, end: start + 1800000 },
    { title: 'Two', start: start + 1800000, end: start + 3600000 }
  ] };
  api.renderGuide();
  assert.ok(hasClass(h.$('guide'), 'light-fill'), 'the default guide uses dark text on a light selection');
  var original = grid.children, retained = original[1];
  api.guideKey(h.KEY.down);
  assert.strictEqual(grid.children, original, 'moving within the rows keeps the existing elements');
  assert.ok(hasClass(grid.children[1], 'focus') && !hasClass(grid.children[0], 'focus'));
  assert.strictEqual(grid.children[1].querySelector('.gc.focus').getAttribute('data-s'), String(start));
  api.guideKey(h.KEY.right);
  assert.strictEqual(draws, 1, 'moving to the next programme in view keeps the cells');
  assert.strictEqual(grid.children[1].querySelector('.gc.focus').getAttribute('data-s'), String(start + 1800000));
  api.guideKey(h.KEY.down);
  assert.ok(hasClass(grid.children[2].querySelector('.gc.none'), 'focus'), 'a channel with no listings still has a highlight');
  api.guideKey(h.KEY.down);
  assert.strictEqual(draws, 1, 'scrolling keeps the visible rows');
  assert.strictEqual(grid.children[0], retained);
  assert.deepEqual(grid.children.map(function (r) { return r.getAttribute('data-g'); }), ['1', '2', '3']);
  assert.ok(hasClass(grid.children[2], 'focus'));
  api.guideKey(h.KEY.up);
  api.guideKey(h.KEY.up);
  api.guideKey(h.KEY.up);
  assert.strictEqual(grid.children[1], retained);
  assert.deepEqual(grid.children.map(function (r) { return r.getAttribute('data-g'); }), ['0', '1', '2']);
  assert.strictEqual(grid.children.filter(function (r) { return hasClass(r, 'focus'); }).length, 1);
  assert.ok(hasClass(grid.children[0], 'focus'));
  h.layout = function () { return { tileHighlight: '#1c4f82' }; };
  api.renderGuide();
  assert.ok(hasClass(h.$('guide'), 'custom-fill'), 'a custom tile highlight replaces the light selection');
  console.log('  ✓ guide scrolling only inserts the incoming row in either direction');

  // Radio stations: rows against the hours where any has a guide, a plain list where none has.
  var tvList = guide.list;
  guide.top = guide.row = 0;
  guide.list = [{ id: 'tv:1', name: 'Radio 1', radio: true }, { id: 'tv:2', name: 'Radio 2', radio: true }];
  api.renderGuide();
  assert.ok(!hasClass(h.$('guide'), 'plain'), 'a station with programmes keeps the hours');
  assert.ok(grid.children[0].querySelector('.gc.focus'), 'and its programme is in focus');
  guide.list = guide.list.slice(1);
  api.renderGuide();
  assert.ok(hasClass(h.$('guide'), 'plain'), 'stations without a guide are a plain list');
  // On for most of a day: a station's day before is read too, a TV channel's only for the first hours of a day.
  guide.start = Date.UTC(2026, 0, 2, 12);
  function daysAsked(radio) {
    asked = [];
    guide.days = {};
    guide.list = [{ id: 'tv:1', pl: 'p', key: 'k', name: 'One', radio: radio }];
    api.renderGuide();
    return asked.map(function (u) { return /day=(\d+)/.exec(u)[1]; });
  }
  assert.deepEqual(daysAsked(true), ['20260101', '20260102'], 'a station: the day before too');
  assert.deepEqual(daysAsked(false), ['20260102'], 'a TV channel at noon: that day alone');
  guide.start = start;
  // Hours without a programme: a cell of their own, from which the channel can be played.
  guide.byDay['tv:3'] = { sample: [{ title: 'Later', start: start + 3600000, end: start + 9000000 }] };
  guide.list = [{ id: 'tv:3', name: 'Radio 3', radio: true }];
  api.renderGuide();
  var gap = grid.children[0].querySelector('.gc.none');
  assert.ok(gap && hasClass(gap, 'focus'), 'the empty hours are in focus, not the programme after them');
  assert.ok(!hasClass(gap, 'past'), 'hours to come are not drawn as gone by');
  api.guideKey(h.KEY.right);
  assert.ok(!hasClass(grid.children[0].querySelector('.gc.focus'), 'none'), 'right goes on to the programme');
  api.guideKey(h.KEY.left);
  assert.ok(hasClass(grid.children[0].querySelector('.gc.focus'), 'none'), 'and left back');
  guide.start = start;
  guide.at = start + 60000;
  guide.list = tvList;
  console.log('  \u2713 a radio tab shows programmes where its stations have them');

  var now = start, clock = { now: function () { return now; } }, renders = 0;
  var away = { hidden: true }, calls = [], every = {};
  function record(name) { return function () { calls.push(name); }; }
  function intervals(app) {
    return new Function('iptv', 'Date', 'document', 'iptvAppMode', 'setInterval', 'record',
      'var data = {}, state = {}, layoutBusy = false, rowsToSettle = false, saverUp = false;' +
      'function isUnseen() { return document.hidden; }' +
      'var renderNow = record("clock"), updateWall = record("wall"), refreshPicture = record("picture");' +
      'var refreshNow = record("now"), refreshGuide = record("guide"), renderWhenStill = record("rows"), load = record("catalogue");' +
      'var layout = null;' +
      block(page, '  var timedChannels =', '  // The minute') +
      block(page, '  var clockDue =', '  setInterval(driftTick') + 'return resumeHomeRefresh;')(
        api, clock, away, app, function (fn, ms) { every[ms] = fn; }, record);
  }
  function progress(rows, bars, moving) {
    var measure = new Function('layout', 'Date', '$', 'renderWhenStill', 'animating',
      'var rowsStale = false, rowsToSettle = false, folder = {}, state = {};' +
      'function rowOff() { return false; } function items() { return [{}]; }' +
      block(page, '  var timedChannels =', '  // The minute') +
      'var data = {}; function refreshNow() {} function refreshGuide() {}' +
      block(page, '  function refreshProgrammes()', '  // Uncovered') +
      'timedChannels = [{ start: 100, end: 200 }]; return refreshProgrammes;');
    return measure({ rows: rows }, clock, function () {
      return { querySelectorAll: function () { return bars; } };
    }, record('rows'), moving);
  }
  var bar = { style: {} }, advance = progress(['app', 'ch'], [bar], false);
  [80, 150, 210].forEach(function (at, i) {
    now = at;
    advance();
    assert.strictEqual(bar.style.width, ['0%', '50%', '100%'][i]);
  });
  assert.deepEqual(calls, [], 'progress alone leaves the rows in place');
  function fullRefresh(kind, bars, moving) {
    calls = [];
    progress([kind], bars, moving)();
    assert.deepEqual(calls, ['rows'], kind + ' needs the normal refresh');
  }
  ['sport', 'iptv', 'radio'].forEach(function (kind) { fullRefresh(kind, [bar], false); });
  fullRefresh('ch', [], false);
  fullRefresh('ch', [bar], true);
  calls = [];
  now = start;
  var resume = intervals(false);
  api.renderGuide = function () { renders++; };
  guide.loadedAt = start;
  guide.open = false;
  now += api.GUIDE_CACHE_MS - 1;
  every[15000]();
  assert.ok(guide.byDay['tv:1'], 'Back can still reuse the schedule');
  now++;
  every[15000]();
  assert.deepEqual(guide.byDay, {});
  assert.deepEqual(guide.days, {});
  assert.strictEqual(guide.loadedAt, 0);
  assert.strictEqual(renders, 0, 'no redraw while closed');
  every[60000]();
  every[300000]();
  assert.deepEqual(calls, [], 'hidden Home skips the clock, wallpaper, programmes and catalogue');
  away.hidden = false;
  resume();
  resume();
  assert.deepEqual(calls, ['clock', 'catalogue'], 'one catalogue read catches up on all three intervals');
  away.hidden = true;
  calls = [];
  every[60000]();
  away.hidden = false;
  resume();
  assert.deepEqual(calls, ['now', 'guide', 'rows'], 'a shorter pause only needs the programmes');
  away.hidden = true;
  calls = [];
  guide.open = true;
  guide.loadedAt = start;
  guide.days.old = 'done';
  every[15000]();
  assert.deepEqual(guide.days, {});
  assert.ok(guide.loadedAt && guide.loadedAt !== start);
  assert.strictEqual(renders, 1, 'the open guide refreshes');

  assert.deepEqual(calls, ['clock', 'wall'], 'the guide clock still advances');
  guide.open = false;
  api.player.open = true;
  calls = [];
  every[60000]();
  every[300000]();
  assert.deepEqual(calls, ['now', 'guide', 'rows', 'catalogue'], 'the player keeps its updates');
  api.player.open = false;
  intervals(true);
  calls = [];
  every[300000]();
  assert.deepEqual(calls, ['catalogue'], 'standalone IPTV still refreshes');
  guide.open = true;
  console.log('  ✓ hidden Home pauses its refreshes and keeps guide expiry and playback updates');

  h.layout = function () { return { rows: [] }; };
  guide.days.sample = 'done';
  guide.byDay['tv:1'] = { sample: [] };
  api.player.open = true;
  api.closeGuide();
  assert.ok(guide.byDay['tv:1'], 'closing over a player keeps its listings');
  guide.open = true;
  api.player.open = false;
  api.closeGuide();
  assert.deepEqual(guide.byDay, {}, 'a normal reopen will fetch fresh listings');
  assert.deepEqual(guide.days, {});
  assert.strictEqual(guide.loadedAt, 0, 'old replies no longer belong to this guide');

  // Drive the page's relaunch listener with the module's actual guide and Back.
  var on = {}, posts = [], closeCount = 0;
  doc.addEventListener = function (name, fn) { on[name] = fn; };
  doc.documentElement = { classList: { add: noop, remove: noop } };
  win.PalmSystem = {};
  win.close = function () { closeCount++; };
  var guideKeys = new Function('iptv', 'window', 'document', 'Date', 'setTimeout', 'postJson', 'iptvAppMode',
    'var guideOnly = iptvAppMode, hiddenGen = 0, returnedGen = -1, returnedBy = "", returnedAt = 0, keyAt = 0, iptvEmptyOpen = false, GUIDE_WAIT_MS = 5000, finder = { open: false }, location = { search: "?mode=iptv" };\n' +
    block(page, '  var guideAsked = ', '  /*\n   * Opened by the Guide key while') +
    block(page, '  function guideOnlyLeft()', '  function reloadPage()') +
    block(page, '  function launchParams()', '  function clearForPlayer()') +
    block(page, '  var GUIDE_TOGGLE_GAP_MS', "  document.addEventListener('visibilitychange'") +
    'function guideShown() {} function wakeFromPreload() {} function fadeThenOpen(overlay, open) { open(function () {}); }\n' +
    'function relaunched() { if (guideAsked) { iptv.guide.open = true; guideAsked = false; } }\n' +
    'return { cold: function () { guideLaunch(launchParams(), true); relaunched(); },\n' +
    '  gone: function () { guideOrigin = null; }, toOrigin: guideToOrigin };');
  function guidePage(iptvApp) {
    var page = guideKeys(api, win, doc, clock, schedule, function (url, body, cb) {
      posts.push({ url: url, body: body, reply: cb });
    }, iptvApp);
    h.guideGone = page.gone;
    h.guideToOrigin = page.toOrigin;
    return page;
  }
  var keyPage = guidePage(true);
  function launchGuide(press, from, cold) {
    win.PalmSystem.launchParams = JSON.stringify({ glasshouse: 'guide', press: press, from: from });
    if (cold) keyPage.cold();
    else on.webOSRelaunch({});
  }
  launchGuide('1', 'com.webos.app.hdmi2', true);
  launchGuide('1');
  assert.ok(guide.open, 'the cold launch and its relaunch count as one press');
  launchGuide('2');
  assert.ok(!guide.open, 'a distinct press closes the guide even in the same clock tick');
  assert.strictEqual(posts.length, 1);
  assert.strictEqual(posts[0].url, '/api/home/open');
  assert.deepEqual(posts[0].body, { kind: 'back', id: 'com.webos.app.hdmi2' });
  assert.strictEqual(closeCount, 0, 'the guide-only app stays until the return is answered');
  now += 1000;
  launchGuide('2');
  assert.ok(!guide.open, 'a duplicate of the closing press does not reopen the guide');
  assert.strictEqual(posts.length, 1);
  posts[0].reply({ ok: true });
  assert.strictEqual(closeCount, 1);

  // Back had brought the guide up over a channel, and Home was pressed in it.
  guide.open = guide.fromBack = true;
  api.closeGuide();
  launchGuide('3', 'netflix');
  api.guideKey(h.KEY.back);
  assert.ok(!guide.open, 'Back closes the guide');
  assert.strictEqual(posts.length, 2);
  assert.deepEqual(posts[1].body, { kind: 'back', id: 'netflix' }, 'Back goes where the button does');
  assert.strictEqual(closeCount, 1, 'Back waits for the answer too');
  posts[1].reply({ ok: true });
  assert.strictEqual(closeCount, 2);
  guide.open = true; // Opened again from its tile, without new launch parameters.
  launchGuide('4');
  assert.ok(!guide.open);
  assert.strictEqual(posts.length, 2, 'a later guide cannot reuse the source cleared by Back');
  posts.pop();
  launchGuide('3', 'netflix');
  assert.ok(!guide.open, 'a duplicate can arrive after the next press');
  // A dashboard or Home Assistant asking for the guide carries no press ID.
  launchGuide(undefined);
  now += 600;
  launchGuide(undefined);
  assert.ok(guide.open, 'opening the guide from elsewhere is not a press');
  // The guide stays open behind LG's Live TV after a channel there is picked.
  doc.hidden = true;
  launchGuide('5');
  doc.hidden = false;
  assert.ok(guide.open, 'a press that brings the view forward keeps the guide');
  launchGuide('6', 'com.webos.app.livetv');
  assert.ok(guide.open, 'a press made over another source keeps the guide');
  assert.strictEqual(posts.length, 1);
  // Over a channel playing, Back is that channel, whatever the guide was opened over.
  api.player.open = true;
  api.guideKey(h.KEY.back);
  assert.ok(!guide.open);
  assert.strictEqual(posts.length, 1, 'Back returns to the channel playing');
  api.player.open = false;

  // webOS 11's native launch carries only the request, and only reaches Home.
  keyPage = guidePage(false);
  win.close = function () { assert.fail('Home with its rows stays open'); };
  now += 600;
  launchGuide(undefined);
  launchGuide(undefined);
  assert.ok(guide.open, 'two native launches at once count as one press');
  now += 600;
  launchGuide(undefined);
  assert.ok(!guide.open, 'a subsequent native press closes the guide');
  launchGuide(undefined);
  assert.ok(!guide.open);
  console.log('  ✓ Guide closes once per press, and it and Back return to its origin');

  // Radio always keeps playing behind the guide; TV follows layout.guideOverlay.
  var lay = { guideOverlay: false };
  h.layout = function () { return lay; };
  api.player.open = false;
  assert.strictEqual(api.keepBehindGuide(), false, 'closed player does not keep behind guide');
  api.player.open = true;
  api.player.items = [{ id: 'tv:1', name: 'TV 1' }, { id: 'rad:1', name: 'Radio 1', radio: true }];
  api.player.idx = 0;
  fakeStream.state.radio = false;
  assert.strictEqual(api.keepBehindGuide(), false, 'TV respects guideOverlay off');
  lay.guideOverlay = true;
  assert.strictEqual(api.keepBehindGuide(), true, 'TV keeps playing when guideOverlay is on');
  lay.guideOverlay = 'appearance';
  assert.strictEqual(api.keepBehindGuide(), false, 'following Appearance: not with Transparency off');
  lay.inputBarTransparent = true;
  assert.strictEqual(api.keepBehindGuide(), true, 'and with it on');
  lay.guideOverlay = false;
  assert.strictEqual(api.keepBehindGuide(), false, 'Off stays off whatever Transparency is');
  api.player.idx = 1;
  assert.strictEqual(api.keepBehindGuide(), true, 'tagged radio keeps playing with guideOverlay off');
  api.player.idx = 0;
  fakeStream.state.radio = true;
  assert.strictEqual(api.keepBehindGuide(), true, 'audio-only stream detected as radio keeps playing with guideOverlay off');
  api.player.open = false;
  fakeStream.state.radio = false;
  console.log('  ✓ keepBehindGuide keeps radio playing even when guideOverlay is off');

  // Configurable guide filter tabs: order, hiding, and fallback when all hidden.
  var sampleAll = [
    { id: 'tv:1', name: 'BBC One', group: 'UK', radio: false },
    { id: 'rad:1', name: 'BBC Radio 1', group: 'Dance', radio: true }
  ];
  lay.guideTabOrder = [];
  lay.guideTabHidden = [];
  assert.deepEqual(api.guideGroupsOf(sampleAll), ['', '~radio', 'UK', 'Dance'], 'default guide tab order');
  assert.strictEqual(api.guideTabName(''), 'All');
  assert.strictEqual(api.guideTabName('~radio'), 'Radio');
  lay.guideTabOrder = ['~radio', '~all'];
  assert.deepEqual(api.guideGroupsOf(sampleAll), ['~radio', '', 'UK', 'Dance'], 'Radio moved ahead of All');
  lay.guideTabHidden = ['~all', 'Dance'];
  assert.deepEqual(api.guideGroupsOf(sampleAll), ['~radio', 'UK'], 'hidden tabs omitted while respecting order');
  lay.guideTabHidden = ['~all', '~radio', 'UK', 'Dance'];
  assert.deepEqual(api.guideGroupsOf(sampleAll), ['~radio', '', 'UK', 'Dance'], 'hiding every tab falls back to keeping all tabs');
  lay.guideTabOrder = [];
  lay.guideTabHidden = [];
  console.log('  ✓ guideGroupsOf respects guideTabOrder, guideTabHidden, and all-hidden fallback');

  guide.open = false;
  api.player.open = true;
  api.player.idx = 0;
  h.KEY.info = 457;
  api.playerKey(h.KEY.info);
  assert.strictEqual(api.player.bandTimer.delay, 5000);
  assert.strictEqual(h.$('band').className, 'station');
  fakeStream.state.paused = true;
  api.playerKey(h.KEY.info);
  assert.strictEqual(h.$('band').className, 'station');
  var pausedTimer = api.player.bandTimer;
  assert.strictEqual(pausedTimer.delay, 30000);
  api.renderBand();
  assert.strictEqual(api.player.bandTimer, pausedTimer, 'status updates leave the timeout alone');
  pausedTimer.fn();
  assert.strictEqual(h.$('player').className, '');
  assert.strictEqual(fakeStream.state.paused, true);
  fakeStream.state.paused = false;
  api.player.failed = true;
  api.playerKey(h.KEY.info);
  assert.strictEqual(h.$('player').className, 'band');
  assert.strictEqual(api.player.bandTimer.delay, 30000);
  api.player.bandTimer.fn();
  assert.strictEqual(h.$('player').className, '');
  api.player.failed = false;
  api.playerKey(h.KEY.info);
  assert.strictEqual(api.player.bandTimer.delay, 5000);
  api.playerKey(h.KEY.up);
  var held = timers[timers.length - 1];
  assert.strictEqual(held.delay, 600);
  api.playerKeyUp(h.KEY.down);
  assert.ok(!held.cancelled, 'unrelated releases leave the held key alone');
  api.playerKeyUp(h.KEY.up);
  var tap = timers[timers.length - 1];
  assert.ok(held.cancelled);
  assert.strictEqual(tap.delay, 180);
  api.playerKey(h.KEY.up);
  assert.ok(tap.cancelled);
  api.playerKey(h.KEY.up);
  api.playerKeyUp(h.KEY.up);
  assert.deepEqual(starts, []);
  timers[timers.length - 1].fn();
  assert.deepEqual(starts, ['rad:1'], 'only the final selection starts');
  api.playerKey(h.KEY.down);
  timers[timers.length - 1].fn();
  api.playerKeyUp(h.KEY.down);
  assert.deepEqual(starts, ['rad:1', 'tv:1'], 'without keyup, the fallback still tunes');
  console.log('  ✓ single taps, repeated steps and missing key releases');

  // The TV's own channels: LG's Live TV, or this player where the owner chose so.
  var one = { id: 'p0000000000:t1', pl: 'p0000000000', key: 't1', name: 'One', tuner: 'satellite' };
  var two = { id: 'p0000000000:t2', pl: 'p0000000000', key: 't2', name: 'Two', tuner: 'satellite' };
  var net = { id: 'p0000000000:t3', pl: 'p0000000000', key: 't3', name: 'Net', tuner: 'tv', lg: true };
  var here = false;
  h.data = function () { return { iptvStatus: { tuner: true, tunerHere: here } }; };
  assert.strictEqual(api.inPlayer(one), false, 'LG\'s Live TV until chosen otherwise');
  here = true;
  assert.strictEqual(api.inPlayer(one), true);
  assert.strictEqual(api.inPlayer(net), false, 'one only LG can show');
  assert.strictEqual(api.inPlayer({ id: 'p1:x' }), true);
  api.player.items = [one, two, { id: 'tv:1', name: 'Web' }];
  api.player.idx = 0;
  starts.length = 0;
  stops = 0;
  holds = true;
  api.playerKey(h.KEY.up);
  assert.strictEqual(stops, 0, 'between two of them the picture stays until the next is tuned');
  api.playerKey(h.KEY.up);
  assert.strictEqual(stops, 1, 'to an internet channel the stream is let go');
  timers[timers.length - 1].fn();
  assert.deepEqual(starts, ['tv:1']);
  console.log('  ✓ the TV\'s own channels play here only where chosen, and hand over without a gap');

  h.KEY.green = 404;
  fakeStream.state.item = api.player.items[api.player.idx];
  fakeStream.state.playing = false;
  fakeStream.state.serverAudio = { audio: [{ pid: 50 }, { pid: 51 }], chosen: 50 };
  fakeStream.tracks = function () {
    return { audio: [{ label: 'ENG', on: true }, { label: 'DEU', on: false }], text: [] };
  };
  api.playerKey(h.KEY.green);
  assert.strictEqual(api.player.list, false, 'Green waits for the live player');
  fakeStream.state.timeshift = true;
  api.playerKey(h.KEY.green);
  assert.strictEqual(api.player.pick, 'audio', 'Green can use the recording track list during a seek');
  assert.strictEqual(api.player.list, true);
  console.log('  ✓ Green opens the recorded sound list while a seek opens');

})();

(function () {
  var relaunch, infos = 0;
  var document = { addEventListener: function (name, fn) { if (name === 'webOSRelaunch') relaunch = fn; } };
  var window = { PalmSystem: {} };
  var source = block(page, '  var GUIDE_TOGGLE_GAP_MS', "  document.addEventListener('visibilitychange'");
  new Function('document', 'window', 'iptv', 'function wakeFromPreload() {} function launchParams() { return JSON.parse(window.PalmSystem.launchParams || "{}"); }' + source)(document, window,
    { programmeInfo: function () { infos++; } });
  window.PalmSystem.launchParams = '{"glasshouse":"info","press":1}';
  relaunch();
  relaunch({ detail: { glasshouse: 'info', press: 1 } });
  assert.strictEqual(infos, 1, 'one press can arrive as two relaunches');
  relaunch({ detail: { glasshouse: 'info', press: 2 } });
  assert.strictEqual(infos, 2, 'a second press counts, however soon');
  console.log('  \u2713 duplicate Programme info relaunches are ignored');
})();

console.log('ALL test-home-iptv-seam.js assertions passed!\n');
