// The hidraw fallback through the Remote tab API, using a simulated TV and clock.
var assert = require('assert');
var constants = require('constants');
var fs = require('fs');
var os = require('os');
var path = require('path');
var remoteHid = require('../server/lib/remotehid');
var remoteLearn = require('../server/lib/remotelearn');
var remotes = require('../server/lib/remotes');
var rk = require('../server/lib/remotekeys');
var util = require('../server/lib/util');

var ALL = ['disneyplus', 'lgchannels', 'rakutentv', 'alexa'];
var NETFLIX = '<IR_KEY_NETFLIX> = 1045; // Qt::Key_webOS_Netflix=0x01200028';
var ALEXA = '<IR_KEY_ALEXA> = 1094; // Qt::Key_webOS_ALEXA=0x01200030';
var DRIVER = '\x00KEY_NETFLIX\x00';
var time = 0, order = 0, timers = {};
var nodes = {
  hidraw0: { name: 'LGE MR24N', id: '00' },
  hidraw4: { name: 'LGE MR24', id: '01' }
};
var opened = [], closed = [], queues = {}, lastBuffer = null;
var fake = {
  readFileSync: function (file) {
    if (file === '/lginput2') return DRIVER;
    if (file === '/lg') return NETFLIX + '\n' + ALEXA;
    var match = /^\/sys\/(hidraw\d+)\/device\/uevent$/.exec(file);
    if (!match || !nodes[match[1]]) throw new Error('No file: ' + file);
    return 'HID_ID=0005:00000471:00002002\nHID_NAME=' + nodes[match[1]].name + '\n';
  },
  readdirSync: function (dir) { assert.strictEqual(dir, '/sys'); return Object.keys(nodes); },
  realpathSync: function (file) { return '/devices/' + nodes[file.split('/')[2]].id; },
  openSync: function (file, flags) {
    assert.ok(flags & constants.O_NONBLOCK);
    var name = path.basename(file);
    assert.ok(/^LGE MR/.test(nodes[name].name));
    opened.push(name);
    return opened.length;
  },
  fstatSync: function () { return { isCharacterDevice: function () { return true; } }; },
  readSync: function (fd, buffer) {
    var queue = queues[opened[fd - 1]] || [];
    assert.strictEqual(buffer.length, 4096);
    if (lastBuffer === buffer) {
      for (var i = 0; i < buffer.length; i++) assert.strictEqual(buffer[i], 0, 'previous report wiped');
    }
    if (!queue.length) {
      var busy = new Error('would block');
      busy.code = 'EAGAIN';
      throw busy;
    }
    var bytes = queue.shift();
    if (bytes instanceof Error) throw bytes;
    bytes.copy(buffer);
    lastBuffer = buffer;
    return bytes.length;
  },
  closeSync: function (fd) { closed.push(opened[fd - 1]); }
};

function options(version, overrides) {
  return {
    webosVersion: version, driver: '/lginput2', keyTable: '/lg', sysfs: '/sys', devices: '/dev',
    holdMs: 600, now: function () { return time; },
    fs: overrides || fake,
    setTimeout: function (fn, delay) {
      timers[++order] = { at: time + delay, fn: fn };
      return order;
    },
    clearTimeout: function (id) { delete timers[id]; }
  };
}

function advance(ms) {
  var end = time + ms;
  while (true) {
    var next = Object.keys(timers).sort(function (a, b) { return timers[a].at - timers[b].at || a - b; })[0];
    if (!next || timers[next].at > end) break;
    var timer = timers[next];
    delete timers[next];
    time = timer.at;
    timer.fn();
  }
  time = end;
}

function report(code, flag, length, id) {
  var bytes = util.allocBuffer(length || 20);
  bytes[0] = id === undefined ? 0xfd : id;
  bytes[17] = flag === undefined ? 0x80 : flag;
  bytes[18] = code;
  return bytes;
}

function send(bytes, node) {
  node = node || 'hidraw4';
  (queues[node] || (queues[node] = [])).push(bytes);
  advance(20);
}

function down(code, repeats, node) {
  for (var i = 0; i < repeats; i++) {
    send(report(code), node);
    advance(20);
  }
}

function evidence(driver, table) {
  return { readFileSync: function (file) { return file === '/lginput2' ? driver : table; } };
}

assert.deepEqual(remoteHid.create(options('3.9')).keys(), []);
assert.deepEqual(remoteHid.create(options('11.2')).keys(), []);
['4.4', '5.6', '10.3'].forEach(function (version) {
  assert.deepEqual(remoteHid.create(options(version)).keys(), ALL);
});
assert.deepEqual(remoteHid.create(options('5.6', evidence('KEY_OTHER', NETFLIX))).keys(), [], 'require positive binary evidence');
assert.deepEqual(remoteHid.create(options('5.6', evidence(DRIVER, ''))).keys(), [], 'require a known key table');
assert.deepEqual(remoteHid.create(options('5.6', evidence(DRIVER + 'KEY_DISNEYPLUS\x00KEY_ALEXAVOICE', NETFLIX +
  '\n<IR_KEY_RAKUTENTV> = 1052;'))).keys(), ['lgchannels'], 'driver names and table entries veto individual keys');

var dir = path.join(os.tmpdir(), 'glasshouse-remotehid-' + process.pid);
var filter = path.join(dir, 'lg.js');
var table = path.join(dir, 'lg');
var chain = [{ file: filter, handler: 'handleHotkeys' }], configs = [], launches = [], events = [];
var hid = remoteHid.create(options('5.6'));
var rkOptions = {
  luna: luna, stateDir: dir, filtersDir: dir, keyTablePath: table, remoteHid: hid, webosVersion: '5.6',
  powerRechecksMs: [],
  homeAssistant: function () { return true; },
  onHomeAssistantButton: function (key, phase) { events.push([key, phase]); },
  injectKey: function () { throw new Error('Unexpected key injection'); }
};

function luna(uri, params, cb) {
  var r = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    r.configs = {};
    r.configs[rk.CONFIG_KEY] = chain;
  } else if (uri === 'com.webos.service.config/setConfigs') {
    if (params.configs[rk.CONFIG_KEY]) chain = params.configs[rk.CONFIG_KEY];
    if (params.configs[rk.MAP_KEY]) configs.push(params.configs[rk.MAP_KEY]);
  } else if (uri === 'com.webos.applicationManager/listApps') {
    r.apps = [{ id: 'youtube', title: 'YouTube', visible: true }, { id: 'netflix', title: 'Netflix', visible: true }];
  } else if (uri === 'com.webos.applicationManager/getAppInfo') r.returnValue = false;
  else if (uri === 'com.webos.applicationManager/launch') launches.push(params.id);
  else if (uri === 'com.webos.settingsservice/getSystemSettings') r.returnValue = false;
  else throw new Error('Unexpected TV call: ' + uri);
  cb(r);
}

function rows() {
  var rows = {};
  rk.getRemoteKeys(function (r) {
    assert.ok(r.supported);
    r.keys.forEach(function (key) { rows[key.key] = key; });
  });
  return rows;
}

function set(key, action, id, hold, ok) {
  rk.setRemoteKey(key, action, id, function (r) { assert.strictEqual(r.ok, ok !== false, r.error); }, !!hold);
}

fs.mkdirSync(dir);
try {
  fs.writeFileSync(filter, 'case WebOS.Key_webOS_Netflix: case WebOS.Key_webOS_ALEXA:');
  fs.writeFileSync(table, NETFLIX + '\n' + ALEXA);
  rk.init(rkOptions);
  rk.startRelayKeys();
  advance(1000);
  assert.deepEqual(opened, [], 'looking up available keys does not start a reader');
  var available = rows();
  ALL.forEach(function (key) { assert.ok(available[key].hold, key + ' has a hold row'); });
  assert.ok(available.alexa.unavailableChoices.indexOf('media:up') !== -1);
  assert.strictEqual(available.netflix.unavailableChoices, undefined, 'Netflix stays native');
  nodes.hidraw5 = { name: 'LGE MR24', id: '02' };
  assert.strictEqual(rows().disneyplus, undefined, 'two matching devices are ambiguous');
  delete nodes.hidraw5;
  set('disneyplus', 'open', 'media:up', false, false);
  set('disneyplus', 'open', 'youtube');
  set('disneyplus', 'open', 'netflix', true);
  set('alexa', 'open', 'action:homeAssistant', true);
  assert.deepEqual(configs, [], 'hidraw-only saves never write configd');
  advance(280);
  assert.deepEqual(opened, ['hidraw4']);

  send(report(0x31, 0x80, 64));
  send(report(0x31, 0x80, 20, 0xfc));
  send(report(0x56));
  down(0x31, 2);
  send(report(0x31, 0));
  send(report(0x3e));
  down(0x31, 4);
  send(report(0, 0));
  send(report(0x3f));
  advance(260);
  assert.deepEqual(launches, [], 'audio, Netflix, transient Disney+ and pointer wake do not act');

  down(0x31, 4);
  assert.deepEqual(launches, []);
  send(report(0x31, 0));
  assert.deepEqual(launches, ['youtube']);
  down(0x31, 20);
  assert.deepEqual(launches, ['youtube', 'netflix'], 'one hold while the report continues');
  send(report(0, 0));
  assert.deepEqual(launches, ['youtube', 'netflix'], 'holding replaces the short press');
  down(0x31, 17);
  advance(160);
  down(0x31, 17);
  send(report(0, 0));
  assert.deepEqual(launches, ['youtube', 'netflix', 'netflix'], 'a gap cannot repeat a hold before release');
  down(0x0c, 4);
  send(report(0x0c, 0));
  assert.deepEqual(events, [], 'a short press with only a hold assigned does nothing');
  down(0x0c, 17);
  assert.deepEqual(events, [['alexa', 'hold_start']]);
  var gone = new Error('device removed');
  gone.code = 'ENODEV';
  delete nodes.hidraw4;
  send(gone);
  assert.deepEqual(closed, ['hidraw4']);
  assert.deepEqual(events, [['alexa', 'hold_start'], ['alexa', 'hold_stop']], 'device loss ends an active hold');
  assert.strictEqual(rows().lgchannels, undefined, 'unassigned rows disappear when the handset is absent');
  assert.strictEqual(rows().disneyplus.hold.id, 'netflix', 'saved assignments remain editable while the remote sleeps');
  var paired = rkOptions.pairedRemote;
  fs.writeFileSync(path.join(dir, 'country'), 'pl');
  rkOptions.pairedRemote = function () { return remotes.find('LGE MR24', rk.country()); };
  rk.init(rkOptions);
  assert.ok(rows().lgchannels, 'a paired MR24 keeps its rows while it sleeps outside Germany');
  rkOptions.pairedRemote = paired;
  rk.init(rkOptions);
  rk.startRelayKeys();

  nodes.hidraw7 = { name: 'LGE MR24', id: '03' };
  advance(1300);
  down(0x31, 4, 'hidraw7');
  send(report(0, 0), 'hidraw7');
  assert.deepEqual(opened, ['hidraw4', 'hidraw7']);
  assert.deepEqual(launches, ['youtube', 'netflix', 'netflix', 'youtube'], 'press works after rediscovery at another index');

  set('lgchannels', 'open', 'netflix');
  set('rakutentv', 'open', 'youtube');
  down(0x48, 4, 'hidraw7');
  send(report(0, 0), 'hidraw7');
  down(0x49, 4, 'hidraw7');
  send(report(0, 0), 'hidraw7');
  assert.deepEqual(launches.slice(4), ['netflix', 'youtube']);

  rk.powerChanged('Active Standby');
  rk.powerChanged('Active');
  advance(280);
  assert.deepEqual(opened.slice(-2), ['hidraw7', 'hidraw7'], 'TV wake reopens the same node');

  set('netflix', 'open', 'youtube');
  assert.deepEqual(configs[0], { keys: { netflix: 'youtube' } }, 'the filter never handles fallback assignments');
  rk.init(rkOptions);
  rk.startRelayKeys();
  advance(280);
  down(0x31, 4, 'hidraw7');
  send(report(0, 0), 'hidraw7');
  assert.strictEqual(launches.length, 7, 'the saved assignment starts again with the server');
  var receiver = nodes.hidraw0;
  delete nodes.hidraw0;
  var reports = [];
  hid.observe(function (press) { reports.push(press); });
  advance(280);
  down(0x31, 4, 'hidraw7');
  send(report(0, 0), 'hidraw7');
  assert.deepEqual(reports, [{ model: 'LGE MR24', key: 'disneyplus', code: 0x31, brief: false }]);
  assert.strictEqual(launches.length, 7, 'observation stops the assigned action');
  hid.observe(null);
  nodes.hidraw0 = receiver;

  rk.resetKeys(function (r) { assert.ok(r.ok); });
  assert.strictEqual(Object.keys(timers).length, 0, 'resetting the last assignments stops the reader');
  assert.strictEqual(closed.length, opened.length);

  delete nodes.hidraw7;
  var learnedOptions = options('5.6');
  learnedOptions.learned = function () { return remoteLearn.feature().radio(); };
  remoteLearn.init({
    stateDir: dir, keys: rk.KEYS, changed: rk.refreshRadio, clearExtras: rk.clearExtras,
    name: function () { return 'LGE MR99'; }, firmware: function () { return '05.50.70'; },
    about: function () { return { country: 'pl' }; }
  });
  rkOptions.remoteHid = remoteHid.create(learnedOptions);
  rk.init(rkOptions);
  var layout = remoteLearn.feature();
  assert.ok(layout.save({ id: 'MR99', title: 'MR99', names: ['LGE MR99'], firmware: '05.50.70',
    radio: { netflix: 0x74 }, labels: {}, positions: {} }).ok);
  var writes = configs.length;
  rk.setRemoteKey('netflix', 'open', 'youtube', function (r) { assert.ok(r.ok, r.error); }, false, 'backup');
  assert.strictEqual(configs.length, writes, 'restore can assign a learned radio key while its remote sleeps');
  assert.ok(layout.edit({ op: 'reset', place: 'netflix' }).ok);
  assert.deepEqual(configs[configs.length - 1], { keys: { netflix: 'youtube' } }, 'reset immediately restores native filtering');

  // The firmware read at a start sets the keys up again only where a button set here is read from the remote.
  var firmwareRead = '';
  remoteLearn.init({
    stateDir: dir, keys: rk.KEYS, changed: rk.refreshRadio, clearExtras: rk.clearExtras,
    name: function () { return 'LGE MR99'; }, firmware: function () { return firmwareRead; },
    about: function () { return { country: 'pl' }; }
  });
  layout = remoteLearn.feature();
  firmwareRead = '05.50.70';
  assert.ok(layout.save({ id: 'MR99', title: 'MR99', names: ['LGE MR99'], firmware: '05.50.70',
    radio: { amazon: 0x74 }, labels: {}, positions: {} }).ok);
  firmwareRead = '';
  rk.init(rkOptions);
  writes = configs.length;
  firmwareRead = '05.50.70';
  rk.refreshRadio();
  assert.strictEqual(configs.length, writes, 'nothing is set up again for a button the TV reads itself');
  firmwareRead = '';
  rk.setRemoteKey('amazon', 'open', 'youtube', function (r) { assert.ok(r.ok, r.error); }, false, 'backup');
  assert.deepEqual(configs[configs.length - 1].keys, { netflix: 'youtube', amazon: 'youtube' });
  firmwareRead = '05.50.70';
  rk.refreshRadio();
  assert.deepEqual(configs[configs.length - 1].keys, { netflix: 'youtube' }, 'a set button read from the remote leaves the filter once the firmware is known');
  writes = configs.length;
  rk.refreshRadio();
  assert.strictEqual(configs.length, writes, 'and once is enough');
  assert.ok(layout.edit({ op: 'reset', place: 'amazon' }).ok);

  assert.strictEqual(rows().custom1, undefined);
  nodes.hidraw7 = { name: 'LGE MR99', id: '03' };
  assert.ok(layout.save({ id: 'MR99', title: 'MR99', names: ['LGE MR99'], firmware: '05.50.70',
    radio: { custom1: 0x74 }, labels: { custom1: 'My button' }, positions: {} }).ok);
  assert.ok(rows().custom1.extra && rows().custom1.hold && rows().custom1.homeAssistant);
  set('custom1', 'open', 'action:homeAssistant');
  set('custom1', 'open', 'action:homeAssistant', true);
  advance(280);
  var firstEvent = events.length;
  down(0x74, 4, 'hidraw7');
  send(report(0x74, 0), 'hidraw7');
  down(0x74, 20, 'hidraw7');
  send(report(0x74, 0), 'hidraw7');
  assert.deepEqual(events.slice(firstEvent), [['custom1', 'press'], ['custom1', 'hold_start'], ['custom1', 'hold_stop']]);
  assert.ok(layout.edit({ op: 'reset', place: 'custom1' }).ok);
  assert.strictEqual(rows().custom1, undefined);
  assert.ok(layout.save({ id: 'MR99', title: 'MR99', names: ['LGE MR99'], firmware: '05.50.70',
    radio: { custom1: 0x75 }, labels: {}, positions: {} }).ok);
  assert.strictEqual(rows().custom1.action, 'lg');
  assert.strictEqual(rows().custom1.hold.id, '');
} finally {
  hid.watch({}, function () {});
  fs.readdirSync(dir).forEach(function (name) { fs.unlinkSync(path.join(dir, name)); });
  fs.rmdirSync(dir);
}

// A different Magic Remote on webOS 11 can be observed and given an action.
delete nodes.hidraw7;
var extra = options('11.2');
extra.learned = function () { return { names: ['LGE MR24N'], radio: { alexa: 0x74 } }; };
var other = remoteHid.create(extra);
var result;
other.observe(function (press) { result = press; });
advance(280);
down(0x74, 4, 'hidraw0');
send(report(0, 0), 'hidraw0');
assert.deepEqual(result, { model: 'LGE MR24N', key: 'alexa', code: 0x74, brief: false });
var action;
other.watch({ alexa: { key: 'alexa', press: 'youtube' } }, function (key, target, phase) { action = [key, target, phase]; });
assert.strictEqual(action, undefined);
other.observe(null);
advance(280);
down(0x74, 4, 'hidraw0');
send(report(0, 0), 'hidraw0');
assert.deepEqual(action, ['alexa', 'youtube', 'press']);
other.watch({}, function () {});
other.observe(null);
assert.strictEqual(Object.keys(timers).length, 0);

console.log('test-remotehid.js passed');
