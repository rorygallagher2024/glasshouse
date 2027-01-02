/**
 * test/test-children.js - Child starts come from a timer, and urgent ones go ahead of the launch queue, in turn
 */

require('./fake-clock').install();
var assert = require('assert');
var util = require('../server/lib/util');

/*
 * The gap is measured on the clock reading children.js decided each start by,
 * not a clock read inside the start: the start runs a moment after that
 * reading, and on a loaded runner (every suite runs at once) that moment can
 * stretch for one start and not the next. Date.now() inside the start read
 * 120ms on CI's node 0.12 for a 150ms gap.
 */
var realMonotonicMs = util.monotonicMs;
var lastReading = 0;
util.monotonicMs = function () { return (lastReading = realMonotonicMs()); };
// A start runs from a timer set when it was decided, so it is handed the
// reading then.
var realSetTimeout = setTimeout;
global.setTimeout = function (fn, ms) {
  var decidedAt = lastReading;
  return realSetTimeout(function () { fn(decidedAt); }, ms);
};
var children = require('../server/lib/children');
// Pinned to the gaps of node 0.12 and 8.12, which this checks the order by.
children.setGaps(50, 150);

console.log('Running test-children.js ...');

var order = [];
var startedAt = [];
function start(name) {
  return function (decidedAt) { order.push(name); startedAt.push(decidedAt); };
}

// The first start comes from a timer; the rest wait their gap, urgent ones
// first.
children.launch(start('a'));
children.launch(start('b'));
children.launch(start('c'));
children.launch(start('u1'), true);
children.launch(start('u2'), true);
assert.deepEqual(order, [], 'a start waits for a timer');
console.log('  ✓ a start never runs inside the turn that asked for it');
// One queued after the urgent ones are under way still goes ahead of b and c.
setTimeout(function () { children.launch(start('u3'), true); }, 200);

setTimeout(function () {
  assert.deepEqual(order, ['a', 'u1', 'u2', 'u3', 'b', 'c']);
  for (var i = 1; i < startedAt.length; i++) {
    // 150ms, the start-up gap, less float rounding of the readings.
    assert.ok(startedAt[i] - startedAt[i - 1] >= 149.99,
              'start ' + i + ' came ' + (startedAt[i] - startedAt[i - 1]) + 'ms after the one before');
  }
  console.log('  ✓ urgent starts go first, in the order asked, and keep the gap');
  oneShotChecks(inheritedChecks);
}, 1200);

// #2340: a long-lived child is started through sh, which closes what it inherited.
function inheritedChecks() {
  var same = children.withoutInherited('/bin/echo', ['x']);
  assert.deepEqual(same, { cmd: '/bin/echo', args: ['x'] }, 'unchanged where no palmbus handle was opened');
  var palmbus = require('../server/lib/palmbus');
  var opened = palmbus.opened;
  palmbus.opened = function () { return true; };
  assert.equal(children.withoutInherited('/bin/echo', ['x']).cmd, '/bin/sh', 'through sh once one was, on any Node');
  palmbus.opened = opened;
  assert.deepEqual(children.withoutInherited('/no/such/program', ['x'], 3, true), { cmd: '/no/such/program', args: ['x'] },
    'a missing program is left for spawn to report');
  var run = children.withoutInherited('echo', ['a  b', '$HOME', '"q"'], 3, true);
  assert.equal(run.cmd, '/bin/sh');
  var out = '';
  var child = require('child_process').spawn(run.cmd, run.args);
  child.stdout.on('data', function (d) { out += d; });
  child.on('close', function (code) {
    assert.equal(code, 0);
    assert.equal(out, 'a  b $HOME "q"\n', 'the program gets its arguments as given, found in PATH');
    console.log('  ✓ a long-lived child is started through sh with its arguments unchanged');
    keptPipes();
  });
}

// The pipes a child is given stay open, and what else it holds is closed: a fifth stands in for a socket.
// Needs Linux's /proc, and bash, as the TVs have: dash cannot close 10 and up, so there nothing is closed.
function keptPipes() {
  var fs = require('fs'), path = require('path');
  var lib = path.join(__dirname, '..', 'server', 'lib');
  fs.readdirSync(lib).forEach(function (f) {
    if (!/\.js$/.test(f)) return;
    fs.readFileSync(path.join(lib, f), 'utf8').split('\n').forEach(function (line) {
      if (/spawn\w*\(.*detached: true/.test(line)) assert.ok(/spawn\w*\((run|guarded)\.cmd, /.test(line), f + ' starts a background program without withoutInherited: ' + line.trim());
    });
  });
  console.log('  ✓ every background program in server/lib is started that way');
  if (!fs.existsSync('/proc/self/fd') || !fs.existsSync('/bin/bash')) {
    console.log('  - what a child keeps open is not checked here: no /proc or no bash');
    return finished();
  }
  var run = children.withoutInherited('sh', ['-c', 'for n in 3 4; do [ -e /proc/$$/fd/$n ] && echo "open $n"; done; exit 0'], 4, true);
  var out = '';
  var child = require('child_process').spawn('/bin/bash', run.args, { stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] });
  child.stdout.on('data', function (d) { out += d; });
  child.on('close', function (code) {
    assert.equal(code, 0);
    assert.equal(out, 'open 3\n', 'its own fourth pipe is kept, and nothing above it');
    console.log('  ✓ a child keeps the pipes it was given and nothing else');
    finished();
  });
}

function finished() {
  console.log('ALL test-children.js assertions passed!\n');
  process.exit(0);
}

/*
 * children.execFile: from a timer, once more when the child aborted before
 * running, and only then.
 */
function oneShotChecks(next) {
  var childProcess = require('child_process');
  var real = childProcess.execFile;
  var answers = [], starts = [], inTurn = false, signals = [];
  childProcess.execFile = /** @type {any} */ (function (file, args, opts, cb) {
    assert.ok(!inTurn, 'a program is not started inside the turn that asked for it');
    starts.push(file);
    var a = answers.shift();
    if (a === 'throw') throw new Error('EMFILE');
    if (a) realSetTimeout(function () { cb(a.err || null, a.out || '', ''); }, 0);
    return { kill: function (signal) { signals.push(signal); } };
  });
  function aborted() { return { err: { signal: 'SIGABRT', killed: false } }; }
  function ask(list, cb) {
    answers = list; starts = [];
    inTurn = true;
    var handle = children.execFile('prog', ['a'], { timeout: 5 }, function (err, out) { if (cb) cb(err, out, starts.length); });
    inTurn = false;
    return handle;
  }
  ask([aborted(), { out: 'fine' }], function (err, out, n) {
    assert.ok(!err && out === 'fine' && n === 2, 'an aborted start is tried once more');
    ask([aborted(), aborted()], function (err2, out2, n2) {
      assert.ok(err2 && n2 === 2, 'and only once');
      ask([{ err: { signal: 'SIGTERM', killed: true } }], function (err3, out3, n3) {
        assert.ok(err3 && n3 === 1, 'a program that timed out is not run again');
        ask([{ err: { code: 1 } }], function (err4, out4, n4) {
          assert.ok(err4 && n4 === 1, 'nor one that failed');
          ask(['throw'], function (err5) {
            assert.equal(err5.message, 'EMFILE', 'a start that throws is an error like any other');
            ask([{ out: 'late' }]).kill();
            realSetTimeout(function () {
              assert.equal(starts.length, 0, 'one stopped before its start is never started');
              var h = ask([null]);
              realSetTimeout(function () {
                h.kill('SIGKILL');
                assert.deepEqual(signals, ['SIGKILL'], 'one under way gets the signal');
                childProcess.execFile = real;
                console.log('  \u2713 one-shot programs start from a timer, and once more if they aborted');
                next();
              }, 30);
            }, 30);
          });
        });
      });
    });
  });
}
