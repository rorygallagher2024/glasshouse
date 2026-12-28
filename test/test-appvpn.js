/**
 * test/test-appvpn.js - the VPN for an app: what bin/vpn is told as apps come
 * and go, and the dashboard's changes to its profiles. bin/vpn is a
 * fake one on a real socket.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var net = require('net');
var os = require('os');
var path = require('path');
var waitFor = require('./wait-for').waitFor;
var appvpn = require('../server/lib/appvpn');

console.log('Running test-appvpn.js ...');

if (process.platform === 'win32') { console.log('  - skipped: needs a Unix socket'); process.exit(0); }

// Not os.tmpdir(): a socket's path may be 104 characters at most, and macOS has a long one.
var dir = path.join('/tmp', 'tvweb-appvpn-' + process.pid);
var controller = path.join(dir, 'vpn');
var socket = path.join(dir, 'control');
var stateFile = path.join(dir, 'appvpn.json');
fs.mkdirSync(dir);

var said, started, clock, profiles, refuse, server, holdWait;

function reply(q) {
  var r = { profiles: profiles };
  if (refuse) { r.error = 'English'; r.key = refuse.key; r.arg = refuse.arg; return r; }
  if (q.do === 'delete') r.profiles = profiles = profiles.filter(function (p) { return p.id !== q.id; });
  if (q.do === 'rename') profiles[0].name = q.value;
  return r;
}
function listen(cb) {
  try { fs.unlinkSync(socket); } catch (e) {}
  server = net.createServer(function (c) {
    var text = '';
    c.on('error', function () {});
    c.on('data', function (d) {
      text += d;
      if (text.charAt(text.length - 1) !== '\n') return;
      var q = JSON.parse(text);
      text = '';
      if (q.do !== 'status') said.push(q);
      function answer() { c.write(JSON.stringify(reply(q)) + '\n'); }
      if (q.do === 'wait' && holdWait) holdWait = answer; else answer();
    });
  });
  server.listen(socket, cb);
}
function fresh(apps, opts, cb) {
  said = [];
  started = 0;
  clock = 1000000;
  refuse = null;
  holdWait = false;
  profiles = [{ id: 'home', name: 'Home', networks: ['192.168.50.0/24'], state: 'ready', used: false, wide: false, down: 5, up: 6 },
    { id: 'films', name: 'Films', networks: [], state: 'off', used: false, wide: true, down: 0, up: 0, problem: 'notStarted' }];
  fs.writeFileSync(stateFile, JSON.stringify({ apps: apps, rest: opts.rest }));
  appvpn.init({ stateDir: dir, controller: controller, socket: socket, now: function () { return clock; },
    afterMs: opts.afterMs || 60000, launchWaitMs: opts.launchWaitMs || 10000,
    exec: function (file, args, o, done) { assert.strictEqual(file, controller); assert.deepEqual(args, ['start']); started++; listen(function () { done(null, '{}'); }); } });
  cb();
}
function last() { return said[said.length - 1] || {}; }
function is(front, use) {
  return function () { return last().do === 'apps' && last().front === front && String(last().use) === String(use || ''); };
}
function saved() { return JSON.parse(fs.readFileSync(stateFile, 'utf8')).apps; }
var both = { youtube: 'films', jellyfin: 'home', plex: 'home' };

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }

step('without bin/vpn nothing is started and the dashboard gets nothing', function (done) {
  fresh(both, {}, function () {
    appvpn.start();
    appvpn.appChanged('youtube');
    appvpn.beforeLaunch('youtube', function () {
      appvpn.status(function (s) {
        assert.strictEqual(s, null);
        assert.strictEqual(started, 0);
        fs.writeFileSync(controller, '');
        done();
      });
    });
  });
});

step('with no app set it is left alone', function (done) {
  fresh({}, {}, function () {
    appvpn.start();
    appvpn.appChanged('youtube');
    appvpn.beforeLaunch('youtube', function () { assert.strictEqual(started, 0); done(); });
  });
});

step('at start every VPN in use by an app is made ready, and the controller started for it', function (done) {
  fresh(both, {}, function () {
    appvpn.start();
    waitFor(is(''), function () {
      assert.strictEqual(started, 1);
      assert.deepEqual(last().ready, ['films', 'home']);
      done();
    });
  });
});

step('each app has its own, and one for some networks stays a while beside the next', function (done) {
  fresh(both, {}, function () {
    appvpn.appChanged('jellyfin');
    waitFor(is('home'), function () {
      appvpn.appChanged('youtube');
      waitFor(is('films', 'home'), function () {
        appvpn.appChanged('netflix');
        waitFor(is('', 'films,home'), function () {
          clock += 60001;
          appvpn.appChanged('hbo');
          waitFor(is(''), done);
        });
      });
    });
  });
});

step('a Home screen or a bar on the way keeps the VPN, until it has been there long', function (done) {
  fresh(both, {}, function () {
    appvpn.appChanged('youtube');
    waitFor(is('films'), function () {
      var n = said.length;
      ['com.webos.app.home', 'com.tvweb.home', 'com.tvweb.homebar', '', 'youtube', 'com.tvweb.home'].forEach(appvpn.appChanged);
      setTimeout(function () {
        assert.strictEqual(said.length, n, 'nothing new to say');
        clock += 60001;
        appvpn.appChanged('com.webos.app.home');
        waitFor(is(''), function () {
          appvpn.appChanged('youtube');
          waitFor(is('films'), function () {
            // Glasshouse IPTV is an app like any other.
            appvpn.appChanged('com.tvweb.iptv');
            waitFor(is('', 'films'), done);
          });
        });
      }, 30);
    });
  });
});

step('its time runs out by itself', function (done) {
  fresh(both, { afterMs: 20 }, function () {
    appvpn.init({ stateDir: dir, controller: controller, socket: socket, afterMs: 20 });
    appvpn.appChanged('youtube');
    waitFor(is('films'), function () {
      appvpn.appChanged('com.webos.app.home');
      waitFor(is(''), done);
    });
  });
});

step('in standby every tunnel goes, and waking in the app brings them back', function (done) {
  fresh(both, {}, function () {
    appvpn.appChanged('youtube');
    waitFor(is('films'), function () {
      appvpn.powerChanged('Suspend');
      waitFor(function () { return is('')() && last().ready.length === 0; }, function () {
        appvpn.powerChanged('Active');
        waitFor(is('films'), done);
      });
    });
  });
});

step('Home opens an app once its VPN has answered, others at once', function (done) {
  fresh(both, {}, function () {
    holdWait = true;
    var opened = false, other = false;
    appvpn.beforeLaunch('netflix', function () { other = true; });
    assert.ok(other);
    appvpn.beforeLaunch('youtube', function () { opened = true; });
    waitFor(function () { return typeof holdWait === 'function'; }, function () {
      assert.strictEqual(opened, false);
      assert.strictEqual(said[said.length - 2].front, 'films', 'in use before it is waited for');
      assert.strictEqual(last().id, 'films');
      holdWait();
      waitFor(function () { return opened; }, done);
    });
  });
});

step('a server that does not answer does not keep the app from opening', function (done) {
  fresh(both, { launchWaitMs: 5 }, function () {
    holdWait = true;
    appvpn.beforeLaunch('youtube', done);
  });
});

step('a controller that was restarted is told again', function (done) {
  fresh(both, {}, function () {
    appvpn.appChanged('youtube');
    waitFor(is('films'), function () {
      said = [];
      server.close();
      try { fs.unlinkSync(socket); } catch (e) {}
      appvpn.status(function (s) {
        assert.strictEqual(started, 1);
        assert.ok(s.ok);
        waitFor(is('films'), done);
      });
    });
  });
});

step('the dashboard sees each profile, and what is wrong with it', function (done) {
  fresh(both, {}, function () {
    appvpn.status(function (s) {
      assert.deepEqual(s, { ok: true, apps: both, rest: '', profiles: [
        { id: 'home', name: 'Home', networks: ['192.168.50.0/24'], state: 'ready', used: false, wide: false, down: 5, up: 6, error: '' },
        { id: 'films', name: 'Films', networks: [], state: 'off', used: false, wide: true, down: 0, up: 0, error: 'The VPN could not start.' }] });
      done();
    });
  });
});

step('a VPN is given to the app in front at once, and only one there is', function (done) {
  fresh({}, {}, function () {
    appvpn.appChanged('youtube');
    appvpn.change({ action: 'app', id: 'youtube', profile: 'gone' }, function (r) {
      assert.strictEqual(r.ok, false);
      appvpn.change({ action: 'app', id: '../x', profile: 'films' }, function (bad) {
        assert.strictEqual(bad.ok, false);
        appvpn.change({ action: 'app', id: 'youtube', profile: 'films' }, function (set) {
          assert.ok(set.ok && is('films')());
          assert.deepEqual(saved(), { youtube: 'films' });
          appvpn.change({ action: 'app', id: 'youtube', profile: '' }, function () {
            assert.deepEqual(saved(), {});
            assert.ok(is('')());
            assert.deepEqual(last().ready, []);
            done();
          });
        });
      });
    });
  });
});

step('all other apps have one, which an app\'s own goes before', function (done) {
  fresh({ jellyfin: 'home' }, { rest: 'films' }, function () {
    appvpn.start();
    waitFor(function () { return is('')() && last().rest === 'films'; }, function () {
      appvpn.appChanged('jellyfin');
      waitFor(function () { return is('home')() && last().rest === 'films'; }, function () {
        appvpn.powerChanged('Suspend');
        waitFor(function () { return last().rest === ''; }, function () {
          appvpn.powerChanged('Active');
          appvpn.change({ action: 'app', id: '', profile: '' }, function (r) {
            assert.ok(r.ok && r.rest === '' && last().rest === '');
            assert.deepEqual(saved(), { jellyfin: 'home' });
            appvpn.change({ action: 'app', profile: 'home' }, function (set) {
              assert.strictEqual(set.rest, 'home');
              appvpn.change({ action: 'delete', id: 'home' }, function (gone) {
                assert.strictEqual(gone.rest, '');
                done();
              });
            });
          });
        });
      });
    });
  });
});

step('a program that does not start is said to, on the dashboard', function (done) {
  fresh(both, {}, function () {
    server.close();
    try { fs.unlinkSync(socket); } catch (e) {}
    appvpn.init({ stateDir: dir, controller: controller, socket: socket, exec: function (f, a, o, cb) { cb(new Error('ENOEXEC')); } });
    appvpn.status(function (s) {
      assert.deepEqual(s, { ok: false, error: 'The VPN could not start.' });
      listen(done);
    });
  });
});

step('a file is added, and one that is refused says why without its keys', function (done) {
  fresh({}, {}, function () {
    appvpn.change({ action: 'add', name: 'New', conf: '[Interface]\nPrivateKey = secret', networks: '10.0.0.0/8' }, function (r) {
      assert.ok(r.ok);
      assert.deepEqual(last(), { do: 'add', name: 'New', conf: '[Interface]\nPrivateKey = secret', value: '10.0.0.0/8' });
      assert.strictEqual(JSON.stringify(r).indexOf('secret'), -1);
      refuse = { key: 'unsupported', arg: 'PostUp' };
      appvpn.change({ action: 'add', name: 'New', conf: 'x' }, function (no) {
        assert.strictEqual(no.ok, false);
        assert.strictEqual(no.error, 'Glasshouse does not support PostUp in a profile. Remove that line and add the file again.');
        var n = said.length;
        appvpn.change({ action: 'add', conf: new Array(appvpn.MAX_CONF + 2).join('x') }, function (big) {
          assert.strictEqual(big.ok, false);
          assert.strictEqual(said.length, n);
          done();
        });
      });
    });
  });
});

step('a profile is edited, and one removed is taken from its apps', function (done) {
  fresh(both, {}, function () {
    appvpn.change({ action: 'edit', id: 'home', name: 'House', networks: '10.0.0.0/8' }, function (r) {
      assert.ok(r.ok);
      assert.strictEqual(r.profiles[0].name, 'House');
      appvpn.change({ action: 'delete', id: 'home' }, function (gone) {
        assert.ok(gone.ok);
        assert.deepEqual(saved(), { youtube: 'films' });
        assert.strictEqual(gone.profiles.length, 1);
        appvpn.change({ action: 'delete', id: '../x' }, function (bad) { assert.strictEqual(bad.ok, false); done(); });
      });
    });
  });
});

(function nextStep() {
  var s = steps.shift();
  if (!s) {
    server.close();
    [controller, socket, stateFile].forEach(function (f) { try { fs.unlinkSync(f); } catch (e) {} });
    fs.rmdirSync(dir);
    console.log('test-appvpn.js: all passed');
    return process.exit(0);
  }
  s.fn(function () { console.log('  ✓ ' + s.name); setImmediate(nextStep); });
})();
