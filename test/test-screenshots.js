/* Screenshot capture and retention. ES5. */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var screenshots = require('../server/lib/screenshots');
var directory = path.join(os.tmpdir(), 'tvweb-screenshots-' + process.pid);
fs.mkdirSync(directory);
process.on('exit', function () {
  fs.readdirSync(directory).forEach(function (name) {
    var file = path.join(directory, name);
    if (fs.lstatSync(file).isDirectory()) fs.rmdirSync(file);
    else fs.unlinkSync(file);
  });
  fs.rmdirSync(directory);
});
function checkCleanup() {
  screenshots.init({ directory: directory, now: function () { return 100000; }, enabled: true, webos: '10.3.1' });
  function file(name) { return path.join(directory, name); }
  function make(name, mb, modified) {
    var fd = fs.openSync(file(name), 'w');
    fs.ftruncateSync(fd, mb * 1024 * 1024); fs.closeSync(fd);
    fs.utimesSync(file(name), new Date(modified), new Date(modified));
  }
  function reset() {
    fs.readdirSync(directory).forEach(function (name) {
      if (/^capture_/.test(name) && name !== 'capture_empty.png' && fs.lstatSync(file(name)).isFile()) fs.unlinkSync(file(name));
    });
  }
  make('private.txt', 64, 1);
  fs.writeFileSync(file('capture_empty.png'), '');
  fs.symlinkSync(file('private.txt'), file('capture_link.png'));
  fs.mkdirSync(file('capture_directory.png'));
  var originalUnlink = fs.unlink, originalWarn = console.warn;
  var steps = [
    function oldest(next) {
      ['a', 'b', 'c', 'd'].forEach(function (id, index) { make('capture_' + id + '.png', 16, index + 1); });
      var removed = [];
      fs.unlink = function (name, cb) {
        removed.push(path.basename(name));
        if (removed.length === 1) screenshots.cleanup(function (r) {
          assert.strictEqual(r.ok, true); assert.strictEqual(removed.length, 1, 'overlapping cleanup is skipped');
        });
        originalUnlink(name, cb);
      };
      screenshots.cleanup(function (r) {
        fs.unlink = originalUnlink;
        assert.strictEqual(r.ok, true);
        assert.deepEqual(removed, ['capture_a.png', 'capture_b.png'], 'oldest files go first, stopping at 32 MiB');
        assert.ok(fs.existsSync(file('capture_c.png')) && fs.existsSync(file('capture_d.png')));
        assert.ok(fs.existsSync(file('private.txt')) && fs.existsSync(file('capture_empty.png')));
        assert.ok(fs.lstatSync(file('capture_link.png')).isSymbolicLink());
        assert.ok(fs.lstatSync(file('capture_directory.png')).isDirectory());
        screenshots.cleanup(function () { assert.strictEqual(fs.existsSync(file('capture_c.png')), true, 'the exact budget is kept'); next(); });
      });
    },
    function recentWrites(next) {
      reset(); make('capture_a.png', 20, 95000); make('capture_b.png', 20, 96000);
      screenshots.cleanup(function () {
        assert.ok(fs.existsSync(file('capture_a.png')), 'recent remote output is left alone');
        fs.utimesSync(file('capture_a.png'), new Date(1), new Date(1));
        fs.utimesSync(file('capture_b.png'), new Date(2), new Date(2));
        screenshots.cleanup(function () { assert.strictEqual(fs.existsSync(file('capture_a.png')), false); next(); });
      });
    },
    function afterCapture(next) {
      reset();
      var now = 100000, captures = [], scans = [];
      screenshots.init({ directory: directory, now: function () { return now++; }, enabled: true, webos: '10.3.1',
        luna: function (uri, payload, cb) { captures.push({ path: payload.path, reply: cb }); }
      });
      var originalRead = fs.readdir;
      fs.readdir = function (dir, cb) {
        var names = fs.readdirSync(dir);
        scans.push(function () { cb(null, names); });
      };
      function capture(modified) {
        screenshots.take('capture:DISPLAY:1920x1080');
        var request = captures.shift();
        make(path.basename(request.path), 20, modified);
        return request;
      }
      var first = capture(99000);
      first.reply({ returnValue: true });
      assert.strictEqual(scans.length, 1, 'successful capture starts cleanup');
      var second = capture(99500);
      second.reply({ returnValue: true });
      var writing = capture(1);
      assert.strictEqual(scans.length, 1, 'captures share one cleanup pass at a time');
      scans.shift()();
      assert.strictEqual(scans.length, 1, 'a capture completed during the scan prompts a fresh scan');
      fs.readdir = originalRead;
      var originalStat = fs.lstat;
      fs.lstat = function (name, cb) { cb(null, fs.lstatSync(name)); };
      fs.unlink = function (name, cb) { fs.unlinkSync(name); cb(null); };
      try {
        scans.shift()();
        assert.strictEqual(fs.existsSync(first.path), false, 'a confirmed recent capture can be trimmed immediately');
        assert.ok(fs.existsSync(second.path), 'the newest completed capture fits the budget');
        assert.ok(fs.existsSync(writing.path), 'in-flight files do not count toward retention or get deleted');
      } finally {
        fs.lstat = originalStat;
        fs.unlink = originalUnlink;
      }
      writing.reply(null);
      next();
    },
    function oversizedNewest(next) {
      reset();
      // Legacy Node reports modification times to the second.
      make('capture_old.png', 16, 1000);
      make('capture_large.png', 40, 2000);
      screenshots.cleanup(function () {
        assert.strictEqual(fs.existsSync(file('capture_old.png')), false);
        assert.ok(fs.existsSync(file('capture_large.png')), 'the newest capture survives even above the budget');
        next();
      });
    },
    function failedDeletion(next) {
      reset(); ['a', 'b', 'c'].forEach(function (id, index) { make('capture_' + id + '.png', 16, index + 1); });
      var warnings = [];
      fs.unlink = function (name, cb) { process.nextTick(function () { cb(new Error('denied')); }); };
      console.warn = function (message) { warnings.push(message); };
      screenshots.cleanup(function (r) {
        fs.unlink = originalUnlink; console.warn = originalWarn;
        assert.strictEqual(r.ok, false); assert.strictEqual(warnings.length, 1);
        assert.ok(fs.existsSync(file('capture_a.png')) && fs.existsSync(file('capture_c.png')));
        screenshots.cleanup(function (retried) {
          assert.strictEqual(retried.ok, true);
          assert.strictEqual(fs.existsSync(file('capture_a.png')), false, 'cleanup can retry after a failure');
          next();
        });
      });
    },
    function configuredLimit(next) {
      var limits = [64, 16, 0, -1, '64', null, Infinity, NaN, 1e308, undefined, { toString: null, valueOf: null }];
      (function check() {
        if (!limits.length) return next();
        var limit = limits.shift();
        reset();
        ['a', 'b', 'c'].forEach(function (id, index) { make('capture_' + id + '.png', 16, index + 1); });
        screenshots.init({ directory: directory, maxMiB: limit, now: function () { return 100000; }, enabled: true, webos: '10.3.1' });
        screenshots.cleanup(function (r) {
          assert.strictEqual(r.ok, true);
          var kept = ['a', 'b', 'c'].filter(function (id) { return fs.existsSync(file('capture_' + id + '.png')); });
          assert.deepEqual(kept, limit === 64 ? ['a', 'b', 'c'] : limit === 16 ? ['c'] : ['b', 'c'], 'configured budget or 32 MiB fallback');
          screenshots.list(function (listed) {
            assert.strictEqual(listed.maxBytes, (limit === 64 ? 64 : limit === 16 ? 16 : 32) * 1024 * 1024);
            check();
          });
        });
      })();
    }
  ];
  // Outside webOS 10 they stay off, whatever config.json says.
  steps.push(function (next) {
    ['4.4.3', '9.2.2', '11.1.0', ''].forEach(function (v) {
      screenshots.init({ directory: directory, enabled: true, webos: v });
      assert.strictEqual(screenshots.isSupported(), false, v);
      assert.strictEqual(screenshots.isEnabled(), false, v);
    });
    screenshots.init({ directory: directory, enabled: false, webos: '4.4.3', writeSettings: function () { throw new Error('saved'); } });
    screenshots.setEnabled(true, function (r) {
      assert.strictEqual(r.ok, false);
      assert.ok(/webOS 10/.test(r.error), r.error);
      console.log('  \u2713 offered only on webOS 10, and stays off elsewhere whatever config.json says');
      next();
    });
  });
  // Switched off, cleanup leaves everything alone: it runs only while on.
  steps.push(function (next) {
    make('capture_off_a.png', 40, 1000);
    make('capture_off_b.png', 1, 2000);
    screenshots.init({ directory: directory, maxMiB: 32, now: function () { return 100000; } });
    screenshots.cleanup(function (r) {
      assert.strictEqual(r.ok, true);
      assert.ok(fs.existsSync(file('capture_off_a.png')), 'nothing removed while switched off');
      fs.unlinkSync(file('capture_off_a.png'));
      fs.unlinkSync(file('capture_off_b.png'));
      console.log('  \u2713 cleanup runs only while screenshots are switched on');
      next();
    });
  });
  steps.push(function (next) {
    reset();
    make('capture_retry.png', 1, 1);
    var image = file('capture_retry.png'), filterDone, saved;
    screenshots.init({ directory: directory, enabled: true, webos: '10.3.1',
      writeSettings: function (patch, cb) { saved = patch.screenshots.enabled; cb(null); },
      onChange: function (on, cb) { assert.strictEqual(on, false); filterDone = cb; }
    });
    screenshots.setEnabled(false, function (failedFilter) {
      assert.deepEqual(failedFilter, { ok: false, error: 'filter refused' });
      assert.strictEqual(screenshots.isEnabled(), false, 'the gallery stays off');
      assert.strictEqual(screenshots.isDisablePending(), true);
      screenshots.setEnabled(true, function (blocked) { assert.strictEqual(blocked.ok, false); });
      make('capture_retry.png', 1, 1);
      fs.unlink = function (name, cb) { cb(new Error('unlink refused')); };
      screenshots.setEnabled(false, function (failedRemoval) {
        fs.unlink = originalUnlink;
        assert.strictEqual(failedRemoval.ok, false);
        assert.strictEqual(screenshots.isDisablePending(), true);
        assert.ok(fs.existsSync(image));
        screenshots.setEnabled(false, function (retried) {
          assert.deepEqual(retried, { ok: true, enabled: false });
          assert.strictEqual(screenshots.isDisablePending(), false);
          assert.strictEqual(fs.existsSync(image), false);
          console.log('  \u2713 failures restoring keys or deleting images keep switch-off retryable');
          next();
        });
        filterDone({ ok: true });
      });
      filterDone({ ok: true });
    });
    assert.strictEqual(saved, false);
    screenshots.setEnabled(false, function (overlap) { assert.strictEqual(overlap.ok, false); });
    filterDone({ ok: false, error: 'filter refused' });
  });
  steps.push(function (next) {
    reset();
    var calls = [], notices = [], finished = false;
    screenshots.init({ directory: directory, enabled: true, webos: '10.3.1',
      now: function () { return 123; },
      luna: function (uri, payload, cb) { calls.push({ uri: uri, payload: payload, reply: cb }); },
      toast: function (message) { notices.push(message); },
      writeSettings: function (patch, cb) { cb(null); }
    });
    screenshots.take('capture:GRAPHIC:3840x2160');
    var image = file('capture_1970-01-01T00-00-00-123Z.png');
    assert.strictEqual(calls[0].uri, 'com.webos.service.capture/executeOneShot');
    assert.deepEqual(calls[0].payload, { path: image, method: 'GRAPHIC', format: 'PNG', width: 3840, height: 2160 });
    calls[0].reply({ returnValue: false, errorText: 'Service does not exist' });
    assert.strictEqual(calls[1].uri, 'com.webos.service.tv.capture/executeOneShot');
    assert.deepEqual(calls[1].payload, calls[0].payload);
    calls[1].reply({ returnValue: true });
    assert.ok(/^Screenshot saved\./.test(notices[0]));
    screenshots.take('capture:VIDEO:960x540');
    assert.strictEqual(calls[2].uri, calls[1].uri, 'remember the legacy service');
    calls[2].reply({ returnValue: false, errorText: 'REFUSED_PERMISSION_DENIED' });
    assert.strictEqual(notices[1], 'Screenshot failed: REFUSED_PERMISSION_DENIED');
    screenshots.take('capture:DISPLAY:1920x1080');
    screenshots.setEnabled(false, function (result) {
      finished = true;
      assert.deepEqual(result, { ok: true, enabled: false });
      assert.strictEqual(fs.existsSync(image), false);
      console.log('  \u2713 captures use the saved options and switch-off waits to clear an image in flight');
      next();
    });
    screenshots.take('capture:DISPLAY:1920x1080');
    assert.strictEqual(calls.length, 4, 'disabled capture cannot start');
    assert.strictEqual(finished, false);
    fs.writeFileSync(image, 'late capture');
    calls[3].reply({ returnValue: true });
  });
  (function next() {
    if (!steps.length) return console.log('test-screenshots.js passed');
    steps.shift()(next);
  })();
}
checkCleanup();
