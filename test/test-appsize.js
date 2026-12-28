/*
 * test/test-appsize.js - lib/appsize.js: the size Glasshouse's apps ask the TV
 * to draw them at, and that every page of fixed size fits the smaller one.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var appsize = require('../server/lib/appsize');
var apps = require('../server/lib/apps');

console.log('Running test-appsize.js ...');

var dir = path.join(os.tmpdir(), 'gh-appsize-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var file = path.join(dir, 'app-size');
var asked = 0;

function tv(webos, reply) {
  appsize.init({ stateDir: dir, webosVersion: webos, luna: function (uri, params, cb) {
    asked++;
    assert.strictEqual(uri, 'com.webos.service.tv.systemproperty/getSystemInfo');
    assert.deepEqual(params, { keys: ['UHD'] });
    cb(reply);
  } });
}
function detect() {
  var got;
  appsize.detect(function (changed) { got = changed; });
  return got;
}

// A 4K TV, and any whose answer is not clear, keeps 1920x1080 and has no file.
[['4.4.3', { returnValue: true, UHD: 'true' }], ['9.2.2', { returnValue: true, UHD: 'true' }],
  ['3.0.0', null], ['3.0.0', { returnValue: false }], ['3.0.0', { returnValue: true, UHD: '' }]].forEach(function (c) {
  tv(c[0], c[1]);
  assert.strictEqual(detect(), false);
  assert.strictEqual(appsize.size(), '1920x1080');
  assert.ok(!fs.existsSync(file));
});
console.log('  ✓ a 4K TV, or one that does not say, is left at 1920x1080');

// webOS 2 is not asked: a 55EG910V is not 4K and shows a 1920x1080 app whole.
asked = 0;
tv('2.2.3', { returnValue: true, UHD: 'false' });
assert.strictEqual(detect(), false);
assert.strictEqual(asked, 0);
assert.strictEqual(appsize.size(), '1920x1080');
console.log('  ✓ webOS 2 keeps 1920x1080');

// webOS 7+ is not asked either: a 32LQ630BPSA (webOS 7, 1366x768) scales 1920x1080
// whole and puts 1280x720 in the top-left corner; a stale app-size file is removed.
asked = 0;
tv('7.3.1', { returnValue: true, UHD: 'false' });
assert.strictEqual(detect(), false);
assert.strictEqual(asked, 0);
assert.strictEqual(appsize.size(), '1920x1080');
fs.writeFileSync(file, '1280x720\n');
assert.strictEqual(appsize.size(), '1280x720');
assert.strictEqual(detect(), true, 'stale app-size on webOS 7+ is removed');
assert.strictEqual(asked, 0);
assert.strictEqual(appsize.size(), '1920x1080');
assert.ok(!fs.existsSync(file));
console.log('  ✓ webOS 7+ keeps 1920x1080 and removes a stale app-size file');

tv('3.0.0', { returnValue: true, UHD: 'false' });
assert.strictEqual(detect(), true, 'the apps need another size');
assert.strictEqual(appsize.size(), '1280x720');
assert.strictEqual(detect(), false, 'known from then on');
tv('3.0.0', null);
assert.strictEqual(detect(), false);
assert.strictEqual(appsize.size(), '1280x720', 'a lost answer changes nothing');
console.log('  ✓ a TV that is not 4K has its apps drawn at 1280x720, and it is remembered');

// The dashboard's tiles, which the server keeps in step.
var tile = path.join(dir, 'com.tvweb.dashboard');
fs.mkdirSync(tile);
fs.writeFileSync(path.join(tile, 'appinfo.json'), '{"id":"com.tvweb.dashboard","resolution":"1920x1080"}');
function tileSize() { return JSON.parse(fs.readFileSync(path.join(tile, 'appinfo.json'), 'utf8')).resolution; }
assert.deepEqual(apps.syncLauncherAppinfo(dir), ['com.tvweb.dashboard']);
assert.strictEqual(tileSize(), '1280x720');
assert.deepEqual(apps.syncLauncherAppinfo(dir), []);
tv('3.0.0', { returnValue: true, UHD: 'true' });
assert.strictEqual(detect(), true, 'put right if it was wrong');
assert.ok(!fs.existsSync(file));
assert.deepEqual(apps.syncLauncherAppinfo(dir), ['com.tvweb.dashboard']);
assert.strictEqual(tileSize(), '1920x1080');
console.log('  ✓ the dashboard\'s tile follows it both ways');

fs.unlinkSync(path.join(tile, 'appinfo.json'));
fs.rmdirSync(tile);
fs.rmdirSync(dir);

// A page laid out in fixed pixels carries the same rule that fits it to 1280x720.
var assets = path.join(__dirname, '..', 'server', 'assets');
var rules = {}, fixed = 0;
fs.readdirSync(assets).filter(function (f) { return /\.html$/.test(f); })
  .concat(fs.readdirSync(assets).filter(function (d) { return /-app$/.test(d); }).map(function (d) { return d + '/index.html'; }))
  .forEach(function (f) {
    var html;
    try { html = fs.readFileSync(path.join(assets, f), 'utf8'); } catch (e) { return; }
    if (!/^html,body\{width:1920px/m.test(html)) return;
    fixed++;
    var rule = /^@media \(width:1280px\)\{.*$/m.exec(html);
    assert.ok(rule, f + ' fits a page drawn at 1280x720');
    rules[rule[0]] = f;
  });
assert.ok(fixed >= 6, 'the bars, the settings panel, the question and the camera');
assert.strictEqual(Object.keys(rules).length, 1, 'the same way in each');
console.log('  ✓ each page of fixed size fits itself to 1280x720');
