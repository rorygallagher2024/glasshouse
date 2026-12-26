'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var http = require('http');
var sonos = require('../server/lib/sonos');
var id = 'uuid:RINCON_AABBCCDDEEFF01400';
var target = {host: '192.168.1.6', id: id};
var original = http.request, steps = [], complete = false;
var model, reads, writes, settings, ignoreWrite, format, source, described, held;

['10.0.0.2', '172.16.0.3', '172.31.255.4', '192.168.1.6'].forEach(function (host) {
  assert(sonos.validHost(host));
});
['127.0.0.1', '169.254.169.254', '172.32.1.1', '192.168.01.2', '192.168.1.7:1400',
  'https://192.168.1.7', '224.0.0.1', 'example.com', null].forEach(function (host) {
  assert(!sonos.validHost(host));
});

function setup(name) {
  model = name;
  reads = [];
  writes = [];
  settings = {NightMode: '0', DialogLevel: '0', Loudness: '0'};
  ignoreWrite = false;
  format = '84934658';
  source = 'x-sonos-htastream:tv';
  described = 0;
  held = null;
  sonos.forget();
}

// Kept between requests, as the agent's is: a reset while idle must not be thrown.
var socket = new EventEmitter();
http.request = function (options, onResponse) {
  assert.strictEqual(options.host, target.host);
  assert.strictEqual(options.port, 1400);
  var req = new EventEmitter();
  req.abort = function () {};
  req.end = function (data) {
    req.emit('socket', socket);
    var body, action = options.headers.SOAPACTION;
    if (options.path === '/xml/device_description.xml') {
      described++;
      body = '<root><device><UDN>' + id + '</UDN><modelName>' + model + '</modelName></device></root>';
    } else if (/#GetZoneInfo/.test(action)) {
      body = '<HTAudioIn>' + format + '</HTAudioIn>';
    } else if (/#GetMediaInfo/.test(action)) {
      body = '<CurrentURI>' + source + '</CurrentURI>';
    } else {
      assert.strictEqual(options.path, '/MediaRenderer/RenderingControl/Control');
      if (/#SetRelativeVolume/.test(action)) {
        var adj = Number(/<Adjustment>(-?\d+)<\/Adjustment>/.exec(data)[1]);
        writes.push(['RelativeVolume', adj]);
        settings.Volume = Math.max(0, Math.min(100, (settings.Volume || 20) + adj));
        body = '<NewVolume>' + settings.Volume + '</NewVolume>';
      } else if (/#SetVolume/.test(action)) {
        var dv = Number(/<DesiredVolume>(\d+)<\/DesiredVolume>/.exec(data)[1]);
        writes.push(['Volume', dv]);
        settings.Volume = dv;
        body = '<Response/>';
      } else if (/#SetMute/.test(action)) {
        var dm = /<DesiredMute>([01])<\/DesiredMute>/.exec(data)[1];
        writes.push(['Mute', dm]);
        settings.Mute = dm;
        body = '<Response/>';
      } else {
        var loud = /Loudness/.test(action);
        var type = loud ? 'Loudness' : /<EQType>(\w+)<\/EQType>/.exec(data)[1];
        if (loud) assert(/<Channel>Master<\/Channel>/.test(data));
        if (/#Set/.test(action)) {
          var tag = loud ? 'DesiredLoudness' : 'DesiredValue';
          var value = new RegExp('<' + tag + '>([01])</' + tag + '>').exec(data)[1];
          writes.push([type, value]);
          if (!ignoreWrite) settings[type] = value;
          body = '<Response/>';
        } else {
          reads.push(type);
          var field = loud ? 'CurrentLoudness' : 'CurrentValue';
          body = '<' + field + '>' + settings[type] + '</' + field + '>';
        }
      }
    }
    var res = new EventEmitter();
    res.statusCode = 200;
    res.setEncoding = function () {};
    function answer() { onResponse(res); res.emit('data', body); res.emit('end'); }
    // A held bar answers only when the test lets it, like one that is slow or gone.
    if (held) held.push(answer);
    else process.nextTick(answer);
  };
  return req;
};

['Sonos Arc', 'Sonos Arc SL', 'Sonos Arc Ultra', 'Sonos Beam', 'Sonos Beam (Gen 1)',
  'Sonos Beam (Gen 2)', 'Sonos Ray'].forEach(function (name) {
  steps.push(function (next) {
    setup(name);
    var ultra = name === 'Sonos Arc Ultra';
    sonos.status(target, function (error, bar) {
      assert.ifError(error);
      assert.strictEqual(bar.model, name);
      assert.strictEqual(bar.format, 'Multichannel PCM 5.1');
      assert.strictEqual(bar.source, 'tv');
      assert.deepEqual(bar.modes, {night: false, speech: ultra ? null : false, loudness: false});
      assert.strictEqual(reads.indexOf('DialogLevel') < 0, ultra);
      sonos.setMode(target, 'speech', true, function (err, result) {
        if (ultra) {
          assert.strictEqual(err, 'invalid');
          assert.deepEqual(writes, []);
          assert.strictEqual(reads.indexOf('DialogLevel'), -1);
        } else {
          assert.ifError(err);
          assert.strictEqual(result.enabled, true);
          assert.deepEqual(writes, [['DialogLevel', '1']]);
        }
        next();
      });
    });
  });
});

['Sonos One', 'Sonos Sub', 'Sonos Arc unknown', ''].forEach(function (name) {
  steps.push(function (next) {
    setup(name);
    sonos.identify(target.host, function (err) { assert.strictEqual(err, 'unsupported'); next(); });
  });
});

steps.push(function (next) {
  setup('Sonos Arc');
  sonos.setMode({host: target.host, id: 'other'}, 'night', true, function (err) {
    assert.strictEqual(err, 'identity');
    assert.deepEqual(writes, []);
    assert.deepEqual(reads, []);
    next();
  });
});
steps.push(function (next) {
  setup('Sonos Ray');
  settings.DialogLevel = '2';
  format = '987654';
  sonos.status(target, function (err, bar) {
    assert.ifError(err);
    assert.strictEqual(bar.modes.speech, null);
    assert.strictEqual(bar.format, null);
    assert.strictEqual(bar.formatCode, 987654);
    sonos.setMode(target, 'speech', true, function (reason) {
      assert.strictEqual(reason, 'readback');
      assert.deepEqual(writes, []);
      next();
    });
  });
});
steps.push(function (next) {
  setup('Sonos Arc Ultra');
  ignoreWrite = true;
  sonos.setMode(target, 'night', true, function (err) {
    assert.strictEqual(err, 'readback');
    assert.deepEqual(writes, [['NightMode', '1']]);
    next();
  });
});
steps.push(function (next) {
  setup('Sonos Arc');
  sonos.setMode(target, 'loudness', true, function (err, result) {
    assert.ifError(err);
    assert.strictEqual(result.enabled, true);
    sonos.setMode(target, 'loudness', false, function (offError, off) {
      assert.ifError(offError);
      assert.strictEqual(off.enabled, false);
      assert.deepEqual(writes, [['Loudness', '1'], ['Loudness', '0']]);
      next();
    });
  });
});

var routes = require('../server/lib/routes');
var PassThrough = require('stream').PassThrough;

function attempt(enabled, origin, pairing, expected) {
  steps.push(function (next) {
    setup('Sonos Arc Ultra');
    var config = {allowControl: enabled, token: '', port: 8080, sonos: target};
    routes.init({config: config});
    var req = new PassThrough(), code;
    req.url = '/api/audio/sonos';
    req.method = 'POST';
    req.headers = {host: '127.0.0.1', 'content-type': 'application/json', origin: origin};
    req.connection = {remoteAddress: '127.0.0.1'};
    routes.handleRequest(req, {
      writeHead: function (status) { code = status; },
      end: function (body) {
        assert.strictEqual(code, expected);
        assert.strictEqual(JSON.parse(body).ok, false);
        assert.deepEqual(writes, []);
        assert.deepEqual(reads, []);
        next();
      }
    });
    req.end(JSON.stringify({action: 'set', id: pairing, mode: 'speech', enabled: true}));
  });
}
attempt(false, 'http://127.0.0.1', id, 403);
attempt(true, 'https://untrusted.example', id, 403);
attempt(true, 'http://127.0.0.1', 'old pairing', 409);
attempt(true, 'http://127.0.0.1', id, 400);

// Reads check the bar's identity once a minute; a change checks it every time.
steps.push(function (next) {
  setup('Sonos Arc');
  sonos.status(target, function (err) {
    assert.ifError(err);
    sonos.status(target, function (again) {
      assert.ifError(again);
      assert.strictEqual(described, 1);
      sonos.setMode(target, 'night', true, function (setError) {
        assert.ifError(setError);
        assert.strictEqual(described, 2);
        next();
      });
    });
  });
});

// The TV's Audio page waits for the first Sonos read only. After that it is
// answered from the last read while the next one runs, however long that takes.
function audioPage(done) {
  var req = new PassThrough(), code;
  req.url = '/api/audio?with=settings&sonos=1';
  req.method = 'GET';
  req.headers = {host: '127.0.0.1'};
  req.connection = {remoteAddress: '127.0.0.1'};
  routes.handleRequest(req, {
    writeHead: function (status) { code = status; },
    end: function (body) { assert.strictEqual(code, 200); done(JSON.parse(body)); }
  });
  req.end();
}
steps.push(function (next) {
  setup('Sonos Arc');
  routes.init({
    config: {allowControl: true, token: '', port: 8080, sonos: target},
    audio: {status: function (cb) { cb({ok: true}); }, soundTestAvailable: function () { return false; }},
    lgSettings: {collect: function (groups, cb) { cb({rows: []}); }},
    telemetry: {inputNameMap: {}}
  });
  audioPage(function (first) {
    assert.strictEqual(first.sonos.id, id);
    assert.strictEqual(first.sonos.device.model, 'Sonos Arc');
    held = [];
    format = '33554434';
    audioPage(function (second) {
      assert.strictEqual(second.sonos.device.format, 'Multichannel PCM 5.1');
      setImmediate(function () {
        assert(held.length > 0, 'the next read was started and is still waiting');
        var release = held;
        held = null;
        release.forEach(function (answer) { answer(); });
        setImmediate(function () {
          audioPage(function (third) {
            assert.strictEqual(third.sonos.device.format, 'Stereo PCM');
            next();
          });
        });
      });
    });
  });
});

steps.push(function (next) {
  setup('Sonos Beam (Gen 2)');
  sonos.setRelativeVolume(target, 1, function (err, r) {
    assert.ifError(err);
    assert.strictEqual(r.level, 21);
    sonos.setVolume(target, 35, function (err2, r2) {
      assert.ifError(err2);
      assert.strictEqual(r2.level, 35);
      sonos.setMute(target, true, function (err3, r3) {
        assert.ifError(err3);
        assert.strictEqual(r3.muted, true);
        assert.deepEqual(writes, [['RelativeVolume', 1], ['Volume', 35], ['Mute', '1']]);
        socket.emit('error', new Error('reset while idle'));
        assert.strictEqual(socket.listeners('error').length, 1, 'one listener, however many requests');
        next();
      });
    });
  });
});

function run() {
  if (steps.length) return steps.shift()(run);
  complete = true;
  http.request = original;
  console.log('Sonos soundbar models, pairing, signal, optional controls and readback passed');
}
process.on('exit', function () { assert(complete, 'all simulated Sonos requests completed'); });
run();
