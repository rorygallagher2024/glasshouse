/**
 * test-switchoff.js - lib/switchoff.js: the old TV's closing picture mounted
 * over LG's logo only where LG's file works as the drawing needs, put back
 * by another choice, and LG Logo Display set to match.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var switchOff = require('../server/lib/switchoff');

var dir = path.join(fs.realpathSync(os.tmpdir()), 'switchoff-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var lgFile = path.join(dir, 'MasterBrand.qml'), mountinfo = path.join(dir, 'mountinfo');
var own = path.join(dir, 'switchoff', 'MasterBrand.qml');
var LG = 'import QtQuick 2.12\nimport SystemUIComponent 1.0\nStarfishSystemUIWindow {\n    Connections { target: root.lifeCycleStatus }\n' +
  '    function done() { root.responseOffLogoRequest(true); }\n}\n';

var ran, saved, sent, config, mountFails;
function start(text, conf) {
  ran = []; saved = []; sent = []; mountFails = false;
  config = conf || {};
  if (text === null) { try { fs.unlinkSync(lgFile); } catch (e) {} } else fs.writeFileSync(lgFile, text);
  fs.writeFileSync(mountinfo, '20 1 8:1 / / ro - squashfs /dev/root ro\n');
  switchOff.init({
    config: config, stateDir: dir, mountinfo: mountinfo, lgFile: lgFile,
    writeSettings: function (patch, cb) { saved.push(patch); cb(null); },
    luna: function (uri, params, cb) { sent.push(params.settings.lgLogoDisplay); cb({ returnValue: true }); },
    exec: function (cmd, args, opts, cb) {
      ran.push([cmd].concat(args));
      if (mountFails) return cb(new Error('refused'));
      fs.writeFileSync(mountinfo, cmd === '/bin/mount' ? '20 1 8:2 /var/lib/tvweb/switchoff/MasterBrand.qml ' + lgFile + ' rw - ext4 /dev/x rw\n' : '');
      cb(null);
    }
  });
}

// Chosen: written, mounted over LG's file, and LG's setting switched on.
start(LG);
assert.strictEqual(switchOff.state(true), 'logo');
assert.strictEqual(switchOff.state(false), 'off');
assert.strictEqual(switchOff.state(undefined), undefined, 'nothing to choose where the TV has no LG Logo Display');
var answer = null;
function keep(r) { answer = r; }
switchOff.set('crt', keep);
assert.deepEqual(answer, { ok: true });
assert.deepEqual(ran, [['/bin/mount', '--bind', own, lgFile]]);
assert.strictEqual(fs.readFileSync(own, 'utf8'), switchOff.QML);
assert.deepEqual(saved, [{ switchOffPicture: 'crt' }]);
assert.deepEqual(sent, ['on']);
assert.strictEqual(switchOff.state(true), 'crt');
assert.strictEqual(switchOff.state(false), 'off', 'LG Logo Display off on the TV shows nothing');

// Again at a server start with the mount still there: written afresh, not mounted twice.
fs.writeFileSync(own, 'an earlier version');
switchOff.apply(keep);
assert.strictEqual(ran.length, 1);
assert.strictEqual(fs.readFileSync(own, 'utf8'), switchOff.QML);

// LG's logo again, then nothing.
switchOff.set('logo', keep);
assert.deepEqual(ran[1], ['/bin/umount', lgFile]);
assert.strictEqual(saved[1].switchOffPicture, undefined);
assert.strictEqual(switchOff.state(true), 'logo');
switchOff.set('off', keep);
assert.strictEqual(ran.length, 2, 'nothing left to unmount');
assert.deepEqual(sent, ['on', 'on', 'off']);

// After a TV restart the mount is gone, and made again.
start(LG, { switchOffPicture: 'crt' });
switchOff.apply(keep);
assert.strictEqual(ran.length, 1);

// A mount that fails is reported, and LG's setting is left alone.
start(LG);
mountFails = true;
switchOff.set('crt', keep);
assert.strictEqual(answer.ok, false);
assert.deepEqual(sent, []);

// Not offered with no such file (webOS 4), or one that works another way.
[null, 'import QtQuick 2.4\nItem {}\n', LG.replace('responseOffLogoRequest', 'answerOffLogo')].forEach(function (text) {
  start(text, { switchOffPicture: 'crt' });
  assert.strictEqual(switchOff.state(true), undefined);
  switchOff.apply(keep);
  assert.deepEqual(answer, { ok: true });
  switchOff.set('crt', keep);
  assert.strictEqual(answer.ok, false);
  assert.deepEqual(ran, []);
});
start(LG);
switchOff.set('sparkles', keep);
assert.strictEqual(answer.ok, false);
assert.deepEqual(saved, []);

// The drawing itself: balanced, and always answers the TV.
assert.strictEqual((switchOff.QML.match(/\{/g) || []).length, (switchOff.QML.match(/\}/g) || []).length);
assert.ok(/late; interval: 2000; onTriggered: root\.finish\(\)/.test(switchOff.QML));

console.log('ALL test-switchoff.js assertions passed!');
