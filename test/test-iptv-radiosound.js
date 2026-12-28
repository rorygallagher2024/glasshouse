/**
 * test/test-iptv-radiosound.js - a radio station's sound on Glasshouse Home
 * is connected where the TV leaves it out, and only there
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var sound = require('../server/lib/iptv-radiosound');

console.log('Running test-iptv-radiosound.js ...');

function pipeline(appId, resources, id) {
  return { type: 'media', appId: appId, id: id || '_one', resource: resources.map(function (r) { return { resource: r[0], index: r[1] }; }) };
}
var HOME = 'com.webos.app.home';
var radio = pipeline(HOME, [['ADEC_BANDWIDTH', 4], ['ADEC', 1]]);

assert.deepEqual(sound.radioPipeline([{ type: 'avconnector', appId: HOME, id: 'x', resource: [] }, radio]), { id: '_one', port: 1 });
assert.deepEqual(sound.radioPipeline({ returnValue: true, pipelines: [radio] }), { id: '_one', port: 1 });
assert.deepEqual(sound.radioPipeline([pipeline(HOME, [['ADEC', 0]])]), { id: '_one', port: 0 }, 'the first decoder');
assert.strictEqual(sound.radioPipeline([pipeline(HOME, [['ADEC', 1], ['VDEC', 2]])]), null, 'a channel with a picture is the TV\'s own');
assert.strictEqual(sound.radioPipeline([pipeline('com.tvweb.iptv', [['ADEC', 1]])]), null, 'another app\'s is left alone');
assert.strictEqual(sound.radioPipeline([pipeline(HOME, [])]), null, 'no decoder yet');
assert.strictEqual(sound.radioPipeline(null), null);
console.log('  ✓ only Home\'s own stream with sound and no picture is taken');

// A TV answering from tv; calls holds every connect.
function bus(tv) {
  var calls = [];
  sound.init({
    tryMs: typeof tv.tryMs === 'number' ? tv.tryMs : 20,
    settleMs: typeof tv.settleMs === 'number' ? tv.settleMs : 0,
    luna: function (uri, params, cb) {
      if (/getActivePipelines$/.test(uri)) {
        tv.asked = (tv.asked || 0) + 1;
        return cb(tv.late && tv.asked <= tv.late ? [] : [radio]);
      }
      if (/getStatus$/.test(uri)) {
        tv.statusChecks = (tv.statusChecks || 0) + 1;
        var audio = typeof tv.audio === 'function' ? tv.audio(tv.statusChecks) : (tv.audio || []);
        return cb({ returnValue: true, audio: audio });
      }
      calls.push({ uri: uri, params: params });
      cb(tv.answer || { returnValue: true, connectStatus: true });
    }
  });
  return calls;
}

var calls = bus({});
sound.start();
assert.strictEqual(calls.length, 1);
assert.strictEqual(calls[0].uri, 'com.webos.service.audio/UMI/connect');
assert.strictEqual(calls[0].params.pipelineId, '_one');
assert.strictEqual(calls[0].params.sourcePort, 1);
assert.strictEqual(calls[0].params.sink, 'MAIN');

calls = bus({ audio: [{ source: 'ADEC1', sink: 'MAIN', muted: false }] });
sound.start();
assert.strictEqual(calls.length, 0, 'sound the TV connected is left as it is');
console.log('  ✓ it is connected once, and not where the TV has');

calls = bus({ answer: { returnValue: false, errorText: 'Unknown method "connect" for category "/UMI"' } });
sound.start();
sound.start();
assert.strictEqual(calls.length, 1, 'a TV without the call is not asked again');
console.log('  ✓ a TV without the call is asked once');

// Wait until a condition passes (event-driven polling instead of long fixed sleeps).
function waitFor(check, done) {
  var tries = 0;
  (function poll() {
    if (check()) return done();
    if (++tries > 40) throw new Error('timed out waiting for radiosound');
    setTimeout(poll, 10);
  })();
}

// 1. Waits for the decoder, then stops cleanly when stopped before it arrives.
calls = bus({ late: 1, tryMs: 15, settleMs: 0 });
sound.start();
assert.strictEqual(calls.length, 0);
waitFor(function () { return calls.length === 1; }, function () {
  var stopped = bus({ late: 1, tryMs: 15, settleMs: 0 });
  sound.start();
  sound.stop();
  setTimeout(function () {
    assert.strictEqual(stopped.length, 0, 'nothing once it has stopped');
    console.log('  ✓ it waits for the decoder, and stops with the station');

    // 2. Settle wait lets a TV that connects MAIN itself finish without UMI/connect.
    var selfTv = {
      settleMs: 25,
      audio: function (n) { return n >= 2 ? [{ source: 'ADEC1', sink: 'MAIN', muted: false }] : []; }
    };
    var selfCalls = bus(selfTv);
    sound.start();
    assert.strictEqual(selfCalls.length, 0, 'does not call UMI/connect before settleMs elapses');
    waitFor(function () { return selfTv.statusChecks >= 2; }, function () {
      assert.strictEqual(selfCalls.length, 0, 'no UMI/connect when TV connects during settleMs');

      // 3. Still connects after settleMs when the TV leaves Home unconnected.
      var quietCalls = bus({ settleMs: 25 });
      sound.start();
      assert.strictEqual(quietCalls.length, 0, 'waits settleMs before first UMI/connect');
      waitFor(function () { return quietCalls.length === 1; }, function () {
        assert.strictEqual(quietCalls[0].uri, 'com.webos.service.audio/UMI/connect');

        // 4. Stopping during settleMs cancels UMI/connect.
        var cancelled = bus({ settleMs: 25 });
        sound.start();
        sound.stop();
        setTimeout(function () {
          assert.strictEqual(cancelled.length, 0, 'stop() during settleMs cancels UMI/connect');
          console.log('  ✓ it waits to settle before UMI/connect, skipping if the TV connects or stops');
          console.log('ALL test-iptv-radiosound.js assertions passed!\n');
        }, 50);
      });
    });
  }, 40);
});
