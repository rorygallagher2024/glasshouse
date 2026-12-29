/**
 * test/test-sideload.js - Packages from anywhere are allowed on the TV's own
 * screen: a question answered with its remote, which no key press, click or
 * Enter of Glasshouse's own can answer (lib/sideload.js, lib/keyguard.js).
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var ask = require('../server/lib/ask');
var keyguard = require('../server/lib/keyguard');
var sideload = require('../server/lib/sideload');
var pointer = require('../server/lib/pointer');
var luna = require('../server/lib/luna');
var controls = require('../server/lib/controls');

console.log('Running test-sideload.js ...');

var launched = null, saved = [], config, tvOn = true, otherCard = false;
ask.init({
  luna: function (uri, params, cb) { launched = params.params; cb({ returnValue: true }); },
  tvApp: function (action, cb) { cb({ ok: true, installed: true }); },
  publish: function (ev) { sideload.onAskEvent(ev); }
});
function setup() {
  config = {};
  saved = [];
  tvOn = true;
  otherCard = false;
  sideload.init({
    config: config, ask: ask,
    writeSettings: function (patch, cb) { saved.push(patch); cb(null); },
    screenOn: function () { return tvOn; },
    otherCard: function () { return otherCard; }
  });
}
// The error it gave, or null.
function request() {
  var got;
  sideload.request('::ffff:192.168.1.50', function (e) { got = e; });
  return got;
}

setup();
assert.strictEqual(sideload.state(), '');
assert.strictEqual(request(), null);
assert.strictEqual(sideload.state(), 'waiting');
assert.deepEqual(saved, [], 'nothing changes until it is allowed');
var q = ask.current(launched.token);
assert.ok(q.message.indexOf('192.168.1.50 ') === 0, 'who asks is named: ' + q.message);
assert.strictEqual(q.options[q.focus].id, 'refuse', 'an OK pressed for something else allows nothing');
assert.ok(q.keyDelay >= 2);
assert.strictEqual(request(), null, 'asked again meanwhile, it is the same question');
assert.strictEqual(ask.current(launched.token).id, q.id);
assert.strictEqual(ask.answer(launched.token, 'allow'), true);
assert.deepEqual(saved, [{ apps: { sideload: true } }]);
assert.strictEqual(config.apps.sideload, true);
assert.strictEqual(sideload.state(), 'allowed');
console.log('  ✓ allowed on the TV, it is switched on and saved');

[['refuse', ''], ['', 'dismissed'], ['', 'timeout']].forEach(function (how) {
  setup();
  request();
  ask.answer(launched.token, how[0], how[1]);
  assert.strictEqual(sideload.state(), how[1] === 'timeout' ? 'unanswered' : 'refused');
  assert.deepEqual(saved, []);
});
setup();
request();
var first = ask.current(launched.token).id;
ask.ask({ id: first, title: 'Pizza?', options: [{ id: 'allow', label: 'Yes' }] });
assert.strictEqual(sideload.state(), 'refused', 'a question in its place ends it');
ask.answer(launched.token, 'allow');
assert.deepEqual(saved, [], 'and an answer to one that took its name allows nothing');
console.log('  ✓ refused, dismissed, left alone or replaced, it stays off');

setup();
tvOn = false;
assert.ok(/Switch the TV on/.test(request()));
tvOn = true;
otherCard = true;
assert.ok(/being asked/.test(request()), 'not over a camera card');
otherCard = false;
ask.ask({ id: 'ha', title: 'Dinner?' });
assert.ok(/being asked/.test(request()), 'nor over another question');
assert.strictEqual(ask.current(launched.token).id, 'ha');
ask.close('ha');
var press = keyguard.start();
assert.ok(/being asked/.test(request()), 'nor while a press is on its way');
press();
press();
assert.strictEqual(keyguard.sending(), false);
assert.strictEqual(request(), null);
ask.close('');
console.log('  ✓ not asked with the TV off, over another card or behind a key press');

assert.strictEqual(ask.parse({ title: 'x', remoteOnly: true }).question.remoteOnly, undefined, 'not for Home Assistant to set');
ask.ask({ id: 'ha', title: 'Dinner?', remoteOnly: true });
press = keyguard.start();
assert.ok(press, 'an ordinary question takes the dashboard\'s OK');
press();
ask.close('ha');

// While the question is up, none of the ways to press a key works.
setup();
pointer.init({
  config: { pointer: { enabled: true } },
  luna: function () { assert.fail('no pointer socket is opened'); }
});
var refusals = 0;
function refused(name) {
  return function (r) {
    assert.ok(r === false || (r && r.returnValue === false) || (r && r.ok === false), name);
    if (++refusals < 5) return;
    assert.strictEqual(sideload.state(), 'waiting', 'the question stands');
    ask.close('');
    assert.strictEqual(sideload.state(), 'refused');
    var after = keyguard.start();
    assert.ok(after, 'and keys work again after it');
    after();
    console.log('  ✓ no key press, click or Enter is sent while it is up');
    console.log('ALL test-sideload.js assertions passed!');
  };
}
assert.strictEqual(request(), null);
luna.call('com.webos.service.networkinput/test/sendKeyCode', { keyCode: 28 }, refused('a key'));
luna.callUrgent('com.webos.service.networkinput/test/sendKeyCode', { keyCode: 28 }, refused('an urgent key'));
luna.callUrgent('com.webos.service.ime/sendEnterKey', {}, refused('Enter'));
controls.injectKey(28, refused('the remote device'));
pointer.send({ click: true }, refused('a click'));
