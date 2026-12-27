/**
 * test/test-screensaver-boot.js - the chosen screen saver is kept while the
 * boot hook, which mounts it, is still at work (#2614).
 */
// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var assert = require('assert');
var path = require('path');
var mockEnv = require('./mocks/mock-env');

var APP_DIR = '/usr/palm/applications/com.webos.app.screensaver';
var HOOK = '/tmp/glasshouse-boot-hook';

var env = mockEnv.createMockEnv({ files: {} });
env.files[path.join(APP_DIR, 'appinfo.json')] = '{"type":"qml","main":"qml/main.qml"}';
env.install();
var screensavers = require('../server/lib/screensavers');
var staged = path.join(screensavers.SCREENSAVER_DIR, '.tvweb-screensaver');
var level = path.join(screensavers.SCREENSAVER_DIR, '.tvweb-brightness');

console.log('Running test-screensaver-boot.js ...');

function boot(mount, then) {
  env.files[HOOK] = '';
  env.files[staged] = 'pelagia';
  env.files[level] = '80';
  env.files[path.join(APP_DIR, '.tvweb-screensaver')] = null;
  env.files['/proc/self/mountinfo'] = null;
  screensavers.init();
  assert.strictEqual(env.files[staged], 'pelagia', 'kept while the hook is still to mount it');
  assert.strictEqual(env.files[level], '80', 'and its brightness');
  setTimeout(function () {
    assert.strictEqual(env.files[staged], 'pelagia', 'for as long as the hook runs');
    if (mount) {
      env.files['/proc/self/mountinfo'] = '1 2 0:1 /var/lib/tvweb/screensaver ' + APP_DIR + ' rw\n';
      env.files[path.join(APP_DIR, '.tvweb-screensaver')] = 'pelagia';
    }
    env.files[HOOK] = null;
    setTimeout(then, 400);
  }, 400);
}

boot(true, function () {
  assert.strictEqual(env.files[staged], 'pelagia', 'and once it is mounted');
  assert.strictEqual(screensavers.screensaverMode(), 'pelagia');
  boot(false, function () {
    assert.ok(!env.files[staged], 'one the hook did not mount is forgotten, as before');
    console.log('  \u2713 the chosen screen saver is kept until the boot hook has finished');
    console.log('ALL test-screensaver-boot.js assertions passed!\n');
  });
});
