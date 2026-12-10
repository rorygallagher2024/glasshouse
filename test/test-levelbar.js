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

step('the QML keeps the brightness looks and waits for every one of LG\'s pictures', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  ['trackImage', 'fillImage', 'capTop', 'capBottom', 'arrowUp', 'arrowDown'].forEach(function (id) {
    assert.ok(new RegExp(id + '\\.status === Image\\.Ready').test(qml), id + ' is checked');
  });
  assert.ok(/property bool nativeLook: ready && volumeBar !== null/.test(qml), 'LG\'s pictures need LG\'s volume bar too');
  assert.ok(/style === "horizontal" \? "h" : style === "vertical" \? "v" : \(nativeLook \? "lg" : "lgdrawn"\)/.test(qml), 'the look is chosen by the style and by what loaded');
  assert.ok(/function show\(value, style, which, mute\)/.test(qml));
  assert.ok(/function giveWay\(done\)[\s\S]*?hold\.restart\(\)/.test(qml), 'giveWay keeps hold as a backstop if opened never arrives');
  assert.ok(!/\n\s*Image \{[^}]*visible: bar\.mode === "lgdrawn"/.test(qml), 'the drawn look uses no picture');
  done();
});

step('the QML selects Dial for ARC volume without changing any brightness style', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var show = qml.slice(qml.indexOf('    function show('), qml.indexOf('    function hide('));
  var scope = vm.createContext({
    dialDisabledCue: false,
    nativeLook: true, rightEdge: true, volumeBar: null, volumeMute: null, dialRouteBlocked: false, dialSelectionPending: false, nativeArcIntro: false, dialRouteHoldingNative: false, arcConnectionIcon: false, originalArcCueHold: false, keepArcPlaceholderHidden: false,
    volumeStyle: 'dial', tvLevel: false, dialVolumeVisible: false, dialMuteOwner: false, hideLg: function () {}, hideLgMute: function () {},
    stopDialMute: function () { this.dialMuteOwner = false; },
    arcMuteReply: { running: false, stop: function () {} }, stopArcMute: function () {},
    fade: { stop: function () {} }, hold: { restart: function () {} }
  });
  vm.runInContext(show, scope);
  // Node 0.10 only synchronizes sandbox writes when the call runs inside the VM.
  function showInside(value, style, kind, mute) {
    scope.args = [value, style, kind, mute];
    vm.runInContext('show.apply(null, args)', scope);
  }
  [null, 'lg', 'horizontal', 'vertical'].forEach(function (style) {
    showInside(34, style, 'volume');
    assert.strictEqual(scope.mode, 'dial', 'ARC volume does not use the brightness setting');
    assert.strictEqual(scope.level, 34);
  });
  showInside(-1, null, 'volume');
  assert.strictEqual(scope.level, 0);
  showInside(101, null, 'volume');
  assert.strictEqual(scope.level, 100);
  showInside(-1, null, 'volume', true);
  assert.strictEqual(scope.muted, true, 'Dial can show mute without a level');
  showInside(26, null, 'volume', false);
  assert.strictEqual(scope.muted, false, 'an unmuted report restores the number');
  assert.strictEqual(scope.level, 26);
  showInside(26, null, 'volume', true);
  [['lg', 'lg'], ['horizontal', 'h'], ['vertical', 'v']].forEach(function (pair) {
    showInside(50, pair[0]);
    assert.strictEqual(scope.mode, pair[1]);
    assert.strictEqual(scope.muted, false, 'brightness never uses the mute presentation');
  });
  scope.volumeStyle = 'original';
  showInside(22, null, 'volume');
  assert.strictEqual(scope.mode, 'lg', 'original ARC presentation keeps the confirmed level');
  assert.strictEqual(scope.level, 22);
  assert.strictEqual(scope.opacity, 1);
  scope.nativeLook = false;
  showInside(50, 'lg');
  assert.strictEqual(scope.mode, 'lgdrawn');
  assert.ok(/objectName: "glasshouseSpeakerDial"\s+visible: bar\.mode === "dial"/.test(qml));
  done();
});

step('the bar is drawn once for each level and no app is opened', function (done) {
  var launched = [], made = [], shown = [], destroyed = 0, ready = true;
  var volumeBar = { scale: 0, restartClosingTimer: function () {}, closeView: function () {} };
  var old = {
    objectName: levelBar.COMPOSITOR_BAR, volumeBar: volumeBar, lgHidden: true,
    hideLg: function (hide) { if (!hide) this.volumeBar.scale = 0.75; this.lgHidden = hide; },
    destroy: function () { assert.strictEqual(volumeBar.scale, 0.75); destroyed++; }
  };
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

step('an inactive filter restores the native volume bar even after the previous Dial item disappeared', function (done) {
  var volumeBar = { scale: 0, restartClosingTimer: function () {}, closeView: function () {} };
  var volumeView = { children: [volumeBar] };
  var orphan = { objectName: levelBar.COMPOSITOR_BAR, destroyed: false, volumeBar: volumeBar, lgHidden: true,
    hideLg: function () { this.lgHidden = false; }, destroy: function () { this.destroyed = true; } };
  volumeView.parent = { children: [volumeView, orphan] };
  var sandbox = vm.createContext({ views: { starfishVolume: volumeView } });
  var code = levelBar.filterShow('com.example.bar') + '\nvar value = {};\n' + levelBar.filterConfig();
  vm.runInContext(code, sandbox);
  assert.strictEqual(orphan.destroyed, true, 'a disabled fresh filter retires the old Dial');
  assert.strictEqual(volumeBar.scale, 1, 'an old filter that saved zero is repaired');
  volumeView.parent.children.pop();
  volumeBar.scale = 0;
  vm.runInContext('glasshouseDropBar()', sandbox);
  assert.strictEqual(volumeBar.scale, 1, 'the native bar is repaired even without an orphan to restore it');
  volumeBar.scale = 0.75;
  vm.runInContext('glasshouseDropBar()', sandbox);
  assert.strictEqual(volumeBar.scale, 0.75, 'a legitimate nonzero scale is untouched');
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
  assert.strictEqual(writes[0].muted, false);
  answers[0]({ returnValue: true });
  assert.strictEqual(writes.length, 2, 'the latest level follows once the first is answered');
  assert.strictEqual(writes[1].level, 100, '29 was passed over, 150 is held to 100');
  answers[1]({ returnValue: true });
  assert.strictEqual(writes.length, 2, 'nothing more waits');
  levelBar.setSpeakerVolume(-5);
  assert.strictEqual(writes[2].level, -1, 'below 0 clears it');
  answers[2]({ returnValue: true });
  levelBar.setSpeakerVolume({ level: null, muted: true });
  assert.strictEqual(writes[3].level, null, 'unknown is not converted to zero');
  assert.strictEqual(writes[3].muted, true, 'the configd report keeps mute');
  answers[3]({ returnValue: true });
  levelBar.init({});
  levelBar.setSpeakerVolume(10, function (r) { assert.strictEqual(r.ok, false, 'no luna, no write'); done(); });
});

step('HDR gain only uses the active picture engine range', function (done) {
  ['hdr', 'HDR10', 'HDR10+', 'HDR Vivid', 'HLG', 'PQ', 'dolby', 'dolbyHdr', 'Dolby Vision',
    'Dolby Vision Low Latency', 'Dolby Vision IQ', 'dolby_ll', 'DV', 'technicolorHdr', 'advanced hdr'].forEach(function (mode) {
    assert.strictEqual(levelBar.isVolumeHdr({ hdr_mode: mode }), true, mode);
  });
  ['sdr', 'none', 'unknown', 'HDR Effect', 'BT.2020', null].forEach(function (mode) {
    assert.strictEqual(levelBar.isVolumeHdr({ hdr_mode: mode, colorimetry: 'BT.2020' }), false, String(mode));
  });
  assert.strictEqual(levelBar.isVolumeHdr(null), false);
  var qml = levelBar.COMPOSITOR_BAR_QML;
  assert.ok(/property real volumeRgbGain: kind === "volume" && volumeHdr \? 0.6 : 1/.test(qml));
  assert.ok(/vec4\(p.rgb \* rgbGain, p.a\)/.test(qml), 'scale RGB, never change alpha');
  assert.strictEqual(qml.match(/layer\.effect: volumeGainEffect/g).length, 3, 'the effect is only on Glasshouse artwork, not LG items or the root');
  done();
});

step('HDR watcher publishes only range changes, queues the latest and clears on disable', function (done) {
  var writes = [], answers = [], mode = 'sdr';
  levelBar.init({ luna: function (uri, payload, cb) {
    assert.strictEqual(uri, 'com.webos.service.config/setConfigs');
    writes.push(payload.configs[levelBar.VOLUME_HDR_KEY]);
    answers.push(cb);
  } });
  function picture() { return { hdr_mode: mode }; }
  levelBar.watchVolumeHdr(picture);
  assert.deepEqual(writes, [false]);
  mode = 'HLG';
  levelBar.watchVolumeHdr(picture);
  assert.deepEqual(writes, [false], 'wait for any previous write');
  answers[0]({ returnValue: true });
  assert.deepEqual(writes, [false, true]);
  answers[1]({ returnValue: true });
  mode = 'Dolby Vision';
  levelBar.watchVolumeHdr(picture);
  assert.deepEqual(writes, [false, true], 'the gain is the same for different HDR types');
  mode = 'sdr';
  setTimeout(function () {
    assert.deepEqual(writes, [false, true, false], 'the watch catches a change without a volume event');
    answers[2]({ returnValue: true });
    mode = 'hdr10';
    levelBar.watchVolumeHdr(picture);
    answers[3]({ returnValue: true });
    levelBar.watchVolumeHdr(null);
    assert.deepEqual(writes, [false, true, false, true, false], 'stopping the watch restores the neutral range');
    answers[4]({ returnValue: true });
    done();
  }, 520);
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
    lunaCall: { subscribe: function (service, method, params, fn) { subscribed.push(JSON.parse(params).configNames || JSON.parse(params).keys); } },
    views: { starfishVolume: volumeView },
    Qt: { createQmlObject: function (qml, owner, name) { if (name === 'glasshouseNativeAudio') return null; made++; return { show: function (level, style, which, mute) { shown.push([level, style, which, mute]); return true; } }; } }
  });
  var key = levelBar.SPEAKER_KEY;
  var payload = function (level, at, muted) { var c = {}; c[key] = { level: level, at: at, muted: muted }; return JSON.stringify({ configs: c }); };
  vm.runInContext(levelBar.filterShow('com.example.bar') + '\nvar value = { speakerBar: true };\n' + levelBar.filterConfig() + '\nfunction init() {\n' + levelBar.filterInit() + '\n}\ninit();', sandbox);
  assert.deepEqual(subscribed, [[key], [levelBar.VOLUME_HDR_KEY], ['soundOutput']], 'init follows volume, HDR and selected output independently');
  var hdr = {};
  hdr[levelBar.VOLUME_HDR_KEY] = true;
  sandbox.hdr = { configs: hdr };
  vm.runInContext('glasshouseVolumeHdrChanged(hdr);', sandbox);
  assert.strictEqual(vm.runInContext('glasshouseOsdBar.volumeHdr', sandbox), true);
  hdr[levelBar.VOLUME_HDR_KEY] = false;
  vm.runInContext('glasshouseVolumeHdrChanged(hdr);', sandbox);
  assert.strictEqual(vm.runInContext('glasshouseOsdBar.volumeHdr', sandbox), false);
  assert.strictEqual(made, 1, 'observes routing before the first receiver level');
  sandbox.p = payload(30, Date.now() - levelBar.SPEAKER_FRESH_MS - 1000);
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.strictEqual(made, 1, 'the bar is made for a speaker level');
  assert.deepEqual(shown, [], 'an old level is kept, not drawn');
  assert.strictEqual(vm.runInContext('glasshouseOsdBar.speakerLevel', sandbox), 30);
  assert.strictEqual(vm.runInContext('glasshouseOsdBar.volumeBar', sandbox), volumeBar, 'told LG\'s volume bar, whose exterior says the sound goes out over ARC');
  sandbox.p = payload(28, Date.now());
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.deepEqual(shown, [[28, null, 'volume', false]], 'a level written just now is drawn as a volume, not a brightness style');
  sandbox.p = payload(null, Date.now(), true);
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.deepEqual(shown[1], [-1, null, 'volume', true], 'a mute-only report still draws the Dial');
  assert.strictEqual(vm.runInContext('glasshouseOsdBar.speakerMuted', sandbox), true);
  vm.runInContext('var value = { speakerBar: true };\n' + levelBar.filterConfig(), sandbox);
  assert.strictEqual(vm.runInContext('glasshouseOsdBar', sandbox) !== null, true, 'a mute-only report keeps the bar without brightness keys');
  sandbox.p = payload(30, Date.now(), false);
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.deepEqual(shown[shown.length - 1], [30, null, 'volume', false], 'unmute draws the new confirmed level');
  var before = shown.length;
  vm.runInContext('glasshouseSpeakerChanged("not json"); glasshouseSpeakerChanged({ configs: {} });', sandbox);
  assert.strictEqual(shown.length, before, 'a bad payload draws nothing');
  done();
});

step('switched off or cleared, the filter forgets the level and gives LG\'s bar back; a level read before the switch is used once it is on', function (done) {
  var made = [];
  var volumeBar = { scale: 1, restartClosingTimer: function () {}, closeView: function () {} };
  var volumeView = { children: [volumeBar] };
  volumeView.parent = { children: [volumeView] };
  var sandbox = vm.createContext({
    console: { warn: function () {}, log: console.log }, JSON: JSON, Date: Date,
    applicationManager: { launch: function () {} },
    lunaCall: { subscribe: function () {} },
    views: { starfishVolume: volumeView },
    Qt: { createQmlObject: function (qml, owner, name) {
      if (name === 'glasshouseNativeAudio') return null;
      var bar = { hidden: 0, lgHidden: false, destroyed: 0, speakerLevel: -1, show: function () { return true; },
        hideLg: function (h) {
          if (!h && bar.lgHidden) { bar.hidden++; volumeBar.scale = 1; }
          bar.lgHidden = h;
        }, destroy: function () { bar.destroyed++; } };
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
  made[0].kind = 'brightness';
  made[0].lgHidden = true;
  volumeBar.scale = 0;
  sandbox.p = payload(-1, Date.now());
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  assert.strictEqual(made[0].speakerLevel, -1, 'a cleared level (sound no longer over ARC) gives LG\'s bar back');
  assert.strictEqual(volumeBar.scale, 1, 'leaving ARC restores LG even while brightness is showing');
  assert.strictEqual(vm.runInContext('glasshouseSpeakerLevel', sandbox), -1);
  sandbox.p = payload(31, Date.now());
  vm.runInContext('glasshouseSpeakerChanged(p);', sandbox);
  made[0].lgHidden = true;
  volumeBar.scale = 0;
  vm.runInContext(config({}), sandbox);
  assert.strictEqual(made[0].speakerLevel, -1, 'switched off, the level is forgotten');
  assert.strictEqual(made[0].hidden, 2, 'both leaving ARC and disabling Dial restore the native bar');
  assert.strictEqual(volumeBar.scale, 1, 'the native bar stays visible once Dial is disabled');
  assert.strictEqual(made[0].destroyed, 1);
  done();
});

step('over ARC the bar takes the place of LG\'s volume bar, and gives way to it otherwise', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  assert.ok(/property bool speakerOwns: !tvLevel && \(speakerLevel >= 0 \|\| speakerMuted\) && volumeBar !== null && volumeBar\.exterior === true/.test(qml));
  assert.ok(/onOpening: bar\.lgVolume\(false\); onOpened: bar\.lgVolume\(true\)/.test(qml), 'LG\'s volume bar goes through lgVolume');
  assert.ok(/onClosed: \{ bar\.dialRoutePopup = false; if \(!bar\.waitingForOriginalArcVolume\) \{ arcFallback\.stop\(\); bar\.hideLg\(false\); \} \}/.test(qml), 'LG\'s bar gets its content back as it closes');
  var flat = qml.replace(/\n/g, ' ');
  assert.ok(/if \(!done\) \{ hideLg\(true\); show\(speakerLevel, null, "volume", speakerMuted\); \}/.test(flat), 'as LG\'s opens, its content is hidden and this one drawn');
  assert.ok(!/volumeBar\.closeView\(\); \}\s*'?,?\s*'?\s*else show\(speakerLevel/.test(flat), 'LG\'s bar is no longer closed against its own reopening');
  assert.ok(/if \(rightEdge && volumeBar && volumeBar\.isOpen && !lgHidden\)/.test(flat), 'a hidden LG bar is not closed against its own timer');
  assert.ok(/lgScale = volumeBar\.scale === 0 \? 1 : volumeBar\.scale; volumeBar\.scale = 0;/.test(flat) && /else volumeBar\.scale = lgScale;/.test(flat), 'hides by scale and never saves a stranded zero as the original');
  assert.ok(/if \(!speakerOwns \|\| \(volumeStyle === "original" && \(speakerMuted \|\| speakerLevel < 0\)\)\) \{ hideLg\(false\); giveWay\(done\); return; \}/.test(flat), 'when ARC does not own it, opening the native bar also restores it');
  assert.ok(/onSpeakerOwnsChanged: if \(!speakerOwns && !waitingForOriginalArcVolume\) hideLg\(false\)/.test(qml), 'releases on an output change before the next volume event');
  assert.ok(/Component\.onDestruction: \{ hideLg\(false, true\); hideLgMute\(false\); \}/.test(qml), 'teardown explicitly releases native UI');
  assert.ok(/onOpening: bar\.lgMute\(false\); onOpened: bar\.lgMute\(true\)/.test(qml), 'LG\'s own mute cue can show the ARC mute Dial');
  assert.ok(/if \(!speakerOwns \|\| volumeStyle !== "dial"\) \{ giveWay\(done\); return; \}/.test(flat), 'LG keeps its mute behaviour outside ARC');
  assert.ok(/property string dialValueText: muted \? "MUTE" : \(routeNotice && !routeLevelKnown \? "" : digits\)/.test(qml), 'mute replaces the number with the MUTE label');
  assert.ok(/color: bar\.muted \? "#ef4444" : "white"/.test(qml), 'the MUTE label is red');
  assert.ok(!/glasshouseMuteIcon/.test(qml), 'Dial does not draw a separate mute glyph');
  assert.ok(/source: bar\.img \+ "ic_speaker\.png"; visible: bar\.kind === "volume" && status === Image\.Ready/.test(qml), 'a volume shows LG\'s speaker where it loads');
  assert.ok(/visible: bar\.kind === "volume" && speakerImage\.status !== Image\.Ready/.test(qml), 'and a drawn one where it does not');
  assert.ok(/property real arcLevel: \(bar\.muted \|\| \(bar\.routeNotice && !bar\.routeLevelKnown\)\) \? 0 : Math\.min/.test(qml), 'the Dial ring resets to zero when muted');
  assert.ok(!/\bcomponent \w+:/.test(qml), 'no inline component, which needs Qt 5.15');
  done();
});

step('the Dial number is anchored to its decade and MUTE stays centered', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var ref = /id: dialDecadeReference[\s\S]*?text: ([^\n]+)/.exec(qml);
  var expected = {0: '0', 9: '0', 10: '10', 19: '10', 20: '20', 29: '20', 99: '90', 100: '100'};
  assert.ok(ref);
  Object.keys(expected).forEach(function (n) {
    assert.strictEqual(vm.runInNewContext(ref[1], {bar: {digits: n}}), expected[n]);
  });
  var offset = /property real decadeInkOffset: ([^\n]+)/.exec(qml);
  assert.ok(offset, 'measure the whole numeral group once per decade');
  [10, 11, 18, 19].forEach(function (level) {
    assert.strictEqual(vm.runInNewContext(offset[1], {bar: {level: level, s: 1}}), -2);
  });
  assert.strictEqual(vm.runInNewContext(offset[1], {bar: {level: 19, s: 2}}), -4, 'the same correction scales with the Dial');
  assert.strictEqual(vm.runInNewContext(offset[1], {bar: {level: 20, s: 1}}), -1.25, 'the correction changes only at the next decade');
  var value = qml.slice(qml.indexOf('id: dialValue'), qml.indexOf('objectName: "glasshouseDialOutput"'));
  assert.ok(/x: bar.muted \? 0 : \(parent.width - dialDecadeReference.implicitWidth\) \/ 2 \+ dial.decadeInkOffset/.test(value));
  assert.ok(!/dialValue.implicitWidth|contentWidth/.test(value), 'the currently displayed value never determines its own anchor');
  assert.ok(/horizontalAlignment: bar.muted \? Text.AlignHCenter : Text.AlignLeft/.test(value));
  done();
});

step('Dial uses the same compact labels in the live label and the route notice', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var expr = /property string dialOutputText: ([^\n]+)/.exec(qml);
  var method = qml.slice(qml.indexOf('    function formatDialOutput('), qml.indexOf('    function dialOutputName('));
  assert.ok(expr);
  function label(routeNotice, value) {
    return vm.runInNewContext(method + '\n' + expr[1], {
      routeNotice: routeNotice, routeOutputLabel: routeNotice ? value : '', speakerLabel: routeNotice ? '' : value
    });
  }
  [false, true].forEach(function (notice) {
    assert.strictEqual(label(notice, 'TV SPEAKER'), 'TV');
    assert.strictEqual(label(notice, 'Tv Speaker + BLUETOOTH'), 'TV + BLUETOOTH');
    assert.strictEqual(label(notice, 'TV SPEAKERS + HDMI ARC'), 'TV + HDMI ARC');
    assert.strictEqual(label(notice, 'HDMI ARC'), 'HDMI ARC');
    assert.strictEqual(label(notice, 'BLUETOOTH SPEAKER'), 'BLUETOOTH SPEAKER');
    assert.strictEqual(label(notice, 'EXTERNAL SPEAKER'), 'EXTERNAL');
    assert.strictEqual(label(notice, 'HEADPHONE / AUX'), 'HEADPHONE/AUX');
    assert.strictEqual(label(notice, 'HEADPHONES'), 'HEADPHONE/AUX');
    assert.strictEqual(label(notice, 'TV SPEAKER + HEADPHONE'), 'TV + HEADPHONE');
    assert.strictEqual(label(notice, 'TV SPEAKER EXTERNAL ARC HARMONY'), 'TV EXTERNAL ARC HARMONY');
  });
  assert.ok(/objectName: "glasshouseDialOutput"[\s\S]*?text: bar\.dialOutputText/.test(qml));
  done();
});

step('a TV-managed Dial closes LG while hidden and ignores a late opened signal', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var methods = qml.slice(qml.indexOf('    function closeWhileHidden('), qml.indexOf('    Connections { target: bar.volumeBar'));
  var volume = { isOpen: true, closes: 0, closeView: function () { this.closes++; this.isOpen = false; } };
  var mute = { isOpen: true, closes: 0, closeView: function () { this.closes++; this.isOpen = false; } };
  var scope = vm.createContext({
    dialDisabledCue: false,
    nativeRoute: '', tvLevel: true, originalArcKeys: false, waitingForOriginalArcVolume: false, nativeArcMuted: false, dialRouteBlocked: false, dialSelectionPending: false, nativeArcIntro: false, dialRouteHoldingNative: false, arcConnectionIcon: false, originalArcCueHold: false, keepArcPlaceholderHidden: false, muted: false, kind: 'volume', mode: 'dial', dialVolumeVisible: false, dialMuteOwner: false, originalMuteVisible: false, arcWaiting: false, arcFallback: { running: false }, arcMuteReply: { running: false }, originalMuteHandOff: false,
    lgHidden: true, lgMuteHidden: true, volumeBar: volume, volumeMute: mute,
    speakerOwns: false, volumeStyle: 'dial', giveWay: function () {}
  });
  vm.runInContext('function hideLg(hide) { lgHidden = hide; } function hideLgMute(hide) { lgMuteHidden = hide; }\n' + methods, scope);
  vm.runInContext('finishFade(); lgVolume(true); lgMute(true);', scope);
  assert.strictEqual(volume.closes, 1);
  assert.strictEqual(mute.closes, 1);
  assert.strictEqual(scope.lgHidden, true, 'volume stays hidden until closed or a new opening');
  assert.strictEqual(scope.lgMuteHidden, true, 'so does mute');
  vm.runInContext('lgVolume(false); lgMute(false);', scope);
  assert.strictEqual(scope.lgHidden, false, 'a new native opening gets the volume bar back');
  assert.strictEqual(scope.lgMuteHidden, false, 'a new mute opening gets its icon back too');
  vm.runInContext('tvLevel = false; lgHidden = true; lgMuteHidden = true; finishFade();', scope);
  assert.strictEqual(scope.lgHidden, false, 'ARC still uses the existing fade release');
  assert.strictEqual(scope.lgMuteHidden, false);
  assert.strictEqual(volume.closes, 1, 'the non-ARC close path did not run again');
  done();
});

step('Original ARC hands off on the real LG mute event without a blank frame', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var show = qml.slice(qml.indexOf('    function show('), qml.indexOf('    function hide('));
  var methods = qml.slice(qml.indexOf('    function hideLgMute('), qml.indexOf('    Connections { target: bar.volumeBar'));
  var timer = { running: false, start: function () { this.running = true; }, stop: function () { this.running = false; } };
  var volume = { scale: 0.75, exterior: true, isOpen: true, closes: 0, closeView: function () { this.closes++; } };
  var mute = { scale: 0.8, isOpen: false, closes: 0, closeView: function () { this.closes++; } };
  var scope = vm.createContext({
    dialDisabledCue: false,
    tvLevel: false, nativeAudio: {}, nativeArcMuted: false, dialRouteBlocked: false, dialSelectionPending: false, nativeArcIntro: false, dialRouteHoldingNative: false, arcConnectionIcon: false, originalArcCueHold: false, keepArcPlaceholderHidden: false, originalArcKeys: false, waitingForOriginalArcVolume: false, volumeStyle: 'original', kind: 'volume', mode: 'lg', opacity: 0, muted: false, level: 0,
    nativeLook: true, rightEdge: true, dialMuteOwner: false,
    lgHidden: false, lgScale: 1, lgMuteHidden: false, lgMuteScale: 1, volumeBar: volume, volumeMute: mute,
    arcWaiting: false, arcKeyTicket: { stop: function () {} },
    arcFallback: { running: false, stop: function () {} }, arcEntryReady: { stop: function () {} }, arcMuteReply: timer, arcMuteExpected: false,
    arcMuteHeldDisplay: false, originalMuteHandOff: false, waitingForOriginalArcMute: false,
    speakerOwns: true, speakerMuted: false, speakerLevel: 24,
    giveWay: function () {}, fade: { stop: function () {} }, hold: { stop: function () {}, restart: function () {} }
  });
  vm.runInContext('function clearVolume() { opacity = 0; finishFade(); }\n' + methods + '\n' + show, scope);
  vm.runInContext('show(24, null, "volume", false); armArcMute();', scope);
  assert.strictEqual(scope.opacity, 1, 'the visible level does not disappear on the key');
  assert.strictEqual(volume.scale, 0, 'the stock number is suppressed without closing the view');
  assert.strictEqual(volume.closes, 0);
  vm.runInContext('speakerMuted = true; show(24, null, "volume", true);', scope);
  assert.strictEqual(scope.opacity, 1, 'even confirmed CEC mute does not preempt the actual LG opening');
  vm.runInContext('nativeArcMuted = true; nativeMuteChanged(); lgVolume(false); lgVolume(true);', scope);
  assert.strictEqual(scope.opacity, 0, 'the number yields to the first native icon, before its separate reminder');
  assert.strictEqual(volume.scale, 0.75, 'the immediate LG mute glyph is visible inside the volume item');
  assert.strictEqual(mute.isOpen, false, 'the separate reminder has not opened yet');
  vm.runInContext('volumeMute.isOpen = true; lgMute(false); lgMute(true);', scope);
  assert.strictEqual(mute.scale, 0.8, 'Glasshouse never hides or replaces LG mute in Original');
  assert.strictEqual(mute.closes, 0);
  assert.strictEqual(volume.closes, 0, 'closing volume can interfere with LG opening mute');
  assert.ok(!/glasshouseOriginalMute|mode = "lgmute"/.test(qml), 'no substitute badge exists');

  vm.runInContext('speakerMuted = false; nativeArcMuted = false; volumeMute.isOpen = false; show(26, null, "volume", false); clearVolume();', scope);
  vm.runInContext('armArcMute(); lgVolume(false); show(26, null, "volume", false);', scope);
  assert.strictEqual(scope.opacity, 0, 'Mute from idle does not raise the old numeric overlay');
  assert.strictEqual(mute.scale, 0.8, 'stock mute is still available from idle');

  vm.runInContext('stopArcMute(); volumeMute.parent = volumeBar; hideLg(false); show(26, null, "volume", false); armArcMute(); lgMute(false);', scope);
  assert.strictEqual(volume.scale, 0.75, 'a native mute nested in volume must not inherit its zero scale');
  assert.strictEqual(mute.closes, 0, 'even a nested native mute is never closed by Glasshouse');
  done();
});

step('keeps an ARC wait separate from a level and only arms it while ARC is enabled', function (done) {
  var native = { restartClosingTimer: function () {}, closeView: function () {} };
  var view = { children: [native] };
  view.parent = { children: [view] };
  var starts = 0, stops = 0, shown = [];
  var bar = { armArcVolume: function () { starts++; }, hideLg: function () {},
    stopArcWait: function () { this.arcWaiting = false; stops++; },
    show: function (level) { shown.push(level); }, destroy: function () {} };
  var scope = vm.createContext({ Date: Date, views: { starfishVolume: view }, Qt: { createQmlObject: function () { return bar; } } });
  vm.runInContext(levelBar.filterShow('com.example.bar') + '\nvar value = {speakerBar: true};\n' + levelBar.filterConfig(), scope);
  var payload = function (v) { var configs = {}; configs[levelBar.SPEAKER_KEY] = v; return {configs:configs}; };
  scope.data = payload({ level: -1, waitArc: true });
  vm.runInContext('glasshouseSpeakerChanged(data)', scope);
  assert.strictEqual(bar.arcWaiting, true);
  assert.deepEqual(shown, [], 'selecting ARC itself draws nothing');
  vm.runInContext('glasshouseArmArcVolume()', scope);
  assert.strictEqual(starts, 1);
  scope.data = payload({ level: 24, at: Date.now() });
  vm.runInContext('glasshouseSpeakerChanged(data); glasshouseArmArcVolume()', scope);
  assert.deepEqual(shown, [24], 'only a confirmed report draws a number');
  assert.strictEqual(starts, 2, 'a real Dial key still reaches the renderer after the first report');
  assert.ok(stops > 0);
  vm.runInContext('value = {};\n' + levelBar.filterConfig(), scope);
  scope.data = payload({ level: -1, waitArc: true });
  vm.runInContext('glasshouseSpeakerChanged(data); glasshouseArmArcVolume()', scope);
  assert.strictEqual(starts, 2, 'Original with ARC disabled keeps native behavior');
  done();
});

step('an Original ARC volume key hides the placeholder before LG opens it, even without a prior level', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var methods = qml.slice(qml.indexOf('    function hideLgMute('), qml.indexOf('    Connections { target: bar.volumeBar'));
  function timer() { return { running: false, start: function () { this.running = true; }, stop: function () { this.running = false; } }; }
  var scope = vm.createContext({
    dialDisabledCue: false,
    originalArcKeys: true, dialRouteBlocked: false, dialSelectionPending: false, nativeArcIntro: false, dialRouteHoldingNative: false, arcConnectionIcon: false, originalArcCueHold: false, keepArcPlaceholderHidden: false, waitingForOriginalArcVolume: false, originalMuteHandOff: true, volumeStyle: 'original',
    tvLevel: false, speakerOwns: false, speakerLevel: -1, speakerMuted: false, nativeAudio: null, nativeArcMuted: false,
    lgHidden: false, lgScale: 1, opacity: 0, volumeBar: { exterior: true, scale: 0.75 },
    volumeMute: { isOpen: true }, arcWaiting: false, arcWaitSpent: false, arcFallback: timer(), arcEntryReady: timer(), arcMuteReply: timer(), arcKeyTicket: timer(),
    giveWay: function () {}, show: function () { throw new Error('no guessed level'); }
  });
  vm.runInContext(methods, scope);
  vm.runInContext('armArcVolume();', scope);
  assert.strictEqual(scope.volumeBar.scale, 0, 'hide before the LG opening, not on the CEC reply');
  assert.strictEqual(scope.arcFallback.running, true);
  vm.runInContext('waitingForOriginalArcVolume=true; lgVolume(false); lgVolume(true); finishFade();', scope);
  assert.strictEqual(scope.volumeBar.scale, 0, 'opening and an earlier fade cannot uncover the placeholder');
  assert.strictEqual(scope.opacity, 0, 'wait for a real receiver number');
  vm.runInContext('waitingForOriginalArcVolume=false; stopArcWait(false);', scope);
  assert.strictEqual(scope.volumeBar.scale, 0.75, 'a bounded fallback does not leave LG hidden');
  assert.ok(/interval: bar.dialMuted \? bar.nativeMuteHoldMs/.test(qml), 'only Dial mute uses the LG mute hold');
  assert.ok(/duration: bar.dialMuted \? bar.nativeMuteFadeMs/.test(qml), 'only Dial mute uses the LG mute transition');
  done();
});

step('a known ARC route hides the placeholder independently of timers or the first key', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var methods = qml.slice(qml.indexOf('    function hideLgMute('), qml.indexOf('    Connections { target: bar.volumeBar'));
  ['dial', 'original'].forEach(function (style) {
    var scope = vm.createContext({
      dialDisabledCue: false,
      volumeStyle: style, arcConnectionIcon: false, originalArcCueHold: false, keepArcPlaceholderHidden: true, dialRouteBlocked: false, dialSelectionPending: false, nativeArcIntro: false, dialRouteHoldingNative: false, nativeArcMuted: false,
      volumeBar: { scale: 0.75 }, volumeMute: null, lgHidden: false, lgScale: 1,
      nativeRoute: '', waitingForOriginalArcVolume: false, originalMuteHandOff: false, arcMuteReply: { running: false },
      dialMuteOwner: false, tvLevel: false, kind: 'volume', mode: 'lg', hideLgMute: function () {}
    });
    vm.runInContext(methods, scope);
    vm.runInContext('lgVolume(false); lgVolume(true); finishFade(); hideLg(false);', scope);
    assert.strictEqual(scope.volumeBar.scale, 0, 'LG cannot flash during a delayed first reply');
    vm.runInContext('hideLg(false, true);', scope);
    assert.strictEqual(scope.volumeBar.scale, 0.75, 'filter teardown restores LG');
  });
  done();
});

step('ARC keeps LG\'s native disabled icon only while there is no numeric OSD', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var method = qml.slice(qml.indexOf('    function hideLg(hide, forceRelease)'), qml.indexOf('    function closeWhileHidden('));
  var ctx = vm.createContext({ volumeStyle: 'original', dialDisabledCue: false, keepArcPlaceholderHidden: true, dialRouteHoldingNative: true,
    arcConnectionIcon: false, originalArcCueHold: false, volumeBar: { scale: 0.75 }, lgHidden: false, lgScale: 1 });
  vm.runInContext(method + '\nhideLg(true);', ctx);
  assert.strictEqual(ctx.volumeBar.scale, 0, 'the ARC placeholder is suppressed by default');
  vm.runInContext('arcConnectionIcon = true; hideLg(true);', ctx);
  assert.strictEqual(ctx.volumeBar.scale, 0.75, 'only the native disabled-icon phase may show');
  vm.runInContext('arcConnectionIcon = false; hideLg(false);', ctx);
  assert.strictEqual(ctx.volumeBar.scale, 0, 'when the cue ends the numeric-less popup still cannot flash in Dial');
  vm.runInContext('originalArcCueHold = true; hideLg(true);', ctx);
  assert.strictEqual(ctx.volumeBar.scale, 0.75, 'Original can leave the full native entrance timing alone');
  vm.runInContext('originalArcCueHold = false; hideLg(false);', ctx);
  assert.strictEqual(ctx.volumeBar.scale, 0, 'Original yields when the actual AVR level is ready');
  assert.ok(/property bool arcConnectionIcon: \(nativeArcOutput \|\| nativeArcIntro\) && nativeDisabledWidget/.test(qml));
  done();
});

step('a native disabled cue overrides the Dial transition mask only while needed', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var method = qml.slice(qml.indexOf('    function hideLg(hide, forceRelease)'), qml.indexOf('    function closeWhileHidden('));
  var clears = 0;
  var scope = vm.createContext({
    volumeStyle: 'dial', dialDisabledCue: false, nativeArcOutput: false, kind: 'volume', opacity: 1, routeNotice: false,
    arcConnectionIcon: false, originalArcCueHold: false, keepArcPlaceholderHidden: false, dialRouteHoldingNative: true,
    volumeBar: {scale: 0.75, isOpen: true}, lgHidden: false, lgScale: 1,
    clearVolume: function () { clears++; }, readNativeDialLevel: function () { return 28; }
  });
  vm.runInContext(method + '\nhideLg(true);', scope);
  assert.strictEqual(scope.volumeBar.scale, 0, 'an active transition still masks the previous numerals');
  scope.dialDisabledCue = true;
  vm.runInContext('updateDialDisabledCue(); hideLg(true); hideLg(true);', scope);
  assert.strictEqual(clears, 1, 'a stale Dial is removed when LG takes over');
  assert.strictEqual(scope.volumeBar.scale, 0.75, 'repeat volume keys cannot suppress the confirmed disabled glyph');
  scope.dialDisabledCue = false;
  vm.runInContext('updateDialDisabledCue();', scope);
  assert.strictEqual(scope.volumeBar.scale, 0, 'remask before returning to an output with a number');
  assert.ok(/!dialSelectionPending \|\| nativeRoute === dialSelectionFromRoute \|\| matchesDialRoute\(expectedDialRoute\)/.test(qml), 'the actual disabled glyph can show while the output notification is pending');
  done();
});

step('clearing the previous Dial does not close the LG item needed for the new glyph', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var method = qml.slice(qml.indexOf('    function closeWhileHidden('), qml.indexOf('    function armArcMute('));
  var volume = {isOpen: true, closes: 0, closeView: function () { this.closes++; }};
  var scope = vm.createContext({
    dialRouteHoldingNative: true, dialSelectionPending: false, dialDisabledCue: false, arcMuteReply: {running: false},
    originalMuteHandOff: false, waitingForOriginalArcVolume: false, dialMuteOwner: false, tvLevel: true,
    kind: 'volume', mode: 'dial', lgHidden: true, lgMuteHidden: false, volumeBar: volume,
    hideLg: function () {}
  });
  vm.runInContext(method + '\nfinishFade();', scope);
  assert.strictEqual(volume.closes, 0, 'native widget must stay open during the handoff even if Settings has not notified');
  scope.dialRouteHoldingNative = false;
  scope.dialDisabledCue = true;
  vm.runInContext('finishFade();', scope);
  assert.strictEqual(volume.closes, 0, 'the active disabled glyph is not forcibly closed');
  scope.dialDisabledCue = false;
  vm.runInContext('finishFade();', scope);
  assert.strictEqual(volume.closes, 1, 'ordinary numeric Dial fades still clean up the hidden bar');
  done();
});

step('a fresh receiver status after selecting ARC displays in either theme without a volume key', function (done) {
  ['original', 'dial'].forEach(function (style) {
    var shown = [], released = 0, now = Date.now(), key = levelBar.SPEAKER_KEY;
    var bar = {
      nativeRoute: 'external_arc', nativeArcOutput: true, nativeRouteAt: now - 200,
      dialRouteBlocked: style === 'dial', routeNotice: false, volumeBar: {},
      hideLg: function () {}, stopArcWait: function () { this.arcWaiting = false; },
      dialVolumeIntent: function () { this.dialRouteBlocked = false; released++; },
      show: function (level, _, kind, mute) { shown.push([level, kind, mute]); }
    };
    var view = { children: [] };
    view.parent = { children: [view] };
    var ctx = vm.createContext({ Date: Date, views: { starfishVolume: view }, Qt: {
      createQmlObject: function (s, p, name) { return name === 'glasshouseNativeAudio' ? null : bar; }
    } });
    vm.runInContext(levelBar.filterShow('test') + '\nvar value = {speakerBar:true,volumeOsdStyle:"' + style + '"};\n' + levelBar.filterConfig(), ctx);
    function send(level, at) { var c = {}; c[key] = {level:level, at:at}; ctx.p = { configs:c }; vm.runInContext('glasshouseSpeakerChanged(p);', ctx); }
    send(10, now - 250);
    assert.deepEqual(shown, [], 'an earlier route report does not qualify');
    send(28, now);
    assert.deepEqual(shown, [[28, 'volume', false]]);
    assert.strictEqual(released, style === 'dial' ? 1 : 0, 'only Dial needs to leave the silent transition');
  });
  done();
});

step('the visible round Dial caps fit inside the volume angle and 100 closes the ring', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var start = qml.indexOf('onPaint: {', qml.indexOf('objectName: "glasshouseDialArc"'));
  assert.ok(start >= 0);
  var paint = qml.slice(start + 'onPaint: {'.length, qml.indexOf('\n            }', start));
  var origin = Math.PI / 2, turn = Math.PI * 2;
  function near(a, b) { assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b); }
  function at(level) {
    var calls = [];
    var ctx = {};
    ['clearRect', 'beginPath', 'arc', 'closePath', 'stroke', 'fill'].forEach(function (method) {
      ctx[method] = function () { calls.push([method].concat(Array.prototype.slice.call(arguments))); };
    });
    vm.runInNewContext('(function(){' + paint + '})()', {
      bar: {s: 1}, width: 150, height: 150, arcLevel: level, arcColor: 'white',
      getContext: function () { return ctx; }
    });
    return { calls: calls, ctx: ctx };
  }
  assert.deepEqual(at(0).calls, [['clearRect', 0, 0, 150, 150]]);
  var low = at(1).calls;
  assert.strictEqual(low[3][0], 'fill');
  near(low[2][3], 65 * Math.sin(turn * 0.01 / 2));
  near(Math.atan2(low[2][2] - 75, low[2][1] - 75), origin + turn * 0.01 / 2);
  [2, 40, 98, 99, 99.5].forEach(function (level) {
    var painted = at(level), calls = painted.calls, arc = calls[2];
    var cap = Math.asin(painted.ctx.lineWidth / (2 * arc[3]));
    assert.strictEqual(painted.ctx.lineCap, 'round');
    assert.strictEqual(calls[3][0], 'stroke');
    near(arc[4] - cap, origin);
    near(arc[5] + cap, origin + turn * level / 100);
    assert.ok(arc[5] + cap < origin + turn, 'the ends cannot touch before full volume');
  });
  var full = at(100).calls;
  near(full[2][4], origin);
  near(full[2][5], origin + turn);
  assert.deepEqual(full.slice(3), [['closePath'], ['stroke']]);
  done();
});

step('a route Dial waits for LG and paints the confirmed arc without a zero animation', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var methods = qml.slice(qml.indexOf('    function dialOutputName('), qml.indexOf('    function dialVolumeIntent('));
  var reveals = 0, scope = vm.createContext({
    dialDisabledCue: false,
    Date: Date, nativeRoute: 'tv_speaker', nativeArcOutput: false, dialSelectionPending: false, nativeArcIntro: false, dialRouteNames: { tv_speaker: 'TV SPEAKER' },
    level: 68, opacity: 1, routeNotice: false, routeRevealPending: false, routeLevelKnown: false,
    volumeBar: { volumeBarVisible: true }, nativeAudio: { volume: -1, volumeMax: 100 },
    fade: { stop: function () {} }, hold: { stop: function () {}, restart: function () { reveals++; } },
    routeLabelFallback: { restart: function () {}, stop: function () {} }
  });
  vm.runInContext(methods + '\nshowDialOutput(); useLgDialRouteVolume();', scope);
  assert.strictEqual(scope.opacity, 0, 'do not draw a pending dash or a previous level');
  assert.strictEqual(reveals, 0);
  vm.runInContext('nativeAudio.volume = 28; useLgDialRouteVolume();', scope);
  assert.strictEqual(scope.level, 28, 'level is ready before revealing');
  assert.strictEqual(scope.opacity, 1);
  assert.strictEqual(reveals, 1);
  assert.ok(!/Behavior on .*ArcLevel|animatedArcLevel/.test(qml), 'every route draws the actual ring size without a transition');
  assert.ok(/visible: !bar\.routeNotice \|\| bar\.routeLevelKnown/.test(qml), 'unreadable outputs show just the label');
  done();
});

step('Dial uses each native volume event at once without accepting an ARC placeholder', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var methods = qml.slice(qml.indexOf('    function dialOutputName('), qml.indexOf('    function dialVolumeIntent('));
  var shown = [], syncs = 0, hidden = 0;
  var scope = vm.createContext({
    nativeRoute: 'tv_speaker', volumeStyle: 'dial', dialSelectionPending: false, dialRouteBlocked: false,
    routeNotice: false, nativeVolumeView: { available: true }, nativeArcOutput: false, nativeVolumeCause: '',
    volumeBar: {volumeBarVisible: true}, nativeAudio: {volume: 0, volumeMax: 100, muted: false, disabled: false},
    dialVolumeVisible: false, dialRouteUserVolume: false, nativeDialLevelRoute: '',
    show: function (level, style, which, muted) { shown.push([level, which, muted]); return true; },
    routeLevelSync: { restart: function () { syncs++; } },
    hideLg: function () { hidden++; }
  });
  vm.runInContext(methods + '\nnativeDialVolumeUpdated();', scope);
  assert.deepEqual(shown, [], 'initial idle update never opens the popup');
  scope.nativeVolumeCause = 'volumeUp';
  [20, 21, 22, 23].forEach(function (level) {
    scope.nativeAudio.volume = level;
    vm.runInContext('nativeDialVolumeUpdated();', scope);
  });
  assert.deepEqual(shown.map(function (v) { return v[0]; }), [20, 21, 22, 23], 'every event is displayed synchronously');
  assert.strictEqual(scope.speakerLabel, 'TV');
  assert.strictEqual(hidden, 4);
  assert.strictEqual(syncs, 0, 'stable volume does not wait on the handoff timer');
  assert.strictEqual(vm.runInContext('ownsNativeDialLevel()', scope), true);
  scope.dialSelectionPending = true;
  vm.runInContext('nativeDialVolumeUpdated();', scope);
  scope.dialSelectionPending = false;
  scope.routeNotice = true;
  scope.nativeVolumeCause = '';
  vm.runInContext('nativeDialVolumeUpdated();', scope);
  assert.strictEqual(syncs, 1, 'a normal route change retains its first-frame rules');
  scope.routeNotice = false;
  scope.nativeRoute = 'external_arc';
  scope.nativeArcOutput = true;
  scope.volumeBar.isOpen = true;
  vm.runInContext('nativeDialVolumeUpdated();', scope);
  scope.nativeArcOutput = false;
  scope.nativeRoute = 'external_optical';
  scope.volumeBar.volumeBarVisible = false;
  vm.runInContext('nativeDialVolumeUpdated();', scope);
  assert.strictEqual(shown.length, 4, 'no stale or unsupported native number is drawn');
  assert.strictEqual(vm.runInContext('ownsNativeDialLevel()', scope), false);
  done();
});

step('late server numeric samples do not turn back a Dial that is drawing direct', function (done) {
  var now = Date.now(), shown = [], cleared = 0, owns = true;
  var view = {children: []}; view.parent = {children: [view]};
  var bar = {
    nativeRoute: 'tv_speaker', nativeArcOutput: false, volumeBar: {}, nativeAudio: {muted: false},
    ownsNativeDialLevel: function () { return owns; },
    show: function (level, _, kind, muted) { shown.push([level, muted]); },
    hideLg: function () { cleared++; }
  };
  var ctx = vm.createContext({Date: Date, views: {starfishVolume: view}, Qt: {
    createQmlObject: function (_, owner, name) { return name === 'glasshouseNativeAudio' ? null : bar; }
  }});
  vm.runInContext(levelBar.filterShow('test') + '\nvar value={volumeOsdStyle:"dial"};\n' + levelBar.filterConfig(), ctx);
  function deliver(report) {
    var configs = {}; configs[levelBar.SPEAKER_KEY] = report;
    ctx.msg = {configs: configs};
    vm.runInContext('glasshouseSpeakerChanged(msg);', ctx);
  }
  function local(level, muted) {
    deliver({level: level, muted: muted, at: now, tv: {label:'TV', output:'tv_speaker', draw:true}});
  }
  local(20, false);
  local(20, true);
  deliver({level:-1, at:now});
  assert.deepEqual(shown, [], 'late numbers and stale mute cannot overwrite direct audio');
  assert.strictEqual(cleared, 0, 'the backup path cannot clear a verified display');
  bar.nativeAudio.muted = true;
  local(24, true);
  assert.deepEqual(shown, [[24, true]], 'a confirmed mute can use the existing path');
  bar.nativeAudio.muted = false;
  owns = false;
  local(26, false);
  assert.deepEqual(shown, [[24, true], [26, false]], 'fallback stays available when native audio is not usable');
  done();
});

step('ARC entry keeps an authenticated CEC reply until the LG audio route is ready', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var methods = qml.slice(qml.indexOf('    function queueArcEntryLevel('), qml.indexOf('    function lgVolume('));
  ['original', 'dial'].forEach(function (style) {
    var shown = [], intent = 0, at = Date.now();
    function timer() { return { running: false, start: function () { this.running = true; }, stop: function () { this.running = false; } }; }
    var scope = vm.createContext({
      Date: Date, volumeStyle: style, arcEnabled: true, arcWaiting: true, arcWaitStartedAt: at - 40,
      arcEntryLevel: -1, arcEntryReportedAt: 0, nativeArcOutput: false, nativeArcMuted: false,
      nativeAudio: { disabled: true }, nativeVolumeView: { available: true }, arcFallback: timer(), arcKeyTicket: timer(), arcEntryReady: timer(),
      hideLg: function () {}, dialVolumeIntent: function () { intent++; },
      show: function (level, _, which, muted) { shown.push([level, which, muted]); }
    });
    scope.now = at;
    vm.runInContext(methods, scope);
    assert.strictEqual(vm.runInContext('queueArcEntryLevel(12, now - 50)', scope), false, 'reject a number from before the ARC entry');
    assert.strictEqual(vm.runInContext('queueArcEntryLevel(36, now)', scope), true);
    vm.runInContext('nativeArcOutput = true; showArcEntryWhenReady();', scope);
    assert.deepEqual(shown, [], 'the no-audio transition must finish first');
    vm.runInContext('nativeAudio.disabled = false; showArcEntryWhenReady(); showArcEntryWhenReady();', scope);
    assert.deepEqual(shown, [[36, 'volume', false]], 'one initial display with the AVR level');
    assert.strictEqual(intent, style === 'dial' ? 1 : 0);
    assert.strictEqual(scope.arcEntryReady.running, false, 'no further polling after display');
  });
  done();
});

step('selected output notifies Dial before the native route but never opens it on startup', function (done) {
  var selected = [], n = Date.now();
  var bar = {
    dialSelectionPending: false, nativeArcIntro: false, nativeRoute: 'tv_speaker', nativeArcOutput: false, volumeBar: {},
    stageDialSelection: function (s) { selected.push(s); this.dialSelectionPending = true; },
    show: function () { throw new Error('the previous route must not repaint'); }
  };
  var child = { children: [] }; child.parent = { children: [child] };
  var ctx = vm.createContext({ Date: Date, views: { starfishVolume: child }, Qt: {
    createQmlObject: function (_, owner, name) { return name === 'glasshouseNativeAudio' ? null : bar; }
  } });
  vm.runInContext(levelBar.filterShow('test') + '\nvar value={volumeOsdStyle:"dial"};\n' + levelBar.filterConfig(),ctx);
  vm.runInContext('glasshouseSelectedOutputChanged({settings:{soundOutput:"tv_speaker"}});',ctx);
  assert.deepEqual(selected, []);
  vm.runInContext('glasshouseSelectedOutputChanged({settings:{soundOutput:"bt_soundbar"}});',ctx);
  assert.deepEqual(selected, ['bt_soundbar']);
  var c = {}; c[levelBar.SPEAKER_KEY] = { level: 48, at: n, tv: { label: 'TV', output: 'tv_speaker', draw: true } };
  ctx.msg = {configs:c};
  vm.runInContext('glasshouseSpeakerChanged(msg);',ctx);
  assert.strictEqual(bar.speakerLevel, -1, 'ignore late TV telemetry while the selection is pending');
  done();
});

step('one Dial owns a mute until unmute, on ARC or a TV-managed output', function (done) {
  var qml = levelBar.COMPOSITOR_BAR_QML;
  var show = qml.slice(qml.indexOf('    function show('), qml.indexOf('    function hide('));
  var methods = qml.slice(qml.indexOf('    function hideLgMute('), qml.indexOf('    Connections { target: bar.volumeBar'));
  [false, true].forEach(function (local) {
    var volume = { scale: 0.75, isOpen: false, closeView: function () {} };
    var mute = { scale: 0.8, isOpen: true, closes: 0, closeView: function () { this.closes++; } };
    var scope = vm.createContext({
      dialDisabledCue: false,
      tvLevel: local, dialRouteBlocked: false, dialSelectionPending: false, nativeArcIntro: false, dialRouteHoldingNative: false, arcConnectionIcon: false, originalArcCueHold: false, keepArcPlaceholderHidden: false, originalArcKeys: false, waitingForOriginalArcVolume: false, kind: 'volume', mode: 'lg', muted: false, level: 24,
      volumeStyle: 'dial', opacity: 0, nativeLook: true, rightEdge: true,
      speakerOwns: !local, speakerLevel: 24, speakerMuted: true, arcWaiting: false,
      originalMuteVisible: false, dialVolumeVisible: false, dialMuteOwner: false,
      lgHidden: false, lgMuteHidden: false, lgMuteScale: 1, lgScale: 1, volumeBar: volume, volumeMute: mute,
      arcMuteReply: { running: false }, arcFallback: { running: false }, originalMuteHandOff: false,
      giveWay: function () {}, fade: { stop: function () {} }, hold: { restart: function () {} }
    });
    vm.runInContext(methods + '\n' + show, scope);
    vm.runInContext(local ? 'show(24, null, "volume", true);' : 'lgMute(false);', scope);
    assert.strictEqual(scope.opacity, 1, 'the first mute still displays Dial');
    assert.strictEqual(mute.scale, 0);
    assert.strictEqual(volume.scale, 0, 'the immediate native popup is suppressed');
    vm.runInContext('opacity = 0; finishFade();', scope);
    assert.strictEqual(mute.scale, 0.8, 'fading the Dial releases only the separate native reminder');
    assert.strictEqual(volume.scale, 0, 'fading does not reveal the first native popup');
    assert.strictEqual(mute.closes, 0, 'do not close LG mute and trigger the view to reopen');
    vm.runInContext('lgMute(false); lgMute(true); show(24, null, "volume", true);', scope);
    assert.strictEqual(scope.opacity, 0, 'late native callbacks and repeated muted status cannot replay Dial');
    assert.strictEqual(mute.scale, 0.8, 'late reminder stays native without restarting Dial');
    vm.runInContext('hideLgMute(false);', scope);
    assert.strictEqual(mute.scale, 0.8, 'natural closure restores the native scale');
    vm.runInContext('speakerMuted = false; show(24, null, "volume", false);', scope);
    assert.strictEqual(scope.dialMuteOwner, false);
    assert.strictEqual(scope.muted, false, 'confirmed unmute still shows the level');
    vm.runInContext('speakerMuted = true; show(24, null, "volume", true);', scope);
    assert.strictEqual(scope.opacity, 1, 'a new mute after unmute works as before');
    vm.runInContext('stopDialMute();', scope);
    assert.strictEqual(mute.scale, 0.8, 'clear or a route change gives LG its scale back');
  });
  done();
});

next();
