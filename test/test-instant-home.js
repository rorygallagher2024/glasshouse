// No TV files, app launches, mounts or systemd calls.
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var source = fs.readFileSync(path.join(__dirname, '../server/lib/instant-home.js'), 'utf8');
var dir = '/run/tvweb-instant';
var files = { '/etc/issue': 'webOS TV 5.6.2', '/usr/bin/systemd-run': 'yes' };
var running = [], serial = 0;
var digest = /var digest = '([a-f0-9]+)'/.exec(source)[1];
var mocks = {
  fs: {
    existsSync: function (p) { return p in files; },
    readFileSync: function (p) { return files[p] || ''; },
    writeFileSync: function (p, value) { files[p] = value; },
    unlinkSync: function (p) { delete files[p]; },
    mkdirSync: function (p) { files[p] = 'dir'; }
  },
  crypto: {
    randomBytes: function () { return String(++serial); },
    createHash: function () { return { update: function () { return this; }, digest: function () { return digest; } }; }
  },
  child_process: { execFile: function (cmd, args, cb) {
    assert.strictEqual(cmd, '/usr/bin/systemd-run');
    running.push(args[args.length - 1]);
    cb(null);
  } },
  './children': { launch: function (fn) { fn(); }, diedEarly: function () { return false; } }
};
var context = { module: {}, __dirname: '/server/lib', require: function (name) { return mocks[name]; } };
vm.runInNewContext(source, context);
var instant = context.module.exports;
var config = { device: { model: 'OLED55CX6LA', sw_version: '04.64.00' } };
function change(action, trial, front, ok) {
  var result;
  instant.change(config, { action: action, trial: trial }, front, function (r) { result = r.ok; });
  assert.strictEqual(result, ok);
}
assert.strictEqual(instant.status({}), null);
assert.strictEqual(instant.status({ device: { model: 'OLED55CX6LA', sw_version: '05.00.00' } }), null);
assert.strictEqual(instant.status({ device: { model: 'other', sw_version: '04.64.00' } }), null);
var good = digest;
digest = 'unrecognised';
change('try', '', true, false);
digest = good;
assert.strictEqual(instant.status(config).state, 'off');
change('try', '', false, false);
change('try', '', true, true);
change('try', '1', true, false);
files[dir + '/state'] = 'pending';
change('keep', '1', true, false);
instant.noteFrame({ boot: { firstFrame: 45 } });
change('keep', '', true, false);
change('keep', '1', false, false);
change('keep', '1', true, true);
assert.strictEqual(files[dir + '/keep'], '1');
files[dir + '/state'] = 'on';
files[dir + '/pid'] = '123';
files['/proc/123/comm'] = 'surface-manager';
change('off', '1', true, true);
assert.strictEqual(files[dir + '/keep'], undefined);
files[dir + '/state'] = 'off';
change('try', '2', true, true);
files[dir + '/state'] = 'pending';
change('keep', '1', true, false);
change('keep', '3', true, false);
change('off', '3', false, true);
assert.strictEqual(files[dir + '/cancel'], '1');
files[dir + '/state'] = 'on';
delete files['/proc/123/comm'];
assert.strictEqual(instant.status(config).state, 'off');
assert.deepEqual(running, ['try', 'off', 'try']);

// A saved preference can be cancelled before Home appears. No restart
// while another app is visible, while watching IPTV or without firmware.
var saved = '/var/lib/tvweb/instant-home.enabled';
function reboot() {
  Object.keys(files).forEach(function (key) {
    if (key.indexOf(dir) === 0) delete files[key];
  });
}
var beat = { focused: true, visible: 'visible' };
reboot();
files[saved] = good;
assert.strictEqual(instant.status(config).state, 'waiting');
change('off', '', false, true);
assert.strictEqual(files[saved], undefined);
files[saved] = good;
instant.noteFrame(beat, config, false);
instant.noteFrame({ focused: true, visible: 'visible', iptv: true }, config, true);
instant.noteFrame(beat, {}, true);
assert.strictEqual(files[saved], good);
instant.noteFrame(beat, { device: { model: 'OLED55CX6LA', sw_version: 'other' } }, true);
assert.strictEqual(files[saved], undefined);
files[saved] = good;
digest = 'changed';
instant.noteFrame(beat, config, true);
assert.strictEqual(files[saved], undefined);
digest = good;
files[saved] = good;
instant.noteFrame(beat, config, true);
assert.strictEqual(files[saved], undefined);
reboot();
instant.noteFrame(beat, config, true);
assert.deepEqual(running, ['try', 'off', 'try', 'resume']);
files[saved] = good;
instant.noteFrame(beat, config, true);
instant.noteFrame({ boot: { firstFrame: 45 } }, config, true);
files[dir + '/state'] = 'checking';
instant.noteFrame(beat, config, true);
assert.strictEqual(files[dir + '/keep'], undefined);
instant.noteFrame({ boot: { firstFrame: 45 } }, config, false);
assert.strictEqual(files[dir + '/keep'], undefined);
instant.noteFrame(beat, config, true);
assert.strictEqual(files[dir + '/keep'], '1');
assert.deepEqual(running, ['try', 'off', 'try', 'resume', 'resume']);
