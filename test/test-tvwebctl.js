/**
 * test/test-tvwebctl.js - The watchdog restarts a wedged server, frees a stuck
 * child and clears a dead server's leftovers, gives LG's Home its place back
 * after repeated restarts, and leaves a healthy one alone
 *
 * Runs server/tvwebctl itself against test/mocks/fake-server.js, with its
 * files in a temporary directory and its timings shortened. Needs Linux's
 * /proc and start-stop-daemon, so it is skipped elsewhere.
 *
 * Strict ES5: runs on node 0.12.
 */
var child = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-tvwebctl.js ...');

var CTL = path.join(__dirname, '..', 'server', 'tvwebctl');

// Portable node_flags() check (runs on macOS and Linux, Node 0.10+).
function testNodeFlags(done) {
  var fdir = path.join(os.tmpdir(), 'tvwebctl-flags-' + process.pid);
  fs.mkdirSync(fdir);
  var cases = [
    { name: 'node0', ver: 'v0.12.2', opts: '  --max_semi_space_size\n', want: '--optimize_for_size --max_semi_space_size=1 ' },
    { name: 'node20', ver: 'v20.12.2', opts: '  --optimize-for-size\n  --max-semi-space-size\n', want: '--optimize-for-size --max-semi-space-size=1 ' },
    { name: 'node20-no-opts', ver: 'v20.12.2', opts: '', want: '' }
  ];
  var ctlSrc = fs.readFileSync(CTL, 'utf8');
  var fnMatch = ctlSrc.match(/node_flags\(\) \{[\s\S]*?\n\}/);
  if (!fnMatch) {
    console.error('  ✗ node_flags() not found in server/tvwebctl');
    process.exit(1);
  }
  var fnSrc = fnMatch[0];
  var i = 0;
  function cleanupFlags() {
    cases.forEach(function (c) { try { fs.unlinkSync(path.join(fdir, c.name)); } catch (e) {} });
    try { fs.rmdirSync(fdir); } catch (e) {}
  }
  function next() {
    if (i >= cases.length) {
      cleanupFlags();
      console.log('  ✓ node_flags() emits V8 heap flags for Node 0.x and newer Node when supported');
      return done();
    }
    var c = cases[i++];
    var mockNode = path.join(fdir, c.name);
    var optsEsc = c.opts.replace(/'/g, "'\\''");
    fs.writeFileSync(mockNode, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo ' + c.ver + '; else printf \'%s\' \'' + optsEsc + '\'; fi\n');
    fs.chmodSync(mockNode, 493);
    child.execFile('sh', ['-c', fnSrc + '\nNODE="$1"; node_flags', 'sh', mockNode], { encoding: 'utf8' }, function (err, stdout) {
      if (err) { cleanupFlags(); console.error('  ✗ node_flags ' + c.name + ' failed: ' + err.message); process.exit(1); }
      var got = String(stdout || '').replace(/\n$/, '');
      if (got !== c.want) {
        cleanupFlags();
        console.error('  ✗ node_flags ' + c.name + ': expected ' + JSON.stringify(c.want) + ', got ' + JSON.stringify(got));
        process.exit(1);
      }
      next();
    });
  }
  next();
}

testNodeFlags(function () {
var hasDaemon = false;
try { child.execSync('command -v start-stop-daemon', { stdio: 'ignore' }); hasDaemon = true; } catch (e) {}
if (process.platform !== 'linux' || !hasDaemon) {
  console.log('  - skipped: needs Linux with start-stop-daemon');
  console.log('ALL test-tvwebctl.js assertions passed!\n');
  process.exit(0);
}

var dir = path.join(os.tmpdir(), 'tvwebctl-' + process.pid);
fs.mkdirSync(dir);
var APP = path.join(dir, 'tvweb.js');
fs.writeFileSync(APP, fs.readFileSync(path.join(__dirname, 'mocks', 'fake-server.js')));
var MODE = path.join(dir, 'mode');
var RESTARTS = path.join(dir, 'tvweb.restarts');
var PIDFILE = path.join(dir, 'tvweb.pid');

var env = {};
for (var k in process.env) env[k] = process.env[k];
env.TVWEB_APP = APP;
env.TVWEB_LOG = path.join(dir, 'tvweb.log');
env.TVWEB_PIDFILE = PIDFILE;
env.TVWEB_WATCHPID = path.join(dir, 'tvwebwatch.pid');
env.TVWEB_BEAT = path.join(dir, 'tvweb.beat');
env.TVWEB_RESTARTS = RESTARTS;
env.TVWEB_NODE = process.execPath;
env.TVWEB_CHECK = '2';
env.TVWEB_STALE = '4';
env.TVWEB_STARTUP = '0';
env.TVWEB_STARTUP_STALE = '4';
env.FAKE_MODE = MODE;
// The watchdog's release of LG's Home, without running the TV's on this machine.
env.TVWEB_RELEASE = 'touch ' + path.join(dir, 'released');
// The stop's putting back of LG's volume bar, where the server hid it (lib/volumeoverlay).
env.TVWEB_LUNA_SEND = 'touch ' + path.join(dir, 'volume-bar-back');
// Glasshouse Home's input taken away (lib/homeinput): eim as a C2 answers, each call logged.
var EIM_LOG = path.join(dir, 'eim-calls');
var EIM_SEND = path.join(dir, 'eim-send.sh');
fs.writeFileSync(EIM_SEND, '#!/bin/sh\n' +
  'echo "$3 $4" >> ' + JSON.stringify(EIM_LOG) + '\n' +
  'case "$3" in\n' +
  // After a cold start on the Home input eim reports no physical input, where FAKE_EIM_COLD is set.
  '  */getLastInput) if [ -n "$FAKE_EIM_IPTV" ]; then echo \'{ "returnValue": true, "lastSourceId": "MVPD_IP", "lastSourceAppId": "com.tvweb.iptv", ' +
  '"physicalLastSourceId": "HDMI_2", "physicalLastSourceAppId": "com.webos.app.hdmi2" }\'; elif [ -n "$FAKE_EIM_COLD" ]; then echo \'{ "returnValue": true, "lastSourceId": "MVPD_IP", "lastSourceAppId": "com.tvweb.homeinput", ' +
  '"physicalLastSourceId": "", "physicalLastSourceAppId": "" }\'; else echo \'{ "returnValue": true, "lastSourceId": "MVPD_IP", "lastSourceAppId": "com.tvweb.homeinput", ' +
  '"physicalLastSourceId": "HDMI_1", "physicalLastSourceAppId": "com.webos.app.hdmi1" }\'; fi ;;\n' +
  '  */getForegroundAppInfo) echo \'{"returnValue":true,"appId":"com.tvweb.homeinput"}\' ;;\n' +
  '  *) echo \'{"returnValue":true}\' ;;\n' +
  'esac\n');
fs.chmodSync(EIM_SEND, 493);
env.TVWEB_EIM_SEND = EIM_SEND;

// A tvwebctl that does not return would hang the test with nothing said.
function ctl(cmd) {
  try {
    return child.execSync('sh ' + CTL + ' ' + cmd, { env: env, encoding: 'utf8', timeout: 30000 });
  } catch (e) {
    if (cmd === 'stop' || !e.signal) throw e;
    finish(1, 'tvwebctl ' + cmd + ' had not returned after 30s');
  }
}
function mode(m) { fs.writeFileSync(MODE, m); }
function read(f) { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } }
function serverPid() { return parseInt(read(PIDFILE), 10) || 0; }
// A killed server is reparented to pid 1, and where that is not an init that
// reaps orphans (some containers) it stays a zombie, which kill(pid, 0) still
// finds.
// 0 is never a server: the pid file is missing for a moment in a restart, and
// kill(0) signals this test's own process group, so alive(0) was true and the
// SIGKILL meant for the server killed the test (CI, node 0.12).
function alive(pid) {
  if (!(pid > 1)) return false;
  try { process.kill(pid, 0); } catch (e) { return false; }
  return !/^\d+ \(.*\) Z/.test(read('/proc/' + pid + '/stat'));
}

function finish(code, why) {
  try { ctl('stop'); } catch (e) {}
  if (why) console.error('  ✗ ' + why + '\n--- restarts ---\n' + read(RESTARTS) + '--- log ---\n' + read(env.TVWEB_LOG).slice(-2000));
  child.execSync('rm -rf ' + dir);
  if (!code) console.log('ALL test-tvwebctl.js assertions passed!\n');
  process.exit(code);
}

function waitFor(what, test, ms, cb) {
  var start = Date.now();
  (function poll() {
    if (test()) return cb();
    if (Date.now() - start > ms) return finish(1, 'timed out after ' + ms + 'ms waiting for ' + what);
    setTimeout(poll, 250);
  })();
}

function after(ms, cb) { setTimeout(cb, ms); }

// Watchdogs of this tvwebctl, as its own ps match sees them.
var WATCH = fs.realpathSync(CTL) + ' watch';
function watchdogs() {
  return child.execSync('ps -eo pid,args', { encoding: 'utf8' }).split('\n').filter(function (l) {
    return l.indexOf(WATCH) !== -1;
  }).length;
}

mode('beat');
ctl('start');
waitFor('the server and its heartbeat', function () { return alive(serverPid()) && read(env.TVWEB_BEAT); }, 10000, function () {
  var first = serverPid();

  // 0. A second start leaves the running server as the only one
  ctl('start');
  var copies = child.execSync('ps -eo args', { encoding: 'utf8' }).split('\n').filter(function (l) {
    return l.trim().slice(-APP.length) === APP;
  });
  if (serverPid() !== first) return finish(1, 'a second start replaced the pid file');
  if (copies.length !== 1) return finish(1, 'a second start left ' + copies.length + ' servers running');
  console.log('  ✓ a second start leaves the running server as the only one');

  // The server and watchdog run from /, so a deleted caller directory cannot break restarts
  var serverCwd = fs.readlinkSync('/proc/' + first + '/cwd');
  if (serverCwd !== '/') return finish(1, 'server cwd is ' + serverCwd + ', expected /');
  var watchPid = parseInt(read(env.TVWEB_WATCHPID), 10);
  if (watchPid) {
    var watchCwd = fs.readlinkSync('/proc/' + watchPid + '/cwd');
    if (watchCwd !== '/') return finish(1, 'watchdog cwd is ' + watchCwd + ', expected /');
  }

  // 1. A server that keeps beating is left alone
  after(9000, function () {
    if (read(RESTARTS)) return finish(1, 'a healthy server was restarted');
    if (serverPid() !== first) return finish(1, 'the server pid changed');
    console.log('  ✓ a server that keeps beating is left alone');

    // 2. A frozen server is restarted
    mode('freeze');
    waitFor('the wedge restart', function () { return /event loop wedged/.test(read(RESTARTS)); }, 30000, function () {
      mode('beat');
      waitFor('a new server', function () { return serverPid() && serverPid() !== first && alive(serverPid()); }, 10000, function () {
        if (alive(first)) return finish(1, 'the frozen server was left running');
        console.log('  ✓ a frozen server is restarted after two stale checks');
        var second = serverPid();

        // 3. A child stuck as node is killed and the server carries on
        mode('stuck');
        waitFor('the stuck child to be killed', function () { return /stuck before exec/.test(read(RESTARTS)); }, 20000, function () {
          mode('beat');
          var stuck = parseInt(read(MODE + '.child'), 10);
          waitFor('the stuck child to be gone', function () { return !alive(stuck); }, 5000, function () {
            // Failed once in CI (Node 20) with no restart logged; say which it was.
            var now = serverPid();
            if (now !== second || !alive(second)) {
              var procs = '';
              try { procs = child.execSync('ps -eo pid,ppid,stat,args', { encoding: 'utf8' }); } catch (e) {}
              return finish(1, 'the server was ' + (now !== second ? 'replaced (pid ' + second + ' -> ' + now + ')' : 'gone (pid ' + second + ')') +
                ' after a stuck child was killed\n--- processes ---\n' + procs.split('\n').filter(function (l) {
                  return /node|tvwebctl|sh -c/.test(l);
                }).join('\n'));
            }
            console.log('  ✓ a child stuck as node is killed, and the server carries on');

            // 4. A dead server's leftover copy is cleared before a new one starts
            var leftover = child.spawn(process.execPath, [APP], { env: env, detached: true, stdio: 'ignore' });
            leftover.unref();
            if (!alive(second)) return finish(1, 'no server to kill, the pid file read ' + second);
            process.kill(second, 'SIGKILL');
            waitFor('the restart after the server died', function () {
              return /process gone/.test(read(RESTARTS)) && serverPid() !== second && alive(serverPid());
            }, 20000, function () {
              waitFor('the leftover copy to be cleared', function () { return !alive(leftover.pid); }, 5000, function () {
                console.log('  ✓ a dead server\'s leftover copy is cleared before a new one starts');

                // 4b. A third restart inside ten minutes gives LG's Home its
                // place back, as Glasshouse Home's page would wait on black
                var third = serverPid();
                if (!alive(third)) return finish(1, 'no server to kill, the pid file read ' + third);
                process.kill(third, 'SIGKILL');
                waitFor('LG\'s Home given back', function () {
                  return /3 restarts in 600s - LG's Home given back/.test(read(RESTARTS)) && fs.existsSync(path.join(dir, 'released')) &&
                    serverPid() !== third && alive(serverPid());
                }, 20000, function () {
                console.log('  ✓ a third restart in ten minutes gives LG\'s Home its place back, and the server still starts');

                // 5. A second watchdog, as two starts at one moment leave, is
                // cleared by a restart, and a start beside one adds none
                var extra = child.spawn('sh', [fs.realpathSync(CTL), 'watch'], { env: env, detached: true, stdio: 'ignore' });
                extra.unref();
                waitFor('the extra watchdog', function () { return watchdogs() === 2; }, 5000, function () {
                  ctl('restart');
                  waitFor('the extra watchdog to be cleared', function () { return !alive(extra.pid); }, 5000, function () {
                  // start-stop-daemon -b returns before the new watchdog exists,
                  // so the count is 0 for a moment after the restart
                  waitFor('one watchdog after the restart', function () { return watchdogs() === 1; }, 5000, function () {
                    ctl('start');
                    if (watchdogs() !== 1) return finish(1, 'a start beside a watchdog left ' + watchdogs());
                    console.log('  ✓ a restart clears an extra watchdog, and a start adds none');
                    // 6. A stop puts LG's volume bar back where the server hid it, and only then
                    ctl('stop');
                    if (fs.existsSync(path.join(dir, 'volume-bar-back'))) return finish(1, 'a stop with LG\'s volume bar not hidden changed it');
                    fs.writeFileSync(path.join(dir, 'volume-osd-hidden'), '');
                    ctl('stop');
                    if (!fs.existsSync(path.join(dir, 'volume-bar-back'))) return finish(1, 'a stop left LG\'s volume bar hidden');
                    if (fs.existsSync(path.join(dir, 'volume-osd-hidden'))) return finish(1, 'a stop left the marker');
                    console.log('  ✓ a stop puts LG\'s volume bar back where it was hidden');
                    // 7. A stop takes Glasshouse Home's input away where it was added, and only then
                    ctl('stop');
                    if (read(EIM_LOG)) return finish(1, 'a stop with no Home input asked eim: ' + read(EIM_LOG));
                    fs.writeFileSync(path.join(dir, 'home-input-on'), '');
                    ctl('stop');
                    var calls = read(EIM_LOG);
                    if (calls.indexOf('setLastInput {"type":"HDMI_1","appId":"com.webos.app.hdmi1"}') === -1) return finish(1, 'the last physical input was not put back: ' + calls);
                    if (calls.indexOf('deleteDevice {"appId":"com.tvweb.homeinput"}') === -1) return finish(1, 'the input was not taken away: ' + calls);
                    if (calls.indexOf('applicationManager/launch') !== -1) return finish(1, 'a stop switched inputs: ' + calls);
                    if (fs.existsSync(path.join(dir, 'home-input-on'))) return finish(1, 'a stop left the Home input marker');
                    console.log('  \u2713 a stop takes Glasshouse Home\'s input away and puts the last physical input back, switching nothing');
                    // 8. With none reported after a cold start, the one the server saved on the marker
                    fs.writeFileSync(EIM_LOG, '');
                    fs.writeFileSync(path.join(dir, 'home-input-on'), 'MVPD_IP-com.tvweb.homeinput\nHDMI_3 com.webos.app.hdmi3\n');
                    env.FAKE_EIM_COLD = '1';
                    ctl('stop');
                    delete env.FAKE_EIM_COLD;
                    if (read(EIM_LOG).indexOf('setLastInput {"type":"HDMI_3","appId":"com.webos.app.hdmi3"}') === -1) return finish(1, 'the saved physical input was not put back: ' + read(EIM_LOG));
                    console.log('  \u2713 with no physical input reported, a stop puts back the one the server saved');
                    // 9. Glasshouse IPTV as the last input, while an app is open over a channel
                    fs.writeFileSync(EIM_LOG, '');
                    fs.writeFileSync(path.join(dir, 'iptv-last-input'), '');
                    env.FAKE_EIM_IPTV = '1';
                    ctl('stop');
                    delete env.FAKE_EIM_IPTV;
                    if (read(EIM_LOG).indexOf('setLastInput {"type":"HDMI_2","appId":"com.webos.app.hdmi2"}') === -1) return finish(1, 'Glasshouse IPTV was left as the last input: ' + read(EIM_LOG));
                    if (read(EIM_LOG).indexOf('deleteDevice') !== -1) return finish(1, 'an input that was never added was taken away: ' + read(EIM_LOG));
                    if (fs.existsSync(path.join(dir, 'iptv-last-input'))) return finish(1, 'a stop left the last input marker');
                    console.log('  \u2713 a stop puts the last input back where Glasshouse IPTV was it');
                    finish(0);
                  });
                  });
                });
                });
              });
            });
          });
        });
      });
    });
  });
});
});
