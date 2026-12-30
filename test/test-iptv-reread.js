/*
 * An M3U link whose channels' addresses stop working: read again as often as
 * the owner chose, and when a channel would not play, with the lineup's
 * channel playing from its new address each time.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var iptv = require('../server/lib/iptv');

console.log('Running test-iptv-reread.js ...');

var CURL = ['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl'].filter(function (c) { return fs.existsSync(c); })[0];
if (!CURL) {
  console.log('  - skipped: no curl to download with');
  process.exit(0);
}

var MINUTE = 60000, HOUR = 60 * MINUTE;
var stateDir = path.join(os.tmpdir(), 'iptv-reread-' + process.pid + '-' + Date.now()), ahead = 0, reads = 0;
fs.mkdirSync(stateDir);
// Each read of the list has a new address for the same channel.
var provider = http.createServer(function (req, res) {
  reads++;
  res.end('#EXTM3U\n#EXTINF:-1 tvg-id="quay.one",Quay One\nhttp://cdn.test/quay/index.m3u8?token=' + reads + '\n');
});

function wait(test, cb) {
  var until = Date.now() + 20000;
  (function poll() {
    if (test()) return cb();
    if (Date.now() > until) throw new Error('timed out waiting');
    setTimeout(poll, 25);
  })();
}
function idle() {
  var st = iptv._state();
  return !st.running.background && !st.queue.length;
}
function rmTree(p) {
  if (fs.lstatSync(p).isDirectory()) {
    fs.readdirSync(p).forEach(function (n) { rmTree(path.join(p, n)); });
    fs.rmdirSync(p);
  } else fs.unlinkSync(p);
}
function dueIn() { return iptv.status().playlists[0].nextRefresh - Date.now() - ahead; }

provider.listen(0, '127.0.0.1', function () {
  iptv.init({ stateDir: stateDir, clients: function () { return [CURL]; }, version: 'test', catchupMs: 600000, nowMs: function () { return Date.now() + ahead; } });
  iptv.start();
  iptv.playlistsAction({ action: 'add', kind: 'm3u', url: 'http://127.0.0.1:' + provider.address().port + '/list.m3u' }, function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    var pl = r.id, key;
    function address() { var s = key && iptv.streamUrl(pl, key); return s ? s.url : ''; }
    function gaveUp() { iptv.streamEvent({ event: 'gave-up', pl: pl, key: key, full: true }); }
    wait(function () { return idle() && iptv.status().playlists[0].ready; }, function () {
      assert.strictEqual(r.playlist.readHours, 0);
      assert.ok(dueIn() > HOUR, 'without a choice, at night');
      iptv.search(pl, 'quay', '', function (found) {
        key = found.channels[0].key;
        iptv.setSelection({ action: 'add', channels: [{ pl: pl, key: key }] }, function () {
          wait(function () { return idle() && /token=1$/.test(address()); }, function () {
            gaveUp();
            assert.ok(idle(), 'read a moment ago: a channel off the air is not a reason to read again');
            ahead = 11 * MINUTE;
            // Playing holds the schedule's reads back, not this one.
            iptv.lease(true, true);
            gaveUp();
            wait(function () { return idle() && /token=2$/.test(address()); }, function () {
              console.log('  ✓ a channel that would not play has its playlist read again, and plays from its new address');
              ahead = 40 * MINUTE;
              gaveUp();
              assert.ok(idle(), 'once an hour at most');
              iptv.lease(false);
              iptv.playlistsAction({ action: 'edit', id: pl, readHours: 2 }, function (bad) {
                assert.deepEqual(bad, { ok: false, error: 'readHours' });
                iptv.playlistsAction({ action: 'edit', id: pl, readHours: 3 }, function (ok) {
                  assert.strictEqual(ok.playlist.readHours, 3);
                  wait(function () { return idle() && /token=3$/.test(address()); }, function () {
                    assert.ok(Math.abs(dueIn() - 3 * HOUR) < MINUTE, 'due in three hours: ' + dueIn() / HOUR);
                    iptv.playlistsAction({ action: 'edit', id: pl, label: 'Quay' }, function (kept) {
                      assert.strictEqual(kept.playlist.readHours, 3, 'kept by an edit that does not name it');
                      wait(idle, function () {
                        console.log('  ✓ it is read again as often as chosen, and the choice is kept');
                        iptv.stop();
                        provider.close();
                        rmTree(stateDir);
                        console.log('ALL test-iptv-reread.js assertions passed!');
                        process.exit(0);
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
  });
});
