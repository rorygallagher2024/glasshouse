/**
 * test/test-nowplaying.js - The Now playing card's server side: a song is
 * news only when it changes between two polls, the same song from a second
 * player of a group is shown once, its cover is kept for the card, a long
 * gap starts over, and settings are checked, kept and passed on.
 *
 * Strict ES5: runs on node 0.12.
 */

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var np = require('../server/lib/nowplaying');

console.log('Running test-nowplaying.js ...');

var dir = path.join(os.tmpdir(), 'nowplaying-' + process.pid);
if (!fs.existsSync(dir)) fs.mkdirSync(dir);

var states = {};
var clock = 1000000;
var changed = [];
var pictures = 0;
var COVER = new Buffer([0xff, 0xd8, 0xff, 0xd9]);
var ha = {
  configured: function () { return true; },
  read: function (id, cb) {
    var st = states[id];
    setTimeout(function () { cb(st ? { ok: true, state: st.state, attributes: st.attributes } : { ok: false, error: 'no entity' }); }, 0);
  },
  mediaPicture: function (id, cb) {
    pictures++;
    setTimeout(function () { cb({ ok: true, body: COVER, type: 'image/jpeg' }); }, 0);
  }
};

function playing(title, artist, extra) {
  var a = { media_title: title, media_artist: artist, friendly_name: 'Living room', entity_picture: '/api/media_player_proxy/x' };
  for (var k in extra || {}) a[k] = extra[k];
  return { state: 'playing', attributes: a };
}

function init() {
  states = {};
  changed = [];
  pictures = 0;
  try { fs.unlinkSync(path.join(dir, 'nowplaying.json')); } catch (e) {}
  np.init({ ha: ha, stateDir: dir, now: function () { return clock; }, onChanged: function (on) { changed.push(on); } });
}

var steps = [
  // Off, or with no player picked, nothing is read and the card stays out.
  function (done) {
    init();
    assert.strictEqual(np.active(), false);
    np.poll(function (r) {
      assert.strictEqual(r.enabled, false);
      np.save({ enabled: true }, function (st) {
        assert.strictEqual(st.ok, true);
        assert.strictEqual(np.active(), false, 'no player picked');
        assert.deepEqual(changed, []);
        np.save({ players: ['media_player.living_room', 'media_player.kitchen'] }, function () {
          assert.strictEqual(np.active(), true);
          assert.deepEqual(changed, [true], 'the screen saver is staged again');
          done();
        });
      });
    });
  },
  // What plays as the card starts is learnt, not shown; the next song is.
  function (done) {
    states['media_player.living_room'] = playing('First', 'Artist A');
    np.poll(function (r) {
      assert.strictEqual(r.enabled, true);
      assert.strictEqual(r.item, undefined, 'a song already playing is not news');
      clock += 2500;
      states['media_player.living_room'] = playing('Second', 'Artist B', { media_duration: 200, media_position: 6,
        media_position_updated_at: new Date(clock - 2000).toISOString() });
      np.poll(function (r1) {
        assert.strictEqual(r1.item, undefined, 'a new song is not news until it has played a while');
        clock += 4000;
        states['media_player.living_room'] = playing('Second', 'Artist B', { media_duration: 200, media_position: 10,
          media_position_updated_at: new Date(clock - 2000).toISOString() });
        np.poll(function (r2) {
        assert.ok(r2.item, 'a new song is news once it has played');
        assert.strictEqual(r2.item.title, 'Second');
        assert.strictEqual(r2.item.artist, 'Artist B');
        assert.strictEqual(r2.item.where, 'Living room');
        assert.strictEqual(r2.item.cover, true);
        assert.ok(Math.abs(r2.item.position - 12) < 0.01, 'the position counts on from its time');
        var c = np.coverFor(r2.item.id);
        assert.ok(c && c.type === 'image/jpeg' && c.body.length === 4);
        assert.strictEqual(np.coverFor(r2.item.id + 1), null);
        clock += 3000;
        np.poll(function (r3) {
          assert.ok(Math.abs(r3.item.position - 15) < 0.01, 'the card is told where the song is now');
          done();
        });
        });
      });
    });
  },
  // The same song on the group's other player is not news again.
  function (done) {
    clock += 2500;
    var before = pictures;
    states['media_player.kitchen'] = playing('Second', 'Artist B', { friendly_name: 'Kitchen' });
    np.poll(function () {
      clock += 2500;
      states['media_player.kitchen'] = playing('Second', 'Artist B', { friendly_name: 'Kitchen' });
      np.poll(function (r) {
        assert.strictEqual(r.item.where, 'Living room', 'still the first');
        assert.strictEqual(pictures, before, 'no second cover fetched');
        done();
      });
    });
  },
  // A Sonos speaker reports a song as playing for a moment while Spotify
  // hands it over, then paused: not news. Nor is one whose position, when
  // the speaker reports it again, has not moved.
  function (done) {
    clock += 5000;
    states['media_player.living_room'] = playing('Queued', 'Artist Q', { media_duration: 120, media_position: 0,
      media_position_updated_at: new Date(clock).toISOString() });
    np.poll(function (r) {
      assert.ok(!r.item || r.item.title !== 'Queued');
      clock += 2500;
      states['media_player.living_room'] = { state: 'paused', attributes: { media_title: 'Queued', media_artist: 'Artist Q' } };
      np.poll(function (r2) {
        assert.ok(!r2.item || r2.item.title !== 'Queued', 'a song handed over but not started is not shown');
        var step = 0;
        (function next() {
          clock += 2500;
          states['media_player.living_room'] = playing('Stuck', 'Artist S', { media_duration: 120, media_position: 0,
            media_position_updated_at: new Date(clock).toISOString() });
          np.poll(function (r3) {
            assert.ok(!r3.item || r3.item.title !== 'Stuck', 'a song whose position does not move is not shown');
            if (++step < 4) return next();
            done();
          });
        })();
      });
    });
  },
  // Paused, the TV's own sound, or no title: nothing to show.
  function (done) {
    clock += 20000;
    states['media_player.living_room'] = { state: 'paused', attributes: { media_title: 'Third' } };
    states['media_player.kitchen'] = playing('TV', '', { source: 'TV' });
    np.poll(function () {
      clock += 2500;
      np.poll(function (r) {
        assert.strictEqual(r.item, undefined);
        done();
      });
    });
  },
  // Spotify's player says where it plays; a long gap between polls starts over.
  function (done) {
    np.save({ players: ['media_player.spotify_mathias'] }, function () {
      states['media_player.spotify_mathias'] = playing('Fourth', 'Artist C', { source: 'Living room', friendly_name: 'Spotify Mathias' });
      clock += 60000;
      np.poll(function () {
        clock += 2500;
        states['media_player.spotify_mathias'] = playing('Fifth', 'Artist D', { source: 'Living room', friendly_name: 'Spotify Mathias' });
        np.poll(function () {
        clock += 4000;
        np.poll(function (r) {
          assert.strictEqual(r.item.title, 'Fifth');
          assert.strictEqual(r.item.where, 'Spotify · Living room');
          assert.strictEqual(r.item.source, 'spotify');
          clock += 60000;
          states['media_player.spotify_mathias'] = playing('Sixth', 'Artist E', { source: 'Living room' });
          np.poll(function (r2) {
            assert.strictEqual(r2.item, undefined, 'after a long gap the song is learnt again, not shown');
            done();
          });
        });
        });
      });
    });
  },
  // What is not a choice is refused; settings are kept across a start.
  function (done) {
    np.save({ seconds: 7 }, function (r) {
      assert.strictEqual(r.ok, false);
      np.save({ players: ['light.kitchen'] }, function (r2) {
        assert.strictEqual(r2.ok, false);
        np.save({ seconds: 10 }, function (r3) {
          assert.strictEqual(r3.seconds, 10);
          np.init({ ha: ha, stateDir: dir });
          var st = np.status();
          assert.strictEqual(st.enabled, true);
          assert.strictEqual(st.seconds, 10);
          assert.deepEqual(st.players, ['media_player.spotify_mathias']);
          done();
        });
      });
    });
  }
];

(function run(i) {
  if (i === steps.length) {
    try { fs.unlinkSync(path.join(dir, 'nowplaying.json')); fs.rmdirSync(dir); } catch (e) {}
    console.log('test-nowplaying.js: all passed');
    return;
  }
  steps[i](function () { run(i + 1); });
})(0);
