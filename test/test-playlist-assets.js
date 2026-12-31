// Strict ES5: also exercised under the TV's Node 0.12.
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var os = require('os');
var path = require('path');
var routes = require('../server/lib/routes');
var root = path.join(os.tmpdir(), 'glasshouse-playlist-assets-' + process.pid + '-' + Date.now());
var vendor = path.join(root, 'vendor');
fs.mkdirSync(root);
fs.mkdirSync(vendor);
process.on('exit', function () {
  fs.readdirSync(vendor).forEach(function (file) { fs.unlinkSync(path.join(vendor, file)); });
  fs.rmdirSync(vendor);
  fs.readdirSync(root).forEach(function (file) { fs.unlinkSync(path.join(root, file)); });
  fs.rmdirSync(root);
});
// The language chosen on the TV app, '' for none.
var chosen = '';
routes.init({ config: {}, clock: { language: function () { return chosen; } }, assetPath: function (file) {
  var target = path.join(root, file);
  return fs.existsSync(target) ? target : null;
} });

function get(url, etag, done, from) {
  var request = new events.EventEmitter();
  request.url = url;
  request.method = 'GET';
  request.headers = etag ? { 'if-none-match': etag } : {};
  request.connection = { remoteAddress: from || '127.0.0.1' };
  var response = {
    writeHead: function (code, headers) { response.code = code; response.headers = headers; },
    end: function (body) { response.body = body ? body.toString() : ''; done(response); }
  };
  routes.handleRequest(request, response);
}

function check(extension, done) {
  var file = 'channels' + extension, url = '/assets/' + file;
  var original = '#EXTM3U\nhttps://example.org/one.m3u8\n';
  var replacement = '#EXTM3U\nhttps://example.org/two.m3u8\n';
  assert.strictEqual(original.length, replacement.length);
  fs.writeFileSync(path.join(root, file), original);
  get(url, null, function (first) {
    assert.strictEqual(first.code, 200);
    assert.strictEqual(first.body, original);
    assert.strictEqual(first.headers['Cache-Control'], 'no-cache');
    fs.writeFileSync(path.join(root, file), replacement);
    get(url, first.headers.ETag, function (changed) {
      assert.strictEqual(changed.code, 200, 'a same-size edit must not return 304');
      assert.strictEqual(changed.body, replacement);
      assert.notStrictEqual(changed.headers.ETag, first.headers.ETag);
      get(url + '?revision=two', null, function (query) {
        assert.strictEqual(query.body, replacement, 'the pathname must not retain the old file');
        get(url, changed.headers.ETag, function (unchanged) {
          assert.strictEqual(unchanged.code, 304);
          assert.strictEqual(unchanged.body, '');
          console.log('PASS: ' + extension + ' replacement, query and conditional requests');
          done();
        });
      });
    });
  });
}
// The scripts and styles pages load are checked each time too: held a day, an
// older card met a newer page, and older input icons left out the pictures (#2631).
function checkHeld(file, held, done) {
  fs.writeFileSync(path.join(root, file), '/* asset */');
  get('/assets/' + file, null, function (r) {
    assert.strictEqual(r.headers['Cache-Control'], held ? 'public, max-age=86400' : 'no-cache', file);
    console.log('PASS: ' + file + (held ? ' is kept for a day' : ' is checked each time'));
    done();
  });
}
// i18n.js tells the TV's own pages the language chosen on the TV app (#1717), and no one else.
function checkLanguage() {
  var script = '/* the words */';
  fs.writeFileSync(path.join(root, 'i18n.js'), script);
  get('/assets/i18n.js', null, function (plain) {
    assert.strictEqual(plain.body, 'var GLASSHOUSE_LANG = "";\n' + script);
    chosen = 'pt-br';
    get('/assets/i18n.js', plain.headers.ETag, function (told) {
      assert.strictEqual(told.code, 200, 'the copy with another language is out of date');
      assert.strictEqual(told.body, 'var GLASSHOUSE_LANG = "pt-br";\n' + script);
      assert.strictEqual(told.headers['Content-Length'], told.body.length);
      get('/assets/i18n.js', told.headers.ETag, function (same) {
        assert.strictEqual(same.code, 304);
        get('/assets/i18n.js', null, function (elsewhere) {
          assert.strictEqual(elsewhere.body, script, 'a browser on the network keeps its own');
          console.log('PASS: i18n.js carries the chosen language to the TV alone');
        }, '192.168.1.50');
      });
    });
  });
}
var files = [['ha-card.js'], ['ha-card.css'], ['devicons.js'], ['hacamera-live.js'], ['vendor/mpegts.js', true], ['icon.png', true]];
function next() { var f = files.shift(); if (f) checkHeld(f[0], !!f[1], next); else checkLanguage(); }
check('.m3u', function () { check('.m3u8', next); });
