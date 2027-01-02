/**
 * test/test-mqtt-try-route.js - /api/mqtt/try, behind the Home Assistant
 * tab's Send a test buttons: it takes the dashboard's token, is refused with
 * control off, knows only a notification and a question, and hands them to
 * the server to publish through the broker.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var events = require('events');

var mockEnv = require('./mocks/mock-env');
var env = mockEnv.createMockEnv({ files: {} });
env.install();

var routes = require('../server/lib/routes');

console.log('Running test-mqtt-try-route.js ...');

var tried = [];
var brokerUp = true;
var registered = 'private-device-id';
var testCfg = { allowControl: true, token: 'tok', web: { enabled: false } };
env.files['/var/lib/tvweb/config.json'] = '{}';

routes.init({
  config: testCfg,
  haEntity: { lookupMqttDevice: function (id, cb) {
    assert.strictEqual(id, 'living_room');
    cb(registered);
  } },
  configFile: '/var/lib/tvweb/config.json',
  mqttTry: function (kind, cb) {
    tried.push(kind);
    cb(brokerUp ? { ok: true } : { ok: false, error: 'Not connected to the broker.' });
  },
  fromHomebrewChannel: function () { return false; }
});

function post(url, jsonBody, done) {
  var req = new events.EventEmitter();
  req.url = url;
  req.method = 'POST';
  req.headers = { host: '192.168.1.131:8080', 'content-type': 'application/json' };
  req.connection = { remoteAddress: '192.168.1.50' };
  req.setEncoding = function () {};
  req.destroy = function () {};
  var res = {
    statusCode: null, body: '',
    writeHead: function (code) { res.statusCode = code; },
    setHeader: function () {},
    end: function (chunk) {
      if (chunk) res.body += chunk;
      done(res.statusCode, res.body);
    }
  };
  routes.handleRequest(req, res);
  req.emit('data', JSON.stringify(jsonBody));
  req.emit('end');
}

testCfg.mqtt = { enabled: true };
testCfg.device = { id: 'living_room' };
post('/api/ha/check-tv', {}, function (code) { assert.strictEqual(code, 401); });
function checkRegistry(expected) {
  post('/api/ha/check-tv?k=tok', { id: 'other' }, function (code, body) {
    assert.strictEqual(code, 200);
    assert.deepEqual(JSON.parse(body), expected);
  });
}
checkRegistry({ ok: true, found: true });
registered = '';
checkRegistry({ ok: true, found: false });
registered = null;
checkRegistry({ ok: false, found: false });
testCfg.allowControl = false;
post('/api/ha/check-tv?k=tok', {}, function (code) { assert.strictEqual(code, 403); });
testCfg.allowControl = true;

post('/api/mqtt/try', { kind: 'notify' }, function (s1) {
  assert.strictEqual(s1, 401, 'the dashboard token is needed');
  assert.deepEqual(tried, []);
  console.log('  ✓ refused without the token');

  post('/api/mqtt/try?k=tok', { kind: 'reboot' }, function (s2, b2) {
    assert.strictEqual(s2, 400, b2);
    assert.deepEqual(tried, [], 'an unknown kind is not passed on');
    console.log('  ✓ only a notification or a question is sent');

    post('/api/mqtt/try?k=tok', { kind: 'notify' }, function (s3, b3) {
      assert.strictEqual(s3, 200, b3);
      assert.strictEqual(JSON.parse(b3).ok, true);
      post('/api/mqtt/try?k=tok', { kind: 'ask' }, function (s4, b4) {
        assert.strictEqual(s4, 200, b4);
        assert.deepEqual(tried, ['notify', 'ask']);
        console.log('  ✓ a notification and a question are handed on to publish');

        brokerUp = false;
        post('/api/mqtt/try?k=tok', { kind: 'notify' }, function (s5, b5) {
          assert.strictEqual(s5, 409, b5);
          assert.strictEqual(JSON.parse(b5).error, 'Not connected to the broker.');
          console.log('  ✓ with the broker down, the answer says so');

          testCfg.allowControl = false;
          post('/api/mqtt/try?k=tok', { kind: 'notify' }, function (s6) {
            assert.strictEqual(s6, 403, 'refused with control off');
            assert.strictEqual(tried.length, 3);
            console.log('  ✓ refused with control switched off');

            env.restore();
            console.log('ALL test-mqtt-try-route.js assertions passed!\n');
          });
        });
      });
    });
  });
});
