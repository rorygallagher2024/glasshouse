/*
 * The gallery's live preview stages its own runner and removes the copy on
 * dismissal. The selected screensaver and its rendered files stay in place.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');

var temp = path.join(os.tmpdir(), 'glasshouse-test-preview-' + process.pid);
var app = 'com.tvweb.saverpreview';
var installed = path.join(temp, app);
var rendered = path.join(installed, 'preview', 'qml', 'main.qml');
var selected = '/usr/palm/applications/com.webos.app.screensaver/.tvweb-screensaver';
var stockManifest = '/usr/palm/applications/com.webos.app.screensaver/appinfo.json';
var source = 'user-mine';
var read = fs.readFileSync;
var tvState = 'Active Standby';
var calls = [];
var watched = false;

fs.mkdirSync(temp);
fs.readFileSync = function (file) {
  if (file === selected) return source;
  if (file === stockManifest) return '{"type":"qml","main":"qml/main.qml"}';
  return read.apply(fs, arguments);
};

var screensavers = require('../server/lib/screensavers');
screensavers.init({
  previewAppRoot: temp,
  config: { allowControl: true },
  saverRoots: [
    { dir: path.join(__dirname, '../server/assets/screensavers'), builtin: true },
    { dir: path.join(__dirname, 'fixtures/savers'), builtin: false }
  ],
  installPreviewApp: function (runtime, cb) {
    calls.push('install ' + runtime);
    fs.mkdirSync(installed);
    fs.writeFileSync(path.join(installed, 'appinfo.json'), '{}');
    cb({ ok: true });
  },
  luna: function (uri, args, cb) {
    if (uri.indexOf('/getPowerState') !== -1) return cb({ returnValue: true, state: tvState });
    calls.push(uri.slice(uri.lastIndexOf('/') + 1) + ' ' + args.id);
    cb({ returnValue: true });
  },
  watchKeys: function (on) { watched = on; },
  KEY_BACK: 158,
  injectKey: function (key, cb) {
    assert.strictEqual(key, 158);
    assert.strictEqual(tvState, 'Screen Saver');
    calls.push('back closes idle saver');
    screensavers.onPowerChange(tvState);
    tvState = 'Active';
    screensavers.onPowerChange(tvState);
    cb(true);
  }
});

screensavers.preview('clock', function (r) {
  assert.strictEqual(r.ok, false);
});
assert.deepStrictEqual(calls, [], 'a preview on standby neither installs nor launches an app');

tvState = 'Active';
screensavers.preview('clock', function (r) {
  assert.strictEqual(r.previewing, 'clock');
});
assert.strictEqual(screensavers.screensaverMode(), source);
assert.strictEqual(screensavers.screensaverList().previewing, 'clock');
assert.ok(watched);
assert.ok(fs.readFileSync(rendered, 'utf8').indexOf('appId: "' + app + '"') !== -1);
assert.ok(fs.readFileSync(rendered, 'utf8').indexOf('windowType: "_WEBOS_WINDOW_TYPE_OVERLAY"') !== -1);
screensavers.preview('ambient', function (r) {
  assert.strictEqual(r.ok, false, 'an in-progress preview is never overwritten');
});

screensavers.keyPressed(158);
assert.strictEqual(screensavers.screensaverList().previewing, null);
assert.strictEqual(screensavers.screensaverMode(), source);
assert.ok(!fs.existsSync(rendered) && !watched);
assert.deepStrictEqual(calls, ['install qml', 'launch ' + app, 'closeByAppId ' + app]);

// The idle saver is closed before the preview runner launches, including
// when a power event repeats the idle state during dismissal.
calls = [];
tvState = 'Screen Saver';
screensavers.onPowerChange(tvState);
screensavers.preview('clock', function (r) {
  assert.strictEqual(r.previewing, 'clock', r.error);
  assert.deepStrictEqual(calls, ['back closes idle saver', 'launch ' + app]);
  assert.strictEqual(screensavers.screensaverMode(), source);
  screensavers.closePreview(function (closed) {
    assert.ok(closed.ok && !fs.existsSync(rendered) && !watched);
    fs.readFileSync = read;
    fs.unlinkSync(path.join(installed, 'appinfo.json'));
    fs.rmdirSync(installed);
    fs.rmdirSync(temp);
    console.log('test-screensaver-preview.js passed');
  });
});
