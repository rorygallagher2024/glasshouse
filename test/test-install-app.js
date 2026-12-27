/**
 * test/test-install-app.js - assets/dashboard-app/install-app.sh: what it asks
 * Node for, and who can read what it installs. The TV's folders, its Node and
 * its luna-send are swapped for ones made here.
 */

// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-install-app.js ...');

if (process.platform === 'win32') {
  console.log('  - skipped: no /bin/sh');
  process.exit(0);
}

var root = path.join(os.tmpdir(), 'gh-install-app-' + process.pid);
var ID = 'com.example.app';
var src = path.join(root, 'src');
var app = path.join(root, 'applications', ID);
var started = path.join(root, 'node-started');
[root, src, path.join(root, 'applications'), app].forEach(function (d) { fs.mkdirSync(d); });

function write(f, text, mode) { fs.writeFileSync(f, text); if (mode) fs.chmodSync(f, mode); }
var page = '<script>\n  var PORT = 8080;                // tvweb:port\n</script>\n';
write(path.join(src, 'appinfo.json'), '{\n  "id": "' + ID + '"\n}\n');
write(path.join(src, 'index.html'), page);
write(path.join(app, 'appinfo.json'), '{\n  "id": "' + ID + '"\n}\n');
write(path.join(app, 'index.html'), page.replace('8080', '9090'));

// Stands in for Node reading config.json, and leaves a mark.
var stub = path.join(root, 'node');
write(stub, '#!/bin/sh\necho x >> "' + started + '"\necho 9090\n', 493);

var script = path.join(root, 'install-app.sh');
write(script, fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'dashboard-app', 'install-app.sh'), 'utf8')
  .split('/usr/bin/node').join(stub)
  .split('/var/lib/tvweb/app-size').join(path.join(root, 'app-size'))
  .split('/media/developer/apps/usr/palm/applications').join(path.join(root, 'applications')));

// execFile, as node 0.10 has no execFileSync.
function run(action, port, cb) {
  try { fs.unlinkSync(started); } catch (e) {}
  // No luna-send on this PATH: nothing is ever installed.
  var env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  if (port) env.TVWEB_PORT = port;
  child.execFile('/bin/sh', [script, action, src], { env: env }, function (err, out) {
    assert.ifError(err);
    cb({ out: String(out).trim(), node: fs.existsSync(started) });
  });
}

function clean(d) {
  fs.readdirSync(d).forEach(function (f) {
    var p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) clean(p); else fs.unlinkSync(p);
  });
  fs.rmdirSync(d);
}

process.on('exit', function () { clean(root); });

run('status', '', function (st) {
  assert.strictEqual(JSON.parse(st.out).installed, true);
  assert.strictEqual(st.node, false, 'a status needs no port');
  console.log('  ✓ whether an app is installed is answered without starting Node');

  run('refresh', '9090', function (given) {
    assert.deepEqual(JSON.parse(given.out), { ok: true, installed: true, refreshed: false });
    assert.strictEqual(given.node, false, 'the server\'s own port is used');

    run('refresh', '', function (asked) {
      assert.deepEqual(JSON.parse(asked.out), { ok: true, installed: true, refreshed: false });
      assert.strictEqual(asked.node, true, 'without it config.json is read');
      console.log('  ✓ a refresh takes the port the server passes, or reads it');

      // The page is compared with the port in place: another one is a page to install.
      run('refresh', '8081', function (other) {
        assert.ok(/no luna-send/.test(other.out), 'a changed port refreshes the app');
        console.log('  ✓ a changed port still counts as a change');
        permissions();
      });
    });
  });
});

// The TV's web user reads the installed page, whatever umask the install ran
// under and however private the source files are (#2456).
function permissions() {
  var bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(src, 'assets'));
  // Stands in for the install service: unpacks the package, and as on webOS 9
  // leaves a folder already there with the modes it had.
  write(path.join(bin, 'luna-send'), '#!/bin/sh\nfor a in "$@"; do last=$a; done\n' +
    'ipk=$(printf %s "$last" | sed \'s/.*"ipkUrl":"\\([^"]*\\)".*/\\1/\')\n' +
    'mkdir "' + root + '/unpacked"; cd "' + root + '/unpacked" && tar -xzpf "$(dirname "$ipk")/data.tar.gz"\n' +
    'cp -R usr/palm/applications/' + ID + '/. "' + app + '/"\nrm -r "' + root + '/unpacked"\n' +
    'echo \'{"state":"installed"}\'\n', 493);
  write(path.join(src, 'packageinfo.json'), '{}\n');
  write(path.join(src, 'assets', 'icon80.png'), 'icon');
  ['appinfo.json', 'index.html', 'packageinfo.json', 'assets/icon80.png'].forEach(function (f) {
    fs.chmodSync(path.join(src, f), 384);   // 0600
  });
  var env = { PATH: bin + ':/usr/bin:/bin:/usr/sbin:/sbin', TVWEB_PORT: '9090' };
  function shell(line, cb) {
    child.execFile('/bin/sh', ['-c', line], { env: env }, function (err, out) { assert.ifError(err); cb(String(out).trim()); });
  }
  function readable() {
    [['.', 5], ['assets', 5], ['appinfo.json', 4], ['index.html', 4], ['assets/icon80.png', 4]].forEach(function (f) {
      assert.strictEqual(fs.statSync(path.join(app, f[0])).mode & 7 & f[1], f[1], f[0] + ' can be read by every user');
    });
  }
  var strict = 'umask 077; chmod 700 "' + app + '"; /bin/sh "' + script + '" ';
  shell(strict + 'install "' + src + '"', function (said) {
    assert.ok(/added to the home screen/.test(said), said);
    readable();
    console.log('  ✓ an installed app can be read by the TV\'s web user under any umask');

    // One installed unreadable by an earlier release is put right where it is.
    shell('chmod 700 "' + app + '/assets"; chmod 600 "' + app + '/index.html"; ' + strict + 'refresh "' + src + '"', function (again) {
      assert.deepEqual(JSON.parse(again), { ok: true, installed: true, refreshed: false }, 'without installing it again');
      readable();
      console.log('  ✓ one an earlier release left unreadable is put right at a refresh');
      size();
    });
  });

  // A TV that draws apps at 1280x720 (lib/appsize.js): the installed copy asks for it, once.
  function size() {
    var info = '{\n  "id": "' + ID + '",\n  "resolution": "1920x1080"\n}\n';
    var refresh = '/bin/sh "' + script + '" refresh "' + src + '"';
    function installed() { return JSON.parse(fs.readFileSync(path.join(app, 'appinfo.json'), 'utf8')).resolution; }
    fs.writeFileSync(path.join(src, 'appinfo.json'), info);
    shell(refresh, function () {
      assert.strictEqual(installed(), '1920x1080');
      write(path.join(root, 'app-size'), '1280x720\n');
      shell(refresh, function (said) {
        assert.ok(/added to the home screen/.test(said), said);
        assert.strictEqual(installed(), '1280x720');
        assert.strictEqual(fs.readFileSync(path.join(src, 'appinfo.json'), 'utf8'), info, 'the release\'s own file is left');
        shell(refresh, function (again) {
          assert.deepEqual(JSON.parse(again), { ok: true, installed: true, refreshed: false }, 'and is not installed again');
          console.log('  ✓ on a TV that draws apps at 1280x720 the app asks for that size');
        });
      });
    });
  }
}
