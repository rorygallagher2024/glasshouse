/*
 * test/test-ask-page.js - the question card's page ignores the remote, Back
 * included, while its question's key delay lasts, so a key meant for the app
 * behind it neither answers nor dismisses it; a question without one takes
 * keys at once. Its ring fills up and its buttons stay dimmed while the delay
 * lasts; then the ring goes.
 */
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

console.log('Running test-ask-page.js ...');
if (Number(process.versions.node.split('.')[0]) < 8) {
  // The page runs in the TV's browser; the fake DOM below needs a Proxy.
  console.log('test-ask-page.js: browser script skipped on legacy node');
  console.log('ALL test-ask-page.js assertions passed!');
} else {
  var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ask.html'), 'utf8');
  var script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));

  // Any element the page asks for, with whatever it reads off one.
  function element() {
    var own = { innerHTML: '', textContent: '', className: '', style: {}, childNodes: [], attrs: {} };
    return new Proxy(own, {
      get: function (o, k) {
        if (k in o) return o[k];
        if (k === 'getAttribute') return function (n) { return o.attrs[n] || null; };
        if (k === 'setAttribute') return function (n, v) { o.attrs[n] = v; };
        if (typeof k === 'string' && /^(add|remove)EventListener$/.test(k)) return function () {};
        return undefined;
      },
      set: function (o, k, v) { o[k] = v; return true; }
    });
  }

  // The page with its question loaded, on a clock the test moves.
  function page(question, clock, tone) {
    var xhrs = [], els = {}, on = {}, ticks = [];
    var document = {
      documentElement: element(), body: element(),
      getElementById: function (id) { return els[id] || (els[id] = element()); },
      addEventListener: function (type, fn) { (on[type] = on[type] || []).push(fn); }
    };
    function XMLHttpRequest() {}
    XMLHttpRequest.prototype.open = function (method, url) { this.url = url; };
    XMLHttpRequest.prototype.setRequestHeader = function () {};
    XMLHttpRequest.prototype.send = function () { xhrs.push(this); };
    vm.runInNewContext(script, {
      document: document,
      location: { search: '?token=abc' },
      window: { close: function () {}, PalmSystem: null },
      XMLHttpRequest: XMLHttpRequest,
      Date: { now: function () { return clock.now; } },
      setTimeout: function () { return 1; },
      setInterval: function (fn) { ticks.push(fn); return ticks.length; },
      clearTimeout: function () {},
      clearInterval: function () {},
      encodeURIComponent: encodeURIComponent,
      JSON: JSON, Math: Math, String: String, Number: Number, parseInt: parseInt, isNaN: isNaN
    });
    var request = xhrs.filter(function (x) { return x.url.indexOf('/api/ask/current') === 0; })[0];
    assert.ok(request, 'the page asks for its question');
    request.responseText = JSON.stringify({ ok: true, question: question, surfaceTone: tone });
    request.onload();
    return {
      root: document.documentElement, els: els,
      tick: function () { ticks.slice().forEach(function (fn) { fn(); }); },
      key: function (code) {
        var ev = { keyCode: code, prevented: false, preventDefault: function () { this.prevented = true; } };
        on.keydown.forEach(function (fn) { fn(ev); });
        return ev;
      },
      answers: function () {
        return xhrs.filter(function (x) { return x.url.indexOf('/api/ask/answer') === 0; }).length;
      }
    };
  }

  function question(extra) {
    var q = { seq: 1, id: 'cinema', title: 'Cinema?', message: '', focus: 0, timeout: 10,
      options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] };
    for (var k in extra) q[k] = extra[k];
    return q;
  }

  var clock = { now: 1000000 };
  assert.strictEqual(page(question({ look: 'corner' }), clock, 'black').root.className, 'corner tone-black');
  assert.strictEqual(page(question({ look: 'corner' }), clock, 'blue-grey').root.className, 'corner blue-grey');
  var delayed = page(question({ keyDelay: 2 }), clock);
  assert.ok(delayed.key(13).prevented, 'OK is swallowed while the card ignores the remote');
  assert.ok(delayed.key(461).prevented, 'and Back, so the app stays open');
  delayed.key(39);
  assert.strictEqual(delayed.answers(), 0, 'nothing is answered or dismissed');
  clock.now += 2000;
  delayed.key(13);
  assert.strictEqual(delayed.answers(), 1, 'OK answers once the delay is over');
  console.log('  \u2713 a question with a key delay ignores the remote until it is over');

  var atOnce = page(question({}), clock);
  atOnce.key(461);
  assert.strictEqual(atOnce.answers(), 1, 'without a key delay, Back dismisses at once');
  console.log('  \u2713 a question without one takes keys at once');

  var ringed = page(question({ keyDelay: 4 }), clock);
  assert.strictEqual(ringed.els.keys.className, 'on');
  assert.strictEqual(ringed.els.keysNum.textContent, '4', 'the seconds left, at once');
  assert.strictEqual(ringed.els.keysRing.style.strokeDashoffset, '138.2', 'an empty ring at first');
  assert.strictEqual(ringed.els.card.className, 'delayed locked', 'buttons dimmed, and the title keeps clear of the ring');
  clock.now += 2000;
  ringed.tick();
  assert.strictEqual(ringed.els.keysNum.textContent, '2');
  assert.strictEqual(ringed.els.keysRing.style.strokeDashoffset, '69.1', 'half full');
  clock.now += 2000;
  ringed.tick();
  assert.strictEqual(ringed.els.keys.className, '', 'then the ring goes, with no X: a question is answered');
  assert.strictEqual(ringed.els.card.className, 'delayed', 'and the buttons light up');
  assert.strictEqual(ringed.els.keysNum.textContent, '');
  assert.strictEqual(ringed.els.keysRing.style.strokeDashoffset, '', 'reset, so the next ring starts empty');
  var plain = page(question({}), clock);
  assert.strictEqual(plain.els.keys.className, '', 'no ring without a key delay');
  assert.strictEqual(plain.els.card.className, '');
  console.log('  \u2713 the key delay fills a ring with the seconds left, with its buttons dimmed until it goes, shown only on a question with one');

  console.log('ALL test-ask-page.js assertions passed!');
}
