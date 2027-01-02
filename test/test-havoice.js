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

// webOS 4: lginput2 instead of LG's voice input, and its voice buffer in a folder of its own.
var mrcuBin = path.join(dir, 'lginput2');
fs.writeFileSync(mrcuBin, '');
var shmDir = path.join(dir, 'shm');
fs.mkdirSync(shmDir);
var shmFile = path.join(shmDir, 'libMRCU-shm-0');

var states, lunaCalls, subs, runs, sockets, configured, answers;
function reset() {
  states = []; lunaCalls = []; subs = []; runs = []; sockets = []; configured = true; answers = {};
}
function luna(uri, params, cb, appId, serviceName) {
  lunaCalls.push({ uri: uri, params: params, appId: appId, serviceName: serviceName });
  if (uri === 'com.webos.service.config/setConfigs') states.push(JSON.parse(JSON.stringify(params.configs[haVoice.VOICE_KEY])));
  var answer = answers[uri] || { returnValue: true };
  setTimeout(function () { cb(answer); }, 0);
}
function Subscription(uri, payload, appId, handlers, serviceName) {
  this.uri = uri; this.payload = payload; this.appId = appId; this.serviceName = serviceName; this.handlers = handlers; this.started = false; this.stopped = false;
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
// A remote with its microphone button set to voice.
var onKey = { haVoiceKeyable: function () { return true; }, haVoiceKeys: function () { return ['voice']; }, keyAction: function () {} };
function init() {
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, remoteKeys: onKey, voiceInputBin: bin, connect: connect, micRetryMs: 30 });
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
    fs.unlinkSync(mrcuBin);
    if (fs.existsSync(shmFile)) fs.unlinkSync(shmFile);
    fs.rmdirSync(shmDir);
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
    haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect,
      remoteKeys: { haVoiceKeyable: function () { return true; }, haVoiceKeys: function () { return []; } } });
    haVoice.press(2, function (off) { assert.strictEqual(off.ok, false, 'nor for an app that asks with no button set to voice'); });
    assert.strictEqual(subs.length, 0, 'the microphone stays closed');
    init();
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
    assert.strictEqual(lunaCalls[stopFirst].serviceName, 'com.webos.lunasend-havoice', 'the stop and start share a service name');
    assert.strictEqual(subs[0].uri, 'com.webos.service.voiceinput/startStreaming');
    assert.deepEqual(subs[0].payload, { deviceType: 'remote', subscribe: true });
    assert.strictEqual(subs[0].serviceName, 'com.webos.lunasend-havoice', 'the stream is owned by that name');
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
          runs[0].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: '[laughs] Turned on [speaks very softly] the light [2] [chuckles]' } } } } } });
          settle(function () {
            assert.strictEqual(last().state, 'done');
            assert.strictEqual(last().heard, 'turn on the kitchen light');
            assert.strictEqual(last().reply, 'Turned on the light [2]', 'without the directions for the voice');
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
  var STOP = 'com.webos.service.voiceinput/stopStreaming';
  function stops() { return lunaCalls.filter(function (c) { return c.uri === STOP; }).length; }
  haVoice.press(3, function () { settle(function () {
    subs[0].handlers.message({ returnValue: true, socketPath: '/tmp/s' });
    answers[STOP] = { returnValue: false, errorCode: '4000' };
    var before = stops();
    haVoice.release(3, function () {
      setTimeout(function () {
        assert.strictEqual(stops() - before, 4, 'a refused stop is tried four times');
        var refused = stops();
        haVoice.press(4, function () { settle(function () {
          haVoice.release(4, function () {
            haVoice.press(5, function () {
              setTimeout(function () {
                // One before each start, and one at the release, not tried again under the new press.
                assert.strictEqual(stops() - refused, 3, 'a new press ends the tries of the one before');
                haVoice.release(5, function () {
                  answers = {};
                  setTimeout(function () {
                    console.log('  \u2713 a refused stop is tried again, until the next press');
                    done();
                  }, 150);
                });
              }, 450);
            });
          });
        }); });
      }, 500);
    });
  }); });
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
    subs[0].handlers.message({ returnValue: true, id: 'remote1', reason: 'silence', state: 'voice stop' });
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

// #2675: a press 9.6 s after the stream opened is given that stream, whose limit passes 0.4 s in.
step(function (done) {
  haVoice.press(8, function () { settle(function () {
    subs[0].handlers.message({ returnValue: true, state: 'voice start', socketPath: '/tmp/s' });
    sockets[0].emit('data', pcm(1600, 3000));
    sockets[0].emit('end');
    subs[0].handlers.message({ returnValue: true, id: 'remote1', reason: 'timeout occurs', state: 'voice stop' });
    settle(function () {
      assert.ok(!runs[0].ended && !runs[0].stopped, 'the speech goes on');
      assert.ok(subs[0].stopped && sockets[0].destroyed, 'the old stream is let go');
      assert.strictEqual(subs.length, 2, 'and another is opened');
      subs[1].handlers.message({ returnValue: true, state: 'voice start', socketPath: '/tmp/s2' });
      for (var i = 0; i < 8; i++) sockets[1].emit('data', pcm(1600, 3000));
      assert.strictEqual(runs[0].audio.length, 9, 'both parts reach the one request');
      assert.ok(states.every(function (st) { return st.state === 'listening'; }), 'no error on the card');
      subs[1].handlers.message({ returnValue: true, id: 'remote1', reason: 'timeout occurs', state: 'voice stop' });
      assert.ok(runs[0].ended, 'a second stop in one press ends the speech');
      setTimeout(function () {
        assert.strictEqual(subs.length, 2, 'and the closed socket changes nothing later');
        console.log('  ✓ a stream that reaches its limit early in a press is opened again');
        done();
      }, 300);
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
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, remoteKeys: onKey, voiceInputBin: bin, connect: connect, micWaitMs: 100, micRetryMs: 30 });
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
  var prepared = 0;
  function nativeLuna(uri, params, cb) {
    lunaCalls.push({ uri: uri, params: params });
    setTimeout(function () { cb(uri === 'com.webos.service.voiceinput/getDevices' ? devices : { returnValue: true }); }, 0);
  }
  var ai, voice;
  haVoice.init({ luna: nativeLuna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, micRetryMs: 30, stateDir: dir,
    remoteKeys: { haVoiceKeyable: function () { return false; }, keyAction: function (k) { return k === 'voice' ? voice : k === 'ai' ? ai : undefined; } },
    native: function () { return true; },
    watchMic: function (on) { watched.push(on); },
    openCard: function () { opened++; },
    prepareCard: function () { prepared++; } });
  assert.strictEqual(haVoice.supported(), true, 'offered without a key filter');
  haVoice.micKey(true);
  assert.strictEqual(runs.length, 0, 'a press does nothing while the switch is off');
  haVoice.setOn(true, function (r) {
    assert.ok(r.ok);
    assert.deepEqual(watched, [true], 'the button is read once it is on');
    assert.strictEqual(prepared, 1, 'and the card made ready before the first press');
    haVoice.status(function (st) {
      assert.strictEqual(st.on, true);
      assert.deepEqual(st.keys, ['voice']);
      assert.strictEqual(st.micOnly, true);
      assert.strictEqual(st.micElsewhere, false);
      voice = 'com.netflix.ninja';
      haVoice.micKey(true);
      haVoice.micKey(false);
      assert.strictEqual(opened, 0, 'the voice button set to open an app does that alone');
      voice = '';
      ai = 'youtube.leanback.v4';
      haVoice.micKey(true);
      haVoice.micKey(false);
      assert.strictEqual(opened, 0, 'the legacy AI button set to open an app does that alone');
      ai = '';
      haVoice.micKey(true);
      haVoice.micKey(true);
      settle(function () {
        assert.strictEqual(runs.length, 1, 'one press, though the key was reported down twice');
        assert.strictEqual(opened, 1, 'the card is opened');
        assert.strictEqual(lunaCalls.filter(function (c) { return /setConfigs$/.test(c.uri); }).length, 0, 'nothing is written for a filter');
        assert.strictEqual(haVoice.cardState().card.state, 'listening');
        assert.ok(haVoice.cardState().labels.listening, 'with its words');
        assert.deepEqual(subs[0].payload, { id: 'remote1', subscribe: true }, 'the remote by its id');
        assert.ok(lunaCalls.some(function (c) { return /stopStreaming$/.test(c.uri) && c.params.id === 'remote1'; }));
        subs[0].handlers.message({ returnValue: true, subscribed: true, socketPath: '/tmp/voiceinput_remote1.soc' });
        for (var i = 0; i < 10; i++) sockets[0].emit('data', pcm(1600, 5000));
        settle(function () {
          assert.ok(haVoice.cardState().card.level > 0.5, 'the level reaches the card');
          haVoice.micKey(false);
          assert.ok(runs[0].ended, 'the release ends the speech');
          haVoice.micKey(false);
          runs[0].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'Done it' } } } } } });
          assert.strictEqual(haVoice.cardState().card.state, 'done');
          assert.strictEqual(haVoice.cardState().card.reply, 'Done it');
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

// webOS 4 (a B8): no voice input, so the microphone comes through lginput2's
// voice buffer. The status subscription, then "alloc" for the buffer's name,
// then sendCommand 0; each "sending" is read from the buffer, the release
// sends sendCommand 1, and "free" is never sent, as the buffer is nlp's too.
function initMrcu(extra) {
  var o = { luna: luna, subscription: Subscription, ha: ha, voiceInputBin: path.join(dir, 'none'), mrcuBin: mrcuBin, shmDir: shmDir, mrcuStartDelayMs: 0, connect: connect, micRetryMs: 30,
    remoteKeys: onKey };
  Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
  haVoice.init(o);
  answers['com.webos.service.mrcu/voice/setSharedMemory'] = { returnValue: true, shm_name: 'libMRCU-shm-0', shm_size: 3072 };
  fs.writeFileSync(shmFile, pcm(1536, 0));
}
function mrcuUris() { return lunaCalls.map(function (c) { return c.uri + ' ' + JSON.stringify(c.params); }).filter(function (u) { return /mrcu/.test(u); }); }

step(function (done) {
  initMrcu();
  assert.strictEqual(haVoice.supported(), true, 'lginput2 is a way to the microphone on webOS 4');
  haVoice.press(31, function (r) {
    assert.ok(r.ok);
    settle(function () {
      assert.strictEqual(subs[0].uri, 'com.webos.service.mrcu/voice/subscribeAudioStatus');
      assert.deepEqual(subs[0].payload, { subscribe: true });
      assert.ok(subs[0].started);
      assert.deepEqual(mrcuUris(), [
        'com.webos.service.mrcu/voice/setSharedMemory {"command":"alloc"}',
        'com.webos.service.mrcu/voice/sendCommand {"command":0}'
      ], 'the buffer is asked for, then the remote told to stream');
      subs[0].handlers.message({ returnValue: true, state: 'start', audioSize: 0 });
      assert.strictEqual(runs[0].audio.length, 0, 'the start carries no audio');
      for (var i = 0; i < 8; i++) {
        fs.writeFileSync(shmFile, pcm(1536, 4000 + i));
        subs[0].handlers.message({ returnValue: true, state: 'sending', audioSize: 3072 });
      }
      assert.strictEqual(runs[0].audio.length, 8, 'each block goes to Home Assistant as it comes');
      assert.strictEqual(runs[0].audio[0].length, 3072);
      assert.strictEqual(runs[0].audio[0].readInt16LE(0), -4000, 'read from the buffer');
      assert.strictEqual(runs[0].audio[7].readInt16LE(2), 4007, 'and copied, not the buffer read into next');
      var card = haVoice.cardState();
      assert.ok(card.ok && card.card && card.card.state === 'listening', 'the card\'s state is there for the bar\'s app (webOS 4)');
      assert.ok(card.labels.listening && card.labels.thinking);
      settle(function () {
        assert.ok(states.some(function (st) { return st.state === 'listening' && st.level > 0.5; }), 'the voice\'s level reaches the card');
        haVoice.release(31, function () {
          assert.ok(runs[0].ended, 'the release ends the speech');
          assert.ok(subs[0].stopped, 'and the status subscription');
          settle(function () {
            var uris = mrcuUris();
            assert.strictEqual(uris[uris.length - 1], 'com.webos.service.mrcu/voice/sendCommand {"command":1}', 'the remote is told to stop');
            assert.ok(!uris.some(function (u) { return /free/.test(u); }), 'the buffer is never freed');
            console.log('  ✓ webOS 4: the remote\'s audio comes from lginput2\'s buffer, and the buffer is left for LG\'s voice search');
            done();
          });
        });
      });
    });
  });
});

step(function (done) {
  initMrcu();
  haVoice.press(33, function () { settle(function () {
    for (var i = 0; i < 8; i++) {
      fs.writeFileSync(shmFile, pcm(1536, 3000));
      subs[0].handlers.message({ returnValue: true, state: 'sending', audioSize: 3072 });
    }
    subs[0].handlers.message({ returnValue: true, state: 'sending', audioSize: 0 });
    assert.ok(runs[0].ended, 'the remote stopping by itself ends the speech, key still down');
    assert.ok(subs[0].stopped);
    console.log('  ✓ webOS 4: the remote\'s own stop ends the speech');
    done();
  }); });
});

step(function (done) {
  initMrcu({ micWaitMs: 100 });
  answers['com.webos.service.mrcu/voice/setSharedMemory'] = { returnValue: true, shm_name: '../../etc/passwd', shm_size: 3072 };
  haVoice.press(35, function () {
    setTimeout(function () {
      assert.strictEqual(last().state, 'error', 'a buffer name that is not lginput2\'s is never opened');
      assert.ok(/microphone/i.test(last().reply));
      assert.ok(runs[0].stopped);
      console.log('  ✓ webOS 4: a buffer that is not lginput2\'s shows as an error');
      done();
    }, 300);
  });
});

// TTS on a Home Assistant media_player + opt-in brief card dismissal.
step(function (done) {
  var serviceCalls = [];
  ha.list = function (cb) {
    cb({ ok: true, entities: [
      { id: 'light.kitchen', name: 'Kitchen' },
      { id: 'media_player.sonos_living', name: 'Living Room Sonos', area: 'Living Room', playMedia: true },
      { id: 'media_player.offline_speaker', name: 'Offline Speaker', playMedia: true, unavailable: true },
      { id: 'media_player.dumb_amp', name: 'Dumb Amp' }
    ] });
  };
  ha.callService = function (domain, service, data, cb) {
    serviceCalls.push({ domain: domain, service: service, data: data });
    cb({ ok: true });
  };
  ha.resolveUrl = function (u) { return /^https?:/.test(u) ? u : 'http://ha.local:8123' + u; };
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, remoteKeys: onKey, stateDir: dir });
  haVoice.setMediaPlayer('light.kitchen', function (bad) {
    assert.strictEqual(bad.ok, false, 'non-media_player entity is rejected');
    haVoice.setMediaPlayer('media_player.sonos_living', function (ok1) {
      assert.ok(ok1.ok);
      haVoice.setBriefCard(true, function (ok2) {
        assert.ok(ok2.ok && ok2.briefCard === true);
        haVoice.status(function (st) {
          assert.strictEqual(st.mediaPlayer, 'media_player.sonos_living');
          assert.strictEqual(st.briefCard, true);
          assert.strictEqual(st.mediaPlayers.length, 1, 'only media_player entities with playMedia are listed');
          assert.strictEqual(st.mediaPlayers[0].id, 'media_player.sonos_living');
          haVoice.press(41, function () {
            assert.strictEqual(runs[0].opts.tts, true, 'assistRun requests tts stage when mediaPlayer is set');
            runs[0].onEvent({ type: 'stt-end', data: { stt_output: { text: 'what time is it' } } });
            runs[0].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'It is 2 PM.' } } } } } });
            settle(function () {
              assert.strictEqual(last().state, 'done');
              assert.strictEqual(last().reply, 'It is 2 PM.');
              assert.strictEqual(last().brief, true, 'card carries brief flag when opted in');
              runs[0].onEvent({ type: 'tts-end', data: { tts_output: { media_id: 'media-source://tts/piper?message=hi', mime_type: 'audio/mpeg' } } });
              assert.strictEqual(serviceCalls.length, 1);
              assert.strictEqual(serviceCalls[0].domain, 'media_player');
              assert.strictEqual(serviceCalls[0].service, 'play_media');
              assert.deepEqual(serviceCalls[0].data, {
                entity_id: 'media_player.sonos_living',
                media_content_id: 'media-source://tts/piper?message=hi',
                media_content_type: 'audio/mpeg',
                announce: true
              });
              // A TTS-stage error after intent-end must not overwrite the written answer on screen.
              haVoice.press(42, function () {
                runs[1].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'Lights off.' } } } } } });
                runs[1].onEvent({ type: 'error', data: { code: 'tts-failed', message: 'No TTS engine' } });
                settle(function () {
                  assert.strictEqual(last().state, 'done', 'written reply stays on screen when TTS fails');
                  assert.strictEqual(last().reply, 'Lights off.');
                  delete ha.list;
                  delete ha.callService;
                  delete ha.resolveUrl;
                  fs.unlinkSync(path.join(dir, 'havoice.json'));
                  console.log('  ✓ TTS plays Assist replies on the chosen media_player with announce and optional brief card');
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

step(function (done) {
  // The TV's own sound: the reply's audio fetched from Home Assistant and played on the TV.
  var played = [], stops = 0, fetched = [], canSpeak = true;
  var speaker = {
    available: function (cb) { setTimeout(function () { cb(canSpeak); }, 0); },
    play: function (buf, cb) { played.push(buf); cb(''); },
    stop: function () { stops++; },
    wants: function () { return 'mp3'; }
  };
  ha.ttsAudio = function (rel, cb) { fetched.push(rel); setTimeout(function () { cb({ ok: true, body: new Buffer('mp3') }); }, 0); };
  ha.callService = function () { throw new Error('no Home Assistant speaker is asked'); };
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, remoteKeys: onKey, stateDir: dir, tvSpeaker: speaker });
  haVoice.status(function (st0) {
    assert.strictEqual(st0.tvSpeaker, true, 'the TV is offered where it can speak');
    haVoice.setMediaPlayer(haVoice.THIS_TV, function (r) {
      assert.ok(r.ok, 'the TV can be chosen');
      haVoice.status(function (st) {
        assert.strictEqual(st.mediaPlayer, haVoice.THIS_TV, 'and is kept');
        haVoice.press(51, function () {
          assert.strictEqual(runs[0].opts.tts, true, 'the pipeline is asked for speech');
          runs[0].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'It is 2 PM.' } } } } } });
          runs[0].onEvent({ type: 'tts-end', data: { tts_output: { media_id: 'media-source://tts/piper?message=hi', url: '/api/tts_proxy/abc.mp3', mime_type: 'audio/mpeg' } } });
          settle(function () {
            assert.deepEqual(fetched, ['/api/tts_proxy/abc.mp3'], 'the audio is fetched by its address');
            assert.strictEqual(played.length, 1, 'and played on the TV');
            var before = stops;
            haVoice.press(52, function () {
              assert.strictEqual(stops, before + 1, 'a new press stops a reply still being spoken');
              runs[1].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'Okay.' } } } } } });
              runs[1].onEvent({ type: 'tts-end', data: { tts_output: { url: '/api/tts_proxy/def.mp3' } } });
              // Asked again before the audio came back: that reply is not spoken over the new question.
              haVoice.press(53, function () {
                settle(function () {
                  assert.strictEqual(played.length, 1, 'a reply fetched after the next press is left unspoken');
                  canSpeak = false;
                  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, remoteKeys: onKey, stateDir: dir, tvSpeaker: speaker });
                  haVoice.status(function (st2) {
                    assert.strictEqual(st2.tvSpeaker, false, 'not offered where the TV cannot speak');
                    delete ha.ttsAudio;
                    delete ha.callService;
                    fs.unlinkSync(path.join(dir, 'havoice.json'));
                    console.log('  \u2713 replies can be spoken on the TV itself, and a new press stops one being spoken');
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
});

step(function (done) {
  // A TV that plays only a WAV (webOS 4): the pipeline stops at the answer, whose words are then made into one.
  reset();
  var played = [], asked = [];
  var speaker = {
    available: function (cb) { cb(true); },
    play: function (buf, cb) { played.push(buf.toString()); cb(''); },
    stop: function () {},
    wants: function () { return 'wav'; }
  };
  function reply(n, words) { runs[n].onEvent({ type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: words } } } } } }); }
  ha.ttsAudio = function () { throw new Error('no MP3 is fetched'); };
  ha.ttsWav = function (text, pipeline, cb) { asked.push([text, pipeline]); setTimeout(function () { cb({ ok: true, body: new Buffer(text) }); }, 0); };
  fs.writeFileSync(path.join(dir, 'havoice.json'), JSON.stringify({ pipeline: 'p2', mediaPlayer: haVoice.THIS_TV }), 'utf8');
  haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, remoteKeys: onKey, stateDir: dir, tvSpeaker: speaker });
  haVoice.press(54, function () {
    assert.strictEqual(runs[0].opts.tts, false, 'no MP3 is made of it as well');
    reply(0, '[laughs] It is 2 PM.');
    settle(function () {
      assert.deepEqual(asked, [['[laughs] It is 2 PM.', 'p2']], 'the words as they are, in the chosen assistant\'s voice');
      assert.strictEqual(last().reply, 'It is 2 PM.');
      assert.deepEqual(played, ['[laughs] It is 2 PM.'], 'and played on the TV');
      haVoice.press(55, function () {
        reply(1, 'Okay.');
        haVoice.press(56, function () {
          settle(function () {
            assert.strictEqual(played.length, 1, 'a reply ready after the next press is left unspoken');
            reply(2, '');
            settle(function () {
              assert.strictEqual(asked.length, 2, 'an answer with no words asks for no speech');
              delete ha.ttsAudio;
              delete ha.ttsWav;
              fs.unlinkSync(path.join(dir, 'havoice.json'));
              console.log('  \u2713 a TV that plays only a WAV has the reply made into one');
              done();
            });
          });
        });
      });
    });
  });
});

step(function (done) {
  // A question asked back is answered in the same conversation, for a while.
  reset();
  fs.writeFileSync(path.join(dir, 'havoice.json'), JSON.stringify({ on: true, pipeline: 'p1' }), 'utf8');
  function start(ms) { haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, remoteKeys: onKey, stateDir: dir, followUpMs: ms }); }
  function answer(run, id) {
    var out = { response: { speech: { plain: { speech: 'Which lamp?' } } } };
    if (id) out.conversation_id = id;
    run.onEvent({ type: 'intent-end', data: { intent_output: out } });
  }
  start(200);
  haVoice.press(51, function () {
    assert.ok(!('conversationId' in runs[0].opts), 'the first request starts a conversation');
    answer(runs[0], 'conv-1');
    haVoice.press(52, function () {
      assert.strictEqual(runs[1].opts.conversationId, 'conv-1', 'a reply soon after goes on with it');
      runs[1].onEvent({ type: 'error', data: { code: 'stt-no-text-recognized' } });
      haVoice.press(53, function () {
        assert.strictEqual(runs[2].opts.conversationId, 'conv-1', 'nothing heard does not lose it');
        haVoice._stop();
        fs.writeFileSync(path.join(dir, 'havoice.json'), JSON.stringify({ on: true, pipeline: 'p2' }), 'utf8');
        haVoice.press(54, function () {
          assert.ok(!('conversationId' in runs[3].opts), 'another assistant starts its own');
          answer(runs[3], 'conv-2');
          setTimeout(function () {
            haVoice.press(55, function () {
              assert.ok(!('conversationId' in runs[4].opts), 'too late to be a reply');
              answer(runs[4]);
              haVoice.press(56, function () {
                assert.ok(!('conversationId' in runs[5].opts), 'an answer that names no conversation');
                haVoice._stop();
                fs.unlinkSync(path.join(dir, 'havoice.json'));
                console.log('  \u2713 a press soon after an answer goes on with the same conversation');
                done();
              });
            });
          }, 260);
        });
      });
    });
  });
});

step(function (done) {
  // A new Home Assistant address is allowed on the TV before voice goes there.
  reset();
  var file = path.join(dir, 'havoice.json');
  var where = 'https://ha.home:8123', questions = [];
  var asker = { busy: function () { return false; }, ask: function (q, cb, o) { questions.push({ q: q, o: o }); cb({ ok: true }); } };
  function boot() {
    haVoice.init({ luna: luna, subscription: Subscription, ha: ha, voiceInputBin: bin, connect: connect, remoteKeys: onKey, stateDir: dir, ask: asker, clearMs: 40 });
    haVoice.start();
  }
  function press(n) { var r = null; haVoice.press(n, function (x) { r = x; }); return r; }
  function saved() { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  ha.address = function () { return where; };
  fs.writeFileSync(file, JSON.stringify({ pipeline: 'p1' }), 'utf8');
  boot();
  assert.strictEqual(saved().address, where, 'the address already set up goes on');
  assert.strictEqual(saved().pipeline, 'p1');
  assert.ok(press(61).ok);
  assert.strictEqual(questions.length, 0, 'with no question');
  haVoice._stop();
  var ran = runs.length;

  where = 'https://user:secret@other.home:8123/x';
  assert.strictEqual(press(62).ok, false);
  assert.strictEqual(runs.length, ran, 'nothing is sent to the new one');
  assert.strictEqual(questions.length, 1);
  var first = questions[0];
  assert.ok(first.o.remoteOnly, 'only the remote can answer');
  assert.strictEqual(first.q.options[first.q.focus].id, 'refuse');
  assert.ok(/^other\.home:8123 /.test(first.q.message), first.q.message);
  assert.strictEqual(press(63).ok, false);
  assert.strictEqual(questions.length, 1, 'one question at a time');
  assert.strictEqual(haVoice.onAskEvent({ id: 'another', event_type: 'answer', choice: 'allow' }), false);
  assert.strictEqual(haVoice.onAskEvent({ id: first.q.id, event_type: 'answer', choice: 'refuse' }), true);
  assert.strictEqual(press(64).ok, false);
  assert.strictEqual(questions.length, 2, 'asked again after a no');
  // Changed again while the question is up: the answer is for the address it named.
  where = 'https://third.home';
  haVoice.onAskEvent({ id: questions[1].q.id, event_type: 'answer', choice: 'allow' });
  assert.strictEqual(press(65).ok, false, 'an answer about another address does not count');
  haVoice.onAskEvent({ id: questions[2].q.id, event_type: 'answer', choice: 'allow' });
  assert.ok(press(66).ok, 'allowed, it goes there');
  haVoice._stop();
  boot();
  assert.ok(press(67).ok, 'also after a restart');
  runs[runs.length - 1].onEvent({ type: 'stt-end', data: { stt_output: { text: 'what I said' } } });
  haVoice._stop();
  console.log('  \u2713 a new Home Assistant address is allowed on the TV first');
  setTimeout(function () {
    assert.strictEqual(haVoice.cardState().card, null, 'what was said does not stay');
    console.log('  \u2713 the last request and answer are cleared');
    delete ha.address;
    fs.unlinkSync(file);
    done();
  }, 120);
});

next();
