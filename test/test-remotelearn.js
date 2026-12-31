var assert = require('assert');
var clock = require('./fake-clock');
var learn = require('../server/lib/remotelearn');
var keys = require('../server/lib/remotekeys').KEYS;

clock.install();
var firmware = '05.50.70', webos = '11.2.0', model = 'LGE MR24N', log = '', saved, onHid, onNative;
var opts = {
  stateDir: '/unused', keys: keys, changed: function () {},
  read: function () { return saved; },
  write: function (file, value) { saved = JSON.stringify(value); },
  name: function () { return model; },
  firmware: function () { return firmware; },
  about: function () { return { model: 'OLED65C45LA', webos: webos, country: 'de', address: 'private' }; },
  observeHid: function (fn) { onHid = fn; },
  observeNative: function (fn) { onNative = fn; },
  stbAvailable: function () { return true; },
  evdevKey: function (code) { if (code === 1021) return 'stb'; },
  stat: function () { return { size: log.length, ino: 1 }; },
  readLines: function (file, from) { return { text: log.slice(from), end: log.length, ino: '1' }; }
};
var remote = learn.create(opts);
function radio(code, key) { onHid({ model: model, code: code, key: key }); }
function click(name) { log += 'lginput2 NL_BUTTON_CLICK {"button_type":"KEY_' + name + '","remote_type":"' + model + '"}\n'; }
var steps = [];
function expectPress(place, press, check, extra) {
  steps.push(function () {
    remote.listen(place, function (answer) {
      if (answer.confirm) {
        assert.ok(!remote.view() || remote.view().positions[place] !== answer.confirm, 'nothing moves before the yes');
        answer = remote.edit({ op: 'place', place: place, key: answer.confirm });
      }
      check(answer); next();
    }, extra);
    if (press) press();
  });
}
function next() {
  var step = steps.shift();
  if (step) step();
  else console.log('test-remotelearn.js passed');
}

expectPress(undefined, function () { click('VOICE'); }, function (r) {
  assert.strictEqual(r.key, 'ai', 'webOS 11 names the voice button AI');
  webos = '10.3.1';
});
expectPress(undefined, function () { click('VOICE'); }, function (r) { assert.strictEqual(r.key, 'voice'); });
steps.push(function () {
  var before = webos;
  webos = '11.2.0';
  opts.nativeFilter = function () { return true; };
  remote.listen(undefined, function (r) {
    assert.strictEqual(r.key, 'voice', 'with the native key filter the microphone is itself on webOS 11');
    delete opts.nativeFilter;
    webos = before;
    next();
  });
  click('VOICE');
});
expectPress(undefined, function () { onNative(207); }, function (r) { assert.strictEqual(r.title, 'Play'); });
expectPress(undefined, function () { onNative(412); }, function (r) { assert.strictEqual(r.title, 'Back', 'the Back code of an LG remote'); });
expectPress(undefined, function () { radio(130); }, function (r) {
  assert.ok(r.ok && r.unknown && !r.key);
  assert.strictEqual(saved, undefined);
});
expectPress(undefined, function () { radio(49, 'disneyplus'); }, function (r) { assert.strictEqual(r.key, 'disneyplus'); });
expectPress('disneyplus', function () { radio(130); click('NUM_5'); onNative(6); }, function (r) {
  assert.deepEqual(r, { ok: true, number: true });
  assert.strictEqual(saved, undefined);
});
expectPress('settings', function () { radio(131); onNative(139); click('INPUT'); }, function (r) {
  assert.deepEqual(r.layout.positions, { settings: 'input' });
  assert.deepEqual(remote.backup().radio, {});
});
expectPress('input', function () { click('SETTINGS'); }, function (r) {
  assert.deepEqual(r.layout.positions, { settings: 'input', input: 'settings' });
});
expectPress('ok', function () { onNative(207); }, function (r) { assert.strictEqual(r.layout.positions.ok, 'play'); });
expectPress('num3', function () { click('HOME'); }, function (r) {
  assert.strictEqual(r.layout.positions.num3, 'home');
  assert.ok(remote.edit({ op: 'reset', place: 'num3' }).ok);
  assert.ok(remote.edit({ op: 'reset', place: 'ok' }).ok);
});
expectPress('ok', function () { radio(130); }, function (r) { assert.strictEqual(r.error, 'place'); });
expectPress('alexa', function () { onHid({ model: model, code: 130, brief: true }); }, function (r) {
  assert.strictEqual(r.unknown, true);
  assert.deepEqual(remote.backup().radio, {});
});
expectPress('alexa', function () { remote.edit({ op: 'rename', place: 'alexa', label: 'Old name' }); radio(130); }, function (r) {
  assert.strictEqual(r.ok, true);
  assert.strictEqual(remote.view().labels.alexa, undefined, 'the name of the button before is dropped');
  assert.deepEqual(remote.radio().radio, { alexa: 130 });
  assert.ok(remote.edit({ op: 'rename', place: 'alexa', label: '  My shortcut  ' }).ok);
  remote = learn.create(opts);
  var copy = remote.edit({ op: 'copy' }).copy;
  assert.deepEqual(Object.keys(copy.tv), ['model', 'webos', 'country']);
  assert.strictEqual(copy.remote.labels.alexa, 'My shortcut');
  model = 'LGE MR25GA';
  assert.strictEqual(remote.radio(), null);
  model = 'LGE MR24N';
  firmware = '05.50.71';
  assert.strictEqual(remote.radio(), null);
  assert.deepEqual(remote.view().positions, { settings: 'input', input: 'settings' });
  assert.ok(remote.edit({ op: 'reset', place: 'settings' }).ok);
  assert.deepEqual(remote.view().positions, {});
  assert.ok(remote.edit({ op: 'reset' }).ok);
  assert.strictEqual(remote.backup(), null);
});
function expectExtra(press, check) { expectPress(undefined, press, check, true); }
expectExtra(function () { click('STB_POWER'); radio(131); }, function (r) {
  assert.strictEqual(r.key, 'stb');
  assert.strictEqual(remote.backup(), null, 'a native key must not get a second action');
});
expectExtra(function () { opts.stbAvailable = function () { return false; }; onNative(1021); radio(131); }, function (r) {
  assert.strictEqual(r.unsupported, true, 'set-top box already configured');
  assert.strictEqual(remote.backup(), null);
});
expectPress('stb', function () { radio(131); }, function (r) {
  assert.strictEqual(r.error, 'place', 'a raw shortcut cannot bypass the profile check');
  assert.strictEqual(remote.backup(), null);
});
expectExtra(function () { click('UNLISTED'); radio(132); }, function (r) {
  assert.strictEqual(r.unsupported, true);
  assert.strictEqual(remote.backup(), null);
});
function onlyNumber(r) { assert.deepEqual(r, { ok: true, number: true }); }
expectExtra(function () { radio(130); click('NUMERIC_5'); }, onlyNumber);
expectExtra(function () { radio(130); onNative(512); }, onlyNumber);
expectExtra(function () { radio(49, 'disneyplus'); }, function (r) {
  assert.strictEqual(r.key, 'disneyplus');
  assert.strictEqual(remote.backup(), null);
});
[130, 131, 132, 133].forEach(function (code, index) {
  expectExtra(function () { radio(code); }, function (r) {
    assert.strictEqual(r.key, 'custom' + (index + 1));
    assert.strictEqual(remote.radio().radio[r.key], code);
  });
});
expectExtra(function () { radio(134); }, function (r) { assert.deepEqual(r, { ok: false, error: 'full' }); });
expectExtra(function () { radio(131, 'custom2'); }, function (r) {
  assert.strictEqual(r.key, 'custom2');
  assert.strictEqual(r.layout, undefined, 'an already learned code does not consume another slot');
  assert.ok(remote.edit({ op: 'rename', place: 'custom2', label: 'My extra key' }).ok);
  remote = learn.create(opts);
  assert.strictEqual(remote.view().labels.custom2, 'My extra key');
  assert.ok(remote.edit({ op: 'reset', place: 'custom2' }).ok);
  assert.strictEqual(remote.view().labels.custom2, undefined);
});
steps.push(function () {
  var removed = [];
  opts.clearExtras = function (ids) { removed = removed.concat(ids); };
  opts.radioName = function () { return null; };
  assert.strictEqual(remote.canLearnExtra(), false);
  remote.listen(undefined, function (answer) { assert.strictEqual(answer.error, 'unavailable'); }, true);
  opts.radioName = function () { return model; };
  model = 'LGE MR25GA';
  assert.strictEqual(remote.edit({ op: 'rename', place: 'home', label: 'House' }).error, 'remote');
  model = 'LGE MR24N';
  firmware = '05.50.72';
  assert.ok(remote.edit({ op: 'rename', place: 'home', label: 'House' }).ok);
  assert.deepEqual(removed, []);
  remote = learn.create(opts);
  assert.strictEqual(remote.radio(), null);
  assert.ok(remote.view().pending.indexOf('custom1') !== -1);
  next();
});
expectExtra(function () { radio(130); }, function (r) {
  assert.strictEqual(r.key, 'custom1');
  assert.deepEqual(remote.radio().radio, { custom1: 130 });
});
var start;
expectExtra(function () { radio(134); }, function (r) {
  assert.strictEqual(r.key, 'custom2');
  assert.strictEqual(remote.radio().radio.custom2, 134);
  var cancel = remote.listen('alexa', function () { assert.fail('cancelled request replied'); });
  remote.listen(undefined, function (answer) { assert.strictEqual(answer.error, 'busy'); });
  radio(131);
  cancel();
  assert.strictEqual(onHid, null);
  assert.strictEqual(onNative, null);
  start = Date.now();
});
expectPress(undefined, null, function (r) {
  assert.deepEqual(r, { ok: true });
  assert.strictEqual(Date.now() - start, 20000);
  assert.strictEqual(onHid, null);
  assert.strictEqual(onNative, null);
});
next();
