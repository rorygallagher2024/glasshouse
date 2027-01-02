/* The look of the sound system's volume on webOS 11 is kept, offered and restored (lib/remotekeys.js, lib/backup-parts.js). */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var rk = require('../server/lib/remotekeys');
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
  console.log('test-overlay-style.js passed');
});
