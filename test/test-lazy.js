/**
 * test/test-lazy.js - stateless leaf modules defer loading until first use
 * in homescreen.js, art.js and iptv.js.
 *
 * Strict ES5: runs on node 0.10 / 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');

console.log('Running test-lazy.js ...');

var LIB_DIR = path.join(__dirname, '..', 'server', 'lib');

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

function clearLibCache(match) {
  Object.keys(require.cache).forEach(function (k) {
    if (match(k)) delete require.cache[k];
  });
}

function loadedFromLib(names) {
  return names.filter(function (name) {
    return !!require.cache[path.join(LIB_DIR, name)];
  });
}

// 1. homescreen.js loads only the matching webOS layout module
(function testHomescreenLazyLayouts() {
  function clearHomescreen() {
    clearLibCache(function (k) { return k.indexOf(path.sep + 'homescreen') !== -1; });
  }
  function loadedNames() {
    return Object.keys(require.cache).filter(function (k) {
      return /homescreen-webos\d+\.js$/.test(k) || /homescreen-flutter\.js$/.test(k);
    }).map(function (k) { return path.basename(k); }).sort();
  }

  clearHomescreen();
  var hs11 = require('../server/lib/homescreen');
  hs11.init({ webosVersion: '11.2.0', homeDir: '/nonexistent', layoutDir: '/nonexistent' });
  var got11 = loadedNames();
  assert.strictEqual(got11.indexOf('homescreen-webos9.js'), -1, 'webOS 11 must not load webos9');
  assert.strictEqual(got11.indexOf('homescreen-webos10.js'), -1, 'webOS 11 must not load webos10');
  assert.ok(got11.indexOf('homescreen-webos11.js') !== -1, 'webOS 11 loads webos11');

  clearHomescreen();
  var hs4 = require('../server/lib/homescreen');
  hs4.init({ webosVersion: '4.4.3', homeDir: '/nonexistent', layoutDir: '/nonexistent' });
  assert.deepEqual(loadedNames(), [], 'webOS 4 loads no layout modules');

  clearHomescreen();
  console.log('  ✓ homescreen.js loads only the matching webOS layout module');
})();

// 2. art.js does not load dlna.js or immich.js without art-immich.json
(function testArtLazyLeafModules() {
  var dir = path.join(os.tmpdir(), 'gh-lazy-art-' + process.pid);
  rmrf(dir);
  fs.mkdirSync(dir);
  var leaves = ['dlna.js', 'immich.js'];
  clearLibCache(function (k) {
    var base = path.basename(k);
    return base === 'art.js' || leaves.indexOf(base) !== -1;
  });
  try {
    var art = require('../server/lib/art');
    art.init({ stateDir: dir });
    art.status();
    assert.deepEqual(loadedFromLib(leaves), [], 'art.js must not load dlna.js or immich.js when unconfigured');
  } finally {
    clearLibCache(function (k) {
      var base = path.basename(k);
      return base === 'art.js' || leaves.indexOf(base) !== -1;
    });
    rmrf(dir);
  }
  console.log('  ✓ art.js defers loading dlna.js and immich.js when unconfigured');
})();

// 3. iptv.js does not load subtitle, DRM, catch-up or relay leaf helpers on init()
(function testIptvLazyLeafModules() {
  var dir = path.join(os.tmpdir(), 'gh-lazy-iptv-' + process.pid);
  rmrf(dir);
  fs.mkdirSync(dir);
  var leaves = [
    'iptv-hls.js',
    'iptv-icy.js',
    'iptv-splice.js',
    'iptv-timeshift-sound.js',
    'iptv-timeshift-text.js',
    'iptv-tsaudio.js',
    'iptv-teletext.js',
    'iptv-dvbsub.js',
    'iptv-drm.js',
    'iptv-catchup.js'
  ];
  function clearIptv() {
    clearLibCache(function (k) {
      var base = path.basename(k);
      return base === 'iptv.js' || base === 'iptv-parse.js' || leaves.indexOf(base) !== -1;
    });
  }
  clearIptv();
  try {
    var iptv = require('../server/lib/iptv');
    iptv.init({ stateDir: dir });
    assert.deepEqual(loadedFromLib(leaves), [], 'iptv.js init() must not load leaf helpers');
  } finally {
    clearIptv();
    rmrf(dir);
  }
  console.log('  ✓ iptv.js defers loading subtitle, DRM, catch-up and relay helpers');
})();

console.log('ALL test-lazy.js assertions passed!\n');
