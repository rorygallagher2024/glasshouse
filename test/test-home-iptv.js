/**
 * test/test-home-iptv.js - extracted Home IPTV player module (server/assets/home-iptv.js):
 * buffer geometry, per-provider cushion memory, and native/stop wiring.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var homeIptv = require('../server/assets/home-iptv');

console.log('Running test-home-iptv.js ...');

// 1. bufferedAhead computes ahead, next gap target, and total buffered end.
function makeRanges(list) {
  return {
    length: list.length,
    start: function (i) { return list[i][0]; },
    end: function (i) { return list[i][1]; }
  };
}

var single = homeIptv.bufferedAhead({ currentTime: 10, buffered: makeRanges([[0, 14.5]]) });
assert.strictEqual(single.ahead, 4.5);
assert.strictEqual(single.next, -1);
assert.strictEqual(single.end, 14.5);

var gapped = homeIptv.bufferedAhead({ currentTime: 10, buffered: makeRanges([[0, 10.2], [12.8, 18]]) });
assert.ok(Math.abs(gapped.ahead - 0.2) < 1e-9);
assert.strictEqual(gapped.next, 12.8);
assert.strictEqual(gapped.end, 18);

var empty = homeIptv.bufferedAhead({
  currentTime: 0,
  buffered: { length: 1, start: function () { throw new Error('bad'); }, end: function () { return 0; } }
});
assert.deepEqual(empty, { ahead: 0, next: -1, end: 0 });
console.log('  \u2713 bufferedAhead computes ahead, next gap, and total end across ranges');

// 2. createCushionMemo computes provider prebuffer buckets and persists per-channel settings.
var storeData = {};
var mockStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(storeData, k) ? storeData[k] : null; },
  setItem: function (k, v) { storeData[k] = String(v); }
};

// Sound and subtitle tracks, as the TV's own player lists them.
(function () {
  function video(audio, text) {
    var at = audio.map(function (a, i) { return { label: a[0], language: a[1], enabled: i === 0 }; });
    var tt = text.map(function (x) { return { label: x[0], language: x[1], kind: x[2] || 'subtitles', mode: 'disabled' }; });
    return { audioTracks: at, textTracks: tt };
  }
  var store = {}, st = { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = String(v); } };
  var tr = homeIptv.createTracks(st);
  var v = video([['Svenska', 'swe'], ['English', 'eng']], [['Svenska', 'sv'], ['', 'en'], ['id3', '', 'metadata']]);
  assert.strictEqual(tr.list(v).text.length, 2, 'metadata tracks are not subtitles');
  assert.strictEqual(tr.selectAudio(v, 1), true);
  assert.deepEqual(v.audioTracks.map(function (a) { return a.enabled; }), [false, true], 'one sound track at a time');
  assert.strictEqual(tr.selectText(v, 1), true);
  assert.deepEqual(v.textTracks.map(function (x) { return x.mode; }), ['disabled', 'showing', 'disabled']);
  // A later stream takes the languages chosen.
  var w = video([['Svenska', 'swe'], ['English', 'eng']], [['Svenska', 'sv'], ['English', 'en']]);
  tr.applyPreferred(w);
  assert.strictEqual(w.audioTracks[1].enabled, true, 'the sound chosen before');
  assert.strictEqual(w.textTracks[1].mode, 'showing', 'the subtitles chosen before');
  assert.strictEqual(tr.selectText(v, -1), true, 'Off, from the list');
  tr.applyPreferred(w);
  assert.deepEqual(w.textTracks.map(function (x) { return x.mode; }), ['disabled', 'disabled'], 'off stays off');
  assert.strictEqual(tr.selectAudio(video([['', 'swe']], []), 1), false, 'no such sound track');
  assert.strictEqual(tr.selectText({}, 0), false, 'a player that lists none');
  // A tuner's channel: the language chosen from the relay's list is kept for the next one.
  var tr2 = homeIptv.createTracks(st);
  tr2.setAudioPref('org');
  assert.strictEqual(homeIptv.createTracks(st).preferredAudio(), 'org');
  tr2.setAudioPref('');
  assert.strictEqual(tr2.preferredAudio(), '', 'the stream\'s own sound');
  console.log('  \u2713 sound and subtitle tracks are chosen from a list, and the languages chosen carry to the next stream');

  // A channel's own choice goes before the language, also when it is the stream's own sound.
  store = {};
  var tr3 = homeIptv.createTracks(st), sounds = [['Svenska', 'swe'], ['English', 'eng']];
  tr3.selectAudio(video(sounds, []), 1, 'pa:c1');
  tr3.selectAudio(video(sounds, []), 0, 'pa:c2');
  tr3.setAudioPref('eng');
  var first = video(sounds, []), second = video(sounds, []);
  tr3.applyPreferred(first, 'pa:c1');
  tr3.applyPreferred(second, 'pa:c2');
  assert.deepEqual([first.audioTracks[1].enabled, second.audioTracks[1].enabled], [true, false]);
  tr3.keepChannel('pa:c1', 257, 'swe');
  assert.deepEqual(homeIptv.createTracks(st).channelPick('pa:c1'), { id: 'pa:c1', p: 257, l: 'swe' });
  assert.strictEqual(tr3.channelPick('pa:c3'), null);
  for (var n = 0; n < 80; n++) tr3.keepChannel('pb:c' + n, 0, 'eng');
  assert.strictEqual(tr3.channelPick('pa:c1'), null, 'the oldest go');
  assert.ok(tr3.channelPick('pb:c79') && tr3.channelPick('pb:c25'));
  console.log('  \u2713 the sound chosen on a channel is kept for that channel');
})();

var memo = homeIptv.createCushionMemo(mockStorage, { saveDelayMs: 5 });
assert.strictEqual(memo.prebuffer('pl1'), 2, 'learning provider starts at 2 s');
memo.started('pl1'); memo.started('pl1'); memo.started('pl1');
memo.watched('pl1', 10 * 60000);
assert.strictEqual(memo.prebuffer('pl1'), 2, 'under 15 min watched stays at 2 s');

// 1 hour watched with 0 runs dry (< 0.5/h) -> 0.8 s
memo.watched('pl1', 50 * 60000);
assert.strictEqual(memo.prebuffer('pl1'), 0.8, 'steady provider lowers prebuffer to 0.8 s');

// 2 runs dry in 1 hour (< 3/h) -> 2 s
memo.ranDry('pl1'); memo.ranDry('pl1');
assert.strictEqual(memo.prebuffer('pl1'), 2);

// 5 runs dry in 1 hour (< 8/h) -> 4 s
memo.ranDry('pl1'); memo.ranDry('pl1'); memo.ranDry('pl1');
assert.strictEqual(memo.prebuffer('pl1'), 4);

// 9 runs dry in 1 hour (>= 8/h) -> 6 s
memo.ranDry('pl1'); memo.ranDry('pl1'); memo.ranDry('pl1'); memo.ranDry('pl1');
assert.strictEqual(memo.prebuffer('pl1'), 6);

memo.setBoost('pl1:ch1', 3.44);
memo.setFormat('pl1:ch1', 'hls');
assert.strictEqual(memo.soleSound('pl1:ch1'), -1);
memo.setSoleSound('pl1:ch1', 0);
memo.setSoleSound('pl1:ch2', 1);
assert.strictEqual(memo.boost('pl1:ch1'), 3.4);
assert.strictEqual(memo.format('pl1:ch1'), 'hls');

setTimeout(function () {
  var reloaded = homeIptv.createCushionMemo(mockStorage, { saveDelayMs: 5 });
  assert.strictEqual(reloaded.prebuffer('pl1'), 6, 'provider stats survive reload');
  assert.strictEqual(reloaded.boost('pl1:ch1'), 3.4, 'channel boost survives reload');
  assert.strictEqual(reloaded.format('pl1:ch1'), 'hls', 'channel format survives reload');
  assert.deepEqual([reloaded.soleSound('pl1:ch1'), reloaded.soleSound('pl1:ch2')], [0, 1]);
  reloaded.setSoleSound('pl1:ch2', -1);
  assert.strictEqual(reloaded.soleSound('pl1:ch2'), -1);
  reloaded.setFormat('pl1:ch1', '');
  assert.strictEqual(reloaded.soleSound('pl1:ch1'), 0, 'kept as the others change');
  assert.strictEqual(reloaded.format('pl1:ch1'), '', 'format clears cleanly');
  console.log('  \u2713 createCushionMemo scores providers and persists channel boost/format');

  // 3. create() wires play/open/stop/lease/streamEvent and opens native stream cleanly.
  var calls = { gets: [], posts: [], releases: [], yields: 0, prot: [] };
  var nextChannel;
  var fakeHold = { className: 'on' };
  var fakeVideo = {
    muted: false,
    defaultMuted: false,
    src: '',
    videoWidth: 1280,
    videoHeight: 720,
    readyState: 1,
    networkState: 1,
    loads: 0,
    plays: 0,
    buffered: makeRanges([]),
    currentTime: 0,
    load: function () { this.loads++; },
    play: function () { this.plays++; this.paused = false; this.mutedAtPlay = this.muted; }
  };

  var player = homeIptv.create({
    storage: mockStorage,
    videoEl: function () { return fakeVideo; },
    holdEl: function () { return fakeHold; },
    getJson: function (url, cb) {
      calls.gets.push(url);
      if (url.indexOf('key=gone') >= 0) return cb(null, 404, { ok: false, error: 'no-stream' });
      if (url.indexOf('key=wait') >= 0) { nextChannel = cb; return; }
      if (url.indexOf('key=rec') >= 0) return cb({ ok: true, url: '/local/rec' + calls.gets.length, format: 'ts', timeshift: true });
      if (url.indexOf('key=prov') >= 0) return cb({ ok: true, url: '/api/iptv/relay?pl=pl1&key=prov&native=1', format: 'ts' });
      if (url.indexOf('key=tvh') >= 0) return cb({ ok: true, url: '/api/iptv/relay?pl=pl1&key=tvh', format: 'ts' });
      cb({ ok: true, url: 'http://cdn.example/live.m3u8', format: 'hls', account: true, switchable: true, timeshift: false });
    },
    postJson: function (url, body, cb) { calls.posts.push({ url: url, body: body }); if (cb) cb({ ok: true, lineupRevision: 7 }); },
    onLease: function (r) { calls.leased = r.lineupRevision; },
    isFullOpen: function () { return true; },
    releaseVideo: function (keepWall) { calls.releases.push(!!keepWall); },
    wallVideoYield: function () { calls.yields++; },
    checkProtected: function (it) { calls.prot.push(it); }
  });

  var states = [];
  var ch = { pl: 'pl1', key: 'x9' };
  player.play(ch, false, function (s) { states.push(s); });
  assert.strictEqual(fakeHold.className, '', 'hold canvas cleared on start');
  assert.strictEqual(calls.gets.length, 1);
  assert.ok(calls.gets[0].indexOf('/api/iptv/stream?pl=pl1&key=x9&full=1') === 0);
  assert.strictEqual(calls.yields, 1, 'video background yielded before opening stream');
  assert.strictEqual(player.state.engine, 'native', 'HLS stream without relay uses native engine');
  assert.strictEqual(player.state.format, 'HLS');
  assert.strictEqual(player.state.claim, player.state.gen);
  assert.strictEqual(fakeVideo.src, 'http://cdn.example/live.m3u8');
  assert.strictEqual(fakeVideo.loads, 1);
  assert.strictEqual(fakeVideo.plays, 1);

  fakeVideo.onplaying();
  assert.deepEqual(states, ['playing']);
  assert.ok(calls.posts.some(function (p) { return p.url === '/api/iptv/lease' && p.body.on === true && p.body.full === true && p.body.channel === 'pl1:x9'; }));
  assert.ok(calls.posts.some(function (p) { return p.url === '/api/iptv/event' && p.body.event === 'started' && p.body.engine === 'native'; }));

  var genBeforeStop = player.state.gen;
  player.clearFormatMemo('pl1:ch1');
  player.stop();
  assert.strictEqual(player.state.gen, genBeforeStop + 1);
  assert.strictEqual(player.state.item, null);
  assert.ok(calls.posts[calls.posts.length - 1].url === '/api/iptv/lease' && calls.posts[calls.posts.length - 1].body.on === false);
  assert.strictEqual(calls.leased, 7, 'a lease\'s reply is handed on, for the lineup\'s revision');
  var turns = calls.posts.filter(function (p) { return p.url === '/api/iptv/lease'; }).map(function (p) { return p.body; });
  assert.ok(turns.every(function (b, i) { return b.page === turns[0].page && b.page > 0 && (!i || b.n > turns[i - 1].n); }), 'each lease says which page it is from and its turn');
  var refused = [];
  player.play({ pl: 'pl1', key: 'gone' }, false, function (s, why) { refused.push([s, why]); });
  assert.deepEqual(refused, [['failed', 'no-stream']], 'a refusal keeps its reason');
  player.stop();
  console.log('  \u2713 create() wires play, native playback, events, lease, and stop cleanly');

  var pauseAnswer, pauseAhead, endedPause = [];
  var litPixels = [];
  while (litPixels.length < 256) litPixels.push(255);
  var canvas = { className: '', getContext: function () {
    return { drawImage: function () {}, getImageData: function () { return { data: litPixels }; } };
  } };
  fakeVideo.pause = function () { this.paused = true; this.mutedAtPause = this.muted; };
  var liveUrl = '/api/iptv/relay?pl=pl1&key=x9&native=1';
  var recordedUrl = 'http://127.0.0.1:8000/local/live.ts';
  var demand = homeIptv.create({
    storage: mockStorage,
    videoEl: function () { return fakeVideo; },
    holdEl: function () { return canvas; },
    getJson: function (url, cb) {
      cb({ ok: true, url: liveUrl, format: 'ts', pauseOnDemand: true });
    },
    postJson: function (url, body, cb) {
      if (url !== '/api/iptv/pause') return;
      if (body.action === 'start') { pauseAnswer = cb; pauseAhead = body.ahead; }
      else endedPause.push(body.attempt);
    },
    isFullOpen: function () { return true; },
    releaseVideo: function () {},
    wallVideoYield: function () {}
  });
  fakeVideo.currentTime = 1;
  fakeVideo.readyState = 3;
  fakeVideo.buffered = makeRanges([[0, 6]]);
  demand.play(ch, false);
  fakeVideo.onplaying();
  assert.ok(demand.startPause());
  assert.strictEqual(fakeVideo.paused, true, 'the picture stops before the server replies');
  assert.strictEqual(fakeVideo.src, liveUrl);
  assert.strictEqual(pauseAhead, 5, 'Pause sends the buffered seconds ahead of the paused frame');
  assert.strictEqual(canvas.className, 'on');
  assert.ok(demand.resumePause(), 'Play can be queued while USB starts');
  assert.strictEqual(fakeVideo.src, liveUrl);
  pauseAnswer({ ok: true, url: recordedUrl });
  assert.strictEqual(fakeVideo.src, recordedUrl);
  assert.strictEqual(fakeVideo.muted, true, 'the native decoder starts muted');
  fakeVideo.onplaying();
  assert.strictEqual(endedPause.length, 0, 'Play keeps the recording');
  assert.strictEqual(canvas.className, 'on', 'playing alone does not remove the paused picture');
  fakeVideo.ontimeupdate();
  assert.strictEqual(canvas.className, 'on');
  fakeVideo.currentTime += 0.25;
  fakeVideo.ontimeupdate();
  assert.strictEqual(canvas.className, '', 'the cover goes when the new picture advances');
  demand.seekRecording(0, false);
  assert.strictEqual(fakeVideo.src, recordedUrl + '?live=1');
  assert.strictEqual(fakeVideo.mutedAtPlay, false);
  fakeVideo.onplaying();
  demand.seekRecording(30, false);
  assert.strictEqual(fakeVideo.src, recordedUrl + '?behind=30');
  fakeVideo.onplaying();
  assert.strictEqual(endedPause.length, 0, 'both seeks use the original recording');
  assert.ok(demand.returnLive());
  assert.strictEqual(fakeVideo.src, liveUrl);
  assert.strictEqual(endedPause.length, 0, 'the worker holds the connection until live playback starts');
  fakeVideo.onplaying();
  assert.strictEqual(endedPause.length, 1);
  assert.ok(demand.startPause());
  pauseAnswer({ ok: true, url: recordedUrl });
  assert.strictEqual(fakeVideo.src, recordedUrl, 'the recording opens while paused when the frame can be held');
  fakeVideo.onplaying();
  assert.strictEqual(demand.state.paused, true);
  assert.strictEqual(canvas.className, 'on');
  fakeVideo.currentTime = 0;
  demand.seekRecording(10, true);
  assert.strictEqual(fakeVideo.src, recordedUrl + '?behind=10');
  fakeVideo.onplaying();
  assert.strictEqual(canvas.className, 'on', 'the old still covers the decoder while it wakes');
  assert.strictEqual(fakeVideo.mutedAtPlay, true);
  fakeVideo.currentTime = 0.25;
  fakeVideo.ontimeupdate();
  assert.strictEqual(canvas.className, '', 'the new still replaces the old one');
  assert.strictEqual(demand.state.paused, true);
  assert.strictEqual(fakeVideo.muted, false);
  demand.seekRecording(0, true);
  assert.strictEqual(fakeVideo.src, recordedUrl + '?live=1');
  fakeVideo.onplaying();
  assert.strictEqual(demand.state.paused, false, 'a paused seek to live resumes playback');
  assert.strictEqual(fakeVideo.mutedAtPlay, false);
  assert.strictEqual(endedPause.length, 1, 'seeking to live keeps the recording');
  demand.seekRecording(20, true);
  assert.strictEqual(fakeVideo.muted, true);
  assert.ok(demand.returnLive(), 'Stop can leave a paused seek while it opens');
  assert.strictEqual(fakeVideo.src, liveUrl);
  assert.strictEqual(fakeVideo.muted, false);
  assert.strictEqual(demand.state.paused, false);
  fakeVideo.onplaying();
  demand.play(ch, false);
  fakeVideo.onplaying();
  assert.ok(demand.startPause());
  demand.seekRecording(0, true);
  assert.strictEqual(demand.state.paused, false, 'a jump to live can be queued before the worker replies');
  pauseAnswer({ ok: true, url: recordedUrl });
  assert.strictEqual(fakeVideo.src, recordedUrl + '?live=1');
  fakeVideo.onplaying();
  assert.strictEqual(demand.state.behindMs, 0);
  assert.strictEqual(demand.state.paused, false);

  // The native video plane cannot always be copied to the canvas.
  canvas.getContext = function () { throw new Error('frame unavailable'); };
  [true, false].forEach(function (seekBeforeReply) {
    demand.play(ch, false);
    fakeVideo.onplaying();
    assert.ok(demand.startPause());
    if (!seekBeforeReply) pauseAnswer({ ok: true, url: recordedUrl });
    assert.strictEqual(fakeVideo.src, liveUrl);
    demand.seekRecording(8, true);
    if (seekBeforeReply) {
      assert.strictEqual(fakeVideo.src, liveUrl, 'seeking waits for the worker URL');
      demand.seekRecording(6, true);
      pauseAnswer({ ok: true, url: recordedUrl });
    }
    assert.strictEqual(fakeVideo.src, recordedUrl + (seekBeforeReply ? '?behind=6' : '?behind=8'));
    assert.strictEqual(fakeVideo.mutedAtPlay, true);
    fakeVideo.currentTime = 0;
    fakeVideo.onplaying();
    assert.strictEqual(fakeVideo.paused, false, 'wait for the target picture');
    fakeVideo.currentTime = 0.25;
    fakeVideo.ontimeupdate();
    assert.strictEqual(fakeVideo.paused, true);
    assert.strictEqual(demand.state.paused, true);
    assert.strictEqual(fakeVideo.muted, false);
  });
  demand.stop();

  player.play({ pl: 'pl1', key: 'rec' }, false);
  fakeVideo.onplaying();
  fakeVideo.currentTime = 0;
  fakeVideo.paused = false;
  var pauseBeforeSeek = Date.now() - 30000;
  player.state.pausedAt = pauseBeforeSeek;
  player.seekRecording(40, true);
  assert.ok(player.state.pausedAt > pauseBeforeSeek);
  var pauseAt = player.state.pausedAt;
  assert.ok(/\?behind=40$/.test(fakeVideo.src));
  assert.strictEqual(player.state.behindMs, 40000, 'a refreshed recording URL keeps the seek offset');
  assert.strictEqual(fakeVideo.muted, true);
  fakeVideo.onplaying();
  assert.strictEqual(fakeVideo.paused, false, 'playing at zero is too early to freeze');
  fakeVideo.currentTime = 0.25;
  fakeVideo.readyState = 1;
  fakeVideo.ontimeupdate();
  assert.strictEqual(fakeVideo.paused, false, 'a clock tick without frame data is too early');
  fakeVideo.readyState = 2;
  fakeVideo.ontimeupdate();
  assert.strictEqual(fakeVideo.paused, true);
  assert.strictEqual(fakeVideo.mutedAtPause, true);
  assert.strictEqual(player.state.pausedAt, pauseAt);
  assert.strictEqual(fakeVideo.muted, false, 'unmute only after pausing on the new frame');

  player.seekRecording(20, true);
  var oldPlaying = fakeVideo.onplaying;
  player.seekRecording(10, true);
  fakeVideo.paused = false;
  oldPlaying();
  assert.strictEqual(fakeVideo.paused, false);
  assert.strictEqual(fakeVideo.muted, true, 'the superseded seek cannot unmute its replacement');
  fakeVideo.onerror();
  assert.strictEqual(fakeVideo.muted, false, 'the decoder error restores mute before retrying');
  var playVideo = fakeVideo.play;
  fakeVideo.play = function () { throw new Error('decoder refused to start'); };
  player.seekRecording(20, true);
  assert.strictEqual(fakeVideo.muted, false, 'a synchronous decoder refusal also restores mute');
  fakeVideo.play = playVideo;
  player.seekRecording(10, true);
  player.stop();
  assert.strictEqual(fakeVideo.muted, false, 'closing during a seek restores mute');

  player.play({ pl: 'pl1', key: 'rec' }, false);
  fakeVideo.onplaying();
  fakeVideo.muted = true;
  player.seekRecording(10, true);
  fakeVideo.onplaying();
  assert.strictEqual(fakeVideo.muted, true, 'keep the previous mute even if it differs from the stream default');
  fakeVideo.muted = false;
  player.seekRecording(10, true);
  player.play({ pl: 'pl1', key: 'wait' }, true);
  assert.strictEqual(fakeVideo.muted, false, 'changing channel restores mute before the new reply');
  nextChannel({ ok: true, url: 'http://cdn.example/live.m3u8', format: 'hls' });
  assert.strictEqual(fakeVideo.muted, true, 'the new channel applies its own mute');
  player.stop();
  console.log('  ✓ paused seeks freeze on frame data and restore mute on start, replacement, failure and close');

  fakeVideo.buffered = makeRanges([]);
  fakeVideo.currentTime = 0;
  fakeVideo.readyState = 1;
  console.log('  ✓ On demand freezes immediately, seeks within the recording and returns to the relay on Stop');

  (function () {
    var audio, pending, ended, urls, changed, p, streamReplies;
    var relay = '/api/iptv/relay?pl=pl1&key=x9&as=ts';
    var realNow = Date.now, now = realNow(), realDocument = global.document;
    Date.now = function () { return now; };
    global.document = { createElement: function () { return {}; },
      head: { appendChild: function (script) { script.onerror(); } } };
    function start(always, pass) {
      pending = null; ended = []; urls = []; changed = 0; streamReplies = null;
      audio = [{ pid: 50, lang: 'eng' }, { pid: 51, lang: 'deu' }];
      var values = pass ? { 'gh-iptv-tracks': JSON.stringify({ audio: 'deu', text: 'off' }) } : {};
      p = homeIptv.create({
        storage: { getItem: function (key) { return values[key] || null; }, setItem: function (key, value) { values[key] = value; } },
        videoEl: function () { return fakeVideo; },
        getJson: function (url, cb) {
          if (url.indexOf('/api/iptv/tracks?') === 0) {
            var picked = /[?&]audio=(\d+)/.exec(fakeVideo.src);
            return cb({ ok: true, audio: audio, chosen: picked ? +picked[1] : 50, text: [{ page: '777', lang: 'eng' }] });
          }
          urls.push(url);
          var pick = /&audio=(\d+)/.exec(url), language = /&lang=([a-z]+)/.exec(url);
          var args = (pick ? pick[0] : '') + (language ? language[0] : '');
          if (always) {
            var recording = { ok: true, url: recordedUrl, format: 'ts', timeshift: true, tracks: 'relay' };
            if (streamReplies) streamReplies.push(function () { cb(recording); });
            else cb(recording);
            return;
          }
          cb({ ok: true, url: pass ? relay : relay + '&native=1' + args, relay: pass ? undefined : relay + args,
            format: 'ts', tracks: pass ? undefined : 'relay', pauseOnDemand: true });
        },
        postJson: function (url, body, cb) {
          if (url !== '/api/iptv/pause') return;
          if (body.action === 'start') pending = cb;
          else ended.push(body.attempt);
        },
        isFullOpen: function () { return true; },
        onPauseChange: function () { changed++; },
        releaseVideo: function () {},
        wallVideoYield: function () {}
      });
      p.play(ch, false);
      frame(4);
    }
    function frame(time) {
      fakeVideo.currentTime = time;
      fakeVideo.readyState = 3;
      fakeVideo.onplaying();
    }
    function pause() {
      fakeVideo.buffered = makeRanges([[0, fakeVideo.currentTime + 3]]);
      assert.ok(p.startPause());
    }
    function opened() { pending({ ok: true, url: recordedUrl }); }
    function resume(ms, gen) {
      assert.ok(new RegExp('[?&]resume=' + ms + '\\.' + (gen || p.state.gen) + '$').test(fakeVideo.src), fakeVideo.src);
      assert.strictEqual(p.state.tsUrl, recordedUrl);
    }

    try {
      start(false, false);
      pause();
      assert.ok(p.selectAudio(1), 'choose while the recorder is still opening');
      assert.strictEqual(urls.length, 1, 'leave the live relay attached while the recorder opens');
      opened();
      p.resumePause();
      assert.strictEqual(fakeVideo.src, recordedUrl + '?audio=51&lang=deu');
      frame(5);
      p.seekRecording(25, true);
      frame(10);
      var pausedAt = p.state.pausedAt, job = p.state.pauseJob, before = changed;
      assert.ok(p.selectAudio(0));
      resume(0);
      assert.strictEqual(fakeVideo.mutedAtPlay, true);
      fakeVideo.currentTime = 0;
      fakeVideo.onplaying();
      assert.strictEqual(fakeVideo.paused, false, 'wait for frame data after switching');
      fakeVideo.currentTime = 0.25;
      fakeVideo.ontimeupdate();
      assert.strictEqual(fakeVideo.paused, true);
      assert.strictEqual(fakeVideo.mutedAtPause, true);
      assert.strictEqual(fakeVideo.muted, false);
      assert.strictEqual(p.state.pausedAt, pausedAt);
      assert.strictEqual(p.state.behindMs, 25000);
      assert.strictEqual(p.state.pauseJob, job);
      assert.strictEqual(changed, before + 1);

      p.seekRecording(30, false);
      frame(12);
      fakeVideo.currentTime = 13.25;
      assert.ok(p.selectAudio(1));
      resume(1250);
      assert.ok(fakeVideo.src.indexOf('audio=51&lang=deu') > 0);
      var resumeGen = p.state.gen;
      assert.ok(p.selectAudio(0), 'another sound choice while a switch opens uses its same position');
      resume(1250, resumeGen);
      assert.ok(p.selectAudio(1));
      resume(1250, resumeGen);
      now += 80;
      frame(20);
      assert.strictEqual(p.state.behindMs, 30080);
      assert.strictEqual(ended.length, 0);
      var originalLive = p.state.liveStream;
      assert.ok(p.returnLive());
      assert.strictEqual(fakeVideo.src, relay + '&native=1&audio=51&lang=deu');
      assert.strictEqual(p.state.liveStream.relay, relay + '&audio=51&lang=deu');
      assert.strictEqual(originalLive.url, relay + '&native=1');
      assert.strictEqual(ended.length, 0);
      frame(1);
      assert.strictEqual(ended.length, 1);
      p.stop();

      start(true, false);
      p.seekRecording(15, false);
      assert.ok(p.selectAudio(1), 'a pending seek keeps its explicit destination');
      assert.strictEqual(fakeVideo.src, recordedUrl + '?audio=51&lang=deu&behind=15');
      frame(100);
      streamReplies = [];
      p.seekRecording(20, false);
      assert.ok(p.selectAudio(0), 'a seek still waiting for its URL keeps the new target');
      streamReplies.shift()();
      streamReplies.shift()();
      streamReplies = null;
      assert.strictEqual(fakeVideo.src, recordedUrl + '?audio=50&behind=20');
      frame(110);
      p.seekRecording(0, false);
      frame(200);
      fakeVideo.currentTime = 202.5;
      assert.ok(p.selectAudio(1), 'change sound at live inside the recording');
      resume(2500);
      frame(0.5);
      assert.strictEqual(p.state.pauseJob, null);
      assert.strictEqual(ended.length, 0);
      p.stop();

      start(false, false);
      pause();
      assert.ok(p.selectAudio(1));
      var plays = fakeVideo.plays;
      pending({ ok: false, error: 'no-recording' });
      assert.strictEqual(urls.length, 2, 'a failed Pause opens the relay with the new sound');
      assert.strictEqual(fakeVideo.src, relay + '&native=1&audio=51&lang=deu');
      assert.strictEqual(fakeVideo.plays, plays + 1);
      assert.strictEqual(ended.length, 1);
      p.stop();

      start(false, true);
      pause();
      opened();
      p.resumePause();
      assert.strictEqual(fakeVideo.src, recordedUrl, 'the pass recording opens without a track choice');
      frame(10);
      assert.ok(p.selectAudio(1));
      assert.ok(fakeVideo.src.indexOf('?audio=51&lang=deu&resume=') > 0);
      frame(11);
      assert.ok(p.returnLive());
      assert.strictEqual(fakeVideo.src, relay, 'the pass relay keeps its source sound');
      p.stop();
    } finally {
      Date.now = realNow;
      global.document = realDocument;
      fakeVideo.buffered = makeRanges([]);
      fakeVideo.currentTime = 0;
      fakeVideo.readyState = 1;
    }
    console.log('  ✓ recorded sound switches keep the pause job, picture position and live track choice');
  })();

  // An HLS channel's sound: opened again in the one picked, or switched in the player where it cannot be.
  (function () {
    var LIST = [{ name: 'English', lang: 'en' }, { name: 'Hindi', lang: 'hi' }, { name: 'Tamil', lang: 'ta' }];
    var urls = [], events = [], kept = {}, listed = true, format = 'hls';
    var intervalWas = global.setInterval, clearIntervalWas = global.clearInterval;
    global.setInterval = function () { return 0; };
    global.clearInterval = function () {};
    var v = { videoWidth: 1920, videoHeight: 1080, readyState: 4, currentTime: 5, buffered: makeRanges([[0, 40]]), load: function () {}, play: function () {}, pause: function () {} };
    // The TV's player lists what it is given: every track, or the one.
    function play() {
      v.audioTracks = (/one/.test(v.src) ? LIST.slice(1, 2) : LIST).map(function (x, i) { return { label: x.name, language: x.lang, enabled: i === 0 }; });
      v.onplaying();
    }
    function enabled() { return v.audioTracks.map(function (x) { return x.enabled; }); }
    function sounds() { return events.filter(function (e) { return e.event === 'sound'; }).map(function (e) { return e.why + ' ' + e.detail; }); }
    try {
      var p = homeIptv.create({ storage: { getItem: function (k) { return kept[k] || null; }, setItem: function (k, x) { kept[k] = x; } },
        videoEl: function () { return v; }, holdEl: function () { return null; },
        getJson: function (url, cb) {
          urls.push(url);
          var name = (/[?&]name=([^&]*)/.exec(url) || [])[1], at = LIST.map(function (x) { return x.name; }).indexOf(name);
          var one = listed && format === 'hls' && /&sounds=1/.test(url) && at !== -1;
          cb({ ok: true, format: format, url: one ? '/api/iptv/hls/one' + at + '.m3u8' : 'http://cdn.example/all.m3u8', sounds: one ? LIST : null, sound: one ? at : undefined });
        },
        postJson: function (url, body) { if (url === '/api/iptv/event') events.push(body); },
        isFullOpen: function () { return true; }, releaseVideo: function () {}, wallVideoYield: function () {}, checkProtected: function () {} });
      var c = { pl: 'pl1', key: 'mhd' }, said = [], on = function (s) { said.push(s); };
      p.play(c, false, on);
      assert.ok(urls[0].indexOf('sounds=1') === -1, 'nothing chosen, nothing asked of the playlist');
      play();
      assert.strictEqual(p.selectAudio(0), true);
      assert.strictEqual(urls.length, 1, 'the one playing is left as it is');
      assert.strictEqual(p.selectAudio(1), true);
      assert.ok(/&lang=hi&sounds=1&name=Hindi&at=1&of=3$/.test(urls[1]), urls[1]);
      assert.strictEqual(v.src, '/api/iptv/hls/one1.m3u8');
      assert.deepEqual(enabled(), [true, false, false], 'nothing is switched under the picture');
      play();
      assert.deepEqual(p.tracks().audio.map(function (x) { return [x.label, x.on]; }), [['EN', false], ['HI', true], ['TA', false]], 'still every track to choose from');
      assert.deepEqual(sounds(), ['reopen hi.2']);
      assert.ok(events.some(function (e) { return e.event === 'sound-ready' && e.why === 'playlist' && e.after >= 0; }));
      assert.strictEqual(events.pop().detail, 'playlist-3');

      p.play(c, false, on);
      assert.strictEqual(v.src, '/api/iptv/hls/one1.m3u8', 'the next visit starts in it');
      play();
      p.stop();

      // The TV's player refuses the playlist in one track: every track at once, and switched in the player.
      events = [];
      p.play(c, false, on);
      v.error = { code: 4 };
      v.onerror();
      assert.strictEqual(v.src.split('?')[0], 'http://cdn.example/all.m3u8');
      assert.ok(urls[urls.length - 1].indexOf('sounds=1') === -1);
      play();
      assert.deepEqual(enabled(), [false, true, false]);
      assert.deepEqual(sounds(), ['refused error', 'in-place hi.2']);
      var asked = urls.length;
      assert.strictEqual(p.selectAudio(2), true);
      assert.deepEqual([urls.length, enabled()], [asked, [false, false, true]], 'not opened again for the next one');
      p.stop();

      // Tracks the playlist does not list, two of them in one language.
      LIST = [{ name: 'Stereo', lang: 'en' }, { name: 'Surround', lang: 'en' }];
      listed = false;
      kept = {};
      p.play({ pl: 'pl1', key: 'muxed' }, false, on);
      play();
      assert.strictEqual(p.selectAudio(1), true);
      play();
      assert.deepEqual(enabled(), [false, true], 'the one picked, not the first in its language');
      p.stop();

      // One with neither language nor name, and a stream that is not HLS.
      LIST = [{ name: '', lang: '' }, { name: '', lang: '' }];
      p.play({ pl: 'pl1', key: 'bare' }, false, on);
      play();
      asked = urls.length;
      assert.strictEqual(p.selectAudio(1), true);
      assert.deepEqual([urls.length, enabled()], [asked, [false, true]]);
      p.stop();
      // Paused, the place is kept.
      LIST = [{ name: 'English', lang: 'en' }, { name: 'Hindi', lang: 'hi' }];
      listed = true;
      kept = {};
      p.play(c, false, on);
      play();
      p.state.paused = true;
      asked = urls.length;
      assert.strictEqual(p.selectAudio(1), true);
      assert.deepEqual([urls.length, enabled()], [asked, [false, true]]);
      p.stop();
    } finally {
      global.setInterval = intervalWas;
      global.clearInterval = clearIntervalWas;
    }
    console.log('  \u2713 an HLS channel opens again in the sound track picked, or is switched where it cannot be');
  })();

  // An HLS channel with no choice of sound track is not asked again, names no more than "stream_5" are not shown, and a pause is kept.
  (function () {
    var kept = {}, urls = [], events = [], reply = null, tvLists = [], paused = 0;
    var intervalWas = global.setInterval, clearIntervalWas = global.clearInterval, timeoutWas = global.setTimeout;
    global.setInterval = function () { return 0; };
    global.clearInterval = function () {};
    // What the player learns is stored after a moment, which this need not wait for.
    global.setTimeout = function () { return 0; };
    var v = { videoWidth: 1920, videoHeight: 1080, readyState: 4, currentTime: 5, buffered: makeRanges([[0, 40]]), load: function () {}, play: function () {}, pause: function () {} };
    var p = homeIptv.create({ storage: { getItem: function (k) { return kept[k] || null; }, setItem: function (k, x) { kept[k] = x; } },
      videoEl: function () { return v; }, holdEl: function () { return null; },
      getJson: function (url, cb) {
        urls.push(url);
        var r = /&sounds=1/.test(url) && reply || {};
        cb({ ok: true, format: 'hls', url: r.url || 'http://cdn.example/all.m3u8', sounds: r.sounds || null, sound: r.sound });
      },
      postJson: function (url, body) { if (url === '/api/iptv/event') events.push(body); },
      isFullOpen: function () { return true; }, releaseVideo: function () {}, wallVideoYield: function () {}, checkProtected: function () {},
      onPauseChange: function () { paused++; } });
    // Plays a channel whose tracks the TV lists so; whether its playlist was asked for a track.
    function visit(key, langs) {
      p.play({ pl: 'pl1', key: key }, false, function () {});
      played(langs);
      return /&sounds=1/.test(urls[urls.length - 1]);
    }
    function played(langs) {
      tvLists = v.audioTracks = langs.map(function (l, i) { return { label: '', language: l, enabled: i === 0 }; });
      v.onplaying();
    }
    try {
      kept['gh-iptv-tracks'] = '{"audio":"hin","text":"off"}';
      // The playlist did not come in time, and the TV's player lists one track.
      assert.deepEqual([visit('slow', ['en']), visit('slow', ['en'])], [true, false]);
      assert.strictEqual(visit('other', ['en', 'hi']), true, 'another channel is asked still');
      assert.strictEqual(visit('other', ['en', 'hi']), true, 'and one that has more, each time');
      // The playlist lists none, though the TV's player has two: the sound inside the video and the playlist's one.
      reply = { sounds: [] };
      assert.deepEqual([visit('single', ['en', 'en']), visit('single', ['en', 'en']), visit('single', ['en', 'en'])], [true, false, false]);
      var asked = urls.length;
      assert.strictEqual(p.selectAudio(1), true);
      assert.deepEqual([urls.length, tvLists[1].enabled], [asked, true], 'switched in the player at once');
      // It has gained a track: asked again from the next visit.
      assert.deepEqual([visit('single', ['en', 'en', 'hi']), visit('single', ['en', 'en', 'hi'])], [false, true]);

      // Names of the encoder's, two tracks in one language and one with none.
      var LIST = [{ name: 'stream_4', lang: 'eng', short: 'en' }, { name: 'stream_5', lang: 'hin', short: 'hi' }, { name: 'stream_6', lang: 'hin', short: 'hi' }, { name: 'Commentary', lang: '' }, { name: 'stream_8', lang: 'und', short: 'und' }];
      reply = { url: '/api/iptv/hls/1.m3u8', sounds: LIST, sound: 1 };
      visit('many', ['hi']);
      assert.deepEqual(p.tracks().audio.map(function (x) { return x.label; }), ['ENG', 'HIN \u00b7 stream_5', 'HIN \u00b7 stream_6', 'Commentary', 'stream_8']);
      assert.strictEqual(visit('many', ['hi']), true, 'opened in one track, the TV lists one: the channel still has more');

      // The sound inside the video listed beside the playlist's own entry for it, as webOS 11 does.
      function shown() { return p.tracks().audio.map(function (x) { return x.lang + (x.on ? ' on' : ''); }); }
      reply = { sounds: [] };
      // webOS 11's browser says that hin and hi are one language. Node 0.10 to 8 do not, so the answer is set here.
      if (typeof Intl === 'undefined') global.Intl = {};
      Intl.getCanonicalLocales = function (c) { return [c === 'hin' ? 'hi' : c]; };
      visit('twice', ['hin', 'hi', 'ben', 'eng']);
      assert.deepEqual(shown(), ['hin on', 'ben', 'eng']);
      assert.strictEqual(p.selectAudio(2), true);
      assert.deepEqual(tvLists.map(function (x) { return x.enabled; }), [false, false, false, true], 'the one shown in that place');
      tvLists[3].enabled = false;
      tvLists[1].enabled = true;
      assert.deepEqual(shown(), ['hi on', 'ben', 'eng'], 'the one playing');
      visit('twice', ['hin', 'hin', 'eng']);
      assert.strictEqual(shown().length, 3, 'two with one code may be different sounds');
      reply = { url: '/api/iptv/hls/1.m3u8', sounds: LIST, sound: 1 };
      kept['gh-iptv-tracks'] = '{"audio":"hin","text":"off"}';
      visit('many', ['hi']);

      // Paused to go on from the archive: the pause is kept, and the archive opens in the track picked.
      p.state.paused = true;
      p.state.livePause = 1234;
      asked = urls.length;
      assert.strictEqual(p.selectAudio(0), true);
      assert.deepEqual([p.state.paused, p.state.livePause, urls.length, paused], [true, 1234, asked, 0]);
      assert.strictEqual(p.tracks().audio[0].on, true);
      assert.strictEqual(events.pop().why, 'archive');
      assert.deepEqual(JSON.parse(kept['gh-iptv-tracks']).ch[0], { id: 'pl1:many', p: 0, l: 'eng', n: 'stream_4', s: 'en' });
      p.playCatchup({ pl: 'pl1', key: 'many' }, { start: 1, end: 2 }, 0, function () {});
      played(['hi', 'en']);
      assert.deepEqual(tvLists.map(function (x) { return x.enabled; }), [false, true], 'though the TV names the language in two letters');

      // Paused in the stream's own window: live again in the track picked.
      visit('many', ['hi']);
      p.state.paused = p.state.dvr = true;
      asked = urls.length;
      reply.sound = 1;
      p.state.sounds.chosen = 0;
      assert.strictEqual(p.selectAudio(1), true);
      assert.deepEqual([p.state.paused, p.state.dvr, urls.length, paused], [false, false, asked + 1, 1]);
      p.stop();
    } finally {
      global.setInterval = intervalWas;
      global.clearInterval = clearIntervalWas;
      global.setTimeout = timeoutWas;
    }
    console.log('  \u2713 a channel with one sound track is not asked again, tracks go by language, and a pause is kept');
  })();

  // Its subtitles: the TV's list, one picked and kept for the next channel, off where the player is covered.
  (function () {
    var posts = [], full = true, covered = false, list = [], own = null, look = { ok: true, picture: true }, timers = [], kept = {};
    var v = { mediaId: 'abcdef0123456789', appendChild: function () {}, load: function () {}, play: function () {} };
    var docWas = global.document, timeoutWas = global.setTimeout, clearWas = global.clearTimeout;
    var intervalWas = global.setInterval, clearIntervalWas = global.clearInterval;
    global.document = { createElement: function () { return { setAttribute: function () {} }; } };
    global.setTimeout = function (fn) { timers.push(fn); return timers.length; };
    global.clearTimeout = function (id) { if (id) timers[id - 1] = null; };
    global.setInterval = function () { return 0; };
    global.clearInterval = function () {};
    function runTimers() { var due = timers; timers = []; due.forEach(function (fn) { if (fn) fn(); }); }
    try {
      var p = homeIptv.create({ storage: { getItem: function (k) { return kept[k] || null; }, setItem: function (k, x) { kept[k] = x; } }, videoEl: function () { return v; }, holdEl: function () { return null; },
        getJson: function (url, cb) { cb(/subs\?media=abcdef0123456789/.test(url) ? { ok: true, text: list, own: /&own=1$/.test(url) ? own : null } : look); },
        postJson: function (url, body, cb) { if (/subs$/.test(url)) { posts.push(body.id); cb({ ok: body.id !== 9 }); } else if (/tune$/.test(url)) cb({ ok: true, tuned: true }); },
        isFullOpen: function () { return full; }, tvTextFits: function () { return !covered; }, releaseVideo: function () {}, wallVideoYield: function () {} });
      var on = function () {}, a = { pl: 'p0', key: 't1', tuner: 'cable' }, b = { pl: 'p0', key: 't2', tuner: 'cable' };
      p.play(a, false, on);
      list = [{ id: 1, lang: 'swe', label: 'Svenska', hoh: false }, { id: 4, lang: 'fin', label: 'Suomi', hoh: true }];
      runTimers();
      assert.deepEqual(p.tracks().text.map(function (x) { return [x.label, x.on]; }), [['Svenska', false], ['Suomi CC', false]]);
      assert.deepEqual(posts, [], 'none where the TV\'s settings pick none');
      assert.strictEqual(p.selectText(1), true);
      assert.deepEqual(posts, [4]);
      assert.strictEqual(p.tracks().text[1].on, true);
      covered = true;
      p.syncTvText();
      covered = false;
      p.syncTvText();
      assert.deepEqual(posts, [4, null, 4], 'away while the guide is over the player');
      p.play(b, false, on);
      assert.deepEqual(p.tracks().text, [], 'the last channel\'s list is not this one\'s');
      assert.deepEqual(posts, [4, null, 4, null]);
      list = [];
      runTimers();
      list = [{ id: 3, lang: 'swe', label: 'Svenska', hoh: false }];
      runTimers();
      list = [{ id: 9, lang: 'fin', label: 'Suomi', hoh: false }];
      runTimers();
      assert.deepEqual(posts, [4, null, 4, null, 9], 'the same language on the next, once the TV lists it');
      assert.strictEqual(p.state.tvTextOn, null, 'refused by the TV');
      list = [{ id: 1, lang: 'fin', label: 'Suomi', hoh: false }, { id: 2, lang: 'fin', label: 'Suomi', hoh: true }];
      runTimers();
      assert.deepEqual(posts, [4, null, 4, null, 9, 2], 'read again, and for the hard of hearing as chosen');
      runTimers();
      assert.strictEqual(timers.length, 0, 'found: no more reads');
      p.selectText(-1);
      assert.strictEqual(posts.pop(), null);
      own = 1;
      p.play(a, false, on);
      runTimers();
      assert.strictEqual(p.state.tvTextOn, null, 'Off is kept, whatever the TV\'s settings');
      kept = { 'gh-iptv-tracks': '{"audio":"fin","text":"off"}' };
      p.play(b, false, on);
      runTimers();
      assert.strictEqual(p.state.tvTextOn, 1, 'before any choice, the one the TV\'s settings pick');
      // Persistent refusals back off and stop instead of looping forever.
      own = 9;
      list = [{ id: 9, lang: 'fin', label: 'Suomi', hoh: false }];
      p.play(a, false, on);
      for (var tries = 0; tries < 20 && timers.length; tries++) runTimers();
      assert.strictEqual(timers.length, 0, 'persistent refusals stop retrying');
      p.stop();
    } finally {
      global.document = docWas;
      global.setTimeout = timeoutWas;
      global.clearTimeout = clearWas;
      global.setInterval = intervalWas;
      global.clearInterval = clearIntervalWas;
    }
    console.log('  \u2713 a TV channel\'s subtitles: chosen, kept for the next channel, and off behind the guide');
  })();

  // One of the TV's own channels: opened by its address, then the next tuned on the same stream.
  (function () {
    var asked = [], gets = [], releases = 0, seen = [], answer = null, look = { ok: true, picture: true, width: 1920, height: 1080 };
    var v = { mediaId: '', kids: [], loads: 0, appendChild: function (s) { this.kids.push(s); }, load: function () { this.loads++; }, play: function () {} };
    var docWas = global.document;
    global.document = { createElement: function () { return { setAttribute: function (k, x) { this[k] = x; } }; } };
    var p = homeIptv.create({ storage: mockStorage, videoEl: function () { return v; }, holdEl: function () { return null; },
      getJson: function (url, cb) { gets.push(url); cb(look); },
      postJson: function (url, body, cb) { if (/tune$/.test(url)) { asked.push(body); cb(answer); } },
      isFullOpen: function () { return true; }, releaseVideo: function () { releases++; }, wallVideoYield: function () {}, pinToken: function () { return 'tok'; } });
    var a = { pl: 'p0', key: 't1', tuner: 'satellite' }, b = { pl: 'p0', key: 't2', tuner: 'satellite' }, on = function (s) { seen.push(s); };
    answer = { ok: true, url: 'tv://7_1' };
    p.play(a, false, on);
    assert.deepEqual(asked[0], { key: 't1', media: '', full: true, token: 'tok' });
    assert.strictEqual(v.kids[0].type, 'service/webos-broadcast');
    assert.strictEqual(v.kids[0].src, 'tv://7_1');
    assert.deepEqual(seen, [], 'not playing until the TV has a picture');
    v.mediaId = 'abcdef0123456789';
    v.onplaying();
    assert.deepEqual(seen, ['playing']);
    assert.ok(/tune\?media=abcdef0123456789$/.test(gets[0]));
    assert.deepEqual(p.state.size, { w: 1920, h: 1080 });
    var before = releases;
    answer = { ok: true, tuned: true };
    p.play(b, false, on);
    assert.strictEqual(asked[1].media, 'abcdef0123456789');
    assert.strictEqual(releases, before, 'the stream stays open');
    assert.strictEqual(v.loads, 1);
    assert.deepEqual(seen, ['playing', 'playing']);
    assert.strictEqual(p.holdTuner({ pl: 'pl1', key: 'x' }), false, 'an internet channel needs its own');
    answer = { ok: false, error: 'lg' };
    p.play(a, false, on);
    assert.strictEqual(seen[2], 'nopicture');
    p.stop();
    assert.strictEqual(p.holdTuner(a), false, 'nothing left to tune on');
    global.document = docWas;
    console.log('  \u2713 the TV\'s own channels open by their address and change on the open stream');
  })();

  // A cable radio service that reports Radio: false and AUDIO_ONLY in the tuner: radio mode instead of LG's Live TV.
  (function () {
    var timers = [], now = 1000, gets = 0;
    var docWas = global.document, nowWas = Date.now, timeoutWas = global.setTimeout, clearWas = global.clearTimeout;
    var intervalWas = global.setInterval, clearIntervalWas = global.clearInterval;
    function schedule(fn, ms) {
      var t = { at: now + (ms || 0), fn: fn, dead: false };
      timers.push(t);
      return t;
    }
    function cancel(t) { if (t) t.dead = true; }
    function advance(ms) {
      var target = now + ms;
      for (;;) {
        var next = null;
        timers.forEach(function (t) { if (!t.dead && t.at <= target && (!next || t.at < next.at)) next = t; });
        if (!next) break;
        next.dead = true;
        now = next.at;
        next.fn();
      }
      now = target;
    }
    function run(audioOnly, audioAfter, total, more) {
      var seen = [];
      timers = []; now = 1000; gets = 0;
      var v = { mediaId: 'abcdef0123456789', appendChild: function () {}, load: function () {}, play: function () {} };
      var p = homeIptv.create({ storage: mockStorage, videoEl: function () { return v; }, holdEl: function () { return null; },
        getJson: function (url, cb) {
          gets++;
          var answer = { ok: true, picture: false };
          if (audioOnly !== undefined && now - 1000 >= (audioAfter || 0)) answer.audioOnly = audioOnly;
          if (more && more.locked) answer.locked = true;
          if (more && now - 1000 >= more.pictureAfter) answer = { ok: true, picture: true, width: 1920, height: 1080 };
          cb(answer);
        },
        postJson: function (url, body, cb) { if (/tune$/.test(url)) cb({ ok: true, url: 'tv://7_1' }); },
        isFullOpen: function () { return true; }, releaseVideo: function () {}, wallVideoYield: function () {} });
      p.play({ pl: 'p0', key: 't1', tuner: 'cable' }, false, function (s) { seen.push(s); });
      if (!more || !more.silent) v.onplaying();
      advance(total || 20500);
      return { p: p, seen: seen, gets: gets };
    }
    global.document = { createElement: function () { return { setAttribute: function (k, x) { this[k] = x; } }; } };
    global.setTimeout = schedule; global.clearTimeout = cancel;
    global.setInterval = function () { return 0; }; global.clearInterval = function () {};
    Date.now = function () { return now; };
    try {
      var radio = run(true, 0, 6500);
      assert.deepEqual(radio.seen, ['playing'], 'AUDIO_ONLY becomes radio instead of handing off');
      assert.strictEqual(radio.p.state.radio, true);
      assert.ok(radio.gets > 1, 'the tuner\'s picture is still checked during the grace period');
      var late = run(true, 11000, 12000);
      assert.deepEqual(late.seen, ['playing'], 'AUDIO_ONLY that arrives after 6 s becomes radio before the handoff waits out');
      assert.strictEqual(late.p.state.radio, true);
      var silent = run(false, 0);
      assert.deepEqual(silent.seen, ['nopicture'], 'a tuner channel with no picture and no AUDIO_ONLY still hands off');
      assert.strictEqual(silent.p.state.radio, false);
      var unknown = run(undefined, 0);
      assert.deepEqual(unknown.seen, ['nopicture'], 'a server that does not say AUDIO_ONLY still hands off');
      assert.strictEqual(unknown.p.state.radio, false);
      var patient = run(false, 0, 19500);
      assert.deepEqual(patient.seen, [], 'nothing is given up before 20 s');
      var card = run(false, 0, 16000, { pictureAfter: 15000 });
      assert.deepEqual(card.seen, ['playing'], 'a CI+ module that needs 15 s gets its picture');
      var pin = run(false, 0, 6500, { locked: true });
      assert.deepEqual(pin.seen, ['nopicture'], 'a channel that wants the TV\'s PIN still goes to LG\'s Live TV after 6 s');
      var quiet = run(false, 0, 19500, { silent: true });
      assert.deepEqual(quiet.seen, [], 'nor one whose stream has not said it plays');
      advance(1000);
      assert.deepEqual(quiet.seen, ['nopicture']);
      [patient, card, pin, quiet].forEach(function (x) { x.p.stop(); });
      radio.p.stop();
      late.p.stop();
      silent.p.stop();
      unknown.p.stop();
    } finally {
      global.document = docWas;
      Date.now = nowWas; global.setTimeout = timeoutWas; global.clearTimeout = clearWas;
      global.setInterval = intervalWas; global.clearInterval = clearIntervalWas;
    }
    console.log('  \u2713 cable radio without a Radio flag enters radio mode, while other pictureless channels still hand off');
  })();

  fakeHold.getContext = function () { return { fillRect: function () {} }; };
  states = [];
  // A provider's channel through the relay plays from its first picture, as over the provider's own link.
  player.play({ pl: 'pl1', key: 'prov' }, false, function (s) { states.push(s); });
  assert.strictEqual(fakeHold.className, '', 'no black cover over a provider\'s channel');
  fakeVideo.onplaying();
  assert.deepEqual(states, ['playing'], 'playing at once, not once the clock moves');
  player.stop();
  states.length = 0;

  player.play({ pl: 'pl1', key: 'tvh' }, false, function (s) { states.push(s); });
  fakeVideo.readyState = 4;
  fakeVideo.onplaying();
  fakeVideo.ontimeupdate();
  fakeVideo.onplaying();
  assert.strictEqual(fakeHold.className, 'on');
  assert.deepEqual(states, []);
  fakeVideo.currentTime = 0.17;
  fakeVideo.ontimeupdate();
  assert.deepEqual(states, ['playing']);
  assert.strictEqual(fakeHold.className, '');
  assert.strictEqual(fakeVideo.ontimeupdate, null);
  player.stop();

  // Run the player's own watch and retry timers without waiting on a real tuner.
  (function () {
    var now = 1000, full = true, tuner = true, radio = false, alternate = false, spare = false, requests = [], events = [], states = [];
    var env = {
      Date: { now: function () { return now; } },
      setInterval: timer, setTimeout: timer, clearTimeout: cancel, clearInterval: cancel
    };
    function timer(fn, ms) { return { fn: fn, ms: ms }; }
    function cancel(t) { if (t) t.cancelled = true; }
    require('vm').runInNewContext(require('fs').readFileSync(require.resolve('../server/assets/home-iptv'), 'utf8'), env);
    var soundEl = null, stationOver = null;
    var p = env.TVWebHomeIptv.create({
      videoEl: function () { return p && p.state.inAudio ? soundEl : fakeVideo; },
      audioEl: function () { return soundEl; },
      isFullOpen: function () { return full; },
      postJson: function (url, b) { if (b.event) events.push(b); },
      getJson: function (url, cb) {
        requests.push(url);
        if (radio) return cb({ ok: true, format: (stationOver || {}).format || 'mp3', url: (stationOver || {}).url || 'http://a.example/live', radio: true });
        if (alternate) return cb({ ok: true, format: 'hls', url: 'https://a.example/live.m3u8', fallback: 'https://b.example/live.m3u8?q=1' });
        cb({ ok: true, format: 'ts', url: '/api/iptv/relay?pl=p1&key=a1', hdhomerun: tuner });
      },
      wallVideoYield: function () {}, releaseVideo: function () {}, checkProtected: function () {}, spare: function () { return spare; }
    });
    function start() {
      states = [];
      p.play({ pl: 'p1', key: 'a1' }, !full, function (s) { states.push(s); });
    }
    function timeout() { now += 13000; p.state.watch.fn(); }
    start();
    timeout();
    assert.equal(events[0].after, 13000);
    assert.equal(events[0].net, fakeVideo.networkState);
    assert.equal(events[0].state, fakeVideo.readyState);
    assert.equal(p.state.retryTimer.ms, 400);
    p.state.retryTimer.fn();
    timeout();
    assert.equal(p.state.retryTimer.ms, 1500);
    p.state.retryTimer.fn();
    timeout();
    assert.deepEqual(states, ['reconnecting', 'reconnecting', 'nopicture']);
    assert.equal(requests.length, 3);
    assert.ok(/retry=1/.test(requests[2]));
    start();
    timeout();
    p.state.retryTimer.fn();
    fakeVideo.onplaying();
    assert.deepEqual(states, ['reconnecting', 'playing']);
    assert.ok(events.some(function (e) { return e.event === 'recovered'; }));
    start();
    timeout();
    var pending = p.state.retryTimer, before = requests.length;
    p.stop();
    assert.ok(pending.cancelled);
    pending.fn();
    assert.equal(requests.length, before);
    // Another source to go to: one reconnect, then that one's turn.
    spare = true;
    requests.length = 0;
    start();
    timeout();
    p.state.retryTimer.fn();
    timeout();
    assert.deepEqual(states, ['reconnecting', 'nopicture']);
    assert.equal(requests.length, 2);
    spare = false;
    full = false;
    start();
    timeout();
    assert.deepEqual(states, ['nopicture']);
    full = true;
    tuner = false;
    start();
    timeout();
    assert.deepEqual(states, ['nopicture']);
    // webOS 4 calls a radio station playing some seconds before its clock starts.
    function run(ms) { for (var end = now + ms; now < end;) { now += 500; p.state.watch.fn(); if (states[states.length - 1] === 'reconnecting') return; } }
    function radioFrom(ready) { fakeVideo.currentTime = 0; fakeVideo.readyState = ready; start(); fakeVideo.onplaying(); }
    radio = true;
    radioFrom(4);
    run(6000);
    assert.deepEqual(states, ['playing'], 'a station yet to start its clock is left to start');
    fakeVideo.currentTime = 1;
    run(500);
    fakeVideo.currentTime = 2;
    run(500);
    run(4000);
    assert.deepEqual(states, ['playing', 'reconnecting'], 'one that stops once playing is reconnected in 3 s');
    radioFrom(4);
    run(9000);
    assert.deepEqual(states, ['playing', 'reconnecting'], 'one that never starts is reconnected');
    radioFrom(2);
    run(4000);
    assert.deepEqual(states, ['playing', 'reconnecting'], 'and one with nothing to play in 3 s');
    /*
     * Where the page gives an <audio> for stations (webOS 3), one plays in it and the
     * <video> is left alone; stopped, or followed by a TV channel, it is let go.
     */
    var gone = [], sound = { muted: true, play: function () { gone.push('play'); }, pause: function () { gone.push('pause'); },
      load: function () { gone.push('load'); }, removeAttribute: function (n) { gone.push('no ' + n); delete sound.src; } };
    soundEl = sound;
    fakeVideo.src = 'untouched';
    start();
    assert.equal(sound.src, 'http://a.example/live', 'a station plays in the <audio>');
    assert.equal(sound.muted, false);
    assert.equal(fakeVideo.src, 'untouched', 'and not in the <video>');
    sound.onplaying();
    assert.deepEqual(states, ['playing']);
    assert.equal(p.state.inAudio, true);
    gone = [];
    sound.onerror();
    assert.deepEqual(gone, ['pause', 'no src', 'load'], 'a station that fails is let go before it is opened again');
    p.state.retryTimer.fn();
    assert.equal(sound.src.split('?')[0], 'http://a.example/live', 'and is opened again in the <audio>');
    gone = [];
    radio = false;
    start();
    assert.deepEqual(gone, ['pause', 'no src', 'load'], 'a TV channel after it stops the station');
    assert.equal(sound.onplaying, null);
    assert.equal(p.state.inAudio, false);
    assert.equal(fakeVideo.src, '/api/iptv/relay?pl=p1&key=a1', 'and plays in the <video>');
    stationOver = { format: 'ts', url: '/api/iptv/relay?pl=p1&key=r1' };
    radio = true;
    start();
    assert.equal(p.state.inAudio, false, 'a tuner\'s station, with a black picture of its own, stays in the <video>');
    stationOver = soundEl = null;
    start();
    assert.equal(fakeVideo.src, 'http://a.example/live', 'every other TV plays stations in the <video>');
    console.log('  \u2713 a station plays in an <audio> where the page gives one, and lets it go');
    radio = false;
    alternate = true;
    start();
    assert.equal(fakeVideo.src, 'https://a.example/live.m3u8');
    timeout();
    p.state.retryTimer.fn();
    assert.equal(fakeVideo.src, 'https://b.example/live.m3u8?q=1');
    fakeVideo.onerror();
    p.state.retryTimer.fn();
    assert.equal(fakeVideo.src.split('?')[0], 'https://a.example/live.m3u8', 'return to the primary if the backup fails');
    fakeVideo.onerror();
    assert.deepEqual(states, ['reconnecting', 'reconnecting', 'stopped']);
    start();
    assert.equal(fakeVideo.src, 'https://a.example/live.m3u8');
    fakeVideo.onerror();
    p.state.retryTimer.fn();
    assert.equal(fakeVideo.src, 'https://b.example/live.m3u8?q=1');
    fakeVideo.onplaying();
    assert.deepEqual(states, ['reconnecting', 'playing']);
    assert.equal(JSON.stringify(events).indexOf('b.example'), -1);
    full = false;
    start();
    timeout();
    assert.deepEqual(states, ['nopicture']);
    start();
    fakeVideo.onplaying();
    assert.equal(requests[requests.length - 1].indexOf('full=1'), -1);
    full = true;
    p.promote();
    fakeVideo.onerror();
    p.state.retryTimer.fn();
    assert.ok(requests[requests.length - 1].indexOf('full=1') !== -1);
    assert.equal(fakeVideo.src, 'https://b.example/live.m3u8?q=1', 'a preview opened full screen can use its backup');
    p.stop();
    console.log('  ✓ HDHomeRun startup retries twice, recovers, and cancels on stop');
  })();

  // 4. home.html applies chosen accent & text colours to home-iptv.css (guide, player, channel list).
  (function () {
    var fs = require('fs');
    var path = require('path');
    var vm = require('vm');
    var homeHtml = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
    var iptvCss = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home-iptv.css'), 'utf8');
    assert.ok(homeHtml.indexOf("cssReq.open('GET', '/assets/home-iptv.css'") !== -1, 'home.html fetches home-iptv.css into an inline style');
    assert.ok(homeHtml.indexOf("st.id = 'iptv-look'") !== -1, 'home.html creates #iptv-look style element');
    var mHex = homeHtml.match(/function hexRgb\([\s\S]*?\n  \}/);
    var mShade = homeHtml.match(/function shade\([\s\S]*?\n  \}/);
    var mRgba = homeHtml.match(/function rgbaStr\([\s\S]*?\n  \}/);
    var mSwap = homeHtml.match(/function swapColours\([\s\S]*?\n  \}/);
    assert.ok(mHex && mShade && mRgba && mSwap, 'colour swap helpers present in home.html');
    var sandbox = {};
    vm.runInNewContext([mHex[0], mShade[0], mRgba[0], mSwap[0]].join('\n'), sandbox);
    var pure = sandbox.swapColours(iptvCss, { text: '#ffffff', accent: '#ffffff' }, '');
    assert.strictEqual(pure.indexOf('#e9ad55'), -1, 'Pure white theme replaces every hardcoded amber #e9ad55 in home-iptv.css');
    assert.ok(pure.indexOf('#gNow{position:absolute;top:102px;width:10px;height:10px;margin-left:-5px;border-radius:50%;background:#ffffff;') !== -1, '#gNow dot uses white accent');
    assert.ok(pure.indexOf('#gTabs.focus span.on{color:#ffffff;border-bottom-color:#ffffff;') !== -1, 'focused guide tab uses white accent');
    assert.ok(pure.indexOf('#d8443a') !== -1, 'recording red indicator stays red');
    var green = sandbox.swapColours(iptvCss, { text: '#ece7df', accent: '#30de61' }, '');
    assert.strictEqual(green.indexOf('#e9ad55'), -1, 'Green accent replaces every #e9ad55 in home-iptv.css');
    assert.ok(green.indexOf('#guide .gc.focus{background:#f5f6f7;color:#111214;box-shadow:inset 0 0 0 2px #30de61}') !== -1, 'guide cell focus outline takes chosen accent');
    console.log('  \u2713 home.html applies chosen accent and text colours to home-iptv.css');
  })();

  console.log('ALL test-home-iptv.js assertions passed!\n');
}, 25);
