/**
 * test/test-subtitle-layers.js - the window layers the TV puts a tuner
 * channel's subtitles in, in each app that plays one (#3145)
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var takeover = require('../server/lib/home-takeover');

console.log('Running test-subtitle-layers.js ...');

var assets = path.join(__dirname, '..', 'server', 'assets');
var stageDir = path.join(os.tmpdir(), 'tvweb-subtitle-layers-' + process.pid);
function read(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

takeover.init({ stageDir: stageDir });
assert.strictEqual(takeover.stage().ok, true);
var staged = read(path.join(stageDir, 'appinfo.json'));
['index.html', 'appinfo.json'].forEach(function (f) { fs.unlinkSync(path.join(stageDir, f)); });
fs.readdirSync(path.join(stageDir, 'assets')).forEach(function (f) { fs.unlinkSync(path.join(stageDir, 'assets', f)); });
fs.rmdirSync(path.join(stageDir, 'assets'));
fs.rmdirSync(stageDir);

[staged, read(path.join(assets, 'home-app', 'appinfo.json')), read(path.join(assets, 'iptv-app', 'appinfo.json'))].forEach(function (app) {
  var group = app.windowGroup;
  assert.ok(group, app.id + ' has the layers');
  // The TV looks for a group named after the app the channel plays in.
  assert.strictEqual(group.name, app.id);
  assert.strictEqual(group.owner, true);
  // In front of the page, and never at one depth, which stops the TV's web engine.
  assert.deepEqual(group.ownerInfo.layers, [{ name: 'ttxSubtitleLayer', z: 2 }, { name: 'subtitleLayer', z: 1 }]);
});
assert.strictEqual(staged.id, 'com.webos.app.home');
console.log('  \u2713 in Glasshouse Home, under both its ids, and the IPTV app');

console.log('test-subtitle-layers.js passed');
