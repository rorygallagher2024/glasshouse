/* The USB drives on Inputs > Connections: listed only with a drive in and
 * controls on, and ejected through the dashboard's own route. */
var assert = require('assert');
var http = require('http');
var routes = require('../server/lib/routes');

console.log('Running test-usb-eject.js ...');

var plugged = [], asked = 0, ejected = [];
var config = { allowControl: true };
routes.init({
  config: config,
  usbPower: { connected: function (cb) { cb({ ok: true, sockets: [{ n: 1, on: true, devices: plugged }], devices: [] }); } },
  home: {
    enabled: function () { return false; },
    usbDrives: function (cb) { asked++; cb([{ id: 'abc', name: 'Holiday photos' }]); },
    ejectDrive: function (id, cb) { ejected.push(id); cb({ ok: id === 'abc' }); }
  }
});
var server = http.createServer(routes.handleRequest);
function call(method, path, body, headers, cb) {
  var data = body ? JSON.stringify(body) : '';
  var h = { 'Content-Type': 'application/json', 'Content-Length': data.length };
  Object.keys(headers).forEach(function (k) { h[k] = headers[k]; });
  var req = http.request({ hostname: '127.0.0.1', port: server.address().port, method: method, path: path, headers: h, agent: false }, function (res) {
    var out = '';
    res.on('data', function (d) { out += d; });
    res.on('end', function () { var r = null; try { r = JSON.parse(out); } catch (e) {} cb(res.statusCode, r); });
  });
  req.end(data);
}

var steps = [
  function (next) {
    plugged = [{ name: 'Receiver', kind: 'input' }];
    call('GET', '/api/usb', null, {}, function (code, r) {
      assert.strictEqual(r.drives, undefined);
      assert.strictEqual(asked, 0, 'no drive in: the TV is not asked');
      next();
    });
  },
  function (next) {
    plugged = [{ name: 'Flash', kind: 'drive' }];
    call('GET', '/api/usb', null, {}, function (code, r) {
      assert.deepEqual(r.drives, [{ id: 'abc', name: 'Holiday photos' }]);
      next();
    });
  },
  function (next) {
    call('POST', '/api/usb/eject', { id: 'abc' }, {}, function (code, r) {
      assert.deepEqual(r, { ok: true });
      call('POST', '/api/usb/eject', { id: 'other' }, {}, function (code2, r2) {
        assert.strictEqual(r2.ok, false, 'a refusal is reported');
        assert.deepEqual(ejected, ['abc', 'other']);
        next();
      });
    });
  },
  function (next) {
    call('POST', '/api/usb/eject', { id: 'abc' }, { Origin: 'https://elsewhere.example' }, function (code) {
      assert.strictEqual(code, 403, 'not from another site');
      call('GET', '/api/usb/eject', null, {}, function (code2) {
        assert.notStrictEqual(code2, 200, 'nor by a link');
        assert.strictEqual(ejected.length, 2);
        next();
      });
    });
  },
  function (next) {
    config.allowControl = false;
    asked = 0;
    call('GET', '/api/usb', null, {}, function (code, r) {
      assert.strictEqual(r.drives, undefined, 'nothing to eject with controls off');
      assert.strictEqual(asked, 0);
      call('POST', '/api/usb/eject', { id: 'abc' }, {}, function (code2) {
        assert.strictEqual(code2, 403);
        assert.strictEqual(ejected.length, 2);
        next();
      });
    });
  }
];
server.listen(0, '127.0.0.1', function run() {
  var step = steps.shift();
  if (step) return step(run);
  server.close();
  console.log('test-usb-eject.js passed');
  process.exit(0);
});
