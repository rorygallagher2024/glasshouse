/*
 * home-iptv.js - IPTV stream and MPEG-TS MSE player for Glasshouse Home.
 *
 * Manages one live stream at a time in Home's preview <video>: native TV
 * playback for HLS, timeshift recordings and fallback streams, mpegts.js
 * (/assets/vendor/mpegts.js) over /api/iptv/relay for MPEG-TS channels, and
 * MPEG-DASH with its DRM through home-iptv-dash.js.
 *
 * Strict ES5: the TV's browser on webOS 3 and 4 parses nothing newer.
 */
(function (root) {
  var STREAM_START_MS = 12000;
  // The picture not moving this long is a stall, whatever events the <video> sent;
  // sooner with nothing buffered past it: every stall logged on a provider's
  // stream had under a second buffered, so waiting longer only kept it frozen.
  var STALL_MS = 8000;
  var STALL_EMPTY_MS = 3000;
  // A hole in what is buffered is stepped over after this long, before reconnecting.
  var NUDGE_MS = 2500;
  /*
   * The picture stopped with more than KICK_AHEAD_S buffered past it: the
   * decoder, not the network. A G3 (webOS 10) held one still for 9 s on 19.5 s
   * buffered before the stall reconnect; mpegts.js was seen doing the same.
   * Home's own player is stepped on after KICK_MS and reopened after FROZEN_MS;
   * the TV's player keeps the stall rule below.
   */
  var KICK_AHEAD_S = 1;
  var KICK_MS = 1500;
  // Buffered seconds below which Home's player holds for a refill.
  var REFILL_LOW_S = 0.5;
  var KICK_EVERY_MS = 30000;
  var FROZEN_MS = 4000;
  /*
   * Home's own player holds the picture when its buffer runs dry, until it has
   * a cushion again: playing on at the browser's tenth of a second stutters
   * again at the next hiccup. Each time a channel runs dry its cushion grows,
   * over reconnects and, through cushionMemo, the next visit; it halves after
   * CUSHION_CLEAN_MS of clean play. The hold plays on after REFILL_SOME_MS
   * once the base is there, so a grown cushion is no long wait. The numbers,
   * and those of the start below, are TiviBro's (player.js, MIT).
   */
  var REFILL_SOME_MS = 4000;
  var REFILL_MAX_S = 18;
  /*
   * Nothing arriving in a hold for REFILL_DRY_MS: a new connection, which
   * comes with a burst. Longer on a channel seen sending in bursts, a third
   * more than its longest gap, up to REFILL_DRY_MAX_MS, and not in a
   * connection's first REFILL_DRY_MAX_MS: reconnected at 4 s, a stream sent
   * as a 10 s piece every 10 s lost the piece that was about to come.
   */
  var REFILL_DRY_MS = 4000;
  var REFILL_DRY_MAX_MS = 12000;
  var CUSHION_CLEAN_MS = 180000;
  /*
   * Before the picture starts, Home's player buffers this many seconds of the
   * stream (cushionMemo: fewer for a provider whose channels seldom run dry,
   * more for one whose do), and a preview at most PREVIEW_PREBUFFER_S; it
   * starts anyway after START_WAIT_MS and a second for each second asked.
   */
  var PREVIEW_PREBUFFER_S = 1.2;
  var START_WAIT_MS = 4000;
  /*
   * A stream arriving slower than it plays: over TRICKLE_MS its buffered end
   * moved at under TRICKLE_RATE of real time with something every
   * TRICKLE_GAP_MS, and the cushion is nearly gone. Reopened before it runs
   * out, at most once in TRICKLE_EVERY_MS.
   */
  var TRICKLE_MS = 30000;
  var TRICKLE_RATE = 0.5;
  var TRICKLE_GAP_MS = 6000;
  var TRICKLE_EVERY_MS = 120000;
  /*
   * Far more buffered than a live channel sends ahead (a burst of 10 to 40 s,
   * then real time): a placeholder that is a file sent faster than real time,
   * which put minutes of 1080p in memory within seconds (TiviBro issue #76).
   * Reading stops, what is buffered plays, and it is reopened near the end.
   * Less on a TV with 1 GB of memory or less.
   */
  var AHEAD_MAX_S = 180;
  var AHEAD_MAX_SMALL_S = 60;
  var AHEAD_REOPEN_S = 2;

  /*
   * Reconnects in a row before giving up. A live channel reopens at the live
   * point. A provider's CDN was seen sending nothing for 30 to 50 s at a time,
   * so one that has played gets about a minute; one that never has gets two,
   * as a one-stream account can refuse a channel change for a moment.
   */
  var RETRIES_FIRST = 2;
  var RETRIES_PLAYING = 8;
  // With another source to go to (deps.spare): about two seconds of reconnects, or five for one that played.
  var RETRIES_SPARE = 1;
  var RETRIES_SPARE_PLAYING = 3;
  var RETRY_WAIT_MS = [400, 1500, 3000, 5000, 8000, 10000];
  // Playing this long since the last reconnect, a stream has all its reconnects back.
  var STEADY_MS = 30000;
  // Out of reconnects, a channel that played: every 6 s for 3 minutes, then every 15 s, for 20 minutes.
  var SLOW_FAST_MS = 6000;
  var SLOW_FAST_FOR_MS = 3 * 60000;
  var SLOW_EVERY_MS = 15000;
  var SLOW_FOR_MS = 20 * 60000;
  // The network down: looked at again this often, without using a reconnect.
  var OFFLINE_WAIT_MS = 3000;
  var WATCH_MS = 500;
  // A tuner channel's picture: how often it is asked for, how long it may take (a CI+ module can need over 6 s,
  // most of all after standby), and the wait for the decoder.
  var TUNER_LOOK_MS = 250;
  var TUNER_PICTURE_MS = 20000;
  // No longer where the TV has its answer: a station it calls AUDIO_ONLY, or a channel that wants the TV's PIN.
  var TUNER_ANSWERED_MS = 6000;
  var TUNER_HANDOFF_MS = 300;

  var SWAP_DROPS = 2;
  var SWAP_DROPS_MS = 180000;
  var SWAP_MAX = 3;
  var SWAP_MAX_MS = 600000;
  var FREEZES_MS = 600000;

  var CUSHION_KEY = 'gh.iptvCushion';
  var CUSHION_CHANNELS = 300;
  var CUSHION_OLD_MS = 30 * 86400000;
  var CUSHION_HALF_MS = 20 * 3600000;
  // A provider is judged after 3 channel starts and 15 minutes watched; until then, 2 s.
  var CUSHION_STARTS = 3;
  var CUSHION_JUDGE_MS = 15 * 60000;
  var CUSHION_LEARNING_S = 2;
  // Runs dry per hour watched, below max: seconds buffered before the picture starts.
  var CUSHION_LEVELS = [{ max: 0.5, pre: 0.8 }, { max: 3, pre: 2 }, { max: 8, pre: 4 }, { max: Infinity, pre: 6 }];

  var MPEGTS_SRC = '/assets/vendor/mpegts.js';

  function aheadMax() {
    var m = 0;
    try { m = /** @type {any} */ (navigator).deviceMemory || 0; } catch (e) {}
    return m && m <= 1 ? AHEAD_MAX_SMALL_S : AHEAD_MAX_S;
  }

  // Stops mpegts.js reading, keeping what it buffered: its own pause for lazy loading, internal in 1.8.
  function mseStopReading(m) {
    var e = m && m._player_engine;
    if (!e || typeof e._onRequestPauseTransmuxer !== 'function') return false;
    try { e._onRequestPauseTransmuxer(); return true; } catch (x) { return false; }
  }

  // Seconds buffered past the picture, and the start of the next buffered range after a hole.
  function bufferedAhead(v) {
    var b = v.buffered, ct = v.currentTime, out = { ahead: 0, next: -1, end: 0 };
    try {
      for (var i = 0; i < b.length; i++) {
        if (b.end(i) > out.end) out.end = b.end(i);
        if (b.start(i) <= ct + 0.05 && b.end(i) > ct) out.ahead = b.end(i) - ct;
        else if (b.start(i) > ct && out.next < 0) out.next = b.start(i);
      }
    } catch (e) {}
    return out;
  }

  /*
   * What Home's player learns, kept in this page's storage (TiviBro's
   * playmemo.js): per channel, the extra cushion it earned by running dry,
   * the kind of stream (HLS or MPEG-TS) it last played as where that was not
   * its own, and whether an HLS channel's playlist has no choice of sound track;
   * per playlist, how often its channels run dry for each hour watched, which
   * sets the seconds buffered before the picture starts and the refill's base.
   * The counts halve every 20 hours watched, so it follows a provider that
   * changes; a channel not played for 30 days is forgotten.
   */
  function createCushionMemo(storage, opts) {
    var data = null, timer = null;
    var saveDelayMs = opts && typeof opts.saveDelayMs === 'number' ? opts.saveDelayMs : 3000;
    function getStore() {
      if (storage !== undefined) return storage;
      try { return typeof window !== 'undefined' ? window.localStorage : null; } catch (e) { return null; }
    }
    function load() {
      if (data) return data;
      try {
        var st = getStore();
        data = JSON.parse((st && st.getItem(CUSHION_KEY)) || 'null');
      } catch (e) { data = null; }
      if (!data || typeof data !== 'object' || !data.ch || !data.pl) data = { ch: {}, pl: {} };
      return data;
    }
    function save() {
      if (timer) return;
      timer = setTimeout(function () {
        timer = null;
        var d = load(), now = Date.now();
        var keys = Object.keys(d.ch).filter(function (k) { return now - d.ch[k].t < CUSHION_OLD_MS; });
        keys.sort(function (a, b) { return d.ch[b].t - d.ch[a].t; });
        var kept = {};
        keys.slice(0, CUSHION_CHANNELS).forEach(function (k) { kept[k] = d.ch[k]; });
        d.ch = kept;
        try {
          var st = getStore();
          if (st) st.setItem(CUSHION_KEY, JSON.stringify(d));
        } catch (e) {}
      }, saveDelayMs);
    }
    // A channel's entry, { b: extra cushion, f: 'hls' or 'ts', s: soleSound's, t: last changed }; kept while it says anything.
    function channel(id, b, f, s) {
      var d = load(), e = d.ch[id] || { b: 0, f: '', t: 0 };
      if (e.b === b && e.f === f && e.s === s) return;
      e.b = b;
      e.f = f;
      // Undefined, it is left out of what is stored.
      e.s = s;
      e.t = Date.now();
      if (b > 0 || f || s !== undefined) d.ch[id] = e;
      else if (d.ch[id]) delete d.ch[id];
      save();
    }
    function entry(id) {
      var e = load().ch[id];
      return e && Date.now() - e.t < CUSHION_OLD_MS ? e : null;
    }
    function provider(pl) {
      var d = load();
      return d.pl[pl] || (d.pl[pl] = { n: 0, dry: 0, ms: 0 });
    }
    return {
      // Seconds buffered before the picture starts, for a playlist's channels.
      prebuffer: function (pl) {
        var x = load().pl[pl];
        if (!x || x.n < CUSHION_STARTS || x.ms < CUSHION_JUDGE_MS) return CUSHION_LEARNING_S;
        var rate = x.dry / (x.ms / 3600000);
        for (var i = 0; i < CUSHION_LEVELS.length; i++) if (rate < CUSHION_LEVELS[i].max) return CUSHION_LEVELS[i].pre;
        return CUSHION_LEARNING_S;
      },
      boost: function (id) { var e = entry(id); return e ? +e.b || 0 : 0; },
      setBoost: function (id, s) { var e = entry(id); channel(id, Math.round(s * 10) / 10, e ? e.f : '', e ? e.s : undefined); },
      format: function (id) { var e = entry(id); return e && (e.f === 'hls' || e.f === 'ts') ? e.f : ''; },
      setFormat: function (id, f) { var e = entry(id); channel(id, e ? e.b : 0, f || '', e ? e.s : undefined); },
      // For an HLS channel whose playlist has no choice of sound track, how many the TV's player listed then; -1 where that is not known.
      soleSound: function (id) { var e = entry(id); return e && typeof e.s === 'number' ? e.s : -1; },
      setSoleSound: function (id, n) { var e = entry(id); channel(id, e ? e.b : 0, e ? e.f : '', n < 0 ? undefined : n); },
      started: function (pl) { provider(pl).n++; save(); },
      ranDry: function (pl) { provider(pl).dry++; save(); },
      watched: function (pl, ms) {
        var x = provider(pl);
        x.ms += ms;
        if (x.ms > CUSHION_HALF_MS) {
          x.ms /= 2;
          x.dry /= 2;
          x.n = Math.max(Math.min(x.n, CUSHION_STARTS), Math.ceil(x.n / 2));
        }
        save();
      }
    };
  }

  /*
   * A stream's sound and subtitle tracks, where the TV's own player lists
   * them (audioTracks, textTracks: an HLS stream's alternative sound and
   * WebVTT subtitles). An MPEG-TS stream's are read by the server's relay.
   * The language last chosen is kept on the TV and taken again where a later
   * stream has it: "" for the stream's own sound, and "off" for no subtitles.
   * A channel whose sound was chosen has that choice kept too (ch: its id to
   * { p: PID, l: language, n: an HLS track's name, s: its language in two
   * letters, as the TV may list it }), which goes before the language.
   */
  var CHANNEL_PICKS = 60;
  var TRACKS_KEY = 'gh-iptv-tracks';
  function createTracks(storage) {
    function getStore() {
      if (storage !== undefined) return storage;
      try { return typeof window !== 'undefined' ? window.localStorage : null; } catch (e) { return null; }
    }
    function prefs() {
      var d = null;
      try { var st = getStore(); d = JSON.parse((st && st.getItem(TRACKS_KEY)) || 'null'); } catch (e) {}
      return d && typeof d === 'object' ? d : { audio: '', text: 'off' };
    }
    function setPref(kind, lang) {
      var d = prefs();
      d[kind] = lang;
      // Choosing a sound track stores the default 'off' too, which nobody chose.
      if (kind === 'text') d.textChosen = true;
      try { var st = getStore(); if (st) st.setItem(TRACKS_KEY, JSON.stringify(d)); } catch (e) {}
    }
    function channelPick(id) {
      var ch = prefs().ch;
      if (ch && Array.isArray(ch)) for (var i = 0; i < ch.length; i++) if (ch[i].id === id) return ch[i];
      return null;
    }
    // The newest first, and only so many.
    function keepChannel(id, pid, lang, name, short) {
      if (!id) return;
      var ch = prefs().ch;
      ch = (Array.isArray(ch) ? ch : []).filter(function (c) { return c && c.id !== id; });
      /** @type {{ id: string, p: number, l: string, n?: string, s?: string }} */
      var pick = { id: id, p: pid || 0, l: lang || '' };
      if (name) pick.n = name;
      if (short && short !== lang) pick.s = short;
      ch.unshift(pick);
      setPref('ch', ch.slice(0, CHANNEL_PICKS));
    }
    function audioList(v) {
      var out = [], at = v && v.audioTracks;
      for (var i = 0; at && i < at.length; i++) out.push({ track: at[i], label: at[i].label || '', lang: at[i].language || '', on: !!at[i].enabled });
      return out;
    }
    // Subtitles and captions; metadata tracks are the stream's own business.
    function textList(v) {
      var out = [], tt = v && v.textTracks;
      for (var i = 0; tt && i < tt.length; i++) {
        if (tt[i].kind !== 'subtitles' && tt[i].kind !== 'captions') continue;
        out.push({ track: tt[i], label: tt[i].label || '', lang: tt[i].language || '', on: tt[i].mode === 'showing' });
      }
      return out;
    }
    function langOf(t) { return String(t.lang || t.label || '').toLowerCase(); }
    function pickAudio(list, i) {
      // Enabling one first: a TV's player left with none enabled went silent rather than choosing.
      list[i].track.enabled = true;
      for (var j = 0; j < list.length; j++) if (j !== i) list[j].track.enabled = false;
    }
    function pickText(list, i) {
      for (var j = 0; j < list.length; j++) list[j].track.mode = j === i ? 'showing' : 'disabled';
    }
    return {
      // The sound language chosen last ('' for the stream's own), and set from a server's list.
      preferredAudio: function () { return prefs().audio || ''; },
      setAudioPref: function (lang) { setPref('audio', lang); },
      // The language a track is kept by: its own, else its name.
      langOf: langOf,
      // What was chosen on this channel: { p: PID or 0, l: language, '' for the stream's own, n: name }, or null.
      channelPick: channelPick,
      keepChannel: keepChannel,
      // The subtitle language chosen last ('off' for none), and set from a server's list.
      preferredText: function () { return prefs().text || 'off'; },
      textChosen: function () { var p = prefs(); return p.textChosen === true || (!!p.text && p.text !== 'off'); },
      // hoh: the one for the hard of hearing was chosen, where the list tells them apart (a TV channel's).
      preferredHoh: function () { return prefs().hoh === true; },
      setTextPref: function (lang, hoh) { setPref('text', lang); if (hoh !== undefined) setPref('hoh', hoh); },
      list: function (v) { return { audio: audioList(v), text: textList(v) }; },
      // A sound track chosen from the list; false where there is no such track.
      selectAudio: function (v, i, id) {
        var list = audioList(v);
        if (!list[i]) return false;
        pickAudio(list, i);
        setPref('audio', i === 0 ? '' : langOf(list[i]));
        keepChannel(id, 0, i === 0 ? '' : langOf(list[i]));
        return true;
      },
      // Subtitles chosen from the list, -1 for none; false where there is no such track.
      selectText: function (v, i) {
        var list = textList(v);
        if (i !== -1 && !list[i]) return false;
        pickText(list, i);
        setPref('text', i === -1 ? 'off' : langOf(list[i]));
        return true;
      },
      // The languages last chosen, where this stream has them; the sound left alone with soundSet. place: where the
      // one picked in this visit is, among tracks a language alone does not tell apart. Gives the place of a sound track switched to, else -1.
      applyPreferred: function (v, id, soundSet, place) {
        var p = prefs(), a = audioList(v), tx = textList(v), i, own = channelPick(id), want = own ? own.l : p.audio, switched = -1;
        if (want && a.length > 1 && !soundSet) {
          var fits = function (t) { return !!t && (langOf(t) === want || (!!own && !!own.s && langOf(t) === own.s)); }, best = -1;
          for (i = 0; i < a.length && best === -1; i++) if (own && own.n && fits(a[i]) && a[i].label === own.n) best = i;
          if (best === -1 && typeof place === 'number' && fits(a[place])) best = place;
          for (i = 0; i < a.length && best === -1; i++) if (fits(a[i])) best = i;
          if (best !== -1 && !a[best].on) { pickAudio(a, best); switched = best; }
        }
        if (p.text && p.text !== 'off') {
          for (i = 0; i < tx.length; i++) if (langOf(tx[i]) === p.text) { if (!tx[i].on) pickText(tx, i); break; }
        } else if (tx.length) pickText(tx, -1);
        return switched;
      }
    };
  }

  function createHomeIptvPlayer(deps) {
    deps = deps || {};
    var cushionMemo = createCushionMemo(deps.storage);
    // DASH channels' player (home-iptv-dash.js), loaded before this file; null where it did not load.
    var rootDash = /** @type {any} */ (root).TVWebHomeIptvDash;
    var dash = deps.dash || (rootDash ? rootDash.create() : null);
    var tracks = createTracks(deps.storage);
    /*
     * Once a stream plays: the languages chosen before, taken where it has
     * them, and what it offers, into the log, as which TVs list tracks for
     * which streams is still being learnt.
     */
    function tracksReady(gen) {
      var v = deps.videoEl();
      if (!v || gen !== tvStream.gen || tvStream.tracksSeen === gen) return;
      tvStream.tracksSeen = gen;
      var switched = tracks.applyPreferred(v, tvStream.item.pl + ':' + tvStream.item.key, !!tvStream.sounds, tvStream.soundWant ? tvStream.soundWant.at : undefined);
      var l = tracks.list(v);
      if (switched !== -1) soundEvent('in-place', l.audio[switched], switched);
      learnSoleSound(l.audio.length);
      if (!tvStream.serverTracks) {
        // Opened in one sound track: the player lists that one, the playlist this many.
        return streamEvent('tracks', { audio: l.audio.length, text: l.text.length, listed: v.audioTracks ? 'yes' : 'no',
          detail: tvStream.sounds ? 'playlist-' + tvStream.sounds.list.length : '' });
      }
      var it = tvStream.item;
      /*
       * A channel recorded for Pause answers from the recording's tap, which
       * reads the tables when Home asks and may still be reading them: an
       * empty answer on a recording is asked for again a few times, so the
       * Blue list and the chosen language arrive without another press.
       */
      function read(tried) {
        deps.getJson('/api/iptv/tracks?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key), function (r) {
          if (gen !== tvStream.gen) return;
          tvStream.serverAudio = r && r.ok && r.audio ? { audio: r.audio, chosen: r.chosen } : null;
          tvStream.serverText = r && r.ok && r.text ? r.text : [];
          if (!tvStream.serverText.length && tvStream.timeshift && tried < 3) return setTimeout(function () { read(tried + 1); }, 1500);
          // The subtitle language chosen last, where the channel's teletext has it.
          var want = tracks.preferredText();
          if (!tvStream.subsPage && want !== 'off') {
            for (var i = 0; i < tvStream.serverText.length; i++) if (tvStream.serverText[i].lang === want) { startSubs(tvStream.serverText[i].page); break; }
          }
          streamEvent('tracks', { audio: tvStream.serverAudio ? tvStream.serverAudio.audio.length : 0, text: tvStream.serverText.length, listed: 'relay' });
        });
      }
      read(0);
    }

    function serverTextList() {
      return tvStream.serverText.map(function (x) {
        // CC for subtitles for the hard of hearing; on the badge, teletext (TXT) or pictures (DVB).
        return { label: (x.lang || '').toUpperCase() + (x.hoh ? ' CC' : ''), lang: x.lang || '', codec: x.dvb ? 'DVB' : 'TXT', page: x.page, on: x.page === tvStream.subsPage };
      });
    }

    function selectServerText(i) {
      var list = serverTextList();
      if (i === -1) {
        stopSubs();
        tracks.setTextPref('off');
        return true;
      }
      if (!list[i]) return false;
      startSubs(list[i].page);
      tracks.setTextPref(list[i].lang);
      return true;
    }

    /*
     * A channel's teletext or DVB subtitles (lib/iptv-teletext and
     * lib/iptv-dvbsub through the relay), asked for every SUBS_POLL_MS and shown at their PTS. The TV's
     * player counts its time either along the stream's PTS or from the first
     * one: near the relay's latest PTS it is the first, else it is added to
     * the relay's first (base). A cue shows until the next, an empty page
     * clears it, and none shows for longer than SUBS_MAX_S.
     */
    var SUBS_POLL_MS = 700, SUBS_DRAW_MS = 200, SUBS_MAX_S = 12, SUBS_KEEP = 60;
    var PTS_WRAP = 8589934592;
    function ptsDiff(a, b) { return ((a - b) % PTS_WRAP + PTS_WRAP * 1.5) % PTS_WRAP - PTS_WRAP / 2; }
    function startSubs(page) {
      stopSubs();
      tvStream.subsPage = page;
      tvStream.subs = { cues: [], since: 0, run: 0, base: -1, latest: -1, mode: '' };
      pollSubs();
      tvStream.subsPoll = setInterval(pollSubs, SUBS_POLL_MS);
      tvStream.subsDraw = setInterval(drawSubs, SUBS_DRAW_MS);
    }
    function stopSubs() {
      clearInterval(tvStream.subsPoll);
      clearInterval(tvStream.subsDraw);
      tvStream.subsPoll = tvStream.subsDraw = null;
      tvStream.subsPage = '';
      tvStream.subs = null;
      if (deps.showSubs) deps.showSubs(null);
    }
    function pollSubs() {
      var it = tvStream.item, sb = tvStream.subs, page = tvStream.subsPage;
      if (!it || !sb) return;
      deps.getJson('/api/iptv/subs?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key) + '&page=' + page + '&since=' + sb.since, function (r) {
        if (tvStream.subs !== sb || !r || !r.ok) return;
        // A new relay (the channel opened again) counts its cues from 1 again.
        if (r.run !== sb.run) { sb.run = r.run; sb.cues = []; sb.since = 0; }
        (r.cues || []).forEach(function (c) { if (c.seq > sb.since) { sb.cues.push(c); sb.since = c.seq; } });
        if (sb.cues.length > SUBS_KEEP) sb.cues = sb.cues.slice(-SUBS_KEEP);
        sb.base = r.base;
        sb.latest = r.latest;
      });
    }
    function drawSubs() {
      var sb = tvStream.subs, v = deps.videoEl();
      if (!sb || !v || sb.latest < 0 || (!tvStream.playing && !tvStream.paused)) return deps.showSubs && deps.showSubs(null);
      var t = Math.round(v.currentTime * 90000), now;
      // Home's own player always counts from the first.
      var mode = tvStream.engine !== 'mse' && Math.abs(ptsDiff(t, sb.latest)) < 120 * 90000 ? 'pts' : 'start';
      if (mode !== sb.mode) { sb.mode = mode; streamEvent('subs', { detail: mode }); }
      now = mode === 'pts' ? t % PTS_WRAP : (sb.base + t) % PTS_WRAP;
      var cue = null;
      for (var i = sb.cues.length - 1; i >= 0; i--) if (ptsDiff(now, sb.cues[i].pts) >= 0) { cue = sb.cues[i]; break; }
      // Lines of teletext, or DVB's pictures with how long they may stay (lib/iptv-dvbsub).
      var full = cue && (cue.lines ? cue.lines.length : cue.images.length);
      var show = full && ptsDiff(now, cue.pts) < (cue.hold || SUBS_MAX_S) * 90000 ? (cue.lines || cue) : null;
      if (deps.showSubs) deps.showSubs(show);
    }

    /*
     * The subtitles of one of the TV's own channels (lib/tuner-subtitles). The TV
     * draws them, over the whole screen and whatever the page shows, so they are on
     * only while deps.tvTextFits says the player has the screen to itself.
     */
    // The waits before each read of the list after a channel is tuned.
    var TV_TEXT_MS = [1500, 1500, 2000, 3000, 5000, 8000, 13000];
    function tvTextUrl() { return '/api/iptv/tune/subs?media=' + encodeURIComponent(tunerMedia()) + (tracks.textChosen() ? '' : '&own=1'); }
    function tvApp() { return String((root.PalmSystem && root.PalmSystem.identifier) || '').split(' ')[0]; }
    function tvTextFits() { return !!tunerMedia() && !tvStream.radio && deps.isFullOpen() && (!deps.tvTextFits || deps.tvTextFits()); }
    // Read into tvStream.tvText, then done().
    function readTvText(done) {
      var gen = tvStream.gen;
      if (!tunerMedia()) return done();
      deps.getJson(tvTextUrl(), function (r) {
        if (gen !== tvStream.gen) return;
        tvStream.tvText = r && r.ok && r.text ? r.text : [];
        tvStream.tvTextOwn = r && typeof r.own === 'number' ? r.own : null;
        done();
      });
    }
    // A channel just tuned has its list some seconds after its picture, and not always all of it at once.
    function findTvText(tried) {
      clearTimeout(tvStream.tvTextTimer);
      if (tried >= TV_TEXT_MS.length) return;
      tvStream.tvTextTimer = setTimeout(function () {
        readTvText(function () {
          syncTvText();
          var found = tracks.textChosen() && tracks.preferredText() === 'off' ? tvStream.tvText.length : tvStream.tvTextOn !== null;
          if (!found) findTvText(tried + 1);
        });
      }, TV_TEXT_MS[tried]);
    }
    function askTvText(id) {
      if (tvStream.tvTextOn === id) return;
      tvStream.tvTextOn = id;
      var media = tunerMedia(), gen = tvStream.gen;
      if (!media) return;
      deps.postJson('/api/iptv/tune/subs', { media: media, id: id, app: tvApp() }, function (r) {
        if (gen !== tvStream.gen || tvStream.tvTextOn !== id) return;
        if (id === null || (r && r.ok)) {
          if (id !== null) tvStream.tvTextFails = 0;
          return;
        }
        // Refused, as one from the channel before is: read the list again with backoff and stop once retries run out.
        tvStream.tvTextOn = null;
        tvStream.tvTextFails++;
        findTvText(tvStream.tvTextFails);
      });
    }
    // The one to show: the one picked on this channel, else in the language chosen last, for the hard of hearing or not as
    // then. Before any choice, the one the TV's own subtitle settings pick, as in LG's Live TV.
    function wantedTvText() {
      var want = tracks.preferredText(), hoh = tracks.preferredHoh(), first = null, exact = null;
      if (!tracks.textChosen()) return tvStream.tvTextOwn;
      if (want === 'off') return null;
      for (var i = 0; i < tvStream.tvText.length; i++) {
        var x = tvStream.tvText[i];
        if (x.id === tvStream.tvTextPick) return x.id;
        if (x.lang !== want) continue;
        if (first === null) first = x.id;
        if (exact === null && x.hoh === hoh) exact = x.id;
      }
      return exact === null ? first : exact;
    }
    function syncTvText() {
      if (tunerMedia()) askTvText(tvTextFits() ? wantedTvText() : null);
    }
    function tvTextList() {
      return tvStream.tvText.map(function (x) {
        return { label: x.label + (x.hoh ? ' CC' : ''), lang: x.lang, codec: x.txt ? 'TXT' : 'DVB', on: x.id === tvStream.tvTextOn };
      });
    }
    function selectTvText(i) {
      var x = tvStream.tvText[i];
      if (i !== -1 && !x) return false;
      tvStream.tvTextPick = x ? x.id : null;
      tracks.setTextPref(x ? x.lang : 'off', !!x && x.hoh);
      syncTvText();
      return true;
    }
    // Before the stream goes to another channel, or ends.
    function endTvText() {
      clearTimeout(tvStream.tvTextTimer);
      askTvText(null);
      tvStream.tvText = [];
      tvStream.tvTextOwn = tvStream.tvTextPick = null;
      tvStream.tvTextFails = 0;
    }

    // A server's sound tracks as the band and menu show them, the one playing on.
    function serverAudioList() {
      var sa = tvStream.serverAudio, out = [];
      if (!sa) return out;
      var on = -1;
      for (var i = 0; i < sa.audio.length; i++) if (sa.audio[i].pid === sa.chosen) on = i;
      for (i = 0; i < sa.audio.length; i++) {
        var a = sa.audio[i], name = (a.lang || '').toUpperCase();
        // AD for a description for the visually impaired; the codec goes on the list's badge.
        if (a.ad) name += ' AD';
        out.push({ label: name, lang: a.lang || '', codec: a.codec || '', on: on === -1 ? i === 0 : i === on });
      }
      return out;
    }

    /*
     * One of a server's sound tracks, chosen from the list: the channel opened
     * again asking for it, the last picture held meanwhile. False where there is
     * no such track; the one already playing is left as it is.
     */
    function selectServerAudio(next) {
      var list = serverAudioList(), sa = tvStream.serverAudio, it = tvStream.item;
      if (!list[next] || !it) return false;
      if (list[next].on) return true;
      tvStream.audioPick = sa.audio[next].pid;
      sa.chosen = tvStream.audioPick;
      tracks.setAudioPref(next === 0 ? '' : list[next].lang);
      tracks.keepChannel(it.pl + ':' + it.key, next === 0 ? 0 : tvStream.audioPick, next === 0 ? '' : list[next].lang);
      streamEvent('sound', { detail: (list[next].lang || 'und') + '.' + tvStream.audioPick });
      if (!switchRecordingSound()) reopenLiveSound();
      return true;
    }

    // Into the log: how a sound track was taken, and which.
    function soundEvent(how, track, i) {
      streamEvent('sound', { why: how, detail: (tracks.langOf(track).replace(/[^0-9a-z]/g, '').slice(0, 12) || 'und') + '.' + (i + 1) });
    }

    /*
     * An HLS channel opened in one of its sound tracks (lib/iptv-hls pickSound):
     * all its playlist lists, that one on. Shown by language, as the TV lists
     * them, since a playlist's names may be no more than "stream_5"; by name
     * too where two share a language, and alone where there is none.
     */
    function playlistSounds() {
      var list = tvStream.sounds.list;
      function language(x) { var l = String(x.lang || '').toUpperCase(); return l === 'UND' ? '' : l; }
      return list.map(function (x, i) {
        var lang = language(x), name = x.name || '';
        var shared = list.some(function (o, j) { return j !== i && language(o) === lang; });
        return { label: !lang ? name : shared && name ? lang + ' \u00b7 ' + name : lang,
          lang: x.lang || '', name: name, short: x.short || '', on: i === tvStream.sounds.chosen };
      });
    }

    // A language code in its shortest form ("hin" as "hi"), where the browser can tell (not webOS 4's Chrome 53).
    function shortestCode(lang) {
      var code = String(lang || '').toLowerCase();
      try { return /** @type {any} */ (Intl).getCanonicalLocales(code)[0] || code; } catch (e) { return code; }
    }
    /*
     * The sound tracks the TV's player lists, to choose from. webOS 11 lists the
     * sound inside an HLS channel's video ("hin") as well as the playlist's
     * entry for it ("hi"): one of the two is shown, the one playing where one
     * is. Two with the same code are kept, as they may be different sounds.
     */
    function eachSoundOnce(list) {
      var first = list[0], twin = -1;
      if (!first || !first.lang) return list;
      for (var i = 1; i < list.length; i++) {
        if (list[i].label !== first.label || list[i].lang.toLowerCase() === first.lang.toLowerCase() || shortestCode(list[i].lang) !== shortestCode(first.lang)) continue;
        if (twin !== -1) return list;
        twin = i;
      }
      if (twin === -1) return list;
      var hidden = list[twin].on && !first.on ? first : list[twin];
      return list.filter(function (t) { return t !== hidden; });
    }

    /*
     * Remembers an HLS channel whose playlist has no choice of sound track, as
     * reading it takes 0.8 s or more at each start: the server found none, or
     * the TV's player lists one. The player listing more than it did then means
     * the channel has gained some, and the playlist is read again.
     */
    function learnSoleSound(count) {
      var it = tvStream.item;
      if (!it || tvStream.engine !== 'native' || tvStream.format !== 'HLS' || tvStream.sounds || tvStream.onBackup || tvStream.catchup) return;
      var id = it.pl + ':' + it.key, known = cushionMemo.soleSound(id);
      if (tvStream.noChoice || count === 1) cushionMemo.setSoleSound(id, count);
      else if (known !== -1 && count > known) cushionMemo.setSoleSound(id, -1);
    }

    /*
     * A sound track from the list of an HLS, DASH or archive stream. A live HLS
     * channel opens again in it: switched while it plays, LG's player has to
     * line the new sound up with the picture it has buffered. Where that would
     * lose a place (an archive, a pause or a move in the stream's own window),
     * the playlist has no choice of track or could not be had in one, or the
     * track has neither language nor name to ask for it by, it is switched in
     * the player. Already opened in one track, the player has no other to switch
     * to: a pause that goes on from the archive is kept, as the archive opens in
     * the track kept here, and one in the stream's own window ends at live.
     */
    function selectPlayerAudio(i) {
      var v = deps.videoEl(), it = tvStream.item, opened = !!tvStream.sounds, list = opened ? playlistSounds() : tracks.list(v).audio;
      // i: the place in the list as shown.
      if (!opened) i = list.indexOf(eachSoundOnce(list)[i]);
      if (!it || !list[i]) return false;
      var id = it.pl + ':' + it.key, lang = tracks.langOf(list[i]), keepsPlace = !!tvStream.catchup || tvStream.paused || tvStream.dvr;
      if (!opened && (!lang || tvStream.engine !== 'native' || tvStream.format !== 'HLS' || tvStream.plainSound || keepsPlace || list.length <= cushionMemo.soleSound(id))) {
        soundEvent('in-place', list[i], i);
        return tracks.selectAudio(v, i, id);
      }
      if (list[i].on) return true;
      tracks.setAudioPref(i === 0 ? '' : lang);
      tracks.keepChannel(id, 0, lang, opened ? list[i].name : list[i].label, list[i].short);
      if (tvStream.livePause || tvStream.archiveBehind > 0) {
        tvStream.sounds.chosen = i;
        tvStream.soundWant = null;
        soundEvent('archive', list[i], i);
        return true;
      }
      cushionMemo.setSoleSound(id, -1);
      tvStream.soundWant = { at: i, of: list.length };
      soundEvent('reopen', list[i], i);
      tvStream.paused = tvStream.dvr = false;
      tvStream.soundAt = Date.now();
      reopenLiveSound();
      if (keepsPlace && deps.onPauseChange) deps.onPauseChange();
      return true;
    }

    function reopenLiveSound() {
      var it = tvStream.item;
      var cb = tvStream.onState;
      clearInterval(tvStream.watch);
      tvStream.watch = null;
      tvStream.playing = false;
      var gen = ++tvStream.gen;
      if (tvStream.everPlayed) holdFrame();
      releaseVideo(true);
      tvStream.item = it;
      tvStream.onState = cb;
      openTvStream(gen);
    }

    // Which page a lease is from, and how many it has sent: the server tells the later by it.
    var pageId = Date.now(), leases = 0;
    /*
     * One stream at a time, through the preview's <video>. Each start bumps the
     * generation, which strands any reply, timer or retry from the last; the
     * last is torn down completely before the next opens.
     */
    // muted: the stream's own, kept here so a recovery reopens it as it is shown now.
    // timeshift: played from the server's recording, which can pause (lib/iptv-timeshift);
    // behindMs: time spent paused since the live point; left: seconds the recording can still hold the pause.
    var tvStream = { gen: 0, claim: -1, item: null, format: '', playing: false, watch: null, onState: null, leaseTimer: null,
      muted: true, retryTimer: null, tries: 0, everPlayed: false, lostAt: 0, openedAt: 0, full: false,
      recordingClock: 0, soundResume: null, recordingPlace: null,
      timeshift: false, liveStream: null, pauseJob: null, paused: false, pausedAt: 0, behindMs: 0, capacity: null, tsTimer: null, tsUrl: '', noPauseAt: 0,
      // livePause: when live TV was paused to go on from the playlist's own archive (catch-up); archiveBehind: seconds
      // back Rewind has asked for, from live, before the archive opens; dvr: paused or moved in the stream's own DVR window.
      livePause: 0, archiveBehind: 0, dvr: false,
      // seekTo: seconds behind live the next open starts at; seekTarget: where left and right are heading; kept: seconds the stick holds.
      seekTo: null, seekTarget: null, seekTimer: null, kept: null,
      // engine: 'mse' (Home's own player, mpegts.js) or 'native' (the TV's); mse: the mpegts.js player.
      engine: '', mse: null,
      // size: a tuner channel's picture as the TV gives it, { w, h }.
      size: null,
      // inAudio: a radio station playing in the page's <audio> (deps.audioEl) rather than its <video>.
      inAudio: false,
      pastCache: false, account: false, switchable: false, output: '', outputs: [], radio: false, boost: 0, boostAt: 0, starved: false, trickleAt: 0,
      slowSince: 0, gapMax: 0, as: '', drops: [], swaps: [], swapFrom: '', noSwap: false, halfSwitched: false,
      // catchup: a programme from the archive playing, { start, end, title, base }; base: seconds into it the address starts at.
      catchup: null,
      // tracksSeen: the generation whose tracks were last looked at.
      tracksSeen: -1,
      /*
       * A tuner's channel, played through the relay, which reads its sound tracks
       * and keeps the one chosen (lib/iptv-tsaudio): serverTracks set, serverAudio
       * its list ({ audio: [{ pid, lang, codec, ad }], chosen }), audioPick the PID
       * chosen in this visit.
       */
      serverTracks: false, serverAudio: null, audioPick: 0,
      /*
       * An HLS channel opened in one sound track: sounds, { list: [{ name, lang }], chosen }, null where it opened with all.
       * soundWant: the place of the one picked in this visit, { at, of }; soundsPlayed: it has played so; plainSound: it would
       * not, so not again in this visit; soundAt: when a track was picked, until it plays; noChoice: its playlist lists none to choose from.
       */
      sounds: null, soundWant: null, soundsPlayed: false, plainSound: false, soundAt: 0, noChoice: false,
      // A tuner channel's teletext subtitle pages ([{ page, lang, hoh }]), the one shown, and what is read of it.
      serverText: [], subsPage: '', subs: null, subsPoll: null, subsDraw: null,
      // One of the TV's own channels: its subtitles as the TV lists them, and the ids of the one it draws, the one picked here and the one its settings pick.
      tvText: [], tvTextOn: null, tvTextOwn: null, tvTextPick: null, tvTextTimer: null, tvTextFails: 0 };

    /*
     * Home's own player for MPEG-TS (mpegts.js, assets/vendor): it reads the
     * stream through the server's relay and feeds the TV's decoder through Media
     * Source Extensions, so starting, stalls and freezes are Home's to handle
     * rather than the TV player's. Loaded on the first channel that can use it.
     * A channel it cannot play goes to the TV's player for the rest of the visit.
     */
    var mpegtsLoad = { state: 0, waiting: [] };
    var nativeOnly = {};
    function withMpegts(cb) {
      if (mpegtsLoad.state === 2) return cb(true);
      if (mpegtsLoad.state < 0) return cb(false);
      mpegtsLoad.waiting.push(cb);
      if (mpegtsLoad.state === 1) return;
      mpegtsLoad.state = 1;
      var el = document.createElement('script');
      var done = function (ok) {
        mpegtsLoad.state = ok ? 2 : -1;
        var w = mpegtsLoad.waiting;
        mpegtsLoad.waiting = [];
        w.forEach(function (f) { f(ok); });
      };
      el.onload = function () { done(true); };
      el.onerror = function () { done(false); };
      el.src = MPEGTS_SRC;
      document.head.appendChild(el);
    }
    function mseUsable() {
      var m = typeof window !== 'undefined' ? /** @type {any} */ (window).mpegts : null;
      try { return !!(window.MediaSource && m && m.getFeatureList().mseLivePlayback); } catch (e) { return false; }
    }
    // True when a channel's decoding failures in Home's player reach two, which sends it to the TV's.
    var mseFailures = {};
    function mseRefusedOnce(it, detail) {
      var id = it.pl + ':' + it.key;
      mseFailures[id] = (mseFailures[id] || 0) + 1;
      if (mseFailures[id] < 2) return false;
      nativeOnly[id] = true;
      streamEvent('native', { detail: detail });
      return true;
    }
    // Home's own players let go: mpegts.js, and a DASH channel's Shaka player and DRM client.
    function releaseMse() {
      if (dash) dash.release();
      var m = tvStream.mse;
      tvStream.mse = null;
      if (!m) return;
      try { m.destroy(); } catch (e) {}
    }

    /*
     * The last picture, held while a live channel reconnects, rather than a
     * black screen (TiviBro's): copied to a canvas over the video until the
     * picture is back. Only where the frame can be read: one the TV draws on a
     * plane of its own comes out black, and another site's cannot be copied.
     */
    function holdFrame() {
      var v = deps.videoEl(), c = deps.holdEl ? deps.holdEl() : null;
      if (!v || !c || !v.videoWidth || v.readyState < 2) return false;
      try {
        var sc = Math.min(1, 960 / v.videoWidth), w = Math.max(2, Math.round(v.videoWidth * sc)), h = Math.max(2, Math.round(v.videoHeight * sc));
        c.width = w;
        c.height = h;
        var g = c.getContext('2d');
        g.drawImage(v, 0, 0, w, h);
        var d = g.getImageData(0, 0, w, h).data, lit = 0, step = Math.max(4, Math.floor(d.length / 4 / 400)) * 4;
        for (var i = 0; i < d.length && lit <= 8; i += step) if (d[i] + d[i + 1] + d[i + 2] > 48) lit++;
        if (lit <= 8) return false;
        c.className = 'on';
        return true;
      } catch (e) { return false; }
    }
    function releaseHold() {
      var c = deps.holdEl ? deps.holdEl() : null;
      if (c) c.className = '';
    }

    var openingMute = null;
    function restoreOpeningMute() {
      if (openingMute === null) return;
      deps.videoEl().muted = openingMute;
      openingMute = null;
    }

    /*
     * A station goes to the page's <audio> where deps.audioEl gives one (webOS 3,
     * home-iptv-ui.js). A tuner's station stays in the <video>: it comes as
     * MPEG-TS, with a black picture of its own.
     */
    function playsInAudio(r) {
      return r.radio === true && !r.relay && r.format !== 'ts' && r.format !== 'dash' && !!deps.audioEl && !!deps.audioEl();
    }
    function releaseAudio() {
      if (!tvStream.inAudio) return;
      var a = deps.videoEl();
      tvStream.inAudio = false;
      a.onplaying = a.onerror = a.ontimeupdate = a.onloadedmetadata = a.onended = a.onresize = null;
      try { a.pause(); } catch (e) {}
      a.removeAttribute('src');
      // Emptied and loaded, it closes its connection, as the <video> does.
      try { a.load(); } catch (e) {}
    }

    function releaseVideo(keepWall) {
      releaseAudio();
      try { deps.releaseVideo(keepWall); }
      finally { restoreOpeningMute(); }
    }

    function stopTvStream() {
      stopPauseJob();
      stopSubs();
      endTvText();
      releaseHold();
      tvStream.gen++;
      clearTimeout(tvStream.retryTimer);
      tvStream.retryTimer = null;
      clearTimeout(tvStream.radioCheck);
      tvStream.radioCheck = null;
      clearInterval(tvStream.watch);
      tvStream.watch = null;
      tvStream.item = null;
      tvStream.playing = false;
      tvStream.onState = null;
      tvStream.lostAt = 0;
      tsReset();
      releaseVideo();
      lease(false);
    }

    function tsReset() {
      clearTimeout(tvStream.tsTimer);
      tvStream.tsTimer = null;
      tvStream.timeshift = false;
      tvStream.liveStream = null;
      tvStream.paused = false;
      tvStream.behindMs = 0;
      tvStream.capacity = null;
      tvStream.tsUrl = '';
      tvStream.recordingClock = 0;
      tvStream.soundResume = tvStream.recordingPlace = null;
      clearTimeout(tvStream.seekTimer);
      tvStream.seekTimer = null;
      tvStream.seekTo = tvStream.seekTarget = tvStream.kept = null;
      tvStream.catchup = null;
      tvStream.livePause = tvStream.archiveBehind = 0;
      tvStream.dvr = false;
    }

    /*
     * Background refreshes wait while this lasts (lib/iptv), and while it says
     * full screen, LG's idle screen saver stays held off (lib/idlesaver): the
     * TV's media state does not see a stream in this page's <video>. Paused,
     * it is not: a still picture is what the screen saver is for.
     */
    function lease(on) {
      clearInterval(tvStream.leaseTimer);
      tvStream.leaseTimer = null;
      var send = function () {
        var full = on && deps.isFullOpen() && !tvStream.paused;
        var body = { on: on, full: full, open: on && deps.isFullOpen(), radio: !!(full && tvStream.radio), page: pageId, n: ++leases };
        if (body.open && tvStream.item && !tvStream.catchup) body.channel = tvStream.item.pl + ':' + tvStream.item.key;
        deps.postJson('/api/iptv/lease', body, function (r) {
          if (r && deps.onLease) deps.onLease(r);
        });
      };
      send();
      if (on) tvStream.leaseTimer = setInterval(send, 60000);
    }

    // Into the server's log: what a drop was and whether it came back.
    function streamEvent(event, detail) {
      var it = tvStream.item;
      if (!it) return;
      var v = deps.videoEl(), q = null;
      if (v) try { q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null; } catch (e) {}
      var body = { event: event, pl: it.pl, key: it.key, format: tvStream.format, full: !!deps.isFullOpen(), tries: tvStream.tries };
      if (v && v.videoWidth) body.size = v.videoWidth + 'x' + v.videoHeight;
      if (q) body.dropped = q.droppedVideoFrames;
      if (tvStream.engine) body.engine = tvStream.engine;
      if (dash && dash.label()) body.drm = dash.label();
      for (var k in detail) if (detail.hasOwnProperty(k)) body[k] = detail[k];
      deps.postJson('/api/iptv/event', body);
    }

    /*
     * Plays it in the <video>; onState(state, detail) hears 'playing',
     * 'reconnecting', 'nopicture' (no frame in time), 'stopped' (reconnecting
     * gave up) and 'failed'.
     * The URL is asked for fresh each time: an Xtream live link redirects to a
     * token that expires.
     */
    function playTvStream(it, muted, onState) {
      if (it.tuner) return playTuner(it, muted, onState);
      stopTvStream();
      var gen = tvStream.gen;
      freshStream(it, muted, onState);
      lease(true);
      openTvStream(gen);
    }

    // What is known of a stream, as a new one starts.
    function freshStream(it, muted, onState) {
      tvStream.item = it;
      tvStream.tries = 0;
      tvStream.everPlayed = false;
      tvStream.pastCache = false;
      tvStream.onBackup = false;
      tvStream.account = false;
      tvStream.switchable = false;
      tvStream.output = '';
      tvStream.outputs = [];
      tvStream.radio = false;
      tvStream.bitrate = 0;
      tvStream.codec = '';
      tvStream.serverTracks = false;
      tvStream.sounds = tvStream.soundWant = null;
      tvStream.soundsPlayed = tvStream.plainSound = false;
      tvStream.soundAt = 0;
      tvStream.serverAudio = null;
      tvStream.audioPick = 0;
      tvStream.serverText = [];
      // The cushion this channel earned (cushionMemo), kept over its reconnects.
      tvStream.boost = cushionMemo.boost(it.pl + ':' + it.key);
      tvStream.boostAt = Date.now();
      // starved: the last reconnect was for want of data, so the next start waits for more.
      tvStream.starved = false;
      tvStream.trickleAt = 0;
      tvStream.slowSince = 0;
      // The longest wait between two arrivals seen on the channel in this visit.
      tvStream.gapMax = 0;
      /*
       * as: the channel's other kind of stream (HLS or MPEG-TS), asked for in
       * place of its own, from what played it last time (cushionMemo) or a
       * switch in this visit. swapFrom: the kind switched from, until the new one
       * has played; noSwap: no more switching on this visit.
       */
      tvStream.as = cushionMemo.format(it.pl + ':' + it.key);
      tvStream.drops = [];
      tvStream.swaps = [];
      tvStream.swapFrom = '';
      tvStream.noSwap = false;
      tvStream.halfSwitched = false;
      tvStream.onState = onState;
      tvStream.muted = !!muted;
      // The full-screen player, which the server may give a recording it can pause.
      tvStream.full = !muted;
      tvStream.size = null;
    }

    /*
     * One of the TV's own channels (lib/iptv-tuner), through its tuner. The
     * next one is tuned on the stream already open, as LG's Live TV does: on
     * an OLED65B8SLC (webOS 4.4.3) its sound came after 1.1 s, against 1.5
     * to 1.7 s with a new source. The <video> says it plays at once, with a
     * picture or without, so the server asks the TV for the picture, and one
     * that never comes is 'nopicture'.
     */
    function tunerMedia() {
      var v = deps.videoEl();
      return tvStream.item && tvStream.item.tuner && v && v.mediaId ? String(v.mediaId) : '';
    }
    // Channel up and down between two of them: the picture stays until the next one is tuned. False when it cannot.
    function holdTuner(next) {
      if (!next || !next.tuner || !tunerMedia()) return false;
      endTvText();
      tvStream.gen++;
      clearTimeout(tvStream.retryTimer);
      tvStream.playing = false;
      tvStream.claim = tvStream.gen;
      return true;
    }
    function playTuner(it, muted, onState) {
      var media = tunerMedia(), v = deps.videoEl();
      if (!holdTuner(it)) stopTvStream();
      var gen = tvStream.gen, startedAt = Date.now(), tries = 0;
      var mine = function () { return gen === tvStream.gen; };
      freshStream(it, muted, onState);
      tvStream.engine = 'tuner';
      tvStream.format = '';
      tvStream.radio = it.radio === true;
      v.muted = tvStream.muted;
      v.defaultMuted = tvStream.muted;
      lease(true);
      // The server read a station's AUDIO_ONLY state from the TV: no picture is right for it.
      var audioOnly = false, locked = false;
      var none = function () {
        if (!mine()) return;
        streamEvent('gave-up', { why: 'nopicture', after: Date.now() - startedAt });
        if (tvStream.onState) tvStream.onState('nopicture');
      };
      var shown = function (r) {
        tvStream.playing = tvStream.everPlayed = true;
        tvStream.size = r && r.width ? { w: r.width, h: r.height } : null;
        if (deps.isFullOpen()) streamEvent('started', { after: Date.now() - startedAt });
        tvStream.onState('playing');
        if (tvTextFits()) findTvText(0);
      };
      var look = function () {
        if (!mine()) return;
        // Sound alone is all a radio station has.
        if (tvStream.radio) return shown(null);
        var again = function () {
          var waited = Date.now() - startedAt;
          if (waited > TUNER_ANSWERED_MS && audioOnly) {
            tvStream.radio = true;
            lease(true);
            return shown(null);
          }
          if (waited > (locked ? TUNER_ANSWERED_MS : TUNER_PICTURE_MS)) return none();
          tvStream.retryTimer = setTimeout(look, TUNER_LOOK_MS);
        };
        var id = tunerMedia();
        if (!id) return again();
        deps.getJson('/api/iptv/tune?media=' + encodeURIComponent(id), function (r) {
          if (!mine()) return;
          // null: this TV does not say, so the <video> is believed.
          if (r && r.ok && r.picture !== false) return shown(r);
          if (r && r.ok) { audioOnly = r.audioOnly === true; locked = r.locked === true; }
          again();
        });
      };
      var open = function (url) {
        if (!mine()) return;
        startedAt = Date.now();
        audioOnly = locked = false;
        var asked = tries, failed = function () {
          if (!mine() || asked !== tries) return;
          if (tries++) return none();
          tvStream.playing = false;
          clearTimeout(tvStream.retryTimer);
          releaseVideo(true);
          tvStream.retryTimer = setTimeout(function () { open(url); }, TUNER_HANDOFF_MS);
        };
        var s = document.createElement('source'), looking = false;
        s.setAttribute('type', 'service/webos-broadcast');
        s.setAttribute('src', url);
        s.onerror = v.onerror = failed;
        v.onplaying = function () {
          if (!mine() || looking) return;
          looking = true;
          look();
        };
        v.appendChild(s);
        v.load();
        var played = v.play();
        if (played && played.then) played.then(null, function () {});
        // One that never says it plays is given up as one with no picture is.
        tvStream.retryTimer = setTimeout(function () { if (!looking) none(); }, TUNER_PICTURE_MS);
      };
      deps.postJson('/api/iptv/tune', { key: it.key, media: media, full: !!deps.isFullOpen(), token: deps.pinToken ? deps.pinToken() : '' }, function (r) {
        if (!mine()) return;
        if (!r || !r.ok) return none();
        startedAt = Date.now();
        if (r.tuned) return look();
        if (media) releaseVideo(true);
        // The background video may hold the TV's decoder: a moment for it to let go.
        var yielded = deps.wallVideoYield();
        tvStream.claim = gen;
        // After a DASH channel's Shaka player has gone, whose end empties the <video>.
        var go = function () { if (dash) dash.whenIdle(function () { open(r.url); }); else open(r.url); };
        if (yielded) tvStream.retryTimer = setTimeout(go, TUNER_HANDOFF_MS);
        else go();
      });
    }

    var pauseSequence = 0;

    function startPause() {
      var live = tvStream.liveStream, it = tvStream.item, v = deps.videoEl();
      if (!live || !live.pauseOnDemand || !it || !tvStream.playing || !deps.isFullOpen()) return false;
      var ahead = bufferedAhead(v).ahead;
      var job = { attempt: pageId.toString(36) + (++pauseSequence).toString(36), url: '', opening: true, play: false,
        returning: false, held: false, ahead: ahead, startedAt: Date.now(), endPromptUntil: 0 };
      tvStream.pauseJob = job;
      tvStream.paused = true;
      tvStream.pausedAt = job.startedAt;
      tvStream.behindMs = ahead * 1000;
      v.pause();
      job.held = holdFrame();
      deps.postJson('/api/iptv/pause', { action: 'start', attempt: job.attempt, pl: it.pl, key: it.key,
        as: live.output, audio: live.audio, lang: live.lang, ahead: ahead }, function (r) {
        if (job !== tvStream.pauseJob) {
          if (r && r.ok) deps.postJson('/api/iptv/pause', { action: 'stop', attempt: job.attempt });
          return;
        }
        if (job.returning) return;
        if (!r || !r.ok || !r.url) return pauseFailed();
        job.url = r.url;
        // Opening bumps the stream generation, so let an active scrub finish first.
        if (tvStream.seekTarget === null && (job.held || job.play || tvStream.seekTo !== null)) reopenPause();
      });
      return true;
    }

    function stopPauseJob() {
      var job = tvStream.pauseJob;
      if (!job) return;
      tvStream.pauseJob = null;
      deps.postJson('/api/iptv/pause', { action: 'stop', attempt: job.attempt });
    }

    function resumePause() {
      var job = tvStream.pauseJob;
      if (!job || !job.opening || job.returning || !tvStream.paused) return false;
      job.play = true;
      if (job.url && (!tvStream.timeshift || tvStream.seekTo !== null)) reopenPause();
      return true;
    }

    function pauseFailed() {
      tvStream.noPauseAt = Date.now();
      if (tvStream.timeshift) return returnLive();
      resumeLiveVideo();
    }

    function resumeLiveVideo() {
      var soundChanged = tvStream.pauseJob && tvStream.pauseJob.soundChanged;
      stopPauseJob();
      tvStream.paused = false;
      tvStream.behindMs = 0;
      tvStream.seekTo = null;
      tvStream.capacity = null;
      clearTimeout(tvStream.tsTimer);
      tvStream.tsTimer = null;
      releaseHold();
      if (soundChanged) reopenLiveSound();
      else {
        var playing = deps.videoEl().play();
        if (playing && playing.then) playing.then(null, function () {});
      }
      lease(true);
      if (deps.onPauseChange) deps.onPauseChange();
    }

    function returnLive() {
      var job = tvStream.pauseJob;
      if (!job) return false;
      if (!job.returning) {
        if (!tvStream.timeshift) {
          resumeLiveVideo();
          return true;
        }
        job.returning = true;
        tvStream.behindMs = 0;
        tvStream.seekTo = tvStream.soundResume = null;
        tvStream.paused = false;
        reopenPause();
      }
      return true;
    }

    function reopenPause() {
      var job = tvStream.pauseJob;
      if (!job.held) job.held = holdFrame();
      reopenRecording();
    }

    function seekRecording(behind, paused) {
      if (behind === 0) paused = false;
      tvStream.paused = paused;
      tvStream.pausedAt = paused ? Date.now() : 0;
      tvStream.behindMs = behind * 1000;
      tvStream.seekTo = behind;
      tvStream.soundResume = null;
      streamEvent(behind ? 'seek' : 'live', {});
      var job = tvStream.pauseJob;
      if (job && job.opening && !job.returning) {
        job.play = !paused;
        if (!job.url) return;
        return reopenPause();
      }
      reopenRecording();
    }

    function switchRecordingSound() {
      var job = tvStream.pauseJob;
      if ((!tvStream.timeshift && !job) || (job && job.returning)) return false;
      if (!tvStream.timeshift) {
        job.soundChanged = true;
        return true;
      }
      if (tvStream.playing) {
        tvStream.recordingPlace = null;
        tvStream.soundResume = Math.max(0, Math.round(((deps.videoEl().currentTime || 0) - tvStream.recordingClock) * 1000));
        if (job) job.held = job.held || holdFrame();
        else holdFrame();
      } else {
        var place = tvStream.recordingPlace;
        if (place && tvStream.seekTo === null && tvStream.soundResume === null) {
          tvStream.seekTo = place.seekTo;
          tvStream.soundResume = place.resume;
        }
        if (tvStream.seekTo === null && tvStream.soundResume === null) tvStream.soundResume = 0;
      }
      reopenRecording(true);
      return true;
    }

    /** @param {boolean} [switchingSound] */
    function reopenRecording(switchingSound) {
      var gen = ++tvStream.gen;
      clearTimeout(tvStream.tsTimer);
      clearTimeout(tvStream.seekTimer);
      clearTimeout(tvStream.retryTimer);
      clearInterval(tvStream.watch);
      tvStream.tsTimer = tvStream.seekTimer = tvStream.retryTimer = tvStream.watch = null;
      tvStream.seekTarget = tvStream.capacity = null;
      tvStream.playing = false;
      releaseVideo(true);
      lease(true);
      openTvStream(gen, switchingSound);
    }

    function finishPauseOpening(job, v, seekTo) {
      job.opening = false;
      tvStream.behindMs = seekTo === null ? Math.round(job.ahead * 1000) : seekTo * 1000;
      if (!job.play) v.pause();
      else {
        if (seekTo === null) tvStream.behindMs += Date.now() - tvStream.pausedAt;
        tvStream.paused = false;
      }
      restoreOpeningMute();
      lease(true);
      if (deps.onPauseChange) deps.onPauseChange();
    }

    function showPlayingFrame(v, gen, job, radio) {
      if (!job || !job.held || radio) return releaseHold();
      // The native player's playing event can precede picture motion.
      var firstPictureTime = v.currentTime;
      v.ontimeupdate = function () {
        if (gen !== tvStream.gen || tvStream.paused || v.currentTime <= firstPictureTime || v.readyState < 2) return;
        v.ontimeupdate = null;
        job.held = false;
        releaseHold();
      };
    }

    function liveWithSound(stream, pid, lang) {
      if (stream.tracks !== 'relay' || (stream.audio === pid && stream.lang === lang)) return stream;
      function withSound(url) {
        var hashAt = url.indexOf('#'), hash = hashAt < 0 ? '' : url.slice(hashAt);
        var base = hashAt < 0 ? url : url.slice(0, hashAt), queryAt = base.indexOf('?');
        var args = (queryAt < 0 ? '' : base.slice(queryAt + 1)).split('&').filter(function (arg) {
          return arg && !/^(?:audio|lang)=/.test(arg);
        });
        if (pid) args.push('audio=' + pid);
        if (lang) args.push('lang=' + encodeURIComponent(lang));
        return (queryAt < 0 ? base : base.slice(0, queryAt)) + (args.length ? '?' + args.join('&') : '') + hash;
      }
      var updated = {};
      Object.keys(stream).forEach(function (key) { updated[key] = stream[key]; });
      updated.url = withSound(stream.url);
      if (stream.relay) updated.relay = withSound(stream.relay);
      return updated;
    }

    /** @param {boolean} [switchingSound] */
    function openTvStream(gen, switchingSound) {
      var it = tvStream.item;
      var say = function (s, d) { if (gen === tvStream.gen && tvStream.onState) tvStream.onState(s, d); };
      // The sound track picked in this visit, else the one kept for the channel, else the language chosen last (lib/iptv-tsaudio).
      var own = tracks.channelPick(it.pl + ':' + it.key), wantPid = tvStream.audioPick || (own ? own.p : 0), wantLang = own ? own.l : tracks.preferredAudio();
      var sound = (wantPid ? '&audio=' + wantPid : '') + (wantLang ? '&lang=' + encodeURIComponent(wantLang) : '');
      // An HLS channel in that track alone, by its name and place too, as a TV may not give the languages as the playlist does.
      if (wantLang && !tvStream.plainSound && cushionMemo.soleSound(it.pl + ':' + it.key) === -1) {
        sound += '&sounds=1' + (own && own.n ? '&name=' + encodeURIComponent(own.n) : '') +
          (tvStream.soundWant ? '&at=' + tvStream.soundWant.at + '&of=' + tvStream.soundWant.of : '');
      }
      var pauseJob = tvStream.pauseJob;
      function open(r, status, no) {
        if (gen !== tvStream.gen) return;
        // no: a refusal's body, for its reason.
        if (!r || !r.ok || !r.url) return say('failed', (r || no || {}).error);
        // Alternate on reconnect. Stable playback resets the retry count, so track the last feed separately.
        var alternate = tvStream.full && deps.isFullOpen() && r.format === 'hls' && !r.timeshift && !r.radio && r.fallback;
        tvStream.onBackup = !!(alternate && tvStream.tries && !tvStream.onBackup);
        if (tvStream.onBackup) {
          r.url = alternate;
        }
        tvStream.account = !!r.account;
        tvStream.switchable = !!r.switchable;
        // A tuner's channel: how it plays ('ts', 'hls' or 'transcode', by its encoder) and the ways it can.
        tvStream.output = r.output || '';
        tvStream.outputs = r.outputs || [];
        // A tuner's radio station: sound with a black picture, over which Home shows the station's logo.
        tvStream.radio = r.radio === true;
        tvStream.bitrate = r.bitrate > 0 ? r.bitrate : 0;
        // Its sound format ('mp3', 'aac', 'ogg' or 'flac'), where its source lists one.
        tvStream.codec = tvStream.radio && typeof r.codec === 'string' ? r.codec : '';
        if (tvStream.radio) lease(true);
        tvStream.serverTracks = r.tracks === 'relay';
        tvStream.sounds = r.sounds && r.sounds.length && !tvStream.onBackup ? { list: r.sounds, chosen: r.sound } : null;
        tvStream.noChoice = !!r.sounds && !r.sounds.length;
        // Asked for in one track and given with all: the next one picked in this visit is switched in the player.
        if (tvStream.soundAt && !tvStream.sounds) tvStream.plainSound = true;
        tvStream.timeshift = r.timeshift === true;
        if (!tvStream.timeshift) {
          r.audio = wantPid;
          r.lang = wantLang;
          tvStream.liveStream = r;
          if (pauseJob && !pauseJob.returning) stopPauseJob();
          if (tvStream.seekTo !== null) tvStream.paused = false;
        }
        // A new recording starts at the live point.
        if (!tvStream.timeshift || (tvStream.seekTo === null && !pauseJob && r.url !== tvStream.tsUrl)) tvStream.behindMs = 0;
        tvStream.tsUrl = tvStream.timeshift ? r.url : '';
        tvStream.inAudio = playsInAudio(r);
        var v = deps.videoEl();
        var seekTo = tvStream.seekTo, soundResume = tvStream.soundResume;
        var openingPause = pauseJob && pauseJob.opening && !pauseJob.returning;
        var pausedSeek = tvStream.timeshift && (seekTo !== null || soundResume !== null) && tvStream.paused;
        tvStream.format = r.format === 'hls' ? 'HLS' : r.format === 'ts' ? 'MPEG-TS' : r.format === 'dash' ? 'DASH' : '';
        // As shown now: the preview may have become the player while this was asked for.
        if (openingPause || pausedSeek) {
          openingMute = v.muted;
          v.muted = true;
        } else v.muted = tvStream.muted;
        v.defaultMuted = tvStream.muted;
        var startedAt = Date.now(), lastTime = -1, lastMove = 0, steadyFrom = 0, nudged = false, kickedAt = 0, skippedTo = -1, begun = false;
        var aheadHeld = false, refillSince = 0, startAsked = false, startAhead = 0, startNeed = 0, grewEnd = 0, grewAt = startedAt, cleanFrom = 0, watchAt = 0, arrivals = [], unpausedAt = 0;
        var chId = it.pl + ':' + it.key;
        // The provider's numbers (cushionMemo): seconds buffered before the start, the refill's base and its most.
        var pre = cushionMemo.prebuffer(it.pl), base = Math.max(2, pre * 1.5), most = Math.max(base, REFILL_MAX_S);
        var goal = function () { return Math.min(most, base + tvStream.boost); };
        var round1 = function (n) { return Math.round(n * 10) / 10; };
        // Ran dry, in the full-screen player: the provider's count, and a bigger cushion for this channel.
        var ranDry = function () {
          if (!deps.isFullOpen()) return;
          cushionMemo.ranDry(it.pl);
          var before = tvStream.boost;
          tvStream.boost = Math.min(most - base, before + Math.max(1.5, base * 0.75));
          tvStream.boostAt = Date.now();
          if (tvStream.boost !== before) cushionMemo.setBoost(chId, tvStream.boost);
        };
        /*
         * Arriving at under half of real time for 30 s, with something every few
         * seconds and the cushion nearly gone, or held for a refill: the rate, else 0.
         * A stall, or a slow patch that catches up, is the refill's, which keeps the
         * burst that follows. Measured over holds too: at 40% of real time, a channel
         * played 14 s and was held 22 s, and no 30 s of playing came to judge.
         */
        var trickling = function (now, end, ahead, holding) {
          if (now - arrivals[0][0] < TRICKLE_MS || now - startedAt < TRICKLE_MS || now - tvStream.trickleAt < TRICKLE_EVERY_MS) return 0;
          var rate = (end - arrivals[0][1]) / ((now - arrivals[0][0]) / 1000);
          if (rate >= TRICKLE_RATE || rate < 0.05 || (!holding && (ahead > Math.max(2.5, base) || ahead < 0.8))) return 0;
          for (var i = 1, since = arrivals[0][0]; i < arrivals.length; i++) {
            if (arrivals[i][1] > arrivals[i - 1][1] + 0.01) since = arrivals[i][0];
            else if (arrivals[i][0] - since > TRICKLE_GAP_MS) return 0;
          }
          tvStream.trickleAt = now;
          arrivals = [];
          return rate;
        };
        // The CX reports playing on the first still, then waits at time zero.
        // Keep Connecting over the native Tvheadend relay until its clock moves.
        // A provider's channel (native=1) starts as it did over the provider's link.
        var waitForMotion = tvStream.full && !tvStream.everPlayed && !tvStream.serverTracks &&
          r.format === 'ts' && r.url.indexOf('/api/iptv/relay?') === 0 && !/[?&]native=1(&|$)/.test(r.url);
        if (waitForMotion && deps.holdEl) {
          var cover = deps.holdEl();
          if (cover) {
            cover.width = cover.height = 1;
            var ink = cover.getContext('2d');
            if (ink) { ink.fillRect(0, 0, 1, 1); cover.className = 'on'; }
          }
        }
        v.onplaying = function () {
          if (gen !== tvStream.gen || tvStream.playing) return;
          // A native MPEG-TS decoder can still be black at playing.
          var needPicture = waitForMotion || (pausedSeek && tvStream.paused && !tvStream.radio && !(openingPause && pauseJob.play));
          if (needPicture && !(v.currentTime > 0 && v.readyState >= 2)) {
            v.ontimeupdate = v.onplaying;
            return;
          }
          if (waitForMotion || pausedSeek) v.ontimeupdate = null;
          tvStream.playing = true;
          if (tvStream.timeshift) tvStream.recordingClock = v.currentTime || 0;
          if (pauseJob && pauseJob === tvStream.pauseJob) {
            // The replacement live player is reading before the worker drops its subscription.
            if (pauseJob.returning) stopPauseJob();
            else if (pauseJob.opening) finishPauseOpening(pauseJob, v, seekTo);
          }
          if (pausedSeek) {
            try { if (!openingPause && tvStream.paused) v.pause(); }
            catch (e) { return lost(gen, 'error', {}); }
            restoreOpeningMute();
            if (pauseJob && tvStream.paused) pauseJob.held = false;
          }
          if (switchingSound && tvStream.timeshift) {
            if (!tvStream.paused) tvStream.behindMs += Date.now() - startedAt;
            if (deps.onPauseChange) deps.onPauseChange();
          }
          steadyFrom = lastMove = cleanFrom = Date.now();
          if (tvStream.engine === 'mse' && deps.isFullOpen()) cushionMemo.started(it.pl);
          tvStream.starved = false;
          showPlayingFrame(v, gen, pauseJob, tvStream.radio);
          // A kind of stream switched to that plays is where the channel starts next time.
          if (tvStream.swapFrom) {
            tvStream.swapFrom = '';
            cushionMemo.setFormat(chId, tvStream.as);
          }
          if (tvStream.lostAt) {
            streamEvent('recovered', { after: Date.now() - tvStream.lostAt, ahead: round1(startAhead) });
            tvStream.lostAt = 0;
          } else if (!tvStream.everPlayed && deps.isFullOpen()) streamEvent('started', { after: Date.now() - startedAt, ahead: round1(startAhead), to: startNeed });
          tvStream.everPlayed = true;
          if (tvStream.sounds) tvStream.soundsPlayed = true;
          if (tvStream.soundAt) {
            streamEvent('sound-ready', { after: Date.now() - tvStream.soundAt, why: tvStream.sounds ? 'playlist' : 'all-tracks' });
            tvStream.soundAt = 0;
          }
          tracksReady(gen);
          say('playing');
          // Audio-only streams whose playlist gave no radio hint report 0x0 video
          // once playing; switch to radio art after a short grace period so slow
          // video starts are not mistaken for radio.
          clearTimeout(tvStream.radioCheck);
          tvStream.radioCheck = null;
          if (!tvStream.radio && v.videoWidth === 0 && v.videoHeight === 0) {
            tvStream.radioCheck = setTimeout(function () {
              tvStream.radioCheck = null;
              if (gen !== tvStream.gen || !tvStream.playing || tvStream.radio) return;
              if (v.videoWidth === 0 && v.videoHeight === 0) {
                tvStream.radio = true;
                lease(true);
                say('playing');
              }
            }, 1500);
          }
        };
        v.onresize = function () {
          if (gen !== tvStream.gen) return;
          if (tvStream.radio && !r.radio && v.videoWidth > 0 && v.videoHeight > 0) {
            tvStream.radio = false;
      tvStream.bitrate = 0;
      tvStream.codec = '';
            lease(true);
            say('format');
          }
        };
        v.onloadedmetadata = function () { if (gen === tvStream.gen) say('format'); };
        // A live stream has no end: one that ends was closed by the provider.
        v.onended = function () { if (gen === tvStream.gen) lost(gen, 'ended', {}); };
        // An error rather than a stall: some providers' CDNs keep a bad copy of a
        // playlist (one seen gzipped, for a player that cannot read it), so a
        // reconnect asks past it.
        v.onerror = function () {
          if (gen !== tvStream.gen) return;
          // Home's own player failing in the <video> itself: as its decoding errors.
          if (tvStream.engine === 'mse') mseRefusedOnce(it, 'video-' + (v.error ? v.error.code : 0));
          tvStream.pastCache = true;
          lost(gen, 'error', { code: v.error ? v.error.code : 0 });
        };
        // A recording goes on from where it was, which a reconnect keeps;
        // live=1 starts it at the live point, behind= that many seconds before it.
        var extra = [];
        if (tvStream.pastCache && !tvStream.onBackup) extra.push('gh=' + Date.now());
        if (tvStream.timeshift) {
          // A pass stream opens with its first track until a choice is made in this visit.
          if (!tvStream.liveStream || tvStream.liveStream.tracks === 'relay' || tvStream.audioPick) {
            if (wantPid) extra.push('audio=' + wantPid);
            if (wantLang) extra.push('lang=' + encodeURIComponent(wantLang));
          }
          var place = tvStream.recordingPlace, resumeGen = gen;
          if (soundResume !== null) {
            // A replacement before the first picture still targets the same offset.
            if (place && place.resume === soundResume) resumeGen = place.gen;
            extra.push('resume=' + soundResume + '.' + resumeGen);
          } else if (seekTo !== null) extra.push(seekTo > 0 ? 'behind=' + seekTo : 'live=1');
          tvStream.recordingPlace = { seekTo: seekTo, resume: soundResume, gen: resumeGen };
        }
        tvStream.seekTo = tvStream.soundResume = null;
        // Before either player: the background video may hold the TV's decoder, which Home's player uses too.
        deps.wallVideoYield();
        // And it stays away until the visit ends, also while Home's player loads or reconnects with no source.
        tvStream.claim = gen;
        var src = extra.length ? r.url + (r.url.indexOf('?') === -1 ? '?' : '&') + extra.join('&') : r.url;
        var playNow = function () {
          var played = v.play();
          if (played && played.then) played.then(null, function () {
            if (pausedSeek && gen === tvStream.gen && !tvStream.playing) lost(gen, 'error', {});
          });
        };
        var openNative = function () {
          tvStream.engine = 'native';
          try {
            v.src = src;
            v.load();
            playNow();
          } catch (e) {
            if (!pausedSeek) throw e;
            lost(gen, 'error', {});
          }
        };
        /*
         * DASH, with or without DRM (home-iptv-dash.js). Its address as given:
         * a reconnect's cache-busting parameter could break a signed MPD link,
         * and a DASH player reads the MPD afresh anyway. A channel whose DRM
         * this TV cannot play fails at once, and is checked for the lineup.
         */
        var openDash = function () {
          tvStream.engine = 'native';
          if (!dash) return say('failed');
          dash.open(v, r.url, r.dash || {}, {
            engine: function (name) { if (gen === tvStream.gen) tvStream.engine = name; },
            playNow: function () { if (gen === tvStream.gen) playNow(); },
            event: function (name, detail) { if (gen === tvStream.gen) streamEvent(name, detail || {}); },
            failed: function (permanent, detail) {
              if (gen !== tvStream.gen) return;
              if (!permanent) return lost(gen, 'error', { detail: String(detail || '').slice(0, 20) });
              clearInterval(tvStream.watch);
              tvStream.watch = null;
              // Not gave-up, after which the server reads the playlist again: a new copy has the same DRM.
              streamEvent('drm-failed', { detail: String(detail || '').slice(0, 20) });
              say('failed');
              deps.checkProtected(it);
            }
          });
        };
        var openMse = function () {
          tvStream.engine = 'mse';
          var gotData = false;
          var mpegts = /** @type {any} */ (window).mpegts;
          var m = mpegts.createPlayer({ type: 'mpegts', isLive: true, url: location.protocol + '//' + location.host + r.relay }, {
            /*
             * Read on the page, not in a worker: on a G3 (webOS 10.3.0), 3 minutes of a
             * 720p channel held Home's page at 152 to 217 MB (178 on average), and 183
             * to 255 MB (212) with the worker, with no dropped frames either way.
             */
            enableWorker: false, enableStashBuffer: true,
            /*
             * Passed on almost at once (TiviBro's): mpegts.js holds the first bytes until its
             * stash fills, seconds of a light channel, and sizes it from the speed after the
             * first half second anyway. The start's own prebuffer keeps the cushion.
             */
            stashInitialSize: 64 * 1024, lazyLoad: false,
            /*
             * A browser removes video up to the next keyframe after the end it is given:
             * with 4 s kept and keyframes 10 s apart (an HEVC channel), every cleanup took the
             * seconds just ahead of the picture too, a 0.6 s hole every 10 s.
             */
            autoCleanupSourceBuffer: true, autoCleanupMaxBackwardDuration: 24, autoCleanupMinBackwardDuration: 12,
            liveBufferLatencyChasing: false, fixAudioTimestampGap: true
          });
          tvStream.mse = m;
          var toNative = function (why) {
            nativeOnly[it.pl + ':' + it.key] = true;
            streamEvent('native', { detail: why });
            releaseMse();
            openNative();
          };
          m.on(mpegts.Events.MEDIA_INFO, function (info) {
            gotData = true;
            // mpegts.js reads H.264 and HEVC only: MPEG-2 video (DVB SD channels) is passed over without an error.
            if (gen === tvStream.gen && tvStream.mse === m && info && info.hasVideo === false) toNative('novideo');
            /*
             * MPEG sound (MP2 on DVB channels, read as mp3): a G3 (webOS 10.3) took the
             * sound's SourceBuffer and then showed no picture, so the TV's player plays it.
             */
            else if (gen === tvStream.gen && tvStream.mse === m && info && info.audioCodec === 'mp3') toNative('mp3');
          });
          m.on(mpegts.Events.ERROR, function (type, detail, info) {
            if (gen !== tvStream.gen || tvStream.mse !== m) return;
            /*
             * Decoding refused: once, Home's player opens the channel again; twice
             * in a visit, the stream has something Media Source cannot take, and
             * the TV's player plays the channel until Home is opened again.
             */
            if (type === mpegts.ErrorTypes.MEDIA_ERROR && mseRefusedOnce(it, String(detail).slice(0, 20))) {
              if (!gotData) {
                releaseMse();
                return openNative();
              }
            } else if (type !== mpegts.ErrorTypes.MEDIA_ERROR) {
              tvStream.pastCache = true;
            }
            // The log keeps 20 characters of a name: mpegts.js's are longer (UnrecoverableEarlyEof).
            lost(gen, 'error', { detail: String(detail).slice(0, 20), code: info && typeof info.code === 'number' ? info.code : 0 });
          });
          // A live stream has no end: one that ends was closed by the provider.
          m.on(mpegts.Events.LOADING_COMPLETE, function () { if (gen === tvStream.gen && tvStream.mse === m) lost(gen, 'ended', {}); });
          m.attachMediaElement(v);
          m.load();
          // Played by the watch once the start's seconds are buffered.
        };
        var openAny = function () {
          if (gen !== tvStream.gen) return;
          if (r.format === 'dash') openDash();
          else if (r.relay && !tvStream.timeshift && !nativeOnly[it.pl + ':' + it.key]) {
            withMpegts(function (ok) {
              if (gen !== tvStream.gen) return;
              if (ok && mseUsable()) openMse();
              else openNative();
            });
          } else openNative();
        };
        // After a DASH channel's Shaka player has gone, whose end empties the <video>.
        if (dash) dash.whenIdle(openAny);
        else openAny();
        if (gen !== tvStream.gen) return;
        clearInterval(tvStream.watch);
        tvStream.watch = setInterval(function () {
          if (gen !== tvStream.gen || (tvStream.pauseJob && tvStream.paused &&
              (!tvStream.pauseJob.opening || !tvStream.timeshift))) return;
          var now = Date.now(), mse = tvStream.engine === 'mse', end = 0;
          // When the end of what is buffered last moved: a hold with nothing arriving is reopened.
          if (mse) {
            end = bufferedAhead(v).end;
            arrivals.push([now, end]);
            while (arrivals.length > 2 && now - arrivals[1][0] >= TRICKLE_MS) arrivals.shift();
            if (end > grewEnd + 0.05 || end < grewEnd - 1) {
              if (end > grewEnd && grewEnd > 0 && !aheadHeld) tvStream.gapMax = Math.max(tvStream.gapMax, Math.min(now - grewAt, REFILL_DRY_MAX_MS));
              grewEnd = end;
              grewAt = now;
            }
          }
          if (!tvStream.playing) {
            /*
             * Home's player starts once the start's seconds are buffered, after a
             * channel ran dry the cushion it earned (at most 2 s more): started at
             * once, it ran dry at the provider's first slow second. A live stream's
             * buffer often begins past 0, where the picture is moved to.
             */
            var need = !deps.isFullOpen() ? Math.min(pre, PREVIEW_PREBUFFER_S)
              : tvStream.boost && tvStream.everPlayed && tvStream.starved ? Math.min(Math.max(pre, goal()), pre + 2) : pre;
            if (mse && !startAsked) {
              var b = v.buffered, first = -1, firstEnd = 0;
              try { if (b.length) { first = b.start(0); firstEnd = b.end(0); } } catch (e) {}
              var have = first >= 0 ? firstEnd - Math.max(first, v.currentTime) : 0;
              if (have >= need || now - startedAt > START_WAIT_MS + need * 1000) {
                startAsked = true;
                startAhead = have;
                startNeed = need;
                if (first > v.currentTime) try { v.currentTime = first + 0.05; } catch (e) {}
                playNow();
              }
            }
            if (now - startedAt > Math.max(STREAM_START_MS, START_WAIT_MS + need * 1000 + 4000)) {
              var tune = (r.hdhomerun === true || !!alternate) && !tvStream.everPlayed && !tvStream.radio &&
                !tvStream.timeshift && deps.isFullOpen() && tvStream.engine === 'native';
              lost(gen, 'nopicture', tune ? { after: now - startedAt, state: v.readyState,
                net: v.networkState, at: v.currentTime, ahead: bufferedAhead(v).ahead } : {}, tune);
            }
            return;
          }
          // Paused on purpose: a picture that does not move is no stall.
          if (tvStream.paused) { lastMove = now; return; }
          var ct = v.currentTime, buf;
          // Held for a refill (Home's own player): played on once the buffer is back, reopened if it never comes.
          if (refillSince) {
            buf = bufferedAhead(v);
            /*
             * A stream that comes back after a silence resumes at the live point, so its
             * picture lands past a hole: stepped over, and the hold goes on from there.
             */
            if (buf.next > ct && buf.ahead < 0.3 && buf.next !== skippedTo) {
              skippedTo = buf.next;
              streamEvent('skipped', { gap: round1(buf.next - ct) });
              try { v.currentTime = buf.next + 0.1; } catch (e) {}
              return;
            }
            var held = now - refillSince, to = goal(), rate;
            var dryMs = Math.min(REFILL_DRY_MAX_MS, Math.max(REFILL_DRY_MS, tvStream.gapMax * 4 / 3));
            var holdMax = Math.max(6000 + to * 1000, dryMs + 2000);
            /*
             * Played on at the cushion, at the base after REFILL_SOME_MS, or with what
             * there is once the hold has run the goal's seconds and more.
             */
            if (buf.ahead >= to || (buf.ahead >= base && held > REFILL_SOME_MS) || (buf.ahead >= REFILL_LOW_S && held > holdMax)) {
              streamEvent('refilled', { held: held, to: round1(to), ahead: round1(buf.ahead) });
              refillSince = 0;
              lastMove = cleanFrom = now;
              playNow();
            } else if (held > 3000 && (rate = trickling(now, end, buf.ahead, true))) {
              refillSince = 0;
              tvStream.starved = true;
              lost(gen, 'slow', { ahead: round1(buf.ahead), held: held, detail: 'rate-' + Math.round(rate * 100) });
            } else if ((held > 3000 && now - grewAt > dryMs && now - startedAt > REFILL_DRY_MAX_MS) || held > holdMax) {
              /*
               * Nothing arriving: the provider stopped sending, and a new connection
               * comes with a burst, so it is reopened rather than waited out.
               */
              refillSince = 0;
              tvStream.starved = true;
              lost(gen, held > holdMax ? 'refill' : 'nodata', { ahead: round1(buf.ahead), held: held, state: v.readyState });
            }
            return;
          }
          // Paused by neither the viewer nor a refill (a play() the TV refused): played again.
          if (mse && v.paused && now - unpausedAt > 1000) {
            unpausedAt = now;
            playNow();
          }
          /*
           * Home's own player at a hole in the stream (11 s of a channel missing, seen
           * on a G3): stepped over before the picture stops. Waiting at the edge froze it
           * while the TV's sound output buzzed on its last samples.
           */
          if (tvStream.engine === 'mse') {
            buf = bufferedAhead(v);
            if (buf.next > ct && buf.ahead < 0.3 && buf.next !== skippedTo) {
              skippedTo = buf.next;
              streamEvent('skipped', { gap: Math.round((buf.next - ct) * 10) / 10 });
              try { v.currentTime = buf.next + 0.1; } catch (e) {}
              return;
            }
            /*
             * About to run dry: held paused for a refill before the buffer empties. Played
             * to the last frame, the TV's sound output buzzed on its last samples.
             */
            if (buf.next < 0 && buf.ahead < REFILL_LOW_S) {
              refillSince = now;
              ranDry();
              try { v.pause(); } catch (e) {}
              return;
            }
            // Sent faster than real time: reading stopped at aheadMax(), reopened near the end.
            if (!aheadHeld && buf.ahead > aheadMax() && mseStopReading(tvStream.mse)) {
              aheadHeld = true;
              streamEvent('ahead-held', { ahead: Math.round(buf.ahead) });
            }
            if (aheadHeld && buf.ahead < AHEAD_REOPEN_S) return lost(gen, 'ahead', { ahead: round1(buf.ahead) });
            // Arriving slower than it plays: reopened while there is still some to show.
            rate = !aheadHeld && !v.paused && trickling(now, end, buf.ahead, false);
            if (rate) {
              ranDry();
              tvStream.starved = true;
              return lost(gen, 'slow', { ahead: round1(buf.ahead), detail: 'rate-' + Math.round(rate * 100) });
            }
          }
          if (ct !== lastTime) {
            if (lastTime !== -1) begun = true;
            lastTime = ct;
            lastMove = now;
            nudged = false;
            if (!cleanFrom) cleanFrom = now;
            if (mse && deps.isFullOpen() && watchAt && now - watchAt < 2000) cushionMemo.watched(it.pl, now - watchAt);
            watchAt = now;
            if (now - steadyFrom > STEADY_MS) {
              if (tvStream.tries) tvStream.tries = 0;
              tvStream.slowSince = 0;
              tvStream.halfSwitched = false;
              if (mse) mseFailures[chId] = 0;
            }
            // Clean for CUSHION_CLEAN_MS: the channel's extra cushion halves.
            if (tvStream.boost && now - cleanFrom > CUSHION_CLEAN_MS && now - tvStream.boostAt > CUSHION_CLEAN_MS) {
              tvStream.boost = Math.round(tvStream.boost * 5) / 10;
              if (tvStream.boost < 0.5) tvStream.boost = 0;
              tvStream.boostAt = now;
              if (deps.isFullOpen()) cushionMemo.setBoost(chId, tvStream.boost);
            }
            return;
          }
          cleanFrom = 0;
          var still = now - lastMove;
          buf = bufferedAhead(v);
          // Stuck at a hole with more buffered after it: step over it rather than reconnect.
          if (still > NUDGE_MS && !nudged && buf.next > ct) {
            nudged = true;
            streamEvent('skipped', { gap: Math.round((buf.next - ct) * 10) / 10 });
            try { v.currentTime = buf.next + 0.1; } catch (e) {}
            return;
          }
          // Frozen with plenty buffered: step the decoder on, then reopen.
          if (buf.ahead > KICK_AHEAD_S) {
            /*
             * Once in KICK_EVERY_MS: the kick's step reads as movement, so kicked again and
             * again a stuck decoder never reached the reopen (an HEVC channel on a G3: kicked
             * every 2 s with 15 s buffered, frozen 54 s a minute).
             */
            if (tvStream.engine === 'mse' && still > KICK_MS && now - kickedAt > KICK_EVERY_MS) {
              kickedAt = now;
              streamEvent('kicked', { ahead: Math.round(buf.ahead * 10) / 10 });
              try { v.currentTime = ct + 0.1; } catch (e) {}
              return;
            }
            if (tvStream.engine === 'mse' && still > FROZEN_MS) return lost(gen, 'frozen', { still: still, ahead: Math.round(buf.ahead * 10) / 10, state: v.readyState });
          }
          /*
           * webOS 4's player says a radio station is playing, with nothing buffered, 3 to 5 s
           * before its clock starts: reopened in that time, a slow station never played.
           */
          var starting = tvStream.radio && !begun && v.readyState > 2;
          if (still > STALL_MS || (still > STALL_EMPTY_MS && buf.ahead < 0.5 && !starting)) lost(gen, 'stall', { still: still, ahead: Math.round(buf.ahead * 10) / 10, state: v.readyState, net: v.networkState });
        }, WATCH_MS);
      }
      if (pauseJob && pauseJob.returning && tvStream.liveStream) return open(liveWithSound(tvStream.liveStream, wantPid, wantLang));
      if (pauseJob && pauseJob.url) {
        var recorded = {}, live = tvStream.liveStream;
        Object.keys(live).forEach(function (key) { recorded[key] = live[key]; });
        recorded.url = pauseJob.url;
        recorded.timeshift = true;
        recorded.tracks = 'relay';
        return open(recorded);
      }
      deps.getJson('/api/iptv/stream?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key) +
        (tvStream.full ? '&full=1&page=' + pageId + '&n=' + leases : '') + (tvStream.as ? '&as=' + tvStream.as : '') +
        (tvStream.tries ? '&retry=1' : '') + sound, open);
    }

    /*
     * The channel's other kind of stream, where the provider serves both
     * (TiviBro's, issue #47 there): HLS comes in short pieces and often rides
     * out a shaky connection better, and some channels are the other way round.
     * A channel that played, in the full-screen player, switches when it drops
     * twice in 3 minutes, arrives too slowly, or freezes twice in 10 minutes
     * with video buffered, and halfway through its reconnects; at most 3
     * switches in 10 minutes. The kind switched to failing before it plays goes
     * back, with no more switching on this visit. Not for a provider's refusal,
     * which is the provider's trouble, not the kind of stream's.
     */
    var freezes = {};
    function swapFormat(it, why, detail) {
      var id = it.pl + ':' + it.key, now = Date.now();
      var kind = tvStream.format === 'HLS' ? 'hls' : tvStream.format === 'MPEG-TS' ? 'ts' : '';
      // A channel the viewer chose to have transcoded stays so; with Start as MPEG-TS on, MPEG-TS is only reconnected, as HLS was the one that stuttered.
      if (!kind || !tvStream.switchable || tvStream.timeshift || tvStream.output === 'transcode' || !deps.isFullOpen()) return;
      if (kind === 'ts' && deps.tsFirst && deps.tsFirst()) return;
      // The kind switched to failed before playing: back to the one that played.
      if (tvStream.swapFrom && !tvStream.playing && kind !== tvStream.swapFrom) {
        var back = tvStream.swapFrom;
        tvStream.swapFrom = '';
        tvStream.noSwap = true;
        tvStream.as = back;
        cushionMemo.setFormat(id, '');
        tvStream.tries = 0;
        streamEvent('format', { detail: kind + '-to-' + back, why: 'back' });
        return;
      }
      // Neither a provider's refusal nor a stream sent too fast is the kind of stream's doing.
      if (!tvStream.everPlayed || tvStream.noSwap || why === 'nopicture' || why === 'ahead' || detail.code >= 400) return;
      var fl = freezes[id] = (freezes[id] || []).filter(function (x) { return now - x < FREEZES_MS; });
      if (why === 'frozen') fl.push(now);
      tvStream.drops = tvStream.drops.filter(function (x) { return now - x < SWAP_DROPS_MS; });
      tvStream.drops.push(now);
      tvStream.swaps = tvStream.swaps.filter(function (x) { return now - x < SWAP_MAX_MS; });
      var limit = RETRIES_PLAYING, half = Math.max(2, Math.ceil(limit / 2));
      var reason = why === 'slow' ? 'slow' : fl.length >= 2 ? 'freezing' : tvStream.drops.length >= SWAP_DROPS ? 'drops'
        : tvStream.tries + 1 === half && !tvStream.halfSwitched ? 'half' : '';
      if (!reason || tvStream.swaps.length >= SWAP_MAX) return;
      var other = kind === 'ts' ? 'hls' : 'ts';
      if (reason === 'half') tvStream.halfSwitched = true;
      if (reason === 'freezing') freezes[id] = [];
      tvStream.swaps.push(now);
      tvStream.swapFrom = kind;
      tvStream.as = other;
      tvStream.tries = 0;
      tvStream.drops = [];
      streamEvent('format', { detail: kind + '-to-' + other, why: reason });
    }

    /*
     * Torn down and opened again with a fresh URL, at the live point, waiting a
     * little longer each time; left stopped once the reconnects run out.
     */
    function lost(gen, why, detail, retryTune) {
      if (gen !== tvStream.gen || (tvStream.pauseJob && tvStream.paused && !tvStream.timeshift)) return;
      if (tvStream.pauseJob && tvStream.pauseJob.opening && !tvStream.pauseJob.returning) return pauseFailed();
      clearInterval(tvStream.watch);
      tvStream.watch = null;
      detail.why = why;
      var it = tvStream.item, cb = tvStream.onState;
      /*
       * No picture from Home's player on a first open, with no error to say why
       * (an MP2 channel did this before the mp3 check): the TV's player has the
       * channel for the rest of the visit, and its own first open, before Home
       * gives up.
       */
      if (why === 'nopicture' && !tvStream.everPlayed && tvStream.engine === 'mse' && it && !nativeOnly[it.pl + ':' + it.key]) {
        nativeOnly[it.pl + ':' + it.key] = true;
        streamEvent('native', { detail: 'nopicture' });
        releaseVideo(true);
        var nativeGen = ++tvStream.gen;
        tvStream.item = it;
        tvStream.onState = cb;
        return openTvStream(nativeGen);
      }
      /*
       * A channel that will not play in one sound track opens with all of them
       * at once, for this visit, and Home switches in the player.
       */
      if (tvStream.sounds && !tvStream.playing && !tvStream.soundsPlayed && it && !(typeof navigator !== 'undefined' && navigator.onLine === false)) {
        tvStream.plainSound = true;
        streamEvent('sound', { why: 'refused', detail: why });
        releaseVideo(true);
        var plainGen = ++tvStream.gen;
        tvStream.item = it;
        tvStream.onState = cb;
        return openTvStream(plainGen);
      }
      if (it) swapFormat(it, why, detail);
      /*
       * A fresh HDHomeRun tune or alternate can play after a silent first open. Use the
       * same two retries as a startup error. Other first picture timeouts
       * still give up immediately, including those on previews.
       */
      var limit = tvStream.everPlayed ? RETRIES_PLAYING : why === 'nopicture' && !retryTune && !tvStream.tries ? 0 : RETRIES_FIRST;
      // The channel is on another source too: that one is tried after a reconnect or two.
      var spare = !!it && deps.isFullOpen() && !!deps.spare && deps.spare(it);
      if (spare) limit = Math.min(limit, tvStream.everPlayed ? RETRIES_SPARE_PLAYING : RETRIES_SPARE);
      /*
       * With the TV's network down, it is waited for without using up the
       * reconnects. A channel that played, in the full-screen player, is asked
       * for again more slowly once they run out, for SLOW_FOR_MS: a provider's
       * outage often ends (TiviBro's).
       */
      var now = Date.now(), offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      var slow = !offline && !spare && tvStream.tries >= limit && tvStream.everPlayed && deps.isFullOpen() && now - (tvStream.slowSince || now) < SLOW_FOR_MS;
      if (!offline && !slow && tvStream.tries >= limit) {
        if (tvStream.lostAt) detail.lostFor = Date.now() - tvStream.lostAt;
        streamEvent('gave-up', detail);
        releaseHold();
        tvStream.gen++;
        tvStream.lostAt = 0;
        releaseVideo();
        tvStream.item = it;
        if (cb) cb(why === 'nopicture' && !tvStream.everPlayed ? 'nopicture' : 'stopped');
        deps.checkProtected(it);
        return;
      }
      if (!tvStream.lostAt) tvStream.lostAt = now;
      if (slow && !tvStream.slowSince) tvStream.slowSince = now;
      var wait = offline ? OFFLINE_WAIT_MS : slow ? (now - tvStream.slowSince < SLOW_FAST_FOR_MS ? SLOW_FAST_MS : SLOW_EVERY_MS)
        : RETRY_WAIT_MS[Math.min(tvStream.tries, RETRY_WAIT_MS.length - 1)];
      if (offline) detail.detail = 'offline';
      else if (slow) detail.detail = 'slow';
      else tvStream.tries++;
      detail.wait = wait;
      streamEvent('reconnecting', detail);
      tvStream.playing = false;
      // A reconnect plays on: a pause ends with it.
      if (tvStream.paused) {
        tvStream.behindMs += Date.now() - tvStream.pausedAt;
        tvStream.paused = false;
        clearTimeout(tvStream.tsTimer);
        tvStream.tsTimer = null;
      }
      // A live pause from the archive or the DVR window ends too: the reconnect opens the channel live.
      tvStream.livePause = tvStream.archiveBehind = 0;
      tvStream.dvr = false;
      // Every reconnect asks past a copy of the playlist a CDN may be holding.
      tvStream.pastCache = true;
      // Recovering, a preview is not playing: OK opens the player afresh rather than adopting it.
      if (deps.onReconnect) deps.onReconnect();
      // Its own generation: a stop or another play meanwhile strands it.
      var retryGen = ++tvStream.gen;
      /*
       * The video background stays away until the retry: brought back in the wait,
       * it took the decoder again and every retry failed with code 4 (a G3, webOS 10),
       * leaving a preview over a video background at "No picture".
       */
      if (tvStream.everPlayed && !tvStream.timeshift) holdFrame();
      releaseVideo(true);
      tvStream.item = it;
      tvStream.onState = cb;
      if (cb) cb('reconnecting');
      tvStream.retryTimer = setTimeout(function () {
        tvStream.retryTimer = null;
        if (tvStream.gen === retryGen && tvStream.item === it) openTvStream(retryGen);
      }, wait);
    }

    /*
     * A programme from a channel's archive (catch-up), offset seconds into it,
     * in the TV's own player, which seeks in an HLS archive itself. The
     * address starts on a whole minute. onState hears 'playing', 'format',
     * 'ended' and 'failed': an archive is not reconnected, OK plays it again.
     * reopened: opened again after a seek failed, which is not done twice.
     */
    function playCatchup(it, prog, offset, onState, reopened) {
      stopTvStream();
      var gen = tvStream.gen;
      tvStream.item = it;
      tvStream.sounds = null;
      tvStream.onState = onState;
      tvStream.muted = false;
      tvStream.full = true;
      tvStream.tries = 0;
      tvStream.everPlayed = false;
      tvStream.account = false;
      tvStream.switchable = false;
      tvStream.output = '';
      tvStream.outputs = [];
      tvStream.radio = false;
      tvStream.bitrate = 0;
      tvStream.codec = '';
      // A recording (prog.url, a file on the stick) always opens at its start.
      var base = prog.url ? 0 : Math.max(0, Math.floor((offset || 0) / 60) * 60);
      tvStream.catchup = { start: prog.start, end: prog.end, title: prog.title, base: base, url: prog.url || '' };
      lease(true);
      var say = function (s, d) { if (gen === tvStream.gen && tvStream.onState) tvStream.onState(s, d); };
      var ask = prog.url ? function (url, cb) { cb({ ok: true, url: prog.url, format: 'ts' }); } : deps.getJson;
      ask('/api/iptv/catchup?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key) +
        '&start=' + (prog.start + base * 1000) + '&end=' + prog.end, function (r) {
        if (gen !== tvStream.gen) return;
        if (!r || !r.ok || !r.url) return say('failed', r && r.error);
        tvStream.account = !!r.account;
        tvStream.format = r.format === 'ts' ? 'MPEG-TS' : r.format === 'dash' ? 'DASH' : 'HLS';
        // An M3U's archive that plays on into live from its start (lib/iptv-catchup): its programme's end is Home's to find.
        if (tvStream.catchup) tvStream.catchup.open = r.open === true;
        var v = deps.videoEl();
        v.muted = false;
        v.defaultMuted = false;
        v.onplaying = function () {
          if (gen !== tvStream.gen) return;
          tvStream.playing = true;
          if (!tvStream.everPlayed) streamEvent('catchup', { at: base });
          tvStream.everPlayed = true;
          tracksReady(gen);
          say('playing');
        };
        v.onloadedmetadata = function () { if (gen === tvStream.gen) say('format'); };
        v.onended = function () {
          if (gen !== tvStream.gen) return;
          tvStream.playing = false;
          say('ended');
        };
        v.onseeked = function () { if (gen === tvStream.gen && tvStream.catchup) tvStream.catchup.seeking = null; };
        v.onerror = function () {
          if (gen !== tvStream.gen) return;
          var cu = tvStream.catchup, code = v.error ? v.error.code : 0;
          // A seek the player could not make: the archive opened again from there instead, once.
          if (cu && !cu.url && typeof cu.seeking === 'number' && !reopened) {
            streamEvent('catchup-reopen', { code: code, at: cu.seeking });
            return playCatchup(it, cu, cu.seeking, tvStream.onState, true);
          }
          tvStream.playing = false;
          streamEvent('catchup-failed', { code: code });
          say('failed');
        };
        deps.wallVideoYield();
        tvStream.claim = gen;
        tvStream.engine = 'native';
        if (r.format === 'dash' && dash) {
          // A Flussonic DASH archive, with the channel's DRM (home-iptv-dash.js).
          return dash.whenIdle(function () {
            if (gen !== tvStream.gen) return;
            dash.open(v, r.url, r.dash || {}, {
              engine: function (name) { if (gen === tvStream.gen) tvStream.engine = name; },
              playNow: function () {
                if (gen !== tvStream.gen) return;
                var p = v.play();
                if (p && p.then) p.then(null, function () {});
              },
              event: function (name, detail) { if (gen === tvStream.gen) streamEvent(name, detail || {}); },
              failed: function (permanent, detail) {
                if (gen !== tvStream.gen) return;
                tvStream.playing = false;
                streamEvent('catchup-failed', { detail: String(detail || '').slice(0, 20) });
                say('failed');
              }
            });
          });
        }
        v.src = r.url;
        v.load();
        var played = v.play();
        if (played && played.then) played.then(null, function () {});
      });
    }

    // Seconds into the archived programme the picture is at.
    function catchupPosition() {
      var cu = tvStream.catchup, v = deps.videoEl();
      return cu ? cu.base + (v && v.currentTime > 0 ? v.currentTime : 0) : 0;
    }

    /*
     * To that many seconds into the programme: in what the player holds where
     * it can seek (an HLS archive), else the archive opened again there.
     */
    function catchupSeek(to) {
      var cu = tvStream.catchup, v = deps.videoEl();
      if (!cu) return;
      to = Math.max(0, Math.min(to, (cu.end - cu.start) / 1000 - 5));
      var rel = to - cu.base, d = v ? v.duration : NaN;
      if (isFinite(d) && d > 0 && rel >= 0 && rel < d - 1) {
        try {
          cu.seeking = to;
          v.currentTime = rel;
          return;
        } catch (e) { cu.seeking = null; }
      }
      // A recording is one file: where the player cannot seek in it, it plays on.
      if (cu.url) return;
      playCatchup(tvStream.item, cu, to, tvStream.onState);
    }

    function catchupPause(on) {
      var v = deps.videoEl();
      if (!tvStream.catchup || !v) return;
      tvStream.paused = !!on;
      try {
        if (on) v.pause();
        else {
          var played = v.play();
          if (played && played.then) played.then(null, function () {});
        }
      } catch (e) {}
      lease(true);
    }

    return {
      state: tvStream,
      play: playTvStream,
      promote: function () {
        tvStream.full = true;
        tvStream.muted = false;
        if (tvTextFits()) findTvText(0);
      },
      playCatchup: playCatchup,
      catchupPosition: catchupPosition,
      catchupSeek: catchupSeek,
      catchupPause: catchupPause,
      // A DASH stream's own window where Shaka plays it (home-iptv-dash.js), or null: the <video>'s seekable is then too short.
      dvrRange: function () { return tvStream.engine === 'shaka' && dash ? dash.seekRange() : null; },
      tracks: function () {
        var l = /** @type {any} */ (tracks.list(deps.videoEl()));
        if (tvStream.serverTracks) {
          l.audio = serverAudioList();
          l.text = serverTextList();
        } else if (tvStream.sounds) {
          l.audio = playlistSounds();
        } else {
          l.audio = eachSoundOnce(l.audio);
          if (tvStream.item && tvStream.item.tuner) l.text = tvTextList();
        }
        return l;
      },
      selectAudio: function (i) { return tvStream.serverTracks ? selectServerAudio(i) : selectPlayerAudio(i); },
      selectText: function (i) { return tvStream.item && tvStream.item.tuner ? selectTvText(i) : tvStream.serverTracks ? selectServerText(i) : tracks.selectText(deps.videoEl(), i); },
      // The TV's own channels: their subtitles read again, and shown or hidden as the player's screen comes and goes.
      readTvText: readTvText,
      syncTvText: syncTvText,
      seekRecording: seekRecording,
      stop: stopTvStream,
      startPause: startPause,
      resumePause: resumePause,
      returnLive: returnLive,
      holdTuner: holdTuner,
      releaseMse: releaseMse,
      lease: lease,
      streamEvent: streamEvent,
      clearFormatMemo: function (id) { cushionMemo.setFormat(id, ''); }
    };
  }

  var api = {
    create: createHomeIptvPlayer,
    bufferedAhead: bufferedAhead,
    createCushionMemo: createCushionMemo,
    createTracks: createTracks
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  /** @type {any} */ (root).TVWebHomeIptv = api;
})(this);
