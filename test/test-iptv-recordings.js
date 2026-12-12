/*
 * Recordings of IPTV programmes (server/lib/iptv-recordings.js) with
 * the real worker and curl against a local provider: a programme on now
 * recorded to the stick's folder, parts begun at the size limit, a dropped
 * download going on in the same file, refusals, stopping and removing.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var recordings = require('../server/lib/iptv-recordings');

console.log('Running test-iptv-recordings.js ...');

/*
 * The watchdog (tvwebctl) kills a child of the server that still runs node,
 * as one stuck between fork and exec does, unless its command line is one it
 * knows: a worker missing from that list is killed seconds in, as recordings
 * were on a TV. Every node worker the server starts must be in it.
 */
var watch = fs.readFileSync(path.join(__dirname, '../server/tvwebctl'), 'utf8');
var known = /case "\$cmd" in ([^)]*)\) continue/.exec(watch);
assert.ok(known, 'the watchdog\'s list of workers');
var patterns = known[1].split('|').map(function (g) { return new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'); });
fs.readdirSync(path.join(__dirname, '../server/lib')).filter(function (n) { return /worker\.js$/.test(n); }).forEach(function (n) {
  var cmd = 'node --max_old_space_size=16 /var/lib/tvweb/lib/' + n + ' ';
  assert.ok(patterns.some(function (re) { return re.test(cmd); }), n + ' is not in tvwebctl\'s list of workers: the watchdog would kill it');
});
console.log('  ✓ every node worker is one the watchdog leaves alone');

var curl = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (p) { return fs.existsSync(p); })[0];
if (!curl) {
  console.log('  - skipped: needs curl');
  process.exit(0);
}

// node 0.10 and 0.12 have no mkdtempSync.
var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'iptv-rec-')) : path.join(os.tmpdir(), 'iptv-rec-' + process.pid + '-' + Date.now());
if (!fs.mkdtempSync) fs.mkdirSync(dir);
var stick = path.join(dir, 'stick');
fs.mkdirSync(stick);
var file = path.join(dir, 'recordings.json');
var PACKET = require('../server/lib/util').allocBuffer(188);
PACKET[0] = 0x47;
var requests = 0, dropFirst = false;
var provider = http.createServer(function (req, res) {
  requests++;
  res.writeHead(200, { 'Content-Type': 'video/mp2t' });
  var n = 0;
  var t = setInterval(function () {
    for (var i = 0; i < 20; i++) res.write(PACKET);
    // A provider closing the stream part way: the recording asks again.
    if (dropFirst && requests === 1 && ++n === 3) { clearInterval(t); res.socket.destroy(); }
  }, 10);
  req.on('close', function () { clearInterval(t); });
});

var ID = 'pa1b2c3:x101', OTHER = 'pa1b2c3:x102', HLS = 'pa1b2c3:x103';
var free = 4096 * 1024 * 1024, changes = 0;
function setup(extra) {
  var opts = { file: file, client: function () { return curl; }, onChange: function () { changes++; }, statusMs: 60,
    stick: function (cb) { cb(free ? { root: stick, free: free } : null); },
    url: function (id) {
      if (id === HLS) return { url: 'http://127.0.0.1:' + provider.address().port + '/live/3.m3u8', format: 'hls' };
      return id === ID || id === OTHER ? { url: 'http://127.0.0.1:' + provider.address().port + '/live/1.ts', format: 'ts' } : null;
    } };
  for (var k in extra || {}) opts[k] = extra[k];
  recordings.init(opts);
}

function wait(test, cb, ms) {
  var until = Date.now() + (ms || 8000);
  (function poll() {
    if (test()) return cb();
    if (Date.now() > until) throw new Error('timed out waiting');
    setTimeout(poll, 20);
  })();
}
function one(rid) { return recordings.all().filter(function (r) { return r.rid === rid; })[0]; }
function folder() { try { return fs.readdirSync(path.join(stick, recordings.FOLDER)).sort(); } catch (e) { return []; } }

provider.listen(0, '127.0.0.1', function () {
  setup();
  var now = Date.now();
  recordings.add({ id: HLS, start: now, end: now + 60000, title: 'x' }, function (r) {
    assert.equal(r.error, 'format', 'a channel with no MPEG-TS stream is refused');
    recordings.add({ id: 'pa1b2c3:x999', start: now, end: now + 60000, title: 'x' }, function (r0) {
      assert.equal(r0.error, 'channel');
      recordings.add({ id: ID, start: now - 60000, end: now - 1000, title: 'Gone' }, function (r1) {
        assert.equal(r1.error, 'ended');
        free = 0;
        recordings.add({ id: ID, start: now, end: now + 60000, title: 'x' }, function (r2) {
          assert.equal(r2.error, 'no-stick', 'nowhere to write');
          free = 4096 * 1024 * 1024;
          console.log('  ✓ a programme that ended, a channel without MPEG-TS and a TV without a stick are refused');
          recordNow();
        });
      });
    });
  });
});

function recordNow() {
  var now = Date.now();
  dropFirst = true;
  requests = 0;
  recordings.add({ id: ID, start: now - 600000, end: now + 600000, title: 'Leeds v Fulham: "Live" / 1', channel: 'Harbour Sport 1' }, function (r) {
    assert.equal(r.ok, true);
    var rid = r.rid;
    assert.equal(one(rid).state, 'recording', 'one on now starts at once');
    recordings.add({ id: OTHER, start: now + 60000, end: now + 120000, title: 'Other' }, function (clash) {
      assert.equal(clash.error, 'overlap', 'one at a time');
      recordings.add({ id: ID, start: now - 600000, end: now + 600000, title: 'Again' }, function (again) {
        assert.equal(again.error, 'already');
        wait(function () { return requests >= 2 && one(rid).bytes > 188 * 200; }, function () {
          var names = folder();
          assert.equal(names.length, 1);
          assert.ok(/^\d{4}-\d\d-\d\d \d{4} Harbour Sport 1 - Leeds v Fulham Live 1 [0-9a-f]{4}\.ts$/.test(names[0]), 'a name a FAT stick takes: ' + names[0]);
          var f = recordings.filePath(rid, 1);
          assert.equal(f, path.join(stick, recordings.FOLDER, names[0]));
          assert.strictEqual(recordings.filePath(rid, 2), null);
          assert.strictEqual(recordings.filePath('r00000000', 1), null);
          assert.ok(fs.statSync(f).size > 188 * 60, 'the dropped download went on in the same file');
          assert.equal(recordings.stopNow({ rid: rid }).ok, true);
          assert.equal(one(rid).state, 'done', 'stopped by the owner, it is a recording that plays');
          var size = fs.statSync(f).size;
          assert.ok(size > 0);
          assert.equal(one(rid).bytes, size, 'stopped early, its size is what is on the stick, not the last count');
          console.log('  ✓ a programme on now is recorded to the stick at once, through a dropped download, one at a time');
          // A restart keeps the list.
          setup();
          assert.equal(one(rid).state, 'done');
          assert.equal(recordings.remove({ rid: rid }).ok, true);
          wait(function () { return !folder().length; }, function () {
            assert.deepEqual(recordings.all(), []);
            console.log('  ✓ removing one takes its file off the stick');
            parts();
          });
        });
      });
    });
  });
}

function parts() {
  dropFirst = false;
  setup({ partBytes: 188 * 300 });
  var now = Date.now();
  recordings.add({ id: ID, start: now, end: now + 600000, title: 'Long', channel: 'Ch' }, function (r) {
    var rid = r.rid;
    wait(function () { return one(rid).parts >= 2 && folder().length >= 2; }, function () {
      assert.ok(folder().some(function (n) { return /\.part2\.ts$/.test(n); }), 'a second file at the size limit');
      assert.ok(recordings.filePath(rid, 2));
      // The server stopping cuts it: what is written stays.
      recordings.stop();
      assert.equal(one(rid).state, 'cut');
      setup();
      assert.equal(one(rid).state, 'cut');
      recordings.remove({ rid: rid });
      scheduled();
    });
  });
}

function scheduled() {
  var t = Date.now();
  setup({ nowMs: function () { return t; } });
  recordings.add({ id: ID, start: t + 3600000, end: t + 7200000, title: 'Later' }, function (r) {
    assert.equal(one(r.rid).state, 'scheduled');
    recordings.check();
    assert.equal(one(r.rid).state, 'scheduled', 'not before its time');
    t += 3600000 - recordings.LEAD_MS;
    recordings.check();
    assert.equal(one(r.rid).state, 'recording', 'half a minute before the start');
    recordings.stop();
    setup({ nowMs: function () { return t; } });
    recordings.add({ id: OTHER, start: t + 60000, end: t + 120000, title: 'Missed' }, function (m) {
      t += 3600000;
      recordings.check();
      assert.equal(one(m.rid).state, 'failed');
      assert.equal(one(m.rid).error, 'missed', 'its time gone by with the TV off');
      console.log('  ✓ parts at the size limit, a cut kept, one to come started half a minute early, a missed one marked');
      recordings.all().forEach(function (x) { recordings.remove({ rid: x.rid }); });
      margins();
    });
  });
}

// The owner's margins: minutes before the start and past the end, within their limits.
function margins() {
  var t = Date.now();
  setup({ nowMs: function () { return t; } });
  recordings.setMargins(5, 20);
  recordings.add({ id: ID, start: t + 3600000, end: t + 7200000, title: 'Early' }, function (r) {
    t += 3600000 - 5 * 60000 - 1000;
    recordings.check();
    assert.equal(one(r.rid).state, 'scheduled', 'not before its lead');
    t += 1000;
    recordings.check();
    assert.equal(one(r.rid).state, 'recording', 'five minutes before the start');
    recordings.stop();
    setup({ nowMs: function () { return t; } });
    recordings.setMargins(5, 20);
    // Twenty minutes past an end, and the next one's five minutes before its start, are both taken.
    recordings.add({ id: ID, start: t + 3600000, end: t + 7200000, title: 'First' }, function (a) {
      assert.equal(a.ok, true);
      recordings.add({ id: OTHER, start: t + 7200000 + 24 * 60000, end: t + 9000000, title: 'Too soon' }, function (b) {
        assert.equal(b.error, 'overlap');
        recordings.add({ id: OTHER, start: t + 7200000 + 25 * 60000, end: t + 9000000, title: 'After the tail and its lead' }, function (c) {
          assert.equal(c.ok, true);
          recordings.setMargins(99, 999);
          recordings.add({ id: ID, start: t + 20000000, end: t + 20600000, title: 'Capped' }, function (d) {
            t += 20000000 - recordings.LEAD_MAX_MIN * 60000;
            recordings.check();
            assert.equal(one(d.rid).state, 'recording', 'the lead is fifteen minutes at most');
            recordings.stop();
            console.log('  ✓ the owner\'s margins: a recording starts its lead early, the tail and the next one\'s lead keep it off, both within limits');
            recordings.all().forEach(function (x) { recordings.remove({ rid: x.rid }); });
            series();
          });
        });
      });
    });
  });
}

// A series: a channel and a title, its episodes added by lib/iptv with its sid.
function series() {
  var t = Date.now();
  var seriesFile = path.join(dir, 'record-series.json');
  setup({ nowMs: function () { return t; }, seriesFile: seriesFile });
  assert.equal(recordings.setSeries({ id: 'nope', title: 'X' }).error, 'series');
  assert.equal(recordings.setSeries({ id: ID, title: '   ' }).error, 'series');
  var made = recordings.setSeries({ id: ID, title: 'Harbour Nights', channel: 'Harbour One' });
  assert.equal(made.ok, true);
  assert.ok(/^s[0-9a-f]{8}$/.test(made.sid));
  assert.equal(recordings.setSeries({ id: ID, title: ' harbour   NIGHTS' }).sid, made.sid, 'the same title, case and spacing aside, is the same series');
  assert.deepEqual(recordings.allSeries(), [{ sid: made.sid, id: ID, channel: 'Harbour One', title: 'Harbour Nights' }]);
  assert.equal(recordings.sameTitle('Harbour Nights', ' HARBOUR   nights '), true);
  assert.equal(recordings.sameTitle('Harbour Nights', 'Harbour Night'), false);
  assert.equal(recordings.sameTitle('', ''), false);
  recordings.add({ id: ID, sid: made.sid, start: t + 3600000, end: t + 7200000, title: 'Harbour Nights' }, function (a) {
    recordings.add({ id: ID, sid: made.sid, start: t + 90000000, end: t + 93600000, title: 'Harbour Nights' }, function (b) {
      recordings.add({ id: OTHER, sid: 's00000000', start: t + 180000000, end: t + 183600000, title: 'Other' }, function (c) {
        assert.equal(one(a.rid).series, true);
        assert.equal(one(c.rid).series, undefined, 'a series that is not there names no recording');
        assert.equal(recordings.has(ID, t + 3600000), true);
        assert.equal(recordings.has(ID, t + 3600001), false);
        // One taken off is not added again; the rule's file keeps that over a restart.
        recordings.remove({ rid: a.rid });
        assert.deepEqual(recordings.seriesRules()[0].skip, [t + 3600000]);
        setup({ nowMs: function () { return t; }, seriesFile: seriesFile });
        assert.deepEqual(recordings.seriesRules()[0].skip, [t + 3600000]);
        assert.equal(JSON.stringify(recordings.allSeries()).indexOf('skip'), -1);
        // The series ended: its recording to come goes with it, another's stays.
        var off = recordings.setSeries({ sid: made.sid, on: false });
        assert.deepEqual(off.series, []);
        assert.deepEqual(off.recordings.map(function (x) { return x.title; }), ['Other']);
        assert.equal(recordings.setSeries({ sid: made.sid, on: false }).ok, true, 'ended twice is no error');
        for (var i = 0; i < 20; i++) assert.equal(recordings.setSeries({ id: ID, title: 'Series ' + i }).ok, true);
        assert.equal(recordings.setSeries({ id: ID, title: 'One too many' }).error, 'series-full');
        console.log('  ✓ a series: one for a channel and a title, its episodes marked, one taken off not added again, ended with its recordings to come');
        recordings.all().forEach(function (x) { recordings.remove({ rid: x.rid }); });
        try { fs.unlinkSync(seriesFile); } catch (e) {}
        finished();
      });
    });
  });
}

function finished() {
  provider.close();
  setTimeout(function () {
    try { fs.unlinkSync(file); } catch (e) {}
    console.log('ALL test-iptv-recordings.js assertions passed!\n');
    process.exit(0);
  }, 100);
}
