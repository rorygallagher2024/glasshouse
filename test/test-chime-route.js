/**
 * test/test-chime-route.js - the chime from the dashboard: a message sent
 * through /api/control has one, a refused one and any other command have not,
 * and /api/notification-sound says how the switch stands.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var events = require('events');

var env = require('./mocks/mock-env').createMockEnv({ files: {} });
env.install();

var routes = require('../server/lib/routes');

console.log('Running test-chime-route.js ...');

var plays = [], works = true;
routes.init({
  config: { allowControl: true, token: 'tok', web: { enabled: false } },
  configFile: '/var/lib/tvweb/config.json',
  controls: { doControl: function (action, value, cb) { cb({ ok: works }); } },
  chime: {
    play: function (s) { plays.push(s); },
    enabled: function () { return true; },
    defaultSound: function () { return 'doorbell'; },
    SOUNDS: { chime: 'chime.mp3', doorbell: 'doorbell.mp3', alert: 'alert.mp3', ping: 'ping.mp3' },
    available: function (cb) { cb(false); }
  },
  fromHomebrewChannel: function () { return false; }
});

function request(method, url, body, done) {
  var req = new events.EventEmitter();
  req.url = url;
  req.method = method;
  req.headers = { host: '192.168.1.131:8080', 'content-type': 'application/json' };
  req.connection = { remoteAddress: '192.168.1.50' };
  req.setEncoding = function () {};
  req.destroy = function () {};
  var res = {
    statusCode: null, body: '',
    writeHead: function (code) { res.statusCode = code; },
    setHeader: function () {},
    end: function (chunk) { if (chunk) res.body += chunk; done(res.statusCode, res.body); }
  };
  routes.handleRequest(req, res);
  if (body) req.emit('data', JSON.stringify(body));
  req.emit('end');
}
function control(action, value, then) { request('POST', '/api/control?k=tok', { action: action, value: value }, then); }

control('toast', 'Dinner', function (status, body) {
  assert.strictEqual(status, 200, body);
  assert.deepEqual(plays, [undefined], 'the switch decides for plain text');
  control('toast', { type: 'light', text: 'Dinner', sound: false }, function () {
    assert.deepEqual(plays, [undefined, false], 'a "sound" is passed on');
    control('mute', true, function () {
      works = false;
      control('toast', 'Dinner', function () {
        assert.strictEqual(plays.length, 2, 'none with another command, or a message the TV refused');
        console.log('  \u2713 a message from the dashboard chimes once the TV has taken it');
        request('GET', '/api/notification-sound', null, function (s) {
          assert.strictEqual(s, 401, 'the token is needed');
          request('GET', '/api/notification-sound?k=tok', null, function (s2, b2) {
            assert.deepEqual(JSON.parse(b2), {
              ok: true,
              on: true,
              sound: 'doorbell',
              sounds: ['chime', 'doorbell', 'alert', 'ping'],
              available: false,
              writable: true
            });
            console.log('  \u2713 the switch is told whether the TV can play it');
            console.log('ALL test-chime-route.js assertions passed!');
          });
        });
      });
    });
  });
});
