'use strict';

var assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
if (Number(process.versions.node.split('.')[0]) < 16) process.exit(0);

var elements = {}, requests = [], timers = [], streams = [], make = 'bose', now = 0;
function element(id) {
  if (!elements[id]) elements[id] = {
    hidden: true, value: '', selectedOptions: [{textContent: 'Speaker'}],
    classList: {toggle: function () {}}, matches: function () { return false; },
    setAttribute: function () {}, removeAttribute: function () {}, replaceChildren: function () {}
  };
  return elements[id];
}
function start(fn) { timers.push(fn); return fn; }
function stop(fn) { timers = timers.filter(function (timer) { return timer !== fn; }); }
function stream() {
  streams.push(this);
  this.addEventListener = function () {};
  this.close = function () { streams.splice(streams.indexOf(this), 1); };
}
var context = {
  q: element, api: function (url) { return url; }, t: function (key, text) { return text; },
  activeTab: 'audio', Date: {now: function () { return now; }},
  document: {addEventListener: function () {}, getElementById: element},
  window: {addEventListener: function () {}}, EventSource: stream,
  setTimeout: start, clearTimeout: stop, setInterval: start, clearInterval: stop,
  loadAudioVolume: function () {},
  fetch: function (url) {
    if (url === '/api/audio/system') return {json: function () { return {make: make, writable: true, ok: true}; }};
    return new Promise(function (resolve) {
      requests.push({url: url, answer: function (result) {
        resolve({ok: true, json: function () { return result; }});
      }});
    });
  }
};
vm.createContext(context);
function run(code) { return vm.runInContext(code, context); }
['soundsystem', 'soundbar', 'bose', 'sonos'].forEach(function (name) {
  run(fs.readFileSync(path.join(__dirname, '../server/assets/ui/' + name + '.js'), 'utf8'));
});
function toggle(open) {
  element('audio-system').open = open;
  context.soundSystemViewChanged();
}
function answer(url, result) {
  var request = requests.shift();
  assert.strictEqual(request.url, '/api/audio/' + url);
  request.answer(result);
  return new Promise(function (resolve) { setImmediate(resolve); });
}
var bose = {ok: true, writable: true, paired: true, name: 'Sala', host: '192.168.1.5',
  current: {state: 'connected', rows: []}};
context.soundSystemRequest().then(function () {
  assert.strictEqual(timers.length, 0);
  assert.strictEqual(requests.length, 0, 'collapsed panel stays idle');
  toggle(true);
  assert.strictEqual(requests.length, 1);
  assert.strictEqual(element('audio-system-loading').hidden, false);
  assert(element('audio-bose').hidden);
  assert.strictEqual(timers.length, 0);
  return answer('bose?settings=1', bose);
}).then(function () {
  assert(element('audio-system-loading').hidden);
  assert.strictEqual(element('audio-bose-name').textContent, 'Sala');
  assert.strictEqual(timers.length, 1);
  toggle(false);
  assert.strictEqual(timers.length, 0);
  toggle(true);
  assert.strictEqual(requests.length, 0, 'a fresh preview needs no duplicate read');
  toggle(false);
  now = 6000;
  toggle(true);
  assert.strictEqual(element('audio-bose-name').textContent, 'Sala');
  toggle(false);
  return answer('bose?settings=live', {ok: true, writable: true, paired: true, name: bose.name,
    host: bose.host, current: {state: 'connected', rows: []}});
}).then(function () {
  assert.strictEqual(timers.length, 0, 'a late reply cannot restart polling');
  make = 'sonos';
  return context.soundSystemRequest(make);
}).then(function () {
  assert.strictEqual(run('boseData'), null);
  assert.strictEqual(requests.length, 0);
  toggle(true);
  return answer('sonos', {ok: true, id: 'one', writable: true});
}).then(function () {
  assert.strictEqual(timers.length, 1);
  assert.strictEqual(requests.length, 0);
  toggle(false);
  make = 'lg';
  return context.soundSystemRequest(make);
}).then(function () {
  assert.strictEqual(timers.length, 0);
  assert.strictEqual(streams.length, 0);
  assert.strictEqual(requests.length, 0);
  toggle(true);
  return answer('soundbar', {ok: true, writable: true, id: 'lg', host: '192.168.1.7',
    device: {id: 'lg', host: '192.168.1.7', name: 'Kitchen', rows: []}});
}).then(function () {
  assert.strictEqual(streams.length, 1);
  assert.strictEqual(element('audio-bar-name').textContent, 'Kitchen');
  toggle(true);
  assert.strictEqual(streams.length, 1);
  assert.strictEqual(element('audio-bar-status').textContent, '');
  context.activeTab = 'home';
  context.soundSystemViewChanged();
  assert.strictEqual(streams.length, 0);
  assert.strictEqual(run('soundbarDevice'), null);
  context.activeTab = 'audio';
  make = 'none';
  return context.soundSystemRequest();
}).then(function () {
  assert.strictEqual(requests.length, 0);
  assert.strictEqual(timers.length, 0);
  assert(element('audio-system-loading').hidden);
  console.log('test-soundbar-preload.js passed');
}).catch(function (err) { console.error(err); process.exitCode = 1; });
