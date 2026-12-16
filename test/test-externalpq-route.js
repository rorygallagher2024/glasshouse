// Strict ES5: exercise the network request handler with real stored slot files.
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var os = require('os');
var path = require('path');
var routes = require('../server/lib/routes');
var slots = require('../server/lib/lutslots');
var allocBuffer = require('../server/lib/util').allocBuffer;
var dir = path.join(os.tmpdir(), 'externalpq-' + process.pid);
fs.mkdirSync(dir);
var token = 'externalpq-test-token';
var calls = 0;
var readTable = slots.readTable;
slots.readTable = function () {
  calls++;
  return readTable.apply(slots, arguments);
};
slots.init({ dir: dir });
routes.init({ config: { token: token, allowControl: false } });

function request(auth, body, cb) {
  var req = new events.EventEmitter();
  req.url = '/api/externalpq/getExternalPqData';
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json' };
  if (auth) req.headers.authorization = 'Bearer ' + auth;
  // A loopback request bypasses token auth on the TV.
  req.connection = { remoteAddress: '198.51.100.2' };
  req.setEncoding = function () {};
  var status;
  routes.handleRequest(req, {
    writeHead: function (code) { status = code; },
    end: function (reply) { cb(status, JSON.parse(reply)); }
  });
  req.emit('data', body);
  req.emit('end');
}
var body = JSON.stringify({ command: 'GET_1D_DPG_DATA', picMode: 'cinema', profileNo: 0 });
[null, 'wrong-token'].forEach(function (auth) {
  request(auth, body, function (status, reply) {
    assert.strictEqual(status, 401);
    assert.strictEqual(reply.ok, false);
  });
});
request(token, '{', function (status, reply) {
  assert.strictEqual(status, 400);
  assert.strictEqual(reply.error, 'malformed JSON');
});
assert.strictEqual(calls, 0, 'refused requests must not reach the stored reader');

var cases = [
  { command: 'GET_1D_DPG_DATA', file: 'cinema_profile0_1D_DPG_DATA', bytes: 6144 },
  { command: 'GET_3D_LUT_DATA', file: 'cinema_profile0_BT709_3D_LUT_DATA', bytes: 215622 }
];
function next(index) {
  if (index === cases.length) {
    assert.strictEqual(calls, cases.length);
    slots.readTable = readTable;
    cases.forEach(function (c) { fs.unlinkSync(path.join(dir, c.file)); });
    fs.rmdirSync(dir);
    console.log('PASS test-externalpq-route.js');
    return;
  }
  var c = cases[index];
  var data = allocBuffer(c.bytes);
  data.fill(23);
  fs.writeFileSync(path.join(dir, c.file), data);
  request(token, JSON.stringify({ command: c.command, picMode: 'cinema', profileNo: 0 }), function (status, reply) {
    assert.strictEqual(status, 200);
    assert.strictEqual(reply.returnValue, true);
    assert.strictEqual(reply.source, 'stored');
    assert.strictEqual(reply.file, c.file);
    assert.strictEqual(reply.dataCount, data.length / 2);
    assert.strictEqual(reply.dataType, 'unsigned integer16');
    assert.strictEqual(reply.data, data.toString('base64'));
    next(index + 1);
  });
}
next(0);
