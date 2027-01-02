/**
 * test/test-updater.js - Unit tests for updater subsystem and API payload
 */

var assert = require('assert');
var path = require('path');
var updater = require('../server/lib/updater');

console.log('Running test-updater.js ...');

// 1. Version comparisons
(function testVerNewer() {
  assert.strictEqual(updater.verNewer('0.40.0', '0.39.1'), true);
  assert.strictEqual(updater.verNewer('0.39.2', '0.39.1'), true);
  assert.strictEqual(updater.verNewer('1.0.0', '0.39.1'), true);
  assert.strictEqual(updater.verNewer('0.39.1', '0.39.1'), false);
  assert.strictEqual(updater.verNewer('0.39.0', '0.39.1'), false);
  assert.strictEqual(updater.verNewer('v0.40.0', 'v0.39.1'), true);
  console.log('  ✓ verNewer correctly evaluates semver precedence');
})();

// 2. Initial state and updateSummary structure
(function testUpdateSummaryStructure() {
  updater.init({
    config: { allowControl: true, update: { check: true } },
    version: '0.39.1',
    installDir: path.resolve(__dirname, '..')
  });

  var s = updater.updateSummary();
  assert.strictEqual(s.ok, true);
  assert.strictEqual(s.installed, '0.39.1');
  assert.strictEqual(typeof s.state, 'string');
  assert.strictEqual(typeof s.available, 'boolean');
  assert.strictEqual(s.autoCheck, true);
  assert.strictEqual(s.autoInstallDays, 3);
  assert.strictEqual(s.writable, true);
  updater.init({ config: { allowControl: true, update: { check: true, auto: true, autoDelayDays: 0 } }, version: '0.50.0' });
  assert.strictEqual(updater.updateSummary().autoInstallDays, 0);
  updater.init({ config: { allowControl: true, update: { check: true, auto: true, autoDelayDays: 5 } }, version: '0.50.0' });
  assert.strictEqual(updater.updateSummary().autoInstallDays, 5);
  updater.init({ config: { allowControl: true, update: { check: true } }, version: '0.50.0' });
  assert.strictEqual('latest' in s, true);
  assert.strictEqual('client' in s, true);
  assert.strictEqual('rollbackTo' in s, true);
  assert.strictEqual('checkedMs' in s, true);
  console.log('  ✓ updateSummary contains all expected fields for dashboard rows');
})();

// 3. Read-only permissions reflect writable flag
(function testReadOnlyWritableFlag() {
  updater.init({
    config: { allowControl: false },
    version: '0.39.1'
  });

  var s = updater.updateSummary();
  assert.strictEqual(s.writable, false);
  console.log('  ✓ updateSummary accurately reports writable=false when controls are disabled');
})();

// 4. A git build's commit shown as semver build metadata, comparisons left bare
(function testDisplayVersion() {
  var fs = require('fs');
  var os = require('os');
  var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'tvweb-build-')) : path.join(os.tmpdir(), 'tvweb-build-' + process.pid);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  var file = path.join(dir, 'build.json');
  var log = console.log, logged = [];
  console.log = function (m) { logged.push(m); };
  try {
    assert.strictEqual(updater.displayVersion('0.80.1', dir), '0.80.1');

    fs.writeFileSync(file, '{"version":"0.80.1","commit":"55e51e5","dirty":false}\n');
    assert.strictEqual(updater.displayVersion('0.80.1', dir), '0.80.1+55e51e5');

    fs.writeFileSync(file, '{"version":"0.80.1","commit":"55e51e5","dirty":true}\n');
    assert.strictEqual(updater.displayVersion('0.80.1', dir), '0.80.1+55e51e5.dirty');

    // Left behind by a git build that a release was installed over.
    assert.strictEqual(updater.displayVersion('0.81.0', dir), '0.81.0');
    assert.strictEqual(logged.length, 1);

    fs.writeFileSync(file, 'not json');
    assert.strictEqual(updater.displayVersion('0.80.1', dir), '0.80.1');
  } finally {
    console.log = log;
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }

  updater.init({
    config: { allowControl: true },
    version: '0.80.1',
    displayVersion: '0.80.1+55e51e5.dirty'
  });
  var s = updater.updateSummary();
  assert.strictEqual(s.installed, '0.80.1+55e51e5.dirty');
  updater.UPDATE.latest = '0.80.1';
  assert.strictEqual(updater.updateSummary().available, false);
  updater.UPDATE.latest = '0.80.2';
  assert.strictEqual(updater.updateSummary().available, true);
  updater.UPDATE.latest = null;
  assert.strictEqual(updater.verNewer('0.80.1', '0.80.1+55e51e5.dirty'), false);
  assert.strictEqual(updater.verNewer('0.80.2', '0.80.1+55e51e5.dirty'), true);
  console.log('  \u2713 displayVersion adds a matching build.json\'s commit and leaves comparisons bare');
})();

// 99. An app install in progress holds off updates
(function testInstallerBusy() {
  var busy = true;
  updater.init({
    config: { allowControl: true, update: { check: true } },
    version: '0.39.1',
    installDir: path.resolve(__dirname, '..'),
    installerBusy: function () { return busy; }
  });
  var refused = 0;
  updater.installUpdate(function (r) { refused++; assert.strictEqual(r.ok, false); assert.ok(/install is in progress/.test(r.error)); });
  updater.rollbackUpdate(function (r) { refused++; assert.strictEqual(r.ok, false); assert.ok(/install is in progress/.test(r.error)); });
  assert.strictEqual(refused, 2);
  assert.strictEqual(updater.isBusy(), false);
  busy = false;
  console.log('  \u2713 installUpdate and rollbackUpdate refuse while an app install runs');
})();

// The release is unpacked from memory, its server folder only (#2249).
(function testUntarServerOnly() {
  var fs = require('fs'), os = require('os');
  function header(name, size, type) {
    var h = new Buffer(512); h.fill(0);
    h.write(name, 0, 'utf8');
    h.write(type === '5' ? '0000755\0' : '0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(('00000000000' + size.toString(8)).slice(-11) + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0' + '00', 257);
    var sum = 0;
    for (var i = 0; i < 512; i++) sum += h[i];
    h.write(('000000' + sum.toString(8)).slice(-6) + '\0 ', 148);
    return h;
  }
  function entry(name, body, type) {
    var data = new Buffer(body || '');
    var pad = new Buffer((512 - data.length % 512) % 512); pad.fill(0);
    return [header(name, data.length, type || '0'), data, pad];
  }
  var parts = [].concat(
    entry('pax_global_header', '52 comment=0123456789abcdef0123456789abcdef01234567\n', 'g'),
    entry('glasshouse-9.9.9/', '', '5'),
    entry('glasshouse-9.9.9/docs/', '', '5'),
    entry('glasshouse-9.9.9/docs/big.md', 'docs'),
    entry('glasshouse-9.9.9/server/', '', '5'),
    entry('glasshouse-9.9.9/server/tvweb.js', "var TVWEB_VERSION = '9.9.9';\n"));
  var end = new Buffer(1024); end.fill(0);
  var tarBuf = Buffer.concat(parts.concat([end]));
  assert.strictEqual(updater.tarTopName(tarBuf), 'glasshouse-9.9.9');
  assert.strictEqual(updater.tarTopName(new Buffer(0)), '');
  var dir = path.join(os.tmpdir(), 'tvweb-untar-' + process.pid);
  fs.mkdirSync(dir);
  updater.untar('tar', tarBuf, dir, 'glasshouse-9.9.9', function (err) {
    assert.ifError(err);
    assert.ok(fs.existsSync(path.join(dir, 'glasshouse-9.9.9', 'server', 'tvweb.js')), 'the server folder');
    assert.ok(!fs.existsSync(path.join(dir, 'glasshouse-9.9.9', 'docs')), 'and nothing else');
    updater.untar('tar', new Buffer('not a tarball'), dir, '', function (err2) {
      assert.ok(err2, 'a broken archive is an error');
      // execFile, as node 0.10 has no execFileSync.
      require('child_process').execFile('rm', ['-rf', dir], function () {
        console.log('  \u2713 the release is unpacked from memory, its server folder only');
      });
    });
  });
})();

// 100. A Homebrew Channel install with no package installer wired refuses, unless forced
(function testHomebrewChannelBypass() {
  updater.init({
    config: { allowControl: true, update: { check: true } },
    version: '0.39.1',
    installDir: path.resolve(__dirname, '..'),
    viaHomebrewChannel: function () { return true; }
  });
  var refused = 0;
  updater.installUpdate(function (r) {
    refused++;
    assert.strictEqual(r.ok, false);
    assert.ok(/package install/.test(r.error));
  });
  updater.rollbackUpdate(function (r) {
    refused++;
    assert.strictEqual(r.ok, false);
    assert.ok(/package install/.test(r.error));
  });
  assert.strictEqual(refused, 2);

  // With force, viaHomebrewChannel check is bypassed
  updater.rollbackUpdate({ force: true }, function (r) {
    assert.strictEqual(r.ok, false);
    assert.ok(/nothing to roll back to/.test(r.error));
  });
  console.log('  \u2713 Homebrew Channel installs refuse updates unless force is specified');
})();

// The version line where TVs already installed can find it (#586)
(function testVersionLineFirst4k() {
  var fs = require('fs');
  var os = require('os');
  var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'tvweb.js'), 'utf8');
  // Exactly as the updater up to 0.82.2 reads a downloaded release: a TV on one
  // of those refuses any release where this fails.
  assert.ok(/TVWEB_VERSION\s*=\s*'([^']+)'/.test(src.slice(0, 4096)),
    'TVWEB_VERSION must stay within the first 4096 bytes of server/tvweb.js');

  var file = path.join(os.tmpdir(), 'tvweb-version-' + process.pid + '.js');
  fs.writeFileSync(file, '/*' + new Array(6000).join(' ') + '*/\nvar TVWEB_VERSION = \'9.9.9\';\n');
  try {
    assert.strictEqual(updater.declaredVersion(file), '9.9.9', 'found further down too');
  } finally {
    fs.unlinkSync(file);
  }
  console.log('  \u2713 the version line is where every installed updater looks for it');
})();

// What's new: the summary above "## Details" in each release since the installed one.
(function testWhatsNew() {
  var sum = updater.releaseSummary('Works on older TVs, back to [webOS 2](https://x/).\n\n## Details\n\n* Long notes (#681).');
  assert.strictEqual(sum, 'Works on older TVs, back to webOS 2.');
  assert.strictEqual(updater.releaseSummary('* Old-style notes, no summary (#600).'), null, 'no heading, no summary');
  assert.strictEqual(updater.releaseSummary('## Details\n\nOnly details.'), null, 'an empty summary is none');

  function rel(v, body, extra) {
    var r = { tag_name: 'v' + v, html_url: 'https://x/v' + v, body: body };
    for (var k in extra || {}) r[k] = extra[k];
    return r;
  }
  var list = [
    rel('0.93.0-rc1', 'Test build.\n\n## Details\nx', { prerelease: true }),
    rel('0.92.0', 'Second.\n\n## Details\nx'),
    rel('0.91.0', 'First.\n\n## Details\nx'),
    rel('0.90.0', '* Before summaries.'),
    rel('0.89.1', 'Installed.\n\n## Details\nx')
  ];
  var found = updater.readReleases(list, '0.89.1');
  assert.strictEqual(found.latest, '0.92.0', 'a pre-release is not the latest');
  assert.strictEqual(found.notes, 'Second.');
  assert.deepEqual(found.whatsNew.map(function (r) { return r.version + ' ' + r.summary; }), ['0.92.0 Second.', '0.91.0 First.']);
  assert.strictEqual(found.more, 1, 'the one without a summary is counted');
  assert.strictEqual(updater.readReleases(list, '0.92.0').whatsNew.length, 0, 'nothing new when up to date');
  assert.deepEqual(found.recent.map(function (r) { return r.version + ' ' + r.summary; }), ['0.89.1 Installed.'],
    'the installed release is kept with its notes');
  var upToDate = updater.readReleases(list, '0.92.0');
  assert.deepEqual(upToDate.recent.map(function (r) { return r.version; }), ['0.92.0', '0.91.0', '0.89.1'],
    'up to date, the installed and earlier releases with notes are kept, a pre-release and one without notes left out');
  assert.strictEqual(upToDate.recent[0].url, 'https://x/v0.92.0');
  assert.deepEqual(updater.readReleases(list, '0.92.0+abc123.dirty').recent.map(function (r) { return r.version; })[0], '0.92.0',
    'a local build of a release counts as that release');
  assert.strictEqual(updater.readReleases({ message: 'API rate limit exceeded' }, '0.89.1'), null);
  assert.strictEqual(updater.readReleases(rel('0.92.0', 'One.\n\n## Details\nx'), '0.91.0').latest, '0.92.0', 'a single release still reads');
  // Whatever GitHub sends, nothing throws, a stray tag is not the latest, and
  // only an https link is passed on.
  var odd = updater.readReleases([null, { tag_name: 'latest' }, { tag_name: 123 }, { body: 'no tag' },
    { tag_name: 'v0.99.0', body: { x: 1 }, html_url: 5 }], '0.90.0');
  assert.strictEqual(odd.latest, '0.99.0');
  assert.strictEqual(odd.url, null);
  assert.strictEqual(odd.notes, null);
  [null, 'text', 42, {}, [], [{ tag_name: 'v1.0.0', draft: true }]].forEach(function (x) {
    assert.strictEqual(updater.readReleases(x, '0.90.0'), null);
  });
  console.log('  ✓ each release since the installed one gives its summary, newest first, and older notes none');
})();

// Compacted server bundle preferred when manifest + sha256 match, falling back on 404 or bad hash.
(function testCompactedBundleAndFallback() {
  var fs = require('fs');
  var os = require('os');
  var crypto = require('crypto');
  var child = require('child_process');
  var fetch = require('../server/lib/fetch');

  var root = path.join(os.tmpdir(), 'tvweb-compact-upd-' + process.pid);
  child.execFile('rm', ['-rf', root], function () {
    var bin = path.join(root, 'bin');
    var srcA = path.join(root, 'src-compact', 'glasshouse-9.9.9', 'server');
    var srcB = path.join(root, 'src-fallback', 'glasshouse-9.9.9', 'server');
    [bin, srcA, srcB].forEach(function (d) {
      d.split(path.sep).reduce(function (acc, p) {
        acc = acc ? path.join(acc, p) : (p || path.sep);
        try { fs.mkdirSync(acc); } catch (e) {}
        return acc;
      }, '');
    });
    fs.writeFileSync(path.join(srcA, 'tvweb.js'), "var TVWEB_VERSION = '9.9.9';/*compact*/\n");
    fs.writeFileSync(path.join(srcB, 'tvweb.js'), "var TVWEB_VERSION = '9.9.9';/*source*/\n");
    var compactGz = path.join(root, 'glasshouse-server-9.9.9.tar.gz');
    var sourceGz = path.join(root, 'source-9.9.9.tar.gz');

    function tarDir(parent, cb) {
      var out = parent === path.join(root, 'src-compact') ? compactGz : sourceGz;
      child.execFile('tar', ['-czf', out, '-C', parent, 'glasshouse-9.9.9'], { env: { COPYFILE_DISABLE: '1', PATH: process.env.PATH } }, cb);
    }

    tarDir(path.join(root, 'src-compact'), function (e1) {
      assert.ifError(e1);
      tarDir(path.join(root, 'src-fallback'), function (e2) {
        assert.ifError(e2);
        var compactSha = crypto.createHash('sha256').update(fs.readFileSync(compactGz)).digest('hex');
        var fakeCurl = path.join(bin, 'curl');
        var curlScript = [
          '#!/usr/bin/env node',
          'var fs = require("fs");',
          'var a = process.argv.slice(2);',
          'var url = a[a.length - 1];',
          'var out = a[a.indexOf("-o") + 1];',
          'function write(d) { if (out === "-") process.stdout.write(d); else fs.writeFileSync(out, d); }',
          'if (/api\\.github\\.com/.test(url)) {',
          '  write(JSON.stringify([{ tag_name: "v9.9.10", html_url: "https://example.invalid/", body: "ok", published_at: "2026-01-09T00:00:00Z" },',
          '    { tag_name: "v9.9.9", html_url: "https://example.invalid/", body: "ok", published_at: "2026-01-01T00:00:00Z" }]));',
          '} else if (/glasshouse-server-9\\.9\\.9\\.json$/.test(url)) {',
          '  var mode = process.env.UPD_TEST_MODE;',
          '  if (mode === "404") { process.exit(22); }',
          '  var sha = mode === "badsha" ? "0000000000000000000000000000000000000000000000000000000000000000" : process.env.UPD_COMPACT_SHA;',
          '  write(JSON.stringify({ version: "9.9.9", file: "glasshouse-server-9.9.9.tar.gz", sha256: sha }));',
          '} else if (/glasshouse-server-9\\.9\\.9\\.tar\\.gz$/.test(url)) {',
          '  write(fs.readFileSync(process.env.UPD_COMPACT_GZ));',
          '} else if (/codeload\\.github\\.com/.test(url)) {',
          '  write(fs.readFileSync(process.env.UPD_SOURCE_GZ));',
          '} else { process.exit(22); }'
        ].join('\n');
        fs.writeFileSync(fakeCurl, curlScript, { mode: 493 });
        child.execFile('which', ['tar'], function (eTar, tarPath) {
          assert.ifError(eTar);
          try { fs.symlinkSync(String(tarPath).trim(), path.join(bin, 'tar')); } catch (e) {}

          function runCase(mode, wantMarker, next) {
            var inst = path.join(root, 'inst-' + mode);
            try { fs.mkdirSync(inst); } catch (e) {}
            fs.writeFileSync(path.join(inst, 'tvweb.js'), "var TVWEB_VERSION = '1.0.0';\n");
            process.env.UPD_TEST_MODE = mode;
            process.env.UPD_COMPACT_SHA = compactSha;
            process.env.UPD_COMPACT_GZ = compactGz;
            process.env.UPD_SOURCE_GZ = sourceGz;
            var cfg = { allowControl: true, update: { check: true, client: fakeCurl } };
            fetch.init({ config: cfg, clientDirs: [bin] });
            updater.init({ config: cfg, version: '1.0.0', installDir: inst, df: function (d, cb) { cb(null); }, viaHomebrewChannel: function () { return false; } });
            updater.UPDATE.latest = null;
            updater.UPDATE.checked = 0;
            updater.UPDATE.attempted = 0;
            updater.UPDATE.state = 'idle';
            updater.installUpdate({ version: '9.9.9' }, function (r) {
              assert.ok(r && r.ok && r.updated, mode + ': update failed ' + JSON.stringify(r));
              var got = fs.readFileSync(path.join(inst, 'tvweb.js'), 'utf8');
              assert.ok(got.indexOf(wantMarker) !== -1, mode + ': expected ' + wantMarker + ', got ' + got);
              assert.strictEqual(r.latest, '9.9.9', 'the one asked for, not the newest');
              updater.installUpdate({ version: '9.9.8' }, function (r2) {
                assert.strictEqual(r2.ok, false, 'one no longer offered is refused');
                next();
              });
            });
          }

          runCase('ok', '/*compact*/', function () {
            runCase('404', '/*source*/', function () {
              runCase('badsha', '/*source*/', function () {
                child.execFile('rm', ['-rf', root], function () {
                  console.log('  ✓ installUpdate uses compacted bundle on matching sha256 and falls back on 404 or mismatch');
                  console.log('ALL test-updater.js assertions passed!\n');
                });
              });
            });
          });
        });
      });
    });
  });
})();
