/**
 * test/test-home-iptv-lineup.js - the full-screen player's lineup and banner
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

console.log('Running test-home-iptv-lineup.js ...');

var mod = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home-iptv-ui.js'), 'utf8');

function el() {
  var e = { style: {}, className: '', innerHTML: '', textContent: '', clientHeight: 0 };
  e.classList = { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } };
  e.addEventListener = e.setAttribute = e.removeAttribute = function () {};
  e.getAttribute = e.querySelector = function () { return null; };
  e.querySelectorAll = function () { return []; };
  e.appendChild = function (c) { return c; };
  // As much of a parent as a list's rows need: each made from its HTML, then kept, moved or taken out.
  e.children = [];
  Object.defineProperty(e, 'firstChild', { get: function () { return /^<div class="cl/.test(e.innerHTML) ? el() : null; } });
  e.insertBefore = function (c, before) {
    e.children = e.children.filter(function (o) { return o !== c; });
    e.children.splice(before ? e.children.indexOf(before) : e.children.length, 0, c);
  };
  e.removeChild = function (c) { e.children = e.children.filter(function (o) { return o !== c; }); return c; };
  e.getBoundingClientRect = function () { return { left: 0, top: 0, width: 1, height: 1 }; };
  return e;
}

function ch(key, number) { return { id: 'p:' + key, pl: 'p', key: key, name: key.toUpperCase(), number: String(number), sid: 's', group: 'G' }; }

/*
 * Home with the module installed: server.lineup is what /api/iptv/lineup
 * answers, deps what the module gave its player, timers run by run().
 */
function home(keys, numbers, configure) {
  var els = {}, timers = [], noop = function () {};
  var x = { played: [], seeks: [], returnedLive: 0, reads: 0, toasts: [], held: null, hold: false, details: [], guide: {}, now: Date.now() };
  x.set = function (list, revision) {
    x.revision = revision;
    x.lineup = { ok: true, revision: revision, sections: [{ id: 's', name: 'S', kind: 'pick' }], favourites: [], lists: [],
      channels: list.map(function (k, i) { return ch(k, numbers ? numbers[i] : i + 1); }) };
  };
  x.set(keys, 1);
  x.layout = { rows: [], off: [] };
  x.row = [];
  if (configure) configure(x);
  var stream = { item: null, gen: 0, playing: false, paused: false, seekTarget: null, tsTimer: null, kept: null, outputs: [] };
  var win = {
    TVWebHomeIptv: { create: function (deps) {
      x.deps = deps;
      return { state: stream, lease: noop, releaseMse: noop, syncTvText: noop, streamEvent: noop, release: noop, tracks: function () { return x.tracks || { audio: [], text: [] }; },
        startPause: function () {
          stream.pauseJob = { opening: true, startedAt: x.now };
          stream.paused = true;
          stream.pausedAt = x.now;
          return true;
        },
        seekRecording: function (behind, paused) {
          x.seeks.push(behind);
          paused = paused && behind !== 0;
          stream.paused = paused;
          stream.pausedAt = paused ? x.now : 0;
          stream.behindMs = behind * 1000;
          stream.capacity = null;
          stream.playing = false;
          if (stream.tsTimer !== null) timers[stream.tsTimer - 1].fn = null;
          stream.tsTimer = null;
          stream.gen++;
        },
        play: function (it, muted, onState) { stream.item = it; stream.onState = onState; x.played.push(it.key); },
        playCatchup: noop,
        resumePause: function () { return false; },
        dvrRange: function () { return null; },
        returnLive: function () { x.returnedLive++; stream.pauseJob = null; stream.timeshift = stream.paused = false; },
        holdTuner: function () { return false; }, stop: function () { stream.item = stream.pauseJob = null; stream.timeshift = false; } };
    }, bufferedAhead: function () { return 0; }, createCushionMemo: function () { return {}; } },
    localStorage: { getItem: function (key) { return key === 'gh-iptv-last' ? x.lastId || null : null; }, setItem: noop, removeItem: noop },
    addEventListener: function (type, fn) { if (type === 'blur') x.blur = fn; },
    // What Home loads before the module: the name helpers, and the channel finder, not needed here.
    TVWebIptvNames: require('../server/assets/iptv-names.js'),
    TVWebIptvFinder: { install: function () {
      return { openFind: noop, close: noop, key: noop, click: noop, hover: noop, isTyping: noop };
    } }
  };
  x.focused = true;
  x.blur = noop;
  var doc = { hidden: false, hasFocus: function () { return x.focused; },
    createElement: el, querySelectorAll: function () { return []; }, addEventListener: noop };
  var page = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
  var from = page.indexOf('  function iptvHost() {'), h = {};
  page.slice(from, page.indexOf('\n  }\n', from)).replace(/^ {4,6}([A-Za-z_$][\w$]*):/gm, function (m, n) { h[n] = noop; return m; });
  h.$ = function (id) { if (!els[id]) { els[id] = el(); els[id].parentNode = el(); } return els[id]; };
  x.el = h.$;
  h.KEY = { left: 37, up: 38, right: 39, down: 40, ok: 13, back: 461, chUp: 33, chDown: 34, info: 457, yellow: 405, red: 403, stop: 413, rewind: 412, forward: 417, pause: 19, play: 415, prevChannel: 1007 };
  h.$('bdName').parentNode = h.$('band');
  h.state = { col: {}, row: 0 };
  h.tilePreview = { gen: 0 };
  h.previewState = {};
  h.t = function (k, en, vars) { return vars && vars.time ? en.replace('{time}', vars.time) : en; };
  h.esc = String;
  h.hm = function (d) { return d.toTimeString().slice(0, 5); };
  h.within = function (node, id) { while (node && node.id !== id) node = node.parentNode; return !!node; };
  h.items = function () { return []; };
  h.toast = function (s) { x.toasts.push(s); };
  h.iptvApp = function () { return !!x.app; };
  h.layout = function () { return x.layout; };
  h.data = function () { return { iptv: x.row, order: { iptv: x.row.map(function (c) { return c.id; }) },
    onTv: x.onTv, iptvStatus: { lineup: 1, lineupRevision: x.catalogue || 1, tunerHere: true } }; };
  h.byId = function (kind, id) { return x.row.filter(function (c) { return c.id === id; })[0]; };
  h.rowOff = function () { return true; };
  h.postJson = noop;
  h.getJson = function (url, cb) {
    if (url === '/api/iptv/guide') return cb({ guide: x.guide });
    if (url.indexOf('/api/iptv/timeshift?') === 0) {
      x.tsReads = (x.tsReads || 0) + 1;
      return cb({ ok: true, kept: x.kept, capacity: x.capacity });
    }
    if (url.indexOf('/api/iptv/guide?') === 0) { x.details.push({ url: url, reply: cb }); return; }
    if (url === '/api/iptv/recordings') {
      x.recordingsReply = function (recordings) { cb({ ok: true, recordings: recordings }); };
      return;
    }
    if (url !== '/api/iptv/lineup') return;
    x.reads++;
    var reply = JSON.parse(JSON.stringify(x.lineup));
    if (x.hold) x.held = function () { cb(reply); }; else cb(reply);
  };
  function TestDate(ms) { return new Date(ms === undefined ? x.now : ms); }
  TestDate.now = function () { return x.now; };
  var run = new Function('window', 'document', 't', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Image', 'console', 'Date',
    mod + '\nreturn window.TVWebHomeIptvUi;');
  x.api = run(win, doc, h.t, function (fn, ms) { timers.push({ fn: fn, ms: ms, at: x.now + ms }); return timers.length; },
    function (id) { if (id) timers[id - 1].fn = null; }, noop, noop, function () {}, console, TestDate).install(h);
  x.run = function (max) { timers.forEach(function (tm) { var fn = tm.fn; if (fn && tm.ms <= max) { tm.fn = null; fn(); } }); };
  x.advance = function (ms) {
    var end = x.now + ms;
    for (;;) {
      var next = null;
      timers.forEach(function (tm) { if (tm.fn && tm.at <= end && (!next || tm.at < next.at)) next = tm; });
      if (!next) break;
      x.now = next.at;
      var fn = next.fn;
      next.fn = null;
      fn();
    }
    x.now = end;
  };
  h.$('gTabs').children = h.$('gBody').children = [];
  x.api.loadLineup();
  x.open = function (key) { x.api.openPlayer(x.api.lineupItems().filter(function (c) { return c.key === key; })[0]); };
  x.key = function (name, repeat) { x.api.playerKey(h.KEY[name], repeat); };
  x.click = function (id) { x.api.playerClick(h.$(id)); };
  x.el = h.$;
  x.lease = function () { x.deps.onLease({ ok: true, lineupRevision: x.revision }); };
  x.items = function () { return x.api.player.items.map(function (c) { return c.key; }); };
  x.on = function () { return x.api.player.items[x.api.player.idx].key; };
  x.fail = function () { stream.onState('failed', 'no-stream'); };
  x.message = function () { return els.pmsg.innerHTML; };
  x.digitClass = function () { return els.digits.className; };
  x.said = function () { return els.pmsg && els.pmsg.className === 'show' ? els.pmsg.innerHTML : ''; };
  x.stream = stream;
  x.panel = function () { return els.clItems.rows.map(function (r) { return r.html; }).join(''); };
  return x;
}

function twoSections(x) {
  x.lineup.sections = [{ id: 's', name: 'S', kind: 'group' }, { id: 'other', name: 'Other', kind: 'group' }];
  x.lineup.channels.slice(1).forEach(function (it) { it.sid = 'other'; });
}

function twoSources(x) {
  twoSections(x);
  x.lineup.channels.slice(1).forEach(function (it) { it.pl = 'q'; it.id = 'q:' + it.key; });
  x.lastId = 'q:c';
}

function guideSelection(x, section, channel) {
  var guide = x.api.guide;
  assert.ok(guide.open);
  assert.strictEqual(guide.groups[guide.group], section);
  assert.strictEqual(guide.list[guide.row].id, channel);
}

(function () {
  var x = home(['a', 'b', 'c'], null, twoSources);
  x.api.openGuide(null);
  guideSelection(x, 'other', 'q:c');
  x.api.closeGuide();

  x.open('a');
  x.api.togglePlayerGuide();
  guideSelection(x, 's', 'p:a');
  x.api.closeGuide();
  x.api.closePlayer();
  assert.ok(x.api.openLast());
  x.key('back');
  x.key('back');
  guideSelection(x, 's', 'p:a');
  x.api.closeGuide();
  x.api.closePlayer();

  x.api.openGuide('q:c');
  guideSelection(x, '', 'q:c');
  x.api.guideKey(13);
  x.api.togglePlayerGuide();
  guideSelection(x, '', 'q:c');
  x.layout.guideTabOrder = ['other'];
  x.lineup.revision = x.revision = 2;
  x.lease();
  guideSelection(x, '', 'q:c');
  console.log('  ✓ the guide opens on the playing or last watched channel’s source and preserves a saved or focused tab');
})();

(function () {
  [
    { order: ['s', '~all', 'other'], tab: 's', channel: 'p:a' },
    { order: ['~all', 'other', 's'], tab: '', channel: 'q:c' },
    { order: ['s', '~all', 'other'], hidden: ['s'], tab: '', channel: 'q:c' },
    { order: ['missing', '~all', 's', 'other'], tab: 'other', channel: 'q:c' },
    { hidden: ['~all'], tab: 'other', channel: 'q:c' }
  ].forEach(function (setting) {
    var x = home(['a', 'b', 'c'], null, function (x) {
      twoSources(x);
      x.layout.guideTabOrder = setting.order;
      x.layout.guideTabHidden = setting.hidden;
    });
    x.api.openGuide(null);
    guideSelection(x, setting.tab, setting.channel);
    x.api.closeGuide();

    x.open('c');
    x.api.togglePlayerGuide();
    guideSelection(x, setting.tab, setting.channel);
    x.api.closeGuide();
    x.api.closePlayer();

    assert.ok(x.api.openLast());
    x.key('back');
    x.key('back');
    guideSelection(x, setting.tab, setting.channel);
  });
  console.log('  ✓ fresh guide entry respects a reordered tab list and follows the source with the default order');
})();

(function () {
  [
    { choice: '~playing', order: ['s'], tab: 'other', channel: 'q:c' },
    { choice: '~playing', order: ['s'], hidden: ['other'], tab: '', channel: 'q:c' },
    { choice: 'other', order: ['s'], tab: 'other', channel: 'q:c' },
    { choice: 's', tab: 's', channel: 'p:a' },
    { choice: '~all', order: ['s'], tab: '', channel: 'q:c' },
    { choice: 'Lsport', tab: 'Lsport', channel: 'q:c' },
    { choice: 's', hidden: ['s'], tab: 'other', channel: 'q:c' },
    { choice: 'removed', order: ['s'], tab: 's', channel: 'p:a' }
  ].forEach(function (setting) {
    var x = home(['a', 'b', 'c'], null, function (x) {
      twoSources(x);
      x.lineup.lists = [{ id: 'sport', name: 'Sport', ids: ['q:b', 'q:c'] }];
      x.layout.guideTabOrder = setting.order;
      x.layout.guideTabHidden = setting.hidden;
      x.layout.guideOpenTab = setting.choice;
    });
    x.api.openGuide(null);
    guideSelection(x, setting.tab, setting.channel);
    x.api.closeGuide();

    x.open('c');
    x.api.togglePlayerGuide();
    guideSelection(x, setting.tab, setting.channel);
  });
  console.log('  ✓ a saved opening choice overrides the order and falls back when hidden or removed');
})();

(function () {
  var x = home(['a', 'b', 'c'], null, function (x) {
    twoSources(x);
    x.layout.guideOpenTab = 's';
  });
  x.api.openGuide('q:c');
  guideSelection(x, '', 'q:c');
  x.api.guideKey(13);
  x.api.togglePlayerGuide();
  guideSelection(x, '', 'q:c');
  console.log('  ✓ a saved opening choice leaves a guide position restored from the player');
})();

(function () {
  [false, true].forEach(function (move) {
    var x = home(['a', 'b', 'c'], null, function (x) {
      twoSources(x);
      x.layout.guideOpenTab = 'R';
    });
    x.api.openGuide(null);
    guideSelection(x, 'other', 'q:c');
    if (move) x.api.guideKey(38);
    x.recordingsReply([{ rid: 'one', title: 'One', start: 0, end: 1000, state: 'done' }]);
    var guide = x.api.guide;
    assert.strictEqual(guide.groups[guide.group], move ? 'other' : 'R');
    x.api.closeGuide();
    x.api.openGuide(null);
    assert.strictEqual(guide.groups[guide.group], 'R');
    x.recordingsReply([]);
    guideSelection(x, 'other', 'q:c');
  });
  console.log('  ✓ a fresh guide applies the recordings reply if its focus has not moved');
})();

(function () {
  var x = home(['a', 'b', 'c'], null, function (x) {
    twoSources(x);
    x.layout.guideTabOrder = ['s', '~all', 'other'];
  });
  x.api.openGuide('q:c');
  guideSelection(x, '', 'q:c');
  x.api.guideKey(13);
  x.api.togglePlayerGuide();
  guideSelection(x, '', 'q:c');
  console.log('  ✓ opening on a specific channel and restoring a saved tab still work after reordering');
})();

(function () {
  var x = home(['a', 'b', 'c'], null, function (x) { twoSections(x); x.lastId = 'p:c'; });
  x.api.openGuide(null);
  guideSelection(x, '', 'p:c');
  x.api.closeGuide();
  x.open('c');
  x.api.togglePlayerGuide();
  guideSelection(x, '', 'p:c');

  ['hidden', 'absent'].forEach(function (mode) {
    var y = home(['a', 'b', 'c'], null, function (x) {
      twoSources(x);
      if (mode === 'hidden') x.layout.guideTabHidden = ['other'];
      else x.lineup.sections[1] = { id: 'other', kind: 'pick', name: '' };
    });
    y.api.openGuide(null);
    guideSelection(y, '', 'q:c');
    y.api.closeGuide();
    y.open('c');
    y.api.togglePlayerGuide();
    guideSelection(y, '', 'q:c');
  });

  var beside = home(['a', 'b', 'c'], null, function (x) {
    twoSections(x);
    x.lastId = 'p:b';
    x.lineup.channels[2].tuner = 'cable';
    x.lineup.channels[2].pl = 'tv';
    x.lineup.channels[2].id = 'tv:c';
  });
  beside.api.openGuide(null);
  guideSelection(beside, 'other', 'p:b');

  var tuner = home(['a', 'b', 'c', 'd'], null, function (x) {
    twoSources(x);
    x.lineup.sections.push({ id: 'cable', kind: 'group', name: 'Cable' });
    x.lineup.channels[3].sid = 'cable';
    x.lineup.channels[3].tuner = 'cable';
    x.lineup.channels[3].pl = 'tv';
    x.lineup.channels[3].id = 'tv:d';
    x.onTv = 'tv:d';
  });
  tuner.api.openGuide(null);
  guideSelection(tuner, 'cable', 'tv:d');
  tuner.api.closeGuide();
  tuner.layout.guideTabOrder = ['s', '~all', 'other', 'cable'];
  tuner.api.openGuide(null);
  guideSelection(tuner, 's', 'p:a');
  console.log('  ✓ a single playlist, unavailable section tabs and the TV tuner keep their opening behaviour');
})();

(function () {
  [
    { tab: 'other', channel: 'q:c' },
    { move: true, tab: '', channel: 'q:b' },
    { order: ['s', '~all', 'other'], tab: 's', channel: 'p:a' }
  ].forEach(function (setting) {
    var x = home(['a', 'b', 'c'], null, function (x) {
      twoSources(x);
      x.hold = true;
      x.row = x.lineup.channels.slice(0, 2);
      x.layout.guideTabOrder = setting.order;
    });
    x.api.openGuide(null);
    guideSelection(x, '', 'p:a');
    if (setting.move) x.api.guideKey(40);
    x.held();
    guideSelection(x, setting.tab, setting.channel);
  });
  console.log('  ✓ the first lineup reply picks the source tab only if the early guide has not moved');
})();

(function () {
  var x = home(['a', 'b', 'c']), now = Date.now();
  function node(cls, attrs, parent) {
    return { className: cls, id: attrs.id, parentNode: parent || null, getAttribute: function (n) { return attrs[n] || null; } };
  }
  var guide = node('', { id: 'guide' }), name = node('gch', {}, node('gr', { 'data-g': '1' }, guide));
  x.api.openGuide('p:a');
  assert.strictEqual(x.api.guideHold(guide), null, 'nothing to hold off the rows');
  x.api.guideHold(name)();
  assert.ok(x.api.lmenu.open, 'held on a channel’s name: its menu');
  assert.strictEqual(x.api.lmenu.it.id, 'p:b');
  x.el('lmName').blur = function () {};
  x.api.listMenuKey(461);
  assert.ok(!x.api.lmenu.open);
  x.api.guideClick(name);
  assert.ok(!x.api.lmenu.open && x.api.player.open && !x.api.guide.open, 'a click on the name plays the channel');
  x.api.closePlayer();
  x.api.openGuide('p:a');
  // The pointer was last over an hour gone by, on a channel with a programme that has finished.
  x.api.guide.start = now - 3600000 * 4;
  x.api.guide.byDay['p:c'] = { d: [{ start: now - 3600000 * 3, end: now - 3600000 * 2, title: 'Over' }] };
  x.api.guide.at = now - 3600000 * 3;
  x.toasts.length = 0;
  x.api.guideClick(node('gch', {}, node('gr', { 'data-g': '2' }, guide)));
  assert.ok(x.api.player.open && !x.api.guide.open && !x.toasts.length, 'and as it is now, after the pointer was over the past');
  console.log('  ✓ the pointer plays a channel by a click on its name, and holding opens its menu');
})();

(function () {
  var x = home(['a', 'b', 'c', 'd'], [1, 8, 88, 18]);
  var eight = 56, numpadEight = 104;
  var down = x.api.playerKey, up = x.api.playerKeyUp;
  x.open('a');

  down(eight);
  assert.strictEqual(x.digitClass(), 'show');
  x.blur();
  assert.strictEqual(x.digitClass(), '', 'blur clears the entry even if focus is back by the deadline');
  x.run(2000);
  assert.deepEqual(x.played, ['a']);

  down(eight);
  x.focused = false;
  x.run(2000);
  assert.strictEqual(x.digitClass(), '', 'the timer also detects missing focus');
  assert.deepEqual(x.played, ['a']);
  x.focused = true;

  down(eight);
  down(eight, true);
  down(eight, true);
  assert.strictEqual(x.digitClass(), '', 'the entry stays hidden across explicit repeats');
  x.run(2000);
  assert.deepEqual(x.played, ['a'], 'explicit repeats cancel without a keyup');

  down(numpadEight);
  up(numpadEight);
  x.run(2000);
  assert.strictEqual(x.on(), 'b', 'a short numpad press still tunes');

  down(eight);
  down(eight);
  x.run(2000);
  assert.strictEqual(x.on(), 'c', 'two taps still enter 88 when only the numpad sends keyup');

  down(49);
  down(numpadEight);
  down(numpadEight);
  assert.strictEqual(x.digitClass(), '', 'an unreleased digit with a known keyup clears the whole entry');
  x.run(2000);
  assert.deepEqual(x.played, ['a', 'b', 'c']);
  up(numpadEight);

  down(49);
  down(numpadEight);
  up(numpadEight);
  x.run(2000);
  assert.strictEqual(x.on(), 'd', 'different digits still enter 18');

  down(numpadEight);
  up(numpadEight);
  down(numpadEight);
  up(numpadEight);
  x.run(2000);
  assert.strictEqual(x.on(), 'c', 'releasing between taps enters 88');

  down(eight);
  x.run(2000);
  assert.strictEqual(x.on(), 'b', 'a single tap still tunes without keyup');
  console.log('  \u2713 channel numbers work with or without keyup and are cancelled by focus loss or a recognized hold');
})();

(function () {
  var x = home(['a', 'b', 'c', 'd']);
  x.open('b');
  x.api.playerWheel(-1);
  x.api.playerWheel(-1);
  assert.strictEqual(x.on(), 'd', 'a notch up is the next channel');
  assert.deepEqual(x.played, ['b'], 'none starts while the wheel turns');
  x.run(1000);
  assert.deepEqual(x.played, ['b', 'd'], 'only the one it stopped on');
  x.api.playerWheel(1);
  x.run(1000);
  assert.strictEqual(x.on(), 'c', 'a notch down is the previous channel');

  // Behind live, the rest of a spin neither answers nor closes the question.
  x.stream.timeshift = x.stream.paused = true;
  x.api.playerWheel(-1);
  assert.ok(x.api.player.askLive);
  x.api.playerWheel(-1);
  assert.ok(x.api.player.askLive, 'still asking');
  assert.strictEqual(x.on(), 'c');
  x.key('back');
  x.stream.timeshift = x.stream.paused = false;

  x.key('left');
  assert.ok(x.api.player.list);
  x.api.playerWheel(1);
  assert.strictEqual(x.api.player.lcol, 3, 'in the channel list it moves the focus');
  assert.strictEqual(x.on(), 'c');
  console.log('  \u2713 the wheel changes channel, and moves the focus in the channel list');
})();

(function () {
  var x = home(['a', 'b']);
  x.open('a');
  var job = { startedAt: x.now };
  x.kept = 60;
  x.stream.timeshift = x.stream.everPlayed = true;
  x.stream.pauseJob = job;
  x.stream.behindMs = 10000;
  x.stream.paused = true;
  x.stream.pausedAt = x.now;
  x.key('right');
  x.api.playerKeyUp(39);
  x.run(1000);
  assert.deepEqual(x.seeks, [0]);
  assert.strictEqual(x.stream.paused, false, 'a forward tap to live resumes playback');
  assert.strictEqual(x.stream.pauseJob, job, 'fast-forward keeps the recording at the live point');
  x.key('left');
  x.api.playerKeyUp(37);
  x.run(1000);
  assert.deepEqual(x.seeks, [0, 10], 'the buffer is still available for rewinding');
  x.key('back');
  assert.ok(/Back to live\?/.test(x.said()));
  ['chUp', 'play'].forEach(function (key) {
    x.key(key);
    x.run(1000);
    assert.strictEqual(x.api.player.askLive, false, key + ' dismisses the question');
    assert.deepEqual(x.played, ['a'], 'the channel stays tuned');
    assert.deepEqual(x.seeks, [0, 10], 'playback stays behind live');
    assert.strictEqual(x.stream.pauseJob, job, 'the recording continues');
    x.key('back');
    assert.ok(/Back to live\?/.test(x.said()));
  });
  x.key('ok');
  assert.deepEqual(x.seeks, [0, 10, 0]);
  assert.strictEqual(x.stream.pauseJob, job, 'OK keeps the recording');
  x.advance(4999);
  x.key('back');
  assert.ok(/End recording\?/.test(x.said()));
  x.api.playerKey(461, true);
  x.api.playerKey(13, true);
  assert.ok(/End recording\?/.test(x.said()), 'held keys leave the question open');
  x.key('back');
  assert.strictEqual(x.said(), '');
  assert.strictEqual(x.returnedLive, 0);
  assert.strictEqual(x.stream.pauseJob, job, 'Back keeps recording at live');
  assert.strictEqual(x.stream.behindMs, 0);

  x.stream.timeshift = true;
  x.stream.behindMs = 0;
  x.stream.pauseJob = job;
  x.key('chUp');
  assert.ok(/Change channel/.test(x.said()), 'changing channel asks even at the live point');
  x.key('back');
  assert.strictEqual(x.on(), 'a');
  assert.strictEqual(x.stream.pauseJob, job);
  x.key('chUp');
  x.key('ok');
  assert.deepEqual(x.played, ['a', 'b']);
  assert.strictEqual(x.stream.pauseJob, null, 'the confirmed change stops the recording');

  x.stream.pauseJob = {};
  x.stream.timeshift = true;
  x.key('chDown');
  assert.ok(x.api.player.askLive);
  x.key('stop');
  assert.strictEqual(x.returnedLive, 1, 'Stop returns directly to the live stream');
  assert.strictEqual(x.stream.pauseJob, null);
  assert.strictEqual(x.api.player.askLive, false);
  assert.strictEqual(x.on(), 'b', 'Stop cancels the proposed channel change');

  x.stream.timeshift = true;
  x.stream.behindMs = 30000;
  x.stream.paused = true;
  x.stream.pausedAt = x.now;
  x.key('stop');
  assert.ok(/Back to live/.test(x.said()), 'Stop still asks in Always mode');
  x.key('back');
  assert.strictEqual(x.stream.paused, true, 'Back stays paused in Always mode');
  x.key('stop');
  x.key('ok');
  assert.deepEqual(x.seeks, [0, 10, 0, 0]);
  assert.strictEqual(x.stream.paused, false, 'confirming Stop plays live in Always mode');
  assert.strictEqual(x.returnedLive, 1);
  x.layout.livePreview = true;
  x.stream.pauseJob = {};
  x.stream.playing = true;
  x.api.closePlayer();
  assert.strictEqual(x.stream.pauseJob, null, 'leaving the player ends recording even with live preview enabled');
  console.log('  ✓ On demand keeps its buffer at live, asks before changing channel, and ends on Stop');
})();

(function () {
  var x = home(['a']);
  x.open('a');
  x.key('left');
  assert.strictEqual(x.api.player.list, true);
  x.key('back', true);
  assert.strictEqual(x.api.player.list, false, 'held Back still closes the channel list outside a recording');
  assert.strictEqual(x.api.player.open, true);
})();

(function () {
  var x = home(['a']);
  x.open('a');
  // A pause job marks an On demand recording, even at its live point.
  x.stream.pauseJob = { startedAt: x.now };
  x.stream.timeshift = true;
  x.key('chUp');
  x.run(1000);
  assert.deepEqual(x.played, ['a'], 'the working recording stays tuned');

  x.api.player.failed = true;
  x.key('chUp');
  x.run(1000);
  assert.deepEqual(x.played, ['a', 'a'], 'tuning the same channel retries after failure');
  assert.strictEqual(x.api.player.askLive, false);
})();

(function () {
  var x = home(['a', 'b']);
  x.open('a');
  x.stream.everPlayed = true;
  x.stream.behindMs = 0;
  x.key('pause');
  x.key('left');
  assert.strictEqual(x.api.player.list, false);
  x.api.playerKeyUp(37);
  x.advance(600);
  assert.deepEqual(x.seeks, [8], 'no worker stats yet: clamp to the held tail');
  x.kept = 5;
  x.advance(1000);
  x.key('left');
  x.advance(2000);
  x.api.playerKeyUp(37);
  assert.deepEqual(x.seeks, [8, 5], 'scrubbing uses the worker’s reported length');
  x.key('ok');
  assert.strictEqual(x.api.player.list, true);
  x.key('back'); // Close the list.
  var job = x.stream.pauseJob, pausedAt = x.stream.pausedAt;
  x.key('back');
  assert.ok(/Back to live\?/.test(x.said()));
  x.api.playerKey(461, true);
  x.api.playerKey(13, true);
  assert.ok(/Back to live\?/.test(x.said()), 'held keys leave the question open');
  x.key('back');
  assert.strictEqual(x.said(), '');
  x.key('back');
  x.advance(10000);
  assert.strictEqual(x.said(), '');
  assert.deepEqual(x.seeks, [8, 5]);
  assert.strictEqual(x.stream.pauseJob, job);
  assert.strictEqual(x.stream.paused, true);
  assert.strictEqual(x.stream.pausedAt, pausedAt, 'dismissal and timeout keep the paused picture');
  x.key('back');
  x.key('ok');
  assert.deepEqual(x.seeks, [8, 5, 0]);
  assert.strictEqual(x.stream.paused, false);
  x.key('back');
  assert.ok(/End recording\?/.test(x.said()));
  x.key('ok');
  assert.strictEqual(x.returnedLive, 1);
  assert.strictEqual(x.stream.pauseJob, null);
  assert.strictEqual(x.api.player.open, true, 'ending the recording keeps the player open');
  console.log('  ✓ On demand seeks from Pause and only ends on confirmation of the second question');
})();

(function () {
  var x = home(['a']);
  x.open('a');
  x.stream.timeshift = x.stream.everPlayed = true;
  x.stream.pauseJob = { opening: true };
  x.stream.behindMs = 30000;
  x.key('back');
  x.key('ok');
  x.advance(5000);
  x.key('back');
  assert.strictEqual(x.said(), '', 'the end question expires five seconds after OK');
  if (x.api.player.open) x.key('back');
  assert.strictEqual(x.api.player.open, false, 'Back resumes the normal exit behavior');
  assert.strictEqual(x.returnedLive, 0);
})();

(function () {
  var x = home(['a']), video = x.el('pvVideo'), plays = 0;
  video.pause = function () {};
  video.play = function () { plays++; };
  x.open('a');
  x.kept = x.capacity = 60;
  x.stream.timeshift = x.stream.everPlayed = x.stream.playing = true;
  x.stream.behindMs = 20000;
  x.key('pause');
  x.advance(3000);
  x.key('left');
  x.api.playerKeyUp(37);
  x.advance(600);
  assert.deepEqual(x.seeks, [33]);
  assert.strictEqual(x.stream.paused, true);
  assert.ok(/Paused, 0:27 min left/.test(x.el('bdFmt').innerHTML));

  x.key('right');
  x.advance(3000);
  x.api.playerKeyUp(39);
  assert.deepEqual(x.seeks, [33, 0], 'a further scrub while opening can reach live');
  assert.strictEqual(x.stream.paused, false, 'scrubbing to live resumes playback');
  assert.strictEqual(x.stream.behindMs, 0);

  x.stream.playing = true;
  x.key('pause');
  x.key('left');
  x.api.playerKeyUp(37);
  x.advance(600);
  assert.deepEqual(x.seeks, [33, 0, 10]);
  x.stream.playing = true;
  x.advance(1000);
  x.capacity = 25;
  x.advance(1000);
  assert.strictEqual(x.stream.paused, false, 'the recording plays on as it approaches the new pause');
  assert.strictEqual(plays, 1);
  assert.ok(x.stream.behindMs >= 11000 && x.stream.behindMs <= 12000);

  x.key('pause');
  x.key('back');
  assert.ok(/Back to live/.test(x.said()));
  x.stream.onState('playing');
  assert.ok(/Back to live/.test(x.said()), 'a recording that finishes opening leaves the question open');
  x.key('ok');
  assert.deepEqual(x.seeks, [33, 0, 10, 0]);
  assert.strictEqual(x.stream.paused, false, 'confirmed Back goes to live playing');
  x.key('back');
  assert.strictEqual(x.said(), '', 'Always has no second question');
  assert.strictEqual(x.el('player').className, '', 'Back at live closes the band');
  console.log('  ✓ Always resumes at live, keeps other jumps paused and expires pauses at the new place');
})();

(function () {
  var x = home(['a']);
  programme(x, 99000);
  x.open('a');
  x.stream.timeshift = x.stream.everPlayed = true;
  x.stream.behindMs = 0;
  var bar = x.el('bdBar'), time = x.el('bdTime');
  assert.strictEqual(bar.style.width, '1%', 'live shows programme progress');

  x.key('left');
  x.api.playerKeyUp(37);
  assert.strictEqual(bar.parentNode.style.visibility, 'hidden', 'unknown kept hides the recording bar');
  x.advance(100);
  x.key('left');
  x.api.playerKeyUp(37);
  x.advance(50);
  x.key('left');
  x.api.playerKeyUp(37);
  x.advance(50);
  x.key('right');
  x.api.playerKeyUp(39);
  assert.deepEqual(x.seeks, []);
  assert.strictEqual(time.textContent, '00:00 behind live · Jump to 00:20 behind live');
  x.kept = 40;
  x.advance(600);
  assert.deepEqual(x.seeks, [20], 'each tap counts ten seconds with a single reopen');
  assert.strictEqual(bar.style.width, '50%');
  x.kept = 80;
  x.advance(1000);
  assert.strictEqual(bar.style.width, '75%', 'kept refreshes during playback behind live');
  x.key('left');
  x.api.playerKeyUp(37);
  assert.strictEqual(bar.style.width, '62.5%', 'the bar follows the target before the reopen');
  x.advance(600);
  x.stream.paused = true;
  x.stream.pausedAt = x.now;
  x.advance(1000);
  assert.strictEqual(time.textContent, '00:31 behind live');
  assert.strictEqual(bar.style.width, '61.3%');
  x.stream.paused = false;
  x.advance(5000);
  assert.strictEqual(x.el('player').className, '');
  var reads = x.tsReads;
  x.advance(3000);
  assert.strictEqual(x.tsReads, reads, 'behind-live polling stops with the banner hidden');
  console.log('  ✓ recording taps accumulate and the band tracks kept, position and target');
})();

(function () {
  function recording() {
    var x = home(['a']);
    x.open('a');
    x.stream.timeshift = x.stream.everPlayed = true;
    x.stream.behindMs = 0;
    x.kept = 1000;
    x.key('left');
    return x;
  }
  [0, 250, 700].forEach(function (repeatEvery) {
    var x = recording(), elapsed = 0, nextRepeat = repeatEvery;
    [[1050, 20], [2050, 42], [3050, 102], [5050, 228], [6050, 408]].forEach(function (point) {
      while (repeatEvery && nextRepeat <= point[0]) {
        x.advance(nextRepeat - elapsed);
        elapsed = nextRepeat;
        x.api.playerKey(37, true);
        nextRepeat += repeatEvery;
      }
      x.advance(point[0] - elapsed);
      elapsed = point[0];
      assert.strictEqual(x.stream.seekTarget, point[1]);
      assert.deepEqual(x.seeks, []);
    });
    x.api.playerKeyUp(37);
    x.advance(9000);
    assert.deepEqual(x.seeks, [408], 'one reopen after release at every repeat rate');
    assert.strictEqual(x.stream.paused, false, 'a scrub while playing keeps playing');
  });

  var x = recording();
  x.advance(9000);
  assert.deepEqual(x.seeks, [10], 'a press with neither repeat nor release falls back to one step');
  x = recording();
  x.advance(700);
  x.api.playerKey(37, true);
  x.advance(600);
  x.api.playerKey(37, true);
  x.advance(2000);
  assert.strictEqual(x.seeks.length, 1, 'a hold with lost release settles after repeats stop');
  assert.ok(x.seeks[0] > 10);
  console.log('  ✓ scrubbing follows elapsed time with or without repeats and recovers from missing keyup');
})();

(function () {
  var x = home(['a', 'b']);
  x.open('a');
  x.stream.pauseJob = {};
  x.stream.timeshift = true;
  x.api.togglePlayerGuide();
  x.api.guideKey(40);
  x.api.guideKey(13);
  assert.ok(/Change channel/.test(x.said()));
  assert.deepEqual(x.played, ['a']);
  x.key('ok');
  assert.deepEqual(x.played, ['a', 'b']);
  assert.strictEqual(x.stream.pauseJob, null);
  console.log('  ✓ the guide asks before replacing an on-demand recording');
})();

(function () {
  var x = home(['a', 'b', 'c']);
  x.open('b');
  assert.deepEqual(x.items(), ['a', 'b', 'c']);
  x.lease();
  assert.strictEqual(x.reads, 1, 'the same revision reads nothing');
  var item = x.stream.item;
  x.set(['c', 'n', 'b'], 2);
  x.lineup.channels[2].name = 'Renamed';
  x.lease();
  assert.deepEqual(x.items(), ['c', 'n', 'b'], 'the new channels and order');
  assert.strictEqual(x.on(), 'b', 'the channel on screen stays');
  assert.strictEqual(x.api.player.items[2], item, 'and is the one the stream is tied to');
  assert.strictEqual(item.name + item.number, 'Renamed3');
  assert.deepEqual(x.played, ['b'], 'nothing is played again');
  assert.strictEqual(x.reads, 2, 'an older revision from the catalogue does not ask again and again');
  console.log('  ✓ a lineup changed while a channel plays is taken up, and the channel plays on');
})();

(function () {
  var x = home(['a', 'old', 'c']);
  x.open('old');
  x.set(['a', 'new', 'c'], 2);
  x.lease();
  x.fail();
  assert.deepEqual(x.items(), ['a', 'old', 'new', 'c'], 'one taken out keeps its place until it is left');
  assert.ok(/no longer in the lineup/.test(x.message()), x.message());
  x.key('chUp');
  assert.strictEqual(x.items().indexOf('old'), -1, 'and then goes');
  assert.notStrictEqual(x.on(), 'old');
  x.run(1000);
  assert.deepEqual(x.played, ['old', x.on()]);
  // The failure first and the lineup after it: the message follows.
  var y = home(['a', 'old']);
  y.open('old');
  y.fail();
  assert.ok(/isn.t playing/.test(y.message()));
  y.set(['a'], 2);
  y.lease();
  assert.ok(/no longer in the lineup/.test(y.message()));
  console.log('  ✓ a channel taken out of the lineup says so, and is gone once left');
})();

(function () {
  ['chUp', 'chDown'].forEach(function (dir) {
    var x = home(['a', 'old', 'c', 'd']);
    x.open('old');
    x.set(['a', 'new', 'c', 'd'], 2);
    x.lease();
    x.key(dir);
    assert.ok(x.on() === 'a' || x.on() === 'new', dir + ' goes to a neighbour, not ' + x.on());
    assert.deepEqual(x.items(), ['a', 'new', 'c', 'd']);
  });
  console.log('  ✓ channel up and down go on from where the removed channel was');
})();

(function () {
  var x = home(['a', 'b', 'c']);
  x.open('a');
  x.key('left');
  assert.ok(x.api.player.list, 'the channel list is open');
  x.set(['a', 'c'], 2);
  x.lease();
  assert.deepEqual(x.items(), ['a', 'b', 'c'], 'an open list is not changed under the viewer');
  x.key('down');
  x.key('ok');
  assert.deepEqual(x.items(), ['a', 'c'], 'closed, it is');
  assert.strictEqual(x.on(), 'a', 'a channel picked that is gone changes nothing');
  assert.strictEqual(x.toasts.length, 1);
  console.log('  ✓ an open channel list takes the new lineup once closed');
})();

(function () {
  var x = home(['a', 'b']);
  x.open('a');
  x.set(['a', 'c'], 2);
  x.hold = true;
  x.lease();
  var first = x.held;
  x.set(['a', 'd'], 3);
  x.lease();
  assert.strictEqual(x.reads, 2, 'one read at a time');
  x.hold = false;
  first();
  assert.deepEqual(x.items(), ['a', 'd'], 'a change during the read is read after it');
  assert.strictEqual(x.reads, 3);
  x.lease();
  assert.strictEqual(x.reads, 3);
  console.log('  ✓ a change heard of during a read is not lost');
})();

(function () {
  var x = home(['a', 'b']);
  x.open('a');
  x.run(2900);
  assert.strictEqual(x.said(), '', 'nothing over the picture while a channel starts');
  x.run(3000);
  assert.ok(/Connecting to/.test(x.said()), 'said once it takes longer');
  x.stream.onState('playing');
  assert.strictEqual(x.said(), '');
  var y = home(['a', 'b']);
  y.open('a');
  y.stream.onState('playing');
  y.run(3000);
  assert.strictEqual(y.said(), '', 'a channel that started in time never says it');
  var z = home(['a', 'b']);
  z.open('a');
  z.fail();
  z.run(3000);
  assert.ok(/isn.t playing/.test(z.said()), 'a failure is not covered by it');
  // A satellite channel, changed to from an internet one still starting.
  var w = home(['a', 'b']);
  w.lineup.channels[1].tuner = 'satellite';
  w.lineup.revision = w.revision = 2;
  w.open('a');
  w.lease();
  w.run(1000);
  w.key('chUp');
  w.run(1000);
  assert.strictEqual(w.stream.item.key, 'b', 'plays here');
  w.run(60000);
  assert.strictEqual(w.said(), '', 'never for the TV\u2019s own channels');
  console.log('  \u2713 Connecting to shows only when a channel is slow to start');
})();

// The names in the panel, and what each row is set to.
function menu(x) {
  x.api.openPlayerMenu();
  return x.panel().split('<div class="cl').slice(1).map(function (row) {
    var name = /class="nm">([^<]*)/.exec(row), value = /class="v">([^<]*)/.exec(row);
    return name[1] + (value ? ': ' + value[1] : '');
  });
}

(function () {
  var tracks = { audio: [{ lang: 'eng', on: true }, { lang: 'cym' }], text: [{ lang: 'eng' }] };
  var x = home(['a', 'b']);
  x.tracks = tracks;
  x.open('a');
  assert.deepEqual(menu(x), ['Channel list'], 'no tracks before it plays, and no channel to go back to');
  x.key('back');
  x.stream.playing = true;
  assert.deepEqual(menu(x), ['Channel list', 'Sound: ENG', 'Subtitles: Off']);
  // Left closes the menu, and comes back to it from a list it opened; Right opens one.
  x.key('down');
  x.key('right');
  assert.ok(/CYM/.test(x.panel()));
  x.key('left');
  assert.ok(/Subtitles/.test(x.panel()) && x.api.player.list);
  x.key('left');
  assert.strictEqual(x.api.player.list, false);

  var y = home(['a', 'r']);
  y.lineup.channels[1].radio = true;
  y.lineup.revision = y.revision = 2;
  y.open('a');
  y.lease();
  y.key('chUp');
  y.run(1000);
  y.stream.playing = true;
  y.tracks = { audio: [{ lang: 'eng', on: true }], text: [] };
  assert.strictEqual(y.on(), 'r');
  assert.deepEqual(menu(y), ['Previous channel', 'Channel list'], 'a radio station');
  console.log('  \u2713 the player\u2019s menu has only what the channel has');
})();

(function () {
  // Two sections, a and b in the first, c in the second.
  var x = home(['a', 'b', 'c']);
  x.lineup.sections.push({ id: 's2', name: 'S2', kind: 'pick' });
  x.lineup.channels[2].sid = 's2';
  x.lineup.revision = x.revision = 2;
  x.open('b');
  x.lease();
  var p = x.api.player;
  function at() { return !p.list ? 'closed' : p.pick || (p.pickGroup ? 'groups ' + p.gcol : p.group + '/' + p.lcol); }
  function press(keys) { return keys.split(' ').map(function (k) { x.key(k); return at(); }); }
  assert.deepEqual(press('left right right left left'), ['0/1', '1/0', '0/1', '1/0', '0/1'], 'Left and Right go round the groups');
  assert.deepEqual(press('chUp chDown back'), ['1/0', '0/1', 'closed']);
  x.run(5000);
  x.key('left');
  x.run(29000);
  assert.strictEqual(at(), '0/1', 'still open short of 30 seconds');
  x.run(30000);
  assert.strictEqual(at(), 'closed');
  // Groups, from the menu: Back from a group's channels is to the groups, Left to the menu.
  assert.deepEqual(menu(x), ['Channel list', 'Groups']);
  assert.deepEqual(press('down ok down ok back left'), ['menu', 'groups 0', 'groups 1', '1/0', 'groups 1', 'menu']);
  // Left came back on the row that opened Groups, and Back goes back a list at a time.
  assert.deepEqual(press('ok back back'), ['groups 0', 'menu', 'closed']);
  console.log('  \u2713 Left and Right go through the groups, and Back returns to the list of them');

  // One group: nothing to go through, so Right still closes the list.
  var y = home(['a', 'b']);
  y.open('a');
  y.key('left');
  y.key('left');
  assert.strictEqual(y.api.player.list, true);
  y.key('right');
  assert.strictEqual(y.api.player.list, false);
})();

// The previous-channel button of a universal remote.
(function () {
  var x = home(['a', 'b', 'c']);
  function prev(repeat) { x.api.playerKey(1007, repeat); x.run(1000); return x.on(); }
  x.open('a');
  assert.strictEqual(prev(), 'a', 'no channel to go back to yet');
  assert.ok(x.toasts.length, 'and says so');
  x.key('chUp');
  x.run(1000);
  assert.strictEqual(x.on(), 'b');
  assert.strictEqual(prev(), 'a');
  assert.strictEqual(prev(true), 'a', 'one change for a press held');
  assert.strictEqual(prev(), 'b', 'and back again');
  x.key('left');
  assert.ok(x.api.player.list);
  assert.strictEqual(prev(), 'a', 'from the channel list too');
  assert.strictEqual(x.api.player.list, false, 'which it closes');
  // The guide over the channel.
  x.api.togglePlayerGuide();
  assert.ok(x.api.guide.open);
  x.api.guideKey(1007);
  x.run(1000);
  assert.deepEqual([x.api.guide.open, x.on()], [false, 'b']);
  // The guide by itself: the channel last watched.
  x.api.closePlayer();
  x.api.openGuide(null);
  x.api.guideKey(1007);
  assert.deepEqual([x.api.guide.open, x.api.player.open, x.on()], [false, true, 'b']);

  var y = home(['a', 'b']);
  y.api.openGuide(null);
  y.api.guideKey(1007);
  assert.deepEqual([y.api.guide.open, y.api.player.open, y.toasts.length], [true, false, 1], 'nothing watched yet');
  console.log('  \u2713 the previous-channel button goes back to the channel before, from the guide and the lists as well');
})();

// Back over a channel picked in the guide: the guide, and straight after it neither. In a guide used since, or the Guide button's, Back goes to the channel.
(function () {
  var x = home(['a', 'b']), guide = x.api.guide, both = [true, true], channel = [false, true];
  x.layout.guideOverlay = true;
  function back() {
    if (guide.open) x.api.guideKey(461);
    else { x.el('player').className = ''; x.key('back'); }
    return [guide.open, x.api.player.open];
  }
  x.api.openGuide(null);
  x.api.guideKey(13);
  assert.deepEqual(back(), both, 'Back brings the guide up over the channel');
  x.api.guideKey(40);
  assert.deepEqual(back(), channel, 'Back in a guide browsed since returns to the channel');
  assert.deepEqual(back(), both);
  x.api.guideClick({ getAttribute: function (n) { return n === 'data-gt' ? '0' : null; }, parentNode: { id: 'guide' } });
  assert.deepEqual(back(), channel, 'and in one clicked in');
  assert.deepEqual(back(), both);
  guide.byDay['p:a'] = { d: [{ start: x.now - 1000, end: x.now + 1000, title: 'On now', desc: '' }] };
  x.api.programmeInfo();
  assert.ok(guide.info);
  assert.deepEqual(back(), both, 'Back closes the programme window alone');
  assert.deepEqual(back(), channel);
  assert.deepEqual(back(), both);
  guide.byDay['p:a'] = { d: [{ start: x.now - 1000, end: x.now + 1000, title: 'On now', desc: '' }] };
  x.api.programmeInfo();
  x.api.programmeInfo();
  assert.deepEqual(back(), channel, 'and in one whose programme window was open');
  assert.deepEqual(back(), both);
  x.api.togglePlayerGuide();
  x.api.togglePlayerGuide();
  assert.deepEqual(back(), channel, 'Back in the Guide button\'s guide returns to the channel, also after one Back brought up');
  // Back goes to the previous channel, with none watched before: Home leaves the app.
  x.app = x.layout.iptvBackPrevious = true;
  assert.deepEqual(back(), both);
  assert.deepEqual(back(), channel, 'Back never leaves the app');
  x.app = x.layout.iptvBackPrevious = false;
  assert.deepEqual(back(), both);
  x.api.guideKey(1537);
  x.api.guideKey(1536);
  assert.deepEqual(back(), [false, false], 'Back twice in a row leaves the guide and the channel, also where the pointer went and came between');
  console.log('  \u2713 Back twice in a row leaves a channel picked in the guide; in a guide used since it goes to the channel');
})();

function programme(x, duration) {
  var p = { start: x.now - 1000, end: x.now + duration, title: 'On now' };
  x.guide = { 'p:a': [p] };
  x.api.refreshTvGuide();
  return { start: p.start, end: p.end, title: p.title, desc: '<b>Programme details</b>' };
}

(function () {
  var x = home(['a', 'b']), p = programme(x, 120000);
  x.open('a');
  x.click('bdName');
  assert.strictEqual(x.details[0].url, '/api/iptv/guide?pl=p&key=a');
  x.details[0].reply({ now: p });
  assert.strictEqual(x.el('bdDesc').textContent, p.desc);
  assert.strictEqual(x.el('bdDesc').innerHTML, '', 'the description is written as text');
  x.run(5000);
  assert.strictEqual(x.el('player').className, 'band', 'the original hide timer was cancelled');
  x.key('back');
  assert.strictEqual(x.el('bdDesc').textContent, '');
  assert.strictEqual(x.el('player').className, 'band', 'Back collapses to the ordinary banner');

  x.click('band');
  x.click('band');
  x.details[1].reply({ now: p });
  assert.strictEqual(x.el('bdDesc').textContent, '', 'a double click cancels the pending expansion');
  x.click('band');
  x.details[2].reply({ now: { start: p.start, end: p.end, desc: '' } });
  assert.strictEqual(x.el('bdDesc').textContent, '', 'no empty expansion');
  x.click('player');
  assert.strictEqual(x.el('player').className, '', 'a click off the banner still hides it');

  x.key('yellow');
  assert.strictEqual(x.details.length, 3, 'Yellow needs a visible banner');
  x.key('ok');
  x.key('yellow');
  x.details[3].reply({ now: p });
  assert.strictEqual(x.el('bdDesc').textContent, p.desc);
  x.key('yellow');
  assert.strictEqual(x.el('bdDesc').textContent, '');
  x.stream.switchable = true;
  x.key('yellow');
  assert.strictEqual(x.api.player.pick, 'format');
  assert.strictEqual(x.details.length, 4);
  x.click('band');
  assert.strictEqual(x.api.player.list, false, 'a click off the rows still selects the focused entry');
  x.fail();
  x.click('band');
  assert.deepEqual(x.played, ['a', 'a'], 'clicking after a failure still retries');
  console.log('  ✓ live programme details toggle by click and Yellow alongside the existing controls');
})();

(function () {
  var x = home(['a', 'b']), p = programme(x, 15000);
  x.open('a');
  x.click('band');
  x.details[0].reply({ now: p });
  x.now = p.end;
  x.run(15000);
  assert.strictEqual(x.el('bdDesc').textContent, '', 'the description expires with its programme');
  assert.strictEqual(x.el('player').className, 'band');

  p = programme(x, 120000);
  x.click('band');
  x.details[1].reply({ now: p });
  x.key('left');
  assert.strictEqual(x.el('bdDesc').textContent, '', 'opening the list collapses the description');
  x.key('back');
  x.key('ok');
  x.click('band');
  x.key('chUp');
  x.details[2].reply({ now: p });
  assert.strictEqual(x.el('bdDesc').textContent, '', 'a late reply cannot follow a zap');
  x.key('chDown');
  x.click('band');
  x.details[3].reply({ now: p });
  x.key('chUp');
  assert.strictEqual(x.el('bdDesc').textContent, '', 'zapping also clears an expanded description');
  x.key('chDown');
  x.click('band');
  x.api.closePlayer();
  x.details[4].reply({ now: p });
  assert.strictEqual(x.api.player.bandTimer, null);
  assert.strictEqual(x.el('bdDesc').textContent, '');
  console.log('  ✓ programme changes, the list, zapping and closing clear live details');
})();

(function () {
  var x = home(['a']);
  var item = x.api.lineupItems()[0];
  x.api.openPlayer(item, { start: x.now - 3600000, end: x.now - 1800000, title: 'Archive', rid: 'rec' });
  x.key('yellow');
  x.click('band');
  assert.strictEqual(x.details.length, 0, 'archive and recording playback do not request live descriptions');
  assert.strictEqual(x.el('bdNow').textContent, 'Archive');
})();

(function () {
  var x = home(['a']), p = programme(x, 120000);
  x.open('a');
  x.key('ok');
  x.api.programmeInfo();
  x.details[0].reply({ now: p });
  assert.strictEqual(x.el('bdDesc').textContent, p.desc, 'the remote action opens the banner from playback');
  x.api.programmeInfo();
  assert.strictEqual(x.el('player').className, '');
  assert.strictEqual(x.el('bdDesc').textContent, '');

  var guide = x.api.guide;
  var later = { start: p.end, end: p.end + 3600000, title: 'Later', desc: 'A later description' };
  var it = x.api.lineupItems()[0];
  guide.byDay[it.id] = { today: [{ start: p.start, end: p.end, title: p.title, desc: 'From the grid' }, later] };
  guide.list = [it];
  guide.open = true;
  guide.start = guide.at = x.now;
  x.api.programmeInfo();
  assert.strictEqual(x.el('gInfo').hidden, false);
  assert.ok(/^A .+\d+:\d+–\d+:\d+$/.test(x.el('giMeta').textContent));
  assert.strictEqual(x.el('giTitle').textContent, p.title);
  assert.strictEqual(x.el('giDesc').textContent, 'From the grid');
  x.api.guideKey(461);
  assert.strictEqual(x.el('gInfo').hidden, true);
  assert.strictEqual(guide.open, true, 'Back only closes the window');
  assert.strictEqual(guide.at, x.now);

  x.api.programmeInfo();
  x.api.guideClick(x.el('player'));
  assert.strictEqual(guide.open, true, 'a click outside the guide only closes the window');
  assert.strictEqual(x.el('gInfo').hidden, true);
  assert.strictEqual(guide.at, x.now);

  guide.at = later.start;
  x.api.programmeInfo();
  assert.strictEqual(x.el('giTitle').textContent, later.title);
  assert.strictEqual(x.el('giDesc').textContent, later.desc);
  assert.strictEqual(x.details.length, 1, 'the window uses the listings the guide already has');
  x.api.togglePlayerGuide();
  assert.strictEqual(guide.open, false);
  assert.strictEqual(x.el('gInfo').hidden, true, 'closing the guide over playback also dismisses the info window');
  console.log('  ✓ Programme info toggles from playback and shows the focused live or later programme in the guide');
})();

(function () {
  var x = home(['a', 'b']);
  x.open('a');
  x.key('rewind');
  x.key('forward');
  assert.ok(!x.api.player.list, 'with nothing to skip they do not open the channel list');

  x.kept = 60;
  x.stream.timeshift = x.stream.everPlayed = x.stream.playing = true;
  x.stream.behindMs = 0;
  x.stream.paused = false;
  x.key('rewind');
  x.api.playerKeyUp(412);
  x.run(1000);
  assert.deepEqual(x.seeks, [10], 'Rewind goes back as Left does');
  x.stream.playing = true;
  x.key('forward');
  x.api.playerKeyUp(417);
  x.run(1000);
  assert.deepEqual(x.seeks, [10, 0], 'Fast Forward goes on as Right does');
  console.log('  \u2713 Rewind and Fast Forward skip in a recording');
})();

console.log('ALL test-home-iptv-lineup.js assertions passed!\n');
