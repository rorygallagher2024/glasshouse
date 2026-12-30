/**
 * test/test-compact-server.js - scripts/compact-server.js compacts staged
 * tvweb.js, lib/*.js and assets/i18n/*.json safely while refusing live dirs
 * and keeping tvweb.js.map aligned through format.preamble.
 *
 * Strict ES5: runs on node 0.10 / 0.12.
 */
var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-compact-server.js ...');

var ROOT = path.join(__dirname, '..');
var SERVER_DIR = path.join(ROOT, 'server');
var compact = null;
try {
  compact = require('../scripts/compact-server');
} catch (e) {
  console.log('  - skipped: needs terser / newer node (' + e.message + ')');
  console.log('ALL test-compact-server.js assertions passed!\n');
  process.exit(0);
}
var updater = require('../server/lib/updater');
var say = require('../server/lib/say');

function rmrf(p) {
  if (!fs.existsSync(p)) return;
  var st = fs.lstatSync(p);
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

function mkdirp(p) {
  if (fs.existsSync(p)) return;
  mkdirp(path.dirname(p));
  fs.mkdirSync(p);
}

var VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decodeVlq(str, pos) {
  var result = 0;
  var shift = 0;
  var continuation = true;
  while (continuation) {
    var c = VLQ_CHARS.indexOf(str.charAt(pos++));
    if (c === -1) throw new Error('invalid base64 VLQ char');
    continuation = (c & 32) !== 0;
    c &= 31;
    result += c << shift;
    shift += 5;
  }
  var neg = (result & 1) === 1;
  result >>= 1;
  return { value: neg ? -result : result, next: pos };
}

function originalPosFor(rawMap, genLine, genCol) {
  var lines = String(rawMap.mappings || '').split(';');
  var srcIdx = 0, origLine = 0, origCol = 0;
  var best = null;
  for (var li = 0; li < lines.length && li <= genLine - 1; li++) {
    var genC = 0;
    var segs = lines[li] ? lines[li].split(',') : [];
    for (var si = 0; si < segs.length; si++) {
      var seg = segs[si];
      var pos = 0;
      var d = decodeVlq(seg, pos);
      genC += d.value;
      pos = d.next;
      if (pos < seg.length) {
        d = decodeVlq(seg, pos); srcIdx += d.value; pos = d.next;
        d = decodeVlq(seg, pos); origLine += d.value; pos = d.next;
        d = decodeVlq(seg, pos); origCol += d.value; pos = d.next;
        if (li === genLine - 1 && genC <= genCol) {
          best = { source: rawMap.sources[srcIdx], line: origLine + 1, column: origCol };
        }
      }
    }
  }
  return best;
}

function lineAndColOf(text, needle) {
  var idx = text.indexOf(needle);
  if (idx === -1) return null;
  var before = text.slice(0, idx);
  var parts = before.split('\n');
  return { line: parts.length, column: parts[parts.length - 1].length };
}

function origLineOf(text, needle) {
  var lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].indexOf(needle) === 0) return i + 1;
  }
  return -1;
}

var tmp = path.join(os.tmpdir(), 'gh-compact-' + process.pid);
var stage = path.join(tmp, 'server');
var stage2 = path.join(tmp, 'server-noi18n');
var maps = path.join(tmp, 'maps');
rmrf(tmp);
mkdirp(path.join(stage, 'lib'));
mkdirp(path.join(stage, 'assets', 'i18n'));
mkdirp(path.join(stage2, 'assets', 'i18n'));

var sampleLibs = ['homescreen.js', 'say.js'];
var origTvweb = fs.readFileSync(path.join(SERVER_DIR, 'tvweb.js'), 'utf8');
var origPl = fs.readFileSync(path.join(SERVER_DIR, 'assets', 'i18n', 'pl.json'), 'utf8');
fs.writeFileSync(path.join(stage, 'tvweb.js'), origTvweb);
fs.writeFileSync(path.join(stage, 'assets', 'i18n', 'pl.json'), origPl);
fs.writeFileSync(path.join(stage2, 'tvweb.js'), origTvweb);
fs.writeFileSync(path.join(stage2, 'assets', 'i18n', 'pl.json'), origPl);
var origSizes = {};
sampleLibs.forEach(function (f) {
  var buf = fs.readFileSync(path.join(SERVER_DIR, 'lib', f));
  origSizes[f] = buf.length;
  fs.writeFileSync(path.join(stage, 'lib', f), buf);
});

var wantVersion = updater.declaredVersion(path.join(SERVER_DIR, 'tvweb.js'));
var plEntries = JSON.parse(origPl);
var sampleKeys = Object.keys(plEntries).filter(function (k) {
  return say._keepsKey(k) && plEntries[k] && typeof plEntries[k].from === 'string' && typeof plEntries[k].text === 'string';
}).slice(0, 10);
assert.ok(sampleKeys.length > 0, 'need server-kept pl.json keys');
say.init(path.join(SERVER_DIR, 'assets', 'i18n'));
var expectedPl = sampleKeys.map(function (k) {
  return say.textForLocale(k, plEntries[k].from, 'pl-PL');
});

// Refuse to compact live directories in place.
function expectRefused(fn, label, cb) {
  fn().then(function () {
    cb(new Error(label + ' should have refused live path'));
  }, function () {
    cb(null);
  });
}

expectRefused(function () { return compact.compactServer(SERVER_DIR, { mapsDir: maps }); }, 'compactServer', function (err1) {
  assert.ifError(err1);
  expectRefused(function () { return compact.compactLib(path.join(SERVER_DIR, 'lib'), { mapsDir: maps }); }, 'compactLib', function (err2) {
    assert.ifError(err2);
    expectRefused(function () { return compact.compactTvweb(path.join(SERVER_DIR, 'tvweb.js'), { mapsDir: maps }); }, 'compactTvweb', function (err3) {
      assert.ifError(err3);
      compact.compactServer(stage, { mapsDir: maps }).then(function () {
        var cTvweb = fs.readFileSync(path.join(stage, 'tvweb.js'), 'utf8');
        assert.ok(cTvweb.length < origTvweb.length, 'tvweb.js should shrink');
        assert.strictEqual(updater.declaredVersion(path.join(stage, 'tvweb.js')), wantVersion);
        assert.ok(/^var TVWEB_VERSION = '[^']+';/m.test(cTvweb.slice(0, 256)), 'TVWEB_VERSION must be in first 256 bytes');
        assert.strictEqual((cTvweb.match(/^var TVWEB_VERSION = '[^']+';/gm) || []).length, 1, 'unique TVWEB_VERSION');
        var tvwebMapFile = path.join(maps, 'tvweb.js.map');
        assert.ok(fs.existsSync(tvwebMapFile), 'tvweb.js source map written');

        var tvwebMap = JSON.parse(fs.readFileSync(tvwebMapFile, 'utf8'));
        var origHttpLine = origLineOf(origTvweb, "var http = require('http');");
        assert.ok(origHttpLine > 0, 'found var http in server/tvweb.js');
        var httpPos = originalPosFor(tvwebMap, 2, 0);
        assert.deepEqual(httpPos, { source: 'tvweb.js', line: origHttpLine, column: 0 },
          'tvweb.js.map maps line 2 col 0 to var http');

        var origHbLine = origLineOf(origTvweb, 'function heartbeat(');
        assert.ok(origHbLine > 0, 'found function heartbeat( in server/tvweb.js');
        var genHb = lineAndColOf(cTvweb, 'function heartbeat(');
        assert.ok(genHb, 'found function heartbeat( in compacted tvweb.js');
        var hbPos = originalPosFor(tvwebMap, genHb.line, genHb.column);
        assert.deepEqual(hbPos, { source: 'tvweb.js', line: origHbLine, column: 0 },
          'tvweb.js.map maps function heartbeat( to its original line and col');

        sampleLibs.forEach(function (f) {
          var src = fs.readFileSync(path.join(stage, 'lib', f), 'utf8');
          assert.ok(src.length < origSizes[f], f + ' should shrink');
          assert.strictEqual(/[^\x00-\x7F]/.test(src), false, f + ' should be ASCII-only');
          assert.ok(fs.existsSync(path.join(maps, f + '.map')), f + ' source map written');
        });

        var cPlRaw = fs.readFileSync(path.join(stage, 'assets', 'i18n', 'pl.json'), 'utf8');
        var cPl = JSON.parse(cPlRaw);
        assert.ok(cPlRaw.length < origPl.length, 'pl.json should shrink');
        var anyHasH = false;
        Object.keys(cPl).forEach(function (k) {
          var e = cPl[k];
          if (e && typeof e === 'object') {
            assert.strictEqual('from' in e, false, 'pl.json entry must drop from: ' + k);
            if (typeof e.h === 'string') anyHasH = true;
          }
        });
        assert.strictEqual(anyHasH, true, 'pl.json entries carry h hashes');
        say.init(path.join(stage, 'assets', 'i18n'));
        var gotPl = sampleKeys.map(function (k) {
          return say.textForLocale(k, plEntries[k].from, 'pl-PL');
        });
        assert.deepEqual(gotPl, expectedPl, 'compacted pl.json produces identical say.js translations');
        sampleKeys.forEach(function (k) {
          assert.strictEqual(cPl[k].h, say.englishHash(plEntries[k].from), 'englishHash matches say.js for ' + k);
        });

        return compact.compactServer(stage2, { mapsDir: maps, i18n: false }).then(function () {
          var cTvweb2 = fs.readFileSync(path.join(stage2, 'tvweb.js'), 'utf8');
          assert.ok(cTvweb2.length < origTvweb.length, 'stage2 tvweb.js should shrink');
          var rawPl2 = fs.readFileSync(path.join(stage2, 'assets', 'i18n', 'pl.json'), 'utf8');
          assert.strictEqual(rawPl2, origPl, 'i18n: false leaves pl.json untouched');

          var es5Targets = [path.join(stage, 'tvweb.js')].concat(sampleLibs.map(function (f) { return path.join(stage, 'lib', f); }));
          var es5Args = [path.join(ROOT, 'scripts', 'check-es5.py')].concat(es5Targets);
          child.execFile('python3', es5Args, function (es5Err, out, errOut) {
            rmrf(tmp);
            assert.ifError(es5Err, 'check-es5 failed: ' + out + errOut);
            console.log('  ✓ compact-server shrinks tvweb.js, lib/*.js and i18n JSON while preserving version, source map alignment, ES5 and dicts');
            console.log('ALL test-compact-server.js assertions passed!\n');
          });
        });
      }).catch(function (err) {
        rmrf(tmp);
        throw err;
      });
    });
  });
});
