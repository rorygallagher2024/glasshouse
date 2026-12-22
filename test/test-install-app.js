/**
 * test/test-install-app.js - assets/dashboard-app/install-app.sh: what it asks
 * Node for. The TV's folders and its Node are swapped for ones made here.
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
      });
    });
  });
});
