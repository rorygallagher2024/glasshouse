/**
 * test/test-levelbar.js - what the level bar of a Brightness key shows: the
 * panel's level from a subscription to the settings service's backlight, a
 * read of the settings service while that has not answered, the style kept
 * for two seconds, and the part of the key filter that opens the bar
 *
 * Strict ES5: runs on node 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var vm = require('vm');
var levelBar = require('../server/lib/levelbar');
var voiceCard = require('../server/lib/voicecard');

console.log('Running test-levelbar.js ...');

var reads = 0;
var panel = 40;
var style = 'lg';
var styleReads = 0;
var subs = [];

function FakeSub(uri, payload, appId, handlers) {
  this.uri = uri; this.payload = payload; this.handlers = handlers; this.running = false;
  subs.push(this);
}
FakeSub.prototype.start = function () { this.running = true; };
FakeSub.prototype.stop = function () { this.running = false; };

function luna(uri, payload, cb) {
  assert.strictEqual(uri, 'com.webos.service.settings/getSystemSettings');
  assert.deepEqual(payload, { category: 'picture', keys: ['backlight'] });
  reads++;
  process.nextTick(function () { cb({ returnValue: true, settings: { backlight: String(panel) } }); });
}

function start() {
  reads = 0; styleReads = 0; subs = [];
  levelBar.init({ luna: luna, subscription: FakeSub, idleMs: 40, readStyle: function () { styleReads++; return style; } });
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function next() {
  var s = steps.shift();
  if (!s) { console.log('test-levelbar.js passed'); return process.exit(0); }
  s.fn(function () { console.log('  ✓ ' + s.name); next(); });
}

step('with no luna to ask, the answer is that there is none', function (done) {
  levelBar.init({});
  levelBar.getBrightness(function (r) {
    assert.deepEqual(r, { ok: false });
    done();
  });
});

step('the first ask reads the settings service and starts a subscription to the backlight', function (done) {
  start();
  levelBar.getBrightness(function (r) {
    assert.deepEqual(r, { ok: true, level: 40, style: 'lg' });
    assert.strictEqual(reads, 1);
    assert.strictEqual(subs.length, 1);
    assert.strictEqual(subs[0].uri, 'com.webos.settingsservice/getSystemSettings');
    assert.deepEqual(subs[0].payload, { category: 'picture', keys: ['backlight'], subscribe: true });
    assert.ok(subs[0].running);
    done();
  });
});

step('once the subscription has answered, the level is its and no further read is made', function (done) {
  subs[0].handlers.message({ returnValue: true, subscribed: true, settings: { backlight: '55' } });
  levelBar.getBrightness(function (r) {
    assert.deepEqual(r, { ok: true, level: 55, style: 'lg' });
    assert.strictEqual(reads, 1);
    subs[0].handlers.message({ returnValue: true, settings: { backlight: '30' } });
    levelBar.getBrightness(function (r2) {
      assert.strictEqual(r2.level, 30, 'and it follows each change it is sent');
      assert.strictEqual(reads, 1);
      done();
    });
  });
});

step('an answer with no level, or a refusal, is not kept', function (done) {
  subs[0].handlers.message({ returnValue: false, errorText: 'Access denied' });
  levelBar.getBrightness(function (r) {
    assert.strictEqual(r.level, 40, 'the ask goes to the settings service again');
    assert.strictEqual(reads, 2);
    done();
  });
});

step('the style is read at most every two seconds, and again once it has changed', function (done) {
  start();
  levelBar.getBrightness(function () {
    levelBar.getBrightness(function () {
      assert.strictEqual(styleReads, 1, 'two asks, one read of the style');
      style = 'horizontal';
      levelBar.getBrightness(function (r) {
        assert.strictEqual(r.style, 'lg', 'the style kept is used for two seconds');
        levelBar.forgetStyle();
        levelBar.getBrightness(function (r2) {
          assert.strictEqual(r2.style, 'horizontal', 'a change of style is seen at once');
          setTimeout(function () {
            levelBar.getBrightness(function (r3) {
              assert.strictEqual(r3.style, 'horizontal');
              assert.ok(styleReads >= 2);
              style = 'lg';
              done();
            });
          }, 2500);
        });
      });
    });
  });
});

step('a closed subscription is not trusted, and with no asks for a while it is stopped and started again by the next', function (done) {
  start();
  levelBar.getBrightness(function () {
    subs[0].handlers.message({ returnValue: true, settings: { backlight: '70' } });
    subs[0].handlers.close();
    levelBar.getBrightness(function (r) {
      assert.strictEqual(r.level, 40, 'after it closes the ask is made of the settings service');
      assert.strictEqual(reads, 2);
      setTimeout(function () {
        assert.strictEqual(subs[0].running, false, 'stopped when no one has asked for a while');
        levelBar.getBrightness(function () {
          assert.strictEqual(subs.length, 2, 'the next ask starts another');
          assert.ok(subs[1].running);
          levelBar.stop();
          assert.strictEqual(subs[1].running, false, 'stop() ends it');
          done();
        });
      }, 100);
    });
  });
});

step('only the four styles are valid', function (done) {
  assert.ok(levelBar.isStyle('lg'));
  assert.ok(levelBar.isStyle('horizontal'));
  assert.ok(levelBar.isStyle('vertical'));
  assert.ok(levelBar.isStyle('none'));
  assert.ok(!levelBar.isStyle('diagonal'));
  assert.ok(!levelBar.isStyle(undefined));
  assert.deepEqual(levelBar.STYLES, ['lg', 'horizontal', 'vertical', 'none']);
  done();
});

step('the filter opens the bar\'s app once for each press, with the level and the style, and only where it is wanted', function (done) {
  var launched = [];
  var sandbox = { applicationManager: { launch: function (id, params) { launched.push({ id: id, params: JSON.parse(params) }); } } };
  // The two values it reads from the configd value, as the filter's own read places them.
  var value = { osd: true, osdStyle: 'horizontal' };
  var code = 'var value = ' + JSON.stringify(value) + ';\n' + levelBar.filterShow('com.example.bar') + '\n' +
    levelBar.filterConfig() + '\n' +
    'glasshouseBrightnessShow(60, 1); glasshouseBrightnessShow(70, 1); glasshouseBrightnessShow(80, 2);';
  vm.runInNewContext(code, sandbox);
  assert.deepEqual(launched.map(function (l) { return l.params.level; }), [60, 80], 'once for each press');
  assert.strictEqual(launched[0].id, 'com.example.bar');
  assert.deepEqual(launched[0].params, { glasshouse: 'osd', kind: 'brightness', level: 60, style: 'horizontal' });
  launched.length = 0;
  vm.runInNewContext('var value = {};\n' + levelBar.filterShow('com.example.bar') + '\n' + levelBar.filterConfig() + '\nglasshouseBrightnessShow(60, 1);', sandbox);
  assert.deepEqual(launched, [], 'nothing opens with no Brightness key set');
  launched.length = 0;
  vm.runInNewContext('var value = { osd: true, osdStyle: "diagonal" };\n' + levelBar.filterShow('com.example.bar') + '\n' + levelBar.filterConfig() + '\nglasshouseBrightnessShow(60, 1);', sandbox);
  assert.strictEqual(launched[0].params.style, 'lg', 'an unknown style is the LG-style one');
  launched.length = 0;
  vm.runInNewContext('var value = { osd: true, osdStyle: "vertical" };\n' + levelBar.filterShow('com.example.bar') + '\n' + levelBar.filterConfig() + '\nglasshouseBrightnessShow(60, 1);', sandbox);
  assert.strictEqual(launched[0].params.style, 'vertical', 'the upright pill is passed on');
  done();
});

step('the compositor\'s bar is only on the compositor while a Brightness key is set, in every style, and is taken off when none is', function (done) {
  var made = 0, destroyed = 0, launched = [];
  function bar() { made++; return { show: function () { return true; }, hide: function () {}, destroy: function () { destroyed++; }, volumeBar: null }; }
  var volumeBar = { restartClosingTimer: function () {}, closeView: function () {} };
  var view = { children: [volumeBar] };
  view.parent = { children: [view] };
  var sandbox = vm.createContext({
    console: console,
    applicationManager: { launch: function (id, params) { launched.push(JSON.parse(params).level); } },
    views: { starfishVolume: view },
    Qt: { createQmlObject: bar }
  });
  var setup = levelBar.filterShow('com.example.bar');
  var config = function (value) { return 'var value = ' + JSON.stringify(value) + ';\n' + levelBar.filterConfig(); };
  vm.runInContext(setup, sandbox);
  vm.runInContext(config({}), sandbox);
  assert.strictEqual(made, 0, 'nothing is made with no Brightness key set');
  vm.runInContext(config({ osd: true }), sandbox);
  assert.strictEqual(made, 1, 'made with a key set');
  vm.runInContext(config({ osd: true, osdStyle: 'horizontal' }), sandbox);
  vm.runInContext(config({ osd: true, osdStyle: 'vertical' }), sandbox);
  assert.strictEqual(made, 1, 'and only once, whatever the style: it draws them all');
  assert.strictEqual(destroyed, 0);
  vm.runInContext(config({}), sandbox);
  assert.strictEqual(destroyed, 1, 'taken off the compositor when the keys are cleared');
  vm.runInContext(config({ osd: true }), sandbox);
  assert.strictEqual(made, 2, 'made again when a key is set again');
  // A volume view without LG's volume bar still holds the bar: LG's pictures are left to the item, which draws the layout itself.
  made = 0; destroyed = 0; launched.length = 0;
  var other = { children: [{ children: [] }] };
  other.parent = { children: [other] };
  var sandbox2 = vm.createContext({
    console: console,
    applicationManager: { launch: function (id, params) { launched.push(JSON.parse(params).level); } },
    views: { starfishVolume: other },
    Qt: { createQmlObject: bar }
  });
  vm.runInContext(setup + '\n' + config({ osd: true }) + '\nglasshouseBrightnessShow(40, 1);', sandbox2);
  assert.strictEqual(made, 1);
  assert.deepEqual(launched, [], 'no app opens');
  // Where the QML cannot be made the app opens, once for each press, and the failure is not tried again.
  made = 0; launched.length = 0;
  var tried = 0;
  var sandbox3 = vm.createContext({
    console: { warn: function () {}, log: console.log },
    applicationManager: { launch: function (id, params) { launched.push(JSON.parse(params).level); } },
    views: { starfishVolume: view },
    Qt: { createQmlObject: function () { tried++; throw new Error('Cannot load library'); } }
  });
  vm.runInContext(setup + '\n' + config({ osd: true }) + '\nglasshouseBrightnessShow(40, 1); glasshouseBrightnessShow(50, 2);', sandbox3);
  assert.strictEqual(tried, 1, 'tried once');
  assert.deepEqual(launched, [40, 50], 'the app opens');
  done();
});

step('the QML draws the four looks and waits for every one of LG\'s pictures', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  ['trackImage', 'fillImage', 'capTop', 'capBottom', 'arrowUp', 'arrowDown'].forEach(function (id) {
    assert.ok(new RegExp(id + '\\.status === Image\\.Ready').test(qml), id + ' is checked');
  });
  assert.ok(/property bool nativeLook: ready && volumeBar !== null/.test(qml), 'LG\'s pictures need LG\'s volume bar too');
  assert.ok(/style === "horizontal" \? "h" : style === "vertical" \? "v" : style === "dial" \? "dial" : style === "slim" \? "slim" : style === "glass" \? "glass" : \(nativeLook \? "lg" : "lgdrawn"\)/.test(qml), 'the look is chosen by the style and by what loaded');
  assert.ok(/function show\(value, style, which, max, isMuted\)/.test(qml));
  assert.ok(/function giveWay\(done\)[\s\S]*?hold\.restart\(\)/.test(qml), 'giveWay keeps hold as a backstop if opened never arrives');
  assert.ok(!/\n\s*Image \{[^}]*visible: bar\.mode === "lgdrawn"/.test(qml), 'the drawn look uses no picture');
  done();
});

step('the bar is drawn once for each level and no app is opened', function (done) {
  var launched = [], made = [], shown = [], destroyed = 0, ready = true;
  var old = { objectName: levelBar.COMPOSITOR_BAR, destroy: function () { destroyed++; } };
  var volumeBar = { restartClosingTimer: function () {}, closeView: function () {} };
  var volumeMute = { moveDirection: 'down', closeView: function () {} };
  var volumeView = { children: [{ children: [volumeMute] }, volumeBar] };
  var host = { children: [volumeView, old] };
  volumeView.parent = host;
  var sandbox = {
    console: console,
    applicationManager: { launch: function (id, params) { launched.push(JSON.parse(params).level); } },
    views: { starfishVolume: volumeView },
    Qt: { createQmlObject: function (qml, parent, name) {
      made.push({ qml: qml, parent: parent, name: name });
      return made[made.length - 1].bar = { show: function (level, style) { shown.push([level, style]); return ready; }, hide: function () {} };
    } }
  };
  var code = 'var value = { osd: true };\n' + levelBar.filterShow('com.example.bar') + '\n' + levelBar.filterConfig() + '\n' +
    'glasshouseBrightnessShow(60, 1); glasshouseBrightnessShow(70, 1); glasshouseBrightnessShow(80, 2);';
  vm.runInNewContext(code, sandbox);
  assert.strictEqual(made.length, 1, 'made once, ahead of the first press');
  assert.strictEqual(made[0].parent, host, 'beside the volume view');
  assert.strictEqual(destroyed, 1, 'one left by an earlier copy of the filter is taken off');
  assert.ok(/objectName: "glasshouseBrightnessBar"/.test(made[0].qml));
  assert.strictEqual(made[0].bar.volumeBar, volumeBar, 'told LG\'s volume bar, to close it early');
  assert.strictEqual(made[0].bar.volumeMute, volumeMute, 'and LG\'s mute icon, found under the positioner');
  assert.deepEqual(shown, [[60, 'lg'], [70, 'lg'], [80, 'lg']], 'every level, not once for each press, with the style');
  assert.deepEqual(launched, [], 'no app opened');
  // The pill styles go to the same item.
  shown.length = 0;
  vm.runInNewContext(code.replace('{ osd: true }', '{ osd: true, osdStyle: "vertical" }'), sandbox);
  assert.deepEqual(shown.map(function (x) { return x[1]; }), ['vertical', 'vertical', 'vertical']);
  assert.deepEqual(launched, []);
  // An item that cannot show the level leaves it to the app.
  ready = false; made.length = 0; shown.length = 0;
  vm.runInNewContext(code, sandbox);
  assert.deepEqual(launched, [60, 80], 'the app, once for each press');
  done();
});

step('a slow speaker write preserves one reversal without queuing a hold', function (done) {
  function run(levels, expected) {
    var seen = [], pending = [];
    levelBar.init({ luna: function (uri, payload, cb) {
      assert.strictEqual(pending.length, 0);
      seen.push(payload.configs[levelBar.SPEAKER_KEY].level);
      pending.push(cb);
    } });
    levels.forEach(function (v) { levelBar.setSpeakerVolume.apply(null, v); });
    while (pending.length) pending.shift()({ returnValue: true });
    assert.deepEqual(seen, expected);
  }
  run([[11], [10], [11]], [11, 10, 11]);
  run([[11], [11.5], [12], [11.5], [11]], [11, 12, 11]);
  run([[11], [10], [11], [12], [11]], [11, 12, 11]);
  run([[11], [10], [11], [-1]], [11, -1]);
  run([[11], [10], [11], [9, null, true]], [11, 9]);
  run([[11], [10], [11], [8, null, false, true]], [11, 8]);
  levelBar.init({});
  done();
});

step('a speaker level is written to configd one at a time, only the latest waiting, and a non-number is refused', function (done) {
  var writes = [], answers = [];
  levelBar.init({ luna: function (uri, payload, cb) {
    assert.strictEqual(uri, 'com.webos.service.config/setConfigs');
    writes.push(payload.configs[levelBar.SPEAKER_KEY]);
    answers.push(cb);
  } });
  var results = [];
  levelBar.setSpeakerVolume('28', function (r) { results.push(r.ok); });
  levelBar.setSpeakerVolume(29.4, function (r) { results.push(r.ok); });
  levelBar.setSpeakerVolume('150', function (r) { results.push(r.ok); });
  levelBar.setSpeakerVolume('loud', function (r) { results.push(r.ok); });
  assert.deepEqual(results, [true, true, true, false]);
  assert.strictEqual(writes.length, 1, 'one write at a time');
  assert.strictEqual(writes[0].level, 28);
  assert.strictEqual(typeof writes[0].at, 'number');
  answers[0]({ returnValue: true });
  assert.strictEqual(writes.length, 2, 'the latest level follows once the first is answered');
  assert.strictEqual(writes[1].level, 100, '29 was passed over, 150 is held to 100');
  answers[1]({ returnValue: true });
  assert.strictEqual(writes.length, 2, 'nothing more waits');
  assert.ok(!('muted' in writes[1]), 'nothing is said of mute while there is sound');
  levelBar.setSpeakerVolume(-5, null, true);
  assert.strictEqual(writes[2].level, -1, 'below 0 clears it');
  assert.ok(!('muted' in writes[2]), 'mute and all');
  answers[2]({ returnValue: true });
  levelBar.setSpeakerVolume(20.5, null, true);
  assert.deepEqual([writes[3].level, writes[3].muted], [20.5, true], 'a muted speaker keeps its half step');
  answers[3]({ returnValue: true });
  levelBar.setSpeakerVolume(21, null, false, true);
  assert.deepEqual([writes[4].level, writes[4].at], [21, 0], 'one for the next key is written as long ago, so it is not drawn');
  answers[4]({ returnValue: true });
  levelBar.setSpeakerVolume(22);
  assert.ok(writes[5].at > 0, 'and the next is drawn');
  answers[5]({ returnValue: true });
  levelBar.init({});
  levelBar.setSpeakerVolume(10, function (r) { assert.strictEqual(r.ok, false, 'no luna, no write'); done(); });
});

step('switched on, the filter draws a speaker level written just now, keeps an old one without drawing it, and makes the bar with no Brightness key set', function (done) {
  var shown = [], made = 0, subscribed = [];
  var volumeBar = { restartClosingTimer: function () {}, closeView: function () {} };
  var volumeView = { children: [volumeBar] };
  volumeView.parent = { children: [volumeView] };
  var sandbox = vm.createContext({
    console: console,
    JSON: JSON,
    Date: Date,
    applicationManager: { launch: function () { throw new Error('no app for a speaker level'); } },
    lunaCall: { subscribe: function (service, method, params, fn) { subscribed.push(JSON.parse(params).configNames); } },
    views: { starfishVolume: volumeView },
    Qt: { createQmlObject: function () { made++; return { show: function (level, style, which) { shown.push([level, style, which]); return true; } }; } }
  });
  var key = levelBar.SPEAKER_KEY;
  var payload = function (level, at) { var c = {}; c[key] = { level: level, at: at }; return JSON.stringify({ configs: c }); };
  vm.runInContext(levelBar.filterShow('com.example.bar') + '\nvar value = { speakerBar: true };\n' + levelBar.filterConfig() + '\nfunction init() {\n' + levelBar.filterInit() + '\n}\ninit();', sandbox);
  assert.deepEqual(subscribed, [[key], [levelBar.HDR_KEY]], 'init subscribes to the speaker level, and to HDR for dimming');
  assert.strictEqual(made, 0, 'nothing made before a level arrives');
  sandbox.p = payload(30, Date.now() - levelBar.SPEAKER_FRESH_MS - 1000);
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.strictEqual(made, 1, 'the bar is made for a speaker level');
  assert.deepEqual(shown, [], 'an old level is kept, not drawn');
  assert.strictEqual(vm.runInContext('glasshouseOsdBar.speakerLevel', sandbox), 30);
  assert.strictEqual(vm.runInContext('glasshouseOsdBar.volumeBar', sandbox), volumeBar, 'told LG\'s volume bar, whose exterior says the sound goes out over ARC');
  sandbox.p = payload(28.5, Date.now());
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.deepEqual(shown, [[28.5, 'lg', 'volume']], 'a level written just now is drawn as a volume');
  vm.runInContext('var value = { speakerBar: true };\n' + levelBar.filterConfig(), sandbox);
  assert.strictEqual(vm.runInContext('glasshouseOsdBar', sandbox) !== null, true, 'clearing the keys keeps the bar while a speaker level is known');
  var before = shown.length;
  vm.runInContext('glasshouseSpeakerChanged("not json"); glasshouseSpeakerChanged({ configs: {} });', sandbox);
  assert.strictEqual(shown.length, before, 'a bad payload draws nothing');
  done();
});

step('a muted speaker is drawn as muted, also as LG\'s volume bar opens, until its level comes without', function (done) {
  var shown = [], volumeView = { children: [] };
  volumeView.parent = { children: [volumeView] };
  var sandbox = vm.createContext({
    console: console, JSON: JSON, Date: Date,
    lunaCall: { subscribe: function () {} },
    views: { starfishVolume: volumeView },
    Qt: { createQmlObject: function () { return { show: function (level, style, which, max, muted) { shown.push([level, which, muted]); return true; } }; } }
  });
  var say = function (value) {
    var c = {};
    value.at = Date.now();
    c[levelBar.SPEAKER_KEY] = value;
    sandbox.p = JSON.stringify({ configs: c });
    vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
    return vm.runInContext('glasshouseOsdBar.speakerMuted', sandbox);
  };
  vm.runInContext(levelBar.filterShow('com.example.bar') + '\nvar value = { speakerBar: true };\n' + levelBar.filterConfig(), sandbox);
  assert.strictEqual(say({ level: 20, muted: true }), true);
  assert.strictEqual(say({ level: 20 }), false);
  assert.deepEqual(shown, [[20, 'volume', true], [20, 'volume', false]]);
  say({ level: 20, muted: true });
  assert.strictEqual(say({ level: -1 }), false, 'cleared, it is forgotten');
  done();
});

step('switched off or cleared, the filter forgets the level and gives LG\'s bar back; a level read before the switch is used once it is on', function (done) {
  var made = [];
  var volumeBar = { restartClosingTimer: function () {}, closeView: function () {} };
  var volumeView = { children: [volumeBar] };
  volumeView.parent = { children: [volumeView] };
  var sandbox = vm.createContext({
    console: { warn: function () {}, log: console.log }, JSON: JSON, Date: Date,
    applicationManager: { launch: function () {} },
    lunaCall: { subscribe: function () {} },
    views: { starfishVolume: volumeView },
    Qt: { createQmlObject: function () {
      var bar = { hidden: 0, destroyed: 0, speakerLevel: -1, show: function () { return true; },
        hideLg: function (h) { if (!h) bar.hidden++; }, destroy: function () { bar.destroyed++; } };
      made.push(bar);
      return bar;
    } }
  });
  var key = levelBar.SPEAKER_KEY;
  var payload = function (level, at) { var c = {}; c[key] = { level: level, at: at }; return JSON.stringify({ configs: c }); };
  var config = function (value) { return 'var value = ' + JSON.stringify(value) + ';\n' + levelBar.filterConfig(); };
  vm.runInContext(levelBar.filterShow('com.example.bar'), sandbox);
  sandbox.p = payload(30, Date.now());
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.strictEqual(made.length, 0, 'switched off (or not yet told), a level makes nothing');
  vm.runInContext(config({ speakerBar: true }), sandbox);
  assert.strictEqual(made.length, 1, 'the level read before the switch is used once it is on');
  assert.strictEqual(made[0].speakerLevel, 30);
  sandbox.p = payload(-1, Date.now());
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.strictEqual(made[0].speakerLevel, -1, 'a cleared level (sound no longer over ARC) gives LG\'s bar back');
  assert.strictEqual(vm.runInContext('glasshouseSpeakerLevel', sandbox), -1);
  sandbox.p = payload(31, Date.now());
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  vm.runInContext(config({}), sandbox);
  assert.strictEqual(made[0].speakerLevel, -1, 'switched off, the level is forgotten');
  assert.strictEqual(made[0].hidden, 1, 'and LG\'s bar is given its size back before this one is taken off');
  assert.strictEqual(made[0].destroyed, 1);
  done();
});

step('over ARC the bar takes the place of LG\'s volume bar, and gives way to it otherwise', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  assert.ok(/property bool speakerOwns: speakerLevel >= 0 && volumeBar !== null && volumeBar\.exterior === true/.test(qml));
  assert.ok(/onOpening: \{ bar\.lgOpen = true; bar\.lgVolume\(false\); \} onOpened: bar\.lgVolume\(true\)/.test(qml), 'LG\'s volume bar goes through lgVolume');
  assert.ok(/onClosed: \{ bar\.lgOpen = false; bar\.hideLg\(false\); bar\.endTv\(\); \}/.test(qml), 'LG\'s bar gets its content back as it closes, and the TV\'s own volume look goes with it');
  var flat = qml.replace(/\n/g, ' ');
  assert.ok(/if \(!done\) \{ hideLg\(true\); show\(speakerLevel, speakerStyle, "volume", 100, speakerMuted\); \}/.test(flat), 'as LG\'s opens, its content is hidden and this one drawn');
  assert.ok(!/volumeBar\.closeView\(\); \}\s*'?,?\s*'?\s*else show\(speakerLevel/.test(flat), 'LG\'s bar is no longer closed against its own reopening');
  assert.ok(/if \(which === "volume" && speakerOwns && lgOpen\) hideLg\(true\);/.test(flat), 'a first level that comes with LG\'s bar open hides it then');
  assert.ok(/volumeBar\.isOpen && !lgHidden\) volumeBar\.closeView\(\)/.test(flat), 'a hidden LG bar is left to close by itself');
  assert.ok(/lgScale = volumeBar\.scale; volumeBar\.scale = 0;/.test(flat) && /else volumeBar\.scale = lgScale;/.test(flat), 'hidden by its scale, which LG\'s open animation leaves alone, and put back');
  assert.ok(/if \(tvLevelShown\(\)\) \{ if \(!done\) showTv\(\); return; \}\s*'?,?\s*'?\s*giveWay\(done\);/.test(flat), 'without a speaker level it stands in for the TV\'s own level where a look is chosen, else gives way as before');
  assert.ok(/onOpening: bar\.giveWay\(false\); onOpened: bar\.giveWay\(true\)/.test(qml), 'LG\'s mute icon still makes it give way');
  assert.ok(/source: bar\.img \+ "ic_speaker\.png"; visible: bar\.kind === "volume" && !bar\.muted && status === Image\.Ready/.test(qml), 'a volume shows LG\'s speaker where it loads');
  assert.ok(/visible: bar\.kind === "volume" && \(bar\.muted \|\| speakerImage\.status !== Image\.Ready\)/.test(qml), 'and a drawn one where it does not, or while muted');
  assert.ok(!/Canvas\s*\{/.test(qml), 'all speaker icons, the glass rim and the dial stay in Qt Quick coordinates');
  assert.ok(!/\bcomponent \w+:/.test(qml), 'no inline component, which needs Qt 5.15');
  done();
});

step('the TV\'s own volume: a dial or slim bar in LG\'s bar\'s place only while it shows a level, dimmed in HDR', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var flat = qml.replace(/\n/g, ' ');
  assert.ok(/objectName: "glasshouseVolumeDial"/.test(qml) && /objectName: "glasshouseVolumeSlim"/.test(qml), 'both looks are drawn');
  assert.ok(/visible: bar\.mode === "dial"/.test(qml) && /visible: bar\.mode === "slim"/.test(qml));
  assert.ok(/volumeStyle !== "lg" && audio !== null && volumeBar !== null && lgBarShowsLevel\(\)/.test(flat), 'only while LG\'s own bar shows a level');
  // webOS 9 and 10 give it on LG's bar; webOS 5 (a CX, 5.6.2) only on its inner indicator, from exterior and the partial view.
  var body = /function lgBarShowsLevel\(\) \{([\s\S]*?)\n {4}\}/.exec(qml)[1];
  var shows = new Function('volumeBar', body);
  assert.strictEqual(shows({ volumeBarVisible: true, exterior: true }), true, 'LG\'s own answer where it has one');
  assert.strictEqual(shows({ volumeBarVisible: false }), false);
  assert.strictEqual(shows({ exterior: false, partialViewState: false }), true, 'webOS 5: the TV\'s own speakers');
  assert.strictEqual(shows({ exterior: true, partialViewState: false }), false, 'webOS 5: a sound system over ARC or optical');
  assert.strictEqual(shows({ exterior: false, partialViewState: true }), false, 'webOS 5: the partial view');
  assert.ok(/audio\.muted !== true && audio\.disabled !== true/.test(flat), 'LG keeps its mute and not-controllable icons');
  assert.ok(/show\(audio\.volume, volumeStyle, "tv", audio\.volumeMax\)/.test(flat), 'the level and maximum are LG\'s');
  assert.ok(/onVolumeChanged: bar\.tvChanged\(\); onMutedChanged: bar\.tvChanged\(\)/.test(qml), 'it follows each change while open');
  assert.ok(/property real tone: kind === "volume" && hdr && hdrDim \? 0\.6 : 1/.test(qml), 'dimmed in HDR, and only a volume');
  assert.strictEqual((qml.match(/color: bar\.face/g) || []).length, 2, 'the dial is drawn on the pill\'s colour');
  assert.ok(/color: Qt\.rgba\(bar\.face\.r, bar\.face\.g, bar\.face\.b, 0\.88\)/.test(qml), 'and the slim bar');
  assert.ok(/property color face: black \? "#000000" : blueGrey \? "#F01B242E" : "#F0222224"/.test(qml), 'graphite, or the Appearance tab\'s black or blue-grey');
  assert.ok(!/"#ef4444"|"MUTE"|"HDMI ARC"/.test(qml), 'no text of its own to translate, and no colours other than the pill\'s');
  assert.ok(levelBar.isHdr({ hdr_mode: 'hdr10' }) && levelBar.isHdr({ hdr_mode: 'dolby_vision' }) && levelBar.isHdr({ hdr_mode: 'hlg' }));
  assert.ok(!levelBar.isHdr({ hdr_mode: 'sdr' }) && !levelBar.isHdr(null) && !levelBar.isHdr({}), 'SDR or nothing read is not HDR');
  assert.deepEqual(levelBar.VOLUME_STYLES, ['lg', 'dial', 'slim', 'glass']);
  done();
});

step('the glass pill sits at the top, without blur, and leaves LG\'s bar to close by itself', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var glass = qml.split('objectName: "glasshouseVolumeGlass"')[1].split('id: orchestraBadge')[0];
  assert.ok(/visible: bar\.mode === "glass"/.test(glass));
  assert.ok(/width: 500 \* bar\.s/.test(glass) && /height: 72 \* bar\.s/.test(glass) && /y: 40 \* bar\.s/.test(glass), '500 x 72, 40 from the top');
  assert.ok(/Qt\.rgba\(bar\.face\.r, bar\.face\.g, bar\.face\.b, 0\.35\)/.test(glass), 'a clear tint of the Appearance tab\'s colour');
  assert.ok((glass.match(/opacity: bar\.mutedFade/g) || []).length === 2, 'the fill and number fade while muted');
  var edge = new Function('mode', 'return ' + /property bool rightEdge: ([^\n]*)/.exec(qml)[1] + ';');
  assert.strictEqual(edge('glass'), false);
  assert.strictEqual(edge('dial'), true);
  assert.ok(!/ShaderEffectSource|FastBlur|GaussianBlur/.test(qml), 'the video is on a plane of its own');
  done();
});

step('the dial tracks the volume in two halves at each display size', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var dial = qml.split('id: ring')[1].split('Text {')[0];
  var sweep = new Function('ring', 'rotation', 'return ' + /property real sweep: (.*)/.exec(dial)[1]);
  var size = new Function('bar', 'return ' + /width: ([^;]+); height: width/.exec(dial)[1]);
  assert.ok(/property real progress: bar\.fill/.test(dial));
  [1280, 1366, 1920].forEach(function (width) {
    var s = width / 1920;
    var diameter = size({ s: s });
    assert.strictEqual(diameter % 2, 0, 'aligned seam');
    assert.ok(Math.abs(diameter - 116 * s) <= 1, 'diameter scales with the face');
  });
  [0, 0.25, 0.5, 0.75, 1].forEach(function (progress) {
    var ring = { progress: progress };
    assert.strictEqual(Math.max(0, sweep(ring, 0)) + Math.max(0, sweep(ring, 180)), 360 * progress);
  });
  assert.ok(!/\.reset\(\)/.test(voiceCard.CARD_QML), 'voicecard Canvas onPaint avoids c.reset()');
  done();
});

step('the custom volume looks follow LG\'s WOW Orchestra badge', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var badgeBinding = /property bool showOrchestra: ([\s\S]+?)\n\s*\/\//.exec(qml)[1];
  var state = { kind: 'volume', mode: 'dial', volumeBar: { harmony: true, volumeBarVisible: true } };
  state.lgBarShowsLevel = function () { return state.volumeBar.volumeBarVisible; };
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), true);
  state.mode = 'slim';
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), true);
  state.mode = 'glass';
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), true);
  state.volumeBar.volumeBarVisible = false;
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), false, 'no badge when LG is hiding the level');
  state.volumeBar = { volumeBarVisible: true };
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), false, 'older volume bars have no harmony flag');
  state.volumeBar.harmony = false;
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), false, 'ordinary volume has no badge');
  state.volumeBar.harmony = true;
  state.kind = 'brightness';
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), false, 'brightness has no badge');
  state.kind = 'volume';
  state.mode = 'lg';
  assert.strictEqual(vm.runInNewContext(badgeBinding, state), false, 'LG draws its own badge');
  var badge = /\n    Rectangle \{\n        id: orchestraBadge\n([\s\S]*?)\n    \}/.exec(qml);
  assert.ok(badge, 'the badge is drawn directly on the overlay');
  assert.ok(/visible: bar\.showOrchestra/.test(badge[1]), 'the badge follows the stock flag');
  assert.ok(/color: bar\.mode === "dial" \? dialFace\.color : bar\.mode === "glass" \? glassFace\.color : slimFace\.color/.test(badge[1]), 'the badge uses the selected look\'s background');
  done();
});

step('the filter reads the volume look and dimming, and finds LG\'s audio service only for a look of Glasshouse\'s', function (done) {
  var made = [];
  var bar = { volumeBar: null, hideLg: function () {}, destroy: function () {} };
  var host = { children: [] };
  var sandbox = vm.createContext({
    console: console, JSON: JSON, Date: Date, Math: Math,
    views: { starfishVolume: { parent: host, children: [] } },
    Qt: { createQmlObject: function (qml, parent, name) {
      made.push(name);
      if (name === 'glasshouseAudio') return { service: { volume: 12 } };
      return bar;
    } },
    lunaCall: { subscribe: function () {} },
    applicationManager: { launch: function () {} }
  });
  vm.runInContext(levelBar.filterShow('com.tvweb.inputbar'), sandbox);
  vm.runInContext('function cfg(value) {\n' + levelBar.filterConfig() + '\n}', sandbox);
  vm.runInContext('cfg({ volumeStyle: "dial" })', sandbox);
  assert.strictEqual(bar.volumeStyle, 'dial', 'the look reaches the bar');
  assert.strictEqual(bar.hdrDim, true, 'dimming on unless switched off');
  assert.strictEqual(bar.blueGrey, false, 'graphite unless told otherwise');
  vm.runInContext('cfg({ volumeStyle: "dial", blueGrey: true })', sandbox);
  assert.strictEqual(bar.blueGrey, true, 'the Appearance tab\'s colour reaches the bar');
  assert.strictEqual(bar.black, false);
  vm.runInContext('cfg({ volumeStyle: "dial", black: true })', sandbox);
  assert.ok(bar.black === true && bar.blueGrey === false, 'black too');
  assert.deepEqual(bar.audio, { volume: 12 }, 'LG\'s audio service is found');
  vm.runInContext('cfg({ volumeStyle: "slim", volumeHdrDim: false })', sandbox);
  assert.strictEqual(bar.volumeStyle, 'slim');
  assert.strictEqual(bar.hdrDim, false);
  assert.strictEqual(made.filter(function (n) { return n === 'glasshouseAudio'; }).length, 1, 'and found once');
  vm.runInContext('glasshouseHdrChanged({ configs: { "glasshouse.volumeHdr": true } })', sandbox);
  assert.strictEqual(bar.hdr, true, 'HDR from the server reaches the bar');
  vm.runInContext('cfg({ volumeStyle: "glass" })', sandbox);
  assert.strictEqual(bar.volumeStyle, 'glass');
  vm.runInContext('cfg({ volumeStyle: "round" })', sandbox);
  assert.strictEqual(vm.runInContext('glasshouseVolumeStyle', sandbox), 'lg', 'an unknown look is LG\'s');
  done();
});

step('LG\'s notices take the bars\' look, and get LG\'s own values back, even from another copy of the filter', function (done) {
  function lgLook() {
    return { lightBackgroundColor: '#000000', backgroundColor: '#787f86', lightOpacity: 0.5, opacity: 1, lightTextColor: '#e6e6e6',
      textColor: '#ffffff', backgroundRadius: 24, lightIconSize: 72, lightIconLeftMargins: 36 };
  }
  var toast = lgLook(), kept = [], searched = 0;
  var items = [], model = { count: 0, get: function (i) { return items[i]; }, setProperty: function (i, n, value) { items[i][n] = value; } };
  var view = { objectName: 'toastView', width: 3840, style: { toast: toast, image: {
    lightToastShadowLeft: 'left.png', lightToastShadowMiddle: 'middle.png', lightToastShadowRight: 'right.png', other: 'other.png'
  } }, model: model };
  var top = { get children() { searched++; return [{ children: [view] }, host]; } };
  var host = { children: [], parent: top };
  function filter() {
    var sandbox = vm.createContext({
      console: console, JSON: JSON, Date: Date, Math: Math,
      views: { starfishVolume: { parent: host, children: [] } },
      Qt: { createQmlObject: function (qml, parent, name) {
        assert.strictEqual(name, 'glasshouseNotices', 'nothing else is made for them');
        assert.ok(qml.indexOf('import QtQuick 2.0; Item {') === 0);
        var item = { objectName: name, lg: '', originalOpacity: '', retries: 0, retry: function () { this.retries++; },
          again: { connect: function (f) { item.run = f; } },
          adjust: { connect: function (f) { item.inserted = f; } },
          destroy: function () { host.children.splice(host.children.indexOf(item), 1); } };
        kept.push(item);
        host.children.push(item);
        return item;
      } },
      lunaCall: { subscribe: function () {} }, applicationManager: { launch: function () {} }
    });
    vm.runInContext(levelBar.filterShow('com.tvweb.inputbar'), sandbox);
    vm.runInContext('function cfg(value) {\n' + levelBar.filterConfig() + '\n}', sandbox);
    return function (value) { vm.runInContext('cfg(' + JSON.stringify(value) + ')', sandbox); };
  }
  var cfg = filter();
  cfg({});
  assert.ok(!searched && !kept.length, 'switched off, nothing is looked for or made');
  cfg({ notices: true });
  assert.strictEqual(toast.lightBackgroundColor, '#222224', 'solid graphite');
  assert.strictEqual(toast.lightOpacity, 1);
  assert.strictEqual(toast.backgroundRadius, 52, 'sized for the screen');
  assert.strictEqual(view.style.image.lightToastShadowLeft, '', 'LG\'s fixed-shape shadow is hidden');
  assert.strictEqual(view.style.image.other, 'other.png', 'other images remain');
  items.push({ message: 'Dolby Vision', sourceId: 'audio', opacity: 0.7 }); model.count = 1;
  kept[kept.length - 1].inserted();
  assert.strictEqual(items[0].opacity, 1, 'per-notice opacity cannot make black transparent');
  cfg({ notices: true, noticesTransparent: true });
  assert.strictEqual(toast.backgroundColor, '#B8222224', 'transparent graphite');
  cfg({ notices: true, black: true, noticesTransparent: true });
  assert.strictEqual(toast.backgroundColor, '#000000', 'black stays solid even with transparency requested');
  // configd hands the compositor a new copy of the filter.
  cfg = filter();
  cfg({ notices: true, blueGrey: true });
  assert.strictEqual(toast.lightBackgroundColor, '#1B242E', 'solid blue-grey');
  cfg({ notices: true, blueGrey: true, noticesTransparent: true });
  assert.strictEqual(toast.lightBackgroundColor, '#B81B242E', 'transparent blue-grey');
  assert.strictEqual(host.children.length, 1, 'one item holds LG\'s values');
  cfg = filter();
  cfg({});
  assert.strictEqual(items[0].opacity, 0.7, 'the notice gets its original opacity back');
  assert.deepEqual(toast, lgLook(), 'LG\'s own values are back');
  assert.strictEqual(view.style.image.lightToastShadowLeft, 'left.png', 'LG\'s shadow is restored');
  assert.strictEqual(view.style.image.lightToastShadowMiddle, 'middle.png');
  assert.strictEqual(view.style.image.lightToastShadowRight, 'right.png');
  assert.strictEqual(host.children.length, 0, 'the observer is removed when the look is off');
  items[0] = { message: 'HDR', sourceId: 'picture', opacity: 0.4 };
  cfg({ black: true, noticesTransparent: true });
  assert.strictEqual(items[0].opacity, 0.4, 'later notices keep their own opacity while off');
  assert.deepEqual(toast, lgLook(), 'appearance choices do not affect LG\'s look while off');
  toast.backgroundRadius = 18;
  cfg({ notices: true });
  cfg({});
  assert.strictEqual(toast.backgroundRadius, 18, 'each activation saves LG\'s current values');
  toast.backgroundRadius = 24;
  // The TV starting: LG's view comes after the filter.
  host.children = [];
  view.objectName = '';
  cfg = filter();
  cfg({ notices: true });
  assert.strictEqual(kept[kept.length - 1].retries, 1, 'tried again later');
  assert.deepEqual(toast, lgLook());
  view.objectName = 'toastView';
  kept[kept.length - 1].run();
  assert.strictEqual(toast.lightBackgroundColor, '#222224', 'and found then');
  done();
});

next();
