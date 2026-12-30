/**
 * test/test-denonvolume.js - a Denon receiver's main-zone volume over HTTP.
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var clock = require('./fake-clock');
clock.install();
var denon = require('../server/lib/denonvolume');
var speakerBar = require('../server/lib/speakerbar');
var routes = require('../server/lib/routes');

console.log('Running test-denonvolume.js ...');

assert(denon.validHost('192.168.1.8'));
assert(denon.validHost('10.0.0.4'));
assert(denon.validHost('Denon-AVR-S750H.local'));
assert(denon.validHost('living-room-receiver'));
['127.0.0.1', '8.8.8.8', '192.168.01.8', 'http://receiver.local', 'receiver.local:8080', 'receiver.example',
  'bad host', null].forEach(function (host) { assert(!denon.validHost(host)); });
assert.deepEqual(denon.parseStatus(
  '<MainZone><MasterVolume><value>-38.5</value></MasterVolume><Mute><value>off</value></Mute></MainZone>'),
  { level: 41.5, muted: false });
assert.deepEqual(denon.parseStatus(
  '<MainZone><MasterVolume><value>-20.0</value></MasterVolume><Mute><value>on</value></Mute></MainZone>'),
  { level: 60, muted: true });
assert.strictEqual(denon.parseStatus('<MasterVolume><value>loud</value></MasterVolume>'), null);
assert.deepEqual(denon.parseEvent('MV45'), { level: 45 });
assert.deepEqual(denon.parseEvent('MV455'), { level: 45.5 });
assert.deepEqual(denon.parseEvent('MUON'), { muted: true });
assert.deepEqual(denon.parseEvent('MVMAX 98'), null);

function fakeSocket() {
  var socket = new EventEmitter();
  socket.writes = [];
  socket.setEncoding = function () {};
  socket.setTimeout = function () {};
  socket.setNoDelay = function () {};
  socket.write = function (text) { socket.writes.push(text); };
  socket.destroy = function () { socket.emit('close'); };
  return socket;
}

var xml = '<MasterVolume><value>-35</value></MasterVolume><Mute><value>off</value></Mute>';
var calls = [];
function execFile(file, args, opts, cb) {
  calls.push({ file: file, args: args, opts: opts });
  process.nextTick(function () { cb(null, xml); });
}
denon.init({ execFile: execFile });

denon.read('192.168.1.8', function (err, result) {
  assert.ifError(err);
  assert.deepEqual(result, { level: 45, muted: false });
  assert.strictEqual(calls[0].args[calls[0].args.length - 1],
    'http://192.168.1.8:8080' + denon.STATUS_PATH);

  var subs = [];
  function FakeSub(uri, payload, appId, handlers) {
    this.uri = uri;
    this.payload = payload;
    this.handlers = handlers;
    this.running = false;
    subs.push(this);
  }
  FakeSub.prototype.start = function () { this.running = true; };
  FakeSub.prototype.stop = function () { this.running = false; };
  var cec = { hasLog: function () { return false; }, start: function () {}, stop: function () {} };
  var receiver = { host: 'receiver.local' };
  var levels = [], denonLevel = null;
  denon.init({ subscription: FakeSub, target: function () { return receiver; }, execFile: execFile,
    connect: function () {
      var socket = fakeSocket();
      process.nextTick(function () { socket.emit('error', new Error('refused')); });
      return socket;
    } });
  speakerBar.init({ cecVolume: cec, denonVolume: denon, subscription: FakeSub,
    enabled: function () { return true; },
    setLevel: function (level, muted, quiet, sonos, isDenon) {
      levels.push({ level: level, muted: muted, quiet: !!quiet });
      if (isDenon) denonLevel = level;
    } });
  speakerBar.refresh();
  subs[0].handlers.message({ returnValue: true, settings: { soundOutput: 'external_arc' } });

  setImmediate(function () {
    assert.strictEqual(subs[1].uri, 'com.webos.service.audio/master/getVolume');
    assert.deepEqual(levels, [{ level: 45, muted: false, quiet: true }]);
    xml = '<MasterVolume><value>-34.5</value></MasterVolume><Mute><value>off</value></Mute>';
    var audio = subs[1];
    audio.handlers.message({ returnValue: true, volumeStatus: { soundOutput: 'external_arc', volume: 5, muteStatus: false } });
    audio.handlers.message({ returnValue: true, volumeStatus: {
      soundOutput: 'external_arc', volume: 6, muteStatus: false, cause: 'volumeUp' } });
    setTimeout(function () {
      assert.deepEqual(levels[levels.length - 1], { level: 45.5, muted: false, quiet: false });
      assert.strictEqual(denonLevel, 45.5, 'Denon levels retain their fractional display precision');
      assert.strictEqual(speakerBar.keySeen(), true);
      speakerBar.shutdown();
      var live = fakeSocket();
      var connected;
      denon.init({ subscription: FakeSub, target: function () { return receiver; }, execFile: execFile,
        connect: function (opts) { connected = opts; return live; } });
      speakerBar.init({ cecVolume: cec, denonVolume: denon, subscription: FakeSub,
        enabled: function () { return true; },
        setLevel: function (level, muted, quiet, sonos, isDenon) {
          levels.push({ level: level, muted: muted, quiet: !!quiet });
          if (isDenon) denonLevel = level;
        } });
      speakerBar.refresh();
      subs[2].handlers.message({ returnValue: true, settings: { soundOutput: 'external_arc' } });
      process.nextTick(function () {
        assert.deepEqual(connected, { host: 'receiver.local', port: 23 });
        live.emit('connect');
        assert.deepEqual(live.writes, ['MV?\rMU?\r']);
        live.emit('data', 'MV4');
        live.emit('data', '55\rMUON\rMUOFF\rMV460\r');
        assert.deepEqual(levels[levels.length - 1], { level: 46, muted: false, quiet: false });
        assert.strictEqual(denonLevel, 46, 'Telnet stream events retain Denon precision metadata');
        var httpCalls = calls.length;
        subs[2].handlers.message({ returnValue: true, volumeStatus: {
          soundOutput: 'external_arc', volume: 7, muteStatus: false, cause: 'volumeUp' } });
        assert.strictEqual(calls.length, httpCalls, 'Telnet streaming does not queue HTTP reads for volume keys');
        speakerBar.shutdown();
        var PassThrough = require('stream').PassThrough;
        var req = new PassThrough(), code;
        routes.init({ config: { allowControl: true, token: '', port: 8080 } });
        req.url = '/api/audio/denon';
        req.method = 'POST';
        req.headers = { host: 'lgwebostv.local:8080', origin: 'http://lgwebostv.local:8080',
          'content-type': 'application/json' };
        req.connection = { remoteAddress: '192.168.1.5' };
        routes.handleRequest(req, {
          writeHead: function (status) { code = status; },
          end: function () {
            assert.strictEqual(code, 500, 'the trusted local hostname passes the host guard; saving is unconfigured in this unit test');
            console.log('  ✓ valid local addresses, HTTP status, Telnet events, trusted dashboard hosts and key-followed levels');
            console.log('test-denonvolume.js passed');
          }
        });
        req.end(JSON.stringify({ action: 'connect', host: '192.168.1.8' }));
      });
    }, 200);
  });
});
