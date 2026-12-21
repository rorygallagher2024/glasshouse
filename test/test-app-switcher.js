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
function list() {
  var result;
  switcher.list(opts, function (r) { result = r.cards; });
  return result;
}
try {
  fs.writeFileSync(snapshot('player'), '');
  fs.writeFileSync(snapshot('private'), '');
  fs.symlinkSync(snapshot('private'), snapshot('video'));
  switcher.configure({ blue: switcher.action });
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
  switcher.configure({});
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
  console.log('App switcher tests passed');
} finally {
  fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
  fs.rmdirSync(dir);
}
