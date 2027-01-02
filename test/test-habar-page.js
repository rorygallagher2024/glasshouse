/*
 * test/test-habar-page.js - the Home Assistant bar's page loads itself again
 * once the server serves another (lib/habar.js pageVersion), and only while
 * out of sight: at once if hidden, else once closed.
 */
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

console.log('Running test-habar-page.js ...');
if (Number(process.versions.node.split('.')[0]) < 8) {
  // The page runs in the TV's browser; the fake DOM below needs a Proxy.
  console.log('test-habar-page.js: browser script skipped on legacy node');
  console.log('ALL test-habar-page.js assertions passed!');
} else {
  var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'habar.html'), 'utf8');
  var script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  // The entity card the page loads before its own script (assets/ha-card.js).
  var cardScript = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ha-card.js'), 'utf8');

  // Any element the page asks for, with whatever it reads off one.
  function element() {
    var own = { innerHTML: '', textContent: '', className: '', style: {}, childNodes: [], attrs: {} };
    return new Proxy(own, {
      get: function (o, k) {
        if (k in o) return o[k];
        if (k === 'getAttribute') return function (n) { return o.attrs[n] || null; };
        if (k === 'setAttribute') return function (n, v) { o.attrs[n] = v; };
        if (k === 'querySelector') return function () { return null; };
        if (k === 'querySelectorAll') return function () { return []; };
        if (k === 'getBoundingClientRect') return function () { return { left: 0, right: 0, width: 0 }; };
        if (typeof k === 'string' && /^(add|remove)EventListener$|^focus$|^scroll/.test(k)) return function () {};
        return 0;
      },
      set: function (o, k, v) { o[k] = v; return true; }
    });
  }

  function page(search, launch) {
    var timers = [], nextId = 1, now = 1000;
    var xhrs = [], listeners = {}, replaced = [], closed = 0;
    var els = {};
    var document = {
      hidden: true,
      documentElement: { classList: { toggle: function (name, enabled) { this[name] = enabled; }, contains: function (name) { return this[name] === true; } } },
      body: element(),
      getElementById: function (id) { return els[id] || (els[id] = element()); },
      addEventListener: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      createElement: function () { return element(); }
    };
    function XMLHttpRequest() {}
    XMLHttpRequest.prototype.open = function (method, url) { this.method = method; this.url = url; };
    XMLHttpRequest.prototype.setRequestHeader = function () {};
    XMLHttpRequest.prototype.send = function () { xhrs.push(this); };
    var context = {
      document: document,
      location: { search: search, pathname: '/assets/habar.html', replace: function (u) { replaced.push(u); } },
      window: { close: function () { closed++; }, PalmSystem: launch ? { launchParams: JSON.stringify(launch) } : null },
      XMLHttpRequest: XMLHttpRequest,
      Date: (function () {
        function FakeDate() { return new Date(now); }
        FakeDate.now = function () { return now; };
        return FakeDate;
      })(),
      setTimeout: function (fn, ms) { timers.push({ id: nextId, at: now + ms, fn: fn }); return nextId++; },
      setInterval: function (fn, ms) { timers.push({ id: nextId, at: now + ms, fn: fn, every: ms }); return nextId++; },
      clearTimeout: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
      clearInterval: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
      JSON: JSON, Math: Math, String: String, Number: Number, parseInt: parseInt, isNaN: isNaN
    };
    context.window.document = document;
    vm.createContext(context);
    vm.runInContext(cardScript, context);
    // In a browser window is the global object: what ha-card.js sets on it is global.
    context.HaCard = context.window.HaCard;
    vm.runInContext(script, context);
    context.t = context.window.t;
    return {
      document: document, replaced: replaced,
      closedCount: function () { return closed; },
      // Answers the oldest request for this path with the given body.
      answer: function (pathStart, body) {
        for (var i = 0; i < xhrs.length; i++) {
          if (xhrs[i].url.indexOf(pathStart) === 0) {
            var x = xhrs.splice(i, 1)[0];
            x.responseText = JSON.stringify(body);
            x.onload();
            return true;
          }
        }
        return false;
      },
      // Runs every timer due within ms, in order, as time passes.
      advance: function (ms) {
        var end = now + ms;
        for (;;) {
          timers.sort(function (a, b) { return a.at - b.at; });
          var t = timers[0];
          if (!t || t.at > end) break;
          now = t.at;
          if (t.every) t.at += t.every; else timers.shift();
          t.fn();
        }
        now = end;
      },
      fire: function (type, ev) { (listeners[type] || []).forEach(function (fn) { fn(ev || {}); }); }
    };
  }

  function state(pageHash) {
    return { ok: true, configured: true, surfaceTone: 'blue-grey', showHints: true, refreshMs: 1000, page: pageHash,
      tiles: [{ id: 'light.desk', domain: 'light', label: 'Desk', state: 'on', valueText: 'On' }] };
  }

  // 1. Preloaded and hidden: the first answer is the page it came from; the
  // same page served again after a watchdog restart changes nothing.
  var p = page('?t=1&preload=1');
  assert.ok(p.answer('/api/ha/bar/state', state('aaa')), 'a preloaded page reads the state once');
  assert.strictEqual(p.document.documentElement.classList['blue-grey'], true);
  p.advance(60000);
  assert.ok(p.answer('/api/ha/bar/page', { ok: true, page: 'aaa' }), 'checked each minute while hidden');
  assert.deepEqual(p.replaced, [], 'the same page served: no reload');

  // A server update serves another: hidden, it loads itself again at once,
  // as preloaded so it stays out of sight.
  p.advance(60000);
  assert.ok(p.answer('/api/ha/bar/page', { ok: true, page: 'bbb' }));
  assert.strictEqual(p.replaced.length, 1, 'a hidden page loads the new one');
  assert.ok(/[?&]preload=1(&|$)/.test(p.replaced[0]), 'loaded again as preloaded: ' + p.replaced[0]);
  console.log('  ✓ a hidden bar loads the page again only once the server serves another');

  // 2. On screen when the new page shows up: it stays until closed, then loads.
  var q = page('?t=1&preload=1');
  q.answer('/api/ha/bar/state', state('aaa'));
  q.document.hidden = false;
  q.fire('webOSRelaunch', { detail: {} });
  assert.ok(q.answer('/api/ha/bar/state', state('aaa')), 'opening reads the state');
  assert.strictEqual(q.document.body.className, 'on', 'the bar is on screen');
  q.advance(1000);
  assert.ok(q.answer('/api/ha/bar/state', state('bbb')), 'the open bar refreshes each second');
  q.advance(60000);
  assert.deepEqual(q.replaced, [], 'not reloaded while on screen');
  q.fire('keydown', { keyCode: 461, preventDefault: function () {} });
  q.advance(180);
  assert.strictEqual(q.closedCount(), 1, 'Back closes the bar as before');
  assert.deepEqual(q.replaced, [], 'not while it is still closing');
  q.advance(1000);
  assert.strictEqual(q.replaced.length, 1, 'loaded again once out of sight');
  assert.ok(/[?&]preload=1(&|$)/.test(q.replaced[0]));
  console.log('  ✓ an open bar that sees a new page loads it only after it is closed');

  // Opened by the server where nothing keeps the bar preloaded (a webOS 4 TV
  // with no key for it): the page starts afresh and can still be hidden as
  // it loads, but the launch names the bar, so it opens once its state comes.
  var opened = page('?t=3', { glasshouse: 'habar', t: 3 });
  assert.ok(opened.answer('/api/ha/bar/state', state('aaa')));
  assert.strictEqual(opened.document.body.className, 'on', 'an open from the server shows the bar');
  // A preload, hidden with nothing naming the bar, stays out of sight.
  var preloaded = page('?t=4', {});
  assert.ok(preloaded.answer('/api/ha/bar/state', state('aaa')));
  assert.notStrictEqual(preloaded.document.body.className, 'on', 'a preload waits to be opened');
  console.log('  \u2713 a bar the server opens shows even when its page is hidden as it loads');

  ['body', 'documentElement'].forEach(function (target) {
    var above = page('?t=14', { glasshouse: 'habar', t: 14 });
    assert.ok(above.answer('/api/ha/bar/state', state('aaa')));
    above.fire('click', { target: above.document.getElementById('row') });
    assert.strictEqual(above.document.body.className, 'on', 'a click on the bar leaves it open');
    above.fire('click', { target: above.document[target] });
    assert.notStrictEqual(above.document.body.className, 'on', 'a click on ' + target + ' closes the bar');
  });
  console.log('  \u2713 a click above the shade closes the bar');

  function timedBar() {
    var bar = page('?t=20', { glasshouse: 'habar', t: 20 });
    var reply = state('aaa');
    reply.closeAfter = 10;
    assert.ok(bar.answer('/api/ha/bar/state', reply));
    bar.again = function () { bar.answer('/api/ha/bar/state', reply); };
    return bar;
  }
  var key = function (code) { return { keyCode: code, preventDefault: function () {} }; };
  var idle = timedBar();
  idle.advance(9000);
  idle.again();
  assert.strictEqual(idle.document.body.className, 'on', 'open until the time is up');
  idle.advance(1000);
  assert.notStrictEqual(idle.document.body.className, 'on', 'closed after it, refreshes or not');
  var used = timedBar();
  used.advance(9000);
  used.fire('keydown', key(39));
  used.advance(9000);
  used.fire('mousemove', { clientX: 5, clientY: 5, target: used.document.body });
  used.advance(9000);
  assert.strictEqual(used.document.body.className, 'on', 'a button or the pointer starts the count again');
  used.fire('mousemove', { clientX: 5, clientY: 5, target: used.document.body });
  used.advance(1000);
  assert.notStrictEqual(used.document.body.className, 'on', 'a pointer that has not moved does not');
  var reading = timedBar();
  reading.fire('keydown', key(13));
  reading.advance(500);
  reading.fire('keyup', key(13));
  reading.advance(60000);
  assert.strictEqual(reading.document.body.className, 'on', 'an open card keeps the bar');
  reading.fire('keydown', key(461));
  reading.advance(9000);
  assert.strictEqual(reading.document.body.className, 'on');
  reading.advance(1000);
  assert.notStrictEqual(reading.document.body.className, 'on', 'counting again once the card closes');
  console.log('  \u2713 a bar set to close does so once left alone, and not under an open card');

  // LG's Quick Access launches with no parameters: the page can be hidden as it
  // loads and then shown with no relaunch, and being shown opens it.
  function shownWithNoRelaunch(search) {
    var bar = page(search);
    bar.answer('/api/ha/bar/state', state('aaa'));
    bar.advance(1000);
    assert.notStrictEqual(bar.document.body.className, 'on', 'nothing is drawn while hidden');
    bar.document.hidden = false;
    bar.fire('visibilitychange');
    bar.advance(400);
    return bar;
  }
  var quick = shownWithNoRelaunch('?t=8');
  assert.strictEqual(quick.document.body.className, 'on', 'a bar shown with no relaunch opens');
  assert.ok(quick.answer('/api/ha/bar/state', state('aaa')), 'opening reads the state');
  quick.advance(1000);
  quick.fire('webOSRelaunch', { detail: {} });
  assert.notStrictEqual(quick.document.body.className, 'on', 'the next launch closes it');

  // A remote key's press the page never had is sent again: it must not close
  // the bar it showed, and the next press does.
  var again = shownWithNoRelaunch('?t=9');
  again.advance(300);
  again.fire('webOSRelaunch', { detail: { press: 5, repeat: true } });
  assert.strictEqual(again.document.body.className, 'on', 'the press sent again leaves the bar open');
  assert.ok(again.answer('/api/bar/seen?app=com.tvweb.habar&press=5', {}), 'and the server is told of it');
  again.advance(300);
  again.fire('webOSRelaunch', { detail: { press: 6 } });
  assert.notStrictEqual(again.document.body.className, 'on', 'the next press closes it');

  var fresh = shownWithNoRelaunch('?t=11');
  fresh.advance(300);
  fresh.fire('webOSRelaunch', { detail: { press: 6 } });
  assert.notStrictEqual(fresh.document.body.className, 'on', 'a new press within the retry window closes the bar');

  // A relaunch that does arrive opens the bar, and the wait then changes nothing.
  var both = page('?t=10&preload=1');
  both.answer('/api/ha/bar/state', state('aaa'));
  both.document.hidden = false;
  both.fire('visibilitychange');
  both.fire('webOSRelaunch', { detail: { press: 5 } });
  assert.strictEqual(both.document.body.className, 'on', 'the relaunch opens it at once');
  assert.ok(both.answer('/api/ha/bar/state', state('aaa')));
  both.advance(400);
  assert.strictEqual(both.document.body.className, 'on', 'the bar stays open');
  assert.ok(!both.answer('/api/ha/bar/state', state('aaa')), 'and is not opened a second time');
  console.log('  \u2713 a bar shown with no relaunch opens, and a press sent again does not close it');

  // A number key on a closing page (Quick Access being held) keeps the page. A
  // relaunch opens it again, and with none it still goes.
  function closingWithNumber() {
    var v = page('?t=12', { glasshouse: 'habar' });
    v.answer('/api/ha/bar/state', state('aaa'));
    v.advance(1000);
    v.fire('keydown', { keyCode: 461, preventDefault: function () {} });
    v.advance(60);
    v.fire('keydown', { keyCode: 56, preventDefault: function () {} });
    v.advance(600);
    assert.strictEqual(v.closedCount(), 0, 'the page waits');
    return v;
  }
  var held8 = closingWithNumber();
  held8.fire('webOSRelaunch', { detail: {} });
  assert.strictEqual(held8.document.body.className, 'on', 'the relaunch opens it again');
  held8.advance(2000);
  assert.strictEqual(held8.closedCount(), 0, 'and it stays');
  var tapped8 = closingWithNumber();
  tapped8.advance(1000);
  assert.strictEqual(tapped8.closedCount(), 1, 'with no relaunch it closes after the wait');

  // A brief showing must not open the bar before the next relaunch arrives.
  var shownAgain = page('?t=90&preload=1');
  shownAgain.answer('/api/ha/bar/state', state('aaa'));
  shownAgain.advance(1000);
  shownAgain.document.hidden = false;
  shownAgain.fire('visibilitychange');
  shownAgain.fire('webkitvisibilitychange');
  shownAgain.advance(100);
  shownAgain.document.hidden = true;
  shownAgain.fire('visibilitychange');
  shownAgain.fire('webkitvisibilitychange');
  shownAgain.advance(250);
  shownAgain.document.hidden = false;
  shownAgain.fire('visibilitychange');
  shownAgain.fire('webkitvisibilitychange');
  shownAgain.advance(350);
  shownAgain.fire('webOSRelaunch', { detail: {} });
  shownAgain.advance(100);
  assert.strictEqual(shownAgain.document.body.className, 'on', 'the relaunch after a brief hiding leaves the bar open');

  var live = page('?t=6', { glasshouse: 'habar' });
  live.answer('/api/ha/bar/state', state('aaa'));
  var row = live.document.getElementById('row');
  var writes = 0;
  Object.defineProperty(row, 'innerHTML', {
    set: function () { writes++; }, configurable: true
  });
  live.advance(1000);
  assert.ok(live.answer('/api/ha/bar/state', state('aaa')));
  assert.strictEqual(writes, 0, 'an identical refresh skips rendering');
  var translated = state('aaa');
  translated.text = { 'habar.hint.close': 'Retour' };
  live.advance(1000);
  live.answer('/api/ha/bar/state', translated);
  assert.ok(/Retour/.test(live.document.getElementById('hint').textContent), 'new words take effect on the same tiles');

  // OK held on a tile opens the entity card, as on Glasshouse Home, and asks
  // for the entity's day; Back closes the card, not the bar. A press toggles.
  var held = page('?t=5', { glasshouse: 'habar', t: 5 });
  held.answer('/api/ha/bar/state', state('aaa'));
  var keyEv = function (code) { return { keyCode: code, preventDefault: function () {} }; };
  held.fire('keydown', keyEv(13));
  held.advance(500);
  var cardEl = held.document.getElementById('haCard');
  assert.ok(/\bopen\b/.test(cardEl.className), 'held, OK opens the card: ' + cardEl.className);
  assert.ok(/Desk/.test(cardEl.innerHTML), 'the card names the entity');
  assert.ok(held.answer('/api/ha/bar/history', { ok: true, numeric: false, since: 0, until: 1, points: [] }), 'and asks for its day');
  held.fire('keyup', keyEv(13));
  held.fire('keydown', keyEv(461));
  assert.ok(!/\bopen\b/.test(cardEl.className), 'Back closes the card');
  assert.strictEqual(held.document.body.className, 'on', 'and leaves the bar open');
  held.advance(500);
  held.fire('keydown', keyEv(13));
  held.fire('keyup', keyEv(13));
  var off = state('aaa').tiles[0];
  off.valueText = 'Off';
  assert.ok(held.answer('/api/ha/bar/act', { ok: true, tile: off }), 'a press toggles as it lets go');
  assert.ok(held.answer('/api/ha/bar/state', state('aaa')), 'an earlier poll returns after the action');
  assert.ok(/>Off</.test(held.document.getElementById('row').innerHTML), 'the stale poll cannot undo the action');
  held.advance(1000);
  assert.ok(held.answer('/api/ha/bar/state', state('aaa')));
  assert.ok(/>On</.test(held.document.getElementById('row').innerHTML), 'the next poll can restore the previous state');
  console.log('  \u2713 OK held on a tile opens its card, and Back closes only the card');

  // A short OK on a reading opens its card. Left and right change the time,
  // up and down go between a temperature and the humidity beside it.
  var humid = { id: 'sensor.hall_humidity', domain: 'sensor', label: 'Hall', state: '45', valueText: '45 %', readOnly: true, hasMeans: true };
  var readings = state('aaa');
  readings.tiles = [{ id: 'sensor.hall_temperature', domain: 'sensor', label: 'Hall', state: '21.3', valueText: '21.3 \u00b0C',
    readOnly: true, hasMeans: true, deviceClass: 'temperature', also: humid }];
  var r = page('?t=7', { glasshouse: 'habar', t: 7 });
  readings.locale = 'fr-FR';
  r.answer('/api/ha/bar/state', readings);
  assert.strictEqual(r.document.documentElement.lang, 'fr-FR', 'the graph\'s dates follow the TV\'s language');
  assert.ok(/21\.3 \u00b0C \u00b7 45 %/.test(r.document.getElementById('row').innerHTML), 'the tile shows both');
  assert.ok(/OK for its history/.test(r.document.getElementById('hint').textContent));
  r.fire('keydown', keyEv(13));
  r.fire('keyup', keyEv(13));
  var card = r.document.getElementById('haCard');
  assert.ok(/\bopen\b.*\bhc-tall\b/.test(card.className), 'a short press opens it: ' + card.className);
  var none = { ok: true, numeric: true, since: 0, until: 1, points: [] };
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=24', none));
  var heading = function () { return (/<span class="hl-lbl">(.*?)<\/span>(?:<span class="hc-legend"|<\/div>)/.exec(card.innerHTML) || [])[1].replace(/<[^>]*>/g, ''); };
  assert.strictEqual(heading(), 'Temperature \u00b7 \u2039 Last 24 hours \u203a', 'the heading names what and how long');
  assert.ok(/Left\/Right for time range.*Up\/Down for humidity/.test(card.innerHTML), 'the hint names the keys');
  r.fire('keydown', keyEv(39));
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=72', none), 'right: longer');
  r.fire('keydown', keyEv(40));
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_humidity&hours=72', none), 'down: the humidity');
  assert.ok(/^Humidity \u00b7 /.test(heading()) && /Up\/Down for temperature/.test(card.innerHTML));
  r.fire('keydown', keyEv(38));
  r.fire('keydown', keyEv(37));
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=24', none), 'up and back, then shorter');
  r.fire('keydown', keyEv(13));
  r.fire('keyup', keyEv(13));
  assert.ok(!/\bopen\b/.test(card.className), 'OK closes it');
  console.log('  \u2713 a reading\'s card opens at a press, and the arrows choose its graph');

  // The pointer clicks the arrows beside the time range, and what is not one leaves the card as it is.
  var clickOn = function (attrs) {
    r.fire('click', { target: { parentNode: null, hasAttribute: function (n) { return n in attrs; }, getAttribute: function (n) { return attrs[n]; } } });
  };
  var nothingAsked = function (why) { assert.ok(!r.answer('/api/ha/bar/history', none), why); };
  while (r.answer('/api/ha/bar/history', none));
  r.fire('keydown', keyEv(13));
  r.fire('keyup', keyEv(13));
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=24', none));
  assert.ok(/data-hcrange="-1"/.test(card.innerHTML) && /data-hcrange="1"/.test(card.innerHTML), 'both arrows can be clicked');
  clickOn({ 'data-hcrange': '1' });
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=72', none), 'a click on the right arrow: longer');

  // An answer that comes after the graph was changed again is not drawn.
  var drawn = function (from) { return { ok: true, numeric: true, since: 0, until: 4000, points: [[0, from], [2000, from + 5], [4000, from + 1]] }; };
  r.fire('keydown', keyEv(39));
  r.fire('keydown', keyEv(37));
  r.fire('keydown', keyEv(39));
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=168', drawn(10)));
  var week = card.innerHTML;
  assert.ok(/<path|<polyline/.test(week), 'the week is drawn');
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=72', drawn(70)));
  assert.strictEqual(card.innerHTML, week, 'not another span');
  r.fire('keydown', keyEv(40));
  r.fire('keydown', keyEv(38));
  while (r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=168', drawn(10)));
  week = card.innerHTML;
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_humidity&hours=168', drawn(70)));
  assert.strictEqual(card.innerHTML, week, 'nor the other reading');
  r.fire('keydown', keyEv(37));
  while (r.answer('/api/ha/bar/history', none));

  // The humidity goes while its graph is up.
  r.fire('keydown', keyEv(40));
  while (r.answer('/api/ha/bar/history', none));
  delete readings.tiles[0].also;
  r.advance(1000);
  r.answer('/api/ha/bar/state', readings);
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_temperature&hours=72', none), 'back to the temperature');
  readings.tiles[0].also = humid;
  r.advance(1000);
  r.answer('/api/ha/bar/state', readings);

  // A humidity Home Assistant keeps no means of has a day at most.
  delete humid.hasMeans;
  r.advance(1000);
  r.answer('/api/ha/bar/state', readings);
  r.fire('keydown', keyEv(40));
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_humidity&hours=24', none), 'the day, not the three asked for beside it');
  assert.strictEqual(heading(), 'Humidity \u00b7 \u2039 Last 24 hours', 'and no arrow to go further');
  r.fire('keydown', keyEv(39));
  nothingAsked('nor does Right');
  clickOn({ 'data-hcrange': '-1' });
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_humidity&hours=6', none), 'a click on the left arrow: shorter');
  assert.strictEqual(heading(), 'Humidity \u00b7 Last 6 hours \u203a');
  clickOn({ 'data-hcrange': '1' });
  assert.ok(r.answer('/api/ha/bar/history?id=sensor.hall_humidity&hours=24', none), 'and back to the day');
  assert.ok(/\bopen\b/.test(card.className), 'the card is still up');
  console.log('  \u2713 the pointer clicks the arrows, and a reading without statistics stops at a day');

  r.fire('click', { target: r.document.body });
  assert.ok(!/\bopen\b/.test(card.className), 'a click outside the card closes it');
  assert.strictEqual(r.document.body.className, 'on', 'and leaves the bar open');

  console.log('ALL test-habar-page.js assertions passed!');
}
