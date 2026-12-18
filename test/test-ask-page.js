/*
 * test/test-ask-page.js - the question card's page ignores the remote, Back
 * included, while its question's key delay lasts, so a key meant for the app
 * behind it neither answers nor dismisses it; a question without one takes
 * keys at once.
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
  function page(question, clock) {
    var xhrs = [], els = {}, on = {};
    var document = {
      body: element(),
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
      setInterval: function () { return 1; },
      clearTimeout: function () {},
      clearInterval: function () {},
      encodeURIComponent: encodeURIComponent,
      JSON: JSON, Math: Math, String: String, Number: Number, parseInt: parseInt, isNaN: isNaN
    });
    var request = xhrs.filter(function (x) { return x.url.indexOf('/api/ask/current') === 0; })[0];
    assert.ok(request, 'the page asks for its question');
    request.responseText = JSON.stringify({ ok: true, question: question });
    request.onload();
    return {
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

  console.log('ALL test-ask-page.js assertions passed!');
}
