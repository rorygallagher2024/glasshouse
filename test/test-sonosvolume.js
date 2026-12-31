/**
 * test/test-sonosvolume.js - a paired Sonos's volume against a simulated
 * soundbar: stepped by one with no press lost, read only after a volume key and
 * only over ARC, until it settles; given up at once where the soundbar does not
 * answer, for the CEC log where there is one, and taken back once it does
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var http = require('http');
var clock = require('./fake-clock');
clock.install();
var sonos = require('../server/lib/sonos');
var networkVolume = require('../server/lib/networkvolume');
var speakerBar = require('../server/lib/speakerbar');

console.log('Running test-sonosvolume.js ...');

var ID = 'uuid:RINCON_AABBCCDDEEFF01400';
var bar;       // the simulated soundbar
var asked;     // the actions it was asked, in order
var pending, mostPending;

http.request = function (options, onResponse) {
  var req = new EventEmitter();
  req.abort = function () {};
  req.end = function (data) {
    var action = (/#(\w+)/.exec(options.headers.SOAPACTION) || [])[1] || 'identity';
    asked.push(action);
    assert.strictEqual(options.host, paired.host);
    if (action !== 'identity') {
      assert.strictEqual(options.path, '/MediaRenderer/RenderingControl/Control');
      assert(/<InstanceID>0<\/InstanceID><Channel>Master<\/Channel>/.test(data));
    }
    if (bar.gone) return;
    pending++;
    mostPending = Math.max(mostPending, pending);
    setTimeout(function () {
      pending--;
      var res = new EventEmitter();
      res.statusCode = bar.status;
      res.setEncoding = function () {};
      onResponse(res);
      res.emit('data', action === 'identity' ? '<root><UDN>' + bar.id + '</UDN><modelName>Sonos Arc</modelName></root>'
        : action === 'GetVolume' ? '<CurrentVolume>' + bar.volume + '</CurrentVolume>'
          : action === 'SetRelativeVolume' ? (function () {
            var adj = Number(/<Adjustment>(-?\d+)<\/Adjustment>/.exec(data)[1]);
            bar.volume = Math.max(0, Math.min(100, bar.volume + adj));
            return '<NewVolume>' + bar.volume + '</NewVolume>';
          })()
          : action === 'SetVolume' ? (function () {
            bar.volume = Number(/<DesiredVolume>(\d+)<\/DesiredVolume>/.exec(data)[1]);
            return '<Response/>';
          })()
          : action === 'SetMute' ? (function () {
            bar.mute = Number(/<DesiredMute>([01])<\/DesiredMute>/.exec(data)[1]);
            return '<Response/>';
          })()
          : '<CurrentMute>' + bar.mute + '</CurrentMute>');
      res.emit('end');
    }, bar.delay);
  };
  return req;
};

var subs = [];
function FakeSub(uri, payload, appId, handlers) {
  this.uri = uri; this.payload = payload; this.handlers = handlers; this.running = false;
  subs.push(this);
}
FakeSub.prototype.start = function () { this.running = true; };
FakeSub.prototype.stop = function () { this.running = false; };

var cec = {
  log: false, following: false, onLevel: null,
  hasLog: function () { return this.log; },
  keySeen: function () { return false; },
  start: function (opts) { this.following = true; this.onLevel = opts.onLevel; this.from = opts.from; },
  stop: function () { this.following = false; }
};

// The Linux CEC monitor (lib/cecdevice.js), where the TV has one.
var monitor = {
  there: false, following: false, onLevel: null,
  available: function () { return this.there; },
  keySeen: function () { return false; },
  start: function (opts) { this.following = true; this.onLevel = opts.onLevel; },
  stop: function () { this.following = false; }
};

var events = { onEvent: null, subscribe: function (target, onEvent) { this.onEvent = onEvent; this.target = target; return { stop: function () { events.onEvent = null; }, reconnect: function () { events.again++; events.paused = false; }, pause: function () { events.paused = true; } }; }, again: 0, paused: false, target: null };
var driver = { volume: sonos.volume, setVolume: sonos.setVolume, setRelativeVolume: sonos.setRelativeVolume, setMute: sonos.setMute,
  subscribe: function (target, onEvent) { return events.subscribe(target, onEvent); }, cecStep: sonos.cecStep };
var address;
var levels, first, muted, lost, on, paired; // first: a level read before any key
function start() {
  bar = { id: ID, volume: 20, mute: 0, delay: 20, gone: false, status: 200 };
  asked = []; pending = 0; mostPending = 0;
  subs = []; levels = []; first = []; muted = []; lost = 0; on = true;
  cec.log = false; cec.following = false;
  monitor.there = false; monitor.following = false;
  paired = { host: '192.168.1.6', id: ID };
  sonos.forget();
  address = '192.168.1.5';
  speakerBar.init({ address: function () { return address; }, cecVolume: cec, device: monitor, networkVolume: networkVolume, subscription: FakeSub, enabled: function () { return on; },
    setLevel: function (l, m, quiet) { (quiet ? first : levels).push(l); }, muted: function (l, sonos) { muted.push(l); assert.strictEqual(sonos, true, 'said to be a Sonos, which LG shows no mute icon for'); }, lost: function () { lost++; } });
  networkVolume.init({ driverFor: function (target) { assert(target && target.host); return driver; }, subscription: FakeSub, target: function () { return paired; } });
  speakerBar.refresh();
}
function output(value) { subs[0].handlers.message({ returnValue: true, settings: { soundOutput: value } }); }
function audio() { return subs[subs.length - 1]; }
function status(changes) {
  var vs = { soundOutput: 'external_arc', volume: 5, muteStatus: false };
  for (var k in changes) vs[k] = changes[k];
  return vs;
}
function audioSays(changes) { audio().handlers.message({ returnValue: true, volumeStatus: status(changes) }); }
function overArc() {
  start();
  output('external_arc');
  audioSays({});
}
// A key the TV tells of, which the soundbar answers a moment later.
function press(by) {
  audioSays({ cause: by > 0 ? 'volumeUp' : 'volumeDown' });
  setTimeout(function () { bar.volume += by; }, 300);
}

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }

step('the soundbar is asked once at the start, and then nothing until a key is pressed, nor followed off ARC', function (next) {
  start();
  assert.strictEqual(subs.length, 1, 'the sound output only');
  output('tv_speaker');
  assert.strictEqual(subs.length, 1);
  output('external_arc');
  assert.strictEqual(audio().uri, 'com.webos.service.audio/master/getVolume');
  assert.deepEqual(audio().payload, { subscribe: true });
  assert.strictEqual(audio().running, true);
  audioSays({});
  setTimeout(function () {
    assert.deepEqual(asked, ['identity', 'GetVolume', 'GetMute'], 'one read');
    assert.deepEqual(first, [20], 'known for the first key');
    assert.deepEqual(levels, [-1], 'and not drawn, since the TV speaker cleared it: the first message is no key');
    output('tv_speaker');
    assert.strictEqual(audio().running, false);
    next();
  }, 60000);
});

step('a key is followed to the level it ends at, and the reads then stop', function (next) {
  overArc();
  press(2);
  setTimeout(function () {
    assert.deepEqual(levels, [20, 22]);
    assert.strictEqual(speakerBar.level(), 22, 'for the dashboards');
    assert.strictEqual(speakerBar.keySeen(), true);
    var n = asked.length;
    assert(n <= 16, n + ' requests for one key');
    setTimeout(function () {
      assert.strictEqual(asked.length, n, 'none while no key is pressed');
      next();
    }, 60000);
  }, 3000);
});

step('a held key is read one at a time, and the last level is reached', function (next) {
  overArc();
  for (var i = 0; i < 20; i++) setTimeout(function () { press(1); }, i * 50);
  setTimeout(function () {
    assert.strictEqual(levels[levels.length - 1], 40);
    assert(mostPending <= 2, 'the level and the mute of one read');
    next();
  }, 5000);
});

step('a key at the end of the scale hands the same level on again', function (next) {
  overArc();
  bar.volume = 100;
  press(0);
  setTimeout(function () {
    press(0);
    setTimeout(function () { assert.deepEqual(levels, [100, 100]); next(); }, 3000);
  }, 3000);
});

step('without a cause a level that moved, or the same message again, is a key; another change is not', function (next) {
  overArc();
  audioSays({ activeStatus: true });
  audioSays({ activeStatus: true, soundOutput: 'external_optical', volume: 9 });
  setTimeout(function () {
    assert.strictEqual(asked.length, 3, 'the read at the start alone');
    assert.deepEqual(levels, []);
    audioSays({ volume: 6 });
    setTimeout(function () {
      assert.deepEqual(levels, [20]);
      audioSays({ volume: 6 });
      setTimeout(function () { assert.deepEqual(levels, [20, 20]); next(); }, 3000);
    }, 3000);
  }, 3000);
  audioSays({ activeStatus: true, volume: 9, soundOutput: 'external_arc' });
});

step('a muted soundbar is handed on as muted, and its level again once it is not', function (next) {
  overArc();
  bar.mute = 1;
  audioSays({ muteStatus: true });
  setTimeout(function () {
    assert.deepEqual(levels, []);
    assert.deepEqual(muted, [20]);
    bar.mute = 0;
    audioSays({ muteStatus: false });
    setTimeout(function () { assert.deepEqual(levels, [20]); next(); }, 3000);
  }, 3000);
});

step('a soundbar that does not answer has its level cleared, and is left alone for a while', function (next) {
  overArc();
  press(1);
  setTimeout(function () {
    bar.gone = true;
    asked = [];
    press(1);
    setTimeout(function () {
      assert.deepEqual(levels, [20, 21, -1], 'LG\'s bar is back');
      assert.strictEqual(lost, 1);
      assert.strictEqual(speakerBar.level(), null, 'not known, rather than the TV\'s count');
      var n = asked.length;
      assert(n <= 2, 'one read');
      bar.gone = false;
      press(1);
      setTimeout(function () {
        assert.strictEqual(asked.length, n, 'not asked again yet');
        setTimeout(function () {
          press(1);
          setTimeout(function () {
            assert.deepEqual(levels.slice(3), [23, 24], 'and followed again after it');
            next();
          }, 3000);
        }, networkVolume.RETRY_MS);
      }, 3000);
    }, networkVolume.ANSWER_MS + 200);
  }, 3000);
});

step('an answer later than the wait is dropped', function (next) {
  overArc();
  bar.delay = networkVolume.ANSWER_MS;
  press(1);
  setTimeout(function () { assert.deepEqual(levels, [-1]); next(); }, 10000);
});

[['another soundbar at the address', function () { bar.id = 'uuid:RINCON_00000000000001400'; }],
  ['an error status', function () { bar.status = 500; }],
  ['a level that is none', function () { bar.volume = 'loud'; }],
  ['a level over 100', function () { bar.volume = 101; }],
  ['no mute state', function () { bar.mute = ''; }]].forEach(function (c) {
  step(c[0] + ' gives no level', function (next) {
    overArc();
    c[1]();
    audioSays({ cause: 'volumeUp' });
    setTimeout(function () { assert.deepEqual(levels, [-1]); assert.strictEqual(lost, 1); next(); }, 3000);
  });
});

step('leaving ARC, or switching off, during a read hands nothing on', function (next) {
  overArc();
  press(1);
  setTimeout(function () {
    output('tv_speaker');
    setTimeout(function () {
      assert.deepEqual(levels, [-1]);
      on = false;
      speakerBar.refresh();
      assert.strictEqual(subs[0].running, false);
      next();
    }, 3000);
  }, 160);
});

step('a paired Sonos takes priority over the CEC log, and falls back to CEC if Sonos fails', function (next) {
  overArc();
  cec.log = true;
  speakerBar.refresh();
  assert.strictEqual(cec.following, false, 'Sonos stays active over CEC log');
  bar.gone = true;
  audioSays({ cause: 'volumeUp' });
  setTimeout(function () {
    assert.strictEqual(cec.following, true, 'falls back to CEC log when Sonos is unreachable');
    cec.onLevel({ level: 33, muted: false });
    assert.deepEqual(levels, [-1, 33]);
    next();
  }, 3000);
});

step('the CEC log goes on from the level the soundbar last confirmed, not from a press it never took', function (next) {
  overArc();
  cec.log = true;
  setTimeout(function () {
    networkVolume.step(1);
    setTimeout(function () {
      bar.gone = true;
      networkVolume.step(1);
      networkVolume.step(1);
      setTimeout(function () {
        assert.strictEqual(cec.following, true);
        assert.deepEqual(cec.from, { level: 21, step: 2, muted: false });
        next();
      }, 3000);
    }, 1000);
  }, 1000);
});

step('direct step coalesces rapid presses into 1-point UPnP writes without jumping', function (next) {
  overArc();
  setTimeout(function () {
    networkVolume.step(1);
    networkVolume.step(1);
    networkVolume.step(1);
    assert.deepEqual(levels, [21, 22, 23], 'optimistic 1-point steps shown immediately');
    setTimeout(function () {
      assert.strictEqual(bar.volume, 23, 'coalesced SetRelativeVolume reached 23');
      assert.deepEqual(levels, [21, 22, 23], 'no jump after writes settle');
      next();
    }, 200);
  }, 100);
});

step('presses faster than the soundbar answers all reach it, and the bar never goes back', function (next) {
  overArc();
  setTimeout(function () {
    var answers = [];
    for (var i = 0; i < 9; i++) networkVolume.step(1, function (r) { answers.push(r.ok); });
    setTimeout(function () {
      assert.strictEqual(bar.volume, 29);
      assert.deepEqual(levels, [21, 22, 23, 24, 25, 26, 27, 28, 29]);
      assert.strictEqual(asked.filter(function (a) { return a === 'SetRelativeVolume'; }).length, 3, 'one, then five, then three');
      assert.strictEqual(answers.length, 9);
      assert(answers.every(Boolean));
      next();
    }, 1000);
  }, 100);
});

step('presses still reach the soundbar while a key of the TV is being read', function (next) {
  overArc();
  setTimeout(function () {
    bar.delay = 100;
    audioSays({ cause: 'volumeMute' });
    for (var i = 0; i < 12; i++) setTimeout(function () { networkVolume.step(1); }, 100 + i * 40);
    setTimeout(function () { assert.strictEqual(bar.volume, 32); assert.strictEqual(speakerBar.level(), 32); next(); }, 5000);
  }, 200);
});

step('a slider dragged sends the last level, one write at a time', function (next) {
  overArc();
  setTimeout(function () {
    [30, 31, 32, 40].forEach(function (l) { networkVolume.setVolume(l); });
    setTimeout(function () {
      assert.strictEqual(bar.volume, 40);
      assert.deepEqual(levels, [30, 31, 32, 40]);
      assert.strictEqual(asked.filter(function (a) { return a === 'SetVolume'; }).length, 2);
      next();
    }, 1000);
  }, 100);
});

step('a press before the level is known waits for the soundbar\'s answer', function (next) {
  start();
  output('external_arc');
  levels = [];
  networkVolume.step(1);
  assert.deepEqual(levels, [], 'no made-up level');
  setTimeout(function () { assert.deepEqual(levels, [21]); next(); }, 500);
});

step('a step of a muted soundbar is heard again', function (next) {
  overArc();
  setTimeout(function () {
    networkVolume.setMute(true);
    assert.deepEqual(muted, [20]);
    networkVolume.step(1);
    assert.deepEqual(levels, [21]);
    setTimeout(function () { assert.strictEqual(bar.mute, 0); assert.strictEqual(bar.volume, 21); next(); }, 500);
  }, 100);
});

step('an event is drawn as it comes, but not the state as it was at the start', function (next) {
  start();
  output('external_arc');
  levels = [];
  events.onEvent({ level: 20, muted: false, initial: true });
  assert.deepEqual(first, [20], 'known for the first key');
  assert.deepEqual(levels, [], 'and not drawn');
  events.onEvent({ level: 25, muted: false, initial: false });
  events.onEvent({ level: -1, muted: true, initial: false });
  assert.deepEqual(levels, [25]);
  assert.deepEqual(muted, [25]);
  networkVolume.step(1);
  events.onEvent({ level: 25, muted: true, initial: false });
  assert.deepEqual(levels, [25, 26], 'one from before a press is left out');
  next();
});

step('a write not answered says so, and the volume comes back from the CEC log once the soundbar answers', function (next) {
  overArc();
  cec.log = true;
  bar.status = 500;
  var ok = null;
  networkVolume.step(1, function (r) { ok = r.ok; });
  setTimeout(function () {
    assert.strictEqual(ok, false);
    assert.strictEqual(speakerBar.networkActive(), false);
    assert.strictEqual(cec.following, true);
    setTimeout(function () {
      cec.onLevel({ level: 33, muted: false });
      setTimeout(function () {
        assert.strictEqual(cec.following, true, 'still not answering, so the keys stay with the TV');
        bar.status = 200;
        setTimeout(function () {
          cec.onLevel({ level: 34, muted: false });
          setTimeout(function () {
            assert.strictEqual(cec.following, false);
            assert.strictEqual(speakerBar.networkActive(), true);
            next();
          }, 500);
        }, networkVolume.RETRY_MS);
      }, 500);
    }, networkVolume.RETRY_MS);
  }, 500);
});

step('without a CEC log the Linux monitor takes over from a soundbar that does not answer, until it does', function (next) {
  start();
  monitor.there = true;
  speakerBar.powerChanged('Active');
  output('external_arc');
  audioSays({});
  setTimeout(function () {
    assert.strictEqual(speakerBar.networkActive(), true, 'the soundbar first, as it can be set directly');
    assert.strictEqual(monitor.following, false);
    bar.gone = true;
    networkVolume.step(1, function (r) { assert.strictEqual(r.ok, false); });
    setTimeout(function () {
      assert.strictEqual(speakerBar.networkActive(), false);
      assert.strictEqual(monitor.following, true);
      monitor.onLevel({ level: 19, muted: false });
      assert.strictEqual(speakerBar.level(), 19);
      bar.gone = false;
      setTimeout(function () {
        monitor.onLevel({ level: 18, muted: false });
        setTimeout(function () {
          assert.strictEqual(speakerBar.networkActive(), true, 'back once it answers');
          assert.strictEqual(monitor.following, false);
          next();
        }, 500);
      }, networkVolume.RETRY_MS);
    }, 5000);
  }, 1000);
});

// Many soundbars take the TV's keys over CEC and report nothing back.
[true, false].forEach(function (linux) {
  step('one that says nothing over CEC is taken back at a volume key, from ' + (linux ? 'the Linux monitor' : 'the CEC log'), function (next) {
    start();
    if (linux) monitor.there = true;
    speakerBar.powerChanged('Active');
    output('external_arc');
    audioSays({});
    setTimeout(function () {
      if (!linux) cec.log = true;
      bar.gone = true;
      networkVolume.step(1);
      setTimeout(function () {
        assert.strictEqual((linux ? monitor : cec).following, true);
        assert.strictEqual(lost, linux ? 1 : 0, 'LG\'s bar is back, with no level to draw');
        audioSays({});
        setTimeout(function () {
          audioSays({ cause: 'volumeUp' });
          setTimeout(function () {
            assert.strictEqual(speakerBar.networkActive(), false, 'still gone');
            bar.gone = false;
            setTimeout(function () {
              audioSays({ cause: 'volumeUp', volume: 7 });
              setTimeout(function () {
                assert.strictEqual(speakerBar.networkActive(), true);
                assert.strictEqual((linux ? monitor : cec).following, false);
                audioSays({}); // the state the TV gives a new subscriber
                setTimeout(function () { assert.strictEqual(speakerBar.level(), 20); next(); }, 500);
              }, 500);
            }, networkVolume.RETRY_MS);
          }, 5000);
        }, networkVolume.RETRY_MS);
      }, 5000);
    }, 1000);
  });
});

[true, false].forEach(function (linux) {
  step('once it can be reached the soundbar is taken back and its level read with no key pressed, from ' + (linux ? 'the Linux monitor' : 'the CEC log'), function (next) {
    var other = linux ? monitor : cec;
    start();
    if (linux) monitor.there = true;
    else cec.log = true;
    bar.gone = true;
    speakerBar.powerChanged('Active');
    output('external_arc');
    networkVolume.step(1);
    setTimeout(function () {
      assert.strictEqual(other.following, true);
      asked = [];
      setTimeout(function () {
        assert(asked.length >= 3 && asked.length <= 8, 'asked less and less often: ' + asked.length);
        speakerBar.powerChanged('Suspend');
        asked = [];
        setTimeout(function () {
          assert.deepEqual(asked, [], 'and not in standby');
          bar.gone = false;
          bar.volume = 34;
          speakerBar.powerChanged('Active');
          setTimeout(function () {
            assert.strictEqual(speakerBar.networkActive(), true);
            assert.strictEqual(other.following, false);
            audioSays({}); // the state the TV gives a new subscriber
            setTimeout(function () {
              assert.strictEqual(speakerBar.level(), 34);
              assert.deepEqual(levels.filter(function (l) { return l >= 0; }), [], 'known, and not drawn');
              next();
            }, 500);
          }, 15000);
        }, 300000);
      }, 240000);
    }, 5000);
  });
});

['the Linux monitor', 'the CEC log', 'no CEC at all'].forEach(function (other) {
  step('the level is read as soon as the TV has its network, with no key pressed and nothing drawn, with ' + other, function (next) {
    start();
    if (other === 'the Linux monitor') monitor.there = true;
    if (other === 'the CEC log') cec.log = true;
    address = '169.254.3.4';
    bar.gone = true;
    speakerBar.powerChanged('Active');
    output('external_arc');
    audioSays({});
    setTimeout(function () {
      assert.strictEqual(speakerBar.level(), null);
      bar.gone = false;
      bar.volume = 42;
      address = '192.168.1.5';
      setTimeout(function () {
        setTimeout(function () {
          assert.strictEqual(speakerBar.networkActive(), true);
          assert.strictEqual(speakerBar.level(), 42);
          assert.deepEqual(levels.filter(function (l) { return l >= 0; }), []);
          asked = [];
          setTimeout(function () { assert.deepEqual(asked, [], 'once'); next(); }, 60000);
        }, 200);
      }, 2300);
    }, 5000);
  });
});

step('a soundbar given up on is asked at once when told that it can be', function (next) {
  overArc();
  setTimeout(function () {
    bar.gone = true;
    networkVolume.step(1);
    setTimeout(function () {
      assert.strictEqual(networkVolume.isQuiet(), true);
      bar.gone = false;
      bar.volume = 33;
      first = [];
      networkVolume.retryNow();
      setTimeout(function () { assert.deepEqual(first, [33]); next(); }, 500);
    }, 5000);
  }, 1000);
});

step('a sign-in renewed after the monitor took over gives the volume back without a key', function (next) {
  start();
  monitor.there = true;
  bar.gone = true;
  speakerBar.powerChanged('Active');
  output('external_arc');
  networkVolume.step(1);
  setTimeout(function () {
    assert.strictEqual(monitor.following, true);
    bar.gone = false;
    speakerBar.retryNetwork();
    setTimeout(function () {
      assert.strictEqual(speakerBar.networkActive(), true);
      assert.strictEqual(monitor.following, false);
      next();
    }, 500);
  }, 5000);
});

step('opposite steps waiting for a write both get an answer without another write', function (next) {
  overArc();
  var finish, sent = [], answers = [];
  driver.setRelativeVolume = function (target, delta, cb) { sent.push(delta); finish = cb; };
  function answer(r) { answers.push(r.ok); }
  networkVolume.step(1, answer);
  networkVolume.step(1, answer);
  networkVolume.step(-1, answer);
  finish(null, {level: 21});
  driver.setRelativeVolume = sonos.setRelativeVolume;
  assert.deepEqual(sent, [1]);
  assert.deepEqual(answers, [true, true, true]);
  next();
});

step('leaving ARC cancels the retry of a failed first write after wake', function (next) {
  overArc();
  networkVolume.woke();
  var finish, sent = 0, answers = [];
  driver.setRelativeVolume = function (target, delta, cb) { sent++; finish = cb; };
  networkVolume.step(1, function (r) { answers.push(r.ok); });
  output('tv_speaker');
  finish('timeout');
  driver.setRelativeVolume = sonos.setRelativeVolume;
  assert.strictEqual(sent, 1);
  assert.deepEqual(answers, [false]);
  next();
});

step('the first press after the TV wakes is sent once more where it is not answered, and later ones are not', function (next) {
  overArc();
  setTimeout(function () {
    networkVolume.woke();
    bar.gone = true;
    asked = [];
    networkVolume.step(1);
    setTimeout(function () { bar.gone = false; }, 1000);
    setTimeout(function () {
      assert.deepEqual(asked.filter(function (a) { return /^Set/.test(a); }), ['SetRelativeVolume', 'SetRelativeVolume']);
      assert.strictEqual(bar.volume, 21);
      assert.strictEqual(speakerBar.networkActive(), true);
      bar.gone = true;
      asked = [];
      networkVolume.step(1);
      setTimeout(function () {
        assert.strictEqual(asked.length, 1);
        assert.strictEqual(speakerBar.networkActive(), false);
        next();
      }, 5000);
    }, 5000);
  }, 1000);
});

step('a level changed while the TV slept is known once it wakes, and is not drawn', function (next) {
  overArc();
  setTimeout(function () {
    bar.volume = 40;
    events.again = 0;
    networkVolume.woke();
    setTimeout(function () {
      assert.strictEqual(speakerBar.level(), 40);
      assert.strictEqual(events.again, 1, 'and the events are subscribed to again');
      assert.deepEqual(levels, []);
      next();
    }, 500);
  }, 100);
});

step('the events are given up in standby, also where followed from then, and taken up as the TV comes on', function (next) {
  events.paused = false;
  overArc();
  speakerBar.powerChanged('Active');
  speakerBar.powerChanged('Screen Saver');
  assert.strictEqual(events.paused, false);
  speakerBar.powerChanged('Active Standby');
  assert.strictEqual(events.paused, true);
  events.paused = false;
  output('tv_speaker');
  output('external_arc');
  assert.strictEqual(events.paused, true, 'ARC back while in standby');
  events.again = 0;
  speakerBar.powerChanged('Active');
  speakerBar.powerChanged('Screen Off');
  assert.strictEqual(events.paused, false);
  assert.strictEqual(events.again, 1);
  next();
});

step('a level told of again after a quiet one is a change', function (next) {
  overArc();
  events.onEvent({ level: 20, muted: false, initial: false });
  events.onEvent({ level: 25, muted: false, initial: true });
  events.onEvent({ level: 20, muted: false, initial: false });
  assert.strictEqual(speakerBar.level(), 20);
  next();
});

step('mutes go one at a time and the last one stands, and one just after waking is sent once more without losing the press', function (next) {
  overArc();
  setTimeout(function () {
    asked = [];
    networkVolume.setMute(true);
    networkVolume.setMute(false);
    networkVolume.setMute(true);
    networkVolume.setMute(false);
    setTimeout(function () {
      assert.deepEqual(asked, ['SetMute', 'SetMute']);
      assert.strictEqual(bar.mute, 0);
      networkVolume.setMute(true);
      setTimeout(function () {
        networkVolume.woke();
        bar.gone = true;
        networkVolume.step(1);
        setTimeout(function () { bar.gone = false; }, 1000);
        setTimeout(function () {
          assert.strictEqual(bar.mute, 0);
          assert.strictEqual(bar.volume, 21);
          assert.strictEqual(speakerBar.networkActive(), true);
          next();
        }, 5000);
      }, 500);
    }, 500);
  }, 100);
});

step('a level set in place of a large step unmutes, and one set by a slider does not', function (next) {
  overArc();
  setTimeout(function () {
    networkVolume.setMute(true);
    networkVolume.setVolume(25);
    setTimeout(function () {
      assert.strictEqual(bar.mute, 1);
      networkVolume.setVolume(35, null, true);
      setTimeout(function () { assert.strictEqual(bar.mute, 0); assert.strictEqual(bar.volume, 35); next(); }, 500);
    }, 500);
  }, 100);
});

step('another soundbar paired in place of one is followed, and nothing of the first is kept', function (next) {
  overArc();
  setTimeout(function () {
    paired = { host: '192.168.1.7', id: 'uuid:RINCON_00000000000001400' };
    bar.id = paired.id;
    bar.volume = 10;
    speakerBar.refresh();
    assert.strictEqual(speakerBar.level(), null, 'not the first one\'s level');
    assert.strictEqual(events.target, paired);
    audioSays({});
    setTimeout(function () {
      assert.strictEqual(speakerBar.level(), 10);
      paired = { host: paired.host, id: paired.id };
      speakerBar.refresh();
      assert.strictEqual(speakerBar.level(), 10, 'the same one saved again goes on');
      events.onEvent({ level: 12, muted: false, initial: false });
      assert.strictEqual(speakerBar.level(), 12);
      next();
    }, 500);
  }, 100);
});

step('what is set in the TV\'s place is told for Home Assistant, only while the soundbar is', function (next) {
  start();
  assert.strictEqual(speakerBar.directVolume(), null, 'not off ARC');
  output('external_arc');
  assert.deepEqual(speakerBar.directVolume(), { level: null, muted: false }, 'no level of the TV\'s until its own is known');
  events.onEvent({ level: 16, muted: false, initial: true });
  assert.deepEqual(speakerBar.directVolume(), { level: 16, muted: false });
  events.onEvent({ level: -1, muted: true, initial: false });
  assert.deepEqual(speakerBar.directVolume(), { level: 16, muted: true });
  cec.log = true;
  bar.gone = true;
  networkVolume.step(1);
  setTimeout(function () {
    assert.strictEqual(speakerBar.directVolume(), null, 'the TV\'s again');
    next();
  }, 3000);
});

step('a Sonos paired while the setting is followed takes over, and removed is let go', function (next) {
  start();
  var kept = paired;
  paired = null;
  speakerBar.refresh();
  assert.strictEqual(cec.following, true);
  output('external_arc');
  paired = kept;
  speakerBar.refresh();
  assert.strictEqual(cec.following, false);
  assert.strictEqual(audio().running, true, 'already over ARC');
  paired = null;
  speakerBar.refresh();
  assert.strictEqual(audio().running, false);
  next();
});

(function run() {
  var s = steps.shift();
  if (!s) { speakerBar.stop(); return console.log('test-sonosvolume.js passed'); }
  s.fn(function () { console.log('  ✓ ' + s.name); run(); });
})();
