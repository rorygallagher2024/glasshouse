/**
 * test/test-fetch.js - URL validation, client arguments and the download handle
 */

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var fetch = require('../server/lib/fetch');

console.log('Running test-fetch.js ...');

/*
 * Fake curls that record the address family flag they were given. Runs after
 * the other tests, since the fetch module remembers the client that last worked.
 */
function retries(done) {
  var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-ip-')) :
    (function () { var d = path.join(os.tmpdir(), 'fetch-ip-' + process.pid); fs.mkdirSync(d); return d; })();
  var log = path.join(dir, 'log');
  var cfg = {};
  function install(name, body, busybox) {
    fs.writeFileSync(path.join(dir, name), '#!/bin/sh\n[ "$1" = "--version" ] && { echo "' + (busybox ? 'BusyBox v1.24.1' : 'GNU Wget 1.21') + '"; exit 0; }\n' +
      'echo "$*" >> "' + log + '"\n' + body);
    fs.chmodSync(path.join(dir, name), parseInt('755', 8));
  }
  // The family flag of each call, '' for none.
  function calls() {
    var text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    return text.split('\n').filter(Boolean).map(function (l) {
      return l.split(' ').filter(function (a) { return a === '-4' || a === '-6'; })[0] || '';
    });
  }
  function reset() { try { fs.unlinkSync(log); } catch (e) {} }
  // Connects only when given `flag`, else exits 7 (no connection).
  function curlWorking(flag) {
    install('curl', 'for a in "$@"; do [ "$a" = "' + flag + '" ] && { echo \'{"ok":1}\'; exit 0; }; done\n' +
                    'echo "curl: (7) Failed to connect" >&2\nexit 7\n');
  }
  function init() { fetch.init({ clientDirs: [dir], config: cfg }); }
  init();

  curlWorking('-6');
  fetch.getJson('https://example.org/a.json', function (err, doc) {
    assert.ifError(err);
    assert.strictEqual(doc.ok, 1);
    assert.deepEqual(calls(), ['', '-6']);
    console.log('  ✓ a curl that cannot connect is retried with -6');

    reset();
    curlWorking('-4');
    fetch.getJson('https://example.org/a.json', function (err2) {
      assert.ifError(err2);
      assert.deepEqual(calls(), ['', '-6', '-4']);
      console.log('  ✓ then with -4');

      reset();
      curlWorking('-x');
      fetch.getJson('https://example.org/a.json', function (err3) {
        assert.ok(err3 && err3.offline, 'every attempt failing is offline');
        assert.ok(/could not reach example\.org/.test(err3.message));
        assert.deepEqual(calls(), ['', '-6', '-4']);
        console.log('  ✓ when every attempt fails the TV is reported offline');

        reset();
        install('curl', 'echo "curl: (28) Connection timed out" >&2\nexit 28\n');
        fetch.getJson('https://example.org/a.json', function (err4) {
          assert.ok(err4 && err4.offline);
          assert.strictEqual(calls().length, 3);
          console.log('  ✓ a timeout (28) is retried the same way');

          reset();
          install('curl', 'echo "curl: (22) The requested URL returned error: 404" >&2\nexit 22\n');
          fetch.getJson('https://example.org/a.json', function (err5) {
            assert.ok(err5 && !err5.offline);
            assert.strictEqual(calls().length, 1, 'an HTTP error is not retried');
            console.log('  ✓ an HTTP error is not retried');

            reset();
            install('curl', 'echo "curl: (60) SSL certificate problem: self-signed certificate" >&2\nexit 60\n');
            install('wget', 'echo \'{"ok":2}\'\nexit 0\n');
            fetch.getJson('https://example.org/a.json', function (errCert) {
              assert.ok(errCert && !errCert.offline);
              assert.ok(/certificate/i.test(errCert.message));
              var lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
              assert.strictEqual(lines.length, 2, 'tried once with the TV\'s roots and once with Glasshouse\'s, and wget never');
              assert.strictEqual(lines[0].indexOf('--cacert'), -1);
              assert.ok(lines[1].indexOf('--cacert ' + path.join(__dirname, '../server/lib/ca-roots.pem') + ' ') !== -1, 'the retry names Glasshouse\'s roots: ' + lines[1]);
              assert.deepEqual(calls(), ['', ''], 'not retried across address families');
              console.log('  ✓ a certificate failure (60) is tried once more with Glasshouse\'s roots, then fails without other clients');

              reset();
              // Verifies only with the bundled roots, as GitHub's release files on a 65SM8600 (#1595).
              install('curl', 'for a in "$@"; do [ "$a" = "--cacert" ] && { echo \'{"ok":3}\'; exit 0; }; done\n' +
                              'echo "curl: (60) SSL certificate problem: unable to get local issuer certificate" >&2\nexit 60\n');
              fetch.getJson('https://github.com/a.json', function (errCa, docCa) {
                assert.ifError(errCa);
                assert.strictEqual(docCa.ok, 3);
                assert.strictEqual(calls().length, 2);
                console.log('  ✓ a host the TV\'s roots cannot verify is reached with Glasshouse\'s');
                try { fs.unlinkSync(dir + '/wget'); } catch (e) {}

              reset();
              cfg.fetch = { ip: '6' };
            curlWorking('-6');
            fetch.getJson('https://example.org/a.json', function (err6) {
              assert.ifError(err6);
              assert.deepEqual(calls(), ['-6']);
              cfg.fetch = { ip: '4' };
              reset();
              fetch.getJson('https://example.org/a.json', function (err7) {
                assert.ifError(err7);
                assert.deepEqual(calls(), ['-4', '-6']);
                console.log('  ✓ fetch.ip names the first family and the other is the retry');
                cfg.fetch = {};
                downloads();
              });
            });
              });
          });
        });
        });
      });
    });
  });

  function downloads() {
    var out = path.join(dir, 'x.ipk');
    // Nothing written yet: the same as a connection that never came up.
    reset();
    curlWorking('-6');
    fetch.download('https://example.org/a.ipk', out, {}, function (err) {
      assert.ifError(err);
      assert.deepEqual(calls(), ['', '-6']);
      console.log('  ✓ a download that never started is retried');

      // Bytes already written: the download is not restarted.
      reset();
      install('curl', 'while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; esac; shift; done\n' +
                      'printf abc > "$out"\nexit 28\n');
      fetch.download('https://example.org/a.ipk', out, {}, function (err2) {
        assert.ok(err2 && /stalled/.test(err2.message));
        assert.strictEqual(calls().length, 1);
        console.log('  ✓ a download that stalled part-way is not restarted');

        // Our own cancel is not a network failure.
        reset();
        install('curl', 'exec sleep 30\n');
        var h = fetch.download('https://example.org/a.ipk', out, {}, function (err3) {
          assert.ok(err3 && err3.cancelled);
          setTimeout(function () {
            assert.strictEqual(calls().length, 1, 'a cancelled download is not retried');
            console.log('  ✓ a cancelled download is not retried');
            wgetCase();
          }, 300);
        });
        setTimeout(function () { h.cancel(); }, 300);
      });
    });
  }

  function wgetCase() {
    // curl's handshake is cut, and BusyBox's wget would take any certificate: it is asked only over http.
    reset();
    init();
    install('curl', 'echo "curl: (35) SSL connect error" >&2\nexit 35\n');
    install('wget', 'echo \'{"ok":2}\'\nexit 0\n', true);
    fetch.getJson('https://example.org/a.json', function (err) {
      assert.ok(err && /curl/.test(err.message), 'the error is curl\'s: ' + (err && err.message));
      assert.strictEqual(calls().length, 1, 'BusyBox\'s wget is not asked over https');
      fetch.probeFetch('http://example.org/a.json', null, function (err2) {
        assert.ifError(err2);
        console.log('  ✓ BusyBox\'s wget is not used for https');
        gnuCase();
      });
    });
  }

  function gnuCase() {
    init();
    // busybox wget has no -4 or -6, so it gets one attempt.
    fs.unlinkSync(path.join(dir, 'curl'));
    reset();
    install('wget', 'echo "wget: can\'t connect to remote host" >&2\nexit 1\n');
    fetch.getJson('https://example.org/a.json', function (err) {
      assert.ok(err && err.offline);
      assert.strictEqual(calls().length, 1);
      console.log('  ✓ wget is not retried');
      limits();
    });
  }

  // fetchLimited: a file that grows past the limit is stopped and removed,
  // curl's own refusal (exit 63) reads the same, and a small one comes back.
  function limits() {
    var out = path.join(dir, 'feed.xml');
    reset();
    // Grows 1000 bytes every 50 ms, to 20000, with no size stated.
    install('wget', 'o=""; while [ $# -gt 0 ]; do [ "$1" = "-O" ] && o="$2"; shift; done\n' +
                    'i=0; while [ $i -lt 20 ]; do head -c 1000 /dev/zero >> "$o"; sleep 0.05; i=$((i+1)); done\nexit 0\n');
    var started = Date.now();
    fetch.fetchLimited('https://example.org/feed.xml', out, 5000, function (err) {
      assert.ok(err && err.tooBig, 'stopped as it grew past the limit: ' + (err && err.message));
      assert.ok(Date.now() - started < 900, 'stopped before the client finished');
      assert.ok(!fs.existsSync(out), 'and nothing is left of it');
      fs.unlinkSync(path.join(dir, 'wget'));
      reset();
      install('curl', 'case "$*" in *"--max-filesize 5000"*) echo "curl: (63) Maximum file size exceeded" >&2; exit 63;; esac\nexit 1\n');
      fetch.fetchLimited('https://example.org/feed.xml', out, 5000, function (err2) {
        assert.ok(err2 && err2.tooBig, "curl's own refusal reads as too big");
        install('curl', 'o=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && o="$2"; shift; done\nprintf "<rss></rss>" > "$o"\nexit 0\n');
        fetch.fetchLimited('https://example.org/feed.xml', out, 5000, function (err3) {
          assert.ifError(err3);
          assert.strictEqual(fs.readFileSync(out, 'utf8'), '<rss></rss>');
          console.log('  ✓ fetchLimited stops a file at its limit, and lets a small one through');
          require('child_process').execFile('rm', ['-rf', dir], function () {});
          done();
        });
      });
    });
  }
}

(function testValidateUrl() {
  assert.strictEqual(fetch.validateUrl('https://example.org/a.ipk'), null);
  assert.strictEqual(fetch.validateUrl('http://10.0.0.2:8080/a.ipk?x=1'), null);
  assert.ok(fetch.validateUrl('-K/etc/x'));
  assert.ok(fetch.validateUrl('file:///etc/passwd'));
  assert.ok(fetch.validateUrl('ftp://example.org/a'));
  assert.ok(fetch.validateUrl('https://example.org/a b'));
  assert.ok(fetch.validateUrl('https://example.org/a\nb'));
  assert.ok(fetch.validateUrl('https://example.org/a\u0000b'));
  assert.ok(fetch.validateUrl('https://example.org/' + new Array(2100).join('a')));
  assert.ok(fetch.validateUrl(null));
  console.log('  ✓ validateUrl accepts http(s) and rejects options, other schemes, control characters and long input');
})();

(function testArgs() {
  var cf = fetch._certFailure;
  assert.strictEqual(cf('/usr/bin/curl', { code: 60 }, 'curl: (60) SSL certificate problem'), true);
  assert.strictEqual(cf('/usr/bin/curl', { code: 51 }, 'curl: (51) SSL: certificate subject name mismatch'), true);
  assert.strictEqual(cf('/usr/bin/curl', { code: 77 }, 'curl: (77) error setting certificate verify locations'), true);
  assert.strictEqual(cf('/usr/bin/curl', { code: 6 }, 'curl: (6) Could not resolve host'), false);
  assert.strictEqual(cf('/usr/bin/curl', { code: 7 }, 'curl: (7) Failed to connect'), false);
  assert.strictEqual(cf('/usr/bin/curl', { code: 28 }, 'curl: (28) Connection timed out'), false);
  assert.strictEqual(cf('/bin/wget', { code: 5 }, 'wget: SSL verification failure'), true);
  assert.strictEqual(cf('/bin/wget', { code: 4 }, 'wget: network failure'), false);
  assert.strictEqual(cf('/bin/busybox', { code: 1 }, 'wget: certificate verify failed'), true);
  console.log('  ✓ certFailure identifies TLS verification failures for curl and wget');

  fetch.init({ version: '1.2.3' });
  var big = fetch._fetchArgs('/usr/bin/curl', 'https://h/x.ipk', '/tmp/x', 'big');
  assert.strictEqual(big[big.length - 2], '--');
  assert.strictEqual(big[big.length - 1], 'https://h/x.ipk');
  assert.ok(big.join(' ').indexOf('--speed-limit 1024 --speed-time 30') > 0);
  assert.ok(big.join(' ').indexOf('--proto =http,https --proto-redir =http,https') > 0);
  assert.strictEqual(big.indexOf('--max-time'), -1);
  var wget = fetch._fetchArgs('/bin/wget', 'https://h/x.ipk', '/tmp/x', 'big');
  assert.deepEqual(wget, ['-q', '-T', '30', '-U', 'tvweb/1.2.3 (+https://github.com/rorygallagher2024/glasshouse)', '-O', '/tmp/x', '--', 'https://h/x.ipk'],
    'named, with the project page, as Wikimedia\'s API rules ask');
  var text = fetch._fetchArgs('/usr/bin/curl', 'https://h/a.json', null);
  assert.strictEqual(text[text.indexOf('--max-time') + 1], '10');
  assert.strictEqual(text[text.indexOf('--connect-timeout') + 1], '5');
  assert.strictEqual(text[text.indexOf('-o') + 1], '-');
  var file = fetch._fetchArgs('/usr/bin/curl', 'https://h/a', '/tmp/a');
  assert.strictEqual(file[file.indexOf('--max-time') + 1], '30');
  assert.strictEqual(file[file.indexOf('--connect-timeout') + 1], '5');
  assert.strictEqual(big[big.indexOf('--connect-timeout') + 1], '30');
  var v6 = fetch._fetchArgs('/usr/bin/curl', 'https://h/a.json', null, 'text', '-6');
  assert.strictEqual(v6[1], '-6');
  assert.strictEqual(fetch._fetchArgs('/bin/wget', 'https://h/a.json', null, 'text', '-6').indexOf('-6'), -1);
  console.log('  ✓ client arguments end options before the URL and use stall limits for downloads');
})();

(function testClients() {
  var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-')) :
    (function () { var d = path.join(os.tmpdir(), 'fetch-' + process.pid); fs.mkdirSync(d); return d; })();
  // The last argument is the URL, the one before it '--', and -o names the file,
  // or - for stdout, as curl reads it.
  var script = '#!/bin/sh\n' +
    'while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; esac; shift; done\n' +
    'echo "$out" > "' + dir + '/seen"\n' +
    'if [ "$out" = - ]; then printf "0123456789"; else printf "0123456789" > "$out"; fi\n' +
    'if [ -f "' + dir + '/hang" ]; then exec sleep 30; fi\n';
  fs.writeFileSync(path.join(dir, 'curl'), script);
  fs.chmodSync(path.join(dir, 'curl'), parseInt('755', 8));
  fetch.init({ clientDirs: [dir] });

  var out = path.join(dir, 'out.ipk');
  var ticks = [];
  fetch.download('https://example.org/a.ipk', out, { expectedSize: 10, onProgress: function (n) { ticks.push(n); } }, function (err) {
    assert.ifError(err);
    assert.strictEqual(fs.readFileSync(out, 'utf8'), '0123456789');
    console.log('  ✓ download writes the file through the client');

    fetch.download('https://example.org/a.ipk', out, { expectedSize: 99 }, function (err2) {
      assert.ok(err2 && /expected 99/.test(err2.message));
      assert.ok(!fs.existsSync(out), 'a short file is removed');
      console.log('  ✓ download refuses a file of the wrong size');

      fetch.download('-K/etc/x', out, {}, function (err3) {
        assert.ok(err3);
        fs.writeFileSync(path.join(dir, 'hang'), '');
        var polled = [];
        var h = fetch.download('https://example.org/a.ipk', out, { onProgress: function (n) { polled.push(n); } }, function (err4) {
          assert.ok(err4 && err4.cancelled);
          assert.ok(polled.length > 0 && polled[0] === 10, 'progress followed the file size');
          assert.ok(!fs.existsSync(out), 'a cancelled download leaves no file');
          console.log('  ✓ progress follows the file and cancel kills the client');
          fetch.getJson('http://example.org/a.json', function (err5) {
            assert.ok(err5 && /https/.test(err5.message));
            console.log('  ✓ getJson refuses plain http');
            // Only once it is gone: the module remembers this curl as the last
            // that worked, and with the hang file still there it sleeps past
            // the 15 s limit, failing the retries below as "timed out".
            require('child_process').execFile('rm', ['-rf', dir], function () {
              retries(function () {
                console.log('ALL test-fetch.js assertions passed!\n');
              });
            });
          });
        });
        setTimeout(function () { h.cancel(); }, 900);
      });
    });
  });
})();
