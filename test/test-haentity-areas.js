/**
 * test/test-haentity-areas.js - the entity list's areas with a non-admin token (#2272)
 *
 * Home Assistant's /api/template is admin-only, and it counts each refusal as
 * a failed login, towards its IP ban where one is set. A refusal is kept for
 * that address and token, and loads at once share one request.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var http = require('http');
var fs = require('fs');
var os = require('os');
var path = require('path');

var haEntity = require('../server/lib/haentity');

console.log('Running test-haentity-areas.js ...');

var templateHits = { admin: 0, user: 0 };
var server = http.createServer(function (req, res) {
  var token = String(req.headers.authorization || '').replace(/^Bearer /, '');
  if (token !== 'admin' && token !== 'user') { res.writeHead(401); return res.end(''); }
  if (req.url === '/api/states') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify([
      { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: 'Front Door' } }
    ]));
  }
  if (req.url === '/api/template' && req.method === 'POST') {
    templateHits[token]++;
    // As Home Assistant's @require_admin answers a non-admin user.
    if (token !== 'admin') { res.writeHead(401); return res.end('401: Unauthorized'); }
    // Answered a little late, so loads made at once overlap.
    return setTimeout(function () {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('[["lock.front_door", "Hall"],null]');
    }, 30);
  }
  res.writeHead(404);
  res.end('');
});

function listTwice(cb) {
  var got = [];
  function one(r) {
    assert.strictEqual(r.ok, true, r.error);
    got.push(r.entities);
    if (got.length === 2) cb(got);
  }
  haEntity.list(one);
  haEntity.list(one);
}

server.listen(0, '127.0.0.1', function () {
  var base = 'http://127.0.0.1:' + server.address().port;
  var dir = path.join(os.tmpdir(), 'gh-areas-' + process.pid + '-' + Date.now());
  fs.mkdirSync(dir);
  var file = path.join(dir, 'ha-areas-refused.json');
  function start(token) { haEntity.init({ config: { homeAssistant: { url: base, token: token, updateMode: 'polling' } }, stateDir: dir }); }
  start('user');

  listTwice(function (first) {
    assert.deepEqual(first[0], [{ id: 'lock.front_door', name: 'Front Door', unit: '' }], 'listed without areas');
    assert.strictEqual(templateHits.user, 1, 'two loads at once ask once');
    listTwice(function () {
      assert.strictEqual(templateHits.user, 1, 'a refusal is not asked again for the same token');
      console.log('  \u2713 a non-admin token is refused areas once, and not asked again');

      haEntity.update({ token: 'admin' });
      listTwice(function (second) {
        assert.strictEqual(second[0][0].area, 'Hall', 'a new token is asked, and gets the areas');
        assert.strictEqual(templateHits.admin, 1, 'once for both loads');
        listTwice(function () {
          assert.strictEqual(templateHits.admin, 1, 'and kept');

          haEntity.update({ token: 'user' });
          listTwice(function (third) {
            assert.strictEqual(third[0][0].area, undefined, 'the areas read with another token are not reused');
            assert.strictEqual(templateHits.user, 1, 'and the refused token is still not asked again');
            console.log('  \u2713 a new token is asked again, and areas are kept per address and token');
            // #2327: a restart remembers the refusal, kept without the token.
            assert.ok(fs.existsSync(file), 'the refusal is kept on disk');
            assert.strictEqual(fs.readFileSync(file, 'utf8').indexOf('user'), -1, 'the token is not written');
            start('user');
            listTwice(function () {
              assert.strictEqual(templateHits.user, 1, 'a restart does not ask again');
              console.log('  \u2713 a restart keeps the refusal, without writing the token');
              var kept = JSON.parse(fs.readFileSync(file, 'utf8'));
              fs.writeFileSync(file, JSON.stringify({ key: kept.key, at: Date.now() - 8 * 24 * 3600 * 1000 }));
              start('user');
              listTwice(function () {
                assert.strictEqual(templateHits.user, 2, 'a week on, it is asked again');
                start('admin');
                listTwice(function (fourth) {
                  assert.strictEqual(fourth[0][0].area, 'Hall', 'another token is asked after a restart');
                  console.log('  \u2713 a week on, or with another token, it is asked again');
                  try { fs.unlinkSync(file); fs.rmdirSync(dir); } catch (e) {}
                  server.close();
                  console.log('ALL test-haentity-areas.js assertions passed!');
                });
              });
            });
          });
        });
      });
    });
  });
});
