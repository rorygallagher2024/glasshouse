#!/usr/bin/env node
/*
 * test-habar-media.js - a media player's track and playback controls on the
 * Home Assistant bar, as Glasshouse.ha (launcher kit 6) gives them: what is
 * playing, which controls it takes, and play/pause, next and previous, for
 * players on the bar whose control is not withheld.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var haBar = require('../server/lib/habar');

// Node 0.10 has no mkdtempSync.
var stateDir = path.join(os.tmpdir(), 'habar-media-' + process.pid + '-' + Date.now());
fs.mkdirSync(stateDir);
var states = {
  'media_player.kitchen': {
    state: 'playing',
    attributes: {
      friendly_name: 'Kitchen', supported_features: 1 | 16 | 32 | 16384,
      media_title: 'Song', media_artist: 'Band', media_album_name: 'Album',
      media_position: 42.5, media_duration: 200, media_position_updated_at: '2026-12-18T14:00:00.123456+00:00',
      group_members: ['media_player.kitchen', 'media_player.lounge', 'not an id']
    }
  },
  'media_player.radio': {
    state: 'idle',
    attributes: { friendly_name: 'Radio', supported_features: 1 }
  },
  'media_player.den': {
    state: 'paused',
    attributes: { friendly_name: 'Den', supported_features: 1 | 32 | 16384, media_title: 'Other' }
  },
  'light.desk': { state: 'on', attributes: { friendly_name: 'Desk' } }
};
var calls = [];
var fakeHa = {
  configured: function () { return true; },
  read: function (id, cb) {
    var e = states[id];
    setImmediate(function () { cb(e ? { ok: true, state: e.state, attributes: e.attributes } : { ok: false, error: 'missing' }); });
  },
  readMany: function (ids, cb) {
    var out = {};
    ids.forEach(function (id) { if (states[id]) out[id] = states[id]; });
    setImmediate(function () { cb({ ok: true, entities: out, errors: {} }); });
  },
  callService: function (domain, service, data, cb) {
    calls.push({ domain: domain, service: service, id: data.entity_id });
    var e = states[data.entity_id];
    if (service === 'media_play_pause') e.state = e.state === 'playing' ? 'paused' : 'playing';
    if (service === 'media_play') e.state = 'playing';
    if (service === 'media_pause') e.state = 'paused';
    if (service === 'media_next_track') e.attributes.media_title = 'Next song';
    setImmediate(function () { cb({ ok: true }); });
  }
};

haBar.init({ stateDir: stateDir, haEntity: fakeHa });
assert.strictEqual(haBar.saveConfig([
  { id: 'media_player.kitchen', label: '' },
  { id: 'media_player.radio', label: '' },
  { id: 'media_player.den', label: '', control: false },
  { id: 'light.desk', label: '' }
]).ok, true);

var steps = [];
function step(fn) { steps.push(fn); }
function next() {
  var fn = steps.shift();
  if (fn) fn(next);
  else {
    fs.readdirSync(stateDir).forEach(function (f) { fs.unlinkSync(path.join(stateDir, f)); });
    fs.rmdirSync(stateDir);
    console.log('test-habar-media.js: all passed');
  }
}

step(function (done) {
  haBar.state(function (r) {
    var byId = {};
    r.tiles.forEach(function (t) { byId[t.id] = t; });
    var m = byId['media_player.kitchen'].media;
    assert.strictEqual(m.playing, true);
    assert.strictEqual(m.title, 'Song');
    assert.strictEqual(m.artist, 'Band');
    assert.strictEqual(m.album, 'Album');
    assert.strictEqual(m.position, 42.5);
    assert.strictEqual(m.duration, 200);
    assert.strictEqual(m.positionAt, Date.UTC(2026, 11, 18, 14, 0, 0, 123));
    assert.deepEqual(m.groupMembers, ['media_player.kitchen', 'media_player.lounge']);
    assert.strictEqual(m.canPlayPause && m.canPlay && m.canPause && m.canNext && m.canPrevious, true);
    var radio = byId['media_player.radio'].media;
    assert.strictEqual(radio.playing, false);
    assert.strictEqual(radio.title, '');
    assert.strictEqual(radio.position, null);
    assert.strictEqual(radio.positionAt, null);
    assert.deepEqual(radio.groupMembers, []);
    assert.strictEqual(radio.canPlayPause, true);
    assert.strictEqual(radio.canPause, true);
    assert.strictEqual(radio.canPlay, false, 'PAUSE alone, without PLAY');
    assert.strictEqual(radio.canNext || radio.canPrevious, false);
    assert.strictEqual(byId['light.desk'].media, undefined, 'only media players carry media');
    console.log('  \u2713 a media player reports its track, position, group and the controls it takes');
    done();
  });
});

step(function (done) {
  haBar.act('media_player.kitchen', 'play_pause', null, 'playing', function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.tile.media.playing, false, 'the tile comes back paused');
    haBar.act('media_player.kitchen', 'next', null, 'paused', function (r2) {
      assert.strictEqual(r2.ok, true);
      assert.strictEqual(r2.tile.media.title, 'Next song');
      haBar.act('media_player.kitchen', 'previous', null, function (r3) {
        assert.strictEqual(r3.ok, true);
        haBar.act('media_player.kitchen', 'play', null, 'paused', function (r4) {
          assert.strictEqual(r4.tile.media.playing, true);
          haBar.act('media_player.kitchen', 'pause', null, 'playing', function (r5) {
            assert.strictEqual(r5.tile.media.playing, false);
            assert.deepEqual(calls.map(function (c) { return c.service; }),
              ['media_play_pause', 'media_next_track', 'media_previous_track', 'media_play', 'media_pause']);
            console.log('  \u2713 play_pause, next, previous, play and pause call Home Assistant for the player');
            done();
          });
        });
      });
    });
  });
});

step(function (done) {
  var before = calls.length;
  haBar.act('light.desk', 'next', null, function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'only a media player can do that');
    haBar.act('media_player.den', 'play_pause', null, function (r2) {
      assert.strictEqual(r2.ok, false, 'control withheld on the dashboard');
      haBar.act('media_player.lounge', 'next', null, function (r3) {
        assert.strictEqual(r3.ok, false, 'a group member not on the bar');
        assert.strictEqual(calls.length, before, 'nothing reached Home Assistant');
        console.log('  \u2713 a light, a view-only player and a player not on the bar are refused');
        done();
      });
    });
  });
});

next();
