'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var os = require('os');
var switcher = require('../server/lib/app-switcher');
var recent = require('../server/lib/home-recent-apps');
var dir = path.join(os.tmpdir(), 'glasshouse-switcher-' + process.pid);
var active = [{ id: 'player', appType: 'web' }, { id: 'private' }, { id: 'overlay', defaultWindowType: 'overlay' }];
var stops = [], removed = [];
fs.mkdirSync(dir);
function snapshot(id) { return path.join(dir, id + '_Mon_Dec_21_13_57_00_2026.PNG'); }
var opts = {
  layout: { hidden: { app: ['hidden'] }, excludedRecents: ['private'], appNames: { player: 'Music' } },
  hidden: ['hdmi3'], skip: {}, legacy: true, dir: dir,
  apps: ['player', 'video', 'private', 'hidden', 'overlay'].map(function (id) { return { id: id, title: id }; }),
  devices: [1, 2, 3].map(function (port) { return { id: 'hdmi' + port, name: 'Port ' + port, port: port }; }),
  front: 'com.webos.app.hdmi2',
  running: function (cb) { cb(active); }, canClose: function () { return true; }
};
recent.init({ luna: function (uri, body, cb) {
  if (/removeRecent$/.test(uri)) { removed.push(body.appId); return cb({ returnValue: true }); }
  if (/listRecents$/.test(uri)) return cb({ recentsAppList: removed.length ? [] : [{ appId: 'video', cardSnapShotFilePath: snapshot('video') }] });
  if (/running$/.test(uri)) return cb({ running: active });
  assert.strictEqual(uri, 'com.palm.webappmanager/killApp');
  stops.push(body.appId);
  active = active.filter(function (a) { return a.id !== body.appId; });
  cb({ returnValue: true });
} });
function listResult() {
  var result;
  switcher.list(opts, function (r) { result = r; });
  return result;
}
function list() { return listResult().cards; }
function checkTarget(result, id, backTo) {
  assert.strictEqual(result.target && result.target.id, id);
  assert.strictEqual(result.backTo, backTo);
}
try {
  fs.writeFileSync(snapshot('player'), '');
  fs.writeFileSync(snapshot('private'), '');
  fs.symlinkSync(snapshot('private'), snapshot('video'));
  switcher.configure([switcher.action]);
  ['private', 'hidden', 'com.webos.app.hdmi3', 'player', 'com.webos.app.hdmi1', 'player', opts.front].forEach(switcher.note);
  var cards = list();
  assert.deepEqual(cards.map(function (c) { return c.name; }), ['Music', 'Port 1']);
  assert.strictEqual(switcher.image('player'), snapshot('player'));
  assert.strictEqual(switcher.image('private'), null);
  assert.strictEqual(switcher.image('video'), null);
  assert.ok(cards[0].canClose);
  switcher.close(cards[1].id, function (r) { assert.ok(!r.ok); });
  switcher.note('player');
  switcher.close('player', function (r) { assert.ok(!r.ok); });
  assert.deepEqual(stops, []);
  switcher.note(opts.front);
  switcher.close(['player', 'private'], function (r) { assert.ok(!r.ok); });
  switcher.close(['player', cards[1].id], function (r) { assert.ok(!r.ok); });
  assert.deepEqual(stops, []);
  switcher.close(['player'], function (r) { assert.ok(r.ok); });
  assert.deepEqual(stops, ['player']);
  assert.deepEqual(list().map(function (c) { return c.name; }), ['Port 1']);
  switcher.configure([]);
  opts.legacy = false;
  assert.ok(list()[0].image.indexOf('/api/home/recents/image?id=video') === 0);
  switcher.note('video', true);
  switcher.note('player', true);
  switcher.note('', true);
  active.push({ id: 'player', appType: 'web' });
  cards = list();
  assert.deepEqual(cards.map(function (c) { return c.id; }), ['player', 'video']);
  assert.ok(cards[0].canClose && cards[1].canClose);
  switcher.close(['player', 'video'], function (r) { assert.ok(r.ok); });
  assert.deepEqual(removed, ['video'], 'remove the unloaded recent without killing it');
  assert.deepEqual(stops, ['player', 'player']);
  assert.deepEqual(active.map(function (a) { return a.id; }), ['private', 'overlay']);
  assert.deepEqual(list(), []);

  // The channel watched last is sorted in by time, once, and is not a card to close.
  var card = { id: 'pl:c1', name: 'News HD', logo: '/api/iptv/logo?pl=pl&id=c1', at: 30 };
  opts.apps.push({ id: 'iptv', title: 'IPTV' }, { id: 'film', title: 'Film' });
  active = [{ id: 'player' }, { id: 'iptv' }];
  switcher.note('player', true);
  switcher.note('iptv', true);
  switcher.note('', true);
  opts.fromHome = true; opts.channel = card; opts.channelApp = 'iptv';
  assert.strictEqual(list().map(function (c) { return c.id; }).indexOf('channel'), -1, 'no channel card until switched on');
  assert.ok(!list()[0].last, 'nor a label on the first card');
  opts.layout.switcherChannel = true;
  opts.cardTimes = { iptv: 20 };
  var ids = function (result) { return (result || listResult()).cards.map(function (c) { return c.id; }); };
  var result = listResult();
  cards = result.cards;
  assert.deepEqual(ids(result), ['channel', 'player']);
  assert.strictEqual(cards[0].channel, 'pl:c1');
  assert.ok(!cards[0].canClose && cards[0].last);
  switcher.close('channel', function (r) { assert.ok(!r.ok); });
  checkTarget(result, 'channel', 'Back to News HD');
  assert.strictEqual(result.target.channel, card.id);
  opts.layout.switcherChannel = false;
  result = listResult();
  assert.strictEqual(ids(result).indexOf('channel'), -1);
  checkTarget(result, 'channel', 'Back to News HD');
  assert.strictEqual(result.target.channel, card.id);
  opts.layout.switcherChannel = true;
  // Two apps since the channel: it stands behind both.
  active.push({ id: 'film' });
  switcher.note('player', true);
  switcher.note('film', true);
  switcher.note('', true);
  opts.cardTimes = { iptv: 20, player: 40, film: 50 };
  result = listResult();
  cards = result.cards;
  assert.deepEqual(ids(result), ['film', 'player', 'channel']);
  assert.ok(cards[0].last && !cards[2].last);
  checkTarget(result, 'film', 'Back to Film');
  // One since, one before.
  opts.cardTimes = { iptv: 20, player: 10, film: 50 };
  assert.deepEqual(ids(), ['film', 'channel', 'player']);
  // Its own app opened again since, for the guide: both are offered.
  switcher.note('iptv', true);
  switcher.note('', true);
  opts.cardTimes = { iptv: 60, player: 10, film: 50 };
  assert.deepEqual(ids(), ['iptv', 'film', 'channel', 'player']);
  opts.channel = null;
  cards = list();
  assert.deepEqual(cards.map(function (c) { return c.id; }), ['iptv', 'film', 'player']);
  assert.ok(cards[0].last && !cards[1].last);
  var input = 'com.webos.app.hdmi1';
  switcher.note(input, true);
  switcher.note('', true);
  opts.channel = card;
  opts.cardTimes[input] = 70;
  result = listResult();
  assert.strictEqual(ids(result)[0], input);
  checkTarget(result, input, 'Back to Port 1');
  opts.layout.switcherInputs = false;
  result = listResult();
  assert.deepEqual(ids(result), ['iptv', 'film', 'channel', 'player']);
  checkTarget(result, input, 'Back to Port 1');
  assert.strictEqual(result.target.deviceId, 'hdmi1');
  assert.ok(!result.cards[0].last);
  opts.fromHome = false;
  result = listResult();
  assert.ok(!result.cards[0].last);
  checkTarget(result, null, '');
  // The app left last is not among the cards: nothing is called last.
  opts.fromHome = true;
  opts.channel = null;
  switcher.note('private', true);
  result = listResult();
  assert.ok(!result.cards[0].last);
  checkTarget(result, null, '');
  console.log('App switcher tests passed');
} finally {
  fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
  fs.rmdirSync(dir);
}
