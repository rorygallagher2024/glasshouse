/*
 * Glasshouse Home's IPTV: the row's channel logos and programmes, the
 * player, the guide and adding channels, over lib/iptv on the server.
 * home.html loads it, with home-iptv.js and home-iptv.css, only once a
 * playlist is set up (loadIptv), so Home on a TV without one never parses
 * it. install(h) is handed what it uses of the page (iptvHost there) and
 * gives back what the page calls (in place of its stand-ins, IPTV_OFF).
 * Strict ES5, as every page the TV's own browser shows.
 */
(function () {
  function install(h) {
    var $ = h.$;
    var KEY = h.KEY;
    var ROW_TITLES = h.ROW_TITLES;
    var applyFocus = h.applyFocus;
    var byId = h.byId;
    var esc = h.esc;
    var finder = h.finder;
    var followPreview = h.followPreview;
    var getJson = h.getJson;
    var hm = h.hm;
    var items = h.items;
    var load = h.load;
    var navTick = h.navTick;
    var openAskedGuide = h.openAskedGuide;
    var openSearch = h.openSearch;
    var pad = h.pad;
    var parkPreview = h.parkPreview;
    var postJson = h.postJson;
    var previewMuted = h.previewMuted;
    var previewState = h.previewState;
    var releaseVideo = h.releaseVideo;
    var render = h.render;
    var renderNow = h.renderNow;
    var renderTvPreviewInfo = h.renderTvPreviewInfo;
    var renderWhenStill = h.renderWhenStill;
    var rowChanged = h.rowChanged;
    var rowOff = h.rowOff;
    var showHits = h.showHits;
    var stageClass = h.stageClass;
    var state = h.state;
    var stopPreview = h.stopPreview;
    var tilePreview = h.tilePreview;
    var toast = h.toast;
    var wallVideoYield = h.wallVideoYield;
    var within = h.within;

    // Its markup, where it stood in the page: after search, before the arranging banner.
    var holder = document.createElement('div');
    holder.innerHTML =
      '<section id="guide">' +
      '  <div id="gTabs"></div>' +
      '  <div id="gHint">' + esc(t('home.tv.guideHint', 'Hold OK for the menu')) + '</div>' +
      '  <div id="gTimes"></div>' +
      '  <div id="gBody"></div>' +
      '  <div id="gNow"></div>' +
      '</section>' +
      '' +
      '<section id="pinpad">' +
      '  <h3 id="ppTitle">&mdash;</h3>' +
      '  <div id="ppDigits"></div>' +
      '  <div id="ppHint">&mdash;</div>' +
      '</section>' +
      '' +
      '<section id="lmenu">' +
      '  <div id="lmHead"><span id="lmTitle">&mdash;</span></div>' +
      '  <div id="lmWrap"><div id="lmItems"></div></div>' +
      '  <div id="lmAsk"><input id="lmName" type="text" autocomplete="off" spellcheck="false" maxlength="60" placeholder="' + esc(t('home.tv.listName', 'New list’s name')) + '"></div>' +
      '</section>' +
      '' +
      '<section id="adder">' +
      '  <h2>' + esc(t('home.tv.addTitle', 'Add channels')) + '</h2>' +
      '  <div id="adCrumb">&mdash;</div>' +
      '  <div id="adAsk"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg><input id="adQuery" type="text" autocomplete="off" spellcheck="false" maxlength="60" placeholder="' + esc(t('home.tv.find', 'Find a channel')) + '"></div>' +
      '  <div id="adStatus">&mdash;</div>' +
      '  <div id="adWrap"><div id="adItems"></div></div>' +
      '</section>' +
      '' +
      '<section id="player">' +
      '  <div id="tvsubs"></div>' +
      '  <div id="radioArt"></div>' +
      '  <div id="pmsg"></div>' +
      '  <div id="digits"></div>' +
      '  <div id="band">' +
      '    <div class="glyph" id="bdGlyph"></div>' +
      '    <div class="txt">' +
      '      <div id="bdHead"><span id="bdNum"></span><span id="bdName">&mdash;</span></div>' +
      '      <div id="bdLine"><span id="bdNow"></span><span id="bdTime"></span></div>' +
      '      <div class="bar"><i id="bdBar"></i></div>' +
      '      <div id="bdNext"></div>' +
      '    </div>' +
      '    <div id="bdFmt"></div>' +
      '  </div>' +
      '  <div id="chlist">' +
      '    <div id="clHead"><span id="clGroup">&mdash;</span><span id="clCount"></span></div>' +
      '    <div id="clWrap"><div id="clItems"></div></div>' +
      '  </div>' +
      '</section>';
    var banner = $('banner');
    while (holder.firstChild) banner.parentNode.insertBefore(holder.firstChild, banner);

    // ---------------------------------------------------------------- internet tv

    /*
     * IPTV: channels from the owner's IPTV playlists (lib/iptv). The
     * server gives the row's tiles, now and next, and a play URL at each play;
     * the page plays the stream in the preview's own <video>, so the preview,
     * the player and a channel change all share one connection to the
     * provider, which may allow only one.
     */
    var tvGuide = {}, tvGuideTimer = null;
    var LOGO_KEY = 'glasshouse.iptv.logo.';

    /*
     * A channel's logo as type. Its look is decided once, from its pixels, and
     * kept: one whose opaque pixels cover more than 60% of its box keeps its
     * colours on a plate; any other is drawn as a warm-white silhouette. With
     * no logo, a tile has the channel's name in its place (named); the guide,
     * the list and the band, which name it beside, have nothing.
     */
    function nameHtml(it) { return '<span class="gname">' + esc(it.name) + '</span>'; }
    // Whether channels' logos are shown at all (Show channel logos on the dashboard).
    function logosShown() { return !(h.layout() && h.layout().showTvLogos === false); }
    function hasLogo(it) {
      if (!it.logo || !logosShown()) return false;
      var look = null;
      try { look = window.localStorage.getItem(LOGO_KEY + it.logo); } catch (e) {}
      return look !== 'none';
    }
    // Radio screen logos stay available even when Channel logos (guide/tiles) is switched off.
    function hasRadioLogo(it) {
      if (!it || !it.logo) return false;
      var look = null;
      try { look = window.localStorage.getItem(LOGO_KEY + it.logo); } catch (e) {}
      return look !== 'none';
    }
    function glyphHtml(it, named) {
      if (!hasLogo(it)) return named ? nameHtml(it) : '';
      var look = null;
      try { look = window.localStorage.getItem(LOGO_KEY + it.logo); } catch (e) {}
      if (!look && /[?&]look=plate$/.test(it.logo)) look = 'plate';
      return '<img src="' + esc(it.logo) + '" alt=""' + (named ? ' data-name="' + esc(it.name) + '"' : '') +
        (look ? ' class="' + look + '"' : ' data-judge="1" style="visibility:hidden"') + '>';
    }

    // Wired after each draw: judges a new logo, and puts the name, or nothing, in a broken one's place.
    function wireGlyphs(root) {
      var imgs = (root || document).querySelectorAll('.glyph img');
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i];
        if (img.getAttribute('data-wired')) continue;
        img.setAttribute('data-wired', '1');
        img.onerror = function () {
          var name = this.getAttribute('data-name'), parent = this.parentNode;
          if (!parent) return;
          if (name === null) { parent.removeChild(this); return; }
          var span = document.createElement('span');
          span.className = 'gname';
          span.textContent = name;
          parent.replaceChild(span, this);
          var tile = parent.parentNode;
          if (tile && tile.className.indexOf('nologo') === -1) tile.className += ' nologo';
        };
        if (img.getAttribute('data-judge')) {
          if (img.complete && img.naturalWidth) judgeLogo(img);
          else img.onload = function () { judgeLogo(this); };
        }
      }
    }

    function judgeLogo(img) {
      var look = 'mark';
      try {
        var w = 64, h = Math.max(1, Math.round(64 * img.naturalHeight / img.naturalWidth));
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        var g = c.getContext('2d');
        g.drawImage(img, 0, 0, w, h);
        var px = g.getImageData(0, 0, w, h).data, opaque = 0;
        for (var p = 3; p < px.length; p += 4) if (px[p] > 32) opaque++;
        if (opaque / (w * h) > 0.6) look = 'plate';
        // Nothing drawn: a placeholder, shown as the initials.
        else if (opaque / (w * h) < 0.02) look = 'none';
      } catch (e) {}
      try { window.localStorage.setItem(LOGO_KEY + img.getAttribute('src'), look); } catch (e) {}
      // Every copy of this logo on the page, at once.
      var same = /** @type {NodeListOf<HTMLImageElement>} */ (document.querySelectorAll('.glyph img[data-judge]'));
      for (var i = 0; i < same.length; i++) {
        if (same[i].getAttribute('src') !== img.getAttribute('src')) continue;
        for (var up = same[i].parentElement; up; up = up.parentElement) {
          if (up.tagName === 'SECTION' && up.getAttribute('data-key')) { rowChanged(up.getAttribute('data-key')); break; }
        }
        if (look === 'none') { /** @type {any} */ (same[i]).onerror(); continue; }
        same[i].className = look;
        same[i].removeAttribute('data-judge');
        same[i].style.visibility = '';
      }
      // The rows' markup changed under them; the next render redraws them.
    }

    /*
     * Providers' names as Home shows them. Playlists prefix a tier or country
     * ("VIP: ", "UK| ") and mark quality in superscript letters ("ᴴᴰ", "ᴿᴬᵂ"),
     * and many are in capitals, so every tile of a row would read "VIP: BBC
     * ...". The prefix goes, the marks become a quiet tag, and capitals are set
     * in title case, short words kept as acronyms (BBC, ITV, F1) unless they
     * are ordinary words. The dashboard's channel manager keeps the prefix and
     * every mark (tvchannels.js tvmTidy), to tell variants apart.
     */
    var SUPER = { '\u1d2c': 'A', '\u1d2e': 'B', '\u1d30': 'D', '\u1d31': 'E', '\u1d33': 'G', '\u1d34': 'H', '\u1d35': 'I', '\u1d36': 'J',
      '\u1d37': 'K', '\u1d38': 'L', '\u1d39': 'M', '\u1d3a': 'N', '\u1d3c': 'O', '\u1d3e': 'P', '\u1d3f': 'R', '\u1d40': 'T', '\u1d41': 'U',
      '\u2c7d': 'V', '\u1d42': 'W', '\u02b0': 'h', '\u1d49': 'e', '\u1d5b': 'v', '\u1d9c': 'c', '\u1da0': 'f', '\u1d56': 'p', '\u02e2': 's',
      '\u1d4f': 'k', '\u2074': '4', '\u2076': '6', '\u2070': '0', '\u00b9': '1', '\u00b2': '2', '\u00b3': '3', '\u2075': '5', '\u2078': '8', '\u2079': '9' };
    var SUPER_RE = /[\u1d2c-\u1d6a\u1d9c-\u1dbf\u02b0-\u02ff\u2070-\u209f\u2c7d\u00b9\u00b2\u00b3]+/g;
    var WORDS = ['and', 'the', 'of', 'on', 'in', 'at', 'to', 'for', 'one', 'two', 'sky', 'mix', 'box', 'max', 'now', 'plus', 'gold', 'life', 'kids', 'news',
      'live', 'main', 'event', 'club', 'arena', 'extra', 'film', 'films', 'sport', 'sports', 'more', 'plus', 'red', 'blue', 'jr', 'pop', 'fox', 'hits'];
    var KEEP_TAGS = /^(HD|FHD|UHD|4K|RAW|SD|HEVC|50FPS|60FPS|HDR)$/i;
    var TAIL_MARK = '(?:HD|FHD|UHD|SD|LQ|4K|8K|HEVC|H\\.?26[45]|RAW|HDR|\\d{2,3} ?FPS|\\d{3,4}P)';
    var TAIL_RE = new RegExp('\\s+(' + TAIL_MARK + '(?:/' + TAIL_MARK + ')*)$', 'i');
    function titleCase(s) {
      if (/[a-z]/.test(s)) return s;
      return s.replace(/[A-Z][A-Z0-9'\u00c0-\u00de]*/g, function (w) {
        if (w.length <= 3 && WORDS.indexOf(w.toLowerCase()) === -1) return w;
        return w.charAt(0) + w.slice(1).toLowerCase();
      });
    }
    function tidyName(raw) {
      var tags = [];
      var name = String(raw || '').replace(SUPER_RE, function (m) {
        var plain = '';
        for (var i = 0; i < m.length; i++) plain += SUPER[m.charAt(i)] || '';
        if (plain && KEEP_TAGS.test(plain) && tags.indexOf(plain.toUpperCase()) === -1) tags.push(plain.toUpperCase());
        return ' ';
      });
      // Decoration some providers add: "◉", "▶", "★", and iptv-org's Ⓖ and Ⓢ marks.
      name = name.replace(/[\u2190-\u21ff\u24b6-\u24e9\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff]+/g, ' ');
      // A tier or country tag before the name: "VIP: ", "UK| ", "[UK] ".
      // A clock an event channel starts with ("18:00 Nashville - Ottawa") is no tag.
      name = name.replace(/^\s*(?!\d{1,2}:\d{2}\b)(\[[^\]]{1,8}\]|[A-Z0-9+]{2,6}\s*[:|\u2022-])\s*/, '');
      name = name.replace(/\s+/g, ' ').replace(/^[\s\/|:-]+|[\s\/|:-]+$/g, '');
      // Marks written out at the end ("BBC NEWS HEVC", "ITV 1 HD/4K") go the same way as superscript ones.
      var m;
      while ((m = TAIL_RE.exec(name))) {
        var marks = m[1].replace(/\s/g, '').toUpperCase().split('/');
        for (var j = 0; j < marks.length; j++) if (KEEP_TAGS.test(marks[j]) && tags.indexOf(marks[j]) === -1) tags.push(marks[j]);
        name = name.slice(0, m.index).replace(/[\s\/|:-]+$/, '');
      }
      return { name: titleCase(name) || String(raw || ''), tags: tags };
    }
    function tidyGroup(raw) {
      var g = String(raw || '').replace(SUPER_RE, ' ').replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\/:-]+|[\s\/:-]+$/g, '');
      return titleCase(g);
    }
    // Applied once as the catalogue arrives; the provider's name stays in raw.
    function tidyItem(it) {
      if (it.raw !== undefined) return it;
      // A name the owner gave it stands as written.
      var n = it.renamed ? { name: it.name, tags: [] } : tidyName(it.name);
      it.raw = it.name;
      it.name = n.name;
      it.tags = n.tags;
      it.group = tidyGroup(it.group);
      return it;
    }

    function tvShows(id) { return tvGuide[id] || []; }

    // The programme on now, and its progress, or null.
    function tvNow(id) {
      var s = tvShows(id)[0];
      if (!s || s.start > Date.now() || s.end <= Date.now()) return null;
      return s;
    }
    function tvNext(id) {
      var list = tvShows(id);
      for (var i = 0; i < list.length; i++) if (list[i] && list[i].start > Date.now()) return list[i];
      return null;
    }
    function pctOf(s) { return Math.max(0, Math.min(100, (Date.now() - s.start) / (s.end - s.start) * 100)); }

    function refreshTvGuide() {
      if (!h.data() || (!(h.data().iptv && h.data().iptv.length) && !(h.data().iptvStatus && h.data().iptvStatus.lineup > 0))) return;
      getJson('/api/iptv/guide', function (r) {
        if (!r || !r.guide) return;
        var same = JSON.stringify(r.guide) === JSON.stringify(tvGuide);
        tvGuide = r.guide;
        clearTimeout(tvGuideTimer);
        // Redrawn at the next programme's start, not up to a minute late.
        if (r.nextChange && r.nextChange > Date.now()) {
          tvGuideTimer = setTimeout(refreshTvGuide, Math.min(r.nextChange - Date.now() + 800, 30 * 60000));
        }
        if (same) return;
        if (!state.arranging && h.data()) renderWhenStill();
        if (player.open) { renderBand(); if (player.list) renderList(); }
      });
    }

    function tvUnplayable(it) {
      if (it.missing) return t('home.tv.gone', 'Not in the playlist any more');
      if (it.unplayable === 'drm') return t('home.tv.drm', 'Protected (DRM): can’t play here');
      if (it.unplayable === 'headers') return t('home.tv.headers', 'Needs a player that sends its own headers');
      if (it.unplayable === 'offline') return t('home.tv.offline', 'Stream offline or unreachable');
      if (it.unplayable === 'blocked') return t('home.tv.blocked', 'Stream blocked or requires login');
      if (it.unplayable === 'gone') return t('home.tv.unavailable', 'Stream unavailable');
      if (it.unplayable) return t('home.tv.format', 'A stream this TV can’t open');
      return null;
    }

    var iptvPlayer = /** @type {any} */ (window).TVWebHomeIptv.create({
      videoEl: function () { return $('pvVideo'); },
      holdEl: function () { return $('pvHold'); },
      getJson: getJson,
      postJson: postJson,
      isFullOpen: function () { return !!player.open; },
      releaseVideo: releaseVideo,
      wallVideoYield: wallVideoYield,
      checkProtected: checkProtected,
      onReconnect: function () { if (tilePreview.target && tilePreview.target.tv) tilePreview.playing = false; },
      onLease: function (r) { if (typeof r.lineupRevision === 'number') loadLineup(r.lineupRevision); },
      showSubs: showSubs
    });

    // A tuner channel's teletext subtitles over the picture, in the full-screen player only; null hides them.
    var subsShown = '';
    function showSubs(lines) {
      var text = lines && player.open ? lines.join('\n') : '';
      if (text === subsShown) return;
      subsShown = text;
      var el = $('tvsubs');
      el.innerHTML = text ? lines.map(function (l) { return '<span>' + esc(l) + '</span>'; }).join('<br>') : '';
      el.className = text ? 'on' : '';
    }
    var tvStream = iptvPlayer.state;
    var playTvStream = iptvPlayer.play;
    var openTvStream = iptvPlayer.open;
    var stopTvStream = iptvPlayer.stop;
    var releaseMse = iptvPlayer.releaseMse;
    var lease = iptvPlayer.lease;
    var streamEvent = iptvPlayer.streamEvent;

    function formatText() {
      var v = $('pvVideo'), out = [];
      if (v.videoWidth && v.videoHeight) out.push(t('home.plate.sizeOnly', '{width} × {height}', { width: v.videoWidth, height: v.videoHeight }));
      else if (tvStream.radio && tvStream.bitrate) out.push(tvStream.bitrate + ' kbps');
      if (tvStream.format) out.push(tvStream.output === 'transcode' ? outputLabel('transcode') : tvStream.format);
      return out;
    }

    // ---------------------------------------------------------------- player

    /*
     * OK on an IPTV tile. Its order is the row's as it stands when the
     * player opens, kept until the lineup itself is changed (freshenPlayer),
     * so channel up and down and the numbers reach the same channels however
     * the row would reorder itself.
     */
    var player = { open: false, okDown: false, list: false, items: [], idx: 0, bandTimer: null, listTimer: null, group: 0, groups: [], lcol: 0,
      digits: '', digitTimer: null, failed: false, askLive: false, askTimer: null, askZap: null,
      // Opened from the guide: where it was, for Back to put it back (guideReturn).
      fromGuide: null,
      // pick: the channel list showing the menu, sound tracks, subtitles, the stream's format or sport
      // ('menu', 'audio', 'text', 'format', 'sport', 'recent') rather than channels; pcol: its focus;
      // pickBack: the lists it was opened over, for Left to go back through ('channels' for the channels).
      pick: '', pcol: 0, pickBack: [],
      // catchup: a programme from the archive, { prog, target, timer, tick, resume, presses }; target: where left and right are heading,
      // in seconds; resume: where it stopped; presses: left and right in a row.
      catchup: null,
      // prevId: the channel watched before this one, for Red; lastId: the one last full screen, kept over closes.
      prevId: '', lastId: '',
      // pickGroup: the channel list showing its groups, gcol the one in focus.
      pickGroup: false, gcol: 0,
      // The lineup moved while it could not be taken up (freshenPlayer); gone: the channel on screen, taken out of it.
      stale: false, gone: '' };
    // The channel last watched full screen, kept on the TV: the guide opens on it, and Previous channel goes to it.
    var LAST_KEY = 'gh-iptv-last';
    try { player.lastId = window.localStorage.getItem(LAST_KEY) || ''; } catch (e) {}

    /*
     * The channels played full screen, the latest first, for the menu's Recent
     * channels: kept in the page's storage, so they last over a restart.
     */
    var RECENT_KEY = 'gh-iptv-recent', RECENT_MAX = 9;
    var recent = [];
    try {
      var kept = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]');
      if (Object.prototype.toString.call(kept) === '[object Array]') recent = kept.filter(function (id) { return typeof id === 'string'; }).slice(0, RECENT_MAX);
    } catch (e) {}
    function noteWatched(it) {
      if (!it || !it.id || recent[0] === it.id) return;
      recent = [it.id].concat(recent.filter(function (id) { return id !== it.id; })).slice(0, RECENT_MAX);
      try { window.localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch (e) {}
    }
    // Those of them the lineup still has, but for the one playing.
    function recentItems() {
      var cur = playerChannel(), out = [];
      recent.forEach(function (id) {
        var i = indexIn(player.items, id);
        if (i !== -1 && !(cur && cur.id === id)) out.push(player.items[i]);
      });
      return out;
    }
    var BAND_MS = 5000, LIST_IDLE_MS = 10000, DIGIT_MS = 2000, ZAP_DWELL_MS = 600, EXPAND_MS = 280;
    var zapTimer = null;

    function tvItems() {
      var out = [];
      (h.data().order.iptv || []).forEach(function (id) { var it = byId('iptv', id); if (it) out.push(it); });
      return out;
    }

    /*
     * The whole lineup (/api/iptv/lineup): the row shows the favourites, and
     * the player, its channel list, the number keys and the guide go through
     * every channel in it. Read again when the server's lineup revision moves:
     * seen is the one a lease's reply gave, else it is the catalogue's.
     */
    var tvLineup = null, tvLineupRev = -1, tvLineupBusy = false, tvLineupNext = null;
    function loadLineup(seen) {
      var st = h.data() && h.data().iptvStatus;
      var rev = typeof seen === 'number' ? seen : st ? st.lineupRevision : null;
      if (typeof rev !== 'number' || rev === tvLineupRev) return;
      // Heard of while one is read: compared with what that one brings.
      if (tvLineupBusy) { tvLineupNext = rev; return; }
      tvLineupBusy = true;
      tvLineupNext = null;
      getJson('/api/iptv/lineup', function (r) {
        tvLineupBusy = false;
        if (!r || !r.ok) return;
        (r.channels || []).forEach(tidyItem);
        var bySection = {};
        (r.sections || []).forEach(function (sec) { bySection[sec.id] = sec; });
        tvLineup = { channels: r.channels || [], sections: r.sections || [], bySection: bySection, favourites: r.favourites || [],
          lists: r.lists || [] };
        if (guide.open) guideRegroup();
        tvLineupRev = r.revision;
        freshenPlayer();
        // The names the events are read from came with this lineup.
        loadSport(true);
        openAskedGuide();
        if (h.openAskedPlay) h.openAskedPlay();
        if (tvLineupNext !== null) loadLineup(tvLineupNext);
      });
    }
    function playable(it) { return !it.missing && !it.unplayable && !it.pending; }

    /*
     * The Sport row (/api/iptv/events): the events the lineup's event channels
     * are named after, those on now first and then those to come, each by its
     * start. The names change only with the lineup, so they are asked for when
     * that does and otherwise every quarter of an hour, an empty answer
     * included; what is on is told by the clock here each minute, so an event
     * moves up as it starts with nothing asked.
     */
    var SPORT_EARLY_MS = 10 * 60000, SPORT_TICK_MS = 60000, SPORT_ASK_MS = 15 * 60000;
    var sportEvents = [], sportBusy = false, sportTimer = null, sportAsked = 0;
    function loadSport(lineupChanged) {
      if (!sportTimer) sportTimer = setInterval(function () { if (!document.hidden) loadSport(); }, SPORT_TICK_MS);
      if (sportBusy || !h.data() || !(h.data().iptvStatus && h.data().iptvStatus.lineup > 0) || !h.layout() || rowOff('sport')) return;
      if (!lineupChanged && sportAsked && Date.now() - sportAsked < SPORT_ASK_MS && Date.now() >= sportAsked) return sportRedraw();
      sportBusy = true;
      sportAsked = Date.now();
      getJson('/api/iptv/events', function (r) {
        sportBusy = false;
        if (!r || !r.ok) return;
        sportEvents = r.events || [];
        if (sportEvents.length && !sportReminders) { sportReminders = true; loadReminders(); }
        sportRedraw();
      });
    }
    var sportReminders = false, sportDrawn = '';
    function sportRedraw() {
      var now = sportTiles().map(function (e) { return e.id + (e.live ? '!' : '') + (hasReminder(e.item, e) ? 'r' : ''); }).join(' ');
      if (now === sportDrawn) return;
      sportDrawn = now;
      rowChanged('sport');
      if (!state.arranging && h.data() && h.layout()) renderWhenStill();
    }
    function sportTiles() {
      if (!sportEvents.length || !tvLineup) return [];
      var byId = {}, now = Date.now(), live = [], later = [];
      tvLineup.channels.forEach(function (c) { byId[c.id] = c; });
      sportEvents.forEach(function (e) {
        var c = byId[e.id];
        if (!c || !playable(c) || e.end <= now) return;
        var on = e.start <= now;
        (on ? live : later).push({ id: 'sp' + e.id + '@' + e.start, item: c, title: e.title, start: e.start, end: e.end, live: on });
      });
      return live.concat(later);
    }
    function lineupItems() { return (tvLineup && tvLineup.channels.length ? tvLineup.channels : tvItems()).filter(playable); }
    // A section's name: the owner's, else its group's, else the picks'.
    function sectionName(key) {
      var own = ownList(key);
      if (own) return own.name;
      var sec = tvLineup && tvLineup.bySection[key];
      if (sec) return sec.name || (sec.kind === 'group' ? tidyGroup(sec.group) : '') || t('home.tv.myChannels', 'My channels');
      return key || t('home.tv.ungrouped', 'Channels');
    }
    function sectionOf(it) { return tvLineup && it.sid ? it.sid : it.group || ''; }
    // One of the owner's lists by its key in the tabs and the channel list ('L' and its id), or null.
    function ownList(key) {
      if (!tvLineup || typeof key !== 'string' || key.charAt(0) !== 'L') return null;
      for (var i = 0; i < tvLineup.lists.length; i++) if ('L' + tvLineup.lists[i].id === key) return tvLineup.lists[i];
      return null;
    }
    // A list's channels from those given, in the list's order.
    function inList(list, items) {
      var byId = {};
      items.forEach(function (it) { byId[it.id] = it; });
      return list.ids.map(function (id) { return byId[id]; }).filter(Boolean);
    }
    function ownListKeys() {
      return tvLineup ? tvLineup.lists.filter(function (l) { return l.ids.length; }).map(function (l) { return 'L' + l.id; }) : [];
    }

    // prog: a programme from the channel's archive to play, rather than the channel live.
    function openPlayer(it, prog, scope) {
      player.fromGuide = null;
      player.scope = scope || null;
      endCatchup();
      if (prog) player.catchup = { prog: prog, target: null, timer: null, tick: null, resume: 0, presses: 0 };
      var adopt = !prog && tilePreview.target && tilePreview.target.tv && tilePreview.target.item.id === it.id && tilePreview.playing && !tilePreview.blank &&
        // An MPEG-TS preview opens again full screen when live TV may pause: from the recording, which can.
        !(h.data() && h.data().iptvStatus && h.data().iptvStatus.timeshift && tvStream.format === 'MPEG-TS' && !tvStream.timeshift);
      var pv = $('preview'), from = null;
      if (adopt) {
        var rect = pv.getBoundingClientRect(), stage = $('stage').getBoundingClientRect(), scale = stage.width / 1920;
        from = { x: (rect.left - stage.left) / scale, y: (rect.top - stage.top) / scale, w: rect.width / scale, h: rect.height / scale };
      }
      // The preview's dwell and no-picture timers go before the player takes the
      // <video>: stopPreview leaves the player's stream alone once it is open.
      if (!adopt) stopPreview();
      // The full-screen picture must leave the row, which the player hides.
      parkPreview();
      player.items = lineupItems();
      // A favourite whose section has not been read yet plays from the row's list.
      if (indexIn(player.items, it.id) === -1) player.items = tvItems().filter(function (x) { return !x.missing && !x.unplayable; });
      player.idx = Math.max(0, indexIn(player.items, it.id));
      if (player.lastId && player.lastId !== it.id) player.prevId = player.lastId;
      player.open = true;
      player.list = false;
      player.stale = false;
      player.gone = '';
      player.failed = false;
      state.rail = false;
      postJson('/api/home/open', { kind: 'iptv', id: it.id });
      if (adopt) {
        // The preview's picture grows into the player: the stream is not opened again.
        tilePreview.gen++;
        clearTimeout(tilePreview.timer);
        tilePreview.target = null;
        // The row and lineup are separate replies, with separate objects for the same channel.
        tvStream.item = playerChannel();
        tvStream.onState = playerState;
        tvStream.muted = false;
        $('pvVideo').muted = false;
        pv.className = 'on full';
        expandFrom(pv, from);
        // The same stream, now full screen.
        lease(true);
        noteWatched(playerChannel());
      } else {
        pv.className = 'on full';
        startPlayerStream();
      }
      $('now').className = 'previewing';
      stageClass();
      showBand();
      if (adopt) renderPmsg();
    }

    function expandFrom(pv, r) {
      var s = 'translate(' + r.x + 'px,' + r.y + 'px) scale(' + (r.w / 1920) + ',' + (r.h / 1080) + ')';
      pv.style.webkitTransition = pv.style.transition = 'none';
      pv.style.webkitTransform = pv.style.transform = s;
      void pv.offsetWidth;
      var ease = '-webkit-transform ' + EXPAND_MS + 'ms cubic-bezier(.2,.7,.2,1)';
      pv.style.webkitTransition = ease;
      pv.style.transition = 'transform ' + EXPAND_MS + 'ms cubic-bezier(.2,.7,.2,1)';
      pv.style.webkitTransform = pv.style.transform = 'none';
      setTimeout(function () { pv.style.webkitTransition = pv.style.transition = ''; pv.style.webkitTransform = pv.style.transform = ''; }, EXPAND_MS + 40);
    }

    function indexIn(list, id) {
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return i;
      return -1;
    }

    function playerChannel() { return player.items[player.idx]; }

    /*
     * The lineup was read again with the player open: its channels are the new
     * ones, and the channel on screen plays on. One taken out of the lineup
     * keeps its place until it is left, so channel up and down go on from there.
     * An open channel list is not redrawn under the viewer: it waits to close.
     */
    function freshenPlayer() {
      player.stale = false;
      if (!player.open) return;
      if (player.list || player.askLive) { player.stale = true; return; }
      var cur = playerChannel(), list = lineupItems().slice();
      if (!cur || !list.length) return;
      var at = indexIn(list, cur.id);
      player.gone = at === -1 ? cur.id : '';
      if (at === -1) {
        at = Math.min(player.idx, list.length);
        list.splice(at, 0, cur);
      } else {
        // The stream is tied to this object, so it takes the new name and number itself.
        var now = list[at], k;
        for (k in cur) if (cur.hasOwnProperty(k) && !now.hasOwnProperty(k) && k !== 'unplayable') delete cur[k];
        for (k in now) if (now.hasOwnProperty(k)) cur[k] = now[k];
        list[at] = cur;
      }
      player.items = list;
      player.idx = at;
      if (player.failed && takenOut()) goneMessage();
      renderBand();
    }
    // Not in the lineup at all, rather than waiting there to be read.
    function takenOut() { return !!player.gone && !!tvLineup && indexIn(tvLineup.channels, player.gone) === -1; }
    function goneMessage() { renderPmsg(t('home.tv.channelGone', 'This channel is no longer in the lineup'), ''); }

    function startPlayerStream() {
      if (player.catchup) return startCatchup(0);
      var it = playerChannel();
      if (lockedNow(it)) return lockedChannel(it, startPlayerStream);
      player.failed = false;
      noteWatched(it);
      renderPmsg(t('home.tv.connecting', 'Connecting to {name}', { name: it.name }));
      playTvStream(it, false, playerState);
    }

    /*
     * A radio station plays with a black picture. While neither the band nor
     * the list is open, Home's Glow fills the screen in the colour of its logo
     * (the mean of its opaque pixels, read once on a small canvas), with the
     * logo softly blurred in the middle. Nothing on it is sharp or still: the
     * logo drifts slowly, so an OLED panel does not keep it.
     */
    var RADIO_DEFAULT = '#3a4f78';
    var RADIO_ROAM_MS = 75000;
    var radioRoamTimer = null;
    var radioRoamPos = { x: 0, y: 0 };
    function stopRadioRoam() {
      clearTimeout(radioRoamTimer);
      radioRoamTimer = null;
    }
    function pickRadioSpot(prev) {
      var x = 0, y = 0;
      for (var tries = 0; tries < 8; tries++) {
        x = Math.round((Math.random() * 2 - 1) * 660);
        y = Math.round((Math.random() * 2 - 1) * 340);
        if (!prev) break;
        var dx = x - prev.x, dy = y - prev.y;
        if (dx * dx + dy * dy >= 350 * 350) break;
      }
      return { x: x, y: y };
    }
    function applyRadioPos(el, pos) {
      var tr = 'translate(' + pos.x + 'px,' + pos.y + 'px)';
      el.style.webkitTransform = tr;
      el.style.transform = tr;
    }
    function startRadioRoam(el) {
      stopRadioRoam();
      if (!el) return;
      radioRoamPos = pickRadioSpot(null);
      el.style.webkitTransition = 'none';
      el.style.transition = 'none';
      applyRadioPos(el, radioRoamPos);
      // Force layout so the first random start doesn't animate from (0,0), then roam slowly.
      void el.offsetWidth;
      el.style.webkitTransition = '';
      el.style.transition = '';
      function step() {
        radioRoamPos = pickRadioSpot(radioRoamPos);
        applyRadioPos(el, radioRoamPos);
        radioRoamTimer = setTimeout(step, RADIO_ROAM_MS);
      }
      radioRoamTimer = setTimeout(step, 50);
    }
    function radioArt() {
      var box = $('radioArt'), it = playerChannel();
      var mode = (h.layout() && h.layout().radioScreen) || 'glow';
      var withLogo = mode !== 'text' && hasRadioLogo(it);
      var withText = !withLogo && (mode === 'text' || mode === 'logo' || mode === 'glow');
      var on = mode !== 'black' && player.open && !player.catchup && tvStream.radio && tvStream.playing && it && tvStream.item === it;
      if (!on) {
        stopRadioRoam();
        if (box.getAttribute('data-for')) h.radioGlow.stop();
        box.className = '';
        box.innerHTML = '';
        box.removeAttribute('data-for');
        return;
      }
      var key = mode + ':' + it.id + (withLogo ? ':' + it.logo : ':' + (it.name || ''));
      if (box.getAttribute('data-for') !== key) {
        stopRadioRoam();
        if (box.getAttribute('data-for')) h.radioGlow.stop();
        box.setAttribute('data-for', key);
        var inner = mode === 'glow' ? '<canvas class="glow"></canvas>' : '';
        if (withLogo) inner += '<div class="soft"></div>';
        else if (withText) inner += '<div class="soft rtxt">' + esc(it.name || '') + '</div>';
        box.innerHTML = inner;
        if (mode === 'glow') {
          var canvas = box.firstChild;
          h.radioGlow.start(canvas, RADIO_DEFAULT);
          if (withLogo) {
            box.lastChild.style.backgroundImage = 'url("' + String(it.logo).replace(/"/g, '%22') + '")';
            startRadioRoam(box.lastChild);
            logoColour(it.logo, function (hex) {
              if (hex && box.getAttribute('data-for') === key) h.radioGlow.start(canvas, hex);
            });
          } else if (withText) {
            startRadioRoam(box.lastChild);
          }
        } else if (withLogo) {
          box.firstChild.style.backgroundImage = 'url("' + String(it.logo).replace(/"/g, '%22') + '")';
          startRadioRoam(box.firstChild);
        } else if (withText) {
          startRadioRoam(box.firstChild);
        }
      }
      box.className = 'on';
    }

    // The mean colour of a logo's opaque pixels as #rrggbb, or null.
    function logoColour(src, cb) {
      var img = new Image();
      img.onload = function () {
        try {
          var c = document.createElement('canvas'), w = 40, hgt = 24;
          c.width = w;
          c.height = hgt;
          var g = c.getContext('2d');
          g.drawImage(img, 0, 0, w, hgt);
          var d = g.getImageData(0, 0, w, hgt).data, r = 0, gr = 0, b = 0, n = 0;
          for (var i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 128) continue;
            r += d[i]; gr += d[i + 1]; b += d[i + 2]; n++;
          }
          if (!n) return cb(null);
          cb('#' + [r, gr, b].map(function (x) { return ('0' + Math.round(x / n).toString(16)).slice(-2); }).join(''));
        } catch (e) { cb(null); }
      };
      img.onerror = function () { cb(null); };
      img.src = src;
    }

    function playerState(s, why) {
      if (!player.open) return;
      radioArt();
      if (player.catchup) return catchupState(s);
      if (s !== 'format') endAskLive();
      if (s === 'playing') { player.failed = false; renderPmsg(); renderBand(); }
      else if (s === 'format') renderBand();
      else if (s === 'reconnecting') renderPmsg(t('home.tv.reconnecting', 'Reconnecting to {name}', { name: tvStream.item ? tvStream.item.name : '' }));
      else if (s === 'nopicture' || s === 'failed' || s === 'stopped') {
        // Nothing plays: the stream, its lease and the screen saver's hold go.
        // The channel stays chosen, for OK to try again.
        // Only a provider's account has a limit on streams: a plain list has no account to blame.
        var hasAccount = tvStream.account;
        stopTvStream();
        player.failed = true;
        if (takenOut()) goneMessage();
        else renderPmsg(why === 'tuner-busy' ? t('home.tv.tunerBusy', 'All tuners are busy') :
          s === 'stopped' ? t('home.tv.stopped', 'The stream stopped') : t('home.tv.noStream', 'This channel isn’t playing'),
          hasAccount ? t('home.tv.tryAgain', 'OK tries again. If someone else is watching on this account, it may allow only one stream.') : t('home.tv.tryAgainPlain', 'OK tries again.'));
        showBand(true);
      }
    }

    /*
     * A channel that would not play may carry DRM its playlist does not
     * declare: the server reads its stream's playlists once, and marks it in
     * the lineup if so. Asked once a visit for each channel.
     */
    var protectedAsked = {};
    function checkProtected(it) {
      if (!it || !it.pl || !it.key || protectedAsked[it.id]) return;
      protectedAsked[it.id] = true;
      postJson('/api/iptv/check', { pl: it.pl, key: it.key }, function (r) {
        var reason = r && r.reason && r.reason !== 'ok' ? r.reason : (r && r.protected === true ? 'drm' : '');
        if (!reason) return;
        it.unplayable = reason;
        if (player.open && player.failed && tvStream.item === it) renderPmsg(tvUnplayable(it), '');
        if (guide.open) renderGuide();
      });
    }

    function renderPmsg(title, detail) {
      var el = $('pmsg');
      if (!title) { el.className = ''; return; }
      el.innerHTML = '<b>' + esc(title) + '</b>' + (detail ? '<span>' + esc(detail) + '</span>' : '');
      el.className = 'show';
    }

    // Back to Home, the tile in focus. With Live preview on, the picture
    // shrinks back to the preview and goes on playing there.
    function closePlayer(toGuide) {
      if (!player.open) return;
      var it = playerChannel();
      var back = toGuide ? player.fromGuide : null;
      if (it) { player.lastId = it.id; try { window.localStorage.setItem(LAST_KEY, it.id); } catch (e) {} }
      player.fromGuide = null;
      player.open = false;
      radioArt();
      player.list = false;
      clearTimeout(player.bandTimer);
      clearTimeout(player.listTimer);
      clearTimeout(zapTimer);
      clearDigits();
      endAskLive();
      renderPmsg();
      $('player').className = '';
      var pv = $('preview');
      // The row takes its new order now, so the tile is found again by id.
      if (it) {
        var ri = h.layout().rows.indexOf('iptv');
        if (ri !== -1) {
          state.row = ri;
          var c = indexIn(items('iptv'), it.id);
          if (c !== -1) state.col.iptv = c;
        }
      }
      // A paused picture is not left playing on the row.
      // Nor is a programme from the archive: the row's preview is the channel live.
      var keep = !back && !player.catchup && h.layout().livePreview === true && tvStream.playing && !tvStream.paused && !document.hidden && it;
      endCatchup();
      if (keep) {
        tvStream.muted = previewMuted();
        $('pvVideo').muted = tvStream.muted;
        pv.className = 'on';
        tilePreview.target = { key: 'tv' + it.id, row: 'iptv', col: indexIn(items('iptv'), it.id), item: it, port: 0, tv: true };
        tilePreview.playing = true;
        tilePreview.blank = false;
        tvStream.onState = previewState(tilePreview.gen);
        lease(true);
        renderTvPreviewInfo();
      } else {
        stopTvStream();
        pv.className = '';
        $('now').className = '';
      }
      stageClass();
      render();
      renderNow();
      if (back) guideReturn(back, it);
    }

    function showBand(stay) {
      if (player.list) return;
      renderBand();
      $('player').className = 'band';
      clearTimeout(player.bandTimer);
      if (stay && (player.failed || tvStream.paused || tvStream.seekTarget !== null)) return;
      player.bandTimer = setTimeout(function () {
        if (player.open && !player.list) $('player').className = '';
      }, BAND_MS);
    }

    function toggleBand() {
      if (/\bband\b/.test($('player').className)) {
        clearTimeout(player.bandTimer);
        $('player').className = '';
      } else showBand();
    }

    // Picons draw their logo anywhere on a transparent canvas (a 220x132 one at its left, a 400x170 one
    // nearer the top), so the band scales the drawn part, not the file, to its box and centres that.
    var logoBounds = {};
    function drawnBounds(img) {
      try {
        var k = Math.min(1, 400 / img.naturalWidth), w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        var g = c.getContext('2d');
        g.drawImage(img, 0, 0, w, h);
        var px = g.getImageData(0, 0, w, h).data, left = w, right = -1, top = h, bottom = -1;
        for (var y = 0; y < h; y++) {
          for (var x = 0; x < w; x++) {
            if (px[(y * w + x) * 4 + 3] <= 32) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            bottom = y;
          }
        }
        if (right < left) return null;
        return { x: left / k, y: top / k, w: (right - left + 1) / k, h: (bottom - top + 1) / k };
      } catch (e) { return null; }
    }
    function fitBandLogo() {
      var box = $('bdGlyph'), img = /** @type {HTMLImageElement} */ (box.querySelector('img'));
      if (!img) return;
      var apply = function () {
        var src = img.getAttribute('src') || '';
        if (!(src in logoBounds)) logoBounds[src] = drawnBounds(img);
        var b = logoBounds[src];
        if (!b) return;
        var bw = box.clientWidth, bh = box.clientHeight, scale = Math.min(bw / b.w, bh / b.h);
        img.style.position = 'absolute';
        img.style.width = Math.round(img.naturalWidth * scale) + 'px';
        img.style.height = Math.round(img.naturalHeight * scale) + 'px';
        img.style.left = Math.round((bw - b.w * scale) / 2 - b.x * scale) + 'px';
        img.style.top = Math.round((bh - b.h * scale) / 2 - b.y * scale) + 'px';
      };
      if (img.complete && img.naturalWidth) apply();
      else img.addEventListener('load', apply);
    }

    function renderBand() {
      var it = playerChannel();
      radioArt();
      if (!it) return;
      if (player.catchup) return renderCatchupBand(it);
      $('bdGlyph').innerHTML = glyphHtml(it);
      wireGlyphs($('bdGlyph'));
      fitBandLogo();
      $('band').className = logosShown() ? '' : 'nologo';
      $('bdName').textContent = it.name;
      $('bdNum').textContent = it.number || String(indexIn(player.items, it.id) + 1);
      var now = tvNow(it.id), next = tvNext(it.id);
      $('bdNow').innerHTML = now ? esc(now.title) : '<span class="t">' + esc(it.group || '') + '</span>';
      $('bdTime').textContent = now ? hm(new Date(now.start)) + '\u2013' + hm(new Date(now.end)) : '';
      $('bdNext').innerHTML = next ? '<span class="nx"><b>' + esc(t('home.tv.next', 'Next')) + '</b>' + esc(next.title) + '</span><span class="at">' + esc(hm(new Date(next.start))) + '</span>' : '';
      $('bdBar').style.width = now ? Math.round(pctOf(now) * 10) / 10 + '%' : '0';
      $('bdBar').parentNode.style.visibility = now ? '' : 'hidden';
      var fmt = formatText();
      if (it.tags && it.tags.length && !fmt.length) fmt = it.tags;
      // What is playing first, then the keys.
      var details = [];
      if (player.idx + 1) details.push(t('home.tv.position', '{n} of {total}', { n: indexIn(scopeItems(), playerChannel().id) + 1, total: scopeItems().length }));
      if (fmt.length) details.push(fmt.join('\u2002\u2002'));
      if (tvStream.item === it && tsText()) details.push(tsText());
      $('bdFmt').innerHTML = spans(details.concat(keyHints(it)));
    }

    // Minutes and seconds, or hours too, for how long a pause can last and how far behind live.
    function clockText(secs) {
      var s = Math.max(0, Math.round(secs)), m = Math.floor(s / 60), r = s % 60;
      var two = function (n) { return (n < 10 ? '0' : '') + n; };
      // With a unit, as 35:18 alone does not say whether it is minutes or hours.
      return m >= 60 ? Math.floor(m / 60) + ':' + two(m % 60) + ':' + two(r) + ' h' : m + ':' + two(r) + ' min';
    }

    function tsText() {
      if (!tvStream.timeshift) return Date.now() - tvStream.noPauseAt < BAND_MS ? t('home.tv.noPause', 'This channel can’t pause now') : '';
      if (tvStream.seekTarget !== null) return tvStream.seekTarget > 0 ? t('home.tv.seekTo', '{time} behind live', { time: clockText(tvStream.seekTarget) }) : t('home.tv.seekLive', 'Live');
      if (tvStream.paused) return tsLeft() === null ? t('home.tv.paused', 'Paused') : t('home.tv.pausedLeft', 'Paused, {time} left', { time: clockText(tsLeft()) });
      if (tvStream.behindMs >= 1000) return t('home.tv.behind', '{time} behind live. Back goes to live.', { time: clockText(tvStream.behindMs / 1000) });
      return '';
    }

    // How long a pause can go on: what the buffer holds at most, less the picture's
    // time behind live. Not the server's read place, which the player's buffering moves.
    function tsLeft() { return tvStream.capacity === null ? null : Math.max(0, tvStream.capacity - tsBehind()); }

    // Seconds the picture is behind the live point, a pause still running counted.
    function tsBehind() { return (tvStream.behindMs + (tvStream.paused ? Date.now() - tvStream.pausedAt : 0)) / 1000; }

    /*
     * Pause and play, for a channel played from the server's recording on a
     * USB stick (lib/iptv-timeshift). The <video> pauses on a local stream,
     * which keeps its place while the recording goes on. Left and right move
     * 30 s back and forward in what the stick holds, and Back, behind live,
     * asks before going to the live point (a Magic Remote has no Stop): each
     * opens the recording again at the new place, as a live MPEG-TS stream
     * cannot seek.
     */
    var TS_STEP_S = 30;
    // Closer to live than this, Back closes the player as ever.
    var TS_LIVE_S = 3;
    var ASK_MS = 10000;
    // How often a pause asks what the buffer holds at most, and redraws the time
    // left, and how close to the end it plays on rather than lose its place.
    var TS_POLL_MS = 1000;
    var TS_PLAY_ON_S = 15;
    function tsPause() {
      if (tvStream.paused) return;
      // Into the server's log either way, as whether the key reaches the page differs by remote.
      streamEvent(tvStream.timeshift && tvStream.playing ? 'pause' : 'no-pause', {});
      if (!tvStream.timeshift || !tvStream.playing) {
        tvStream.noPauseAt = Date.now();
        return showBand();
      }
      try { $('pvVideo').pause(); } catch (e) {}
      tvStream.paused = true;
      tvStream.pausedAt = Date.now();
      lease(true);
      showBand(true);
      tsPoll();
    }

    function tsPlay() {
      if (!tvStream.paused) return;
      tvStream.behindMs += Date.now() - tvStream.pausedAt;
      tvStream.paused = false;
      tvStream.capacity = null;
      clearTimeout(tvStream.tsTimer);
      tvStream.tsTimer = null;
      var played = $('pvVideo').play();
      if (played && played.then) played.then(null, function () {});
      lease(true);
      showBand();
    }

    // The recording opened again that many seconds behind live, 0 the live point.
    function tsReopen(behind) {
      if (!tvStream.timeshift) return;
      var it = tvStream.item, cb = tvStream.onState, gen = ++tvStream.gen;
      clearInterval(tvStream.watch);
      tvStream.watch = null;
      clearTimeout(tvStream.tsTimer);
      clearTimeout(tvStream.seekTimer);
      clearTimeout(tvStream.retryTimer);
      tvStream.tsTimer = tvStream.seekTimer = tvStream.retryTimer = null;
      tvStream.seekTarget = null;
      tvStream.paused = false;
      tvStream.capacity = null;
      tvStream.playing = false;
      releaseVideo();
      tvStream.item = it;
      tvStream.onState = cb;
      tvStream.behindMs = behind * 1000;
      tvStream.seekTo = behind;
      streamEvent(behind ? 'seek' : 'live', {});
      lease(true);
      openTvStream(gen);
      showBand();
    }

    function tsCanSeek() { return tvStream.timeshift && tvStream.everPlayed && !player.failed && tvStream.item === playerChannel(); }

    // Left and right: presses within a moment add up, then the recording opens there.
    function tsSeek(delta) {
      var from = tvStream.seekTarget !== null ? tvStream.seekTarget : tsBehind();
      var to = Math.max(0, Math.round(from + delta));
      if (tvStream.kept !== null) to = Math.min(to, tvStream.kept);
      // Forward at the live point: nowhere to go.
      if (delta < 0 && from < TS_LIVE_S && tvStream.seekTarget === null) return showBand();
      tvStream.seekTarget = to;
      var it = tvStream.item, gen = tvStream.gen;
      // How much the stick holds, to stop at; the server stops there too.
      getJson('/api/iptv/timeshift?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key), function (r) {
        if (gen !== tvStream.gen) return;
        tvStream.kept = r && r.ok && typeof r.kept === 'number' ? r.kept : null;
        if (tvStream.kept !== null && tvStream.seekTarget !== null && tvStream.seekTarget > tvStream.kept) {
          tvStream.seekTarget = tvStream.kept;
          if (player.open) renderBand();
        }
      });
      showBand(true);
      clearTimeout(tvStream.seekTimer);
      tvStream.seekTimer = setTimeout(function () {
        tvStream.seekTimer = null;
        if (gen !== tvStream.gen || tvStream.seekTarget === null) return;
        tsReopen(tvStream.seekTarget);
      }, ZAP_DWELL_MS);
    }

    // Back or Stop behind live, and changing channel from there: asked first,
    // as the place in the recording is lost by it. zap: the channel's index
    // asked about, or null for going back to live.
    function askLive(zap) {
      player.askLive = true;
      player.askZap = typeof zap === 'number' ? zap : null;
      if (player.askZap === null) renderPmsg(t('home.tv.liveAsk', 'Back to live?'), t('home.tv.liveAskDetail', 'OK goes to live. Back stays here.'));
      else renderPmsg(t('home.tv.zapAsk', 'Change channel?'), t('home.tv.zapAskDetail', 'The recording of this channel is lost. OK changes. Back stays here.'));
      clearTimeout(player.askTimer);
      player.askTimer = setTimeout(function () { if (player.askLive) { endAskLive(); renderPmsg(); } }, ASK_MS);
    }

    function endAskLive() {
      player.askLive = false;
      player.askZap = null;
      clearTimeout(player.askTimer);
      player.askTimer = null;
    }

    function tsBehindLive() { return tvStream.timeshift && (tvStream.paused || tvStream.seekTarget !== null || tsBehind() > TS_LIVE_S); }

    function tsPoll() {
      clearTimeout(tvStream.tsTimer);
      tvStream.tsTimer = null;
      var it = tvStream.item, gen = tvStream.gen;
      if (!tvStream.paused || !it) return;
      getJson('/api/iptv/timeshift?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key), function (r) {
        if (gen !== tvStream.gen || !tvStream.paused) return;
        tvStream.capacity = r && r.ok && typeof r.capacity === 'number' ? r.capacity : null;
        // The recording is about to reach the pause: play on rather than lose the place.
        if (tsLeft() !== null && tsLeft() <= TS_PLAY_ON_S) return tsPlay();
        if (player.open) renderBand();
        tvStream.tsTimer = setTimeout(tsPoll, TS_POLL_MS);
      });
    }

    /*
     * Channel up and down stay in the group the channel was picked from: a
     * section or one of the owner's lists (its key), or the favourites ('*').
     * A channel reached another way, by its number or the search, is outside
     * it, and they go through the whole lineup again.
     */
    function scopeItems() {
      var key = player.scope, cur = playerChannel(), list = null;
      if (key === '*') list = player.items.filter(function (it) { return it.fav; });
      else if (key) list = ownList(key) ? inList(ownList(key), player.items) : player.items.filter(function (it) { return sectionOf(it) === key; });
      if (!list || !cur || indexIn(list, cur.id) === -1) { player.scope = null; return player.items; }
      return list;
    }
    function zapStep(dir) {
      if (!player.items.length || !playerChannel()) return;
      var list = scopeItems(), at = indexIn(list, playerChannel().id);
      zapTo(indexIn(player.items, list[(at + dir + list.length) % list.length].id));
    }

    // The channel a channel up, down or number reaches, after a short dwell.
    function zapTo(idx, confirmed) {
      if (!player.items.length) return;
      idx = (idx + player.items.length) % player.items.length;
      // Behind live, the picture the recording holds goes with the channel.
      if (!confirmed && idx !== player.idx && tsBehindLive()) { clearDigits(); return askLive(idx); }
      if (idx !== player.idx && playerChannel()) player.prevId = playerChannel().id;
      player.idx = idx;
      // A channel taken out of the lineup goes from the list once it is left.
      if (player.gone && playerChannel().id !== player.gone) {
        var was = indexIn(player.items, player.gone);
        player.gone = '';
        if (was !== -1) { player.items.splice(was, 1); if (was < idx) player.idx--; }
      }
      player.failed = false;
      endCatchup();
      stopTvStream();
      endAskLive();
      renderPmsg();
      showBand();
      if (player.list) { player.lcol = indexIn(groupItems(), playerChannel().id); renderList(); }
      clearTimeout(zapTimer);
      zapTimer = setTimeout(function () {
        if (!player.open) return;
        if (player.stale) freshenPlayer();
        postJson('/api/home/open', { kind: 'iptv', id: playerChannel().id });
        startPlayerStream();
      }, ZAP_DWELL_MS);
    }

    // The list's pages: the lineup's sections, in their order.
    function listGroups() {
      // The owner's lists first, in their order, as in the guide's tabs.
      var out = ownListKeys().filter(function (k) { return inList(ownList(k), player.items).length; });
      player.items.forEach(function (it) { if (out.indexOf(sectionOf(it)) === -1) out.push(sectionOf(it)); });
      return out;
    }
    function groupItems() {
      var g = player.groups[player.group], own = ownList(g);
      if (own) return inList(own, player.items);
      return player.items.filter(function (it) { return sectionOf(it) === g; });
    }

    function openList() {
      player.groups = listGroups();
      scopeItems();
      // The group channel up and down go through, where there is one: else the channel's section.
      player.group = Math.max(0, player.groups.indexOf(player.scope && player.scope !== '*' ? player.scope : sectionOf(playerChannel())));
      player.lcol = Math.max(0, indexIn(groupItems(), playerChannel().id));
      player.list = true;
      player.pickGroup = false;
      renderList();
      // The band and the list are not shown together.
      clearTimeout(player.bandTimer);
      $('player').className = 'list';
      listIdle();
    }

    function closeList() {
      player.list = false;
      player.pickGroup = false;
      player.pick = '';
      player.pickBack = [];
      clearTimeout(player.listTimer);
      $('player').className = '';
      if (player.stale) freshenPlayer();
    }

    function listIdle() {
      clearTimeout(player.listTimer);
      player.listTimer = setTimeout(function () { if (player.open && player.list) closeList(); }, LIST_IDLE_MS);
    }

    // Seven channels are drawn, the focus on the middle one. At either end of the section the list stops and the focus moves instead.
    var LIST_ROWS = 7, LIST_MIDDLE = 3;
    /*
     * Left in the channel list: its groups (the lineup's sections and the
     * owner's lists), to go to one without paging through them. OK or Right
     * shows that group's channels; Left or Back goes back to the channels.
     */
    function renderGroupPick() {
      $('clGroup').textContent = t('home.tv.groups', 'Groups');
      $('clCount').textContent = '';
      var html = '', n = player.groups.length;
      var from = Math.max(0, Math.min(player.gcol - LIST_MIDDLE, n - LIST_ROWS));
      player.groups.slice(from, from + LIST_ROWS).forEach(function (g, k) {
        var i = from + k, own = ownList(g);
        var count = own ? inList(own, player.items).length : player.items.filter(function (it) { return sectionOf(it) === g; }).length;
        html += '<div class="cl pk' + (i === player.gcol ? ' focus' : '') + (i === player.group ? ' on' : '') + '" data-lg="' + i + '">' +
          '<div class="glyph">' + groupPicture(g, false) + '</div><div class="n">' + (i + 1) + '</div><div class="c"><div class="nm">' + esc(sectionName(g)) + '</div><div class="pg">' +
          esc(count === 1 ? t('home.tv.oneChannel', '1 channel') : t('home.tv.channels', '{n} channels', { n: count })) + '</div></div></div>';
      });
      $('clItems').innerHTML = html;
    }

    function renderList() {
      if (player.pick) return renderPick();
      if (player.pickGroup) return renderGroupPick();
      var list = groupItems(), g = player.groups[player.group];
      $('clGroup').textContent = sectionName(g);
      $('clCount').innerHTML = (player.groups.length > 1 ? '<i>‹</i>' : '') +
        esc(list.length === 1 ? t('home.tv.oneChannel', '1 channel') : t('home.tv.channels', '{n} channels', { n: list.length })) +
        (player.groups.length > 1 ? '<i>›</i>' : '');
      var html = '', on = playerChannel();
      var from = Math.max(0, Math.min(player.lcol - LIST_MIDDLE, list.length - LIST_ROWS));
      list.slice(from, from + LIST_ROWS).forEach(function (it, n) {
        var i = from + n, now = tvNow(it.id);
        html += '<div class="cl' + (i === player.lcol ? ' focus' : '') + (on && it.id === on.id ? ' on' : '') + '" data-l="' + i + '">' +
          '<div class="glyph">' + glyphHtml(it) + '</div><div class="n">' + esc(it.number || String(indexIn(player.items, it.id) + 1)) + '</div>' +
          '<div class="c"><div class="nm">' + esc(it.name) + '</div><div class="pg">' + esc(now ? now.title : it.group || '') + '</div>' +
          (now ? '<div class="bar"><i style="width:' + Math.round(pctOf(now)) + '%"></i></div>' : '') + '</div></div>';
      });
      $('clItems').innerHTML = html;
      wireGlyphs($('clItems'));
    }

    function clearDigits() {
      clearTimeout(player.digitTimer);
      player.digits = '';
      $('digits').className = '';
    }

    // A channel by its number in the lineup, or its place in the row's order before the lineup is read.
    function byNumber(n) {
      for (var i = 0; i < player.items.length; i++) if (+player.items[i].number === n) return i;
      return tvLineup ? -1 : n - 1 < player.items.length ? n - 1 : -1;
    }

    // Numbers as the lineup gives them, entered within 2 s.
    function digit(d) {
      player.digits = (player.digits + d).slice(-4);
      var n = +player.digits, it = player.items[byNumber(n)];
      $('digits').innerHTML = esc(player.digits) + '<small>' + esc(it ? it.name : t('home.tv.noNumber', 'No channel {n}', { n: n })) + '</small>';
      $('digits').className = 'show';
      clearTimeout(player.digitTimer);
      player.digitTimer = setTimeout(function () {
        var target = byNumber(+player.digits);
        clearDigits();
        if (target !== -1 && target !== player.idx) zapTo(target);
      }, DIGIT_MS);
    }

    function playerKey(k) {
      if (player.catchup && catchupKey(k)) return;
      if (player.askLive) {
        // OK goes to live, or changes channel; Back, or any other key, stays.
        var zap = player.askZap;
        endAskLive();
        renderPmsg();
        if (k === KEY.ok) return zap === null ? tsReopen(0) : zapTo(zap, true);
        return;
      }
      if (k === KEY.back) {
        if (player.digits) return clearDigits();
        if (player.list && player.pick) return closeList();
        if (player.list && player.pickGroup) { player.pickGroup = false; return renderList(); }
        if (player.list) return closeList();
        // Back closes the band as it closes the list, and leaves for Home only with neither open.
        if (/\bband\b/.test($('player').className)) return toggleBand();
        if (tsBehindLive()) return askLive();
        if (player.catchup && player.catchup.prog.over) return backToLive();
        return closePlayer(true);
      }
      if (k >= 48 && k <= 57) return digit(k - 48);
      if (k >= 96 && k <= 105) return digit(k - 96);
      if ((k === KEY.chUp || k === KEY.chDown) && player.list && player.groups.length > 1) {
        listIdle();
        player.group = (player.group + (k === KEY.chUp ? 1 : -1) + player.groups.length) % player.groups.length;
        player.lcol = 0;
        navTick();
        return renderList();
      }
      if (k === KEY.chUp) return zapStep(1);
      if (k === KEY.chDown) return zapStep(-1);
      if (k === KEY.info) return showBand();
      // Pause on the remote is play too, on a remote with one button for both.
      if (k === KEY.pause) return tvStream.paused ? tsPlay() : tsPause();
      if (k === KEY.play) return tsPlay();
      if (k === KEY.stop) return tsBehindLive() ? askLive() : undefined;
      if (k === KEY.yellow || k === KEY.green || k === KEY.blue) return openPick(k === KEY.yellow ? 'format' : k === KEY.green ? 'audio' : 'text');
      if (k === KEY.red && !player.list) return previousChannel();
      if (player.list && player.pick) {
        listIdle();
        var picks = pickRows(player.pick), pickWas = player.pcol;
        if (k === KEY.up) player.pcol = Math.max(0, player.pcol - 1);
        else if (k === KEY.down) player.pcol = Math.min(picks.length - 1, player.pcol + 1);
        else if (k === KEY.left) return leavePick();
        else if (k === KEY.right) { navTick(); return closeList(); }
        else if (k === KEY.ok) return picks[player.pcol] ? takePick(player.pick, picks[player.pcol]) : closeList();
        if (player.pcol !== pickWas) navTick();
        return renderList();
      }
      if (player.list && player.pickGroup) {
        listIdle();
        var was = player.gcol;
        if (k === KEY.up) player.gcol = Math.max(0, player.gcol - 1);
        else if (k === KEY.down) player.gcol = Math.min(player.groups.length - 1, player.gcol + 1);
        else if (k === KEY.ok || k === KEY.right) {
          // That group's channels, on the one playing if it is among them.
          player.group = player.gcol;
          player.pickGroup = false;
          player.lcol = Math.max(0, indexIn(groupItems(), playerChannel().id));
          navTick();
        } else if (k === KEY.left) { player.pickGroup = false; navTick(); }
        if (player.gcol !== was) navTick();
        return renderList();
      }
      if (player.list) {
        listIdle();
        var list = groupItems(), listAt = player.group + '|' + player.lcol;
        if (k === KEY.up) player.lcol = Math.max(0, player.lcol - 1);
        else if (k === KEY.down) player.lcol = Math.min(list.length - 1, player.lcol + 1);
        else if (k === KEY.left && player.groups.length > 1) { player.pickGroup = true; player.gcol = player.group; navTick(); }
        else if (k === KEY.right) { navTick(); return closeList(); }
        else if (k === KEY.ok) {
          var pick = list[player.lcol];
          // The group it was picked in is the one channel up and down now go through.
          player.scope = player.groups[player.group];
          if (pick && pick.id !== playerChannel().id) {
            closeList();
            // Closing it may have taken up a lineup the channel is no longer in.
            var to = indexIn(player.items, pick.id);
            return to === -1 ? toast(t('home.tv.channelGone', 'This channel is no longer in the lineup')) : zapTo(to);
          }
          return closeList();
        }
        if (player.group + '|' + player.lcol !== listAt) navTick();
        return renderList();
      }
      if (k === KEY.ok) {
        if (player.failed) { showBand(); return startPlayerStream(); }
        // OK shows and hides the band. A recording keeps Left and Right for seeking, so its list is on OK.
        if (tsCanSeek()) return openList();
        return toggleBand();
      }
      // Up and down change channel, as channel up and down do.
      if (k === KEY.up) return zapStep(1);
      if (k === KEY.down) return zapStep(-1);
      // In a recording, left and right go back and forward; OK opens the list.
      if ((k === KEY.left || k === KEY.right) && tsCanSeek()) return tsSeek(k === KEY.left ? TS_STEP_S : -TS_STEP_S);
      if (k === KEY.left) { navTick(); return openList(); }
    }

    /*
     * The ways the channel can play: a tuner's from the server ('ts', 'hls',
     * 'transcode'), an Xtream channel's MPEG-TS or HLS.
     */
    function streamOutputs() { return tvStream.outputs.length ? tvStream.outputs : ['ts', 'hls']; }
    function currentOutput() { return tvStream.output || (tvStream.format === 'HLS' ? 'hls' : 'ts'); }
    function otherOutput() {
      var cur = currentOutput(), outs = streamOutputs();
      for (var i = 0; i < outs.length; i++) if (outs[i] !== cur) return outs[i];
      return cur;
    }
    function outputLabel(o) { return o === 'hls' ? 'HLS' : o === 'transcode' ? t('home.tv.transcode', 'Transcoding') : 'MPEG-TS'; }

    // Red: back to the channel watched before, and again to this one.
    function previousChannel() {
      var i = player.prevId ? indexIn(player.items, player.prevId) : -1;
      if (i === -1) return toast(t('home.tv.previous', 'Previous channel'), t('home.tv.noPrevious', 'No other channel watched yet'));
      navTick();
      zapTo(i);
    }

    // A track's name: the stream's label, else its language, else its place.
    function trackName(tr, i) {
      return tr.label || (tr.lang ? tr.lang.toUpperCase() : '') || t('home.tv.trackN', 'Track {n}', { n: i + 1 });
    }

    /*
     * The player's lists in the channel list's place, under the channel's name,
     * numbered and the one playing marked as there: up and down to another, OK
     * to take it, Right or Back to close them. OK held: the menu (Previous
     * channel, Recent channels, Start over, Sound, Subtitles, Stream, the
     * channel list, Sport now); Green:
     * the sound tracks, Blue: the subtitles (Off first), Yellow: MPEG-TS or HLS.
     * One opened over the channels or another list takes its place, and Left
     * goes back to it. Sound and subtitles where the TV's own player lists
     * them, or a tuner's relay read them (lib/home-iptv).
     */
    function openPick(kind) {
      if (!player.open) return;
      if (kind === 'audio' || kind === 'text' || kind === 'format') {
        var mine = tvStream.item === playerChannel();
        if (!mine || (kind !== 'format' && !tvStream.playing)) return;
        if (kind === 'format' && player.catchup) return;
        if (kind === 'format' && !tvStream.switchable) return toast(t('home.tv.streamTitle', 'Stream'), t('home.tv.oneFormat', 'This channel has one kind of stream here'));
        var tracks = pickRows(kind);
        if (kind === 'audio' && tracks.length < 2) return toast(t('home.tv.sound', 'Sound'), t('home.tv.oneSound', 'This channel has one sound track here'));
        if (kind === 'text' && tracks.length < 2) return toast(t('home.tv.subtitles', 'Subtitles'), t('home.tv.noSubtitles', 'This channel has no subtitles here'));
      }
      // Where Left goes back to: the list showing now, the channels, or nothing.
      if (player.list && player.pick !== kind) player.pickBack.push(player.pick || 'channels');
      else if (!player.list) player.pickBack = [];
      showPick(kind);
    }

    function showPick(kind) {
      player.pick = kind;
      player.pickGroup = false;
      player.pcol = 0;
      pickRows(kind).forEach(function (r, i) { if (r.on) player.pcol = i; });
      player.list = true;
      renderList();
      clearTimeout(player.bandTimer);
      $('player').className = 'list';
      listIdle();
    }

    // Left: the list this one was opened over.
    function leavePick() {
      var back = player.pickBack.pop();
      if (!back) return;
      navTick();
      if (back === 'channels') {
        player.pick = '';
        return renderList();
      }
      showPick(back);
    }

    // The channel list, from the menu: Left still comes back to the menu.
    function pickChannels() {
      player.pickBack.push(player.pick);
      player.pick = '';
      openList();
    }

    // The row taken from a list.
    function takePick(kind, row) {
      if (kind === 'menu') {
        if (row.act === 'audio' || row.act === 'text' || row.act === 'format' || row.act === 'sport' || row.act === 'recent') return openPick(row.act);
        if (row.act === 'list') return pickChannels();
        closeList();
        if (row.act === 'pause') return playerKey(KEY.pause);
        if (row.act === 'prev') return previousChannel();
        if (row.act === 'restart') return startOver();
        if (row.act === 'live') return backToLive();
        return;
      }
      if (kind === 'recent') {
        closeList();
        var at = indexIn(player.items, row.item.id);
        // Outside the group channel up and down went through, as one reached by its number is.
        if (at !== -1) { player.scope = null; zapTo(at, true); }
        return;
      }
      if (kind === 'sport') {
        var ev = row.ev;
        // One still to come is asked to be told of, and the list stays for another.
        if (ev.start > Date.now() + SPORT_EARLY_MS) return toggleReminder(ev.item, { start: ev.start, end: ev.end, title: ev.title });
        closeList();
        player.scope = null;
        var to = indexIn(player.items, ev.item.id);
        if (to !== -1 && (player.catchup || to !== player.idx)) zapTo(to, true);
        return;
      }
      closeList();
      if (kind === 'format') { if (!row.on) switchFormat(row.out); return; }
      // Said in a toast where it changes the stream's tracks.
      var done = kind === 'audio' ? iptvPlayer.selectAudio(row.track) : iptvPlayer.selectText(row.track);
      if (done) toast(kind === 'audio' ? t('home.tv.sound', 'Sound') : t('home.tv.subtitles', 'Subtitles'), row.label);
    }

    function pickRows(kind) {
      if (kind === 'menu') return menuRows();
      if (kind === 'sport') {
        return sportTiles().map(function (e) {
          return { ev: e, on: hasReminder(e.item, e), item: e.item, sub: e.item.name,
            label: (e.live ? t('home.tv.onNow', 'On now') : hm(new Date(e.start))) + ' · ' + titleCase(e.title) };
        });
      }
      if (kind === 'recent') {
        return recentItems().map(function (it) {
          var now = tvNow(it.id);
          return { item: it, label: it.name, sub: now ? now.title : ' ' };
        });
      }
      if (kind !== 'format') return trackRows(kind);
      return streamOutputs().map(function (o) {
        return { label: outputLabel(o), out: o, on: o === currentOutput(), badge: o === 'hls' ? 'HLS' : o === 'transcode' ? 'H.264' : 'TS' };
      });
    }

    // What OK held offers in the player, each with what it does under its name.
    function menuRows() {
      var rows = [];
      if (player.catchup) {
        rows.push(tvStream.paused ? { act: 'pause', label: t('home.tv.menuResume', 'Play on'), sub: t('home.tv.menuResumeDesc', 'Plays on from where it stopped') }
          : { act: 'pause', label: t('home.tv.menuPause', 'Pause'), sub: t('home.tv.menuPauseDesc', 'Stops the picture here') });
      }
      if (player.catchup && player.catchup.prog.over) rows.push({ act: 'live', label: t('home.tv.menuLive', 'Back to live'), sub: t('home.tv.menuLiveDesc', 'The channel as it is on now') });
      if (canStartOver()) rows.push({ act: 'restart', label: t('home.tv.menuStartOver', 'Start over'), sub: t('home.tv.menuStartOverDesc', 'This programme from its beginning, from the archive') });
      rows.push({ act: 'prev', label: t('home.tv.previous', 'Previous channel'), sub: t('home.tv.menuPrevDesc', 'Back to the channel watched before') });
      // Previous channel covers the one channel watched before; the list is for more.
      if (recentItems().length > 1) rows.push({ act: 'recent', label: t('home.tv.menuRecent', 'Recent channels'), sub: t('home.tv.menuRecentDesc', 'The channels watched last') });
      rows.push({ act: 'audio', label: t('home.tv.sound', 'Sound'), sub: t('home.tv.menuSoundDesc', 'The language or sound track to hear') });
      rows.push({ act: 'text', label: t('home.tv.subtitles', 'Subtitles'), sub: t('home.tv.menuSubsDesc', 'Subtitles to show, or none') });
      if (!player.catchup && tvStream.switchable && tvStream.item === playerChannel()) {
        var outs = streamOutputs().join(' ');
        rows.push({ act: 'format', label: t('home.tv.streamTitle', 'Stream'), sub: outs === 'ts hls transcode' ? t('home.tv.menuStreamDescAll', 'Choose the MPEG-TS, HLS or transcoded stream')
          : outs === 'ts transcode' ? t('home.tv.menuStreamDescTc', 'Choose the MPEG-TS or transcoded stream') : t('home.tv.menuStreamDesc', 'Choose the MPEG-TS or HLS stream') });
      }
      if (!player.catchup) rows.push({ act: 'list', label: t('home.tv.menuList', 'Channel list'), sub: t('home.tv.menuListDesc', 'Another channel from the list') });
      if (sportTiles().length) rows.push({ act: 'sport', label: t('home.sport.menu', 'Sport now'), sub: t('home.sport.menuDesc', 'Sport on now and later, with reminders') });
      return rows;
    }

    /*
     * A row's picture, in a channel's logo place: a badge with the sound's
     * codec or the stream's format, a loudspeaker for sound and a caption box
     * for subtitles (struck through for Off), a sport event's channel logo,
     * and a line drawing for each of the menu's other rows.
     */
    var PICK_SPEAKER = '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>';
    var PICK_CAPTIONS = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h4M13 15h4M7 11h10"/>';
    var PICK_MENU = {
      // A curved arrow back.
      prev: '<path d="M9 13 4 8l5-5"/><path d="M4 8h10a6 6 0 0 1 0 12h-4"/>',
      // A broadcast: a dot with waves either side.
      format: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
      list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
      pause: '<path d="M9 5v14M15 5v14"/>',
      play: '<path d="M7 5l12 7-12 7z"/>',
      // To the beginning: a bar and an arrowhead pointing at it.
      restart: '<path d="M6 5v14"/><path d="M19 5 9 12l10 7z"/>',
      // Live: a dot in a ring.
      live: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
      // A clock face.
      recent: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
      sport: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5l4 2.9-1.5 4.6h-5L8 10.4z"/><path d="M12 3v4.5M16 10.4l4.3-1.4M14.5 15l2.6 3.8M9.5 15l-2.6 3.8M8 10.4 3.7 9"/>'
    };
    function pickIcon(kind, r) {
      if (kind === 'sport' || kind === 'recent') return glyphHtml(r.item);
      var act = kind === 'menu' ? r.act : kind;
      var badge = r.badge || r.codec || '';
      if (badge) return '<span class="bd">' + esc(badge) + '</span>';
      if (act === 'audio') return '<svg viewBox="0 0 24 24" aria-hidden="true">' + PICK_SPEAKER + '</svg>';
      if (act === 'text') return '<svg viewBox="0 0 24 24" aria-hidden="true">' + PICK_CAPTIONS + (r.off ? '<path d="M4 4l16 16"/>' : '') + '</svg>';
      // Pause shows what OK does: play while paused.
      var drawing = PICK_MENU[act === 'pause' && tvStream.paused ? 'play' : act];
      return drawing ? '<svg viewBox="0 0 24 24" aria-hidden="true">' + drawing + '</svg>' : '';
    }

    function renderPick() {
      var rows = pickRows(player.pick), it = playerChannel();
      // Always the channel's name on top, as the channel list has its group.
      $('clGroup').textContent = it ? it.name : '';
      $('clCount').textContent = '';
      var kindName = player.pick === 'audio' ? t('home.tv.sound', 'Sound') : player.pick === 'text' ? t('home.tv.subtitles', 'Subtitles')
        : player.pick === 'format' ? t('home.tv.streamTitle', 'Stream') : player.pick === 'sport' ? ROW_TITLES.sport : '';
      player.pcol = Math.max(0, Math.min(player.pcol, rows.length - 1));
      var from = Math.max(0, Math.min(player.pcol - LIST_MIDDLE, rows.length - LIST_ROWS)), html = '';
      rows.slice(from, from + LIST_ROWS).forEach(function (r, n) {
        var i = from + n;
        html += '<div class="cl pk' + (i === player.pcol ? ' focus' : '') + (r.on ? ' on' : '') + '" data-lp="' + i + '">' +
          '<div class="glyph">' + pickIcon(player.pick, r) + '</div><div class="n">' + (i + 1) + '</div>' +
          // A second line as a channel's programme, so the name sits where a channel's does.
          '<div class="c"><div class="nm">' + esc(r.label) + '</div><div class="pg">' + esc(r.sub || kindName || ' ') + '</div></div></div>';
      });
      $('clItems').innerHTML = html;
      if (player.pick === 'sport' || player.pick === 'recent') wireGlyphs($('clItems'));
    }

    // The rows of the sound or subtitle list: subtitles start with Off.
    function trackRows(kind) {
      var l = iptvPlayer.tracks(), rows = [];
      if (kind === 'text') {
        var none = true;
        l.text.forEach(function (tr) { if (tr.on) none = false; });
        rows.push({ track: -1, on: none, off: true, label: t('home.tv.subtitlesOff', 'Off') });
      }
      (kind === 'audio' ? l.audio : l.text).forEach(function (tr, i) {
        rows.push({ track: i, on: !!tr.on, codec: tr.codec || '', label: trackName(tr, i) });
      });
      return rows;
    }

    // The band's hint for the tracks a stream has, where it has more than its own.
    // The keys' hints, each "Key: what it does", in the order of the remote's colour keys.
    // it: the channel playing live, for Yellow's choice of stream; extra: a hint of the archive's.
    function keyHints(it, extra) {
      var l = tvStream.playing && tvStream.item === playerChannel() ? iptvPlayer.tracks() : null, hints = [];
      if (l && l.audio.length > 1) hints.push(t('home.tv.keySound', 'Green: Sound track'));
      if (it && tvStream.switchable && tvStream.item === it && tvStream.format) {
        hints.push(streamOutputs().length > 2 ? t('home.tv.keyStream', 'Yellow: Stream')
          : t('home.tv.keyPlayAs', 'Yellow: Play as {format}', { format: outputLabel(otherOutput()) }));
      }
      if (l && l.text.length) hints.push(t('home.tv.keySubtitles', 'Blue: Subtitles'));
      if (extra) hints.push(extra);
      // The same choices, on a remote with no colour keys.
      if (l && (l.audio.length > 1 || l.text.length)) hints.push(t('home.tv.keyMenu', 'Hold OK: Menu'));
      return hints;
    }

    function spans(list) {
      var out = '';
      for (var i = 0; i < list.length; i++) out += '<span>' + esc(list[i]) + '</span>';
      return out;
    }

    /*
     * A programme from a channel's archive (catch-up), from the guide. Pause
     * and play as on a recording; left and right go 30 s back and on, and the
     * presses within a moment add up before the picture moves: from the fifth
     * in a row, a minute each. Up, down and the channel keys go to channels live.
     */
    var CU_STEP_S = 30, CU_STEP_LONG_S = 60, CU_LONG_AFTER = 4;
    function startCatchup(offset) {
      var it = playerChannel(), cu = player.catchup;
      if (lockedNow(it)) return lockedChannel(it, function () { startCatchup(offset); });
      player.failed = false;
      renderPmsg(t('home.tv.connecting', 'Connecting to {name}', { name: cu.prog.title }));
      clearInterval(cu.tick);
      // The time played, on the band while it shows.
      cu.tick = setInterval(function () {
        if (player.open && player.catchup === cu && /\bband\b/.test($('player').className)) renderBand();
      }, 1000);
      iptvPlayer.playCatchup(it, cu.prog, offset, playerState);
      showBand();
    }

    /*
     * The programme on now from its beginning, from the channel's archive: the
     * panel serves what it has of one still on. `over` marks it: where that
     * ends, and on Back, the channel is live again.
     */
    function canStartOver() {
      var it = playerChannel();
      return !!(it && !player.catchup && it.archive > 0 && tvNow(it.id));
    }
    function startOver() {
      if (!canStartOver()) return;
      var it = playerChannel(), now = tvNow(it.id);
      navTick();
      stopTvStream();
      endAskLive();
      player.failed = false;
      player.catchup = { prog: { start: now.start, end: now.end, title: now.title, over: true }, target: null, timer: null, tick: null, resume: 0, presses: 0 };
      startCatchup(0);
    }
    function backToLive() {
      navTick();
      zapTo(player.idx, true);
    }

    function endCatchup() {
      var cu = player.catchup;
      if (!cu) return;
      clearInterval(cu.tick);
      clearTimeout(cu.timer);
      player.catchup = null;
    }

    function catchupState(s) {
      if (s === 'playing') { player.failed = false; renderPmsg(); return renderBand(); }
      if (s === 'format') return renderBand();
      if (s === 'ended') {
        // A recording in parts goes on with the next.
        var pr = player.catchup.prog;
        if (pr.rid && pr.part < pr.parts) {
          pr.part++;
          pr.url = '/api/iptv/recording?rid=' + encodeURIComponent(pr.rid) + '&part=' + pr.part;
          return startCatchup(0);
        }
        // Started over: the archive has caught up with the channel, which goes on live.
        if (pr.over) return zapTo(player.idx, true);
        player.catchup.resume = 0;
        renderPmsg(t('home.tv.archiveEnded', 'The programme has ended'), t('home.tv.archiveAgain', 'OK plays it again. Back goes to the guide.'));
        player.failed = true;
        return showBand(true);
      }
      var hasAccount = tvStream.account;
      // OK tries again from where it stopped.
      if (tvStream.catchup) player.catchup.resume = iptvPlayer.catchupPosition();
      stopTvStream();
      player.failed = true;
      renderPmsg(player.catchup.prog.rid ? t('home.tv.recFailed', 'This recording isn’t playing') : t('home.tv.archiveFailed', 'This programme isn’t playing from the archive'),
        hasAccount ? t('home.tv.tryAgain', 'OK tries again. If someone else is watching on this account, it may allow only one stream.') : t('home.tv.tryAgainPlain', 'OK tries again.'));
      showBand(true);
    }

    // 4:05 or 1:02:09: the time played, and the programme's length.
    function playClock(secs) {
      var s = Math.max(0, Math.floor(secs)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = s % 60;
      var two = function (n) { return (n < 10 ? '0' : '') + n; };
      return h ? h + ':' + two(m) + ':' + two(r) : m + ':' + two(r);
    }

    // Seconds into the programme the picture is at, or heading for.
    function catchupAt() {
      var cu = player.catchup;
      if (cu && cu.target !== null) return cu.target;
      // Stopped: where it was, which OK and the arrows go on from.
      return cu && !tvStream.catchup ? cu.resume || 0 : iptvPlayer.catchupPosition();
    }

    function renderCatchupBand(it) {
      var cu = player.catchup, p = cu.prog, len = Math.max(1, (p.end - p.start) / 1000), at = Math.min(len, catchupAt());
      var day = guideDay(p.start);
      $('bdGlyph').innerHTML = glyphHtml(it);
      wireGlyphs($('bdGlyph'));
      fitBandLogo();
      $('band').className = logosShown() ? '' : 'nologo';
      $('bdName').textContent = it.name;
      $('bdNum').textContent = it.number || String(indexIn(player.items, it.id) + 1);
      $('bdNow').textContent = p.title;
      $('bdNext').innerHTML = '<b>' + esc(p.rid ? t('home.tv.recorded', 'Recording') : t('home.tv.archive', 'Archive')) + '</b>' +
        (tvStream.paused ? '<b>' + esc(t('home.tv.paused', 'Paused')) + '</b>' : '') +
        '<span class="t">' + esc(playClock(at) + ' / ' + playClock(len)) + '</span>';
      $('bdTime').textContent = (day ? day + ' ' : '') + hm(new Date(p.start)) + '\u2013' + hm(new Date(p.end));
      $('bdBar').style.width = Math.round(at / len * 1000) / 10 + '%';
      $('bdBar').parentNode.style.visibility = '';
      var fmt = formatText();
      $('bdFmt').innerHTML = spans((fmt.length ? [fmt.join('\u2002\u2002')] : []).concat(keyHints(null, t('home.tv.archiveKeys', 'Left and right: 30 s back and on'))));
    }

    // Left and right: presses within a moment add up, then the picture moves there.
    // Start over is a programme still on: the archive has it only up to a little
    // before now, so a step forward past that goes back to live.
    var LIVE_EDGE_S = 10;
    function catchupStep(delta) {
      var cu = player.catchup, len = (cu.prog.end - cu.prog.start) / 1000;
      if (cu.prog.over) {
        var edge = (Date.now() - cu.prog.start) / 1000 - LIVE_EDGE_S;
        if (delta > 0 && catchupAt() + delta >= edge) return backToLive();
        len = Math.min(len, edge + 5);
      }
      cu.target = Math.max(0, Math.min(len - 5, catchupAt() + delta));
      showBand(true);
      clearTimeout(cu.timer);
      cu.timer = setTimeout(function () {
        cu.presses = 0;
        if (player.catchup !== cu || cu.target === null) return;
        var to = cu.target;
        cu.target = null;
        if (player.failed || !tvStream.catchup) return startCatchup(to);
        iptvPlayer.catchupSeek(to);
        showBand();
      }, ZAP_DWELL_MS);
    }

    // True when the key was the archive's to handle.
    function catchupKey(k) {
      var cu = player.catchup;
      if (player.list || player.digits) return false;
      if (k === KEY.pause || k === KEY.play) {
        if (player.failed || !tvStream.everPlayed) return true;
        iptvPlayer.catchupPause(k === KEY.pause ? !tvStream.paused : false);
        showBand(true);
        return true;
      }
      if (k === KEY.left || k === KEY.right) {
        cu.presses = (cu.presses || 0) + 1;
        catchupStep((k === KEY.left ? -1 : 1) * (cu.presses > CU_LONG_AFTER ? CU_STEP_LONG_S : CU_STEP_S));
        return true;
      }
      if (k === KEY.ok) {
        if (player.failed) { showBand(); startCatchup(cu.resume || 0); return true; }
        // No pause key on a newer remote: OK pauses, and plays on.
        if (tvStream.everPlayed && tvStream.catchup) {
          iptvPlayer.catchupPause(!tvStream.paused);
          showBand(true);
          return true;
        }
        return false;
      }
      if (k === KEY.stop) { closePlayer(true); return true; }
      return false;
    }

    /*
     * A kind of stream chosen from Yellow's list (to: 'ts', 'hls' or
     * 'transcode'), kept for the channel on the TV, and opened again at the
     * live point.
     */
    function switchFormat(to) {
      var it = playerChannel();
      // The viewer's choice: what playback switched to before is forgotten.
      iptvPlayer.clearFormatMemo(it.pl + ':' + it.key);
      stopTvStream();
      var gen = tvStream.gen;
      renderPmsg(t('home.tv.connecting', 'Connecting to {name}', { name: it.name }), outputLabel(to));
      postJson('/api/iptv/output', { pl: it.pl, key: it.key, output: to }, function (r) {
        if (gen !== tvStream.gen || !player.open || playerChannel() !== it) return;
        if (r && r.ok) return startPlayerStream();
        player.failed = true;
        renderPmsg(t('home.tv.saveFailed', 'That didn’t save'), t('home.tv.tryAgainPlain', 'OK tries again.'));
        showBand(true);
      });
    }

    // The channel list's row under the pointer is the focus.
    function playerPointer(target) {
      if (!player.list || player.pickGroup) return;
      var row = target, attr = player.pick ? 'data-lp' : 'data-l', at = player.pick ? player.pcol : player.lcol;
      while (row && row !== document.body && !(row.className && /\bcl\b/.test(row.className))) row = row.parentNode;
      if (!row || row === document.body || +row.getAttribute(attr) === at) return;
      // Only the focus mark moves: drawing the list again would scroll it from under the pointer.
      var rows = $('clItems').children;
      for (var i = 0; i < rows.length; i++) rows[i].className = rows[i].className.replace(/ ?\bfocus\b/, '');
      row.className += ' focus';
      if (player.pick) player.pcol = +row.getAttribute(attr);
      else player.lcol = +row.getAttribute(attr);
      navTick();
      listIdle();
    }

    function playerClick(target) {
      var row = target;
      while (row && row !== document.body && !(row.className && /\bcl\b/.test(row.className))) row = row.parentNode;
      if (row && row !== document.body && player.list && player.pick) {
        player.pcol = +row.getAttribute('data-lp');
        return playerKey(KEY.ok);
      }
      if (row && row !== document.body && player.list && player.pickGroup) {
        player.gcol = +row.getAttribute('data-lg');
        return playerKey(KEY.ok);
      }
      if (row && row !== document.body && player.list) {
        player.lcol = +row.getAttribute('data-l');
        return playerKey(KEY.ok);
      }
      // With the list open, a click off its rows is OK on the focused channel: the remote's OK arrives as a click wherever the pointer rests, after the wheel moved the focus.
      if (player.list) return playerKey(KEY.ok);
      if (player.failed) return startPlayerStream();
      playerKey(KEY.ok);
    }

    // ---------------------------------------------------------------- guide

    /*
     * The guide: two and a half hours of IPTV's channels at a time,
     * from the half hour before now, in the rows' place. The day files of each
     * channel's schedule come from the server as they were written (lib/iptv),
     * a channel at a time as its row comes into view. Up and down keep the
     * time in focus; left and right go a programme at a time, moving the hours
     * shown when one starts outside them. OK on a programme on now plays its
     * channel. The groups are tabs above, reached by Up from the first row.
     */
    var GUIDE_SPAN_MS = 150 * 60000, HALF_HOUR = 30 * 60000, GUIDE_LANE_PX = 1396, GUIDE_ROW_PX = 79;
    var GUIDE_BACK_MS = 2 * 3600000, GUIDE_AHEAD_MS = 24 * 3600000;
    // byDay[id][day]: a channel's programmes from one day file. days[id@day]:
    // 'loading', 'done', or the time a request failed, to try again a minute on.
    var GUIDE_CACHE_MS = 10 * 60000;
    var guide = { open: false, okDown: false, tabs: false, groups: [], group: 0, list: [], row: 0, top: 0, at: 0, start: 0, byDay: {}, days: {},
      loadedAt: 0 };

    function guideAll() { return lineupItems(); }
    // The guide's tabs: All, the favourites, the owner's lists, then each section.
    function guideTabList(key) {
      var all = guideAll(), own = ownList(key);
      if (key === '') return all;
      if (key === '*') return all.filter(function (x) { return x.fav; });
      if (own) return inList(own, all);
      return all.filter(function (x) { return sectionOf(x) === key; });
    }

    function guideGroupsOf(all) {
      var groups = [''];
      if (tvLineup && all.some(function (it) { return it.fav; }) && all.some(function (it) { return !it.fav; })) groups.push('*');
      groups = groups.concat(ownListKeys());
      all.forEach(function (it) { if (groups.indexOf(sectionOf(it)) === -1) groups.push(sectionOf(it)); });
      // Last: what is recorded, or set to be.
      if (recs.length) groups.push(REC_TAB);
      return groups;
    }

    // The tabs again after the lists changed, staying on the tab and channel in focus where they still are.
    function guideRegroup() {
      var key = guide.groups[guide.group], it = guide.list[guide.row];
      guide.groups = guideGroupsOf(guideAll());
      var g = guide.groups.indexOf(key);
      guide.group = g === -1 ? 0 : g;
      guide.list = guideTabList(guide.groups[guide.group]);
      var row = it ? indexIn(guide.list, it.id) : -1;
      guide.row = row === -1 ? Math.min(guide.row, Math.max(0, guide.list.length - 1)) : row;
      renderGuide();
    }

    function openGuide(fromId, keepRead) {
      var all = guideAll();
      if (!all.length) return;
      // Opened on no channel in particular: on the one last watched.
      if (!fromId && player.lastId) fromId = player.lastId;
      stopPreview();
      guide.open = true;
      guide.tabs = false;
      guide.groups = guideGroupsOf(all);
      guide.group = 0;
      guide.list = all;
      guide.row = Math.max(0, fromId ? indexIn(all, fromId) : 0);
      guide.top = 0;
      guide.start = Math.floor(Date.now() / HALF_HOUR) * HALF_HOUR;
      guide.at = Date.now();
      // Read afresh each time it opens: the server refreshes the guide meanwhile.
      if (!keepRead) clearGuideCache();
      loadReminders();
      loadRecordings();
      stageClass();
      renderGuide();
    }

    /*
     * Reminders (lib/iptv-reminders): OK on a programme to come sets one, and
     * again takes it off. A minute before it starts the TV asks, with Watch.
     */
    var reminders = {};
    function reminderKey(it, p) { return it.id + '@' + p.start; }

    /*
     * Recordings (lib/iptv-recordings): the Yellow menu's first row records
     * the programme in focus to a USB stick, one on now from now. They are the
     * guide's last tab, where OK plays one and Yellow, twice, removes it.
     */
    var REC_TAB = 'R';
    var recs = [], recFocus = 0, recArmed = '';
    function onRecTab() { return guide.groups[guide.group] === REC_TAB; }
    function loadRecordings() {
      getJson('/api/iptv/recordings', function (r) {
        if (!r || !r.ok) return;
        setRecordings(r.recordings, r.series);
      });
    }
    var recTimer = null;
    // series: the titles recorded every episode of, where the answer has them.
    var recSeries = [];
    function setRecordings(list, series) {
      if (series) recSeries = series;
      // The newest first.
      recs = (list || []).slice().sort(function (a, b) { return b.start - a.start; });
      if (guide.open) guideRegroup();
      // One being recorded grows: its size and state are read again while its tab shows.
      clearTimeout(recTimer);
      if (guide.open && onRecTab() && recs.some(function (r) { return r.state === 'recording' || r.state === 'scheduled'; })) {
        recTimer = setTimeout(function () { if (guide.open && onRecTab()) loadRecordings(); }, 5000);
      }
    }
    // The recording of a programme, made or to be made: by its channel and overlapping hours.
    function recordingOf(it, p) {
      if (!it || !p) return null;
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i];
        if (r.id === it.id && (r.state === 'scheduled' || r.state === 'recording') && r.start < p.end && p.start < r.end) return r;
      }
      return null;
    }
    function recordRefusal(no) {
      var e = no && no.error;
      return e === 'format' ? t('home.tv.recFormat', 'This channel has no MPEG-TS stream to record')
        : e === 'no-stick' ? t('home.tv.recNoStick', 'No USB stick with room: plug one in, FAT32 or exFAT, with 1 GB free')
        : e === 'overlap' ? t('home.tv.recOverlap', 'It overlaps another recording: {title}', { title: no.title || '' })
        : e === 'long' ? t('home.tv.recLong', 'Longer than eight hours')
        : e === 'full' ? t('home.tv.recFull', 'There can be {n} recordings at most', { n: no.max })
        : t('home.tv.saveFailed', 'That didn\u2019t save');
    }
    function toggleRecording(it, p) {
      var had = recordingOf(it, p);
      var body = had ? { action: had.state === 'recording' ? 'stop' : 'remove', rid: had.rid }
        : { id: it.id, start: p.start, end: p.end, title: p.title };
      postJson('/api/iptv/record', body, function (r, status, no) {
        if (!r || !r.ok) return toast(p.title, recordRefusal(no));
        setRecordings(r.recordings);
        toast(p.title, had ? (had.state === 'recording' ? t('home.tv.recStopped', 'Recording stopped: what was recorded is kept') : t('home.tv.recOff', 'It will not be recorded'))
          : p.start <= Date.now() ? t('home.tv.recNow', 'Recording to the USB stick, to the programme\u2019s end') : t('home.tv.recSet', 'It will be recorded to the USB stick'));
        if (lmenu.open) renderListMenu();
      });
    }

    // The series a programme is an episode of: its channel and its title, case and spacing aside.
    function plainTitle(v) { return String(v || '').toLowerCase().replace(/\s+/g, ' ').replace(/^ | $/g, ''); }
    function seriesOf(it, p) {
      if (!it || !p || !plainTitle(p.title)) return null;
      for (var i = 0; i < recSeries.length; i++) {
        if (recSeries[i].id === it.id && plainTitle(recSeries[i].title) === plainTitle(p.title)) return recSeries[i];
      }
      return null;
    }
    // Every episode of the programme's title on its channel, from now on, or no more of them.
    function toggleSeries(it, p) {
      var had = seriesOf(it, p);
      postJson('/api/iptv/record', had ? { action: 'series', sid: had.sid, on: false } : { action: 'series', id: it.id, title: p.title }, function (r, status, no) {
        if (!r || !r.ok) {
          return toast(p.title, no && no.error === 'series-full' ? t('home.tv.seriesFull', 'There can be {n} series at most', { n: no.max }) : recordRefusal(no));
        }
        setRecordings(r.recordings, r.series);
        var n = had ? 0 : recs.filter(function (x) { return x.series && x.id === it.id && x.state === 'scheduled' && plainTitle(x.title) === plainTitle(p.title); }).length;
        toast(p.title, had ? t('home.tv.seriesOff', 'No more episodes will be recorded')
          : n ? t('home.tv.seriesSet', 'Every episode will be recorded: {n} in the guide now', { n: n })
            : t('home.tv.seriesSetNone', 'Every episode will be recorded as the guide lists it'));
        if (lmenu.open) renderListMenu();
      });
    }

    function recSize(b) { return b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.round(b / 1048576) + ' MB'; }
    function recState(r) {
      return r.state === 'recording' ? t('home.tv.recStateOn', 'Recording now')
        : r.state === 'scheduled' ? t('home.tv.recStateSet', 'To be recorded')
        : r.state === 'done' ? t('home.tv.recStateDone', 'Recorded')
        : r.state === 'cut' ? t('home.tv.recStateCut', 'Recorded in part')
        : r.error === 'missed' ? t('home.tv.recStateMissed', 'Missed: the TV was off') : t('home.tv.recStateFailed', 'Not recorded');
    }
    function recWhen(r) {
      var day = guideDay(r.start);
      return (day ? day + ' ' : '') + hm(new Date(r.start)) + ' \u2013 ' + hm(new Date(r.end));
    }

    function renderRecordings() {
      $('gTimes').innerHTML = '';
      $('gNow').style.display = 'none';
      recFocus = Math.max(0, Math.min(recFocus, recs.length - 1));
      var shown = guideRowsShown(), top = Math.max(0, Math.min(recFocus - Math.floor(shown / 2), recs.length - shown)), html = '';
      recs.slice(top, top + shown).forEach(function (r, n) {
        var i = top + n, focus = i === recFocus && !guide.tabs;
        html += '<div class="gr' + (focus ? ' focus' : '') + '" data-rec="' + i + '"><div class="gch"><span class="gnm">' + esc(r.channel) + '</span></div><div class="lane">' +
          '<div class="gc rcd' + (r.state === 'recording' ? ' live' : r.state === 'failed' ? ' past' : '') + (focus ? ' focus' : '') + '" style="left:0;width:' + (GUIDE_LANE_PX - 4) + 'px">' +
          '<b>' + esc(r.title) + '</b><i>' + esc(recWhen(r)) + '<em>' + esc(recState(r)) + '</em>' + (r.bytes ? '<em>' + esc(recSize(r.bytes)) + '</em>' : '') + '</i></div></div></div>';
      });
      $('gBody').innerHTML = html;
      renderNow();
      followPreview();
    }

    function renderRecStrip() {
      var r = guide.tabs ? null : recs[recFocus];
      $('source').className = '';
      $('srcKind').textContent = !r ? t('home.tv.recordings', 'Recordings')
        : recArmed === r.rid ? t('home.tv.recRemoveSure', 'Yellow again removes it from the USB stick')
        : t('home.tv.recKind2', 'OK plays it, or removes it');
      setStripTitle(r ? r.title : t('home.tv.recordings', 'Recordings'));
      $('srcVia').textContent = r ? r.channel + ', ' + recWhen(r) : ' ';
      $('srcDesc').textContent = r ? recState(r) + (r.bytes ? ', ' + recSize(r.bytes) : '') : '';
    }

    // A recording as the player takes it: the channel it was on, and its file's address.
    function playRecording(r) {
      var it = null, all = lineupItems();
      for (var i = 0; i < all.length; i++) if (all[i].id === r.id) it = all[i];
      if (!it) return toast(r.title, t('home.tv.recNoChannel', 'Its channel is no longer in the lineup'));
      var back = { group: REC_TAB, fromTop: 0, start: guide.start, archive: 0 };
      guide.open = false; stopLongTitles();
      clearGuideDom();
      stageClass();
      openPlayer(it, { start: r.start, end: r.end, title: r.title, rid: r.rid, part: 1, parts: r.parts || 1,
        url: '/api/iptv/recording?rid=' + encodeURIComponent(r.rid) + '&part=1' });
      player.fromGuide = back;
    }

    function removeRecording(r) {
      postJson('/api/iptv/record', { action: 'remove', rid: r.rid }, function (res) {
        if (!res || !res.ok) return toast(r.title, t('home.tv.saveFailed', 'That didn\u2019t save'));
        toast(r.title, t('home.tv.recRemoved', 'Removed'));
        setRecordings(res.recordings);
      });
    }

    function recKey(k) {
      var r = recs[recFocus], armed = recArmed;
      recArmed = '';
      if (k === KEY.up) {
        if (recFocus === 0) guide.tabs = true;
        else recFocus--;
      } else if (k === KEY.down) recFocus = Math.min(recs.length - 1, recFocus + 1);
      else if (k === KEY.ok) return r ? openRecMenu(r) : null;
      else if (k === KEY.yellow && r) {
        if (armed !== r.rid) { recArmed = r.rid; return renderGuide(); }
        return removeRecording(r);
      } else if (k === KEY.info) return closeGuide();
      else return;
      navTick();
      renderGuide();
    }
    function loadReminders() {
      getJson('/api/iptv/reminders', function (r) {
        if (!r || !r.ok) return;
        reminders = {};
        (r.reminders || []).forEach(function (x) { reminders[x.id + '@' + x.start] = true; });
        if (guide.open) renderGuide();
        sportRedraw();
      });
    }
    function hasReminder(it, p) { return !!(it && p && reminders[reminderKey(it, p)]); }
    function toggleReminder(it, p) {
      var on = !hasReminder(it, p), when = (guideDay(p.start) ? guideDay(p.start) + ' ' : '') + hm(new Date(p.start));
      // A refusal's reason comes apart from the answer (request).
      postJson('/api/iptv/reminder', { id: it.id, start: p.start, end: p.end, title: p.title, on: on }, function (r, status, no) {
        if (!r || !r.ok) {
          return toast(p.title, no && no.error === 'full' ? t('home.tv.remindersFull', 'There can be {n} reminders at most', { n: no.max })
            : t('home.tv.saveFailed', 'That didn\u2019t save'));
        }
        reminders = {};
        (r.reminders || []).forEach(function (x) { reminders[x.id + '@' + x.start] = true; });
        toast(p.title, on ? t('home.tv.reminderSet', 'Reminder set: the TV asks a minute before {time}', { time: when }) : t('home.tv.reminderOff', 'Reminder taken off'));
        if (guide.open) renderGuide();
        if (finder.open) showHits();
        if (lmenu.open && lmenu.kind === 'sport') renderListMenu();
        if (player.list && player.pick === 'sport') renderList();
        sportRedraw();
      });
    }

    function clearGuideCache() {
      guide.byDay = {};
      guide.days = {};
      guide.loadedAt = guide.open ? Date.now() : 0;
    }

    function clearGuideDom() {
      var body = $('gBody');
      if (body) body.innerHTML = '';
    }

    function closeGuide() {
      if (!guide.open) return;
      var it = guide.list[guide.row];
      guide.open = false; stopLongTitles();
      clearGuideDom();
      stopPreview();
      var ri = h.layout().rows.indexOf('iptv');
      if (ri !== -1 && it) {
        state.row = ri;
        var c = indexIn(items('iptv'), it.id);
        if (c !== -1) state.col.iptv = c;
      }
      stageClass();
      render();
      renderNow();
    }

    function utcDay(ms) {
      var d = new Date(ms);
      return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
    }

    /*
     * The day files a channel needs for the hours shown. A programme is filed
     * under the UTC day it starts, so one running at the start of the hours
     * shown can be in the day before's: that is asked for too.
     */
    var GUIDE_LOOKBACK_MS = 6 * 3600000;
    function needSchedule(it) {
      var days = [];
      [guide.start - GUIDE_LOOKBACK_MS, guide.start, guide.start + GUIDE_SPAN_MS].forEach(function (ms) {
        var d = utcDay(ms);
        if (days.indexOf(d) === -1) days.push(d);
      });
      days.forEach(function (day) {
        var key = it.id + '@' + day, was = guide.days[key];
        if (was === 'loading' || was === 'done' || (typeof was === 'number' && Date.now() - was < 60000)) return;
        guide.days[key] = 'loading';
        var stamp = guide.loadedAt;
        getJson('/api/iptv/schedule?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key) + '&day=' + day, function (r, status) {
          if (stamp !== guide.loadedAt) return;
          if (Object.prototype.toString.call(r) !== '[object Array]') {
            // No file for that day is an answer; anything else is tried again.
            guide.days[key] = status === 404 ? 'done' : Date.now();
            return guide.open && renderGuide();
          }
          guide.days[key] = 'done';
          var list = [];
          r.forEach(function (p) {
            if (p && typeof p[0] === 'number' && typeof p[1] === 'number') list.push({ start: p[0], end: p[1], title: String(p[2] || ''), desc: String(p[3] || '') });
          });
          (guide.byDay[it.id] = guide.byDay[it.id] || {})[day] = list;
          if (guide.open) renderGuide();
        });
      });
    }

    // A channel's programmes in the hours shown, from every day file it has, each once.
    function guideProgs(it) {
      var end = guide.start + GUIDE_SPAN_MS, days = guide.byDay[it.id] || {}, seen = {}, out = [];
      for (var d in days) {
        if (!days.hasOwnProperty(d)) continue;
        days[d].forEach(function (p) {
          if (p.end <= guide.start || p.start >= end || seen[p.start]) return;
          seen[p.start] = true;
          out.push(p);
        });
      }
      return out.sort(function (a, b) { return a.start - b.start; });
    }

    // The programme in focus on a row: the one on at the time in focus, else the nearest.
    function guideFocus(it) {
      var list = guideProgs(it), best = null;
      for (var i = 0; i < list.length; i++) {
        if (list[i].start <= guide.at && guide.at < list[i].end) return list[i];
        if (!best || Math.abs(list[i].start - guide.at) < Math.abs(best.start - guide.at)) best = list[i];
      }
      return best;
    }

    function guideIsRadioOnly() {
      return !onRecTab() && guide.list.length > 0 && guide.list.every(function (it) { return !!it.radio; });
    }

    function renderGuideRows(body, visible, now, k) {
      var tabs = $('gTabs');
      tabs.className = guide.tabs ? 'focus' : '';
      tabs.innerHTML = guide.groups.map(function (g, i) {
        return '<span data-gt="' + i + '"' + (i === guide.group ? ' class="on"' : '') + '>' + esc(i === 0 ? t('home.tv.guideAll', 'All') : g === '*' ? t('home.tv.guideFavourites', 'Favourites') : g === REC_TAB ? t('home.tv.recordings', 'Recordings') : sectionName(g)) + '</span>';
      }).join('');
      // A lineup of many sections runs past the edge: the chosen tab is kept in view.
      var onTab = tabs.children[guide.group];
      if (onTab && onTab.offsetLeft + onTab.offsetWidth > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = onTab.offsetLeft + onTab.offsetWidth - tabs.clientWidth;
      else if (onTab && onTab.offsetLeft < tabs.scrollLeft) tabs.scrollLeft = onTab.offsetLeft;
      var times = '';
      for (var t0 = guide.start; t0 < guide.start + GUIDE_SPAN_MS; t0 += HALF_HOUR) {
        // Another day than today is named, at the start of the hours shown and at midnight.
        var day = t0 === guide.start || new Date(t0).getHours() + new Date(t0).getMinutes() === 0 ? guideDay(t0) : '';
        times += '<span style="left:' + Math.round((t0 - guide.start) * k) + 'px">' + esc((day ? day + ' ' : '') + hm(new Date(t0))) + '</span>';
      }
      if (onRecTab()) { $('guide').className = ''; renderRecordings(); return false; }
      var radioOnly = guideIsRadioOnly();
      $('guide').className = radioOnly ? 'radio-only' : '';
      $('gTimes').innerHTML = radioOnly ? '' : times;
      if (guide.row < guide.top) guide.top = guide.row;
      if (guide.row >= guide.top + visible) guide.top = guide.row - visible + 1;
      var html = '';
      guide.list.slice(guide.top, guide.top + visible).forEach(function (it, n) {
        var r = guide.top + n, focusRow = r === guide.row && !guide.tabs;
        var cells = '';
        if (!radioOnly) {
          needSchedule(it);
          var progs = guideProgs(it), focus = focusRow ? guideFocus(it) : null;
          progs.forEach(function (p) {
            var left = Math.max(0, (p.start - guide.start) * k), right = Math.min(GUIDE_LANE_PX, (p.end - guide.start) * k);
            var cls = 'gc' + (p.end <= now ? ' past' + (inArchive(it, p) ? ' arch' : '') : p.start <= now ? ' live' : hasReminder(it, p) ? ' rem' : '') +
              (recordingOf(it, p) ? ' recm' : '') + (p === focus ? ' focus' : '');
            cells += '<div class="' + cls + '" data-s="' + p.start + '" style="left:' + Math.round(left) + 'px;width:' + Math.max(8, Math.round(right - left) - 4) + 'px">' +
              '<b>' + esc(p.title) + '</b><i>' + esc(hm(new Date(p.start)) + ' \u2013 ' + hm(new Date(p.end))) + '</i></div>';
          });
          if (!progs.length) {
            var loading = guide.days[it.id + '@' + utcDay(guide.start)] === 'loading';
            cells = '<div class="gc none' + (focusRow ? ' focus' : '') + '" style="left:0;width:' + (GUIDE_LANE_PX - 4) + 'px"><b>' +
              esc(loading ? '\u2026' : '') + '</b></div>';
          }
        }
        var radioMeta = radioOnly && it.group ? '<span class="rgrp">' + esc(it.group) + '</span>' : '';
        html += '<div class="gr' + (focusRow ? ' focus' : '') + '" data-g="' + r + '"><div class="gch"><span class="glyph">' + glyphHtml(it) + '</span>' +
          '<span class="gnm">' + (it.number ? '<em>' + esc(it.number) + '</em>' : '') + esc(it.name) + (it.locked ? '<em class="lk">PIN</em>' : '') + '</span>' + radioMeta + '</div><div class="lane">' + cells + '</div></div>';
      });
      body.innerHTML = html;
      wireGlyphs(body);
      return true;
    }

    // A focus-only move leaves the channel logos and programme cells in place.
    // Render fully if the selected row slid out of the viewport or the tabs
    // had focus and no row has a highlight yet.
    function updateGuideHighlight(body, visible) {
      if (guide.tabs || onRecTab() || body.children.length !== Math.min(guide.list.length - guide.top, visible)) return false;
      var offset = guide.row - guide.top;
      var row = offset >= 0 && offset < visible ? body.children[offset] : null;
      var previous = body.querySelector('.gr.focus');
      if (!previous || !row || +row.getAttribute('data-g') !== guide.row) return false;
      if (guideIsRadioOnly()) {
        previous.classList.remove('focus');
        row.classList.add('focus');
        return true;
      }
      var programme = guideFocus(guide.list[guide.row]);
      var cell = programme ? row.querySelector('.gc[data-s="' + programme.start + '"]') : row.querySelector('.gc.none');
      if (!cell) return false;
      var previousCell = previous.querySelector('.gc.focus');
      var running = previousCell && previousCell.querySelector('b.running');
      if (running) {
        // A full redraw discarded the scrolling title. Reset it when its
        // programme cell stays in the DOM so it can start again on focus.
        running.textContent = running.textContent;
        running.classList.remove('running');
      }
      if (previousCell) previousCell.classList.remove('focus');
      previous.classList.remove('focus');
      row.classList.add('focus');
      cell.classList.add('focus');
      return true;
    }

    function renderGuide(keepRows) {
      var now = Date.now(), k = GUIDE_LANE_PX / GUIDE_SPAN_MS;
      var body = $('gBody'), visible = guideRowsShown();
      if (!(keepRows && updateGuideHighlight(body, visible)) && !renderGuideRows(body, visible, now, k)) return;
      var nowX = (now - guide.start) * k;
      $('gNow').style.display = !guideIsRadioOnly() && nowX >= 0 && nowX <= GUIDE_LANE_PX ? 'block' : 'none';
      $('gNow').style.left = Math.round(112 + 300 + nowX) + 'px';
      renderNow();
      followPreview();
      armLongTitles();
    }

    // A title cut short runs along once its programme has stood in focus a
    // moment, in its cell and in the top strip: a quarter-hour programme's
    // cell has room for a few letters. It runs to its end, waits, and back.
    var TITLE_RUN_AFTER_MS = 1200, TITLE_RUN_PAUSE_MS = 1500, TITLE_RUN_PX_PER_S = 70;
    var titleRun = { cell: [], strip: [], title: '', key: '' };
    function stripRunning() {
      var strip = $('srcTitle');
      return /(^| )running( |$)/.test(strip.className) && !!strip.firstChild && strip.firstChild.className === 'run';
    }
    // The strip is drawn again with every tick of the clock: a title running
    // along is left to run while it is still the one to show.
    function setStripTitle(title) {
      if (stripRunning() && titleRun.title === title) return;
      titleRun.strip.forEach(clearTimeout);
      titleRun.strip = [];
      var strip = $('srcTitle');
      strip.className = strip.className.replace(/(^| )running( |$)/, ' ').replace(/^ +| +$/g, '');
      strip.textContent = title;
    }
    function stopLongTitles() {
      titleRun.cell.forEach(clearTimeout);
      titleRun.cell = [];
      titleRun.key = '';
      if (stripRunning()) { var title = titleRun.title; titleRun.title = ''; setStripTitle(title); }
    }
    // The guide is drawn again as schedules arrive and every quarter minute,
    // cells and all: with the same programme still in focus the strip's title
    // runs on, and only the new cell's starts over.
    function armLongTitles() {
      var it = guide.list[guide.row], p = it && !guide.tabs && !onRecTab() ? guideFocus(it) : null;
      var key = p ? it.id + '|' + p.start + '|' + p.title : '';
      if (!key || key !== titleRun.key) stopLongTitles();
      titleRun.cell.forEach(clearTimeout);
      titleRun.cell = [];
      titleRun.key = key;
      if (!key) return;
      titleRun.cell.push(setTimeout(function () {
        if (!guide.open || guide.tabs) return;
        if (!stripRunning()) runLongTitle($('srcTitle'), titleRun.strip, true);
        var cell = $('gBody').querySelector('.gc.focus b');
        if (cell) runLongTitle(cell, titleRun.cell, false);
      }, TITLE_RUN_AFTER_MS));
    }
    function runLongTitle(el, timers, strip) {
      var over = el.scrollWidth - el.clientWidth;
      if (over < 4) return;
      var text = el.textContent;
      if (strip) titleRun.title = text;
      el.innerHTML = '<span class="run">' + esc(text) + '</span>';
      el.className = (el.className ? el.className + ' ' : '') + 'running';
      var span = el.firstChild, secs = Math.max(1.5, over / TITLE_RUN_PX_PER_S), out = false;
      span.style.webkitTransition = '-webkit-transform ' + secs + 's linear';
      span.style.transition = 'transform ' + secs + 's linear';
      (function step() {
        out = !out;
        var to = out ? 'translate3d(' + -(over + 8) + 'px,0,0)' : 'translate3d(0,0,0)';
        span.style.webkitTransform = to;
        span.style.transform = to;
        timers.push(setTimeout(step, secs * 1000 + TITLE_RUN_PAUSE_MS));
      })();
    }

    // The top strip names the programme in focus, its time and what it is about.
    function renderGuideStrip() {
      if (onRecTab()) return renderRecStrip();
      var it = guide.list[guide.row], p = it && !guide.tabs ? guideFocus(it) : null;
      $('source').className = it ? '' : 'none';
      $('srcKind').textContent = p && p.start <= Date.now() && Date.now() < p.end ? t('home.tv.onNow', 'On now')
        : inArchive(it, p) ? t('home.tv.archiveKind', 'From the archive: OK plays it')
        : p && p.start > Date.now() ? (hasReminder(it, p) ? t('home.tv.reminderKind', 'Reminder set: OK takes it off') : t('home.tv.remindKind', 'Still to come: OK sets a reminder'))
        : it && it.radio ? t('home.tvm.bandRadio', 'Radio')
        : t('home.tv.guide', 'IPTV Guide');
      setStripTitle(p ? p.title : it ? it.name : ' ');
      var pDay = p ? guideDay(p.start) : '';
      $('srcVia').textContent = it ? (p ? t('home.tv.guideVia', '{name}, {from} to {to}', { name: it.name, from: (pDay ? pDay + ' ' : '') + hm(new Date(p.start)), to: hm(new Date(p.end)) })
        : tvUnplayable(it) || (it.radio && it.group ? it.group : '')) : ' ';
      $('srcDesc').textContent = p ? p.desc : '';
    }

    function guideRowsShown() {
      return Math.max(1, Math.floor(($('gBody').clientHeight || 674) / GUIDE_ROW_PX));
    }

    // Channel up and down turn a page: the rows move by a screenful, focus keeping its place on screen.
    function guidePage(dir) {
      var shown = guideRowsShown(), last = guide.list.length - 1;
      var top = Math.max(0, Math.min(Math.max(0, last - shown + 1), guide.top + dir * shown));
      guide.row = Math.max(0, Math.min(last, guide.row + (top - guide.top || dir * shown)));
      guide.top = top;
      guide.tabs = false;
    }

    /*
     * How far back the hours go: as far as a channel in the tab has an
     * archive (catch-up), else two hours.
     */
    var DAY_MS = 24 * 3600000, ARCHIVE_DAYS_MAX = 7;
    function guideBackMs() {
      var days = 0;
      guide.list.forEach(function (it) { if (it.archive > days) days = it.archive; });
      return days > 0 ? Math.min(ARCHIVE_DAYS_MAX, days) * DAY_MS : GUIDE_BACK_MS;
    }

    function guideShift(ms) {
      var min = Math.floor((Date.now() - guideBackMs()) / HALF_HOUR) * HALF_HOUR, max = Date.now() + GUIDE_AHEAD_MS;
      guide.start = Math.max(min, Math.min(max, guide.start + ms));
    }

    // A programme gone by that the channel's archive still holds.
    function inArchive(it, p) {
      var now = Date.now();
      return !!(it && p && it.archive > 0 && p.end <= now && p.start >= now - Math.min(ARCHIVE_DAYS_MAX, it.archive) * DAY_MS);
    }

    // The day of a time not today, short, for the hours shown: '' for today.
    function guideDay(ms) {
      var d = new Date(ms), today = new Date();
      if (d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()) return '';
      var lang = typeof I18N !== 'undefined' && I18N.lang ? I18N.lang() : 'en';
      try { return d.toLocaleDateString(lang === 'en' ? 'en-GB' : lang, { weekday: 'short' }); } catch (e) { return ''; }
    }

    // The sound as the guide's focus moves: a row, a programme, a tab or the hours shown.
    function guidePlace() { return [guide.row, guide.at, guide.group, guide.tabs, guide.start].join('|'); }

    function guideSetGroup(i) {
      guide.group = i;
      guide.list = guideTabList(guide.groups[i]);
      guide.row = 0;
      guide.top = 0;
      if (onRecTab()) loadRecordings();
    }

    // The tab under the pointer, if it is on the tabs.
    function guideTabAt(target) {
      while (target && target !== document.body) {
        if (target.getAttribute && target.getAttribute('data-gt') !== null) return +target.getAttribute('data-gt');
        target = target.parentNode;
      }
      return -1;
    }

    function guideKey(k) {
      if (k === KEY.back) return closeGuide();
      var placed = guidePlace(), start = guide.start;
      if (k === KEY.chUp || k === KEY.chDown) {
        if (!guide.list.length || onRecTab()) return;
        guidePage(k === KEY.chUp ? -1 : 1);
        if (guidePlace() !== placed) navTick();
        return renderGuide();
      }
      var it = guide.list[guide.row];
      if (onRecTab() && !guide.tabs) return recKey(k);
      if (guide.tabs) {
        if (k === KEY.left || k === KEY.right) {
          guideSetGroup((guide.group + (k === KEY.left ? -1 : 1) + guide.groups.length) % guide.groups.length);
        } else if (k === KEY.down || k === KEY.ok) guide.tabs = false;
        if (guidePlace() !== placed) navTick();
        return renderGuide();
      }
      if (k === KEY.up) {
        if (guide.row === 0) guide.tabs = true;
        else guide.row--;
      } else if (k === KEY.down) guide.row = Math.min(guide.list.length - 1, guide.row + 1);
      else if (k === KEY.yellow) return openListMenu(it, it ? guideFocus(it) : null);
      else if (k === KEY.blue) {
        // Search: IPTV's channels and the guide's programmes.
        closeGuide();
        return openSearch(true);
      } else if (k === KEY.red || k === KEY.green) {
        if (guideIsRadioOnly()) return;
        // A day back or on, for an archive's earlier days.
        var was = guide.start;
        guideShift(k === KEY.red ? -DAY_MS : DAY_MS);
        guide.at += guide.start - was;
      } else if (k === KEY.left || k === KEY.right) {
        if (guideIsRadioOnly()) return;
        var list = it ? guideProgs(it) : [], cur = it ? guideFocus(it) : null, i = cur ? list.indexOf(cur) : -1;
        var next = k === KEY.right ? list[i + 1] : list[i - 1];
        if (next) {
          guide.at = Math.max(next.start, guide.start);
          if (next.start < guide.start) { guideShift(-HALF_HOUR); guide.at = next.start; }
          if (next.start >= guide.start + GUIDE_SPAN_MS - HALF_HOUR) guideShift(HALF_HOUR);
        } else {
          guideShift(k === KEY.right ? HALF_HOUR : -HALF_HOUR);
          guide.at = k === KEY.right ? Math.max(guide.at, guide.start + GUIDE_SPAN_MS - HALF_HOUR) : Math.min(guide.at, guide.start);
        }
      } else if (k === KEY.ok) return guideOpen(it);
      else if (k === KEY.info) return closeGuide();
      else return;
      if (guidePlace() === placed) return;
      navTick();
      renderGuide(guide.start === start);
    }

    // A programme on now plays its channel, one gone by plays from the archive if it has it; one to come sets a reminder or takes it off.
    function guideOpen(it) {
      if (!it) return;
      var p = guideFocus(it), now = Date.now();
      if (p && p.start > now) return toggleReminder(it, p);
      var archived = p && p.end <= now && inArchive(it, p);
      if (p && p.end <= now && !archived) return toast(p.title, t('home.tv.finished', 'That has finished'));
      var back = { group: guide.groups[guide.group], fromTop: guide.row - guide.top, start: guide.start, archive: archived ? p.start : 0 };
      guide.open = false; stopLongTitles();
      clearGuideDom();
      stageClass();
      openPlayer(it, archived ? p : null, guide.group > 0 ? guide.groups[guide.group] : null);
      player.fromGuide = back;
    }

    /*
     * Back from a channel picked in the guide: the guide as it was left, its
     * tab, place and hours, on the channel now playing, which may have been
     * changed meanwhile. What it has read is kept unless it is getting old.
     */
    var GUIDE_KEEP_MS = 10 * 60000;
    function guideReturn(back, it) {
      if (!it) return;
      openGuide(it.id, Date.now() - guide.loadedAt < GUIDE_KEEP_MS);
      if (!guide.open) return;
      // From a recording: its tab again.
      if (back.group === REC_TAB && guide.groups.indexOf(REC_TAB) !== -1) {
        guideSetGroup(guide.groups.indexOf(REC_TAB));
        return renderGuide();
      }
      var g = guide.groups.indexOf(back.group), list = g === -1 ? null : guideTabList(back.group);
      var row = list ? indexIn(list, it.id) : -1;
      if (row !== -1) {
        guide.group = g;
        guide.list = list;
        guide.row = row;
      }
      guide.top = Math.max(0, guide.row - back.fromTop);
      // Hours ahead stay as they were; ones gone by move on to now, unless a programme from the archive was played.
      guide.start = back.archive ? back.start : Math.max(back.start, guide.start);
      if (back.archive) guide.at = back.archive;
      renderGuide();
    }

    // The row under the pointer, and the programme in it, are the focus.
    function guidePointer(target) {
      // Over the tabs the focus is the tabs, as Up from the first row leaves it.
      if (within(target, 'gTabs')) {
        if (!guide.tabs) { navTick(); guide.tabs = true; renderGuide(); }
        return;
      }
      var at = null;
      while (target && target !== document.body && !(target.className && /\bgr\b/.test(target.className))) {
        if (target.getAttribute && target.getAttribute('data-s')) at = Math.max(+target.getAttribute('data-s'), guide.start);
        target = target.parentNode;
      }
      if (!target || target === document.body) return;
      var r = +target.getAttribute('data-g');
      if (r !== guide.row || guide.tabs || (at !== null && at !== guide.at)) {
        navTick();
        guide.row = r;
        guide.tabs = false;
        if (at !== null) guide.at = at;
        renderGuide(true);
      }
    }

    function guideClick(target) {
      if (!within(target, 'guide')) return closeGuide();
      var tab = guideTabAt(target);
      if (tab !== -1) {
        if (tab !== guide.group) { navTick(); guideSetGroup(tab); }
        guide.tabs = true;
        return renderGuide();
      }
      if (within(target, 'gTabs')) return;
      guidePointer(target);
      // A click on the channel's name is its menu, as OK held is (in the
      // radio-only list the station name fills the whole row, so clicking plays it).
      if (!guideIsRadioOnly()) {
        var cell = target;
        while (cell && cell !== document.body && !(cell.className && /\bgch\b/.test(cell.className))) cell = cell.parentNode;
        if (cell && cell !== document.body) return guideKey(KEY.yellow);
      }
      guideKey(KEY.ok);
    }

    /*
     * Yellow on a channel in the guide: the owner's lists (lib/iptv-lineup
     * lists), each marked where the channel is in it. OK puts it in or takes
     * it out; the last row makes a new list, named on the TV's keyboard.
     * Lists show as tabs in the guide and pages of the player's channel list.
     */
    // prog: the programme in focus, which the first row records if it has not ended.
    // kind: 'guide' (a channel in the guide), 'rec' (a recording, in rec) or 'player'.
    var lmenu = { open: false, okDown: false, kind: 'guide', it: null, prog: null, rec: null, row: 0, typing: false, busy: false };

    /*
     * OK held: the short press's action waits for the release, and after
     * OK_MENU_MS the long one runs instead. A press that is not followed by a
     * release here (the pointer's click, a keyboard's Enter) acts when the time
     * is up as a long press would not: both come as their own events.
     */
    var OK_MENU_MS = 550;
    var okHeld = { timer: null, short: null };
    function okHold(short, long) {
      clearTimeout(okHeld.timer);
      okHeld.short = short;
      okHeld.timer = setTimeout(function () {
        okHeld.timer = null;
        okHeld.short = null;
        navTick();
        long();
        // The press that opened the menu is still down: its repeats are not OK on a row.
        if (lmenu.open) lmenu.okDown = true;
      }, OK_MENU_MS);
    }
    function okRelease() {
      if (!okHeld.timer) return;
      clearTimeout(okHeld.timer);
      okHeld.timer = null;
      var short = okHeld.short;
      okHeld.short = null;
      if (short) short();
    }

    function openListMenu(it, prog) {
      if (!it || !tvLineup) return;
      lmenu.open = true;
      lmenu.kind = 'guide';
      lmenu.it = it;
      lmenu.rec = null;
      lmenu.prog = prog && prog.end > Date.now() ? prog : null;
      lmenu.row = 0;
      lmenu.typing = false;
      renderListMenu();
    }

    // A recording's menu: play it, or remove it.
    function openRecMenu(r) {
      lmenu.open = true;
      lmenu.kind = 'rec';
      lmenu.rec = r;
      lmenu.it = null;
      lmenu.prog = null;
      lmenu.row = 0;
      lmenu.typing = false;
      renderListMenu();
    }

    // OK held in the player: its menu, in the channel list's place (openPick).
    function openPlayerMenu() {
      if (!player.open) return;
      openPick('menu');
    }

    function closeListMenu() {
      lmenu.open = false;
      lmenu.typing = false;
      $('lmName').blur();
      $('lmenu').className = '';
      if (guide.open) renderGuide();
    }

    // Rows: Record (a programme on now or to come), the lists, New list, then Locked with the PIN.
    function listMenuRows() {
      var it = lmenu.it, rows = [];
      if (lmenu.kind === 'rec') {
        if (lmenu.rec.bytes > 0) rows.push({ kind: 'rec-play', label: t('home.tv.menuPlay', 'Play'), sub: t('home.tv.menuPlayDesc', 'Plays the recording from its start') });
        rows.push({ kind: 'rec-remove', label: t('home.tv.menuRemove', 'Remove, and its file from the USB stick'), sub: t('home.tv.menuRemoveDesc', 'It cannot be undone') });
        return rows;
      }
      if (lmenu.kind === 'sport') {
        return sportTiles().map(function (e) {
          return { kind: 'sport', ev: e, on: hasReminder(e.item, e), item: e.item, sub: e.item.name,
            label: (e.live ? t('home.tv.onNow', 'On now') : hm(new Date(e.start))) + ' \u00b7 ' + titleCase(e.title) };
        });
      }
      if (lmenu.kind === 'groups') {
        return guide.groups.map(function (g, i) {
          var count = g === REC_TAB ? -1 : guideTabList(g).length;
          return { kind: 'group', group: i, on: i === guide.group,
            sub: count < 0 ? ' ' : count === 1 ? t('home.tv.oneChannel', '1 channel') : t('home.tv.channels', '{n} channels', { n: count }),
            label: i === 0 ? t('home.tv.guideAll', 'All') : g === '*' ? t('home.tv.guideFavourites', 'Favourites') : g === REC_TAB ? t('home.tv.recordings', 'Recordings') : sectionName(g) };
        });
      }
      // First: another group, without going up to the tabs.
      if (guide.groups.length > 1) rows.push({ kind: 'groups', add: true, label: t('home.tv.menuGroups', 'Groups'), sub: t('home.tv.menuGroupsDesc', 'Another tab of the guide') });
      if (sportTiles().length) rows.push({ kind: 'sports', add: true, label: t('home.sport.menu', 'Sport now'), sub: t('home.sport.menuDesc', 'Sport on now and later, with reminders') });
      // In one of the owner's lists: the channel's place in it.
      var inOwn = guide.open && ownList(guide.groups[guide.group]);
      if (inOwn && inOwn.ids.length > 1 && inOwn.ids.indexOf(it.id) !== -1) {
        rows.push({ kind: 'move', dir: -1, add: true, label: t('home.tv.moveUp', 'Move up in {list}', { list: inOwn.name }), sub: t('home.tv.moveUpDesc', 'The channel one place higher') });
        rows.push({ kind: 'move', dir: 1, add: true, label: t('home.tv.moveDown', 'Move down in {list}', { list: inOwn.name }), sub: t('home.tv.moveDownDesc', 'The channel one place lower') });
        rows.push({ kind: 'move', dir: 'first', add: true, label: t('home.tv.moveFirst', 'Move first in {list}', { list: inOwn.name }), sub: t('home.tv.moveFirstDesc', 'The channel at the top of the list') });
      }
      if (lmenu.prog) rows.push({ kind: 'record', on: !!recordingOf(it, lmenu.prog), label: t('home.tv.recordRow', 'Record: {title}', { title: lmenu.prog.title }), sub: t('home.tv.recordDesc', 'To the USB stick, until the programme ends') });
      if (lmenu.prog && plainTitle(lmenu.prog.title)) rows.push({ kind: 'series', on: !!seriesOf(it, lmenu.prog), label: t('home.tv.seriesRow', 'Record every episode'), sub: t('home.tv.seriesDesc', 'Each one the guide lists on this channel, to the USB stick') });
      tvLineup.lists.forEach(function (l) { rows.push({ kind: 'list', list: l, on: l.ids.indexOf(it.id) !== -1, label: l.name, sub: t('home.tv.listsSub', 'OK puts the channel in a list or takes it out') }); });
      rows.push({ kind: 'new', add: true, label: t('home.tv.listNew', 'New list'), sub: t('home.tv.listNewDesc', 'A list of its own, starting with this channel') });
      rows.push({ kind: 'lock', on: !!it.locked, label: t('home.tv.lockRow', 'Locked with the PIN'), sub: t('home.tv.lockDesc', 'Asks for the PIN before it plays') });
      rows.push({ kind: 'search', add: true, label: t('home.tv.menuSearch', 'Search channels and programmes'), sub: t('home.tv.menuSearchDesc', 'By a channel’s or a programme’s name') });
      if (guideBackMs() > GUIDE_BACK_MS) {
        rows.push({ kind: 'day-back', add: true, label: t('home.tv.menuDayBack', 'A day back'), sub: t('home.tv.menuDayBackDesc', 'The guide 24 hours earlier') });
        rows.push({ kind: 'day-on', add: true, label: t('home.tv.menuDayOn', 'A day on'), sub: t('home.tv.menuDayOnDesc', 'The guide 24 hours later') });
      }
      return rows;
    }
    /*
     * Drawn as the player's channel list is, mirrored on the guide's right:
     * the same header, rows, pictures, numbers and amber dot, with the
     * picture and number on the right and the text against them.
     */
    var LM_PICTURES = {
      groups: '<path d="M3 8h18v12H3z"/><path d="M3 8l2-4h5l2 4"/>',
      move: { '-1': '<path d="M12 19V5M6 11l6-6 6 6"/>', '1': '<path d="M12 5v14M6 13l6 6 6-6"/>', first: '<path d="M12 20V8M6 14l6-6 6 6M5 4h14"/>' },
      record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
      // Every episode: the record dot, and another behind it.
      series: '<circle cx="9.5" cy="12" r="6.5"/><circle cx="9.5" cy="12" r="2.5"/><path d="M16 6.2a6.5 6.5 0 0 1 0 11.6"/>',
      new: '<path d="M12 5v14M5 12h14"/>',
      lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
      search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>',
      'day-back': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M13.5 13l-3 2.5 3 2.5"/>',
      'day-on': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M10.5 13l3 2.5-3 2.5"/>',
      'rec-remove': '<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>'
    };
    // A group's picture: all channels, the favourites, the recordings, one of the owner's lists, or a section.
    var GROUP_PICTURES = {
      all: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
      favourites: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z"/>',
      recordings: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>'
    };
    function groupPicture(key, all) {
      var drawing = all ? GROUP_PICTURES.all : key === '*' ? GROUP_PICTURES.favourites : key === REC_TAB ? GROUP_PICTURES.recordings
        : ownList(key) ? PICK_MENU.list : LM_PICTURES.groups;
      return '<svg viewBox="0 0 24 24" aria-hidden="true">' + drawing + '</svg>';
    }
    function listMenuPicture(r) {
      if (r.kind === 'group') return groupPicture(guide.groups[r.group], r.group === 0);
      if (r.kind === 'sport') return glyphHtml(r.item);
      var drawing = r.kind === 'move' ? LM_PICTURES.move[String(r.dir)] : r.kind === 'sports' ? PICK_MENU.sport
        : r.kind === 'list' ? PICK_MENU.list : r.kind === 'rec-play' ? PICK_MENU.play : LM_PICTURES[r.kind];
      return drawing ? '<svg viewBox="0 0 24 24" aria-hidden="true">' + drawing + '</svg>' : '';
    }
    function renderListMenu() {
      var rows = listMenuRows();
      lmenu.row = Math.max(0, Math.min(lmenu.row, rows.length - 1));
      $('lmTitle').textContent = lmenu.kind === 'rec' ? lmenu.rec.title : lmenu.kind === 'groups' ? t('home.tv.groups', 'Groups') : lmenu.kind === 'sport' ? ROW_TITLES.sport : lmenu.it.name;
      // A long menu shows the rows around the one in focus.
      var from = Math.max(0, Math.min(lmenu.row - LIST_MIDDLE, rows.length - LIST_ROWS));
      $('lmItems').innerHTML = rows.slice(from, from + LIST_ROWS).map(function (r, n) {
        var i = from + n;
        return '<div class="cl pk' + (r.on ? ' on' : '') + (i === lmenu.row && !lmenu.typing ? ' focus' : '') + '" data-lm="' + i + '">' +
          '<div class="glyph">' + listMenuPicture(r) + '</div><div class="n">' + (i + 1) + '</div>' +
          '<div class="c"><div class="nm">' + esc(r.label) + '</div><div class="pg">' + esc(r.sub || ' ') + '</div></div></div>';
      }).join('');
      if (lmenu.kind === 'sport') wireGlyphs($('lmItems'));
      $('lmenu').className = 'on' + (lmenu.typing ? ' typing' : '');
    }

    // A list changed on the server, and here at once: the tabs follow before the lineup is read again.
    function setInList(list, name, on) {
      var it = lmenu.it;
      if (lmenu.busy) return;
      lmenu.busy = true;
      postJson('/api/iptv/lineup', { action: 'list', list: list ? list.id : 'new', name: name || '', id: it.id, on: on }, function (r, status, no) {
        lmenu.busy = false;
        if (!r || !r.ok) return toast(t('home.tv.saveFailed', 'That didn\u2019t save'), no && no.error === 'lists' ? t('home.tv.listsFull', 'There can be {n} lists at most', { n: no.max }) : '');
        var l = list;
        if (!l && r.list) { l = { id: r.list, name: name, ids: [] }; tvLineup.lists.push(l); }
        if (l) {
          var at = l.ids.indexOf(it.id);
          if (on && at === -1) l.ids.push(it.id);
          if (!on && at !== -1) l.ids.splice(at, 1);
        }
        tvLineup.lists = tvLineup.lists.filter(function (x) { return x.ids.length; });
        if (lmenu.open) renderListMenu();
        if (guide.open) guideRegroup();
      });
    }

    // A channel a place up or down its list, or first: the menu stays for the next step.
    function moveInList(list, it, dir) {
      if (!list || lmenu.busy) return;
      lmenu.busy = true;
      postJson('/api/iptv/lineup', { action: 'list-move', list: list.id, id: it.id, dir: dir }, function (r) {
        lmenu.busy = false;
        if (!r || !r.ok) return toast(t('home.tv.saveFailed', 'That didn\u2019t save'));
        var from = list.ids.indexOf(it.id), to = dir === 'first' ? 0 : from + dir;
        if (from !== -1 && to >= 0 && to < list.ids.length) list.ids.splice(to, 0, list.ids.splice(from, 1)[0]);
        navTick();
        if (guide.open) guideRegroup();
      });
    }

    /*
     * The PIN (lib/iptv pinAction): a locked channel plays, and a lock
     * changes, only once it is given; it then holds for four hours, or until
     * Home is loaded again. The first lock asks for a new PIN, twice. Clearing
     * a forgotten one is on the dashboard.
     */
    var pin = { token: '', until: 0 };
    var PIN_HOLD_MS = 4 * 3600000;
    function unlocked() { return !!pin.token && Date.now() < pin.until; }
    function lockedNow(it) { return !!(it && it.locked) && !unlocked(); }

    // A locked channel in the player: asked for the PIN; OK asks again after a Back.
    function lockedChannel(it, then) {
      stopTvStream();
      player.failed = true;
      renderPmsg(t('home.tv.locked', 'Locked channel'), t('home.tv.lockedAsk', 'OK asks for the PIN'));
      showBand(true);
      askPin('check', function () {
        if (player.open && playerChannel() === it) then();
      });
    }

    // picking: the digit in focus being chosen with Up and Down, shown rather than hidden.
    var pinpad = { open: false, okDown: false, mode: '', digits: [], at: 0, first: '', done: null, busy: false, picking: false };
    function askPin(mode, done) {
      pinpad.open = true;
      pinpad.mode = mode;
      pinpad.first = '';
      pinpad.done = done;
      pinpad.busy = false;
      pinReset(mode === 'set' ? t('home.tv.pinNew', 'Choose a PIN of four digits') : t('home.tv.pinAsk', 'The PIN'), '');
    }
    function pinReset(title, hint, bad) {
      pinpad.digits = [];
      pinpad.at = 0;
      $('ppTitle').textContent = title;
      $('ppHint').textContent = hint || t('home.tv.pinKeys', 'Number keys, or Up and Down and OK. Back cancels.');
      $('ppHint').className = bad ? 'bad' : '';
      renderPin();
    }
    function renderPin() {
      var html = '';
      for (var i = 0; i < 4; i++) {
        var d = pinpad.digits[i];
        html += '<span' + (i === pinpad.at ? ' class="focus"' : '') + '>' + (d === undefined ? '' : i === pinpad.at && pinpad.picking ? d : '\u2022') + '</span>';
      }
      $('ppDigits').innerHTML = html;
      $('pinpad').className = pinpad.open ? 'on' : '';
    }
    function closePin() {
      pinpad.open = false;
      pinpad.done = null;
      renderPin();
    }
    function pinKey(k) {
      if (pinpad.busy) return;
      if (k === KEY.back) return closePin();
      var digit = k >= 48 && k <= 57 ? k - 48 : k >= 96 && k <= 105 ? k - 96 : -1;
      if (digit !== -1) {
        pinpad.digits[pinpad.at] = digit;
        pinpad.picking = false;
        pinpad.at++;
      } else if (k === KEY.up || k === KEY.down) {
        // Up and Down for a remote without number keys: the digit shown while it is chosen.
        var cur = pinpad.digits[pinpad.at];
        pinpad.digits[pinpad.at] = cur === undefined ? (k === KEY.up ? 1 : 9) : (cur + (k === KEY.up ? 1 : 9)) % 10;
        pinpad.picking = true;
      } else if (k === KEY.right && pinpad.digits[pinpad.at] !== undefined) { pinpad.at++; pinpad.picking = false; }
      else if (k === KEY.left && pinpad.at > 0) { pinpad.at--; pinpad.picking = false; }
      else if (k === KEY.ok && pinpad.digits[pinpad.at] !== undefined) { pinpad.at++; pinpad.picking = false; }
      else return;
      navTick();
      if (pinpad.at < 4) return renderPin();
      pinpad.at = 3;
      renderPin();
      pinEntered(pinpad.digits.join(''));
    }
    function pinEntered(code) {
      if (pinpad.mode === 'set' && !pinpad.first) {
        pinpad.first = code;
        return pinReset(t('home.tv.pinAgain', 'The same PIN again'), '');
      }
      if (pinpad.mode === 'set' && code !== pinpad.first) {
        pinpad.first = '';
        return pinReset(t('home.tv.pinNew', 'Choose a PIN of four digits'), t('home.tv.pinDiffer', 'The two weren\u2019t the same. Choose again.'), true);
      }
      pinpad.busy = true;
      postJson('/api/iptv/pin', { action: pinpad.mode, pin: code }, function (r, status, no) {
        pinpad.busy = false;
        if (!pinpad.open) return;
        if (!r || !r.ok) {
          var why = no && no.error === 'wait' ? t('home.tv.pinWait', 'Too many tries. Wait a minute.') : no && no.error === 'wrong' ? t('home.tv.pinWrong', 'That isn\u2019t the PIN.')
            : t('home.tv.saveFailed', 'That didn\u2019t save');
          return pinReset($('ppTitle').textContent, why, true);
        }
        pin.token = r.token;
        pin.until = Date.now() + PIN_HOLD_MS;
        var done = pinpad.done;
        closePin();
        if (done) done();
        // Unlocked channels may preview now.
        if (guide.open) renderGuide();
      });
    }

    // Locked with the PIN, or unlocked: the PIN first, and a new one the first time.
    function toggleLock(it) {
      var go = function () {
        postJson('/api/iptv/lineup', { action: 'lock', id: it.id, on: !it.locked, token: pin.token }, function (r) {
          if (!r || !r.ok) return toast(it.name, t('home.tv.saveFailed', 'That didn\u2019t save'));
          it.locked = !it.locked;
          // A lock just set is in force at once: the PIN given to set it does not also open it.
          if (it.locked) pin.token = '';
          toast(it.name, it.locked ? t('home.tv.lockedNow', 'Locked: it asks for the PIN') : t('home.tv.unlockedNow', 'No longer locked'));
          if (lmenu.open) renderListMenu();
          // Its mark by the name, at once.
          if (guide.open) renderGuide();
        });
      };
      if (unlocked()) return go();
      postJson('/api/iptv/pin', { action: 'status' }, function (r) {
        if (!r || !r.ok) return toast(it.name, t('home.tv.saveFailed', 'That didn\u2019t save'));
        askPin(r.set ? 'check' : 'set', go);
      });
    }

    // A click on a row is OK on it; one off the menu closes it.
    function listMenuClick(target) {
      if (!within(target, 'lmenu')) return closeListMenu();
      if (lmenu.typing) return;
      while (target && target !== document.body && !(target.getAttribute && target.getAttribute('data-lm') !== null)) target = target.parentNode;
      if (!target || target === document.body) return;
      lmenu.row = +target.getAttribute('data-lm');
      listMenuKey(KEY.ok);
    }

    function listMenuKey(k) {
      if (lmenu.typing) {
        if (k === KEY.back) {
          lmenu.typing = false;
          $('lmName').blur();
          renderListMenu();
          return true;
        }
        if (k === KEY.ok) {
          var name = $('lmName').value.replace(/\s+/g, ' ').replace(/^ | $/g, '');
          if (!name) return true;
          lmenu.typing = false;
          $('lmName').blur();
          setInList(null, name, true);
          renderListMenu();
          return true;
        }
        // The keyboard has the rest.
        return false;
      }
      var rows = listMenuRows(), row = /** @type {any} */ (rows[lmenu.row]);
      // Mirrored from the channel list: Left closes, as Right closes that, and Right comes back from Groups or Sport now.
      if (k === KEY.right && (lmenu.kind === 'groups' || lmenu.kind === 'sport') && lmenu.it) {
        lmenu.row = 0;
        lmenu.kind = 'guide';
        renderListMenu();
        return true;
      }
      if (k === KEY.back || k === KEY.yellow || k === KEY.left) { closeListMenu(); return true; }
      if (k === KEY.up) lmenu.row = Math.max(0, lmenu.row - 1);
      else if (k === KEY.down) lmenu.row = Math.min(rows.length - 1, lmenu.row + 1);
      else if (k === KEY.ok) {
        if (!row) return true;
        if (row.kind.charAt(1) === '-' || row.kind === 'rec-play' || row.kind === 'rec-remove' || row.kind === 'search' || row.kind === 'day-back' || row.kind === 'day-on') {
          // These act and close the menu.
          var rec = lmenu.rec;
          closeListMenu();
          if (row.kind === 'rec-play') playRecording(rec);
          else if (row.kind === 'rec-remove') removeRecording(rec);
          else if (row.kind === 'search') guideKey(KEY.blue);
          else if (row.kind === 'day-back') guideKey(KEY.red);
          else if (row.kind === 'day-on') guideKey(KEY.green);
          return true;
        }
        if (row.kind === 'sports') {
          lmenu.kind = 'sport';
          lmenu.row = 0;
          renderListMenu();
          return true;
        }
        if (row.kind === 'sport') {
          var ev = row.ev;
          // One still to come is asked to be told of, and the menu stays for another.
          if (ev.start > Date.now() + SPORT_EARLY_MS) { toggleReminder(ev.item, { start: ev.start, end: ev.end, title: ev.title }); return true; }
          closeListMenu();
          if (player.open) {
            player.scope = null;
            var to = indexIn(player.items, ev.item.id);
            if (to !== -1 && (player.catchup || to !== player.idx)) zapTo(to, true);
          } else {
            guide.open = false; stopLongTitles();
            stageClass();
            openPlayer(ev.item);
          }
          return true;
        }
        if (row.kind === 'groups') {
          lmenu.kind = 'groups';
          lmenu.row = guide.group;
          renderListMenu();
          return true;
        }
        if (row.kind === 'group') {
          closeListMenu();
          guideSetGroup(row.group);
          guide.tabs = false;
          renderGuide();
          return true;
        }
        if (row.kind === 'move') { moveInList(ownList(guide.groups[guide.group]), lmenu.it, row.dir); return true; }
        if (row.kind === 'record') toggleRecording(lmenu.it, lmenu.prog);
        else if (row.kind === 'series') toggleSeries(lmenu.it, lmenu.prog);
        else if (row.kind === 'lock') toggleLock(lmenu.it);
        else if (row.kind === 'list') setInList(row.list, '', !row.on);
        else {
          lmenu.typing = true;
          $('lmName').value = '';
          renderListMenu();
          $('lmName').focus();
        }
        return true;
      } else return true;
      navTick();
      renderListMenu();
      return true;
    }

    // ---------------------------------------------------------------- adding channels

    /*
     * The add panel: playlists, then a playlist's groups, then a group's
     * channels, 50 at a time, fetched as the focus nears the end. Typing
     * searches the playlist. OK adds or removes; added channels go to the end
     * of the row. Back steps up a level, then closes.
     */
    var adder = { open: false, typing: false, level: 'playlists', playlists: [], pl: null, group: null, items: [], total: 0, row: 0,
      loading: false, gen: 0, query: '', timer: null, changed: false, okDown: false };

    function openAdder() {
      adder.open = true;
      adder.changed = false;
      adder.query = '';
      $('adQuery').value = '';
      stopPreview();
      stageClass();
      setAdStatus(t('home.tv.loading', 'Reading your playlists…'));
      adList([]);
      getJson('/api/iptv/playlists', function (r) {
        if (!adder.open) return;
        adder.playlists = (r && r.playlists || []).filter(function (p) { return p.ready; });
        if (!adder.playlists.length) {
          adCrumb([]);
          return setAdStatus(r && r.playlists && r.playlists.length ? t('home.tv.notReady', 'Your playlist is still being read. Try again in a minute.')
            : t('home.tv.noPlaylists', 'Add a playlist on the dashboard’s IPTV tab first.'));
        }
        if (adder.playlists.length === 1) return adGroups(adder.playlists[0]);
        adPlaylists();
      });
    }

    function closeAdder() {
      adder.open = false;
      adder.gen++;
      clearTimeout(adder.timer);
      adStopTyping();
      stageClass();
      if (adder.changed) load(null, false, null, h.cataloguesSent());
      else applyFocus();
    }

    function setAdStatus(s) { $('adStatus').textContent = s || ''; }
    function adCrumb(parts) { $('adCrumb').innerHTML = parts.map(esc).join('<i>›</i>') || '&nbsp;'; }

    function adPlaylists() {
      adder.level = 'playlists';
      adder.pl = null;
      adCrumb([]);
      setAdStatus(t('home.tv.pickPlaylist', 'Pick a playlist'));
      adList(adder.playlists.map(function (p) {
        return { kind: 'pl', pl: p, name: p.label, meta: p.channels !== null ? t('home.tv.liveCount', '{n} live channels', { n: num(p.channels) }) : '' };
      }));
    }

    function num(n) { try { return Number(n).toLocaleString(); } catch (e) { return String(n); } }

    function adGroups(p) {
      adder.level = 'groups';
      adder.pl = p;
      adder.group = null;
      adCrumb([p.label]);
      setAdStatus(t('home.tv.loadingGroups', 'Reading {name}…', { name: p.label }));
      var gen = ++adder.gen;
      getJson('/api/iptv/groups?pl=' + encodeURIComponent(p.id), function (r) {
        if (gen !== adder.gen) return;
        if (!r || !r.ok) return setAdStatus(t('home.tv.failed', 'That didn’t load. Back, then try again.'));
        setAdStatus(r.total > r.groups.length
          ? t('home.tv.groupsSome', '{n} groups; type to search them all', { n: num(r.total) })
          : t('home.tv.groupsAll', '{n} groups, {channels} live channels', { n: num(r.total), channels: num(r.channels) }));
        adList(r.groups.map(function (g) { return { kind: 'group', name: tidyGroup(g.name) || t('home.tv.ungrouped', 'Channels'), group: g.name, meta: num(g.count) }; }));
      });
    }

    function adChannels(group, page) {
      var p = adder.pl;
      adder.level = 'channels';
      adder.group = group;
      adCrumb([p.label, tidyGroup(group) || t('home.tv.ungrouped', 'Channels')]);
      if (!page) { adList([]); setAdStatus(t('home.tv.loadingGroup', 'Reading the group…')); }
      adder.loading = true;
      var gen = ++adder.gen;
      getJson('/api/iptv/browse?pl=' + encodeURIComponent(p.id) + '&group=' + encodeURIComponent(group) + '&page=' + page, function (r) {
        if (gen !== adder.gen) return;
        adder.loading = false;
        if (!r || !r.ok) return setAdStatus(t('home.tv.failed', 'That didn’t load. Back, then try again.'));
        adder.total = r.total;
        var items = (page ? adder.items.filter(function (x) { return x.kind !== 'more'; }) : []).concat(r.channels.map(chanItem));
        setAdStatus(t('home.tv.groupCount', '{n} channels', { n: num(r.total) }));
        adList(items, true, r.page);
      });
    }

    function chanItem(c) {
      var meta = c.drm ? t('home.tv.drmShort', 'DRM') : c.headers ? t('home.tv.headersShort', 'Needs headers') : c.unsupported ? t('home.tv.formatShort', 'Can’t play') : '';
      if (c.dupe) meta = (meta ? meta + '   ' : '') + t('home.tv.dupe', '{n} of {total}', { n: c.dupe.split('/')[0], total: c.dupe.split('/')[1] });
      var tidy = tidyName(c.name);
      if (tidy.tags.length) meta = (meta ? meta + '   ' : '') + tidy.tags.join(' ');
      return { kind: 'ch', ch: c, name: tidy.name, meta: meta || c.number || '', off: !!(c.drm || c.headers || c.unsupported) };
    }

    // keep: the focus stays where it was, as a page is added below it.
    function adList(items, keep, page) {
      adder.items = items;
      adder.page = page || 0;
      if (!keep) adder.row = 0;
      adder.row = Math.max(0, Math.min(adder.row, items.length - 1));
      var html = '';
      items.forEach(function (it, i) {
        var tick = it.kind === 'ch' && it.ch.added ? '✓' : '';
        html += '<div class="ad' + (it.off ? ' off' : '') + '" data-a="' + i + '"><span class="tick">' + tick + '</span>' +
          '<span class="nm">' + esc(it.name) + '</span><span class="meta">' + esc(it.meta || '') + '</span></div>';
      });
      $('adItems').innerHTML = html;
      focusAd();
    }

    function focusAd() {
      var rows = $('adItems').children;
      for (var i = 0; i < rows.length; i++) {
        rows[i].className = rows[i].className.replace(/ focus\b/g, '') + (i === adder.row && !adder.typing ? ' focus' : '');
      }
      var row = rows[adder.row], view = $('adWrap').clientHeight - 12;
      var y = row && !adder.typing ? Math.max(0, row.offsetTop + row.offsetHeight - view + 84) : 0;
      $('adItems').style.webkitTransform = $('adItems').style.transform = 'translateY(' + (-Math.min(y, Math.max(0, $('adItems').scrollHeight - view))) + 'px)';
      // The next page as the focus nears the end.
      if (adder.level === 'channels' && !adder.loading && !adder.query && adder.items.length < adder.total && adder.row > adder.items.length - 10) {
        adChannels(adder.group, adder.page + 1);
      }
    }

    function adStartTyping() {
      if (!adder.pl) return;
      adder.typing = true;
      $('stage').className = $('stage').className.replace(/ adtyping\b/g, '') + ' adtyping';
      focusAd();
      $('adQuery').focus();
    }
    function adStopTyping() {
      if (!adder.typing) return;
      adder.typing = false;
      $('adQuery').blur();
      $('stage').className = $('stage').className.replace(/ adtyping\b/g, '');
      focusAd();
    }

    function adQueryChanged() {
      clearTimeout(adder.timer);
      adder.timer = setTimeout(adSearch, 450);
    }

    function adSearch() {
      var q = $('adQuery').value.replace(/\s+/g, ' ').replace(/^ | $/g, '');
      if (q === adder.query) return;
      adder.query = q;
      var p = adder.pl;
      if (!p) return;
      if (q.length < 2) return adder.group ? adChannels(adder.group, 0) : adGroups(p);
      adder.level = 'search';
      adCrumb([p.label, t('home.tv.searchCrumb', '“{q}”', { q: q })]);
      setAdStatus(t('home.tv.searching', 'Looking for “{q}”…', { q: q }));
      var gen = ++adder.gen;
      getJson('/api/iptv/search?pl=' + encodeURIComponent(p.id) + '&q=' + encodeURIComponent(q), function (r) {
        if (gen !== adder.gen) return;
        if (!r || !r.ok) return setAdStatus(t('home.tv.failed', 'That didn’t load. Back, then try again.'));
        setAdStatus(!r.total ? t('home.tv.noMatch', 'Nothing called “{q}”', { q: q })
          : r.total > r.channels.length ? t('home.tv.matchesSome', 'The first {n} of {total}', { n: r.channels.length, total: num(r.total) })
          : r.total === 1 ? t('home.tv.matchOne', '1 channel') : t('home.tv.groupCount', '{n} channels', { n: num(r.total) }));
        adList(r.channels.map(chanItem));
      });
    }

    function adToggle(item) {
      var c = item.ch;
      if (item.off && !c.added) return setAdStatus(item.meta + ': ' + t('home.tv.cantAdd', 'this channel can’t play on the TV'));
      var action = c.added ? 'remove' : 'add';
      postJson('/api/iptv/selection', { action: action, channels: [{ pl: c.pl, key: c.key, name: c.name, group: c.group }] }, function (r) {
        if (!r || !r.ok) {
          return setAdStatus(r && r.error === 'full' ? t('home.tv.full', 'The row holds {max} channels; remove one first', { max: r.max || 60 })
            : t('home.tv.saveFailed', 'That didn’t save'));
        }
        c.added = action === 'add';
        adder.changed = true;
        setAdStatus(c.added ? t('home.tv.added', '{name} is on the row', { name: c.name }) : t('home.tv.removed', '{name} is off the row', { name: c.name }));
        var row = $('adItems').children[adder.row];
        if (row) row.querySelector('.tick').textContent = c.added ? '✓' : '';
      });
    }

    function adderKey(k) {
      if (k === KEY.back) {
        if (adder.typing) { adStopTyping(); return true; }
        if (adder.level === 'search') { adder.query = ''; $('adQuery').value = ''; adder.group ? adChannels(adder.group, 0) : adGroups(adder.pl); return true; }
        if (adder.level === 'channels') { adGroups(adder.pl); return true; }
        if (adder.level === 'groups' && adder.playlists.length > 1) { adPlaylists(); return true; }
        closeAdder();
        return true;
      }
      if (adder.typing) {
        if (k === KEY.ok) { adSearch(); adStopTyping(); return true; }
        if (k === KEY.down && adder.items.length) { adStopTyping(); return true; }
        return false;
      }
      if (k === KEY.up) {
        if (adder.row === 0) { adStartTyping(); return true; }
        adder.row--;
      } else if (k === KEY.down) adder.row = Math.min(adder.items.length - 1, adder.row + 1);
      else if (k === KEY.ok) {
        var it = adder.items[adder.row];
        if (!it) return true;
        if (it.kind === 'pl') adGroups(it.pl);
        else if (it.kind === 'group') adChannels(it.group, 0);
        else if (it.kind === 'ch') adToggle(it);
        return true;
      } else if (k === KEY.left || k === KEY.right) return true;
      else return false;
      focusAd();
      return true;
    }

    function adderClick(target) {
      if (!within(target, 'adder')) return closeAdder();
      if (within(target, 'adAsk')) return adStartTyping();
      var row = target;
      while (row && row !== document.body && !(row.className && /\bad\b/.test(row.className))) row = row.parentNode;
      if (!row || row === document.body) return;
      adStopTyping();
      adder.row = +row.getAttribute('data-a');
      focusAd();
      adderKey(KEY.ok);
    }

    $('adQuery').addEventListener('input', adQueryChanged);
    return {
      GUIDE_CACHE_MS: GUIDE_CACHE_MS,
      SPORT_EARLY_MS: SPORT_EARLY_MS,
      adStopTyping: adStopTyping,
      adder: adder,
      adderClick: adderClick,
      adderKey: adderKey,
      clearGuideCache: clearGuideCache,
      closeAdder: closeAdder,
      closeGuide: closeGuide,
      closePin: closePin,
      closePlayer: closePlayer,
      focusAd: focusAd,
      formatText: formatText,
      glyphHtml: glyphHtml,
      guide: guide,
      guideClick: guideClick,
      guideDay: guideDay,
      guideKey: guideKey,
      guidePointer: guidePointer,
      hasLogo: hasLogo,
      hasReminder: hasReminder,
      inArchive: inArchive,
      judgeLogo: judgeLogo,
      lineupItems: lineupItems,
      lineupReady: function () { return tvLineup !== null; },
      listMenuClick: listMenuClick,
      listMenuKey: listMenuKey,
      lmenu: lmenu,
      loadLineup: loadLineup,
      loadReminders: loadReminders,
      lockedNow: lockedNow,
      okHold: okHold,
      okRelease: okRelease,
      openAdder: openAdder,
      openGuide: openGuide,
      openPlayer: openPlayer,
      openPlayerMenu: openPlayerMenu,
      pctOf: pctOf,
      pin: pin,
      pinKey: pinKey,
      pinpad: pinpad,
      playTvStream: playTvStream,
      playable: playable,
      player: player,
      playerClick: playerClick,
      playerKey: playerKey,
      playerPointer: playerPointer,
      refreshTvGuide: refreshTvGuide,
      releaseMse: releaseMse,
      renderBand: renderBand,
      renderGuide: renderGuide,
      renderGuideStrip: renderGuideStrip,
      renderList: renderList,
      sportTiles: sportTiles,
      stopTvStream: stopTvStream,
      tidyItem: tidyItem,
      titleCase: titleCase,
      toggleReminder: toggleReminder,
      tvNext: tvNext,
      tvNow: tvNow,
      tvStream: tvStream,
      tvUnplayable: tvUnplayable,
      wireGlyphs: wireGlyphs
    };
  }
  /** @type {any} */ (window).TVWebHomeIptvUi = { install: install };
})();
