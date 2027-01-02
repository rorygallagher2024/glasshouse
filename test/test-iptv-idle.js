var assert = require('assert');
var fs = require('fs');
var path = require('path');
var os = require('os');
var idle = require('../server/lib/iptv-idle');
var routes = require('../server/lib/routes-home');
var root = path.join(os.tmpdir(), 'tv-idle-' + process.pid + '-' + Date.now());
var dir = path.join(root, 'iptv');
var player = require.resolve('../server/lib/iptv');
var channel = { channelId: '7_141_101_101_2050_7001_2', channelNumber: '101',
  channelName: 'News', channelMode: 'Satellite', channelType: 'Satellite Digital TV' };
fs.mkdirSync(root);
function clean() {
  if (!fs.existsSync(dir)) return;
  fs.readdirSync(dir).forEach(function (name) { fs.unlinkSync(path.join(dir, name)); });
  fs.rmdirSync(dir);
}
process.on('exit', function () { clean(); fs.rmdirSync(root); });

var api = idle.open(root);
var reply, changes = 0, reads = 0;
routes.init({ iptvModule: api, config: { allowControl: true }, send: function (res, code, body) {
  assert.strictEqual(code, 200);
  reply = JSON.parse(body);
} });
function get(name) {
  routes.handleIptvRoute({ method: 'GET' }, {}, { query: {} }, '/api/iptv/' + name);
  return reply;
}
function settings(luna) {
  return { stateDir: root, tunerSupported: function () { return true; }, tunerFirstMs: 0,
    onChange: function () { changes++; }, luna: luna };
}
api.init(settings(function (uri, params, answer) {
  assert.strictEqual(uri, 'com.webos.service.apiadapter/tv/getChannelList');
  reads++;
  answer({ returnValue: true, channelList: [] });
  assert(!require.cache[player]);
  var before = api.rowStatus();
  assert.strictEqual(get('playlists').playlists.length, 0);
  assert(require.cache[player]);
  assert.deepEqual(api.rowStatus(), before);
  assert.strictEqual(api.activate(), require('../server/lib/iptv'));
  api.stop();
  clean();
  discover();
}));
api.start();
api.start();
api.woke();
api.front(false);
assert.strictEqual(get('nowplaying').nowPlaying, null);
assert.strictEqual(api.hasPlaylists(), false);
assert.strictEqual(api.watching(), false);
assert.strictEqual(api.recordingWithin(1000), false);
assert.deepEqual(api.haChannels(), []);
assert.deepEqual(api.rowItems(), []);
assert(!require.cache[player]);

function discover() {
  var tv = idle.open(root);
  tv.init(settings(function (uri, params, answer) {
    reads++;
    answer({ returnValue: true, channelList: [channel] });
    assert.strictEqual(tv.hasPlaylists(), true);
    assert.strictEqual(tv.onHome(), false);
    assert.strictEqual(tv.rowStatus().tuner, true);
    assert.strictEqual(tv.rowStatus().lineup, 1);
    var id = tv.tunerItem(channel.channelId);
    assert(id);
    assert.strictEqual(tv.tunerItem('missing'), null);
    assert.strictEqual(tv.status, undefined);
    assert(!fs.existsSync(path.join(dir, 'selection.json')));
    tv.stop();
    tv = idle.open(root);
    tv.init(settings(function () { assert.fail('cached tuner queried again'); }));
    tv.start();
    assert.strictEqual(tv.tunerItem(channel.channelId), id);
    assert.strictEqual(tv.status, undefined);
    assert.strictEqual(tv.lineup().channels[0].id, id);

    assert.strictEqual(changes, 1);
    assert.strictEqual(reads, 2);
    tv.stop();
    var selection = path.join(dir, 'selection.json');
    var saved = JSON.parse(fs.readFileSync(selection, 'utf8'));
    tv = idle.open(root);
    tv.init(settings(function () {}));
    tv.start();
    assert.strictEqual(tv.status, undefined);
    assert.strictEqual(tv.rowStatus().lineup, 1);
    tv.stop();
    saved.sections[0].except.push(id.split(':')[1]);
    fs.writeFileSync(selection, JSON.stringify(saved));
    tv = idle.open(root);
    tv.init(settings(function () {}));
    tv.start();
    assert.strictEqual(tv.lineup().channels.length, 0);
    tv.stop();
    clean();
    schedules();
  }));
  tv.start();
}

var finished = false;
function schedules() {
  fs.mkdirSync(dir);
  var now = Date.now(), fired = 0;
  var item = { id: 'p12345678:k1', title: 'News', start: now, end: now + 60000 };
  fs.writeFileSync(path.join(dir, 'reminders.json'), JSON.stringify([item]));
  var tv = idle.open(root);
  assert.strictEqual(tv, require('../server/lib/iptv'));
  tv.init({ stateDir: root, onReminder: function () { fired++; } });
  tv.start();
  assert.strictEqual(fired, 1);
  tv.stop();
  clean();
  fs.mkdirSync(dir);
  item.rid = 'r12345678';
  item.state = 'scheduled';
  item.start = now + 3600000;
  item.end = item.start + 60000;
  fs.writeFileSync(path.join(dir, 'recordings.json'), JSON.stringify([item]));
  tv = idle.open(root);
  tv.init({ stateDir: root });
  tv.start();
  assert.strictEqual(tv.recordings().recordings.length, 1);
  tv.stop();
  finished = true;
  console.log('ALL test-iptv-idle.js assertions passed!');
}
process.on('exit', function () { assert(finished); });
