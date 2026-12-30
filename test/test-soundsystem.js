/**
 * test/test-soundsystem.js - one network soundbar at a time: which one that is,
 * and that another paired earlier never gets the volume in its place
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var PassThrough = require('stream').PassThrough;
var bose = require('../server/lib/bosesetup');
var system = require('../server/lib/soundsystem');
var routes = require('../server/lib/routes');

var boseBar = null, isPaired = false;
bose.paired = function () { return isPaired; };
bose.target = function () { return boseBar; };
var sonos = { host: '192.168.1.6', id: 'uuid:RINCON_AABBCCDDEEFF01400' };
var lg = { host: '192.168.1.9', id: 'lg' };

// Paired before there was a choice.
assert.strictEqual(system.chosen({}), 'none');
assert.strictEqual(system.chosen({ sonos: sonos }), 'sonos');
assert.strictEqual(system.chosen({ soundbar: lg }), 'lg');
assert.strictEqual(system.chosen({ sonos: sonos, soundbar: lg }), 'sonos', 'its volume goes on over the network');
assert.strictEqual(system.chosen({ soundSystem: 'other', sonos: sonos }), 'sonos');
assert.strictEqual(system.volumeTarget({ sonos: sonos }), sonos);

isPaired = true;
boseBar = { make: 'bose' };
assert.strictEqual(system.volumeTarget({ soundSystem: 'bose', sonos: sonos }), boseBar);
boseBar = null;
assert.strictEqual(system.volumeTarget({ soundSystem: 'bose', sonos: sonos }), null, 'a sign-in that ended goes to CEC, not to the Sonos');
assert.strictEqual(system.volumeTarget({ sonos: sonos }), null, 'also where none was chosen');
boseBar = { make: 'bose' };
assert.strictEqual(system.volumeTarget({ soundSystem: 'sonos', sonos: sonos }), sonos);
assert.strictEqual(system.volumeTarget({ soundSystem: 'sonos' }), null);
assert.strictEqual(system.volumeTarget({ soundSystem: 'lg', sonos: sonos, soundbar: lg }), null);
assert.strictEqual(system.volumeTarget({ soundSystem: 'none', sonos: sonos }), null);

var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'soundsystem-')) : path.join(os.tmpdir(), 'soundsystem-' + process.pid);
if (!fs.existsSync(dir)) fs.mkdirSync(dir);
var file = path.join(dir, 'config.json');
var config = { allowControl: true, token: '', port: 8080, sonos: sonos };
var changes = 0, selections = [];
bose.setSelected = function (on) { selections.push(on); };
fs.writeFileSync(file, JSON.stringify({ sonos: sonos }));
routes.init({ config: config, configFile: file, remoteKeys: { soundSystemChanged: function () { changes++; } } });

function ask(body, origin, done) {
  var req = new PassThrough(), code;
  req.url = '/api/audio/system';
  req.method = body ? 'POST' : 'GET';
  req.headers = { host: '127.0.0.1', 'content-type': 'application/json' };
  if (origin) req.headers.origin = origin;
  req.connection = { remoteAddress: '127.0.0.1' };
  routes.handleRequest(req, {
    writeHead: function (status) { code = status; },
    end: function (text) { done(code, JSON.parse(text)); }
  });
  req.end(body ? JSON.stringify(body) : undefined);
}

isPaired = false;
ask(null, null, function (code, r) {
  assert.strictEqual(code, 200);
  assert.deepEqual(r, { ok: true, reason: null, make: 'sonos', writable: true });
  ask({ make: 'samsung' }, 'http://127.0.0.1', function (bad) {
    assert.strictEqual(bad, 400);
    ask({ make: 'none' }, 'https://untrusted.example', function (foreign) {
      assert.strictEqual(foreign, 403);
      assert.strictEqual(changes, 0);
      ask({ make: 'none' }, 'http://127.0.0.1', function (ok, chosen) {
        assert.strictEqual(ok, 200);
        assert.strictEqual(chosen.make, 'none');
        assert.deepEqual(selections, [false], 'only a saved change stops Bose renewal');
        assert.strictEqual(changes, 1, 'the volume keys follow at once');
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { sonos: sonos, soundSystem: 'none' }, 'the pairing is kept');
        config.allowControl = false;
        ask({ make: 'sonos' }, 'http://127.0.0.1', function (off) {
          assert.strictEqual(off, 403);
          fs.unlinkSync(file);
          fs.rmdirSync(dir);
          console.log('test-soundsystem.js passed');
        });
      });
    });
  });
});
