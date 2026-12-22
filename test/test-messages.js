/**
 * test/test-messages.js - quiet hours for Home Assistant's messages and the
 * list of the last ones (server/lib/messages.js), and /api/messages.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var messages = require('../server/lib/messages');

console.log('Running test-messages.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-messages-' + process.pid);
fs.mkdirSync(dir);
var file = path.join(dir, 'messages.json');
var config, clock, sent, refuse, subs, time;

function Sub(uri, params, app, handlers) {
  this.uri = uri;
  this.handlers = handlers;
  this.running = false;
  subs.push(this);
}
Sub.prototype.start = function () { this.running = true; };
Sub.prototype.stop = function () { this.running = false; };

function init(settings) {
  config = { messages: settings };
  sent = [];
  subs = [];
  refuse = false;
  messages.init({
    config: config, stateDir: dir, ownSource: 'com.webos.app.home', Subscription: Sub,
    now: function () { return time; },
    luna: function (uri, params, cb) { cb(clock && { returnValue: true, localtime: { hour: clock[0], minute: clock[1] } }); },
    control: function (action, value, cb) {
      sent.push(value);
      // The TV reports a message before it answers the call that sent it.
      if (subs.length) subs[0].handlers.message({ message: 'Washing done', sourceId: 'com.webos.app.home' });
      cb(refuse ? { ok: false, error: 'UI is not yet ready' } : { ok: true });
    },
    appTitle: function (id) { return id === 'youtube.leanback.v4' ? 'YouTube' : null; }
  });
}
function send(value) {
  var got = null;
  messages.fromHomeAssistant(value, function (r) { got = r; });
  assert.ok(got, 'answered');
  return got;
}
function list() { return messages.status().items; }

time = Date.UTC(2026, 11, 22, 22, 0);
clock = [22, 0];
init(undefined);
assert.deepEqual(messages.settings(), { quietStart: '', quietEnd: '', tv: false });
assert.ok(send('Washing machine done').ok);
assert.ok(send({ type: 'light', text: ':washer: Dryer done' }).ok);
assert.deepEqual(sent, ['Washing machine done', { type: 'light', text: ':washer: Dryer done' }]);
assert.deepEqual(list().map(function (i) { return i.text; }), ['Dryer done', 'Washing machine done']);
assert.strictEqual(subs.length, 0, 'nothing kept running unless asked for');
console.log('  ✓ shown and listed without quiet hours');

init({ quietStart: '22:30', quietEnd: '07:00' });
messages.clear();
send('Before');
clock = [22, 30];
assert.ok(send('At the start').held);
clock = [3, 0];
assert.ok(send({ type: 'advanced', text: 'At night' }).held);
assert.ok(!send({ type: 'urgent', text: 'Smoke in the kitchen' }).held);
clock = [7, 0];
assert.ok(!send('In the morning').held);
assert.deepEqual(sent, ['Before', { type: 'standard', text: 'Smoke in the kitchen' }, 'In the morning']);
assert.deepEqual(list().map(function (i) { return i.held; }), [false, false, true, true, false]);
clock = null;
assert.ok(!send('No clock').held, 'shown where the TV does not say what time it is');
clock = [3, 0];
config.messages = { quietStart: '22:30', quietEnd: '' };
assert.ok(!send('One time only').held);
console.log('  ✓ held and listed in quiet hours, past midnight too, unless urgent');

refuse = true;
messages.clear();
assert.strictEqual(send('Refused').ok, false);
assert.strictEqual(list().length, 0, 'not listed as shown');
refuse = false;

init({ tv: true });
messages.clear();
assert.strictEqual(subs.length, 1);
assert.ok(subs[0].running && /getToastNotification$/.test(subs[0].uri));
var hear = subs[0].handlers.message;
hear({ subscribed: true, returnValue: true });
send({ type: 'light', text: ':washer: Washing done' });
hear({ message: 'Washing done', sourceId: 'com.webos.app.home' });
assert.deepEqual(list().map(function (i) { return i.kind; }), ['ha'], 'one Home Assistant sent is not listed twice');
hear({ message: 'The TV switches off in a minute.', sourceId: 'com.webos.app.home' });
hear({ message: 'Not available', sourceId: 'youtube.leanback.v4' });
hear({ message: 'Not available', sourceId: 'youtube.leanback.v4' });
hear({ message: 'Not available', sourceId: 'com.webos.other' });
assert.deepEqual(list().map(function (i) { return i.kind + ':' + i.app; }), ['tv:com.webos.other', 'tv:YouTube', 'own:', 'ha:']);
time += 61000;
hear({ message: 'Not available', sourceId: 'youtube.leanback.v4' });
assert.strictEqual(list().length, 5, 'listed again once it is a new one');
config.messages.tv = false;
messages.apply();
assert.strictEqual(subs[0].running, false);
console.log('  ✓ the TV\'s messages listed only when asked for, each once');

for (var i = 0; i < 60; i++) { time += 1000; send('Message ' + i); }
assert.strictEqual(list().length, 50);
messages.stop();
assert.strictEqual(fs.statSync(file).mode & 511, 384, 'readable by its owner alone');
init({});
assert.strictEqual(list()[0].text, 'Message 59');
time = 1000;
send('Clock not set');
assert.strictEqual(list()[0].at, null);
messages.clear();
assert.ok(!fs.existsSync(file) && !list().length);
fs.writeFileSync(file, '[{"text":5},null,{"kind":"ha","text":"Kept","at":1}]');
init({});
assert.deepEqual(list().map(function (i) { return i.text; }), ['Kept']);
console.log('  ✓ the last 50 kept over a restart, and cleared');

assert.strictEqual(messages.validate({ quietStart: '25:00' }).error, 'invalid quietStart');
assert.strictEqual(messages.validate({ hasOwnProperty: 1 }).error, 'unknown setting: hasOwnProperty');
assert.strictEqual(messages.validate(null).error, 'no settings');
config.messages = { quietStart: '22:00', quietEnd: '07:00' };
assert.deepEqual(messages.validate({ tv: true }), { value: { quietStart: '22:00', quietEnd: '07:00', tv: true }, error: null });
console.log('  ✓ settings checked, and one changed without losing the others');

messages.clear();
messages.stop();
fs.rmdirSync(dir);
console.log('test-messages.js passed');
