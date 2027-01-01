/* The look of the volume on webOS 11, and whether the TV's own is drawn, is kept, offered and restored (lib/remotekeys.js, lib/backup-parts.js). */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var rk = require('../server/lib/remotekeys');
var changes = 0;
var dir = path.join(os.tmpdir(), 'glasshouse-overlay-style-' + process.pid);
fs.mkdirSync(dir);
process.on('exit', function () {
  fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
  fs.rmdirSync(dir);
});
function luna(uri, payload, cb) {
  var reply = { returnValue: true, configs: {}, settings: {}, apps: [] };
  if (uri === 'com.webos.service.config/getConfigs') {
    reply.configs['com.webos.surfacemanager.keyFiltersCpp'] = [{ file: '/usr/lib/libappLaunch.so' }];
  }
  cb(reply);
}
rk.init({ luna: luna, stateDir: dir, filtersDir: path.join(dir, 'absent'), preProcessLibrary: path.join(dir, 'absent.so'),
  tvVolumeBarChanged: function () { changes++; },
  soundbarPaired: function () { return true; }, inputBarApp: function (action, cb) { if (cb) cb({ ok: true }); } });

rk.getVolumeSettings(function (r) {
  assert.strictEqual(r.speakerBarOverlay, true, 'drawn in the overlay here');
  assert.strictEqual(r.overlayStyle, 'vertical', 'the pill unless another is chosen');
  ['dial', 'dial-corner', 'vertical'].forEach(function (look) {
    rk.setOverlayStyle(look, function (set) { assert.ok(set.ok, set.error); });
    assert.strictEqual(rk.speakerOverlayStyle(), look);
  });
  rk.setOverlayStyle('dial-corner', function (set) { assert.ok(set.ok, set.error); });
  rk.setOverlayStyle('ring', function (bad) { assert.strictEqual(bad.ok, false, 'only a look there is'); });
  rk.setVolumeHdrDim(false, function (set) { assert.ok(set.ok, set.error); });
  assert.strictEqual(rk.speakerOverlayStyle(), 'dial-corner', 'not lost as another setting is saved');
  // The TV's own volume in the same overlay, which needs no sound system.
  assert.strictEqual(r.tvVolumeBarOffered, true);
  assert.strictEqual(r.tvVolumeBar, false, 'off unless switched on');
  assert.strictEqual(rk.tvVolumeBarOn(), false);
  rk.setTvVolumeBar('on', function (bad) { assert.strictEqual(bad.ok, false); });
  rk.setTvVolumeBar(true, function (set) { assert.ok(set.ok, set.error); });
  assert.strictEqual(changes, 1, 'and lib/tvvolume told');
  rk.setOverlayStyle('dial', function (set) { assert.ok(set.ok, set.error); });
  rk.setVolumeHdrDim(true, function (set) { assert.ok(set.ok, set.error); });
  assert.strictEqual(rk.tvVolumeBarOn(), true, 'not lost as another setting is saved');
  rk.setTvVolumeBar(false, function (set) { assert.ok(set.ok, set.error); });
  assert.strictEqual(rk.tvVolumeBarOn(), false);
  // The list on the Appearance tab saves both at once.
  changes = 0;
  rk.setOverlayStyle('dial-corner', function (bad) { assert.strictEqual(bad.ok, false); }, 'yes');
  assert.strictEqual(rk.speakerOverlayStyle(), 'dial', 'nothing saved by a bad request');
  rk.setOverlayStyle('dial-corner', function (set) { assert.ok(set.ok, set.error); }, true);
  assert.deepEqual([rk.speakerOverlayStyle(), rk.tvVolumeBarOn(), changes], ['dial-corner', true, 1]);
  rk.setOverlayStyle('dial', function (set) { assert.ok(set.ok, set.error); });
  assert.deepEqual([rk.tvVolumeBarOn(), changes], [true, 1], 'a look alone, as from a backup, leaves the speakers as they were');
  rk.setTvVolumeBar(false, function (set) { assert.ok(set.ok, set.error); });
  assert.strictEqual(rk.speakerOverlayStyle(), 'dial');
  // An empty directory for the older filters does not mean the TV accepts a filter chain.
  rk.init({ luna: luna, stateDir: dir, filtersDir: dir, preProcessLibrary: path.join(dir, 'absent.so'),
    cecLog: function () { return false; },
    inputBarApp: function (action, cb) { if (cb) cb({ ok: true }); } });
  rk.getVolumeSettings(function (settings) {
    assert.strictEqual(settings.speakerBarOffered, false);
    assert.strictEqual(settings.tvVolumeBarOffered, true);
    rk.setTvVolumeBar(true, function (set) { assert.ok(set.ok, set.error); });
    assert.strictEqual(rk.tvVolumeBarOn(), true);
    assert.strictEqual(rk.speakerOverlayStyle(), 'dial');
  });
  console.log('test-overlay-style.js passed');
});
