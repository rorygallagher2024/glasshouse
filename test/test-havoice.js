'use strict';
// Home Assistant voice (lib/havoice): the press starts LG's microphone stream
// and an Assist run, the audio goes on as it comes, the release ends it, and
// each state is written to glasshouse.voice for the card.
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var EventEmitter = require('events').EventEmitter;
var haVoice = require('../server/lib/havoice');

console.log('Running test-havoice.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-havoice-' + process.pid);
fs.mkdirSync(dir);
var bin = path.join(dir, 'voiceinput');
fs.writeFileSync(bin, '');

var states, lunaCalls, subs, runs, sockets, configured;
function reset() {
  states = []; lunaCalls = []; subs = []; runs = []; sockets = []; configured = true;
}
function luna(uri, params, cb) {
  lunaCalls.push({ uri: uri, params: params });
  if (uri === 'com.webos.service.config/setConfigs') states.push(JSON.parse(JSON.stringify(params.configs[haVoice.VOICE_KEY])));
  setTimeout(function () { cb({ returnValue: true }); }, 0);
}
function Subscription(uri, payload, appId, handlers) {
  this.uri = uri; this.payload = payload; this.handlers = handlers; this.started = false; this.stopped = false;
  subs.push(this);
}
Subscription.prototype.start = function () { this.started = true; };
Subscription.prototype.stop = function () { this.stopped = true; };
var ha = {
  configured: function () { return configured; },
  assistRun: function (opts, onEvent) {
    var r = { opts: opts, onEvent: onEvent, audio: [], ended: false, stopped: false };
    runs.push(r);
    return {
      audio: function (b) { r.audio.push(b); },
      end: function () { r.ended = true; },
      stop: function () { r.stopped = true; }
    };
  }
};
function connect(p) {
  var s = new EventEmitter();
  s.path = p;
  s.destroyed = false;
  s.destroy = function () { s.destroyed = true; };
  sockets.push(s);
  return s;
}
function init() {
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, micRetryMs: 30 });
}
// 16-bit samples of one value.
function pcm(n, value) {
  var b = new Buffer(n * 2);
  for (var i = 0; i < n; i++) b.writeInt16LE(value * (i % 2 ? 1 : -1), i * 2);
  return b;
}
function settle(fn) { setTimeout(fn, 20); }
var last = function () { return states[states.length - 1]; };

var steps = [];
function step(fn) { steps.push(fn); }
function next() {
  var fn = steps.shift();
  if (!fn) {
    haVoice._stop();
    fs.unlinkSync(bin);
    fs.rmdirSync(dir);
    return console.log('ALL test-havoice.js assertions passed!');
  }
  reset();
  init();
  fn(next);
}

step(function (done) {
  assert.ok(haVoice.levelOf(pcm(800, 0)) === 0, 'silence is nothing');
  assert.ok(haVoice.levelOf(pcm(800, 30)) < 0.05, 'the remote\'s hiss is almost nothing');
  assert.ok(haVoice.levelOf(pcm(800, 4000)) > 0.6, 'a voice is most of the way up');
  assert.ok(haVoice.levelOf(pcm(800, 32000)) <= 1);
  configured = false;
  assert.strictEqual(haVoice.available(), false, 'not without Home Assistant');
  haVoice.press(1, function (r) {
    assert.strictEqual(r.ok, false, 'and a press is refused');
    configured = true;
    assert.strictEqual(haVoice.available(), true);
    console.log('  ✓ the level follows a voice, and it is there only with LG\'s voice input and Home Assistant');
    done();
  });
});

step(function (done) {
  haVoice.press(1, function (r) {
    assert.ok(r.ok);
    settle(function () {
    assert.strictEqual(states[0].state, 'listening', 'listening at once');
    var stopFirst = lunaCalls.map(function (c) { return c.uri; }).indexOf('com.webos.service.voiceinput/stopStreaming');
    assert.ok(stopFirst !== -1, 'a stop before the start clears a stream left open');
    assert.strictEqual(subs[0].uri, 'com.webos.service.voiceinput/startStreaming');
    assert.deepEqual(subs[0].payload, { deviceType: 'remote', subscribe: true });
    assert.ok(subs[0].started);
    assert.strictEqual(runs[0].opts.sampleRate, 16000);
    subs[0].handlers.message({ returnValue: true, subscribed: true, socketPath: '/tmp/voiceinput_remote1.soc' });
    subs[0].handlers.message({ returnValue: true, id: 'remote1', state: 'voice start' });
    assert.strictEqual(sockets[0].path, '/tmp/voiceinput_remote1.soc');
    for (var i = 0; i < 10; i++) sockets[0].emit('data', pcm(1600, 5000));
    assert.strictEqual(runs[0].audio.length, 10, 'the audio goes to Home Assistant as it comes');
    settle(function () {
      assert.ok(states.some(function (s) { return s.state === 'listening' && s.level > 0.5; }), 'the voice\'s level reaches the card');
      haVoice.release(2, function () {
        assert.strictEqual(runs[0].ended, false, 'another press\'s release changes nothing');
        haVoice.release(1, function () {
          assert.ok(runs[0].ended, 'the release ends the speech');
          assert.ok(subs[0].stopped && sockets[0].destroyed, 'and the microphone');
          assert.ok(lunaCalls.some(function (c) { return c.uri === 'com.webos.service.voiceinput/stopStreaming'; }));
          runs[0].onEvent({ type: 'stt-end', data: { stt_output: { text: ' turn on the kitchen light ' } } });
          runs[0].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'Turned on the light' } } } } } });
          settle(function () {
            assert.strictEqual(last().state, 'done');
            assert.strictEqual(last().heard, 'turn on the kitchen light');
            assert.strictEqual(last().reply, 'Turned on the light');
            assert.ok(states.some(function (s) { return s.state === 'thinking'; }), 'thinking between');
            assert.ok(states.every(function (s) { return s.session === states[0].session; }), 'all one session');
            console.log('  ✓ a press listens, the release ends it, and what was heard and the answer reach the card');
            done();
          });
        });
      });
    });
    });
  });
});

step(function (done) {
  haVoice.press(5, function () { settle(function () {
    subs[0].handlers.message({ returnValue: true, socketPath: '/tmp/s' });
    sockets[0].emit('data', pcm(800, 3000));
    haVoice.release(5, function () {
      settle(function () {
        assert.strictEqual(last().state, 'error', 'a tap sends nothing');
        assert.ok(runs[0].stopped && !runs[0].ended);
        assert.ok(/hold/i.test(last().reply), 'and says to hold the button');
        console.log('  ✓ a tap says to hold the button, and sends nothing');
        done();
      });
    });
  }); });
});

step(function (done) {
  haVoice.press(7, function () { settle(function () {
    subs[0].handlers.message({ returnValue: true, socketPath: '/tmp/s' });
    for (var i = 0; i < 8; i++) sockets[0].emit('data', pcm(1600, 3000));
    subs[0].handlers.message({ returnValue: true, id: 'remote1', reason: 'timeout occurs', state: 'voice stop' });
    assert.ok(runs[0].ended, 'LG\'s own stop ends the speech, key still down');
    runs[0].onEvent({ type: 'error', data: { code: 'stt-no-text-recognized', message: 'No text recognized' } });
    settle(function () {
      assert.strictEqual(last().state, 'error');
      assert.ok(/nothing/i.test(last().reply), 'nothing heard says so plainly');
      console.log('  ✓ LG\'s own stop ends the speech, and nothing heard says so');
      done();
    });
  }); });
});

step(function (done) {
  haVoice.press(9, function () { settle(function () {
    subs[0].handlers.message({ returnValue: false, errorCode: '2000', errorText: 'fail to find voice device', subscribed: true });
    assert.ok(subs[0].stopped, 'a refused stream is let go');
    setTimeout(function () {
      assert.strictEqual(subs.length, 2, 'and asked for again while the remote\'s link comes up');
      subs[1].handlers.message({ returnValue: true, subscribed: true, socketPath: '/tmp/s' });
      assert.strictEqual(sockets.length, 1);
      assert.ok(states.every(function (st) { return st.state === 'listening'; }), 'no error meanwhile');
      console.log('  \u2713 a microphone not yet there is asked for again, and answers');
      done();
    }, 80);
  }); });
});

step(function (done) {
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, micWaitMs: 100, micRetryMs: 30 });
  haVoice.press(11, function () {
    (function refuse() {
      var sub = subs[subs.length - 1];
      if (!sub) return setTimeout(refuse, 20);
      if (!sub.answered) { sub.answered = true; sub.handlers.message({ returnValue: false, errorCode: '2000', errorText: 'fail to find voice device' }); }
      if (last().state !== 'error') setTimeout(refuse, 10);
    })();
    setTimeout(function () {
      assert.strictEqual(last().state, 'error');
      assert.ok(/microphone/i.test(last().reply), 'a microphone that never answers says so');
      assert.ok(subs.length >= 2 && subs.length <= 6, 'after a few tries');
      assert.ok(runs[0].stopped);
      console.log('  \u2713 a microphone that never answers shows as an error');
      done();
    }, 400);
  });
});

// The Voice switch: on sets the microphone button and remembers what it did,
// off puts that back and clears any other key set to it; the pipeline must be
// one Home Assistant lists, and is used for the next press.
step(function (done) {
  var map = { voice: 'action:haBar' }, sets = [];
  var keys = {
    HA_VOICE: 'action:haVoice',
    keyAction: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : undefined; },
    haVoiceKeys: function () { return Object.keys(map).filter(function (k) { return map[k] === 'action:haVoice'; }); },
    setRemoteKey: function (k, action, id, cb) {
      sets.push([k, action, id]);
      if (action === 'lg') delete map[k];
      else if (action === 'nothing') map[k] = '';
      else map[k] = id;
      cb({ ok: true });
    }
  };
  ha.assistPipelines = function (cb) { cb('', { pipelines: [{ id: 'p1', name: 'Home', language: 'en' }, { id: 'p2', name: 'Local', language: 'en' }], preferred: 'p1' }); };
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, remoteKeys: keys, stateDir: dir });
  keys.haVoiceKeyable = function () { return false; };
  assert.strictEqual(haVoice.supported(), false, 'hidden where no key filter can hold the button (webOS 11)');
  assert.strictEqual(haVoice.available(), false);
  keys.haVoiceKeyable = function () { return true; };
  haVoice.status(function (st) {
    assert.ok(st.supported && st.configured && !st.on);
    assert.strictEqual(st.pipelines.length, 2);
    assert.strictEqual(st.preferred, 'p1');
    haVoice.setOn(true, function (r) {
      assert.ok(r.ok);
      assert.strictEqual(map.voice, 'action:haVoice', 'the microphone button is set');
      map.red = 'action:haVoice';
      haVoice.status(function (st2) {
        assert.ok(st2.on && st2.micKey);
        assert.deepEqual(st2.keys.sort(), ['red', 'voice']);
        haVoice.setPipeline('nope', function (bad) {
          assert.strictEqual(bad.ok, false, 'a pipeline Home Assistant does not list is refused');
          haVoice.setPipeline('p2', function (ok) {
            assert.ok(ok.ok);
            haVoice.press(21, function () {
              assert.strictEqual(runs[runs.length - 1].opts.pipeline, 'p2', 'the chosen pipeline is used');
              haVoice._stop();
              haVoice.setOn(false, function (off) {
                assert.ok(off.ok);
                assert.strictEqual(map.voice, 'action:haBar', 'off puts back what the button did');
                assert.ok(!('red' in map), 'and another key set to it goes back to LG\'s own');
                haVoice.status(function (st3) {
                  assert.ok(!st3.on);
                  assert.strictEqual(st3.pipeline, 'p2', 'the pipeline stays chosen');
                  delete ha.assistPipelines;
                  fs.unlinkSync(path.join(dir, 'havoice.json'));
                  console.log('  \u2713 the Voice switch sets the microphone button and puts it back, and the chosen pipeline is used');
                  done();
                });
              });
            });
          });
        });
      });
    });
  });
});

// webOS 11: the microphone button from the input device, the remote by its id, the card for the overlay.
step(function (done) {
  var watched = [], opened = 0;
  var devices = { returnValue: true, devices: [{ deviceType: 'mobile', id: 'mobile1' }, { deviceType: 'remote', id: 'remote1', deviceName: 'LGE MR26GC' }] };
  function nativeLuna(uri, params, cb) {
    lunaCalls.push({ uri: uri, params: params });
    setTimeout(function () { cb(uri === 'com.webos.service.voiceinput/getDevices' ? devices : { returnValue: true }); }, 0);
  }
  haVoice.init({ luna: nativeLuna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, micRetryMs: 30, stateDir: dir,
    remoteKeys: { haVoiceKeyable: function () { return false; } },
    native: function () { return true; },
    watchMic: function (on) { watched.push(on); },
    openCard: function () { opened++; } });
  assert.strictEqual(haVoice.supported(), true, 'offered without a key filter');
  haVoice.micKey(true);
  assert.strictEqual(runs.length, 0, 'a press does nothing while the switch is off');
  haVoice.setOn(true, function (r) {
    assert.ok(r.ok);
    assert.deepEqual(watched, [true], 'the button is read once it is on');
    haVoice.status(function (st) {
      assert.strictEqual(st.on, true);
      assert.deepEqual(st.keys, ['voice']);
      assert.strictEqual(st.micOnly, true);
      haVoice.micKey(true);
      haVoice.micKey(true);
      settle(function () {
        assert.strictEqual(runs.length, 1, 'one press, though the key was reported down twice');
        assert.strictEqual(opened, 1, 'the card is opened');
        assert.strictEqual(lunaCalls.filter(function (c) { return /setConfigs$/.test(c.uri); }).length, 0, 'nothing is written for a filter');
        assert.strictEqual(haVoice.card().state, 'listening');
        assert.ok(haVoice.card().labels.listening, 'with its words');
        assert.deepEqual(subs[0].payload, { id: 'remote1', subscribe: true }, 'the remote by its id');
        assert.ok(lunaCalls.some(function (c) { return /stopStreaming$/.test(c.uri) && c.params.id === 'remote1'; }));
        subs[0].handlers.message({ returnValue: true, subscribed: true, socketPath: '/tmp/voiceinput_remote1.soc' });
        for (var i = 0; i < 10; i++) sockets[0].emit('data', pcm(1600, 5000));
        settle(function () {
          assert.ok(haVoice.card().level > 0.5, 'the level reaches the card');
          haVoice.micKey(false);
          assert.ok(runs[0].ended, 'the release ends the speech');
          haVoice.micKey(false);
          runs[0].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'Done it' } } } } } });
          assert.strictEqual(haVoice.card().state, 'done');
          assert.strictEqual(haVoice.card().reply, 'Done it');
          haVoice.setOn(false, function (r2) {
            assert.ok(r2.ok);
            assert.deepEqual(watched, [true, false]);
            haVoice.micKey(true);
            assert.strictEqual(runs.length, 1, 'off, a press does nothing');
            fs.unlinkSync(path.join(dir, 'havoice.json'));
            console.log('  ✓ webOS 11: the microphone button listens, the remote is asked for by its id, and the card is kept for the overlay');
            done();
          });
        });
      });
    });
  });
});

next();
