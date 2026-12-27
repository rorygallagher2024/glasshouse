/**
 * test/test-cecvolume.js - an external speaker's volume from LG's CEC message
 * log: which lines are a <Report Audio Status> to the TV, only what is written
 * after the start is read, and a rotated log is read from its start
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var cecVolume = require('../server/lib/cecvolume');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-cecvolume.js ...');

var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'cecvolume-')) : os.tmpdir();
var log = path.join(dir, 'cecmessages');

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
function next() {
  var s = steps.shift();
  if (!s) {
    cecVolume.stop();
    try { fs.unlinkSync(log); fs.unlinkSync(log + '.1'); } catch (e) {}
    console.log('test-cecvolume.js passed');
    return process.exit(0);
  }
  s.fn(function () { console.log('  ✓ ' + s.name); next(); });
}
// Until the module has handed on n levels; a read each poll stands in for a watch that may be slow to fire.
function until(got, n, cb) {
  waitFor(function () { cecVolume.read(); return got.length >= n; }, cb, n + ' levels handed on', 1000);
}

step('a received <Report Audio Status> to the TV gives the level and mute; anything else is not one', function (done) {
  assert.deepEqual(cecVolume.parseLine('2026-12-05T10:38:34.393691Z [CECMSG] TM403901 RX507A1B'), { level: 27, muted: false });
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A9C'), { level: 28, muted: true }, 'the top bit is mute');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 rx5f7a64'), { level: 100, muted: false }, 'to all, in any case');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM14005516 TX0F8700E091'), null, 'what the TV sends');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 TX057A1B'), null, 'a report the TV sends');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX5B7A1B'), null, 'a report to another device');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX507D01'), null, 'another opcode');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A7F'), null, '0x7F is an unknown level, sent by some receivers while starting');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX507AFF'), null, 'muted and unknown');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A65'), null, '101 to 126 are reserved');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 RX507A00'), { level: 0, muted: false });
  assert.deepEqual(cecVolume.parseLine('2026-12-05T20:30:40.133280Z [CECMSG] TM178906 TX054441'), { step: 1 }, 'the TV sends Volume Up');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 TX054442'), { step: -1 }, 'and Volume Down');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 TX054443'), { mute: true }, 'Mute is not a step');
  assert.deepEqual(cecVolume.parseLine('[CECMSG] TM1 TX0545'), { release: true }, 'nor the release');
  assert.strictEqual(cecVolume.parseLine('[CECMSG] TM1 TX0B4441'), null, 'nor a key sent to another device');
  assert.strictEqual(cecVolume.parseLine('[INFO] [DisplayAudio:852] Flag(0x1 / F:0x2F)'), null);
  done();
});

step('only what is written after the start is read, a line at a time, even split across writes', function (done) {
  fs.writeFileSync(log, '[CECMSG] TM1 RX507A10\n');
  var got = [];
  assert.strictEqual(cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push(r.level); } }), true);
  fs.appendFileSync(log, '[CECMSG] TM2 RX507A11\n[CECMSG] TM3 TX0F8700E091\n[CECMSG] TM4 RX5');
  until(got, 1, function () {
    fs.appendFileSync(log, '07A12\n');
    until(got, 2, function () {
      assert.deepEqual(got, [17, 18], 'not the 16 there before the start');
      done();
    });
  });
});

step('a held key\'s steps move the level between reports, only from a reported one, and a report corrects it', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 20, onLevel: function (r) { got.push(r.level); } });
  fs.appendFileSync(log, '[CECMSG] TM1 TX054441\n[CECMSG] TM2 RX507A15\n[CECMSG] TM3 TX054441\n[CECMSG] TM4 TX0545\n' +
    '[CECMSG] TM5 TX054441\n[CECMSG] TM6 TX054441\n[CECMSG] TM7 RX507A17\n[CECMSG] TM8 TX054442\n');
  until(got, 3, function () {
    assert.deepEqual(got, [21, 23, 22], 'no step before a level is known; the keys answered by the 23 are not shown ahead of it; the last key shown once no report came');
    done();
  });
});

// Writes one span: n keys up (or down, n < 0), then a report of level where one is given.
function span(n, level) {
  var text = '';
  for (var i = 0; i < Math.abs(n); i++) text += '[CECMSG] TM1 TX05444' + (n > 0 ? '1' : '2') + '\n';
  if (level !== undefined) text += '[CECMSG] TM2 RX507A' + (level < 16 ? '0' : '') + level.toString(16).toUpperCase() + '\n';
  return text;
}

step('one press is not shown before the receiver\'s own report, which comes at once', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  // The wait for the report is long beside the 40 ms it takes to come, so a
  // slow runner (Node 0.10 in CI) noticing it late does not run it out.
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 600, onLevel: function (r) { got.push(r.level); } });
  fs.appendFileSync(log, span(0, 40));
  until(got, 1, function () {
    fs.appendFileSync(log, span(1));
    setTimeout(function () {
      cecVolume.read();
      assert.deepEqual(got, [40], 'not 41 while the report is awaited');
      fs.appendFileSync(log, span(0, 40));
      until(got, 2, function () {
        // Past the wait, where a 41 would have come.
        setTimeout(function () {
          assert.deepEqual(got, [40, 40], 'a half step reported as 40 shows as 40, with no 41 between');
          done();
        }, 650);
      });
    }, 40);
  });
});

step('a receiver that moves half a level for each key, as a Denon does, is stepped by half', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 20, onLevel: function (r) { got.push(r.level); } });
  // Single presses reported as no move or one, and pairs as one.
  fs.appendFileSync(log, span(0, 40) + span(1, 40) + span(1, 41) + span(2, 42) + span(2, 43));
  until(got, 5, function () {
    assert.strictEqual(cecVolume.stepSize(), 0.5, 'learned from 6 keys moving it 3');
    // Held with no report: 3 keys are 1.5 levels, shown as 44, not 46.
    fs.appendFileSync(log, span(3));
    until(got, 6, function () {
      assert.strictEqual(got[5], 44);
      fs.appendFileSync(log, span(0, 44) + span(-3));
      until(got, 8, function () {
        assert.strictEqual(got[7], 43, 'down from 44 by 1.5 shows 43, not past it');
        done();
      });
    });
  });
});

step('a receiver that moves a level for each key keeps a step of 1, though a held key\'s reports come late', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 20, onLevel: function (r) { got.push(r.level); } });
  // 3 keys reported as 2 while the third is answered, then 3 more as 4.
  fs.appendFileSync(log, span(0, 20) + span(3, 22));
  until(got, 2, function () {
    assert.strictEqual(cecVolume.stepSize(), 1, 'nothing taken from 3 keys');
    fs.appendFileSync(log, span(3, 26) + span(4));
    until(got, 4, function () {
      assert.strictEqual(cecVolume.stepSize(), 1, '6 keys moving it 6');
      assert.strictEqual(got[3], 30, 'and 4 keys shown as 4 levels');
      done();
    });
  });
});

step('once the step is learned, a key is shown at once where asked, by that step', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  // A wait no test would sit through: a level that arrives was shown without it.
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 60000, learnedWaitMs: 0, onLevel: function (r) { got.push(r.level); } });
  // A Sonos Beam moves two for each key and reports each.
  fs.appendFileSync(log, span(0, 10) + span(1, 12) + span(1, 14) + span(1, 16) + span(1, 18));
  until(got, 5, function () {
    assert.deepEqual(got, [10, 12, 14, 16, 18], 'nothing ahead of the reports while it learns');
    assert.strictEqual(cecVolume.stepSize(), 2);
    fs.appendFileSync(log, span(1) + span(-2));
    until(got, 8, function () {
      assert.deepEqual(got.slice(5), [20, 18, 16], 'each key at once, two at a time');
      done();
    });
  });
});

step('shown at once, a held key\'s late reports do not take the bar back, and the last report settles it', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 60000, learnedWaitMs: 0, onLevel: function (r) { got.push(r.level); } });
  fs.appendFileSync(log, span(0, 10) + span(1, 12) + span(1, 14) + span(1, 16) + span(1, 18));
  until(got, 5, function () {
    // Held: three keys out, then the reports of the first two, another key, and the reports of the rest.
    fs.appendFileSync(log, span(3) + span(0, 20) + span(0, 22) + span(1) + span(0, 24) + span(0, 26));
    until(got, 10, function () {
      assert.deepEqual(got.slice(5), [20, 22, 24, 26, 26], 'up only, the 20, 22 and 24 held back');
      // One key too many shown: the receiver stopped at 30, which settles it.
      fs.appendFileSync(log, span(3) + span(0, 28) + span(0, 30));
      until(got, 14, function () {
        assert.deepEqual(got.slice(10), [28, 30, 32, 30], 'the 28 and 30 held, then 30 once the keys stop');
        done();
      });
    });
  });
});

step('a key waiting for a report is dropped at the stop', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 150, onLevel: function (r) { got.push(r.level); } });
  fs.appendFileSync(log, span(0, 30));
  until(got, 1, function () {
    fs.appendFileSync(log, span(1));
    cecVolume.read();
    setTimeout(function () {
      cecVolume.stop();
      setTimeout(function () {
        assert.deepEqual(got, [30]);
        done();
      }, 200);
    }, 10);
  });
});

// As a Sonos Arc on a G3 (webOS 11.2): the level reported as the TV starts, and most presses of Mute never.
var MUTE = '[CECMSG] TM1 TX0545\n[CECMSG] TM1 TX054443\n[CECMSG] TM1 TX0545\n';

step('the level and the step the log held before the start are known, so the first key is shown with no report', function (done) {
  fs.writeFileSync(log, span(0, 30) + span(-4, 22));
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 60000, learnedWaitMs: 0, onLevel: function (r) { got.push(r); } });
  assert.strictEqual(cecVolume.stepSize(), 2, 'learned from the keys before the start');
  assert.strictEqual(cecVolume.keySeen(), false, 'a key from before the start does not count as seen');
  fs.appendFileSync(log, span(1));
  until(got, 1, function () {
    assert.deepEqual(got, [{ level: 24, muted: false }], 'nothing handed on for what was there');
    done();
  });
});

step('Mute is shown at once with no report, turned over by each press, and corrected by a report', function (done) {
  fs.writeFileSync(log, span(0, 24));
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 60000, onLevel: function (r) { got.push([r.level, r.muted, !!r.muteKey]); } });
  fs.appendFileSync(log, MUTE + MUTE + MUTE + '[CECMSG] TM2 RX507A18\n' + MUTE);
  until(got, 5, function () {
    assert.deepEqual(got, [[24, true, true], [24, false, true], [24, true, true], [24, false, false], [24, true, true]]);
    assert.strictEqual(cecVolume.keySeen(), true);
    done();
  });
});

step('Mute held is one press, and a volume key ends the mute', function (done) {
  fs.writeFileSync(log, span(0, 24));
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, stepWaitMs: 0, onLevel: function (r) { got.push([r.level, r.muted]); } });
  fs.appendFileSync(log, '[CECMSG] TM1 TX054443\n[CECMSG] TM1 TX054443\n[CECMSG] TM1 TX0545\n' + span(-1) + MUTE);
  until(got, 3, function () {
    assert.deepEqual(got, [[24, true], [23, false], [23, true]]);
    done();
  });
});

step('Mute before any level is known shows nothing, and counts once one is', function (done) {
  fs.writeFileSync(log, '');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push([r.level, r.muted]); } });
  fs.appendFileSync(log, MUTE + '[CECMSG] TM2 RX507A98\n' + MUTE);
  until(got, 2, function () {
    assert.deepEqual(got, [[24, true], [24, false]]);
    done();
  });
});

step('a mute the log held before the start is known', function (done) {
  fs.writeFileSync(log, '[CECMSG] TM2 RX507A98\n');
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push([r.level, r.muted]); } });
  fs.appendFileSync(log, MUTE);
  until(got, 1, function () {
    assert.deepEqual(got, [[24, false]]);
    done();
  });
});

step('a rotated log is read from its start, and the old one is let go', function (done) {
  var got = [];
  cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push(r.level); } });
  fs.renameSync(log, log + '.1');
  fs.writeFileSync(log, '[CECMSG] TM5 RX507A1C\n');
  until(got, 1, function () {
    fs.appendFileSync(log + '.1', '[CECMSG] TM6 RX507A63\n');
    fs.appendFileSync(log, '[CECMSG] TM7 RX507A1D\n');
    until(got, 2, function () {
      assert.deepEqual(got, [28, 29], 'the new file from its start, nothing more from the old one');
      done();
    });
  });
});

step('a log cut shorter in place is read from its start, once', function (done) {
  var got = [];
  fs.writeFileSync(log, new Array(200).join('[CECMSG] TM0 TX0F8700E091\n'));
  cecVolume.start({ path: log, pollMs: 20, onLevel: function (r) { got.push(r.level); } });
  fs.writeFileSync(log, '[CECMSG] TM8 RX507A05\n');
  until(got, 1, function () {
    setTimeout(function () {
      cecVolume.read();
      setTimeout(function () {
        assert.deepEqual(got, [5], 'not read again and again');
        done();
      }, 50);
    }, 50);
  });
});

step('a log given by path is followed even before it is there, from its start', function (done) {
  assert.strictEqual(cecVolume.start({ path: path.join(dir, 'missing'), onLevel: function () {} }), true);
  cecVolume.stop();
  done();
});

step('the TV\'s own log, not there yet at the start, is followed from its start once it is', function (done) {
  var saved = cecVolume.LOG_PATHS.slice();
  var late = path.join(dir, 'late');
  cecVolume.LOG_PATHS[0] = late;
  cecVolume.LOG_PATHS[1] = path.join(dir, 'never');
  var got = [];
  assert.strictEqual(cecVolume.start({ pollMs: 20, onLevel: function (r) { got.push(r.level); } }), false, 'no log yet');
  setTimeout(function () {
    fs.writeFileSync(late, '[CECMSG] TM1 RX507A0C\n');
    until(got, 1, function () {
      assert.deepEqual(got, [12]);
      cecVolume.stop();
      cecVolume.LOG_PATHS[0] = saved[0];
      cecVolume.LOG_PATHS[1] = saved[1];
      done();
    });
  }, 60);
});

step('a volume key the TV logs is noted, before any level too, and forgotten at the next start', function (done) {
  var own = path.join(dir, 'keyseen'), got = [];
  fs.writeFileSync(own, '');
  cecVolume.start({ path: own, pollMs: 20, onLevel: function (r) { got.push(cecVolume.keySeen()); } });
  assert.strictEqual(cecVolume.keySeen(), false);
  fs.appendFileSync(own, '[CECMSG] TM1 RX507A0A\n');
  until(got, 1, function () {
    fs.appendFileSync(own, '[CECMSG] TM2 TX054441\n[CECMSG] TM3 RX507A0B\n');
    until(got, 2, function () {
      assert.deepEqual(got, [false, true]);
      cecVolume.start({ path: own, onLevel: function () {} });
      assert.strictEqual(cecVolume.keySeen(), false);
      cecVolume.stop();
      done();
    });
  });
});

step('a level and mute given to go on from are kept over older ones in the log', function (done) {
  var own = path.join(dir, 'from-old'), got = [];
  fs.writeFileSync(own, '[CECMSG] TM1 RX507A28\n');
  cecVolume.start({ path: own, pollMs: 20, learnedWaitMs: 0, from: { level: 11, step: 2, muted: true }, onLevel: function (r) { got.push([r.level, r.muted]); } });
  fs.appendFileSync(own, MUTE + '[CECMSG] TM2 TX054441\n');
  until(got, 2, function () {
    assert.deepEqual(got, [[11, false], [13, false]], 'Mute unmutes at the level given, and a key goes on from it');
    cecVolume.stop();
    done();
  });
});

// A Sonos Beam that stopped answering on the network (webOS 11.2.0): five keys, and one report, sent as the last was pressed.
step('given a level and step to go on from, each key shows, and a report behind the keys does not put it back', function (done) {
  var own = path.join(dir, 'from'), got = [];
  fs.writeFileSync(own, '');
  cecVolume.start({ path: own, pollMs: 20, learnedWaitMs: 0, settleMs: 5, from: { level: 11, step: 2 }, onLevel: function (r) { got.push(r.level); } });
  fs.appendFileSync(own, '[CECMSG] TM1 TX054442\n[CECMSG] TM2 TX0545\n[CECMSG] TM3 TX054442\n[CECMSG] TM4 TX054442\n' +
    '[CECMSG] TM5 TX054442\n[CECMSG] TM6 TX054442\n[CECMSG] TM7 RX507A03\n');
  until(got, 5, function () {
    setTimeout(function () {
      assert.deepEqual(got, [9, 7, 5, 3, 1], 'not back to 3 once the keys have stopped');
      fs.appendFileSync(own, '[CECMSG] TM8 RX507A01\n[CECMSG] TM9 TX054441\n[CECMSG] TM10 RX507A07\n' +
        '[CECMSG] TM11 RX507A87\n[CECMSG] TM12 RX507A07\n');
      until(got, 9, function () {
        assert.deepEqual(got.slice(5), [3, 7, 7, 7], 'a late report of the level shown opens no bar; a key, a change, a mute and its end do');
        cecVolume.stop();
        done();
      });
    }, 40);
  });
});

next();
