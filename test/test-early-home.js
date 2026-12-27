/**
 * test/test-early-home.js - the Magic Remote's Home on webOS 2 before the
 * server is up (server/early-home.sh): the boot hook's copy starts the relay
 * and notes a press, the server's takes the same relay over without it letting
 * go, and the relay ends where no server comes.
 *
 * The relay is a stand-in with its rules: it ends 2 s after the last byte on
 * its stdin, or once that closes.
 */
// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-early-home.js ...');

if (process.platform === 'win32') {
  console.log('  - skipped: no sh');
  process.exit(0);
}

var SCRIPT = path.join(__dirname, '..', 'server', 'early-home.sh');
var base = path.join(os.tmpdir(), 'early-home-' + process.pid + '-' + Date.now());
fs.mkdirSync(base);

var RELAY = [
  '#!' + process.execPath,
  'var fs = require("fs"), d = __dirname, timer, down = false;',
  'function end(n) { fs.writeSync(1, "EXIT " + n + "\\n"); process.exit(n); }',
  'function kept() { clearTimeout(timer); timer = setTimeout(function () { end(15); }, 2000); }',
  'fs.appendFileSync(d + "/started", "x");',
  'fs.writeSync(1, "READY\\n");',
  'process.stdin.on("data", function (b) { if (String(b).indexOf("Q") >= 0) end(0); kept(); });',
  'process.stdin.on("end", function () { end(16); });',
  'kept();',
  'setInterval(function () {',
  '  if (!fs.existsSync(d + "/press")) return;',
  '  fs.unlinkSync(d + "/press");',
  '  fs.writeSync(1, "HOME 1\\nHOME 0\\n");',
  '}, 30);',
  'process.on("exit", function () { fs.appendFileSync(d + "/ended", "x"); });'
].join('\n');

// A copy of it all for each case, as they run side by side.
function setup(name) {
  var dir = path.join(base, name);
  fs.mkdirSync(dir);
  var relay = path.join(dir, 'relay.js');
  fs.writeFileSync(relay, RELAY);
  fs.chmodSync(relay, 493); // 0755
  var env = {};
  Object.keys(process.env).forEach(function (k) { env[k] = process.env[k]; });
  env.GLASSHOUSE_RELAY = relay;
  env.GLASSHOUSE_EARLY_DIR = path.join(dir, 'early');
  return {
    dir: dir,
    early: env.GLASSHOUSE_EARLY_DIR,
    sh: function (word) {
      var c = child.spawn('sh', [SCRIPT, word], { env: env, stdio: ['pipe', 'pipe', 'ignore'] });
      c.out = '';
      c.stdout.on('data', function (d) { c.out += d; });
      c.stdin.on('error', function () {});
      return c;
    },
    has: function (f) { return fs.existsSync(path.join(dir, f)); },
    count: function (f) { try { return fs.readFileSync(path.join(dir, f), 'utf8').length; } catch (e) { return 0; } },
    press: function () { fs.writeFileSync(path.join(dir, 'press'), ''); }
  };
}

function until(what, ready, cb) {
  var end = Date.now() + 20000;
  (function look() {
    if (ready()) return cb();
    if (Date.now() > end) throw new Error('never happened: ' + what);
    setTimeout(look, 30);
  })();
}

function keepAlive(c) {
  var t = setInterval(function () { c.stdin.write('P'); }, 300);
  c.stdin.write('P');
  c.on('exit', function () { clearInterval(t); });
}

function takenOver(done) {
  var tv = setup('taken');
  tv.sh('run');
  until('the relay ready', function () { return tv.has('early/ready'); }, function () {
    tv.press();
    until('the press noted', function () { return tv.has('early/pressed'); }, function () {
      var server = tv.sh('join');
      keepAlive(server);
      until('the press told', function () { return /^READY\nPRESSED\n/.test(server.out); }, function () {
        until('the early copy gone', function () { return !tv.has('early'); }, function () {
          tv.press();
          until('a press since', function () { return /HOME 1\nHOME 0\n/.test(server.out); }, function () {
            assert.strictEqual(tv.count('started'), 1, 'the same relay all along');
            assert.strictEqual(tv.count('ended'), 0);
            server.stdin.write('Q');
            server.on('exit', function () {
              assert.ok(/EXIT 0\n$/.test(server.out), 'and its own word on why it ended: ' + server.out);
              console.log('  \u2713 the server takes over the relay the boot hook started, and hears of a press before it');
              done();
            });
          });
        });
      });
    });
  });
}

function serverDies(done) {
  var tv = setup('dies');
  tv.sh('run');
  until('the relay ready', function () { return tv.has('early/ready'); }, function () {
    var server = tv.sh('join');
    keepAlive(server);
    until('taken over', function () { return !tv.has('early') && /READY/.test(server.out); }, function () {
      assert.strictEqual(server.out.indexOf('PRESSED'), -1, 'no press, none told');
      server.stdin.end();
      until('the relay ended', function () { return tv.count('ended') === 1; }, function () {
        console.log('  \u2713 the remote goes back to LG when the server stops');
        done();
      });
    });
  });
}

function serverBusy(done) {
  var tv = setup('busy');
  tv.sh('run');
  until('the relay ready', function () { return tv.has('early/ready'); }, function () {
    var server = tv.sh('join');
    until('taken over', function () { return !tv.has('early') && /READY/.test(server.out); }, function () {
      // Not a word from the server for longer than the relay waits.
      setTimeout(function () {
        assert.strictEqual(tv.count('ended'), 0, 'still held');
        server.stdin.end();
        until('the relay ended', function () { return tv.count('ended') === 1; }, function () {
          console.log('  \u2713 a server too busy starting to keep it does not lose the button');
          done();
        });
      }, 3500);
    });
  });
}

function cutShort(done) {
  var tv = setup('cut');
  var hook = tv.sh('run');
  until('the relay ready', function () { return tv.has('early/ready'); }, function () {
    hook.kill('SIGKILL');
    until('the relay ended', function () { return tv.count('ended') === 1; }, function () {
      var server = tv.sh('join');
      keepAlive(server);
      until('one of its own', function () { return /READY/.test(server.out); }, function () {
        assert.strictEqual(tv.count('started'), 2);
        assert.strictEqual(tv.has('early'), false);
        server.stdin.write('Q');
        server.on('exit', function () {
          console.log('  \u2713 and with nobody there to keep it, after which the server starts its own');
          done();
        });
      });
    });
  });
}

function alone(done) {
  var tv = setup('alone');
  var server = tv.sh('join');
  keepAlive(server);
  until('ready', function () { return /READY/.test(server.out); }, function () {
    server.stdin.write('Q');
    server.on('exit', function (code) {
      assert.strictEqual(code, 0);
      console.log('  \u2713 with none started, the server\'s is the relay itself');
      done();
    });
  });
}

var left = 5;
function done() {
  if (--left) return;
  console.log('ALL test-early-home.js assertions passed!\n');
  process.exit(0);
}
takenOver(done);
serverDies(done);
serverBusy(done);
cutShort(done);
alone(done);
