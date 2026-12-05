/*
 * Glasshouse Home's Internet TV: the row's channel logos and programmes, the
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
    var applyFocus = h.applyFocus;
    var byId = h.byId;
    var esc = h.esc;
    var followPreview = h.followPreview;
    var getJson = h.getJson;
    var hm = h.hm;
    var items = h.items;
    var load = h.load;
    var navTick = h.navTick;
    var openAskedGuide = h.openAskedGuide;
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
      '  <div id="gTimes"></div>' +
      '  <div id="gBody"></div>' +
      '  <div id="gNow"></div>' +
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
      '  <div id="pmsg"></div>' +
      '  <div id="digits"></div>' +
      '  <div id="band">' +
      '    <div class="glyph" id="bdGlyph"></div>' +
      '    <div class="txt">' +
      '      <div id="bdName">&mdash;</div>' +
      '      <div id="bdLine"><span id="bdNow"></span><span id="bdNext"></span></div>' +
      '      <div class="bar"><i id="bdBar"></i></div>' +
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
     * Internet TV: channels from the owner's IPTV playlists (lib/iptv). The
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
    function hasLogo(it) {
      if (!it.logo || (h.layout() && h.layout().showTvLogos === false)) return false;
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
      // Decoration some providers add: "◉", "▶", "★".
      name = name.replace(/[\u2190-\u21ff\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff]+/g, ' ');
      // A tier or country tag before the name: "VIP: ", "UK| ", "[UK] ".
      name = name.replace(/^\s*(\[[^\]]{1,8}\]|[A-Z0-9+]{2,6}\s*[:|\u2022-])\s*/, '');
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
      onReconnect: function () { if (tilePreview.target && tilePreview.target.tv) tilePreview.playing = false; }
    });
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
      if (tvStream.format) out.push(tvStream.format);
      return out;
    }

    // ---------------------------------------------------------------- player

    /*
     * OK on an Internet TV tile. Its order is the row's as it stands when the
     * player opens, frozen until it closes, so channel up and down and the
     * numbers reach the same channels however the row would reorder itself.
     */
    var player = { open: false, okDown: false, list: false, items: [], idx: 0, bandTimer: null, listTimer: null, group: 0, groups: [], lcol: 0,
      digits: '', digitTimer: null, failed: false, askLive: false, askTimer: null, askZap: null,
      // Opened from the guide: where it was, for Back to put it back (guideReturn).
      fromGuide: null };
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
     * every channel in it. Read again when the server's lineup revision moves.
     */
    var tvLineup = null, tvLineupRev = -1, tvLineupBusy = false;
    function loadLineup() {
      var st = h.data() && h.data().iptvStatus;
      if (!st || typeof st.lineupRevision !== 'number' || st.lineupRevision === tvLineupRev || tvLineupBusy) return;
      tvLineupBusy = true;
      getJson('/api/iptv/lineup', function (r) {
        tvLineupBusy = false;
        if (!r || !r.ok) return;
        (r.channels || []).forEach(tidyItem);
        var bySection = {};
        (r.sections || []).forEach(function (sec) { bySection[sec.id] = sec; });
        tvLineup = { channels: r.channels || [], sections: r.sections || [], bySection: bySection, favourites: r.favourites || [] };
        tvLineupRev = r.revision;
        openAskedGuide();
        if (h.data() && h.data().iptvStatus && h.data().iptvStatus.lineupRevision !== tvLineupRev) loadLineup();
      });
    }
    function playable(it) { return !it.missing && !it.unplayable && !it.pending; }
    function lineupItems() { return (tvLineup && tvLineup.channels.length ? tvLineup.channels : tvItems()).filter(playable); }
    // A section's name: the owner's, else its group's, else the picks'.
    function sectionName(key) {
      var sec = tvLineup && tvLineup.bySection[key];
      if (sec) return sec.name || (sec.kind === 'group' ? tidyGroup(sec.group) : '') || t('home.tv.myChannels', 'My channels');
      return key || t('home.tv.ungrouped', 'Channels');
    }
    function sectionOf(it) { return tvLineup && it.sid ? it.sid : it.group || ''; }

    function openPlayer(it) {
      player.fromGuide = null;
      var adopt = tilePreview.target && tilePreview.target.tv && tilePreview.target.item.id === it.id && tilePreview.playing && !tilePreview.blank &&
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
      player.open = true;
      player.list = false;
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
      } else {
        pv.className = 'on full';
        startPlayerStream();
      }
      $('now').className = 'previewing';
      stageClass();
      showBand();
      renderPmsg();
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

    function startPlayerStream() {
      var it = playerChannel();
      player.failed = false;
      renderPmsg(t('home.tv.connecting', 'Connecting to {name}', { name: it.name }));
      playTvStream(it, false, playerState);
    }

    function playerState(s) {
      if (!player.open) return;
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
        renderPmsg(s === 'stopped' ? t('home.tv.stopped', 'The stream stopped') : t('home.tv.noStream', 'This channel isn’t playing'),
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
        if (!r || r.protected !== true) return;
        it.unplayable = 'drm';
        if (player.open && player.failed && tvStream.item === it) renderPmsg(t('home.tv.drm', 'Protected (DRM): can’t play here'), '');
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
      player.fromGuide = null;
      player.open = false;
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
      var keep = !back && h.layout().livePreview === true && tvStream.playing && !tvStream.paused && !document.hidden && it;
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

    function renderBand() {
      var it = playerChannel();
      if (!it) return;
      $('bdGlyph').innerHTML = glyphHtml(it);
      wireGlyphs($('bdGlyph'));
      $('bdName').textContent = it.name;
      var now = tvNow(it.id), next = tvNext(it.id);
      $('bdNow').innerHTML = now ? '<b>' + esc(t('home.tv.now', 'Now')) + '</b><span class="t">' +
        esc(t('home.tv.span', '{from} to {to}', { from: hm(new Date(now.start)), to: hm(new Date(now.end)) })) + '</span>' + esc(now.title)
        : '<span class="t">' + esc(it.group || '') + '</span>';
      $('bdNext').innerHTML = next ? '<b>' + esc(t('home.tv.next', 'Next')) + '</b><span class="t">' + esc(hm(new Date(next.start))) + '</span>' + esc(next.title) : '';
      $('bdBar').style.width = now ? Math.round(pctOf(now) * 10) / 10 + '%' : '0';
      $('bdBar').parentNode.style.visibility = now ? '' : 'hidden';
      var fmt = formatText();
      if (it.tags && it.tags.length && !fmt.length) fmt = it.tags;
      $('bdFmt').innerHTML = (player.idx + 1 ? '<span>' + esc(t('home.tv.position', '{n} of {total}', { n: player.idx + 1, total: player.items.length })) + '</span>' : '') +
        (fmt.length ? '<span>' + esc(fmt.join('\u2002\u2002')) + '</span>' : '') +
        (tvStream.switchable && tvStream.item === it && tvStream.format ? '<span>' + esc(t('home.tv.playAs', 'Yellow: play as {format}', { format: otherFormat() })) + '</span>' : '') +
        (tvStream.item === it && tsText() ? '<span>' + esc(tsText()) + '</span>' : '');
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

    // The channel a channel up, down or number reaches, after a short dwell.
    function zapTo(idx, confirmed) {
      if (!player.items.length) return;
      idx = (idx + player.items.length) % player.items.length;
      // Behind live, the picture the recording holds goes with the channel.
      if (!confirmed && idx !== player.idx && tsBehindLive()) { clearDigits(); return askLive(idx); }
      player.idx = idx;
      player.failed = false;
      stopTvStream();
      endAskLive();
      renderPmsg();
      showBand();
      if (player.list) { player.lcol = indexIn(groupItems(), playerChannel().id); renderList(); }
      clearTimeout(zapTimer);
      zapTimer = setTimeout(function () {
        if (!player.open) return;
        postJson('/api/home/open', { kind: 'iptv', id: playerChannel().id });
        startPlayerStream();
      }, ZAP_DWELL_MS);
    }

    // The list's pages: the lineup's sections, in their order.
    function listGroups() {
      var out = [];
      player.items.forEach(function (it) { if (out.indexOf(sectionOf(it)) === -1) out.push(sectionOf(it)); });
      return out;
    }
    function groupItems() {
      var g = player.groups[player.group];
      return player.items.filter(function (it) { return sectionOf(it) === g; });
    }

    function openList() {
      player.groups = listGroups();
      player.group = Math.max(0, player.groups.indexOf(sectionOf(playerChannel())));
      player.lcol = Math.max(0, indexIn(groupItems(), playerChannel().id));
      player.list = true;
      renderList();
      // The band and the list are not shown together.
      clearTimeout(player.bandTimer);
      $('player').className = 'list';
      listIdle();
    }

    function closeList() {
      player.list = false;
      clearTimeout(player.listTimer);
      $('player').className = '';
    }

    function listIdle() {
      clearTimeout(player.listTimer);
      player.listTimer = setTimeout(function () { if (player.open && player.list) closeList(); }, LIST_IDLE_MS);
    }

    // Seven channels are drawn, the focus on the middle one. At either end of the section the list stops and the focus moves instead.
    var LIST_ROWS = 7, LIST_MIDDLE = 3;
    function renderList() {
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
        if (player.list) return closeList();
        // Back closes the band as it closes the list, and leaves for Home only with neither open.
        if (/\bband\b/.test($('player').className)) return toggleBand();
        if (tsBehindLive()) return askLive();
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
      if (k === KEY.chUp) return zapTo(player.idx + 1);
      if (k === KEY.chDown) return zapTo(player.idx - 1);
      if (k === KEY.info) return showBand();
      // Pause on the remote is play too, on a remote with one button for both.
      if (k === KEY.pause) return tvStream.paused ? tsPlay() : tsPause();
      if (k === KEY.play) return tsPlay();
      if (k === KEY.stop) return tsBehindLive() ? askLive() : undefined;
      if (k === KEY.yellow && !player.list && tvStream.switchable && tvStream.item === playerChannel()) return switchFormat();
      if (player.list) {
        listIdle();
        var list = groupItems(), listAt = player.group + '|' + player.lcol;
        if (k === KEY.up) player.lcol = Math.max(0, player.lcol - 1);
        else if (k === KEY.down) player.lcol = Math.min(list.length - 1, player.lcol + 1);
        else if (k === KEY.right) { navTick(); return closeList(); }
        else if (k === KEY.ok) {
          var pick = list[player.lcol];
          if (pick && pick.id !== playerChannel().id) { closeList(); return zapTo(indexIn(player.items, pick.id)); }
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
      if (k === KEY.up) return zapTo(player.idx + 1);
      if (k === KEY.down) return zapTo(player.idx - 1);
      // In a recording, left and right go back and forward; OK opens the list.
      if ((k === KEY.left || k === KEY.right) && tsCanSeek()) return tsSeek(k === KEY.left ? TS_STEP_S : -TS_STEP_S);
      if (k === KEY.left) { navTick(); return openList(); }
    }

    function otherFormat() { return tvStream.format === 'MPEG-TS' ? 'HLS' : 'MPEG-TS'; }

    /*
     * Yellow: this channel as the provider's other kind of stream, kept for it
     * on the TV, and opened again at the live point.
     */
    function switchFormat() {
      var it = playerChannel(), to = otherFormat();
      // The viewer's choice: what playback switched to before is forgotten.
      iptvPlayer.clearFormatMemo(it.pl + ':' + it.key);
      stopTvStream();
      var gen = tvStream.gen;
      renderPmsg(t('home.tv.connecting', 'Connecting to {name}', { name: it.name }), to);
      postJson('/api/iptv/output', { pl: it.pl, key: it.key, output: to === 'MPEG-TS' ? 'ts' : 'hls' }, function (r) {
        if (gen !== tvStream.gen || !player.open || playerChannel() !== it) return;
        if (r && r.ok) return startPlayerStream();
        player.failed = true;
        renderPmsg(t('home.tv.saveFailed', 'That didn’t save'), t('home.tv.tryAgainPlain', 'OK tries again.'));
        showBand(true);
      });
    }

    // The channel list's row under the pointer is the focus.
    function playerPointer(target) {
      if (!player.list) return;
      var row = target;
      while (row && row !== document.body && !(row.className && /\bcl\b/.test(row.className))) row = row.parentNode;
      if (!row || row === document.body || +row.getAttribute('data-l') === player.lcol) return;
      // Only the focus mark moves: drawing the list again would scroll it from under the pointer.
      var rows = $('clItems').children;
      for (var i = 0; i < rows.length; i++) rows[i].className = rows[i].className.replace(/ ?\bfocus\b/, '');
      row.className += ' focus';
      player.lcol = +row.getAttribute('data-l');
      navTick();
      listIdle();
    }

    function playerClick(target) {
      var row = target;
      while (row && row !== document.body && !(row.className && /\bcl\b/.test(row.className))) row = row.parentNode;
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
     * The guide: two and a half hours of Internet TV's channels at a time,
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
    // The guide's tabs: All, the favourites, then each section.
    function guideTabList(key) {
      var all = guideAll();
      if (key === '') return all;
      if (key === '*') return all.filter(function (x) { return x.fav; });
      return all.filter(function (x) { return sectionOf(x) === key; });
    }

    function openGuide(fromId, keepRead) {
      var all = guideAll();
      if (!all.length) return;
      stopPreview();
      guide.open = true;
      guide.tabs = false;
      guide.groups = [''];
      if (tvLineup && all.some(function (it) { return it.fav; }) && all.some(function (it) { return !it.fav; })) guide.groups.push('*');
      all.forEach(function (it) { if (guide.groups.indexOf(sectionOf(it)) === -1) guide.groups.push(sectionOf(it)); });
      guide.group = 0;
      guide.list = all;
      guide.row = Math.max(0, fromId ? indexIn(all, fromId) : 0);
      guide.top = 0;
      guide.start = Math.floor(Date.now() / HALF_HOUR) * HALF_HOUR;
      guide.at = Date.now();
      // Read afresh each time it opens: the server refreshes the guide meanwhile.
      if (!keepRead) clearGuideCache();
      stageClass();
      renderGuide();
    }

    function clearGuideCache() {
      guide.byDay = {};
      guide.days = {};
      guide.loadedAt = Date.now();
    }

    function closeGuide() {
      if (!guide.open) return;
      var it = guide.list[guide.row];
      guide.open = false;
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

    function renderGuide() {
      var now = Date.now(), k = GUIDE_LANE_PX / GUIDE_SPAN_MS;
      var tabs = $('gTabs');
      tabs.className = guide.tabs ? 'focus' : '';
      tabs.innerHTML = guide.groups.map(function (g, i) {
        return '<span data-gt="' + i + '"' + (i === guide.group ? ' class="on"' : '') + '>' + esc(i === 0 ? t('home.tv.guideAll', 'All') : g === '*' ? t('home.tv.guideFavourites', 'Favourites') : sectionName(g)) + '</span>';
      }).join('');
      // A lineup of many sections runs past the edge: the chosen tab is kept in view.
      var onTab = tabs.children[guide.group];
      if (onTab && onTab.offsetLeft + onTab.offsetWidth > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = onTab.offsetLeft + onTab.offsetWidth - tabs.clientWidth;
      else if (onTab && onTab.offsetLeft < tabs.scrollLeft) tabs.scrollLeft = onTab.offsetLeft;
      var times = '';
      for (var t0 = guide.start; t0 < guide.start + GUIDE_SPAN_MS; t0 += HALF_HOUR) {
        times += '<span style="left:' + Math.round((t0 - guide.start) * k) + 'px">' + esc(hm(new Date(t0))) + '</span>';
      }
      $('gTimes').innerHTML = times;
      var visible = guideRowsShown();
      if (guide.row < guide.top) guide.top = guide.row;
      if (guide.row >= guide.top + visible) guide.top = guide.row - visible + 1;
      var html = '';
      guide.list.slice(guide.top, guide.top + visible).forEach(function (it, n) {
        var r = guide.top + n, focusRow = r === guide.row && !guide.tabs;
        needSchedule(it);
        var progs = guideProgs(it), focus = focusRow ? guideFocus(it) : null, cells = '';
        progs.forEach(function (p) {
          var left = Math.max(0, (p.start - guide.start) * k), right = Math.min(GUIDE_LANE_PX, (p.end - guide.start) * k);
          var cls = 'gc' + (p.end <= now ? ' past' : p.start <= now ? ' live' : '') + (p === focus ? ' focus' : '');
          cells += '<div class="' + cls + '" data-s="' + p.start + '" style="left:' + Math.round(left) + 'px;width:' + Math.max(8, Math.round(right - left) - 4) + 'px">' +
            '<b>' + esc(p.title) + '</b><i>' + esc(hm(new Date(p.start)) + ' \u2013 ' + hm(new Date(p.end))) + '</i></div>';
        });
        if (!progs.length) {
          var loading = guide.days[it.id + '@' + utcDay(guide.start)] === 'loading';
          cells = '<div class="gc none' + (focusRow ? ' focus' : '') + '" style="left:0;width:' + (GUIDE_LANE_PX - 4) + 'px"><b>' +
            esc(loading ? '\u2026' : t('home.tv.guideNone', 'No guide for these hours')) + '</b></div>';
        }
        html += '<div class="gr' + (focusRow ? ' focus' : '') + '" data-g="' + r + '"><div class="gch"><span class="glyph">' + glyphHtml(it) + '</span>' +
          '<span class="gnm">' + (it.number ? '<em>' + esc(it.number) + '</em>' : '') + esc(it.name) + '</span></div><div class="lane">' + cells + '</div></div>';
      });
      $('gBody').innerHTML = html;
      wireGlyphs($('gBody'));
      var nowX = (now - guide.start) * k;
      $('gNow').style.display = nowX >= 0 && nowX <= GUIDE_LANE_PX ? 'block' : 'none';
      $('gNow').style.left = Math.round(112 + 300 + nowX) + 'px';
      renderNow();
      followPreview();
    }

    // The top strip names the programme in focus, its time and what it is about.
    function renderGuideStrip() {
      var it = guide.list[guide.row], p = it && !guide.tabs ? guideFocus(it) : null;
      $('source').className = it ? '' : 'none';
      $('srcKind').textContent = p && p.start <= Date.now() && Date.now() < p.end ? t('home.tv.onNow', 'On now') : t('home.tv.guide', 'IPTV Guide');
      $('srcTitle').textContent = p ? p.title : it ? it.name : ' ';
      $('srcVia').textContent = it ? (p ? t('home.tv.guideVia', '{name}, {from} to {to}', { name: it.name, from: hm(new Date(p.start)), to: hm(new Date(p.end)) })
        : tvUnplayable(it) || t('home.tv.guideNone', 'No guide for these hours')) : ' ';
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

    function guideShift(ms) {
      var min = Math.floor((Date.now() - GUIDE_BACK_MS) / HALF_HOUR) * HALF_HOUR, max = Date.now() + GUIDE_AHEAD_MS;
      guide.start = Math.max(min, Math.min(max, guide.start + ms));
    }

    // The sound as the guide's focus moves: a row, a programme, a tab or the hours shown.
    function guidePlace() { return [guide.row, guide.at, guide.group, guide.tabs, guide.start].join('|'); }

    function guideSetGroup(i) {
      guide.group = i;
      guide.list = guideTabList(guide.groups[i]);
      guide.row = 0;
      guide.top = 0;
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
      var placed = guidePlace();
      if (k === KEY.chUp || k === KEY.chDown) {
        if (!guide.list.length) return;
        guidePage(k === KEY.chUp ? -1 : 1);
        if (guidePlace() !== placed) navTick();
        return renderGuide();
      }
      var it = guide.list[guide.row];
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
      else if (k === KEY.left || k === KEY.right) {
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
      if (guidePlace() !== placed) navTick();
      renderGuide();
    }

    // A programme on now plays its channel; one to come says when.
    function guideOpen(it) {
      if (!it) return;
      var p = guideFocus(it), now = Date.now();
      if (p && p.start > now) return toast(p.title, t('home.tv.startsAt', 'Starts at {time}', { time: hm(new Date(p.start)) }));
      if (p && p.end <= now) return toast(p.title, t('home.tv.finished', 'That has finished'));
      var back = { group: guide.groups[guide.group], fromTop: guide.row - guide.top, start: guide.start };
      guide.open = false;
      stageClass();
      openPlayer(it);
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
      var g = guide.groups.indexOf(back.group), list = g === -1 ? null : guideTabList(back.group);
      var row = list ? indexIn(list, it.id) : -1;
      if (row !== -1) {
        guide.group = g;
        guide.list = list;
        guide.row = row;
      }
      guide.top = Math.max(0, guide.row - back.fromTop);
      // Hours ahead stay as they were; ones gone by move on to now.
      guide.start = Math.max(back.start, guide.start);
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
        renderGuide();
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
      guideKey(KEY.ok);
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
            : t('home.tv.noPlaylists', 'Add a playlist on the dashboard’s Home tab first.'));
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
      adStopTyping: adStopTyping,
      adder: adder,
      adderClick: adderClick,
      adderKey: adderKey,
      clearGuideCache: clearGuideCache,
      closeAdder: closeAdder,
      closeGuide: closeGuide,
      closePlayer: closePlayer,
      focusAd: focusAd,
      formatText: formatText,
      glyphHtml: glyphHtml,
      guide: guide,
      guideClick: guideClick,
      guideKey: guideKey,
      guidePointer: guidePointer,
      hasLogo: hasLogo,
      judgeLogo: judgeLogo,
      lineupItems: lineupItems,
      loadLineup: loadLineup,
      openAdder: openAdder,
      openGuide: openGuide,
      openPlayer: openPlayer,
      pctOf: pctOf,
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
      stopTvStream: stopTvStream,
      tidyItem: tidyItem,
      tvNext: tvNext,
      tvNow: tvNow,
      tvStream: tvStream,
      tvUnplayable: tvUnplayable,
      wireGlyphs: wireGlyphs
    };
  }
  /** @type {any} */ (window).TVWebHomeIptvUi = { install: install };
})();
