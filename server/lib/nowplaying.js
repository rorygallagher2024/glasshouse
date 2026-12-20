'use strict';
/*
 * lib/nowplaying.js - what Home Assistant's media players play, for the card
 * that shows a new song over the screen saver.
 *
 * The card (assets/nowplaying/) is put into whichever screen saver is staged
 * while this is on, and asks poll() every few seconds while it runs: there is
 * no reading at all while no screen saver is up. Each poll reads the players
 * picked on the Screensaver tab through lib/haentity, whose socket keeps them
 * current, and a song is news only when it changes between two polls, so a
 * screen saver that starts in the middle of a song shows nothing until the
 * next one. A Sonos group plays the same song on each of its players: it is
 * shown once. A new song is shown only once it has played for CONFIRM_MS: a
 * Sonos speaker reports a song as playing while Spotify hands it over, before
 * anything plays, and at position 0.
 *
 * Strict ES5: runs on node 0.12.
 */
var path = require('path');
var util = require('./util');

var MAX_PLAYERS = 12;
var SECONDS = [4, 6, 8, 10, 15];
var DEFAULT_SECONDS = 6;
// Polls further apart than this are a new screen saver: what plays is learnt
// again rather than shown.
var GAP_MS = 20000;
// A song is shown only while this fresh, so a card that missed it never shows it late.
var FRESH_MS = 15000;
// The same song from another player of a group within this is not news again.
var SAME_MS = 15000;
var COVER_WAIT_MS = 4000;
// How long a new song must stay playing, its position moving, before it is shown.
var CONFIRM_MS = 4000;

var ha = null;
var settingsFile = '';
var settings = { enabled: false, players: [], seconds: DEFAULT_SECONDS };
var onChanged = function (on) { return on; };
var nowFn = Date.now;

// The song each player was last seen playing, by entity id.
var seen = {};
// A new song not yet confirmed, by entity id: { key, since, rawPos, rawAt }.
var pending = {};
var lastPollAt = 0;
var polling = false;
var waiting = [];
// The last song announced, and its cover.
var current = null;
var seq = 0;
var cover = null;

function init(opts) {
  opts = opts || {};
  ha = opts.ha || null;
  settingsFile = opts.stateDir ? path.join(opts.stateDir, 'nowplaying.json') : '';
  onChanged = opts.onChanged || function (on) { return on; };
  nowFn = opts.now || Date.now;
  seen = {};
  pending = {};
  lastPollAt = 0;
  polling = false;
  waiting = [];
  current = null;
  seq = 0;
  cover = null;
  settings = clean(settingsFile ? util.readJson(settingsFile, null) : null);
}

function clean(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  var players = [];
  var list = Array.isArray(raw.players) ? raw.players : [];
  for (var i = 0; i < list.length && players.length < MAX_PLAYERS; i++) {
    var id = String(list[i] || '');
    if (/^media_player\.[a-z0-9_]+$/.test(id) && players.indexOf(id) === -1) players.push(id);
  }
  return {
    enabled: raw.enabled === true,
    players: players,
    seconds: SECONDS.indexOf(raw.seconds) !== -1 ? raw.seconds : DEFAULT_SECONDS
  };
}

// Whether the card belongs in the screen saver: on, with a player to follow.
function active() {
  return !!(settings.enabled && settings.players.length && ha && ha.configured());
}

function status() {
  return {
    ok: true,
    enabled: settings.enabled,
    players: settings.players.slice(),
    seconds: settings.seconds,
    choices: SECONDS.slice(),
    configured: !!(ha && ha.configured())
  };
}

/*
 * save(patch, cb): enabled, players or seconds, each checked; cb(status()).
 * Whether the card is in the screen saver can change, so the staged screen
 * saver is written again through onChanged.
 */
function save(patch, cb) {
  patch = patch || {};
  var next = { enabled: settings.enabled, players: settings.players, seconds: settings.seconds };
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== 'boolean') return cb({ ok: false, error: 'enabled must be true or false' });
    next.enabled = patch.enabled;
  }
  if (patch.players !== undefined) {
    if (!Array.isArray(patch.players)) return cb({ ok: false, error: 'players must be a list' });
    for (var i = 0; i < patch.players.length; i++) {
      if (!/^media_player\.[a-z0-9_]+$/.test(String(patch.players[i] || ''))) {
        return cb({ ok: false, error: 'not a media player: ' + String(patch.players[i]).slice(0, 60) });
      }
    }
    if (patch.players.length > MAX_PLAYERS) return cb({ ok: false, error: 'at most ' + MAX_PLAYERS + ' players' });
    next.players = patch.players;
  }
  if (patch.seconds !== undefined) {
    if (SECONDS.indexOf(patch.seconds) === -1) return cb({ ok: false, error: 'seconds must be one of ' + SECONDS.join(', ') });
    next.seconds = patch.seconds;
  }
  var wasActive = active();
  settings = clean(next);
  try {
    if (settingsFile) util.writeJsonAtomic(settingsFile, settings);
  } catch (e) {
    return cb({ ok: false, error: 'could not save: ' + e.message });
  }
  seen = {};
  pending = {};
  if (active() !== wasActive) onChanged(active());
  cb(status());
}

// A player's song, or null where it plays none worth a card (paused, the TV's
// own sound through a soundbar, a stream with no title).
function songOf(id, r) {
  if (!r || !r.ok || r.state !== 'playing') return null;
  var a = r.attributes || {};
  var title = typeof a.media_title === 'string' ? a.media_title.trim() : '';
  if (!title || a.source === 'TV') return null;
  var artist = typeof a.media_artist === 'string' ? a.media_artist.trim() : '';
  if (!artist && typeof a.media_album_artist === 'string') artist = a.media_album_artist.trim();
  var name = typeof a.friendly_name === 'string' && a.friendly_name ? a.friendly_name : id;
  var spotify = /spotify/i.test(id) || a.app_name === 'Spotify';
  // Spotify's own player names the device it plays on as its source.
  var where = spotify && typeof a.source === 'string' && a.source ? 'Spotify · ' + a.source : name;
  var duration = typeof a.media_duration === 'number' ? a.media_duration : 0;
  var position = typeof a.media_position === 'number' ? a.media_position : 0;
  var posAt = Date.parse(a.media_position_updated_at || '');
  if (duration > 0 && posAt > 0) position += Math.max(0, (nowFn() - posAt) / 1000);
  return {
    key: title + '\n' + artist,
    title: title.slice(0, 200),
    artist: artist.slice(0, 200),
    album: typeof a.media_album_name === 'string' ? a.media_album_name.slice(0, 200) : '',
    where: String(where).slice(0, 120),
    source: spotify ? 'spotify' : /sonos/i.test(id + ' ' + (a.device_class || '') + ' ' + (a.app_name || '')) ? 'sonos' : 'speaker',
    picture: !!(a.entity_picture || a.entity_picture_local),
    duration: duration > 0 ? duration : 0,
    position: duration > 0 ? Math.min(position, duration) : 0,
    rawPos: typeof a.media_position === 'number' ? a.media_position : null,
    rawAt: posAt > 0 ? posAt : null
  };
}

function announce(id, song, done) {
  var now = nowFn();
  if (current && current.key === song.key && now - current.at < SAME_MS) return done();
  var item = {
    id: ++seq, key: song.key, at: now, player: id, title: song.title, artist: song.artist, album: song.album,
    where: song.where, source: song.source, duration: song.duration, position: song.position, cover: false
  };
  current = item;
  cover = null;
  if (!song.picture || !ha.mediaPicture) return done();
  var finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    done();
  }
  // The card waits for the cover a moment, so it fades in whole.
  var timer = setTimeout(finish, COVER_WAIT_MS);
  ha.mediaPicture(id, function (r) {
    clearTimeout(timer);
    if (r && r.ok && current === item && /^image\/(jpeg|png)/.test(r.type || '')) {
      cover = { id: item.id, body: r.body, type: r.type.split(';')[0] };
      item.cover = true;
    }
    finish();
  });
}

function answer() {
  var out = { ok: true, enabled: active(), seconds: settings.seconds };
  if (current && nowFn() - current.at < FRESH_MS) {
    var age = nowFn() - current.at;
    out.item = {
      id: current.id, title: current.title, artist: current.artist, album: current.album, where: current.where,
      source: current.source, cover: current.cover, duration: current.duration,
      // Where the song is now, not where it was when it was announced.
      position: current.duration > 0 ? Math.min(current.duration, current.position + age / 1000) : 0,
      age: age
    };
  }
  return out;
}

/*
 * poll(cb): cb({ ok, enabled, seconds, item }), item only for a song that
 * started in the last few seconds: { id, title, artist, album, where, source,
 * cover, duration, position, age }. Polls that overlap share one reading.
 */
function poll(cb) {
  if (!active()) return cb({ ok: true, enabled: false });
  waiting.push(cb);
  if (polling) return;
  polling = true;
  var now = nowFn();
  var fresh = now - lastPollAt > GAP_MS;
  lastPollAt = now;
  var ids = settings.players.slice();
  var results = {};
  var left = ids.length;
  ids.forEach(function (id) {
    ha.read(id, function (r) {
      results[id] = r;
      if (--left === 0) compare();
    });
  });
  function compare() {
    var news = null;
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var song = songOf(id, results[id]);
      var was = seen[id];
      if (!song || fresh || was === undefined || was === song.key) {
        seen[id] = song ? song.key : '';
        delete pending[id];
        continue;
      }
      var wait = pending[id];
      if (!wait || wait.key !== song.key || stalled(wait, song)) {
        pending[id] = { key: song.key, since: now, rawPos: song.rawPos, rawAt: song.rawAt };
        continue;
      }
      wait.rawPos = song.rawPos;
      wait.rawAt = song.rawAt;
      if (now - wait.since < CONFIRM_MS) continue;
      seen[id] = song.key;
      delete pending[id];
      if (!news) news = { id: id, song: song };
    }
    if (news) announce(news.id, news.song, reply);
    else reply();
  }
  function reply() {
    polling = false;
    var out = answer();
    var list = waiting;
    waiting = [];
    for (var j = 0; j < list.length; j++) list[j](out);
  }
}

// A player that reported a new position no further on than before is not
// playing, whatever its state says.
function stalled(wait, song) {
  return wait.rawPos !== null && song.rawPos !== null && wait.rawAt !== null && song.rawAt !== null &&
    song.rawAt !== wait.rawAt && song.rawPos <= wait.rawPos;
}

// The cover of the song with this id, while it is the last one: { body, type } or null.
function coverFor(id) {
  return cover && String(cover.id) === String(id) ? { body: cover.body, type: cover.type } : null;
}

module.exports = {
  init: init,
  active: active,
  status: status,
  save: save,
  poll: poll,
  coverFor: coverFor,
  SECONDS: SECONDS
};
