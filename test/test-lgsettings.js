/**
 * test/test-lgsettings.js - LG's own settings as switches
 */

var assert = require('assert');
var lgs = require('../server/lib/lgsettings');

console.log('Running test-lgsettings.js ...');

// A B8-like TV: no screen saver ads, no smart tips, no Content Recommendation.
var stored = {
  general: { homePromotion: 'on', adCookie: 'on' },
  other: {},
  option: { livePromotion: 'off' }
};
var reads = 0, writes = [], cleared = 0;
var described = {};
var greyed = {};
var liveVolume = null;
var supportsWowcast = false, wowcastStatus = null, wowcastReadTtl;
var refuseWrite = false;
lgs.init({
  lunaCached: function (uri, payload, ttl, cb) {
    if (/Desc$/.test(uri)) return cb({ returnValue: true, results: described[payload.category] || [] });
    if (/getConfigs$/.test(uri)) return cb({ configs: { 'com.webos.service.wowplay.supportWowCast': supportsWowcast } });
    if (/getLatestConnectionInfo$/.test(uri)) {
      wowcastReadTtl = ttl;
      return cb(wowcastStatus);
    }
    reads++;
    cb({ returnValue: true, settings: stored[payload.category] || {} });
  },
  luna: function (uri, payload, cb) {
    if (/Desc$/.test(uri)) {
      var key = payload.keys[0];
      return cb({ returnValue: true, results: greyed[key] ? [{ key: key, ui: { active: false } }]
        : (described[payload.category] || []).filter(function (entry) { return entry.key === key; }) });
    }
    if (uri === 'com.webos.service.wowplay/p2pConnect') {
      writes.push({ uri: uri, payload: payload });
      return cb({ returnValue: true });
    }
    writes.push(payload);
    cb({ returnValue: !refuseWrite });
  },
  masterVolume: function (cb) { cb(liveVolume); },
  clearLunaCache: function () { cleared++; }
});

// 1. Only the rows the TV has come back, one read per category of the section
lgs.collect('promotions', function (r) {
  assert.strictEqual(r.ok, true);
  var ids = r.rows.map(function (x) { return x.id; });
  assert.deepEqual(ids, ['homePromotion', 'livePromotion']);
  assert.strictEqual(r.rows[0].on, true);
  assert.strictEqual(r.rows[1].on, false);
  assert.strictEqual(reads, 3);
  console.log('  ✓ a TV without a setting does not offer it');
});

// 2. Writing stores LG's value for the row, and drops cached reads
lgs.set('homePromotion', false, function (r) {
  assert.strictEqual(r.ok, true);
  assert.deepEqual(writes[0], { category: 'general', settings: { homePromotion: 'off' } });
  assert.strictEqual(cleared, 1);
  console.log('  ✓ a switch writes the value LG stores');
});

// 3. Choices and numbers take only their own values, and report the dimension
stored.other = { gameGenre: 'Standard', blackStabilizer: 10 };
stored.sound = { aigamesound: 'on' };
lgs.collect('game', function (r) {
  var by = {};
  r.rows.forEach(function (x) { by[x.id] = x; });
  assert.strictEqual(by.gameGenre.type, 'choice');
  assert.strictEqual(by.gameGenre.value, 'Standard');
  assert.strictEqual(by.blackStabilizer.min, 0);
  assert.strictEqual(by.aigamesound.on, true);
  assert.strictEqual(by.enableALLM, undefined, 'a key the TV lacks is left out');
});
lgs.set('gameGenre', 'FPS', function (r) { assert.strictEqual(r.ok, true); });
lgs.set('gameGenre', 'Racing', function (r) { assert.strictEqual(r.ok, false); });
lgs.set('blackStabilizer', 21, function (r) { assert.strictEqual(r.ok, false); });
lgs.set('blackStabilizer', 15, function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(writes.slice(1), [
  { category: 'other', settings: { gameGenre: 'FPS' } },
  { category: 'other', settings: { blackStabilizer: 15 } }
]);
console.log('  ✓ choices and numbers write only values the setting takes');

// 4. Choices and ranges follow what the TV describes; sound numbers write as
// JSON numbers even when factory defaults read back as text.
stored.sound = { soundMode: 'standard', audioBalance: '0' };
described.sound = [
  { key: 'soundMode', values: { arrayExt: [{ value: 'standard' }, { value: 'movie' }, { value: 'news', visible: false }] } },
  { key: 'audioBalance', values: { min: -50, max: 50 } }
];
lgs.collect(['sound'], function (r) {
  var by = {};
  r.rows.forEach(function (x) { by[x.id] = x; });
  assert.deepEqual(by.soundMode.choices.map(function (c) { return c.value; }), ['standard', 'movie']);
  assert.strictEqual(by.audioBalance.value, 0);
});
lgs.set('audioBalance', -5, function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(writes[writes.length - 1], { category: 'sound', settings: { audioBalance: -5 } });
console.log('  ✓ choices are the TV\'s own, and sound numbers write as JSON numbers');

// A value set outside the list is kept, by its own name
stored.sound.soundOutput = 'wisa_speaker';
lgs.collect(['sound'], function (r) {
  var out = r.rows.filter(function (x) { return x.id === 'soundOutput'; })[0];
  var last = out.choices[out.choices.length - 1];
  assert.deepEqual(last, { value: 'wisa_speaker', label: 'wisa_speaker' });
  assert.strictEqual(out.value, 'wisa_speaker');
});
console.log('  ✓ a value outside the list is shown by its own name');

// A per-port row gives way where the TV has the one setting, and a setting
// the TV has greyed out comes back marked so
stored.other = { uhdDeepColor: 'off', uhdDeepColorHDMI1: 'off' };
described.other = [{ key: 'uhdDeepColor', values: { arrayExt: [{ value: 'off' }, { value: '4k' }] }, ui: { active: false } }];
lgs.collect(['hdmi'], function (r) {
  var ids = r.rows.map(function (x) { return x.id; });
  assert.ok(ids.indexOf('deepColor') !== -1);
  assert.strictEqual(ids.indexOf('deepColorHDMI1'), -1, 'the per-port key is not shown beside the one setting');
  assert.strictEqual(r.rows[ids.indexOf('deepColor')].active, false);
});
stored.other = { uhdDeepColorHDMI1: 'on' };
described.other = [];
lgs.collect(['hdmi'], function (r) {
  assert.deepEqual(r.rows.map(function (x) { return x.id; }), ['deepColorHDMI1']);
  assert.strictEqual(r.rows[0].active, undefined);
});
console.log('  ✓ per-port rows give way to the one setting, and greyed-out settings say so');

// A greyed-out setting is not written, although the TV would store it
greyed.inputAudioFormatHDMI1 = true;
var before = writes.length;
lgs.set('audioFormatHDMI1', 'pcm', function (r) {
  assert.strictEqual(r.ok, false);
  assert.strictEqual(writes.length, before);
});
greyed = {};
console.log('  ✓ a greyed-out setting is refused rather than written');

// 5. Only rows in the table can be written
lgs.set('systemPin', true, function (r) {
  assert.strictEqual(r.ok, false);
  assert.strictEqual(writes.length, 4);
  console.log('  ✓ anything outside the table is refused');
});

// LG offers a distinct AI Sound Pro value while sharing sound mode over ARC.
(function () {
  var previousSound = stored.sound;
  var previousDesc = described.sound;
  stored.sound = { soundOutput: 'external_arc', soundMode: 'aiSound_soundbar', soundModeSync: 'on' };
  described.sound = [{ key: 'soundMode', values: { arrayExt: [
    { value: 'aiSoundPlus', visible: false, active: false },
    { value: 'aiSound_soundbar', visible: true, active: true },
    { value: 'standard', visible: true, active: true }
  ] } }];
  lgs.collect('sound', function (r) {
    var mode = r.rows.filter(function (row) { return row.id === 'soundMode'; })[0];
    assert.strictEqual(mode.value, 'aiSound_soundbar');
    assert.deepEqual(mode.choices.map(function (c) { return { value: c.value, label: c.label }; }), [
      { value: 'aiSound_soundbar', label: 'AI Sound Pro' },
      { value: 'standard', label: 'Standard' }
    ]);
  });
  lgs.set('soundMode', 'aiSound_soundbar', function (r) { assert.strictEqual(r.ok, true); });
  assert.deepEqual(writes[writes.length - 1], { category: 'sound', settings: { soundMode: 'aiSound_soundbar' } });
  described.sound = [];
  lgs.collect('sound', function (r) {
    var mode = r.rows.filter(function (row) { return row.id === 'soundMode'; })[0];
    var current = mode.choices.filter(function (choice) { return choice.value === mode.value; })[0];
    assert.deepEqual(current, { value: 'aiSound_soundbar', label: 'AI Sound Pro', active: false });
  });
  lgs.set('soundMode', 'aiSound_soundbar', function (r) { assert.strictEqual(r.ok, false); });
  stored.sound = previousSound;
  described.sound = previousDesc;
  console.log('  ✓ ARC sound mode uses the AI Sound Pro label and follows availability');
})();

// The sound outputs read as the names module names them everywhere else
var names = require('../server/lib/names');
lgs.ROWS.filter(function (x) { return x.id === 'soundOutput'; })[0].choices.forEach(function (c) {
  assert.strictEqual(c.label, names.soundOutput(c.value).display, c.value);
});
console.log('  ✓ the sound outputs have the names module\'s English');

(function () {
  var previous = stored.sound;
  function checkLabel(setting, liveRoute, expected, badge) {
    stored.sound = { soundOutput: setting };
    liveVolume = liveRoute ? { soundOutput: liveRoute } : null;
    lgs.collect('sound', function (result) {
      var row = result.rows.filter(function (r) { return r.id === 'soundOutput'; })[0];
      assert.strictEqual(row.value, setting);
      assert.strictEqual(row.choices.filter(function (choice) { return choice.value === setting; })[0].label, expected);
      assert.strictEqual(row.badge, badge);
    });
  }
  checkLabel('tv_speaker_external_arc', 'tv_speaker_external_arc_harmony', 'TV Speaker + HDMI ARC', 'WOW Orchestra');
  checkLabel('tv_speaker_external_arc', 'tv_speaker_external_arc', 'TV Speaker + HDMI ARC');
  checkLabel('tv_speaker_external_arc', 'tv_speaker_wow_cast', 'TV Speaker + HDMI ARC');
  checkLabel('tv_speaker_external_arc', null, 'TV Speaker + HDMI ARC');
  checkLabel('tv_speaker_wow_cast', 'tv_speaker_wow_cast', 'TV Speaker + WOWCAST', 'WOW Orchestra');
  checkLabel('wow_cast', 'tv_speaker_wow_cast', 'LG WOWCAST', 'WOW Orchestra');
  checkLabel('wow_cast', 'wow_cast', 'LG WOWCAST');
  checkLabel('wow_cast', 'tv_speaker_external_arc_harmony', 'LG WOWCAST');
  stored.sound = previous;
  liveVolume = null;
  console.log('  ✓ the WOW Orchestra badge follows the live mode and preserves the output label and setting key');
})();

(function () {
  var previous = stored.sound;
  function checkMode(output, liveRoute, soundbarMode) {
    stored.sound = { soundOutput: output, soundMode: 'standard' };
    liveVolume = liveRoute ? { soundOutput: liveRoute } : null;
    lgs.collect('sound', function (r) {
      var mode = r.rows.filter(function (row) { return row.id === 'soundMode'; })[0];
      assert.strictEqual(mode.title, 'Sound mode');
      assert.strictEqual(mode.value, 'standard');
      assert.strictEqual(mode.soundbarMode, soundbarMode);
    });
  }
  checkMode('external_arc', 'external_arc_sound_mode_sync', true);
  checkMode('external_arc', 'external_arc');
  checkMode('external_arc', 'external_arc_sound_alive');
  checkMode('external_arc', null);
  checkMode('tv_speaker', 'external_arc_sound_mode_sync');
  checkMode('wow_cast', 'wow_cast', true);
  checkMode('wow_cast', 'tv_speaker_wow_cast');
  checkMode('tv_speaker_external_arc', 'tv_speaker_external_arc_harmony');
  stored.sound = previous;
  liveVolume = null;
  console.log('  ✓ the mode targets the soundbar only on a matching live route');
})();

(function () {
  var previous = stored.sound;
  var dfs = 'Wi-Fi is connected to 5Ghz DFS';
  var device = { state: 'disconnected', p2pAddress: '02:00:00:00:00:01', orchestraDevice: true };
  stored.sound = { soundOutput: 'external_arc' };
  supportsWowcast = true;
  wowcastStatus = { returnValue: true, connectable: false, reason: dfs, device: device };
  function wirelessChoices(cb) {
    lgs.collect('sound', function (r) {
      var row = r.rows.filter(function (x) { return x.id === 'soundOutput'; })[0];
      assert.strictEqual(row.value, 'external_arc');
      cb(row.choices.filter(function (c) { return /wow_cast$/.test(c.value); }), row.wowcastConnection);
    });
  }
  wirelessChoices(function (choices) {
    assert.deepEqual(choices, [
      { value: 'wow_cast', label: 'LG WOWCAST', active: false, reason: dfs },
      { value: 'tv_speaker_wow_cast', label: 'TV Speaker + WOWCAST', active: false, reason: dfs }
    ]);
  });
  var before = writes.length;
  lgs.set('soundOutput', 'wow_cast', function (r) {
    assert.deepEqual(r, { ok: false, error: dfs });
    assert.strictEqual(wowcastReadTtl, 0);
    assert.strictEqual(writes.length, before);
  });
  wowcastStatus = { returnValue: true, connectable: true, device: {} };
  wirelessChoices(function (choices) {
    assert.deepEqual(choices, [], 'WOWCAST stays hidden until LG has paired a soundbar');
  });
  wowcastStatus.connectable = false;
  wowcastStatus.reason = dfs;
  wirelessChoices(function (choices) {
    assert.deepEqual(choices, [], 'an unpaired TV does not show a wireless blocker');
  });
  lgs.set('soundOutput', 'wow_cast', function (r) {
    assert.strictEqual(r.ok, false);
    assert.ok(/Pair a soundbar/.test(r.error), r.error);
    assert.strictEqual(writes.length, before);
  });
  wowcastStatus = { returnValue: true, connectable: true, device: { p2pRequesting: device.p2pAddress } };
  var connecting = 'Connecting to LG WOWCAST…';
  wirelessChoices(function (choices, status) {
    assert.deepEqual(choices, [], 'a request alone does not make an unpaired output selectable');
    assert.deepEqual(status, { detail: connecting });
  });
  wowcastStatus.device = device;
  ['registering', 'connecting'].forEach(function (state) {
    device.state = state;
    wirelessChoices(function (choices, status) {
      assert.deepEqual(status, { detail: connecting });
      assert.strictEqual(choices.length, 2);
      choices.forEach(function (choice) {
        assert.strictEqual(choice.active, false);
        assert.strictEqual(choice.reason, undefined);
      });
    });
    lgs.set('soundOutput', 'wow_cast', function (r) {
      assert.deepEqual(r, { ok: false, error: connecting });
      assert.strictEqual(writes.length, before);
    });
  });
  device.state = 'disconnected';
  wirelessChoices(function (choices, status) {
    assert.strictEqual(status, undefined);
    assert.strictEqual(choices.length, 2);
    choices.forEach(function (choice) { assert.strictEqual(choice.active, undefined); });
  });
  lgs.set('soundOutput', 'tv_speaker_wow_cast', function (r) {
    assert.strictEqual(r.ok, true);
    assert.deepEqual(writes[writes.length - 1], {
      uri: 'com.webos.service.wowplay/p2pConnect',
      payload: { address: device.p2pAddress, soundOutput: 'tv_speaker_wow_cast' }
    });
  });
  device.state = 'connected';
  device.p2pRequesting = device.p2pAddress;
  wirelessChoices(function (choices, status) { assert.strictEqual(status, undefined); });
  lgs.set('soundOutput', 'wow_cast', function (r) {
    assert.strictEqual(r.ok, true);
    assert.deepEqual(writes[writes.length - 1], { category: 'sound', settings: { soundOutput: 'wow_cast' } });
  });
  var say = require('../server/lib/say');
  say.init(require('path').join(__dirname, '..', 'server', 'assets', 'i18n'));
  refuseWrite = true;
  lgs.set('soundOutput', 'wow_cast', function (r) {
    assert.strictEqual(r.ok, false);
    var translated = JSON.parse(say.translateBody(JSON.stringify(r), 'es'));
    assert.strictEqual(translated.error, 'El televisor no aceptó el cambio.');
  });
  refuseWrite = false;
  supportsWowcast = false;
  wirelessChoices(function (choices) { assert.deepEqual(choices, []); });
  stored.sound = previous;
  wowcastStatus = null;
  console.log('  ✓ WOWCAST choices and writes follow LG’s connection status');
})();

(function () {
  var previousSound = stored.sound;
  var previousDesc = described.sound;
  stored.sound = { soundOutput: 'external_optical' };
  described.sound = [];
  function opticalChoices() {
    var optical;
    lgs.collect('sound', function (r) {
      var output = r.rows.filter(function (row) { return row.id === 'soundOutput'; })[0];
      optical = output.choices.filter(function (choice) {
        return choice.value === 'external_optical' || choice.value === 'tv_external_speaker';
      });
    });
    return optical;
  }
  assert.deepEqual(opticalChoices().map(function (choice) { return choice.value; }), ['external_optical']);
  var supported = { value: 'tv_external_speaker', active: true, visible: true };
  described.sound = [{ key: 'soundOutput', values: { arrayExt: [{ value: 'external_optical' }, supported] } }];
  assert.deepEqual(opticalChoices().map(function (choice) { return choice.label; }), ['Optical', 'TV Speaker + Optical']);
  lgs.set('soundOutput', 'tv_external_speaker', function (r) { assert.strictEqual(r.ok, true); });
  assert.deepEqual(writes[writes.length - 1], { category: 'sound', settings: { soundOutput: 'tv_external_speaker' } });
  supported.active = false;
  assert.strictEqual(opticalChoices().length, 1);
  var before = writes.length;
  lgs.set('soundOutput', 'tv_external_speaker', function (r) { assert.strictEqual(r.ok, false); });
  assert.strictEqual(writes.length, before);
  stored.sound.soundOutput = 'tv_external_speaker';
  assert.strictEqual(opticalChoices()[1].active, false, 'keep a current route readable when LG stops offering it');
  stored.sound = previousSound;
  described.sound = previousDesc;
  console.log('  ✓ combined Optical is offered and writable only when LG describes it');
})();

// 6. Picture: what the TV describes decides the rows, their values and ranges
var pic = {
  picture: { pictureMode: 'cinema', contrast: 85, backlight: '80', energySaving: 'off', superResolution: 'off',
    hdrDynamicToneMapping: 'on', blackLevel: { ntsc: 'auto', pal: 'auto' }, skinColor: '0', edgeEnhancer: 'on',
    pictureSettingModified: { cinema: false, vivid: true } },
  aspectRatio: { arcMenuBySystem: 'off' }
};
var picDesc = {
  pictureMode: { values: { arrayExt: [{ value: 'vivid' }, { value: 'cinema' }, { value: 'hdrCinema', visible: false }] } },
  contrast: { values: { range: { min: 0, max: 100, interval: 1 } } },
  energySaving: { values: { arrayExt: [{ value: 'auto' }, { value: 'off' }, { value: 'screen_off' }] } },
  superResolution: { values: { arrayExt: [{ value: 'off' }, { value: 'low' }, { value: 'ultra' }] } },
  hdrDynamicToneMapping: { values: { arrayExt: [{ value: 'on' }, { value: 'off' }] }, ui: { visible: false } },
  truMotionMode: { values: { arrayExt: [{ value: 'off' }, { value: 'cinemaClear' }] } },
  gamma: { values: { arrayExt: [{ value: 'low' }] }, ui: { active: false } },
  skinColor: { values: { range: { min: -5, max: 5 } } },
  backlight: { values: { range: { min: 0, max: 100 } } }
};
var picWrites = [], asked = [], onScreen = 'default', onMode = 'cinema';
function picDescribe(payload) {
  return { returnValue: false, results: payload.keys.filter(function (k) { return picDesc[k]; })
    .map(function (k) { return { key: k, values: picDesc[k].values, ui: picDesc[k].ui || {} }; }) };
}
function picRead(payload) {
  asked.push(payload);
  if (payload.app_id) return { returnValue: true, settings: payload.app_id === 'com.webos.app.hdmi4' ? { truMotionMode: 'off', arcPerApp: 'original' } : {} };
  return { returnValue: true, settings: pic[payload.category] || {}, dimension: { input: onScreen, pictureMode: onMode } };
}
lgs.init({
  lunaCached: function (uri, payload, ttl, cb) {
    if (/getForegroundAppInfo$/.test(uri)) return cb({ appId: 'com.webos.app.hdmi4' });
    cb(/Desc$/.test(uri) ? picDescribe(payload) : picRead(payload));
  },
  luna: function (uri, payload, cb) {
    if (/getForegroundAppInfo$/.test(uri)) return cb({ appId: 'com.webos.app.hdmi4' });
    if (/Desc$/.test(uri)) return cb(picDescribe(payload));
    if (/getSystemSettings$/.test(uri)) return cb(picRead(payload));
    picWrites.push(payload);
    cb({ returnValue: true });
  },
  clearLunaCache: function () {}
});
lgs.collect('picture', function (r) {
  var by = {};
  r.rows.forEach(function (x) { by[x.id] = x; });
  assert.deepEqual(by.pictureMode.choices.map(function (c) { return c.label; }), ['Vivid', 'Cinema']);
  assert.deepEqual([by.contrast.min, by.contrast.max], [0, 100]);
  assert.deepEqual(by.energySaving.choices.map(function (c) { return c.value; }), ['auto', 'off']);
  assert.deepEqual(by.superResolution.choices.map(function (c) { return c.label; }), ['Off', 'Low', 'Ultra']);
  assert.strictEqual(by.skinColor.value, 0);
  assert.strictEqual(by.backlight.value, 80, 'a number kept as text reads as a number');
  assert.strictEqual(by.hdrDynamicToneMapping, undefined, 'a setting LG hides is left out');
  assert.strictEqual(by.blackLevel, undefined, 'Video Range kept per colour system, with none on screen known, is left out');
  assert.strictEqual(by.edgeEnhancer, undefined, 'a key the TV keeps but does not describe is left out');
  assert.strictEqual(by.truMotionMode.value, 'off');
  assert.strictEqual(by.arcPerApp.value, 'original');
  assert.deepEqual(r.dimensions.picture, { input: 'default', pictureMode: 'cinema' });
  assert.ok(asked.some(function (a) { return a.category === 'aspectRatio' && a.app_id === 'com.webos.app.hdmi4'; }));
});
console.log('  ✓ picture rows take their choices, ranges and visibility from the TV');

// A TV that describes none of its picture settings gets no Picture rows.
var allDesc = picDesc;
picDesc = {};
lgs.collect('picture', function (r) {
  assert.deepEqual(r.rows, [], 'nothing offered without LG\'s own choices and ranges');
});
picDesc = allDesc;
console.log('  ✓ without a description of the picture settings, none are offered');

// LG marks the mode as adjusted, as its own app does, and only once
lgs.set('contrast', 80, function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(picWrites[0], { category: 'picture', settings: { contrast: 80, pictureSettingModified: { cinema: true, vivid: true } } });
pic.picture.pictureSettingModified.cinema = true;
lgs.set('contrast', 81, function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(picWrites[1], { category: 'picture', settings: { contrast: 81 } });
lgs.set('contrast', 101, function (r) { assert.strictEqual(r.ok, false); });
lgs.set('energySaving', 'screen_off', function (r) { assert.strictEqual(r.ok, false); });
lgs.set('gamma', 'low', function (r) { assert.strictEqual(r.ok, false); });
picDesc.contrast.ui = { visible: false };
lgs.set('contrast', 80, function (r) { assert.strictEqual(r.ok, false); });
delete picDesc.contrast.ui;
picDesc.superResolution.values.arrayExt[1].active = false;
lgs.set('superResolution', 'low', function (r) { assert.strictEqual(r.ok, false); });
delete picDesc.superResolution.values.arrayExt[1].active;
assert.strictEqual(picWrites.length, 2, 'hidden settings and inactive choices are not written');
lgs.set('pictureMode', 'hdrCinema', function (r) { assert.strictEqual(r.ok, false); });
lgs.set('pictureMode', 'vivid', function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(picWrites[2], { category: 'picture', settings: { pictureMode: 'vivid' } });
console.log('  ✓ picture writes mark the mode, and refuse values, ranges and locks the TV does not allow');

// Per-app settings are written for the app on screen, and Gallery is left alone
lgs.set('truMotionMode', 'cinemaClear', function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(picWrites[3], { category: 'picture', settings: { truMotionMode: 'cinemaClear' }, current_app: true });
onScreen = 'gallery';
lgs.set('contrast', 70, function (r) { assert.strictEqual(r.ok, false); });
assert.strictEqual(picWrites.length, 4);
console.log('  ✓ per-app settings are written as LG writes them, and Gallery is not changed');

// Colour management: where Dynamic colour offers User Selection it is Colour
// adjustment, heads the colours and turns them on; Game mode greys them out.
pic.picture.dynamicColor = 'off';
pic.picture.colorManagementSaturationGreen = 0;
picDesc.dynamicColor = { values: { arrayExt: [{ value: 'off' }, { value: 'low' }, { value: 'user' }] } };
picDesc.colorManagementSaturationGreen = { values: { range: { min: -30, max: 30 } } };
function cmsRows(cb) {
  lgs.collect('picture', function (r) {
    var by = {};
    r.rows.forEach(function (x) { by[x.id] = x; });
    cb(by);
  });
}
cmsRows(function (by) {
  assert.strictEqual(by.dynamicColor.group, 'cms', 'Colour adjustment heads the colours');
  assert.strictEqual(by.dynamicColor.title, 'Colour adjustment');
  assert.deepEqual([by.cmsSaturationGreen.active, by.cmsSaturationGreen.inactive], [false, 'colourAdjustment']);
});
pic.picture.dynamicColor = 'user';
cmsRows(function (by) {
  assert.strictEqual(by.cmsSaturationGreen.active, undefined, 'User Selection turns the colours on');
});
onMode = 'game';
cmsRows(function (by) {
  assert.deepEqual([by.cmsSaturationGreen.active, by.cmsSaturationGreen.inactive], [false, 'game']);
  assert.strictEqual(by.dynamicColor.active, undefined, 'Colour adjustment itself stays usable');
});
onMode = 'cinema';
picDesc.dynamicColor = { values: { arrayExt: [{ value: 'off' }, { value: 'low' }] } };
pic.picture.dynamicColor = 'off';
cmsRows(function (by) {
  assert.strictEqual(by.dynamicColor.group, 'colour', 'without User Selection it stays Dynamic colour');
  assert.strictEqual(by.cmsSaturationGreen.active, undefined);
});
console.log('  ✓ colour management follows Colour adjustment, and is greyed out in Game mode');

// 7. The sound category read whole can lag a change made since: a G5 on webOS
// 10.3 reported Digital Sound Output as auto there, and passThrough to a read
// that names the key, as LG's menu showed. The named read wins.
var current = { soundOutput: 'external_arc', soundOutputDigital: 'passThrough' };
var named = [];
lgs.init({
  lunaCached: function (uri, payload, ttl, cb) {
    if (/Desc$/.test(uri)) return cb({ returnValue: true, results: [] });
    if (payload.keys) {
      named.push(payload.keys);
      var settings = {};
      payload.keys.forEach(function (k) { if (current[k] !== undefined) settings[k] = current[k]; });
      return cb({ returnValue: true, settings: settings });
    }
    cb({ returnValue: true, settings: { soundOutput: 'external_arc', soundOutputDigital: 'auto', soundMode: 'standard' } });
  },
  luna: function (uri, payload, cb) { cb({ returnValue: true }); },
  clearLunaCache: function () {}
});
lgs.collect(['sound'], function (r) {
  var by = {};
  r.rows.forEach(function (x) { by[x.id] = x; });
  assert.strictEqual(by.soundOutputDigital.value, 'passThrough');
  assert.strictEqual(by.soundMode.value, 'standard', 'a key the named read leaves out keeps its whole-category value');
  assert.strictEqual(named.length, 2);
  var sortedBatches = named.map(function (b) { return b.slice().sort(); }).sort(function (a, b) { return b.length - a.length; });
  assert.deepEqual(sortedBatches, [['soundMode', 'soundOutput'], ['soundOutputDigital']],
    'soundOutputDigital is read alone (#1118), and only keys the whole read returned are named');
});
// A failed named read leaves the whole-category values.
lgs.init({
  lunaCached: function (uri, payload, ttl, cb) {
    if (/Desc$/.test(uri)) return cb({ returnValue: true, results: [] });
    if (payload.keys) return cb({ returnValue: false });
    cb({ returnValue: true, settings: { soundOutputDigital: 'auto' } });
  },
  luna: function (uri, payload, cb) { cb({ returnValue: true }); },
  clearLunaCache: function () {}
});
lgs.collect(['sound'], function (r) {
  assert.strictEqual(r.rows.filter(function (x) { return x.id === 'soundOutputDigital'; })[0].value, 'auto');
});
console.log('  ✓ sound settings read by name win over a stale whole-category read');

// LG's log upload settings are true/false, not 'on'/'off', and an off is held:
// a C5 on webOS 11.2 had dbgLogUpload true again after each start, written by
// PmLogDaemon from LG's answer.
var os = require('os'), fs = require('fs'), path = require('path');
var heldDir = path.join(os.tmpdir(), 'lgs-held-' + process.pid);
fs.mkdirSync(heldDir);
var optionStore = { dbgLogUpload: true, faultLogUpload: false, livePromotion: 'off' };
var uploadWrites = [];
lgs.init({
  stateDir: heldDir,
  lunaCached: function (uri, payload, ttl, cb) {
    if (/Desc$/.test(uri)) return cb({ returnValue: true, results: [] });
    cb({ returnValue: true, settings: payload.category === 'option' ? optionStore : {} });
  },
  luna: function (uri, payload, cb) {
    if (/Desc$/.test(uri)) return cb({ returnValue: true, results: [] });
    if (/getSystemSettings$/.test(uri)) {
      var s = {};
      (payload.keys || []).forEach(function (k) { s[k] = optionStore[k]; });
      return cb({ returnValue: true, settings: s });
    }
    uploadWrites.push(payload);
    for (var k in payload.settings) optionStore[k] = payload.settings[k];
    cb({ returnValue: true });
  },
  clearLunaCache: function () {}
});
lgs.collect(['promotions', 'uploads'], function (r) {
  var by = {};
  r.rows.forEach(function (x) { by[x.id] = x; });
  assert.strictEqual(by.dbgLogUpload.on, true);
  assert.strictEqual(by.dbgLogUpload.section, 'uploads');
  assert.strictEqual(by.faultLogUpload.on, false);
  assert.strictEqual(by.livePromotion.on, false, 'the promotions rows come with them');
});
lgs.reapply(function () {
  assert.strictEqual(uploadWrites.length, 0, 'nothing held yet, nothing written');
});
lgs.set('dbgLogUpload', false, function (r) { assert.strictEqual(r.ok, true); });
assert.deepEqual(uploadWrites, [{ category: 'option', settings: { dbgLogUpload: false } }], 'written as the boolean LG stores');
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(heldDir, 'lgsettings-held.json'), 'utf8')), { dbgLogUpload: false });
// LG writes it back at boot; reapply puts the owner's off back, and only then.
optionStore.dbgLogUpload = true;
lgs.reapply(function () {
  assert.deepEqual(uploadWrites[1], { category: 'option', settings: { dbgLogUpload: false } }, 'put back off');
  assert.strictEqual(optionStore.dbgLogUpload, false);
  lgs.reapply(function () {
    assert.strictEqual(uploadWrites.length, 2, 'nothing written while it is still off');
    // Switching it back on releases the hold to LG.
    lgs.set('dbgLogUpload', true, function (r) { assert.strictEqual(r.ok, true); });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(heldDir, 'lgsettings-held.json'), 'utf8')), {});
    optionStore.dbgLogUpload = false;
    lgs.reapply(function () {
      assert.strictEqual(uploadWrites.length, 3, 'no hold after switching back on');
      try { fs.unlinkSync(path.join(heldDir, 'lgsettings-held.json')); fs.rmdirSync(heldDir); } catch (e) {}
      console.log('  ✓ the log upload settings read and write as true/false, and an off is put back when LG switches it on again');
    });
  });
});

// The pointer's speed and size, as a C2 and a B8 keep them in option.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  var written = [];
  var option = { livePromotion: 'off', pointerSpeed: 'normal', pointerSize: 'small', pointerShape: 'auto', pointerAlignment: 'off' };
  var desc = [
    { key: 'pointerSpeed', values: { arrayExt: [{ value: 'slow' }, { value: 'normal' }, { value: 'fast' }] } },
    { key: 'pointerSize', values: { arrayExt: [{ value: 'small' }, { value: 'medium' }, { value: 'large' }] } }
  ];
  fresh.init({
    lunaCached: function (uri, payload, ttl, cb) {
      if (/Desc$/.test(uri)) return cb({ returnValue: true, results: payload.category === 'option' ? desc : [] });
      cb({ returnValue: true, settings: payload.category === 'option' ? option : {} });
    },
    luna: function (uri, payload, cb) {
      if (/Desc$/.test(uri)) return cb({ returnValue: true, results: desc.filter(function (x) { return x.key === payload.keys[0]; }) });
      written.push(payload);
      cb({ returnValue: true });
    },
    clearLunaCache: function () {}
  });
  var seen = null;
  fresh.collect('pointer', function (r) { seen = r; });
  assert.deepEqual(seen.rows.map(function (x) { return x.id; }), ['pointerSpeed', 'pointerSize']);
  assert.strictEqual(seen.rows[0].value, 'normal');
  assert.deepEqual(seen.rows[1].choices.map(function (c) { return c.value; }), ['small', 'medium', 'large']);
  fresh.set('pointerSize', 'large', function (r) { assert.strictEqual(r.ok, true); });
  fresh.set('pointerSpeed', 'turbo', function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(written, [{ category: 'option', settings: { pointerSize: 'large' } }]);
  // A TV that keeps the keys but describes them as not shown offers neither.
  desc = [
    { key: 'pointerSpeed', ui: { visible: false }, values: desc[0].values },
    { key: 'pointerSize', ui: { visible: false }, values: desc[1].values }
  ];
  fresh.collect('pointer', function (r) { seen = r; }, 1, 1);
  assert.deepEqual(seen.rows, []);
  fresh.set('pointerSize', 'medium', function (r) { assert.strictEqual(r.ok, false); });
  assert.strictEqual(written.length, 1);
  console.log('  ✓ the pointer\'s speed and size are offered where the TV shows them, and write only LG\'s values');
})();

// Descriptions may be kept longer than the values, never shorter.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  var ttls = {};
  fresh.init({
    lunaCached: function (uri, payload, ttl, cb) {
      var kind = /Desc$/.test(uri) ? 'desc' : 'value';
      (ttls[kind] = ttls[kind] || []).push(ttl);
      if (kind === 'desc') return cb({ returnValue: true, results: [{ key: 'hbbTV', ui: { active: true, visible: true } }] });
      cb({ returnValue: true, settings: { hbbTV: 'on' } });
    },
    luna: function (uri, payload, cb) { cb({ returnValue: true }); },
    clearLunaCache: function () {}
  });
  fresh.collect('hbbtv', function () {}, 0, 600000);
  assert.ok(ttls.value.every(function (t) { return t === 30000; }));
  assert.ok(ttls.desc.length && ttls.desc.every(function (t) { return t === 600000; }));
  ttls = {};
  fresh.collect('hbbtv', function () {}, 45000, 10000);
  assert.ok(ttls.desc.every(function (t) { return t === 45000; }));
  ttls = {};
  fresh.collect('hbbtv', function () {});
  assert.ok(ttls.desc.every(function (t) { return t === 30000; }));
  console.log('  ✓ descriptions are kept as long as asked, and never less than the values');
})();

// AV sync bypass reads on/off, writes to sound, and stays absent when missing.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  var soundState = { soundOutput: 'tv_speaker', avSyncBypass: 'off' };
  var written = [];
  fresh.init({
    lunaCached: function (uri, payload, ttl, cb) {
      if (/Desc$/.test(uri)) return cb({ returnValue: true, results: [] });
      cb({ returnValue: true, settings: payload.category === 'sound' ? soundState : {} });
    },
    luna: function (uri, payload, cb) {
      if (/Desc$/.test(uri)) return cb({ returnValue: true, results: [] });
      written.push(payload);
      cb({ returnValue: true });
    },
    clearLunaCache: function () {}
  });
  fresh.collect(['sound'], function (r) {
    var row = r.rows.filter(function (x) { return x.id === 'avSyncBypass'; })[0];
    assert.ok(row, 'avSyncBypass row offered when present');
    assert.strictEqual(row.section, 'sound');
    assert.strictEqual(row.on, false);
  });
  fresh.set('avSyncBypass', true, function (r) { assert.strictEqual(r.ok, true); });
  fresh.set('avSyncBypass', false, function (r) { assert.strictEqual(r.ok, true); });
  assert.deepEqual(written, [
    { category: 'sound', settings: { avSyncBypass: 'on' } },
    { category: 'sound', settings: { avSyncBypass: 'off' } }
  ]);
  soundState = { soundOutput: 'tv_speaker' };
  fresh.collect(['sound'], function (r) {
    assert.strictEqual(r.rows.some(function (x) { return x.id === 'avSyncBypass'; }), false, 'absent when TV lacks key');
  });
  console.log('  ✓ AV sync bypass reads on/off, writes to sound, and is omitted when absent');
})();

// webOS 4 and 5 report the colour temperature slider and list both as visible in
// every mode; LG's menu has one or the other by picture mode (#3133).
(function () {
  var shown = { visible: true, active: true };
  var listDesc = { values: { arrayExt: ['cool', 'medium', 'warm1', 'warm2', 'warm3'].map(function (v) { return { value: v }; }) }, ui: shown };
  function temperature(webos, mode, without) {
    delete require.cache[require.resolve('../server/lib/lgsettings')];
    var fresh = require('../server/lib/lgsettings');
    var stored = { pictureMode: mode, colorTemperature: 0, whiteBalanceColorTemperature: 'warm2' };
    var described = { colorTemperature: { values: { range: { min: -50, max: 50 } }, ui: shown }, whiteBalanceColorTemperature: listDesc };
    if (without === 'hidden') described.whiteBalanceColorTemperature = { values: listDesc.values, ui: { visible: false } };
    else if (without) { delete stored[without]; delete described[without]; }
    var answer = function (uri, payload, cb) {
      if (/getForegroundAppInfo$/.test(uri)) return cb({ appId: 'com.webos.app.hdmi1' });
      if (/Desc$/.test(uri)) return cb({ returnValue: true, results: payload.keys.filter(function (k) { return described[k]; })
        .map(function (k) { return { key: k, values: described[k].values, ui: described[k].ui }; }) });
      cb({ returnValue: true, settings: payload.category === 'picture' && !payload.app_id ? stored : {}, dimension: { pictureMode: mode } });
    };
    fresh.init({ luna: answer, lunaCached: function (uri, payload, ttl, cb) { answer(uri, payload, cb); }, clearLunaCache: function () {}, webosVersion: webos });
    var ids = [undefined, ['colorTemperature', 'whiteBalanceColorTemperature']].map(function (only) {
      var got;
      fresh.collect('picture', function (r) { got = r.rows; }, undefined, undefined, only);
      return got.map(function (x) { return x.id; }).filter(function (id) { return /olorTemperature$/.test(id); }).join();
    });
    assert.strictEqual(ids[0], ids[1], 'the settings panel, which asks for these two alone, has the same one');
    return ids[0];
  }
  var LIST = 'whiteBalanceColorTemperature', SLIDER = 'colorTemperature';
  [['4.4.3', 'expert2', LIST], ['4.4.3', 'cinema', LIST], ['4.4.3', 'hdrCinema', LIST], ['4.9.7', 'dolbyHdrCinema', LIST],
    ['4.4.3', 'game', SLIDER], ['4.4.3', 'normal', SLIDER], ['4.4.3', 'vivid', SLIDER],
    ['5.6.2', 'game', LIST], ['5.6.2', 'hdrGame', LIST], ['5.6.2', 'expert1', LIST], ['5.6.2', 'normal', SLIDER], ['5.6.2', 'vivid', SLIDER], ['5.6.2', 'filmMaker', LIST], ['5.6.2', 'hdrFilmMaker', LIST],
    ['3.9.2', 'expert2', SLIDER], ['6.5.3', 'expert2', SLIDER], ['9.2.2', 'expert2', SLIDER], ['9.2.2', 'game', SLIDER], ['10.3.1', 'cinema', SLIDER], ['11.2.0', 'cinema', SLIDER],
    [null, 'expert2', SLIDER]].forEach(function (c) {
    assert.strictEqual(temperature(c[0], c[1]), c[2], 'webOS ' + c[0] + ' in ' + c[1]);
  });
  assert.strictEqual(temperature('4.4.3', 'expert2', 'hidden'), SLIDER, 'a list the TV hides does not take the slider away');
  assert.strictEqual(temperature('4.4.3', 'expert2', LIST), SLIDER, 'a TV without the list keeps the slider');
  assert.strictEqual(temperature('4.4.3', 'normal', SLIDER), LIST, 'a TV without the slider has the list in every mode');
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  console.log('  \u2713 colour temperature is the list or the slider LG\u2019s menu shows');
})();

// Additional B8/C2 sound controls narrow ranges and choices, suppress soundOptimizer via unless, and hide invisible keys.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  var written = [];
  var soundState = {
    supportATMOS: 'off',
    smartSoundMode: 'off',
    magicSpaceSound: 'off',
    tvSetupConfiguration: 'stand',
    soundOptimizer: 'normal',
    volumeControl: 'medium',
    digitalAudioPriority: 'dobyDigitalPlus',
    tvPowerSound: 'off',
    avSync: 'on',
    avSyncSpeaker: '5',
    avSyncSpdif: '12'
  };
  var soundDesc = [
    { key: 'supportATMOS', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'on' }, { value: 'off' }] } },
    { key: 'smartSoundMode', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'on' }, { value: 'off' }] } },
    { key: 'magicSpaceSound', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'off' }, { value: 'standard' }, { value: 'bass' }, { value: 'treble' }] } },
    { key: 'tvSetupConfiguration', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'stand' }, { value: 'wall_mount' }] } },
    { key: 'soundOptimizer', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'normal' }, { value: 'stand' }, { value: 'wall_mount' }] } },
    { key: 'volumeControl', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] } },
    { key: 'digitalAudioPriority', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'auto' }, { value: 'mpeg' }, { value: 'dolbyDigital' }, { value: 'dobyDigitalPlus' }, { value: 'heAaC' }] } },
    { key: 'tvPowerSound', ui: { visible: false, active: true }, values: { arrayExt: [{ value: 'on' }, { value: 'off' }] } },
    { key: 'avSync', ui: { visible: true, active: true }, values: { arrayExt: [{ value: 'on' }, { value: 'off' }] } },
    { key: 'avSyncSpeaker', ui: { visible: true, active: true }, values: { range: { min: 0, max: 15, interval: 1 } } },
    { key: 'avSyncSpdif', ui: { visible: true, active: true }, values: { range: { min: 0, max: 15, interval: 1 } } }
  ];
  fresh.init({
    lunaCached: function (uri, payload, ttl, cb) {
      if (/Desc$/.test(uri)) return cb({ returnValue: true, results: payload.category === 'sound' ? soundDesc : [] });
      cb({ returnValue: true, settings: payload.category === 'sound' ? soundState : {} });
    },
    luna: function (uri, payload, cb) {
      if (/Desc$/.test(uri)) return cb({ returnValue: true, results: soundDesc.filter(function (d) { return d.key === payload.keys[0]; }) });
      written.push(payload);
      cb({ returnValue: true });
    },
    clearLunaCache: function () {}
  });
  fresh.collect(['sound'], function (r) {
    var by = {};
    r.rows.forEach(function (x) { by[x.id] = x; });
    assert.strictEqual(by.supportATMOS.on, false);
    assert.strictEqual(by.smartSoundMode.group, 'tuning');
    assert.deepEqual(by.magicSpaceSound.choices.map(function (c) { return c.value; }), ['off', 'standard', 'bass', 'treble']);
    assert.ok(by.tvSetupConfiguration, 'tvSetupConfiguration present');
    assert.strictEqual(by.soundOptimizer, undefined, 'soundOptimizer hidden when tvSetupConfiguration exists');
    assert.strictEqual(by.digitalAudioPriority.value, 'dobyDigitalPlus');
    assert.strictEqual(by.tvPowerSound, undefined, 'invisible tvPowerSound hidden on B8');
    assert.strictEqual(by.avSync.group, 'avsync');
    assert.strictEqual(by.avSyncSpeaker.max, 15, 'range narrowed to TV 0..15');
    assert.strictEqual(by.avSyncSpdif.value, 12);
  });
  fresh.set('avSyncSpeaker', 16, function (r) { assert.strictEqual(r.ok, false, 'out-of-range delay rejected'); });
  fresh.set('avSyncSpeaker', 8, function (r) { assert.strictEqual(r.ok, true); });
  fresh.set('digitalAudioPriority', 'dolbyDigital', function (r) { assert.strictEqual(r.ok, true); });
  fresh.set('tvPowerSound', true, function (r) { assert.strictEqual(r.ok, false, 'hidden tvPowerSound write refused'); });
  assert.deepEqual(written, [
    { category: 'sound', settings: { avSyncSpeaker: 8 } },
    { category: 'sound', settings: { digitalAudioPriority: 'dolbyDigital' } }
  ]);
  console.log('  ✓ extended sound tuning and AV sync controls follow TV descriptions');
})();

// LG's defaults for the picture mode on screen, and its Reset.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  // A B8 in Expert (Dark Room) on HDMI 2, with Sharpness turned down.
  var dim = { pictureMode: 'expert2', input: 'hdmi2', _3dStatus: '2d', dynamicRange: 'sdr' };
  var settings = { pictureMode: 'expert2', backlight: '60', sharpness: 0, edgeEnhancer: 'off', energySaving: 'off',
    pictureSettingModified: { expert2: true, cinema: true }, isfMode: { expert1: 'none', expert2: 'none' } };
  var factory = { backlight: '60', sharpness: '10', energySaving: 'auto' };
  var desc = { pictureMode: { values: { arrayExt: [{ value: 'expert2' }, { value: 'cinema' }] } },
    backlight: { values: { range: { min: 0, max: 100 } } }, sharpness: { values: { range: { min: 0, max: 50 } } },
    energySaving: { values: { arrayExt: [{ value: 'auto' }, { value: 'off' }] } } };
  var factoryAsked = null, calls = [];
  function answer(uri, payload) {
    if (/getForegroundAppInfo$/.test(uri)) return { appId: 'com.webos.app.hdmi2' };
    if (/Desc$/.test(uri)) {
      return { returnValue: true, results: payload.keys.filter(function (k) { return desc[k]; })
        .map(function (k) { return { key: k, values: desc[k].values, ui: {} }; }) };
    }
    if (/getSystemSettingFactoryValue$/.test(uri)) {
      factoryAsked = payload;
      var got = {}, missing = [];
      payload.keys.forEach(function (k) { if (factory[k] !== undefined) got[k] = factory[k]; else missing.push(k); });
      return { returnValue: !missing.length, errorKey: missing, settings: got, dimension: { pictureMode: dim.pictureMode, input: dim.input } };
    }
    if (/getSystemSettings$/.test(uri)) {
      if (payload.app_id) return { returnValue: true, settings: {} };
      var out = {};
      (payload.keys || Object.keys(settings)).forEach(function (k) { if (settings[k] !== undefined) out[k] = settings[k]; });
      return { returnValue: true, settings: out, dimension: dim };
    }
    calls.push({ method: uri.split('/').pop(), payload: payload });
    return { returnValue: true };
  }
  fresh.init({
    lunaCached: function (uri, payload, ttl, cb) { cb(answer(uri, payload)); },
    luna: function (uri, payload, cb) { cb(answer(uri, payload)); },
    clearLunaCache: function () {}
  });
  var by = {};
  fresh.collect('picture', function (r) { r.rows.forEach(function (x) { by[x.id] = x; }); });
  assert.strictEqual(by.backlight.def, 60, 'a default kept as text reads as a number');
  assert.strictEqual(by.sharpness.def, 10);
  assert.strictEqual(by.sharpness.value, 0);
  assert.strictEqual(by.pictureMode.def, undefined, 'the mode itself has no default');
  assert.strictEqual(by.energySaving.def, undefined, 'nor a setting the mode\'s Reset leaves alone');
  assert.ok(factoryAsked.keys.indexOf('backlight') !== -1 && factoryAsked.keys.indexOf('pictureMode') === -1);
  assert.strictEqual(factoryAsked.dimension, undefined, 'asked for the picture on screen');
  console.log('  ✓ picture rows carry LG\'s default for the mode on screen, where it has one');

  // The reset names the input, the mode and webOS 4's _3dStatus, then clears the mark.
  var result = null;
  fresh.resetPicture(function (r) { result = r; });
  assert.deepEqual(result, { ok: true, pictureMode: 'expert2', input: 'hdmi2' });
  assert.deepEqual(calls, [
    { method: 'resetSystemSettings', payload: { category: 'picture', dimension: { input: 'hdmi2', pictureMode: 'expert2', _3dStatus: '2d' } } },
    { method: 'setSystemSettings', payload: { category: 'picture', settings: { pictureSettingModified: { expert2: false, cinema: true } } } }
  ]);
  // A C2 reports no _3dStatus, and a mode never adjusted needs no mark cleared.
  calls = [];
  dim = { pictureMode: 'eco', input: 'dtv', dynamicRange: 'sdr' };
  settings.pictureMode = 'eco';
  settings.pictureSettingModified = { expert2: true, eco: false };
  fresh.resetPicture(function (r) { result = r; });
  assert.strictEqual(result.ok, true);
  assert.deepEqual(calls, [{ method: 'resetSystemSettings', payload: { category: 'picture', dimension: { input: 'dtv', pictureMode: 'eco' } } }]);
  console.log('  ✓ Reset puts back the picture mode on screen as LG\'s menu does, and clears its mark');

  // An ISF-locked mode, and Gallery, are left alone.
  calls = [];
  settings.isfMode.eco = 'day';
  fresh.resetPicture(function (r) { result = r; });
  assert.strictEqual(result.ok, false);
  settings.isfMode.eco = 'none';
  dim.input = 'gallery';
  fresh.resetPicture(function (r) { result = r; });
  assert.strictEqual(result.ok, false);
  assert.deepEqual(calls, []);
  console.log('  ✓ Reset leaves an ISF-locked mode and Gallery alone');

  // White balance Reset sends the TV's own keyListForCopyWb, with no dimension,
  // and leaves the mode marked as adjusted, as LG's White Balance menu does.
  calls = [];
  dim.input = 'hdmi2';
  settings.pictureSettingModified = { eco: true };
  settings.keyListForCopyWb = ['whiteBalanceMethod', 'whiteBalanceRed', 'colorTemperature'];
  fresh.resetWhiteBalance(function (r) { result = r; });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls, [{ method: 'resetSystemSettings', payload: { category: 'picture',
    keys: ['whiteBalanceMethod', 'whiteBalanceRed', 'colorTemperature'] } }]);
  // A TV that lists none gets the B8's list.
  calls = [];
  delete settings.keyListForCopyWb;
  fresh.resetWhiteBalance(function (r) { result = r; });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(calls[0].payload.keys.length, 15);
  assert.ok(calls[0].payload.keys.indexOf('adjustingLuminance') !== -1 && calls[0].payload.dimension === undefined);
  // Nor an ISF-locked mode, or Gallery.
  calls = [];
  settings.isfMode.eco = 'night';
  fresh.resetWhiteBalance(function (r) { result = r; });
  assert.strictEqual(result.ok, false);
  settings.isfMode.eco = 'none';
  dim.input = 'gallery';
  fresh.resetWhiteBalance(function (r) { result = r; });
  assert.strictEqual(result.ok, false);
  assert.deepEqual(calls, []);
  console.log('  ✓ White balance Reset sends the TV\'s own key list, as LG\'s menu does, and refuses ISF and Gallery');
})();

// Video Range kept for each colour system, as a C2 (webOS 9.2.2) and a B8
// (4.4.3) keep it: the entry for dimensionInfo's colorSystem is shown and
// changed, the others written back as they were.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  var dim = { pictureMode: 'expert2', input: 'hdmi2', _3dStatus: '2d' };
  var settings = { pictureMode: 'expert2', pictureSettingModified: { expert2: false },
    blackLevel: { ntsc: 'auto', pal: 'auto', unknown: 'low' } };
  var factory = { blackLevel: { ntsc: 'auto', pal: 'auto', unknown: 'high' } };
  var colourSystem = 'unknown';
  var desc = { pictureMode: { values: { arrayExt: [{ value: 'expert2' }] } },
    blackLevel: { values: { arrayExt: [{ value: 'auto', visible: false }, { value: 'low' }, { value: 'high' }] } } };
  var writes = [];
  function answer(uri, payload) {
    if (/getForegroundAppInfo$/.test(uri)) return { appId: 'com.webos.app.hdmi2' };
    if (/Desc$/.test(uri)) {
      return { returnValue: true, results: payload.keys.filter(function (k) { return desc[k]; })
        .map(function (k) { return { key: k, values: desc[k].values, ui: {} }; }) };
    }
    if (/getSystemSettingFactoryValue$/.test(uri)) return { returnValue: true, settings: factory };
    if (/getSystemSettings$/.test(uri)) {
      if (payload.app_id) return { returnValue: true, settings: {} };
      if (payload.category === 'dimensionInfo') return { returnValue: true, settings: colourSystem ? { colorSystem: colourSystem } : {} };
      var out = {};
      (payload.keys || Object.keys(settings)).forEach(function (k) { if (settings[k] !== undefined) out[k] = settings[k]; });
      return { returnValue: true, settings: out, dimension: dim };
    }
    writes.push(payload);
    return { returnValue: true };
  }
  fresh.init({
    lunaCached: function (uri, payload, ttl, cb) { cb(answer(uri, payload)); },
    luna: function (uri, payload, cb) { cb(answer(uri, payload)); },
    clearLunaCache: function () {}
  });
  var by = {};
  fresh.collect('picture', function (r) { r.rows.forEach(function (x) { by[x.id] = x; }); });
  assert.strictEqual(by.blackLevel.value, 'low');
  assert.strictEqual(by.blackLevel.def, 'high', 'the default is the entry for the colour system on screen');
  assert.deepEqual(by.blackLevel.choices.map(function (c) { return c.value; }), ['low', 'high'], 'Auto, hidden on this input, is left out');
  console.log('  ✓ Video Range kept per colour system shows the entry for the one on screen');

  var result = null;
  fresh.set('blackLevel', 'high', function (r) { result = r; });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(writes, [{ category: 'picture', settings: {
    blackLevel: { ntsc: 'auto', pal: 'auto', unknown: 'high' },
    pictureSettingModified: { expert2: true } } }]);
  console.log('  ✓ changing it writes that entry, the others as they were, and marks the mode adjusted');

  // With no colour system reported, it is neither shown nor written.
  colourSystem = null;
  writes = [];
  by = {};
  fresh.collect('picture', function (r) { r.rows.forEach(function (x) { by[x.id] = x; }); });
  assert.strictEqual(by.blackLevel, undefined);
  fresh.set('blackLevel', 'low', function (r) { result = r; });
  assert.strictEqual(result.ok, false);
  assert.deepEqual(writes, []);

  // A TV that keeps one value, as a G3 (webOS 9.2) does on HDMI, writes it as one.
  settings.blackLevel = 'low';
  fresh.set('blackLevel', 'high', function (r) { result = r; });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(writes[0].settings.blackLevel, 'high');
  console.log('  ✓ with no colour system known it is left alone; a single value is written as one');
})();

// Multipoint white balance, as LG's Settings app reads and writes it: a C2
// (webOS 9.2.2) lists its 22 signal levels, a B8 (4.4.3) gives 20 as a range.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  var c2Levels = ['2.5', '5', '7.5'];
  for (var lv = 10; lv <= 100; lv += 5) c2Levels.push(String(lv));
  function zeros(n) { var z = []; for (var k = 0; k < n; k++) z.push(0); return z; }
  var settings, desc, factory, writes, codeValues, master;
  function c2() {
    // The code values a C2 lists for its 540 nit mastering level.
    codeValues = {
      whiteBalanceCodeValue: { '540nit': ['15', '48', '135', '218', '282', '332', '374', '410', '442', '469', '496', '518', '541', '561', '578', '595', '613', '628', '641', '655', '669', '1023'],
        '1000nit': zeros(22).map(String) },
      whiteBalanceCodeValue10pt: { '540nit': ['321', '420', '468', '497', '528', '561', '590', '623', '652', '1023'] }
    };
    master = '540nit';
    settings = { pictureMode: 'expert2', pictureSettingModified: { expert2: false }, whiteBalanceMethod: '22',
      whiteBalanceIre: '100', whiteBalanceRed: zeros(22), whiteBalanceGreen: zeros(22), whiteBalanceBlue: zeros(22),
      adjustingLuminance: zeros(22), whiteBalanceRed10pt: zeros(10), whiteBalanceIre10pt: '100' };
    settings.whiteBalanceRed[11] = 3;
    desc = { pictureMode: { values: { arrayExt: [{ value: 'expert2' }] } },
      whiteBalanceMethod: { values: { arrayExt: [{ value: '2' }, { value: '10' }, { value: '22' }, { value: '22code', visible: false }] } },
      whiteBalanceIre: { values: { arrayExt: c2Levels.map(function (v) { return { value: v }; }) } },
      whiteBalanceIre10pt: { values: { arrayExt: ['10', '20', '30', '40', '50', '60', '70', '80', '90', '100'].map(function (v) { return { value: v }; }) } },
      whiteBalanceRed: { values: { range: { min: -50, max: 50, interval: 1 } } },
      whiteBalanceGreen: { values: { range: { min: -50, max: 50, interval: 1 } } },
      whiteBalanceBlue: { values: { range: { min: -50, max: 50, interval: 1 } } },
      adjustingLuminance: { values: { range: { min: -50, max: 50, interval: 1 } } },
      whiteBalanceRed10pt: { values: { range: { min: -50, max: 50, interval: 1 } } } };
    factory = { whiteBalanceMethod: '2', whiteBalanceRed: zeros(22), whiteBalanceGreen: zeros(22), whiteBalanceBlue: zeros(22), adjustingLuminance: zeros(22) };
    writes = [];
  }
  function answer(uri, payload) {
    if (/getForegroundAppInfo$/.test(uri)) return { appId: 'com.webos.app.hdmi2' };
    if (/Desc$/.test(uri)) {
      return { returnValue: true, results: payload.keys.filter(function (k) { return desc[k]; })
        .map(function (k) { return { key: k, values: desc[k].values, ui: desc[k].ui || {} }; }) };
    }
    if (/getSystemSettingValues$/.test(uri)) {
      var lists = codeValues[payload.key];
      if (!lists) return { returnValue: false };
      var got = { returnValue: true };
      Object.keys(lists).forEach(function (k) { got[k] = lists[k]; });
      return got;
    }
    if (/getSystemSettingFactoryValue$/.test(uri)) {
      var f = {};
      payload.keys.forEach(function (k) { if (factory[k] !== undefined) f[k] = factory[k]; });
      return { returnValue: true, settings: f };
    }
    if (/getSystemSettings$/.test(uri)) {
      if (payload.app_id) return { returnValue: true, settings: {} };
      if (payload.category === 'other') return { returnValue: true, settings: master ? { masterLuminanceLevel: master } : {} };
      var out = {};
      (payload.keys || Object.keys(settings)).forEach(function (k) { if (settings[k] !== undefined) out[k] = settings[k]; });
      return { returnValue: true, settings: out, dimension: { input: 'hdmi3', pictureMode: 'expert2' } };
    }
    writes.push(payload);
    return { returnValue: true };
  }
  fresh.init({
    lunaCached: function (uri, payload, ttl, cb) { cb(answer(uri, payload)); },
    luna: function (uri, payload, cb) { cb(answer(uri, payload)); },
    clearLunaCache: function () {}
  });
  function rowsNow() {
    var by = {};
    fresh.collect('picture', function (r) { r.rows.forEach(function (x) { by[x.id] = x; }); });
    return by;
  }

  c2();
  var by = rowsNow();
  assert.deepEqual(by.wbMethod.choices.map(function (c) { return c.value; }), ['2', '10', '22'], 'the code value method LG hides is left out');
  assert.strictEqual(by.wbMethod.value, '22');
  assert.strictEqual(by.wbMethod.def, '2');
  var pts = by.wbPoints;
  assert.deepEqual(pts.levels, c2Levels);
  assert.deepEqual(pts.channels.map(function (c) { return c.channel; }), ['red', 'green', 'blue', 'luminance']);
  assert.strictEqual(pts.levels[11], '50');
  assert.strictEqual(pts.channels[0].values[11], 3);
  assert.deepEqual([pts.channels[0].min, pts.channels[0].max, pts.channels[0].def[11]], [-50, 50, 0]);
  assert.strictEqual(by['wbData.whiteBalanceRed'], undefined, 'the lists are not rows of their own');
  assert.strictEqual(by['wbData.whiteBalanceIre'], undefined);
  console.log('  ✓ multipoint white balance shows each point of the method on screen, with LG\'s default');

  var result = null;
  fresh.set('wbPoints', { point: 11, channel: 'red', value: 4 }, function (r) { result = r; });
  assert.deepEqual(result, { ok: true });
  var want = zeros(22); want[11] = 4;
  assert.deepEqual(writes, [{ category: 'picture', settings: { whiteBalanceRed: want, pictureSettingModified: { expert2: true } } }]);
  // Out of range, past the last point, or not a point at all, is refused.
  writes = [];
  [{ point: 11, channel: 'red', value: 51 }, { point: 22, channel: 'red', value: 1 }, { point: 1, channel: 'cyan', value: 1 },
   { point: 1.5, channel: 'red', value: 1 }, 4].forEach(function (v) {
    fresh.set('wbPoints', v, function (r) { assert.strictEqual(r.ok, false, JSON.stringify(v)); });
  });
  fresh.set('wbData.whiteBalanceRed', [1], function (r) { assert.strictEqual(r.ok, false); });
  assert.deepEqual(writes, []);
  console.log('  ✓ a point is written as LG\'s menu writes it: the whole list, that entry changed, the mode marked');

  // The 10-point method uses its own lists, and luminance only where the TV keeps one.
  settings.whiteBalanceMethod = '10';
  pts = rowsNow().wbPoints;
  assert.strictEqual(pts.levels.length, 10);
  assert.deepEqual(pts.channels.map(function (c) { return c.channel; }), ['red']);
  fresh.set('wbPoints', { point: 4, channel: 'red', value: -2 }, function (r) { result = r; });
  assert.strictEqual(writes[0].settings.whiteBalanceRed10pt[4], -2);
  // Two points, and a code value method, have no points.
  settings.whiteBalanceMethod = '2';
  assert.strictEqual(rowsNow().wbPoints, undefined);
  writes = [];
  fresh.set('wbPoints', { point: 0, channel: 'red', value: 1 }, function (r) { result = r; });
  assert.strictEqual(result.ok, false);
  // A list whose length does not match the levels is left alone.
  settings.whiteBalanceMethod = '22';
  settings.whiteBalanceRed = zeros(21);
  assert.deepEqual(rowsNow().wbPoints.channels.map(function (c) { return c.channel; }), ['green', 'blue', 'luminance']);
  fresh.set('wbPoints', { point: 0, channel: 'red', value: 1 }, function (r) { result = r; });
  assert.strictEqual(result.ok, false);
  assert.deepEqual(writes, []);
  console.log('  ✓ the 10-point lists are their own; 2 points and a mismatched list have none');

  // HDR, as on a C1 (#1968): the code value methods keep the same lists, and
  // their points are the code values the TV lists for its mastering level.
  c2();
  settings.whiteBalanceMethod = '22code';
  pts = rowsNow().wbPoints;
  assert.strictEqual(pts.unit, 'code');
  assert.deepEqual(pts.levels, codeValues.whiteBalanceCodeValue['540nit']);
  assert.strictEqual(pts.channels[0].values[11], 3);
  fresh.set('wbPoints', { point: 11, channel: 'green', value: -7 }, function (r) { result = r; });
  assert.deepEqual(result, { ok: true });
  assert.strictEqual(writes[0].settings.whiteBalanceGreen[11], -7);
  settings.whiteBalanceMethod = '10code';
  pts = rowsNow().wbPoints;
  assert.deepEqual([pts.unit, pts.levels.length, pts.levels[0]], ['code', 10, '321']);
  writes = [];
  fresh.set('wbPoints', { point: 9, channel: 'red', value: 2 }, function (r) { result = r; });
  assert.strictEqual(writes[0].settings.whiteBalanceRed10pt[9], 2);
  // Another mastering level gives its own list; one the TV does not list, or
  // none known, gives no points and nothing is written.
  settings.whiteBalanceMethod = '22code';
  master = '1000nit';
  assert.strictEqual(rowsNow().wbPoints.levels[0], '0');
  [null, '4000nit'].forEach(function (m) {
    master = m;
    assert.strictEqual(rowsNow().wbPoints, undefined, String(m));
    writes = [];
    fresh.set('wbPoints', { point: 0, channel: 'red', value: 1 }, function (r) { result = r; });
    assert.strictEqual(result.ok, false);
    assert.deepEqual(writes, []);
  });
  console.log('  ✓ in HDR the code value methods show their points by code value, for the mastering level');

  // A B8: 20 points, described as a range from 5 to 100 in steps of 5.
  c2();
  settings.whiteBalanceMethod = '20';
  ['whiteBalanceRed', 'whiteBalanceGreen', 'whiteBalanceBlue', 'adjustingLuminance'].forEach(function (k) { settings[k] = zeros(20); });
  delete settings.whiteBalanceRed10pt;
  desc.whiteBalanceIre = { values: { range: { min: 5, max: 100, interval: 5 } } };
  desc.whiteBalanceMethod = { values: { arrayExt: [{ value: '2' }, { value: '20' }, { value: '20code', visible: false }] } };
  pts = rowsNow().wbPoints;
  assert.strictEqual(pts.levels.length, 20);
  assert.deepEqual([pts.levels[0], pts.levels[9], pts.levels[19]], ['5', '50', '100']);
  fresh.set('wbPoints', { point: 9, channel: 'blue', value: -5 }, function (r) { result = r; });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(writes[0].settings.whiteBalanceBlue[9], -5, 'entry 50 / 5 - 1, as LG\'s menu picks it');
  console.log('  ✓ a range of signal levels, as a B8 describes them, gives the entries LG\'s menu uses');
})();

// Auto power off: LG's hours as text, only the ones the TV offers, and no row
// on a TV that has no such setting or does not show it.
(function () {
  var time = { sleepTimer: 'off', automaticStandBy: '8' };
  var ui = { visible: true, active: true }, sent = [], offered = ['0', '2', '4', '6', '8'];
  function desc() {
    return { returnValue: true, results: [{ key: 'automaticStandBy', ui: ui,
      values: { arrayExt: offered.map(function (v) { return { value: v, visible: true, active: true }; }) } }] };
  }
  lgs.init({
    lunaCached: function (uri, payload, ttl, cb) {
      assert.strictEqual(payload.category, 'time');
      cb(/Desc$/.test(uri) ? desc() : { returnValue: true, settings: time });
    },
    luna: function (uri, payload, cb) {
      if (/Desc$/.test(uri)) return cb(desc());
      sent.push(payload);
      cb({ returnValue: true });
    },
    clearLunaCache: function () {}
  });
  function row() { var got; lgs.collect('timers', function (r) { got = r.rows; }); return got; }
  function values() { return row()[0].choices.map(function (c) { return c.value; }); }
  function set(v) { var got; lgs.set('autoPowerOff', v, function (r) { got = r; }); return got.ok; }

  assert.strictEqual(row().length, 1);
  assert.strictEqual(row()[0].value, '8');
  assert.deepEqual(values(), ['0', '2', '4', '6', '8']);
  assert.strictEqual(set('0'), true);
  assert.deepEqual(sent, [{ category: 'time', settings: { automaticStandBy: '0' } }]);
  assert.strictEqual(set('3'), false, 'not an hour LG offers');
  assert.strictEqual(set(4), false, 'LG stores text');
  offered = ['0', '4'];
  assert.deepEqual(values(), ['0', '4', '8'], 'the TV’s own choices, and the one it is on');
  assert.strictEqual(set('2'), false);
  assert.strictEqual(sent.length, 1);
  ui = { visible: false, active: true };
  assert.deepEqual(row(), []);
  ui = { visible: true, active: true };
  delete time.automaticStandBy;
  assert.deepEqual(row(), [], 'a TV without the setting');
  console.log('  \u2713 auto power off is offered with the hours the TV has');
})();

// Accessibility: only what the TV has, the voice's own rows named as waiting on
// audio guidance, and the description volume written as text, as LG keeps it.
(function () {
  var kept = {
    option: { audioGuidance: 'off', audioGuidanceSpeed: 'fast', audioGuidancePitch: 'medium', audioGuidanceVolume: 'veryHigh',
      highContrast: 'off', screenMagnification: 'off' },
    sound: { audioDescription: 'on', audioDescriptionVolume: '10' }
  };
  var sent = [];
  function desc(payload) {
    return { returnValue: true, results: payload.keys.map(function (k) {
      return { key: k, ui: { visible: true, active: true },
        values: k === 'audioDescriptionVolume' ? { range: { min: -15, max: 15, interval: 1 } } : {} };
    }) };
  }
  lgs.init({
    lunaCached: function (uri, payload, ttl, cb) {
      cb(/Desc$/.test(uri) ? desc(payload) : { returnValue: true, settings: kept[payload.category] });
    },
    luna: function (uri, payload, cb) {
      if (/Desc$/.test(uri)) return cb(desc(payload));
      sent.push(payload);
      cb({ returnValue: true });
    },
    clearLunaCache: function () {}
  });
  function rows() { var got; lgs.collect('accessibility', function (r) { got = r.rows; }); return got; }
  function ids() { return rows().map(function (r) { return r.id; }); }
  function set(id, v) { var got; lgs.set(id, v, function (r) { got = r; }); return got.ok; }

  assert.deepEqual(ids(), ['audioGuidance', 'audioGuidanceSpeed', 'audioGuidancePitch', 'audioGuidanceVolume',
    'audioDescription', 'audioDescriptionVolume', 'highContrast', 'screenZoom']);
  assert.strictEqual(rows()[1].needs, 'audioGuidance');
  assert.strictEqual(rows()[5].needs, 'audioDescription');
  assert.strictEqual(rows()[0].needs, undefined);
  assert.strictEqual(rows()[5].value, 10, 'the text LG keeps, as a number');
  assert.strictEqual(set('audioDescriptionVolume', -4), true);
  assert.strictEqual(set('audioDescriptionVolume', 16), false);
  assert.strictEqual(set('screenZoom', true), true);
  assert.deepEqual(sent, [
    { category: 'sound', settings: { audioDescriptionVolume: '-4' } },
    { category: 'option', settings: { screenMagnification: 'on' } }]);
  delete kept.option.screenMagnification;
  assert.strictEqual(ids().indexOf('screenZoom'), -1, 'webOS 4 has no screen zoom');
  console.log('  \u2713 accessibility settings are offered where the TV has them');
})();

// Subtitles, the equaliser and HbbTV, as LG's own menus keep them.
(function () {
  var kept = {
    caption: { captionEnable: 'off', hardOfHearing: 'off' },
    option: { subtitleLanguageFirst: 'eng', subtitleLanguageSecond: 'zzz', hbbTV: 'onByUser', hbbTvDnt: 'off' },
    sound: { soundMode: 'standard', soundOutput: 'tv_speaker', smartSoundMode: 'off', userEqualizer: 'off', userEqualizerValues: [1, 2, 3, 4, 5] }
  };
  var offered = { subtitleLanguageFirst: ['eng', 'fre', 'zzz'], subtitleLanguageSecond: ['eng', 'zzz'], hbbTV: ['on', 'off', 'onByUser', 'offByUser'] };
  var sent = [];
  function desc(payload) {
    return { returnValue: true, results: payload.keys.filter(function (k) { return k !== 'hbbTvDnt'; }).map(function (k) {
      return { key: k, ui: { visible: true, active: true },
        values: k === 'userEqualizerValues' ? { range: { min: -10, max: 10, interval: 1 } }
          : offered[k] ? { arrayExt: offered[k].map(function (v) { return { value: v, visible: true, active: true }; }) } : {} };
    }) };
  }
  function answer(uri, payload) { return /Desc$/.test(uri) ? desc(payload) : { returnValue: true, settings: kept[payload.category] }; }
  lgs.init({
    lunaCached: function (uri, payload, ttl, cb) { cb(answer(uri, payload)); },
    luna: function (uri, payload, cb) {
      if (!/setSystemSettings$/.test(uri)) return cb(answer(uri, payload));
      sent.push(payload.settings);
      for (var k in payload.settings) kept[payload.category][k] = payload.settings[k];
      cb({ returnValue: true });
    },
    clearLunaCache: function () {}
  });
  function rows(section) { var got; lgs.collect(section, function (r) { got = r.rows; }); return got; }
  function set(id, v) { var got; lgs.set(id, v, function (r) { got = r; }); return got.ok; }
  function bands() { return rows('equaliser').map(function (r) { return r.value; }); }

  var subs = rows('subtitles');
  assert.deepEqual(subs.map(function (r) { return r.id; }), ['subtitles', 'hardOfHearing', 'subtitleLanguageFirst', 'subtitleLanguageSecond']);
  assert.deepEqual(subs[2].choices.map(function (c) { return c.label; }), ['English', 'Français', 'zzz'], 'every language the TV has, by name or by its code');
  assert.strictEqual(set('subtitleLanguageFirst', 'fre'), true);
  assert.strictEqual(set('subtitleLanguageFirst', 'deu'), false);

  assert.deepEqual(rows('hbbtv').map(function (r) { return r.id + r.on; }), ['hbbTvtrue', 'hbbTvDntfalse'], 'on as the user\u2019s own choice is on');
  assert.strictEqual(set('hbbTv', false), true);
  assert.strictEqual(set('hbbTvDnt', true), true);
  offered.hbbTV = ['on', 'off'];
  assert.strictEqual(set('hbbTv', false), true);
  assert.deepEqual(sent.splice(0), [{ subtitleLanguageFirst: 'fre' }, { hbbTV: 'offByUser' }, { hbbTvDnt: 'on' }, { hbbTV: 'off' }]);

  assert.deepEqual(bands(), [0, 0, 0, 0, 0], 'flat while LG\u2019s switch for it is off');
  assert.strictEqual(set('eq1k', -4), true);
  assert.deepEqual(sent.splice(0), [{ userEqualizerValues: [0, 0, -4, 0, 0], userEqualizer: 'on', soundModeModified: 'true' }]);
  assert.strictEqual(set('eq100', 10), true);
  assert.deepEqual(bands(), [10, 0, -4, 0, 0], 'the other bands are kept');
  assert.strictEqual(set('eq100', 11), false);
  // Two at once: the second waits for the first, and keeps it.
  var plain = lgs.set, held = [];
  lgs.init({
    lunaCached: function (uri, payload, ttl, cb) { cb(answer(uri, payload)); },
    luna: function (uri, payload, cb) {
      held.push(function () {
        if (!/setSystemSettings$/.test(uri)) return cb(answer(uri, payload));
        for (var k in payload.settings) kept[payload.category][k] = payload.settings[k];
        cb({ returnValue: true });
      });
    },
    clearLunaCache: function () {}
  });
  var both = 0;
  plain('eq300', 2, function (r) { if (r.ok) both++; });
  plain('eq10k', -7, function (r) { if (r.ok) both++; });
  while (held.length) held.shift()();
  assert.strictEqual(both, 2);
  assert.deepEqual(kept.sound.userEqualizerValues, [10, 2, -4, 0, -7]);
  sent = [];
  lgs.init({
    lunaCached: function (uri, payload, ttl, cb) { cb(answer(uri, payload)); },
    luna: function (uri, payload, cb) {
      if (!/setSystemSettings$/.test(uri)) return cb(answer(uri, payload));
      sent.push(payload.settings);
      cb({ returnValue: true });
    },
    clearLunaCache: function () {}
  });
  [['soundMode', 'game', 'standard'], ['soundOutput', 'external_optical', 'tv_speaker'], ['smartSoundMode', 'on', 'off']].forEach(function (x) {
    kept.sound[x[0]] = x[1];
    assert.strictEqual(rows('equaliser')[0].inactive, 'equaliser', x[0]);
    assert.strictEqual(set('eq100', 1), false, x[0]);
    kept.sound[x[0]] = x[2];
  });
  assert.strictEqual(rows('equaliser')[0].active, undefined);
  assert.deepEqual(sent, []);
  delete kept.sound.userEqualizerValues;
  assert.deepEqual(rows('equaliser'), [], 'a TV without an equaliser');
  console.log('  \u2713 subtitles, HbbTV and the equaliser are kept as LG\u2019s menus keep them');
})();

// Stores are read in parallel, and getSystemSettingDesc is skipped when none of
// a store's returned rows need descriptions.
(function () {
  delete require.cache[require.resolve('../server/lib/lgsettings')];
  var fresh = require('../server/lib/lgsettings');
  function runCollect(includeHbbtv) {
    var pending = [];
    var descCats = [];
    var done = null;
    fresh.init({
      lunaCached: function (uri, payload, ttl, cb) {
        if (/Desc$/.test(uri)) {
          descCats.push(payload.category);
          return cb({ returnValue: true, results: [{ key: 'hbbTV', ui: { active: true, visible: true } }] });
        }
        pending.push({ cat: payload.category, cb: cb });
      },
      luna: function (uri, payload, cb) { cb({ returnValue: true }); },
      clearLunaCache: function () {}
    });
    fresh.collect(['promotions', 'uploads', 'hbbtv'], function (res) { done = res; });
    assert.deepEqual(pending.map(function (p) { return p.cat; }).sort(), ['general', 'option', 'other']);
    assert.strictEqual(done, null);
    while (pending.length) {
      var item = pending.shift();
      var settings = {};
      if (item.cat === 'general') settings.homePromotion = 'on';
      if (item.cat === 'other') settings.contentRecommendation = 'on';
      if (item.cat === 'option') {
        settings.dbgLogUpload = false;
        if (includeHbbtv) settings.hbbTV = 'on';
      }
      item.cb({ returnValue: true, settings: settings });
    }
    assert.ok(done && done.ok);
    return descCats;
  }
  assert.deepEqual(runCollect(false), []);
  assert.deepEqual(runCollect(true), ['option']);
  console.log('  \u2713 stores read in parallel and descriptions skipped when not needed');
})();

console.log('ALL test-lgsettings.js assertions passed!\n');
