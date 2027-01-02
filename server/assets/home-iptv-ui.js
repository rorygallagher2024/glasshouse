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
      '  <div id="gWhen"><span id="gClock"></span><span id="gDate"></span></div>' +
      '  <div id="gTimes"></div>' +
      '  <div id="gBody"></div>' +
      '  <div id="gNow"></div>' +
      '  <div id="gInfo" role="dialog" aria-modal="true" aria-labelledby="giTitle" hidden><div id="giMeta"></div><h3 id="giTitle"></h3><p id="giDesc"></p></div>' +
      '</section>' +
      '' +
      '<section id="pinpad">' +
      '  <h3 id="ppTitle">&mdash;</h3>' +
      '  <div id="ppDigits"></div>' +
      '  <div id="ppHint">&mdash;</div>' +
      '</section>' +
      '' +
      '<section id="lmenu">' +
      '  <div id="lmHead"><div class="h"><div id="lmTitle">&mdash;</div><div id="lmSub"></div></div></div>' +
      '  <div id="lmWrap"><div id="lmItems"></div></div>' +
      '  <div id="lmAsk"><input id="lmName" type="text" autocomplete="off" spellcheck="false" maxlength="60" placeholder="' + esc(t('home.tv.listName', 'New list’s name')) + '"></div>' +
      '</section>' +
      '' +
      '<section id="adder"><h2>' + esc(t('home.tv.addTitle', 'Add channels')) + '</h2></section>' +
      '' +
      '<section id="player">' +
      '  <div id="tvsubs"></div><div id="tvsubpics"></div>' +
      '  <div id="radioArt"></div>' +
      '  <div id="pmsg"></div>' +
      '  <div id="digits"></div>' +
      '  <div id="band">' +
      '    <div class="glyph" id="bdGlyph"></div>' +
      '    <div class="txt">' +
      '      <div id="bdHead"><span id="bdNum"></span><span id="bdName">&mdash;</span></div>' +
      '      <div id="bdLine"><span id="bdNow"></span><span id="bdTime"></span></div>' +
      '      <div class="bar"><i id="bdBar"></i><b id="bdDot"><em id="bdDotAt"></em></b></div>' +
      '      <div id="bdNext"></div>' +
      '      <div id="bdDesc"></div>' +
      '      <div id="bdFmt"></div>' +
      '    </div>' +
      '    <div id="bdLive">' + esc(t('home.tv.toLive', 'Back to live')) + '</div>' +
      '  </div>' +
      '  <div id="chlist">' +
      '    <div id="clHead"><div class="h"><div id="clGroup">&mdash;</div><div id="clCount"></div></div><div id="clClock"></div></div>' +
      '    <div id="clWrap"><div id="clItems"></div></div>' +
      '  </div>' +
      '</section>';
    var banner = $('banner');
    while (holder.firstChild) banner.parentNode.insertBefore(holder.firstChild, banner);
    var seekBarEl = $('bdBar') && $('bdBar').parentNode, liveEl = $('bdLive');
    if (seekBarEl && seekBarEl.addEventListener) seekBarEl.addEventListener('mousedown', function (e) { seekDown(e); });
    if (liveEl && liveEl.addEventListener) liveEl.addEventListener('mousedown', function (e) { liveDown(e); });

    // ---------------------------------------------------------------- internet tv

    /*
     * IPTV: channels from the owner's IPTV playlists (lib/iptv). The
     * server gives the row's tiles, now and next, and a play URL at each play;
     * the page plays the stream in the preview's own <video>, so the preview,
     * the player and a channel change all share one connection to the
     * provider, which may allow only one.
     */
    var tvGuide = {}, tvGuideTimer = null, tvGuideRead = false;
    // logo6: judged again since a colour that shows on black is told from dark lettering.
    var LOGO_KEY = 'glasshouse.iptv.logo6.';
    // What logo5 kept, copies of pictures among it.
    function dropLogos(prefix) {
      try {
        Object.keys(window.localStorage).forEach(function (k) { if (k.indexOf(prefix) === 0) window.localStorage.removeItem(k); });
      } catch (e) {}
    }
    dropLogos('glasshouse.iptv.logo5.');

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
    /*
     * A look as drawn: with logos in their own colours chosen, a mark keeps
     * its colours too. A dark one (lettering made for a white page) stays
     * warm white either way, as it would not show on Home's black. A pale one
     * ("mark pale", "plate pale") is dark on a list's white row in focus.
     */
    function ownColours() { return !!(h.layout() && h.layout().tvLogoColours === true); }
    function lookClass(look) { return ownColours() ? look.replace('mark', 'own') : look; }
    /*
     * One found for the TV's own channel (lib/iptv-logos) is a colour picture,
     * redrawn (iptv-logo-copies.js) and kept beside its look: 'one.' for one
     * colour, and 'ink.' for a white tile or row in focus in its own colours,
     * a second picture that the stylesheets show there.
     */
    function isFound(src) { return /[?&]look=found$/.test(src || ''); }
    function copyOf(kind, src) {
      if (!isFound(src) || ownColours() !== (kind === 'ink.')) return null;
      try { return window.localStorage.getItem(LOGO_KEY + kind + src); } catch (e) { return null; }
    }
    function inkHtml(src) {
      var ink = copyOf('ink.', src);
      return ink ? '<img src="' + esc(ink) + '" alt="" class="inked">' : '';
    }
    function keepCopies(img, src, look) {
      var copies = /** @type {any} */ (window).TVWebLogoCopies;
      var one = copies.one(img), ink = copies.ink(img, look === 'lit');
      function keep() {
        if (one) window.localStorage.setItem(LOGO_KEY + 'one.' + src, one);
        if (ink) window.localStorage.setItem(LOGO_KEY + 'ink.' + src, ink);
      }
      try { keep(); } catch (e) {
        // Hundreds of channels fill what a page may keep: the logos start over, as the rest of the page keeps things there too.
        dropLogos(LOGO_KEY);
        try { keep(); } catch (e2) {}
      }
      return !!one;
    }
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
      var src = it.logo;
      if (look === 'lit') {
        try { src = window.localStorage.getItem(LOGO_KEY + 'lit.' + it.logo) || it.logo; } catch (e) {}
      }
      var one = look ? copyOf('one.', it.logo) : null, ink = look ? inkHtml(it.logo) : '';
      if (one) { src = one; look = 'mark'; }
      if (ink) look += ' paired';
      return '<img src="' + esc(src) + '" alt=""' + (named ? ' data-name="' + esc(it.name) + '"' : '') +
        (look === 'lit' ? ' data-was="' + esc(it.logo) + '"' : '') +
        (look ? ' class="' + lookClass(look) + '"' : ' data-judge="1" style="visibility:hidden"') + '>' + ink;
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

    // Black or grey, not colour: what a logo made for a white page writes in.
    function isInk(px, i) {
      var r = px[i], g = px[i + 1], b = px[i + 2];
      return 0.299 * r + 0.587 * g + 0.114 * b < 100 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
    }
    // A colour, not black or grey, that shows on black: at least 3:1 against it.
    function isSeenColour(px, i) {
      function part(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
      var r = px[i], g = px[i + 1], b = px[i + 2];
      return Math.max(r, g, b) - Math.min(r, g, b) >= 60 && 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b) >= 0.1;
    }
    // How much the edges of its black or grey parts meet the see-through background, white and colour.
    function inkEdges(px, w, h) {
      var clear = 0, white = 0, colour = 0;
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var i = (y * w + x) * 4;
          if (px[i + 3] <= 32 || !isInk(px, i)) continue;
          [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
            var nx = x + d[0], ny = y + d[1];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) { clear++; return; }
            var j = (ny * w + nx) * 4;
            if (px[j + 3] <= 32) clear++;
            else if (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2] > 200) white++;
            else if (isSeenColour(px, j)) colour++;
          });
        }
      }
      return { clear: clear, white: white, colour: colour };
    }
    /*
     * Whether its black or grey parts are lettering on nothing, not a box
     * behind white lettering, as BBC News's: their edges meet the
     * see-through background far more than they meet white.
     */
    function inkOnNothing(px, w, h) {
      var edges = inkEdges(px, w, h);
      return edges.clear > 0 && edges.white < edges.clear * 0.2;
    }
    // Coloured lettering on a black backing cut to its shape, as UK Bass Radio's green.
    function colourOnInk(px, w, h) {
      var edges = inkEdges(px, w, h);
      return edges.colour > edges.clear * 0.2;
    }
    // The logo with its black or grey parts in warm white, as a PNG address, or null.
    function litCopy(img) {
      try {
        var w = Math.min(img.naturalWidth, 320), h = Math.max(1, Math.round(w * img.naturalHeight / img.naturalWidth));
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        var g = c.getContext('2d');
        g.drawImage(img, 0, 0, w, h);
        var data = g.getImageData(0, 0, w, h), px = data.data;
        for (var p = 0; p < px.length; p += 4) {
          if (px[p + 3] <= 32 || !isInk(px, p)) continue;
          px[p] = 237; px[p + 1] = 233; px[p + 2] = 225;
        }
        g.putImageData(data, 0, 0);
        return c.toDataURL('image/png');
      } catch (e) { return null; }
    }

    function judgeLogo(img) {
      var look = 'mark', lit = null;
      try {
        var w = 64, h = Math.max(1, Math.round(64 * img.naturalHeight / img.naturalWidth));
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        var g = c.getContext('2d');
        g.drawImage(img, 0, 0, w, h);
        var px = g.getImageData(0, 0, w, h).data, opaque = 0, light = 0, dark = 0, ink = 0, colour = 0, backed = false;
        for (var p = 3; p < px.length; p += 4) {
          if (px[p] <= 32) continue;
          opaque++;
          var lum = 0.299 * px[p - 3] + 0.587 * px[p - 2] + 0.114 * px[p - 1];
          if (lum > 200) light++;
          else if (lum < 140) dark++;
          if (isInk(px, p - 3)) ink++;
          else if (isSeenColour(px, p - 3)) colour++;
        }
        if (opaque / (w * h) > 0.6) look = 'plate';
        /*
         * Light and dark parts both, as Sky Sports' white word in a coloured
         * box: drawn as one flat colour, the word went into the box (#2087),
         * so it keeps its own colours.
         */
        else if (light > opaque * 0.1 && dark > opaque * 0.1) look = 'plate';
        // Mostly dark: warm white even with logos in their own colours.
        // One found (isFound) only where it is black or grey, not a deep red.
        else if ((isFound(img.getAttribute('src')) ? ink : dark) > opaque * 0.6) {
          backed = colour > opaque * 0.1 && ink > opaque * 0.1 && colourOnInk(px, w, h);
          // As one flat colour, the lettering and its backing were one shape: it keeps its own.
          if (backed) look = 'plate';
          // Nearly all of it a colour that shows on black, as BBC One's red, is no dark lettering.
          else if (dark - colour > opaque * 0.25 || ink > opaque * 0.05) look = 'dark';
        }
        // Nothing drawn: a placeholder, shown as the initials.
        else if (opaque / (w * h) < 0.02) look = 'none';
        /*
         * Black or grey lettering beside colour, on nothing, as Sky News's
         * "sky" beside its red box: kept as it is, it went into Home's black,
         * so that lettering is drawn warm white and the colour kept.
         */
        if (look === 'plate' && !backed && opaque / (w * h) < 0.95 && ink > opaque * 0.08 && inkOnNothing(px, w, h)) {
          lit = litCopy(img);
          if (lit) look = 'lit';
        }
        // White lettering with nothing dark in it, and not a whole white picture.
        if ((look === 'mark' || look === 'plate') && light > opaque * 0.6 && dark < opaque * 0.1 && opaque / (w * h) < 0.95) look += ' pale';
      } catch (e) {}
      if (look === 'lit') {
        try { window.localStorage.setItem(LOGO_KEY + 'lit.' + img.getAttribute('src'), lit); } catch (e) { look = 'plate'; }
      }
      if (isFound(img.getAttribute('src')) && look !== 'none') {
        // Its copies do for a pale one. With none for one colour, it keeps its own.
        look = look.replace(' pale', '');
        if (!keepCopies(img, img.getAttribute('src'), look) && look === 'mark') look = 'plate';
      }
      try { window.localStorage.setItem(LOGO_KEY + img.getAttribute('src'), look); } catch (e) {}
      // Every copy of this logo on the page, at once: by its address as judged, as a lit one's changes.
      var judged = img.getAttribute('src');
      var one = copyOf('one.', judged), inked = inkHtml(judged);
      var same = /** @type {NodeListOf<HTMLImageElement>} */ (document.querySelectorAll('.glyph img[data-judge]'));
      for (var i = 0; i < same.length; i++) {
        if (same[i].getAttribute('src') !== judged) continue;
        for (var up = same[i].parentElement; up; up = up.parentElement) {
          if (up.tagName === 'SECTION' && up.getAttribute('data-key')) { rowChanged(up.getAttribute('data-key')); break; }
        }
        if (look === 'none') { /** @type {any} */ (same[i]).onerror(); continue; }
        same[i].className = one ? 'mark' : lookClass(look) + (inked ? ' paired' : '');
        if (inked) same[i].insertAdjacentHTML('afterend', inked);
        if (one) same[i].src = one;
        else if (look === 'lit') { same[i].setAttribute('data-was', judged); same[i].src = lit; }
        same[i].removeAttribute('data-judge');
        same[i].style.visibility = '';
      }
      // The rows' markup changed under them; the next render redraws them.
    }

    // Providers' names as the TV's pages show them (iptv-names.js).
    var names = /** @type {any} */ (window).TVWebIptvNames;
    var tidyName = names.tidyName, tidyGroup = names.tidyGroup, titleCase = names.titleCase, tagText = names.tagText;
    // Where one of the TV's own channels comes from.
    function tunerName(src) {
      return src === 'satellite' ? t('home.tv.fromSatellite', 'Satellite') : src === 'aerial' ? t('home.tv.fromAerial', 'Aerial')
        : src === 'cable' ? t('home.tv.fromCable', 'Cable') : t('home.tv.fromTv', 'Live TV');
    }
    // One of the sources of a channel on several of them (lib/iptv-lineup combineSame).
    function sourceName(s) { return s.tuner ? tunerName(s.tuner) : s.label || t('home.tv.sourceNet', 'Internet'); }
    function sourceRows(it) {
      var now = streaming(it) ? tvStream.item.id : it.id;
      return (it.sources || []).map(function (s) {
        return { act: 'source', source: s, on: s.id === now, label: sourceName(s), sub: s.off ? t('home.tv.unavailable', 'Stream unavailable') : tidyName(s.name).name };
      });
    }
    function sourceNow(it) {
      var now = sourceRows(it).filter(function (r) { return r.on; })[0];
      return now ? now.label : '';
    }

    /*
     * A channel on several sources whose own will not play goes on from
     * another of them. The one the owner chose stays chosen: it is tried
     * again once SOURCE_BAD_MS have passed, or with OK when none plays. What
     * plays then is a copy of the channel with the other source's address
     * (standsFor: the channel), so the guide, the band and the list keep
     * theirs.
     */
    var SOURCE_BAD_MS = 10 * 60000, sourceBad = {};
    function streaming(it) { var s = tvStream.item; return !!s && !!it && (s === it || s.standsFor === it); }
    function badNow(id) { return !!sourceBad[id] && Date.now() - sourceBad[id] < SOURCE_BAD_MS; }
    // The next source to try after the one playing (it), in the player alone.
    function spareFor(it) {
      var ch = it && (it.standsFor || it);
      if (!ch || !ch.sources || !player.open || player.catchup || ch !== playerChannel()) return null;
      return ch.sources.filter(function (s) { return s.id !== it.id && !s.off && !badNow(s.id) && (!s.tuner || playsHere(s)); })[0] || null;
    }
    function standIn(ch, s) {
      var cut = s.id.indexOf(':'), o = {}, k;
      for (k in ch) if (ch.hasOwnProperty(k)) o[k] = ch[k];
      ['tuner', 'lg', 'archive', 'codec', 'bitrate', 'unplayable'].forEach(function (f) { delete o[f]; });
      o.id = s.id;
      o.pl = s.id.slice(0, cut);
      o.key = s.id.slice(cut + 1);
      if (s.tuner) o.tuner = s.tuner;
      o.standsFor = ch;
      return o;
    }
    // The source that plays this channel now: its own, or another while that one is known not to.
    function toPlay(ch) {
      if (!ch.sources || !badNow(ch.id)) return ch;
      var s = spareFor(ch);
      return s ? standIn(ch, s) : ch;
    }
    function sourcesAgain(ch) { (ch.sources || []).forEach(function (s) { delete sourceBad[s.id]; }); }

    // Applied once as the catalogue arrives; the provider's name stays in raw.
    function tidyItem(it) {
      if (it.raw !== undefined) return it;
      // A name the owner gave it stands as written.
      var n = it.renamed ? { name: it.name, tags: [] } : tidyName(it.name);
      it.raw = it.name;
      it.name = n.name;
      it.tags = n.tags;
      it.group = it.tuner ? tunerName(it.tuner) : tidyGroup(it.group);
      return it;
    }

    function tvShows(id) {
      if (tvGuide[id] || !ownShows[id]) return tvGuide[id] || [];
      var now = Date.now(), left = ownShows[id].list.filter(function (p) { return p.end > now; });
      return left.length && left[0].start > now ? [null].concat(left) : left;
    }

    /*
     * What is on one of the TV's own channels, for the player's banner and
     * channel list: read as each is drawn, as the server's now and next has
     * only the favourites', and again once what it has is over.
     */
    var ownShows = {}, ownTimer = null;
    function readOwn(it) {
      var had = ownShows[it.id], now = Date.now();
      var from = it.epg || it;
      if (!from.tuner || tvGuide[it.id] || (had && (had.left || now - had.at < 60000 || tvShows(it.id)[0]))) return;
      var blocks = [tunerBlock(now)], later = tunerBlock(now + 2 * 3600000);
      if (later !== blocks[0]) blocks.push(later);
      var own = ownShows[it.id] = { at: now, left: blocks.length, list: had ? had.list : [] }, got = [];
      blocks.forEach(function (block) {
        getJson('/api/iptv/schedule?pl=' + encodeURIComponent(from.pl) + '&key=' + encodeURIComponent(from.key) + '&day=' + block, function (r) {
          (Object.prototype.toString.call(r) === '[object Array]' ? r : []).forEach(function (p) {
            if (!got.some(function (g) { return g.start === p[0]; })) got.push({ start: p[0], end: p[1], title: String(p[2] || '') });
          });
          if (--own.left) return;
          own.list = got.sort(function (a, b) { return a.start - b.start; });
          // The rows of a list are answered together: drawn once.
          clearTimeout(ownTimer);
          ownTimer = setTimeout(function () {
            if (!player.open) return;
            renderBand();
            if (player.list && !player.pick && !player.pickGroup) renderList();
          }, 30);
        });
      });
    }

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
        tvGuideRead = true;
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

    /*
     * webOS 3's <video> plays a stream that is sound alone in silence, its clock
     * moving and nothing muted, where an <audio> is heard (an OLED65C7P on
     * webOS 3.5, #3233). So there, and on no other webOS, stations play in one.
     */
    var radioAudio = null;
    function audioEl() {
      var d = h.data();
      if (!d || !d.supported || parseInt(d.supported.webos, 10) !== 3) return null;
      if (!radioAudio) radioAudio = document.createElement('audio');
      return radioAudio;
    }
    // What the channel or station plays in.
    function mediaEl() { return tvStream && tvStream.inAudio ? radioAudio : $('pvVideo'); }

    var iptvPlayer = /** @type {any} */ (window).TVWebHomeIptv.create({
      videoEl: mediaEl,
      audioEl: audioEl,
      holdEl: function () { return $('pvHold'); },
      getJson: getJson,
      postJson: postJson,
      isFullOpen: function () { return !!player.open; },
      tvTextFits: function () { return !guide.open; },
      // Start Xtream channels as MPEG-TS: the player does not switch one to HLS by itself.
      tsFirst: function () { var d = h.data(); return !!(d && d.iptvStatus && d.iptvStatus.tsFirst); },
      releaseVideo: releaseVideo,
      wallVideoYield: wallVideoYield,
      checkProtected: checkProtected,
      spare: function (it) { return !!spareFor(it); },
      onReconnect: function () { if (tilePreview.target && tilePreview.target.tv) tilePreview.playing = false; },
      onPauseChange: function () {
        if (player.open && !player.list && !guide.open) showBand();
        if (tvStream.paused) tsPoll();
      },
      onLease: function (r) { if (typeof r.lineupRevision === 'number') loadLineup(r.lineupRevision); },
      showSubs: showSubs,
      pinToken: function () { return pin.token; }
    });

    /*
     * A channel's subtitles over the picture, in the full-screen player only; null hides
     * them. Lines of teletext, or DVB's pictures ({ seq, width, height, images }), each
     * placed where it goes on the screen they were made for.
     */
    var subsShown = '';
    function showSubs(cue) {
      var on = cue && player.open, lines = on && !cue.images ? cue : null;
      var text = lines ? lines.join('\n') : on ? 'picture ' + cue.seq + ' ' + cue.pts : '';
      if (text === subsShown) return;
      subsShown = text;
      var el = $('tvsubs'), pic = $('tvsubpics');
      pic.innerHTML = on && !lines ? cue.images.map(function (i) {
        var of = function (n, all) { return (n / all * 100).toFixed(3) + '%'; };
        return '<img alt="" src="data:image/png;base64,' + i.png + '" style="left:' + of(i.x, cue.width) + ';top:' + of(i.y, cue.height) +
          ';width:' + of(i.w, cue.width) + ';height:' + of(i.h, cue.height) + '">';
      }).join('') : '';
      if (!lines) text = '';
      el.innerHTML = text ? lines.map(function (l) { return '<span>' + esc(l) + '</span>'; }).join('<br>') : '';
      el.className = text ? 'on' : '';
    }
    var tvStream = iptvPlayer.state;
    var playTvStream = iptvPlayer.play;
    var stopTvStream = iptvPlayer.stop;
    var releaseMse = iptvPlayer.releaseMse;
    var lease = iptvPlayer.lease;
    var streamEvent = iptvPlayer.streamEvent;

    function formatText() {
      var v = mediaEl(), out = [];
      if (tvStream.item && tvStream.item.tuner) {
        if (tvStream.size) out.push(t('home.plate.sizeOnly', '{width} × {height}', { width: tvStream.size.w, height: tvStream.size.h }));
        return out;
      }
      if (v.videoWidth && v.videoHeight) out.push(t('home.plate.sizeOnly', '{width} × {height}', { width: v.videoWidth, height: v.videoHeight }));
      else if (tvStream.radio) {
        // A radio station: its sound format and bitrate, where known. How it is
        // carried (HLS or MPEG-TS) says nothing about the sound, so it is left out.
        if (tvStream.codec) out.push(tvStream.codec.toUpperCase());
        if (tvStream.bitrate) out.push(tvStream.bitrate + ' kbps');
        return out;
      }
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
    var player = { open: false, okDown: false, list: false, items: [], idx: 0, bandTimer: null, bandDetails: null, listTimer: null, group: 0, groups: [], lcol: 0,
      digits: '', digitTimer: null, failed: false, askLive: false, askTimer: null, askAction: null,
      // Where Back opens the guide. A fresh entry has no previous guide position.
      fromGuide: null,
      // Opened from a tile of another row than IPTV's: that row, which closing goes back to.
      fromRow: '',
      // pick: the channel list showing the menu, sound tracks, subtitles, the stream's format or sport
      // ('menu', 'audio', 'text', 'format', 'sport', 'recent') rather than channels; pcol: its focus;
      // pickBack: the lists it was opened over, for Left and Back to go back through ('channels' for the channels).
      pick: '', pcol: 0, pickBack: [],
      // catchup: a programme from the archive, { prog, target, timer, tick, resume, presses }; target: where left and right are heading,
      // in seconds; resume: where it stopped; presses: left and right in a row.
      catchup: null,
      // prevId: the channel watched before this one, for Red; lastId: the one last full screen, kept over closes.
      prevId: '', lastId: '',
      // pickGroup: the channel list showing its groups, gcol the one in focus.
      // fromGroups: opened on them, so Back from a group's channels goes back there.
      pickGroup: false, fromGroups: false, gcol: 0,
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
    var tvNoted = 0;
    function noteWatched(it) {
      // The server keeps the last of the TV's own, and answers with what its tile now names and opens.
      if (fromTv(it) && it.id) {
        var asked = ++tvNoted;
        postJson('/api/iptv/watched', { id: it.id }, function (r) {
          if (r && r.ok && asked === tvNoted) h.tvTileChannel(r.channel);
        });
      }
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
    var BAND_MS = 5000, BAND_IDLE_MS = 30000, LIST_IDLE_MS = 30000, DIGIT_MS = 2000, ZAP_DWELL_MS = 600, EXPAND_MS = 280;
    var BAND_DETAIL_MS = 45000;
    var ZAP_RELEASE_MS = 180;
    var zapTimer = null, zapKey = null, zapAt = 0;

    // The row of Home a channel is on: the radio stations have one of their own.
    function rowOf(it) {
      var order = (h.data() || {}).order || {};
      return (order.radio || []).indexOf(it.id) !== -1 ? 'radio' : 'iptv';
    }

    function tvItems() {
      var out = [];
      (h.data().order.iptv || []).concat(h.data().order.radio || []).forEach(function (id) { var it = byId('iptv', id); if (it) out.push(it); });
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
      if (sec) return sec.name || (sec.tuner ? tunerName(sec.tuner) : '') || (sec.kind === 'group' ? tidyGroup(sec.group) : '') || t('home.tv.myChannels', 'My channels');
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
    // Home's channels from those given, in the order arranged for its row.
    function homeOnes(items) {
      var favs = items.filter(function (it) { return it.fav; });
      if (!tvLineup) return favs;
      var row = inList({ ids: tvLineup.favourites }, favs);
      return row.concat(favs.filter(function (it) { return row.indexOf(it) === -1; }));
    }
    function ownListKeys() {
      return tvLineup ? tvLineup.lists.filter(function (l) { return l.ids.length; }).map(function (l) { return 'L' + l.id; }) : [];
    }

    /*
     * The channel last watched, for the Glasshouse IPTV app opened on it
     * (home.html, openAskedGuide). Back from it shows the guide on it, as from
     * a channel picked there: a remote may have no other key for the guide.
     * false where none has been watched or the lineup no longer has it. tvId:
     * for the TV's tile, the channel that opens instead, '' where there is none.
     */
    function openLast(tvId) {
      var onTvOnly = typeof tvId === 'string', it = onTvOnly ? channelOf(tvId) : lastWatched();
      if (!it) return false;
      openPlayer(it);
      // The one before it, from before the app was last closed.
      if (!onTvOnly && !player.prevId && recent.length > 1) player.prevId = recent[1];
      backToGuide();
      return true;
    }
    // Back from the channel playing shows the guide on it, though it was not picked there.
    function backToGuide() { player.fromGuide = { group: '', fromTop: 0, start: 0, archive: 0, fresh: true }; }
    function lastWatched() {
      var items = lineupItems(), i = recent.length ? indexIn(items, recent[0]) : -1;
      return i === -1 ? null : items[i];
    }

    function fromTv(it) { return !!it && (!!it.tuner || (it.sources || []).some(function (s) { return !!s.tuner; })); }
    // The lineup's channel of that id, else null.
    function channelOf(id) {
      var items = lineupItems(), at = id ? indexIn(items, id) : -1;
      return at === -1 ? null : items[at];
    }

    /*
     * Back in the Glasshouse IPTV app as on a television, where that is switched
     * on (layout.iptvBackPrevious): between the last two channels, and from the
     * guide to the channel last watched. Home leaves the app. With no channel
     * to go to, Back does what it does otherwise: the guide goes back to the
     * app or input it was opened over, as on a second press of its button.
     */
    function backPrevious() {
      return h.iptvApp() && !!(h.layout() && h.layout().iptvBackPrevious);
    }
    function hasPrevious() {
      return !!player.prevId && indexIn(player.items, player.prevId) !== -1;
    }
    function guideBack() {
      if (!player.open && backPrevious() && lastWatched()) return guideToLast();
      if (player.open || !(h.guideToOrigin() || h.fadeAppOut())) closeGuide();
    }
    function guideToLast() {
      leaveGuide();
      clearGuideDom();
      stageClass();
      openLast();
    }
    // The previous-channel button in the guide: the channel before the one it is over, or with none open the last watched.
    function guidePrevious() {
      if (player.open) closeGuide();
      else if (lastWatched()) return guideToLast();
      previousChannel();
    }
    // The guide from the player's menu, for a remote with no Guide key once Back no longer shows it.
    function playerToGuide() {
      if (keepBehindGuide()) return togglePlayerGuide();
      if (!player.fromGuide) backToGuide();
      closePlayer(true);
    }

    /*
     * Whether one of the TV's own channels plays here (the switch on the IPTV
     * tab) rather than in LG's Live TV. One that showed no picture here went
     * to LG's, and goes straight there for a while.
     */
    var HANDED_MS = 60 * 60000;
    var handed = {};
    function playsHere(it) {
      var st = h.data() && h.data().iptvStatus;
      return !!(st && st.tunerHere) && !it.lg && !(handed[it.id] && Date.now() - handed[it.id] < HANDED_MS);
    }
    // Channel up and down and the player's list go through what the player can show.
    function inPlayer(x) { return !x.tuner || playsHere(x); }

    /*
     * One of the TV's own channels opens in LG's Live TV, which comes to the
     * front over this page. A channel playing here is closed first, so the
     * two do not share the decoder.
     */
    function openTuner(it, token) {
      if (lockedNow(it) && !token) return askPin('check', function () { openTuner(it, pin.token); });
      if (player.open) closePlayer();
      stopPreview();
      // Where the guide opens next.
      player.lastId = it.id;
      if (h.data()) h.data().onTv = null;
      try { window.localStorage.setItem(LAST_KEY, it.id); } catch (e) {}
      postJson('/api/iptv/play', { id: it.id, lg: true, token: token || pin.token || '' }, function (r) {
        if (!r || !r.ok) return toast(it.name, t('home.tv.tunerRefused', 'LG\u2019s Live TV did not open this channel'), 'bad');
      });
    }

    // prog: a programme from the channel's archive to play, rather than the channel live.
    // fromRow: the row to be back on as the player closes, where that is not IPTV's.
    function openPlayer(it, prog, scope, fromRow) {
      if (!inPlayer(it)) return openTuner(it);
      clearBand();
      player.fromGuide = null;
      player.scope = scope || null;
      player.fromRow = fromRow || '';
      endCatchup();
      if (prog) player.catchup = { prog: prog, target: null, timer: null, tick: null, resume: 0, presses: 0 };
      var adopt = !prog && tilePreview.target && tilePreview.target.tv && tilePreview.target.item.id === it.id && tilePreview.playing && !tilePreview.blank &&
        // An MPEG-TS preview opens again full screen when live TV may pause: from the recording, which can.
        !(h.data() && h.data().iptvStatus && h.data().iptvStatus.timeshiftMode === 'always' && tvStream.format === 'MPEG-TS' && !tvStream.timeshift);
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
      player.items = lineupItems().filter(inPlayer);
      // A favourite whose section has not been read yet plays from the row's list.
      if (indexIn(player.items, it.id) === -1) player.items = tvItems().filter(function (x) { return !x.missing && !x.unplayable; });
      player.idx = Math.max(0, indexIn(player.items, it.id));
      if (player.lastId && player.lastId !== it.id) player.prevId = player.lastId;
      player.open = true;
      if (h.data()) h.data().onTv = null;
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
        iptvPlayer.promote();
        mediaEl().muted = false;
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
      // One of a channel's other sources: the channel.
      for (i = 0; i < list.length; i++) if (list[i].sources && hasSource(list[i], id)) return i;
      return -1;
    }
    function hasSource(it, id) { return (it.sources || []).some(function (s) { return s.id === id; }); }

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
      var cur = playerChannel(), list = lineupItems().filter(inPlayer);
      if (!cur || !list.length) return;
      var at = indexIn(list, cur.id);
      player.gone = at === -1 ? cur.id : '';
      if (at === -1) {
        at = Math.min(player.idx, list.length);
        list.splice(at, 0, cur);
      } else if (list[at].id !== cur.id && cur.sources && !player.catchup) {
        // Another of its sources was chosen: that one plays now, unless it was already standing in.
        var there = streaming(cur) && !player.failed && tvStream.item.id === list[at].id;
        player.items = list;
        player.idx = at;
        if (!there) return startPlayerStream();
        tvStream.item = list[at];
        return renderBand();
      } else {
        // The stream is tied to this object, so it takes the new name and number itself.
        var now = list[at], k;
        // Combined just now with the one shown in its place: what is playing plays on.
        if (now.id !== cur.id) { list[at] = cur; cur.name = now.name; cur.number = now.number; now = cur; }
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
      if (!inPlayer(it)) return openTuner(it);
      // OK after none of its sources played: each is tried again.
      if (player.failed) sourcesAgain(it);
      player.failed = false;
      noteWatched(it);
      var plays = toPlay(it);
      if (plays.tuner) renderPmsg();
      else renderConnecting(it.name);
      evenFirst(it, function () { playTvStream(plays, false, playerState); });
    }

    /*
     * With radio60Hz (lib/evenrate.js), a silent black clip before a station
     * with a drawing behind it, where the TV refreshes at 50 Hz: it moves the
     * TV to 60. The station follows whatever becomes of the clip.
     */
    var EVEN_PLAYED_S = 0.8;
    var EVEN_GIVE_UP_MS = 4000;
    var EVEN_HANDOFF_MS = 400;
    var evenGen = 0;
    function evenFirst(it, play) {
      var gen = ++evenGen, data = h.data(), v = $('pvVideo'), timer = null, done = false;
      if (!it.radio || !data || !data.radio60 || !RADIO_DRAWN[(h.layout() || {}).radioScreen]) return play();
      var current = function () { return gen === evenGen && player.open && playerChannel() === it; };
      var after = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!current()) return;
        releaseVideo(true);
        setTimeout(function () { if (current()) play(); }, EVEN_HANDOFF_MS);
      };
      getJson('/api/home/rate', function (r) {
        if (!current()) return;
        if (!r || !r.low) return play();
        stopTvStream();
        releaseVideo(true);
        timer = setTimeout(after, EVEN_GIVE_UP_MS);
        v.ontimeupdate = function () { if (v.currentTime >= EVEN_PLAYED_S) after(); };
        v.onerror = after;
        v.setAttribute('src', '/assets/sixty.mp4');
        v.load();
        var played = v.play();
        if (played && played.then) played.then(null, function () {});
      });
    }

    /*
     * A radio station plays with a black picture. While neither the band nor
     * the list is open, #radioArt shows a drifting Clock + Now Playing view
     * (or the station logo / name alone) on true #000 black for OLED wear
     * levelling, polling /api/iptv/radiometa for live ICY StreamTitle updates.
     * The wireframe's and the waveform's drawing stays behind the band, the list and the
     * guide, and from one station to the next: only its words come and go.
     */
    var RADIO_ROAM_MS = 300000;
    var RADIO_META_MS = 15000;
    var radioRoamTimer = null, radioRoamPos = null;
    var radioClockTimer = null;
    var RADIO_DRAWN = { wireframe: true, waveform: true };
    // The drawing of those screens (radio-scene.js): its script, asked for once, and the one running.
    var radioScene = null, radioSceneAsked = false;
    var radioMeta = { id: '', artist: '', title: '', raw: '', supported: true, timer: null, seq: 0 };

    function stopRadioRoam() {
      clearTimeout(radioRoamTimer);
      radioRoamTimer = null;
      radioRoamPos = null;
    }
    function stopRadioClock() {
      clearTimeout(radioClockTimer);
      radioClockTimer = null;
    }
    function stopRadioScene() {
      if (radioScene) radioScene.stop();
      radioScene = null;
    }
    // Where the TV cannot draw it, the words stay on black.
    function startRadioScene(canvas) {
      var drawing = /** @type {any} */ (window).RadioScene;
      if (!drawing) {
        if (radioSceneAsked) return;
        radioSceneAsked = true;
        var s = document.createElement('script');
        s.onload = function () {
          var c = $('radioArt').querySelector('.rscene');
          if (c && !radioScene) startRadioScene(c);
        };
        s.onerror = function () { radioSceneAsked = false; };
        s.src = '/assets/radio-scene.js';
        document.head.appendChild(s);
        return;
      }
      radioScene = drawing.start(canvas, {
        look: canvas.getAttribute('data-look'),
        hidden: function () { return document.hidden; },
        // With a list, the guide, Glasshouse Bar or another window over it: fades out and pauses drawing so menus scroll smoothly at full resolution.
        covered: function () { return guide.open || !!player.list || !document.hasFocus(); }
      });
    }
    function stopRadioMeta() {
      clearTimeout(radioMeta.timer);
      radioMeta.timer = null;
      radioMeta.seq++;
    }
    function radioNowLine() {
      var it = playerChannel();
      if (!it || radioMeta.id !== it.id) return '';
      if (radioMeta.artist && radioMeta.title) return radioMeta.artist + ' \u00b7 ' + radioMeta.title;
      return radioMeta.title || radioMeta.raw || '';
    }
    function radioMetaLine() {
      var parts = [];
      if (tvStream.codec) parts.push(tvStream.codec.toUpperCase());
      if (tvStream.bitrate > 0) parts.push(tvStream.bitrate + ' kbps');
      return parts.join(' \u00b7 ');
    }
    function updateRadioClockDom() {
      var box = $('radioArt');
      var el = box && box.querySelector('.rnp-clock');
      if (el) el.textContent = hm(new Date());
      var dt = box && box.querySelector('.rnp-date');
      if (dt) dt.textContent = $('date') ? $('date').textContent : '';
    }
    function scheduleRadioClock() {
      stopRadioClock();
      updateRadioClockDom();
      var now = new Date();
      var wait = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 50;
      radioClockTimer = setTimeout(scheduleRadioClock, wait > 200 ? wait : 1000);
    }
    function updateRadioMetaDom() {
      var box = $('radioArt');
      if (!box || !box.getAttribute('data-for')) return;
      var it = playerChannel();
      var trk = box.querySelector('.rnp-track');
      var stName = box.querySelector('.rnp-name');
      if (trk) {
        if (radioMeta.title) {
          if (stName) stName.style.display = '';
          trk.innerHTML = '<div class="rnp-title">' + esc(radioMeta.title) + '</div>' +
            (radioMeta.artist ? '<div class="rnp-artist">' + esc(radioMeta.artist) + '</div>' : '');
        } else {
          // Promote station name to hero slot when no live track is reported so the layout stays balanced.
          if (stName) stName.style.display = 'none';
          var hero = it ? (it.name || '') : '';
          var sub = it && it.group ? it.group : '';
          trk.innerHTML = (hero ? '<div class="rnp-title">' + esc(hero) + '</div>' : '') +
            (sub ? '<div class="rnp-artist">' + esc(sub) + '</div>' : '');
        }
      }
      var metaEl = box.querySelector('.rnp-meta');
      if (metaEl) metaEl.textContent = radioMetaLine();
      var subEl = box.querySelector('.rsub');
      if (subEl) subEl.textContent = radioNowLine();
    }
    function syncRadioMeta(it, active) {
      if (!active || !it || !it.pl || !it.key) {
        stopRadioMeta();
        if (!it || radioMeta.id !== it.id) {
          radioMeta.id = ''; radioMeta.artist = ''; radioMeta.title = ''; radioMeta.raw = ''; radioMeta.supported = true;
        }
        return;
      }
      if (radioMeta.id !== it.id) {
        stopRadioMeta();
        radioMeta.id = it.id;
        radioMeta.artist = '';
        radioMeta.title = '';
        radioMeta.raw = '';
        radioMeta.supported = true;
      }
      if (!radioMeta.supported || radioMeta.timer) return;
      var mySeq = ++radioMeta.seq;
      var myId = it.id;
      function poll() {
        radioMeta.timer = null;
        if (mySeq !== radioMeta.seq || radioMeta.id !== myId) return;
        var from = streaming(it) ? tvStream.item : it;
        getJson('/api/iptv/radiometa?pl=' + encodeURIComponent(from.pl) + '&key=' + encodeURIComponent(from.key) + '&t=' + Date.now(), function (r) {
          if (mySeq !== radioMeta.seq || radioMeta.id !== myId) return;
          if (!r || r.supported === false) {
            radioMeta.supported = false;
            return;
          }
          var changed = false;
          if (r.bitrate > 0 && !tvStream.bitrate) { tvStream.bitrate = r.bitrate; changed = true; }
          var a = String(r.artist || ''), ti = String(r.title || ''), raw = String(r.raw || '');
          if (a !== radioMeta.artist || ti !== radioMeta.title || raw !== radioMeta.raw) {
            radioMeta.artist = a;
            radioMeta.title = ti;
            radioMeta.raw = raw;
            changed = true;
          }
          if (changed) {
            updateRadioMetaDom();
            if (/\bband\b/.test($('player').className)) renderBand();
          }
          radioMeta.timer = setTimeout(poll, RADIO_META_MS);
        });
      }
      poll();
    }
    function pickRadioSpot(prev, maxX, maxY) {
      var x = 0, y = 0;
      for (var tries = 0; tries < 8; tries++) {
        x = Math.round((Math.random() * 2 - 1) * maxX);
        y = Math.round((Math.random() * 2 - 1) * maxY);
        if (!prev) break;
        var dx = x - prev.x, dy = y - prev.y;
        if (dx * dx + dy * dy >= 300 * 300) break;
      }
      return { x: x, y: y };
    }
    function applyRadioPos(el, pos) {
      var tr = 'translate(' + pos.x + 'px,' + pos.y + 'px)';
      el.style.webkitTransform = tr;
      el.style.transform = tr;
    }
    function startRadioRoam(el, maxX, maxY) {
      stopRadioRoam();
      if (!el) return;
      radioRoamPos = pickRadioSpot(null, maxX, maxY);
      el.style.webkitTransition = 'none';
      el.style.transition = 'none';
      applyRadioPos(el, radioRoamPos);
      // Force layout so the first random start doesn't animate from (0,0), then roam slowly.
      void el.offsetWidth;
      el.style.webkitTransition = '';
      el.style.transition = '';
      function step() {
        radioRoamPos = pickRadioSpot(radioRoamPos, maxX, maxY);
        applyRadioPos(el, radioRoamPos);
        radioRoamTimer = setTimeout(step, RADIO_ROAM_MS);
      }
      radioRoamTimer = setTimeout(step, 50);
    }
    function radioArt() {
      var box = $('radioArt'), it = playerChannel();
      var rawMode = (h.layout() && h.layout().radioScreen) || 'nowPlaying';
      var mode = rawMode === 'glow' ? 'nowPlaying' : rawMode;
      var playingRadio = player.open && !player.catchup && tvStream.radio && tvStream.playing && streaming(it);
      syncRadioMeta(it, playingRadio && mode !== 'black');
      var wire = !!RADIO_DRAWN[mode];
      // Between two stations, and behind the guide, the drawing already there stays.
      var stays = wire && !!box.querySelector('.rscene[data-look="' + mode + '"]') && player.open && !player.catchup && !player.failed && !!it && !!it.radio && (guide.open || !tvStream.playing);
      if (stays && !playingRadio) return;
      var on = mode !== 'black' && playingRadio && (!guide.open || stays);
      if (!on) {
        if (!box.getAttribute('data-for')) return;
        stopRadioScene();
        stopRadioRoam();
        stopRadioClock();
        $('stage').removeAttribute('data-scene');
        box.className = '';
        box.innerHTML = '';
        box.removeAttribute('data-for');
        return;
      }
      var withLogo = mode !== 'text' && hasRadioLogo(it);
      var key = mode + ':' + it.id + (withLogo ? ':' + it.logo : ':' + (it.name || ''));
      if (box.getAttribute('data-for') !== key) {
        var scene = wire ? box.querySelector('.rscene[data-look="' + mode + '"]') : null;
        if (!scene) stopRadioScene();
        stopRadioRoam();
        stopRadioClock();
        box.setAttribute('data-for', key);
        if (mode === 'nowPlaying' || wire) {
          var logoHtml = withLogo ? '<span class="rnp-logo glyph">' + glyphHtml(it) + '</span>' : '';
          if (scene) box.removeChild(box.lastChild);
          else box.innerHTML = wire ? '<canvas class="rscene" data-look="' + mode + '" width="1920" height="1080"></canvas>' : '';
          box.insertAdjacentHTML('beforeend', '<div class="soft rnp' + (wire ? ' low' : '') + '">' +
            '<div class="rnp-time">' +
              '<div class="rnp-clock"></div>' +
              '<div class="rnp-date"></div>' +
            '</div>' +
            '<div class="rnp-rule"></div>' +
            '<div class="rnp-info">' +
              '<div class="rnp-station">' + (wire ? '' : '<span class="rnp-eq"><i></i><i></i><i></i></span>') + logoHtml + '<span class="rnp-name">' + esc(it.name || '') + '</span></div>' +
              '<div class="rnp-track"></div>' +
              '<div class="rnp-meta"></div>' +
            '</div>' +
          '</div>');
          if (withLogo) wireGlyphs(box);
          scheduleRadioClock();
          updateRadioMetaDom();
          if (wire && !scene) startRadioScene(box.firstChild);
          startRadioRoam(box.lastChild, 280, wire ? 50 : 220);
        } else if (withLogo) {
          box.innerHTML = '<div class="soft"><div class="rlogo-wrap glyph">' + glyphHtml(it) + '</div><div class="rsub"></div></div>';
          wireGlyphs(box);
          updateRadioMetaDom();
          startRadioRoam(box.firstChild, 560, 300);
        } else {
          box.innerHTML = '<div class="soft"><div class="rtxt-name">' + esc(it.name || '') + '</div><div class="rsub"></div></div>';
          updateRadioMetaDom();
          startRadioRoam(box.firstChild, 500, 300);
        }
      }
      box.className = wire ? 'on wire' : 'on';
      if (wire) $('stage').setAttribute('data-scene', '');
      else $('stage').removeAttribute('data-scene');
    }

    /*
     * Right over a station: the next radio screen, in the order the dashboard
     * lists them, named as it shows and kept as that setting is. Not Logo only
     * for a station with no logo, which would be Station name twice.
     */
    var RADIO_SCREENS = ['nowPlaying', 'wireframe', 'waveform', 'logo', 'text', 'black'];
    function radioScreenName(mode) {
      return mode === 'wireframe' ? t('home.tv.radioWireframe', 'Wireframe glasshouse')
        : mode === 'waveform' ? t('home.tv.radioWaveform', 'Scrolling waveform')
        : mode === 'logo' ? t('home.tv.radioScreenLogo', 'Logo only')
        : mode === 'text' ? t('home.tv.radioScreenText', 'Station name')
        : mode === 'black' ? t('home.tv.radioScreenBlack', 'Black screen')
        : t('ss.np.title', 'Now playing');
    }
    function onRadio() { return player.open && !player.catchup && tvStream.radio && tvStream.playing && streaming(playerChannel()); }
    function nextRadioScreen() {
      // -1 for one this list does not know, so it starts from the first.
      var at = RADIO_SCREENS.indexOf(h.layout().radioScreen), next = RADIO_SCREENS[(at + 1) % RADIO_SCREENS.length];
      if (next === 'logo' && !hasRadioLogo(playerChannel())) next = 'text';
      navTick();
      h.saveChoice('radioScreen', next);
      radioArt();
      toast(radioScreenName(next), t('home.tv.radioScreen', 'Radio screen'), 'note');
    }

    function playerState(s, why) {
      if (!player.open) return;
      radioArt();
      if (player.catchup) return catchupState(s);
      if (s === 'reconnecting' || s === 'failed' || s === 'stopped') tsCancelSeek();
      if (player.askLive && (tvStream.timeshift || tsRecording()) && (s === 'playing' || s === 'reconnecting')) return renderBand();
      if (s !== 'format') endAskLive();
      if (s === 'playing') { player.failed = false; renderPmsg(); renderBand(); }
      else if (s === 'format') renderBand();
      else if (s === 'reconnecting') renderPmsg(t('home.tv.reconnecting', 'Reconnecting to {name}', { name: tvStream.item ? tvStream.item.name : '' }));
      else if (s === 'nopicture' || s === 'failed' || s === 'stopped') {
        // Another of the channel's sources goes on with it.
        var ch = playerChannel(), was = tvStream.item, spare = spareFor(was);
        if (was && ch.sources) sourceBad[was.id] = Date.now();
        if (spare) {
          renderPmsg(t('home.tv.trying', 'Trying {name}', { name: sourceName(spare) }));
          toast(ch.name, t('home.tv.sourceStands', 'Its source isn\u2019t working. Played from {name} for now', { name: sourceName(spare) }), 'bad');
          return playTvStream(standIn(ch, spare), false, playerState);
        }
        // LG's Live TV says why a TV channel shows nothing, or shows it: an app of the broadcaster's, or its PIN.
        var own = was && was.standsFor ? ch : was;
        if (own && own.tuner) {
          handed[own.id] = Date.now();
          return openTuner(own);
        }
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
        if (player.open && player.failed && streaming(it)) renderPmsg(tvUnplayable(it), '');
        if (guide.open) renderGuide();
      });
    }

    // Said once a channel has taken this long: most start sooner, and the words would only flash up.
    // Never for the TV's own channels: tuning to one takes about as long, and connects to nothing.
    var CONNECTING_AFTER_MS = 3000;
    var connectingTimer = null;
    function renderConnecting(name, detail) {
      renderPmsg();
      connectingTimer = setTimeout(function () {
        renderPmsg(t('home.tv.connecting', 'Connecting to {name}', { name: name }), detail);
      }, CONNECTING_AFTER_MS);
    }

    function renderPmsg(title, detail) {
      var el = $('pmsg');
      clearTimeout(connectingTimer);
      if (!title) { el.className = ''; return; }
      el.innerHTML = '<b>' + esc(title) + '</b>' + (detail ? '<span>' + esc(detail) + '</span>' : '');
      el.className = 'show';
    }

    // Back to Home, the tile in focus. With Live preview on, the picture
    // shrinks back to the preview and goes on playing there.
    function closePlayer(toGuide) {
      if (!player.open) return;
      tsCancelSeek();
      bandLogo = null;
      var it = playerChannel();
      var back = toGuide ? player.fromGuide : null, elsewhere = !!player.fromRow;
      player.fromRow = '';
      if (it) { player.lastId = it.id; try { window.localStorage.setItem(LAST_KEY, it.id); } catch (e) {} }
      player.fromGuide = null;
      player.open = false;
      radioArt();
      player.list = false;
      clearBand();
      clearTimeout(player.listTimer);
      clearTimeout(zapTimer);
      zapKey = null;
      cancelDigitEntry();
      endAskLive();
      renderPmsg();
      $('player').className = '';
      var pv = $('preview');
      // The row takes its new order now, so the tile is found again by id.
      if (it && !elsewhere) {
        var on = rowOf(it), ri = h.layout().rows.indexOf(on);
        if (ri !== -1) {
          state.row = ri;
          var c = indexIn(items(on), it.id);
          if (c !== -1) state.col[on] = c;
        }
      }
      // A paused picture is not left playing on the row.
      // Nor is a programme from the archive: the row's preview is the channel live.
      // From another row, that row's own tile is previewed again.
      var keep = !tsRecording() && !elsewhere && !guide.open && !back && !player.catchup && h.layout().livePreview === true && tvStream.playing && !tvStream.paused && !document.hidden && it &&
        // A station is kept only where it is heard.
        !(it.radio && previewMuted());
      endCatchup();
      if (keep) {
        tvStream.muted = previewMuted();
        mediaEl().muted = tvStream.muted;
        pv.className = 'on';
        tilePreview.target = { key: 'tv' + it.id, row: rowOf(it), col: indexIn(items(rowOf(it)), it.id), item: it, port: 0, tv: true };
        tilePreview.playing = true;
        tilePreview.blank = false;
        tvStream.onState = previewState(tilePreview.gen);
        iptvPlayer.syncTvText();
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

    function clearBand() {
      clearTimeout(player.bandTimer);
      player.bandTimer = null;
      if (!player.bandDetails) return;
      player.bandDetails = null;
      bandText('bdDesc', '');
    }

    // long: the pointer is on the band, which stays as it does while paused.
    function armBandTimer(stay, long) {
      clearTimeout(player.bandTimer);
      var details = player.bandDetails, prog = details && details.prog;
      var idle = long || stay && (player.failed || tvStream.paused || tvStream.seekTarget !== null);
      var delay = prog && prog.desc ? BAND_DETAIL_MS : idle ? BAND_IDLE_MS : BAND_MS;
      var boundary = prog && prog.end - Date.now();
      player.bandTimer = setTimeout(function () {
        // The dot held by the pointer keeps the band.
        if (seekDrag) return armBandTimer(true, true);
        clearBand();
        if (!player.open || player.list) return;
        if (prog && boundary <= delay) showBand(true);
        else if (tvStream.seekTarget !== null) showBand(true);
        else $('player').className = '';
      }, prog ? Math.max(0, Math.min(delay, boundary)) : delay);
    }

    function showBand(stay) {
      if (player.list) return;
      renderBand();
      $('player').className = 'band';
      armBandTimer(stay);
      tsPoll();
    }

    function toggleBand() {
      if (/\bband\b/.test($('player').className)) {
        clearBand();
        $('player').className = '';
      } else showBand(true);
    }

    function canToggleBandDetails() {
      return player.open && !player.list && !player.failed && !player.catchup && !player.askLive && /\bband\b/.test($('player').className);
    }

    // A remote key set to it: the band with the description, and away again.
    function programmeInfo() {
      if (pinpad.open || lmenu.open || finder.open) return;
      if (guide.open) return guideInfo();
      if (!player.open || player.list) return;
      if (player.bandDetails && /\bband\b/.test($('player').className)) return toggleBand();
      showBand(true);
      if (!player.bandDetails && canToggleBandDetails()) toggleBandDetails();
    }

    // In the guide it is the programme in focus, in a window over the rows.
    function guideInfo() {
      guide.fromBack = false;
      if (guideInfoClose()) return;
      var it = guide.list[guide.row], p = it && !guide.tabs && !onRecTab() ? guideFocus(it) : null;
      if (!p) return;
      var day = guideDay(p.start);
      $('giMeta').textContent = it.name + ' \u00b7 ' + (day ? day + ' ' : '') + hm(new Date(p.start)) + '\u2013' + hm(new Date(p.end));
      $('giTitle').textContent = p.title;
      $('giDesc').textContent = p.desc;
      $('gInfo').hidden = false;
      guide.info = true;
    }
    function guideInfoClose() {
      if (!guide.info) return false;
      guide.info = false;
      $('gInfo').hidden = true;
      return true;
    }

    function toggleBandDetails() {
      var it = playerChannel();
      if (!it) return;
      if (player.bandDetails) {
        clearBand();
        return showBand(true);
      }
      var details = player.bandDetails = { id: it.id, prog: tvNow(it.id) };
      armBandTimer(true);
      var from = it.epg || it;
      getJson('/api/iptv/guide?pl=' + encodeURIComponent(from.pl) + '&key=' + encodeURIComponent(from.key), function (r) {
        var now = r && r.now;
        if (player.bandDetails !== details || !canToggleBandDetails() || playerChannel() !== it) return;
        if (!now || !now.desc || now.start > Date.now() || now.end <= Date.now() ||
          (details.prog && now.start !== details.prog.start)) clearBand();
        else details.prog = now;
        showBand(true);
      });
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
        if (img.parentNode !== box) return;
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

    // Stream status and timeshift ticks can refresh the same programme many times.
    // Keep its fitted image and avoid reparsing unchanged markup on older TVs.
    var bandMarkup = {}, bandLogo = null;
    function bandHtml(id, html) {
      if (bandMarkup[id] === html) return;
      $(id).innerHTML = html;
      bandMarkup[id] = html;
    }
    function bandText(id, text) {
      var el = $(id);
      if (el.textContent !== text) el.textContent = text;
    }
    function bandChannel(it, programme) {
      var logo = logosShown() ? it.logo || '' : '', box = $('bdGlyph');
      if (logo !== bandLogo) {
        bandLogo = logo;
        box.innerHTML = logo ? glyphHtml(it) : '';
        if (box.firstChild) {
          wireGlyphs(box);
          fitBandLogo();
        }
      }
      var cls = programme ? '' : 'station';
      if ($('band').className !== cls) $('band').className = cls;
      bandText('bdName', it.name);
      bandText('bdNum', String(it.number || player.idx + 1));
    }

    function renderBand() {
      var it = playerChannel();
      radioArt();
      if (!it) return;
      liveButton();
      if (player.catchup) return renderCatchupBand(it);
      readOwn(it);
      var now = tvNow(it.id), next = tvNext(it.id);
      var expanded = player.bandDetails, prog = expanded && expanded.prog;
      if (expanded && (player.failed || it.id !== expanded.id || (prog && (prog.end <= Date.now() || (now && now.start !== prog.start))))) {
        clearBand();
        armBandTimer(true);
      } else if (prog && prog.desc) {
        now = prog;
        bandText('bdDesc', prog.desc);
      }
      var recording = tsBand(it), target = tvStream.seekTarget, kept = tvStream.kept;
      var behind = recording ? tsBehind() : 0;
      bandChannel(it, !!now || recording);
      bandText('bdNow', now ? now.title : (radioNowLine() || it.group || ''));
      var time = now ? hm(new Date(now.start)) + '\u2013' + hm(new Date(now.end)) : '';
      if (recording) {
        time = target === null && !tvStream.paused && behind > TS_LIVE_S
          ? t('home.tv.behind', '{time} behind live. Back goes to live.', { time: tsMinutes(behind) })
          : t('home.tv.seekTo', '{time} behind live', { time: tsMinutes(behind) });
        if (target !== null) time += ' \u00b7 ' + t('home.tv.seekJump', 'Jump to {time} behind live', { time: tsMinutes(target) });
      }
      bandText('bdTime', time);
      bandHtml('bdNext', next ? '<span class="nx"><b>' + esc(t('home.tv.next', 'Next')) + '</b>' + esc(next.title) + '</span><span class="at">' + esc(hm(new Date(next.start))) + '</span>' : '');
      var pct = recording ? (kept > 0 ? Math.max(0, 1 - (target === null ? behind : target) / kept) * 100 : 0) : now ? pctOf(now) : 0;
      $('bdBar').style.width = Math.round(pct * 10) / 10 + '%';
      $('bdBar').parentNode.style.visibility = (recording ? kept > 0 : now) ? '' : 'hidden';
      // A channel that can go back: a dot where the picture is, which the pointer drags. On the
      // recording the bar is what the stick holds, live at its right; elsewhere the programme.
      var back = null;
      if (recording) seekDot(kept > 0 ? pct : null);
      else {
        back = now && streaming(it) ? rewindBehind() : null;
        var span = back === null ? null : seekSpan();
        // Nowhere to go back to in this programme, or the picture behind what can be reached: no dot.
        var dotAt = span && span.max - span.min >= 0.5 ? (Date.now() - back * 1000 - now.start) / (now.end - now.start) * 100 : null;
        if (dotAt !== null && dotAt < span.min - 1) dotAt = null;
        if (dotAt === null) back = null;
        seekDot(dotAt);
        if (back !== null && (tvStream.paused || back > TS_LIVE_S)) dotTick();
      }
      var fmt = formatText();
      if (it.tags && it.tags.length && !fmt.length) fmt = it.tags;
      // What is playing first, then the keys.
      var details = [];
      if (player.idx + 1) {
        var scope = scopeItems();
        details.push(t('home.tv.position', '{n} of {total}', { n: indexIn(scope, it.id) + 1, total: scope.length }));
      }
      if (fmt.length) details.push(fmt.join('\u2002\u2002'));
      if (streaming(it) && tsText()) details.push(tsText());
      var hints = keyHints(it);
      // Start over is in the menu, which the hints name only for sound and subtitles otherwise.
      if (canStartOver() && hints.indexOf(t('home.tv.keyMenu', 'Hold OK: Menu')) === -1) hints.push(t('home.tv.keyMenu', 'Hold OK: Menu'));
      bandHtml('bdFmt', spans(details.concat(hints)));
    }

    // The position dot at pct of the bar, or none.
    function seekDot(pct) {
      var dot = $('bdDot'), bar = $('bdBar').parentNode;
      if (!dot || !bar) return;
      if (pct === null || !isFinite(pct)) { seekDrag = null; bar.className = 'bar'; return; }
      // Being dragged: where the pointer holds it, with the time it would go to.
      if (seekDrag) pct = seekDrag.pct;
      dot.style.left = Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10 + '%';
      bar.className = seekDrag ? 'bar seek drag' : 'bar seek';
      if (seekDrag) bandText('bdDotAt', seekLabel(pct));
    }
    // Paused or behind live, the dot and the time behind move on with the clock while the band shows.
    function dotTick() {
      clearTimeout(player.dotTimer);
      player.dotTimer = setTimeout(function () {
        player.dotTimer = null;
        if (player.open && /\bband\b/.test($('player').className)) renderBand();
      }, 1000);
    }
    /*
     * The Magic Remote on the band: the dot dragged, or the bar clicked, goes to
     * that moment of the programme, as far as the recording, the archive or the
     * stream's window reaches; Back to live, shown while behind it, goes live.
     * Its OK arrives as a key too, acted on at its release (home.html), and held
     * it would open the menu: the presses on these within SEEK_CLICK_MS are theirs.
     */
    var SEEK_CLICK_MS = 1500, seekDrag = null, seekPressAt = 0;
    function contains(el, target) {
      for (var n = target; n; n = n.parentNode) if (n === el) return true;
      return false;
    }
    function seekPressed() { return !!seekDrag || Date.now() - seekPressAt < SEEK_CLICK_MS; }
    function liveButton() {
      var b = $('bdLive'), it = playerChannel();
      if (!b) return;
      var on = !!player.catchup || !!(it && streaming(it) && tvStream.everPlayed && tsBehindLive());
      b.className = on ? 'on' : '';
    }
    function goLive() {
      endAskLive();
      renderPmsg();
      clearTimeout(tvStream.seekTimer);
      tvStream.seekTimer = null;
      if (player.catchup) return backToLive();
      if (tvStream.timeshift || tsRecording()) { tsCancelSeek(); return tsReopen(0, false); }
      liveAgain();
    }
    /*
     * What the bar spans, in ms, and the part of it the dot can go to, in %:
     * the programme, from where what can go back starts to now.
     */
    function seekSpan() {
      var it = playerChannel(), now = Date.now();
      if (!it) return null;
      if (player.catchup) {
        var p = player.catchup.prog, plen = p.end - p.start;
        return { start: p.start, end: p.end, min: 0, max: p.over ? Math.min(100, (now - p.start) / plen * 100) : 100 };
      }
      // The USB recording: what the stick holds, to live at the bar's right, as the band draws it.
      if (tsBand(it)) return tvStream.kept > 0 ? { start: now - tvStream.kept * 1000, end: now, min: 0, max: 100 } : null;
      var prog = tvNow(it.id);
      if (!prog || rewindBehind() === null) return null;
      var len = prog.end - prog.start, back = 0;
      if (archivePauseOk() || tvStream.livePause) back = (now - prog.start) / 1000;
      else { var w = dvrWindow(); back = w ? w.end - w.start : 0; }
      return { start: prog.start, end: prog.end, min: Math.max(0, (now - back * 1000 - prog.start) / len * 100),
        max: Math.min(100, (now - prog.start) / len * 100) };
    }
    function seekClamp(pct) {
      var s = seekSpan();
      return s ? Math.max(s.min, Math.min(s.max, pct)) : pct;
    }
    function seekLabel(pct) {
      var s = seekSpan();
      if (!s) return '';
      var ms = s.start + pct / 100 * (s.end - s.start);
      return player.catchup ? playClock((ms - s.start) / 1000) : hm(new Date(ms));
    }
    function barPct(e) {
      var r = $('bdBar').parentNode.getBoundingClientRect();
      return r.width > 0 ? Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)) : 0;
    }
    function seekToPct(pct) {
      var s = seekSpan();
      if (!s) return showBand(true);
      var ms = s.start + Math.max(s.min, Math.min(s.max, pct)) / 100 * (s.end - s.start);
      if (player.catchup) {
        var cu = player.catchup, to = (ms - cu.prog.start) / 1000;
        if (cu.prog.over && to >= (Date.now() - cu.prog.start) / 1000 - LIVE_EDGE_S) return backToLive();
        clearTimeout(cu.timer);
        cu.target = null;
        cu.presses = 0;
        to = Math.max(0, Math.min((cu.prog.end - cu.prog.start) / 1000 - 5, to));
        if (player.failed || !tvStream.catchup) startCatchup(to); else iptvPlayer.catchupSeek(to);
        return showBand(true);
      }
      var behind = (Date.now() - ms) / 1000;
      // The recording: skipping to live plays, elsewhere it keeps paused or playing as it was.
      if (tvStream.timeshift || tsRecording()) {
        tsCancelSeek();
        return behind < TS_LIVE_S ? tsReopen(0, false) : tsReopen(tsClamp(behind), tvStream.paused);
      }
      if (behind < TS_LIVE_S) return tsBehindLive() ? goLive() : showBand(true);
      streamEvent('seek-to', {});
      if (archivePauseOk() || tvStream.livePause) {
        clearTimeout(tvStream.seekTimer);
        tvStream.livePause = tvStream.archiveBehind = 0;
        tvStream.paused = false;
        return archiveFrom(ms);
      }
      var w = dvrWindow(), v = mediaEl();
      if (w && v) {
        tvStream.dvr = true;
        try { v.currentTime = Math.max(w.start + 2, Math.min(w.end, w.end - behind)); } catch (e) {}
      }
      showBand(true);
    }
    function seekDown(e) {
      if (e.button !== 0 || h.pointerOff() || !player.open || player.list || player.digits) return;
      if (!/\bseek\b/.test($('bdBar').parentNode.className)) return;
      e.preventDefault();
      e.stopPropagation();
      seekPressAt = Date.now();
      seekDrag = { pct: seekClamp(barPct(e)) };
      document.addEventListener('mousemove', seekMove, true);
      window.addEventListener('mouseup', seekUp, true);
      showBand(true);
    }
    function seekMove(e) {
      if (!seekDrag) return;
      seekDrag.pct = seekClamp(barPct(e));
      seekPressAt = Date.now();
      seekDot(seekDrag.pct);
      armBandTimer(true, true);
    }
    function seekUp() {
      document.removeEventListener('mousemove', seekMove, true);
      window.removeEventListener('mouseup', seekUp, true);
      var d = seekDrag;
      seekDrag = null;
      seekPressAt = Date.now();
      if (d && player.open) seekToPct(d.pct);
    }
    function liveDown(e) {
      if (e.button !== 0 || h.pointerOff() || !player.open || !/\bon\b/.test($('bdLive').className)) return;
      e.preventDefault();
      e.stopPropagation();
      seekPressAt = Date.now();
    }

    /*
     * Seconds the picture is behind live on a channel that can go back (the USB
     * recording, the playlist's own archive, the stream's DVR window), or null.
     */
    function rewindBehind() {
      if (!tvStream.everPlayed || player.failed) return null;
      if (tvStream.timeshift || tsRecording()) return tvStream.seekTarget !== null ? tvStream.seekTarget : tsBehind();
      if (tvStream.livePause) return (Date.now() - tvStream.livePause) / 1000;
      if (archivePauseOk()) return tvStream.archiveBehind || 0;
      // Only with a window the player says it has, and the picture in it: a live stream whose
      // seekable and currentTime are on different timelines would put the dot at the programme's start.
      if (tvStream.dvr || dvrOk()) {
        var w = dvrWindow(), v = mediaEl(), at = v ? v.currentTime : NaN;
        return w && isFinite(at) && at >= w.start - 2 && at <= w.end + 2 ? dvrBehind() : null;
      }
      return null;
    }

    // Minutes and seconds, or hours too, for how long a pause can last and how far behind live.
    function clockText(secs) {
      var s = Math.max(0, Math.round(secs)), m = Math.floor(s / 60), r = s % 60;
      var two = function (n) { return (n < 10 ? '0' : '') + n; };
      // With a unit, as 35:18 alone does not say whether it is minutes or hours.
      return m >= 60 ? Math.floor(m / 60) + ':' + two(m % 60) + ':' + two(r) + ' h' : m + ':' + two(r) + ' min';
    }

    function tsMinutes(secs) {
      var s = Math.max(0, Math.round(secs)), m = Math.floor(s / 60), r = s % 60;
      return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
    }

    function tsBand(it) {
      return streaming(it) && (tvStream.timeshift || tsRecording()) &&
        (tvStream.paused || tvStream.seekTarget !== null || tsBehind() > 0);
    }

    function tsBandVisible() {
      return player.open && !guide.open && !player.catchup && /\bband\b/.test($('player').className) && tsBand(playerChannel());
    }

    function tsText() {
      if (!tvStream.timeshift && !tvStream.pauseJob) {
        // Paused, or going back, through the playlist's own archive, or in the stream's DVR window.
        if (tvStream.livePause) return t('home.tv.paused', 'Paused');
        if (tvStream.archiveBehind > 0) return t('home.tv.seekTo', '{time} behind live', { time: clockText(tvStream.archiveBehind) });
        if (tvStream.dvr) {
          if (tvStream.paused) return t('home.tv.paused', 'Paused');
          var dvrBack = dvrBehind();
          return dvrBack >= TS_LIVE_S ? t('home.tv.behind', '{time} behind live. Back goes to live.', { time: clockText(dvrBack) }) : '';
        }
        return Date.now() - tvStream.noPauseAt < BAND_MS ? t('home.tv.noPause', 'This channel can’t pause now') : '';
      }
      if (tvStream.seekTarget !== null) return tvStream.seekTarget > 0 ? t('home.tv.seekTo', '{time} behind live', { time: clockText(tvStream.seekTarget) }) : t('home.tv.seekLive', 'Live');
      if (tvStream.paused) return tsLeft() === null ? t('home.tv.paused', 'Paused') : t('home.tv.pausedLeft', 'Paused, {time} left', { time: clockText(tsLeft()) });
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
     * which keeps its place while the recording goes on. Left and Right choose
     * a new place before reopening, as a live MPEG-TS stream cannot seek.
     */
    var TS_STEP_S = 10;
    var TS_SCRUB_MS = 100, TS_NO_RELEASE_MS = 8000, TS_REPEAT_IDLE_MS = 1200;
    var tsPress = null, tsRequest = null;
    // Closer to live than this, Back closes the player as ever.
    var TS_LIVE_S = 3;
    var ASK_MS = 10000;
    var TS_END_WINDOW_MS = 5000;
    // How often a pause asks what the buffer holds at most, and redraws the time
    // left, and how close to the end it plays on rather than lose its place.
    var TS_POLL_MS = 1000;
    var TS_PLAY_ON_S = 15;
    function tsPause() {
      if (tvStream.paused) return;
      if (!tvStream.timeshift && !tvStream.pauseJob && tvStream.playing && (archivePauseOk() || dvrOk())) return livePause();
      if (tsRecording()) tvStream.pauseJob.endPromptUntil = 0;
      // Into the server's log either way, as whether the key reaches the page differs by remote; with what
      // the player says it can seek in, for a stream whose own DVR window was not taken (dvrOk).
      var fromLive = !tvStream.timeshift && iptvPlayer.startPause();
      streamEvent(fromLive || (tvStream.timeshift && tvStream.playing) ? 'pause' : 'no-pause', fromLive || tvStream.timeshift ? {} : seekableDetail());
      if (!fromLive && (!tvStream.timeshift || !tvStream.playing)) {
        tvStream.noPauseAt = Date.now();
        return showBand();
      }
      if (fromLive) tvStream.kept = null;
      else {
        try { mediaEl().pause(); } catch (e) {}
        tvStream.paused = true;
        tvStream.pausedAt = Date.now();
      }
      lease(true);
      showBand(true);
      tsPoll();
    }

    function tsPlay() {
      if (!tvStream.paused) return;
      if (tvStream.livePause) return archiveResume();
      if (tvStream.dvr) {
        // The window moved on while paused: from its start, the oldest it still has.
        var w = dvrWindow(), pv = mediaEl();
        if (w && pv && pv.currentTime < w.start) { try { pv.currentTime = w.start + 2; } catch (e) {} }
      }
      if (iptvPlayer.resumePause()) return showBand();
      tvStream.behindMs += Date.now() - tvStream.pausedAt;
      tvStream.paused = false;
      tvStream.capacity = null;
      clearTimeout(tvStream.tsTimer);
      tvStream.tsTimer = null;
      // A seek still opening will start the decoder itself.
      if (tvStream.playing) {
        var played = mediaEl().play();
        if (played && played.then) played.then(null, function () {});
      }
      lease(true);
      showBand();
    }

    // The recording opened again that many seconds behind live, 0 the live point.
    function tsReopen(behind, paused) {
      // Back to live from the playlist's archive pause or the stream's own window.
      if (!tvStream.timeshift && !tsRecording()) return behind ? undefined : liveAgain();
      tsCancelSeek();
      if (tsRecording()) tvStream.pauseJob.endPromptUntil = 0;
      if (tvStream.timeshift || tsRecording()) {
        iptvPlayer.seekRecording(behind, paused);
        showBand(tvStream.paused);
      }
    }

    function tsCanSeek() {
      return (tvStream.pauseJob ? tsRecording() : tvStream.timeshift && tvStream.everPlayed) &&
        !player.failed && streaming(playerChannel());
    }

    function tsCancelSeek() {
      clearTimeout(tvStream.seekTimer);
      tvStream.seekTimer = tvStream.seekTarget = tsPress = null;
    }

    function tsClamp(behind) {
      behind = Math.max(0, Math.round(behind));
      if (tvStream.kept !== null) return Math.min(behind, tvStream.kept);
      // Before the worker reports its length, the relay held at most eight seconds.
      if (tsRecording()) return Math.min(behind, 8 + Math.floor((Date.now() - tvStream.pauseJob.startedAt) / 1000));
      return behind;
    }

    function tsCommit(gen) {
      var to = tvStream.seekTarget;
      tsCancelSeek();
      if (gen !== tvStream.gen || to === null || !player.open || !tsCanSeek()) return;
      if (to === 0 && tsBehind() === 0 && !tvStream.paused) return showBand();
      tsReopen(tsClamp(to), tvStream.paused);
    }

    function tsScrubTarget(press, heldMs) {
      var held = heldMs / 1000;
      var distance = 20 * Math.max(0, Math.min(2, held) - OK_MENU_MS / 1000) +
        60 * Math.max(0, Math.min(5, held) - 2) + 180 * Math.max(0, held - 5);
      tvStream.seekTarget = tsClamp(press.tap + press.dir * distance);
    }

    function tsScrub() {
      var press = tsPress, now = Date.now();
      if (!press || press.gen !== tvStream.gen || !tsCanSeek()) return tsCancelSeek();
      // Repeats only give evidence that the key is still down. With neither a
      // repeat nor a release, a long hold and a tap with lost keyup look alike.
      if (press.repeatAt !== null ? now - press.repeatAt >= TS_REPEAT_IDLE_MS : now - press.at >= TS_NO_RELEASE_MS) {
        if (press.repeatAt === null) tsScrubTarget(press, 0);
        return tsCommit(press.gen);
      }
      tsScrubTarget(press, now - press.at);
      if (tsBandVisible()) renderBand();
      tvStream.seekTimer = setTimeout(tsScrub, TS_SCRUB_MS);
    }

    // Left and Right, and Rewind and Fast Forward on a remote that has them.
    function skipKey(k) { return k === KEY.left || k === KEY.right || k === KEY.rewind || k === KEY.forward; }
    function skipsBack(k) { return k === KEY.left || k === KEY.rewind; }

    function tsSeekDown(key, repeat) {
      var gen = tvStream.gen, now = Date.now();
      if (repeat) {
        if (tsPress && tsPress.gen === gen && tsPress.key === key) tsPress.repeatAt = now;
        return;
      }
      var dir = skipsBack(key) ? 1 : -1;
      var from = tvStream.seekTarget === null ? tsBehind() : tvStream.seekTarget;
      tsPress = { key: key, gen: gen, at: now, repeatAt: null, dir: dir, tap: Math.round(from) + dir * TS_STEP_S };
      tvStream.seekTarget = tsClamp(tsPress.tap);
      showBand(true);
      clearTimeout(tvStream.seekTimer);
      // As for OK, crossing the hold threshold does not depend on repeats.
      tvStream.seekTimer = setTimeout(tsScrub, OK_MENU_MS);
    }

    // Rewind and Fast-forward on a channel that goes back without the stick: its archive or its own DVR window.
    function canRewind() {
      return !tsCanSeek() && !tvStream.pauseJob && (archivePauseOk() || tvStream.dvr || dvrOk()) && tvStream.everPlayed && !player.failed && streaming(playerChannel());
    }
    function liveSeek(delta) { return archivePauseOk() ? archiveStep(delta) : dvrStep(delta); }

    function tsSeekUp(key) {
      var press = tsPress;
      if (!press || press.key !== key || press.gen !== tvStream.gen) return;
      clearTimeout(tvStream.seekTimer);
      tsPress = null;
      var held = Date.now() - press.at;
      tsScrubTarget(press, held);
      if (held >= OK_MENU_MS) return tsCommit(press.gen);
      // As with channel zapping, another tap during the dwell adds to the target.
      tvStream.seekTimer = setTimeout(function () { tsCommit(press.gen); }, ZAP_DWELL_MS);
    }

    function askLive(onConfirm, title, detail) {
      if (player.bandDetails) toggleBandDetails();
      player.askLive = true;
      player.askAction = onConfirm;
      renderPmsg(title, detail);
      clearTimeout(player.askTimer);
      player.askTimer = setTimeout(function () { if (player.askLive) { endAskLive(); renderPmsg(); } }, ASK_MS);
    }

    function askBackToLive() {
      tsCancelSeek();
      askLive(function () {
        tsReopen(0, false);
        if (tsRecording()) tvStream.pauseJob.endPromptUntil = Date.now() + TS_END_WINDOW_MS;
      }, t('home.tv.liveAsk', 'Back to live?'), t('home.tv.liveAskDetail', 'OK goes to live. Back stays here.'));
    }

    function askChangeChannel(onConfirm) {
      askLive(onConfirm, t('home.tv.zapAsk', 'Change channel?'),
        t('home.tv.zapAskDetail', 'The recording of this channel is lost. OK changes. Back stays here.'));
    }

    function endAskLive() {
      player.askLive = false;
      player.askAction = null;
      clearTimeout(player.askTimer);
      player.askTimer = null;
    }

    function tsRecording() { return !!(tvStream.pauseJob && !tvStream.pauseJob.returning); }

    function tsEndRecording() {
      tsCancelSeek();
      iptvPlayer.returnLive();
      showBand();
    }

    function tsBehindLive() {
      if (!tvStream.timeshift && !tsRecording()) return !!tvStream.livePause || tvStream.archiveBehind > 0 || (tvStream.dvr && (tvStream.paused || dvrBehind() > TS_LIVE_S));
      return tvStream.paused || tvStream.seekTarget !== null || tsBehind() > TS_LIVE_S;
    }

    /*
     * Pausing live TV without the USB stick, two ways (else the channel cannot
     * pause, as before):
     * - a channel whose M3U names its own catch-up (lib/iptv-catchup): the
     *   picture pauses, and Play goes on from the provider's archive at that
     *   moment, as Start over does; Rewind goes back from live the same way.
     *   An archive lags live, so it is asked for from at least ARCHIVE_LAG_S back.
     * - a stream with a DVR window of its own (HLS or
     *   DASH whose `seekable` spans DVR_MIN_S or more): pause, Rewind and
     *   Fast-forward stay in it, in the player as it is.
     */
    // Ordinary live HLS keeps a minute or so of segments: a DVR window is more.
    var DVR_MIN_S = 120, ARCHIVE_LAG_S = 30;
    function archivePauseOk() {
      var it = playerChannel();
      return !!(it && it.catchup && it.archive > 0 && !it.radio && !player.catchup && !tvStream.timeshift && streaming(it));
    }
    function dvrWindow() {
      var v = mediaEl(), own = iptvPlayer.dvrRange();
      if (own) return own.end - own.start >= DVR_MIN_S ? own : null;
      try {
        var s = v && v.seekable;
        if (!s || !s.length) return null;
        var from = s.start(s.length - 1), to = s.end(s.length - 1);
        return isFinite(from) && isFinite(to) && to - from >= DVR_MIN_S ? { start: from, end: to } : null;
      } catch (e) { return null; }
    }
    // The <video>'s seekable ranges and duration, for the log: "<ranges>/<start>-<end>/<duration>" in whole seconds.
    function seekableDetail() {
      var v = mediaEl(), out = '0';
      try {
        var s = v && v.seekable;
        if (s && s.length) out = s.length + '/' + Math.round(s.start(s.length - 1)) + '-' + Math.round(s.end(s.length - 1));
        out += '/' + (v && isFinite(v.duration) ? Math.round(v.duration) : String(v && v.duration));
      } catch (e) { out = 'error'; }
      var own = iptvPlayer.dvrRange();
      if (own) out = 'shaka/' + Math.round(own.start) + '-' + Math.round(own.end) + '/' + out;
      var d = h.data();
      return { detail: out.slice(0, 40), engine: tvStream.engine || '', ts: !!(d && d.iptvStatus && d.iptvStatus.timeshift) };
    }
    // Whatever Timeshift is set to: that setting is for the USB recording only.
    function dvrOk() {
      return !tvStream.timeshift && !archivePauseOk() && !player.catchup &&
        tvStream.engine !== 'mse' && streaming(playerChannel()) && !!dvrWindow();
    }
    function dvrBehind() {
      var w = dvrWindow(), v = mediaEl();
      return w && v ? Math.max(0, w.end - v.currentTime) : 0;
    }
    function livePause() {
      var archive = archivePauseOk();
      streamEvent(archive ? 'archive-pause' : 'dvr-pause', {});
      try { mediaEl().pause(); } catch (e) {}
      tvStream.paused = true;
      tvStream.pausedAt = Date.now();
      if (archive) tvStream.livePause = tvStream.pausedAt;
      else tvStream.dvr = true;
      lease(true);
      showBand(true);
    }
    function archiveResume() {
      var at = tvStream.livePause;
      tvStream.livePause = 0;
      tvStream.paused = false;
      archiveFrom(at);
    }
    // The channel from its archive, from that moment: the guide's programme then, or an hour from it where the guide has none.
    function archiveFrom(ms) {
      var it = playerChannel(), from = Math.min(ms, Date.now() - ARCHIVE_LAG_S * 1000);
      /** @type {any} */
      var prog = null;
      tvShows(it.id).forEach(function (s) { if (s && s.start <= from && s.end > from) prog = s; });
      var p = prog ? { start: prog.start, end: prog.end, title: prog.title, over: true } :
        { start: from, end: Math.max(Date.now(), from) + 3600000, title: it.name, over: true };
      stopTvStream();
      endAskLive();
      player.failed = false;
      player.catchup = { prog: p, target: null, timer: null, tick: null, resume: 0, presses: 0 };
      startCatchup(Math.max(0, Math.round((from - p.start) / 1000)));
    }
    // Rewind from live: presses within a moment add up, then the archive opens that far back.
    function archiveStep(delta) {
      if (!(tvStream.archiveBehind > 0) && delta < 0) return showBand();
      tvStream.archiveBehind = Math.max(0, (tvStream.archiveBehind || 0) + delta);
      showBand(true);
      clearTimeout(tvStream.seekTimer);
      var gen = tvStream.gen;
      tvStream.seekTimer = setTimeout(function () {
        tvStream.seekTimer = null;
        if (gen !== tvStream.gen) return;
        var back = tvStream.archiveBehind;
        tvStream.archiveBehind = 0;
        if (back >= TS_LIVE_S) archiveFrom(Date.now() - back * 1000);
        else showBand();
      }, ZAP_DWELL_MS);
    }
    function dvrStep(delta) {
      var w = dvrWindow(), v = mediaEl();
      if (!w || !v) return showBand();
      tvStream.dvr = true;
      try { v.currentTime = Math.max(w.start + 2, Math.min(w.end, v.currentTime - delta)); } catch (e) {}
      showBand(true);
    }
    // Back to live from a pause or a step back that did not open the archive, or from the DVR window.
    function liveAgain() {
      if (tvStream.dvr) {
        var w = dvrWindow(), v = mediaEl();
        if (tvStream.paused) tsPlay();
        if (w && v) { try { v.currentTime = w.end - 1; } catch (e) {} }
        tvStream.dvr = false;
        streamEvent('live', {});
        return showBand();
      }
      tvStream.livePause = tvStream.archiveBehind = 0;
      zapTo(player.idx, true);
    }

    function tsPoll() {
      var it = tvStream.item, gen = tvStream.gen;
      if (!it || tvStream.tsTimer !== null || tsRequest === gen || (!tvStream.paused && !tsBandVisible())) return;
      tsRequest = gen;
      getJson('/api/iptv/timeshift?pl=' + encodeURIComponent(it.pl) + '&key=' + encodeURIComponent(it.key), function (r) {
        if (tsRequest === gen) tsRequest = null;
        if (gen !== tvStream.gen) return;
        tvStream.kept = r && r.ok && typeof r.kept === 'number' ? r.kept : null;
        if (tvStream.seekTarget !== null) tvStream.seekTarget = tsClamp(tvStream.seekTarget);
        tvStream.capacity = r && r.ok && typeof r.capacity === 'number' ? r.capacity : null;
        // The recording is about to reach the pause: play on rather than lose the place.
        if (tvStream.paused && tsLeft() !== null && tsLeft() <= TS_PLAY_ON_S) return tsPlay();
        if (tsBandVisible()) renderBand();
        if (tvStream.paused || tsBandVisible()) tvStream.tsTimer = setTimeout(function () {
          tvStream.tsTimer = null;
          tsPoll();
        }, TS_POLL_MS);
      });
    }

    /*
     * Channel up and down stay in the group the channel was picked from: a
     * section or one of the owner's lists (its key), the favourites ('*'), or
     * those on one of Home's rows ('*iptv', '*radio').
     * A channel reached another way, by its number or the search, is outside
     * it, and they go through the whole lineup again.
     */
    function scopeItems() {
      var key = player.scope, cur = playerChannel(), list = null;
      if (key === '*') list = homeOnes(player.items);
      else if (key === '*iptv' || key === '*radio') list = homeOnes(player.items).filter(function (it) { return !!it.radio === (key === '*radio'); });
      else if (key === RADIO_TAB) list = player.items.filter(function (it) { return !!it.radio; });
      else if (key) list = ownList(key) ? inList(ownList(key), player.items) : player.items.filter(function (it) { return sectionOf(it) === key; });
      if (!list || !cur || indexIn(list, cur.id) === -1) { player.scope = null; return player.items; }
      return list;
    }
    function zapStep(dir, key) {
      if (!player.items.length || !playerChannel()) return;
      var list = scopeItems(), at = indexIn(list, playerChannel().id);
      zapTo(indexIn(player.items, list[(at + dir + list.length) % list.length].id), false, key);
    }

    /*
     * The Magic Remote's wheel: Up and Down in the lists, and otherwise a
     * channel a notch, tuned once it rests. A spin goes on past the notch
     * that asked about leaving the recording, so only a key answers that.
     */
    function playerWheel(d) {
      if (pinpad.open) return;
      if (player.list) return playerKey(d > 0 ? KEY.down : KEY.up);
      if (!player.askLive) zapStep(d > 0 ? -1 : 1, 'wheel');
    }

    function tuneSelectedChannel() {
      zapKey = null;
      zapTimer = null;
      if (!player.open) return;
      if (player.stale) freshenPlayer();
      postJson('/api/home/open', { kind: 'iptv', id: playerChannel().id });
      startPlayerStream();
    }

    // Wait briefly for another tap after release. Remotes without keyup
    // still tune after the last repeat, even if no release ever arrives.
    function playerKeyUp(key) {
      tsSeekUp(key);
      if (digitKeysDown[key]) {
        digitKeyUps[key] = true;
        delete digitKeysDown[key];
      }
      if (zapKey !== key || zapTimer === null) return;
      zapKey = null;
      if (Date.now() - zapAt >= ZAP_DWELL_MS - ZAP_RELEASE_MS) return;
      clearTimeout(zapTimer);
      zapTimer = setTimeout(tuneSelectedChannel, ZAP_RELEASE_MS);
    }

    function zapTo(idx, confirmed, key) {
      if (!player.items.length) return;
      idx = (idx + player.items.length) % player.items.length;
      // The channel already recording plays on; one that failed is tried again.
      if (tsRecording() && idx === player.idx && !player.failed) return;
      // An on-demand recording is lost even at its live point.
      if (!confirmed && idx !== player.idx && (tsRecording() || tsBehindLive())) {
        clearDigits();
        return askChangeChannel(function () { zapTo(idx, true); });
      }
      clearBand();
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
      // Between two of the TV's own channels the picture stays until the next is tuned.
      if (lockedNow(playerChannel()) || !iptvPlayer.holdTuner(playerChannel())) stopTvStream();
      endAskLive();
      renderPmsg();
      showBand();
      if (player.list) { player.lcol = indexIn(groupItems(), playerChannel().id); renderList(); }
      clearTimeout(zapTimer);
      // A selection from a list or a completed channel number is already final.
      if (!key) return tuneSelectedChannel();
      zapKey = key;
      zapAt = Date.now();
      zapTimer = setTimeout(tuneSelectedChannel, ZAP_DWELL_MS);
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

    // groups: open on the list of groups rather than the channels.
    function openList(groups) {
      player.groups = listGroups();
      scopeItems();
      // The group channel up and down go through, where there is one: else the channel's section.
      player.group = Math.max(0, player.groups.indexOf(player.scope && player.scope.charAt(0) !== '*' ? player.scope : sectionOf(playerChannel())));
      player.lcol = Math.max(0, indexIn(groupItems(), playerChannel().id));
      player.list = true;
      player.pickGroup = player.fromGroups = !!groups;
      player.gcol = player.group;
      renderList();
      // The band and the list are not shown together.
      clearBand();
      if ($('player').className !== 'list') $('chlist').style.marginTop = careShift() + 'px';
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

    // Nine channels or groups are drawn, the focus on the fifth. At either end of the section the list stops and the focus moves instead.
    var LIST_ROWS = 9, LIST_MIDDLE = 4;
    // A menu draws eight, the focus on the fourth: the lines between its parts take the room of a ninth.
    var MENU_ROWS = 8, MENU_MIDDLE = 3;

    /*
     * The panel every list and menu here is drawn in: the player's channels on
     * the left, its menu and the guide's on the right, as Glasshouse Settings.
     * rows, each: pic (its picture's HTML), logo (a channel's, in a wider
     * place), num, name, sub, pct (how far on a programme is), value (what it
     * is set to), on (a tick), more (it opens another list), part (a line
     * above it). attr: the attribute with a row's place, for the pointer.
     */
    var PANEL_TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    function panelFrom(at, count) { return Math.max(0, Math.min(at - LIST_MIDDLE, count - LIST_ROWS)); }
    function menuFrom(at, count) { return Math.max(0, Math.min(at - MENU_MIDDLE, count - MENU_ROWS)); }
    /*
     * Puts the rows' HTML in a panel, keeping the rows already there: drawing
     * them all again at each step held up the picture behind them for two or
     * three frames (an OLED65B8SLC).
     */
    function setRows(/** @type {any} */ box, htmls) {
      var had = box.rows && box.rows.length === box.children.length ? box.rows : null, maker = document.createElement('div');
      if (!had) { box.innerHTML = ''; had = []; }
      box.rows = htmls.map(function (html) {
        for (var i = 0; i < had.length; i++) if (had[i].html === html) return had.splice(i, 1)[0];
        maker.innerHTML = html;
        return { html: html, el: maker.removeChild(maker.firstChild) };
      });
      had.forEach(function (r) { box.removeChild(r.el); });
      box.rows.forEach(function (r, n) { if (box.children[n] !== r.el) box.insertBefore(r.el, box.children[n] || null); });
    }
    function drawPanel(items, rows, attr, at, from) {
      var logos = false;
      setRows($(items), rows.map(function (r, n) {
        logos = logos || !!r.logo;
        return '<div class="cl' + (r.logo ? '' : ' pk') + (r.part ? ' part' : '') + (from + n === at ? ' focus' : '') + (r.on ? ' on' : '') + '">' +
          '<div class="glyph">' + r.pic + '</div>' + (r.num ? '<div class="n">' + esc(r.num) + '</div>' : '') +
          '<div class="c"><div class="nm">' + esc(r.name) + '</div>' + (r.sub ? '<div class="pg">' + esc(r.sub) + '</div>' : '') +
          (r.pct === undefined ? '' : '<div class="bar"><i style="width:' + r.pct + '%"></i></div>') + '</div>' +
          (r.value ? '<div class="v">' + esc(r.value) + '</div>' : '') + (r.on ? '<div class="tk">' + PANEL_TICK + '</div>' : '') +
          (r.more ? '<div class="go">\u203a</div>' : '') + '</div>';
      }));
      $(items).rows.forEach(function (r, n) {
        // The channels, the groups and the menus share a panel, each with its own attribute.
        if (r.attr && r.attr !== attr) r.el.removeAttribute(r.attr);
        r.attr = attr;
        r.el.setAttribute(attr, from + n);
      });
      if (!logos) return;
      wireGlyphs($(items));
      // Black lettering drawn white for a dark page: as it came, on the white row.
      var lit = $(items).querySelector('html:not(.on-black) .cl.focus img.lit');
      if (lit) lit.src = lit.getAttribute('data-was');
    }
    // The channels, the groups and the menus alike, in the one panel on the left.
    function drawList(title, sub, rows, attr, at, from) {
      $('clGroup').textContent = title;
      $('clCount').innerHTML = sub;
      $('clClock').textContent = hm(new Date());
      drawPanel('clItems', rows, attr, at, from);
    }
    // Left and right in the channel list, and channel up and down: the next group, round from the last to the first.
    function stepGroup(by) {
      player.group = (player.group + by + player.groups.length) % player.groups.length;
      player.lcol = Math.max(0, indexIn(groupItems(), playerChannel().id));
      navTick();
    }

    /*
     * Groups, from the player's menu: the lineup's sections and the owner's
     * lists, to go to one without paging through them. OK or Right shows that
     * group's channels, where Back comes back here; Left goes back to the menu.
     */
    function renderGroupPick() {
      var from = panelFrom(player.gcol, player.groups.length);
      drawList(t('home.tv.groups', 'Groups'), '', player.groups.slice(from, from + LIST_ROWS).map(function (g, n) {
        var own = ownList(g);
        var count = own ? inList(own, player.items).length : player.items.filter(function (it) { return sectionOf(it) === g; }).length;
        return { pic: groupPicture(g, false), name: sectionName(g), on: from + n === player.group,
          sub: count === 1 ? t('home.tv.oneChannel', '1 channel') : t('home.tv.channels', '{n} channels', { n: count }) };
      }), 'data-lg', player.gcol, from);
    }

    function renderList() {
      if (player.pick) return renderPick();
      if (player.pickGroup) return renderGroupPick();
      var list = groupItems(), on = playerChannel(), more = player.groups.length > 1;
      var count = (more ? '<i>\u2039</i>' : '') +
        esc(list.length === 1 ? t('home.tv.oneChannel', '1 channel') : t('home.tv.channels', '{n} channels', { n: list.length })) + (more ? '<i>\u203a</i>' : '');
      var from = panelFrom(player.lcol, list.length);
      drawList(sectionName(player.groups[player.group]), count, list.slice(from, from + LIST_ROWS).map(function (it) {
        readOwn(it);
        var now = tvNow(it.id);
        return { logo: true, pic: glyphHtml(it), num: it.number || String(indexIn(player.items, it.id) + 1), name: it.name,
          sub: now ? now.title : it.group || '', pct: now ? Math.round(pctOf(now)) : undefined, on: !!on && it.id === on.id };
      }), 'data-l', player.lcol, from);
    }

    var digitKeysDown = {}, digitKeyUps = {};

    function clearDigits() {
      clearTimeout(player.digitTimer);
      player.digits = '';
      $('digits').className = '';
    }

    function cancelDigitEntry() {
      digitKeysDown = {};
      if (player.digits) clearDigits();
    }
    window.addEventListener('blur', cancelDigitEntry);

    // A channel by its number in the lineup, or its place in the row's order before the lineup is read.
    function byNumber(n) {
      for (var i = 0; i < player.items.length; i++) if (+player.items[i].number === n) return i;
      return tvLineup ? -1 : n - 1 < player.items.length ? n - 1 : -1;
    }

    // Numbers as the lineup gives them, entered within 2 s.
    function digit(d, key, repeat) {
      // Some remotes send no keyup. A matching keydown alone can be a second tap.
      var held = repeat || (digitKeyUps[key] && digitKeysDown[key]);
      digitKeysDown[key] = true;
      if (held) return clearDigits();
      player.digits = (player.digits + d).slice(-4);
      var n = +player.digits, it = player.items[byNumber(n)];
      $('digits').innerHTML = esc(player.digits) + '<small>' + esc(it ? it.name : t('home.tv.noNumber', 'No channel {n}', { n: n })) + '</small>';
      $('digits').className = 'show';
      clearTimeout(player.digitTimer);
      player.digitTimer = setTimeout(function () {
        if (!document.hasFocus()) return cancelDigitEntry();
        var target = byNumber(+player.digits);
        clearDigits();
        if (target !== -1 && target !== player.idx) zapTo(target);
      }, DIGIT_MS);
    }

    function playerKey(k, repeat) {
      if (k === KEY.ok && !player.list && seekPressed()) return;
      if (player.catchup && catchupKey(k)) return;
      // A held key neither answers a question nor asks the next one.
      if (repeat && (player.askLive || (k === KEY.back && (tsRecording() || tsBehindLive())))) return;
      if (k === KEY.stop && tsRecording()) {
        endAskLive();
        renderPmsg();
        return tsEndRecording();
      }
      if (player.askLive) {
        // OK does what was asked; Back, or any other key, stays.
        var action = player.askAction;
        endAskLive();
        renderPmsg();
        if (k === KEY.ok) return action();
        return;
      }
      if (k === KEY.back) {
        if (player.bandDetails) return toggleBandDetails();
        if (player.digits) return clearDigits();
        // Back goes back a list, and closes the first one.
        if (player.list && !player.pick && !player.pickGroup && player.fromGroups) { player.pickGroup = true; player.gcol = player.group; listIdle(); return renderList(); }
        if (player.list) return leavePick();
        if (tsBehindLive()) return askBackToLive();
        if (tsRecording() && Date.now() < tvStream.pauseJob.endPromptUntil) {
          return askLive(tsEndRecording, t('home.tv.endRecordingAsk', 'End recording?'),
            t('home.tv.endRecordingAskDetail', 'OK ends the recording. Back keeps recording.'));
        }
        // Back closes the band as it closes the list, and leaves for Home only with neither open.
        if (/\bband\b/.test($('player').className)) return toggleBand();
        if (player.catchup && player.catchup.prog.over) return backToLive();
        if (!player.catchup && backPrevious() && hasPrevious()) return previousChannel();
        if (player.fromGuide && keepBehindGuide() && guideAll().length) return togglePlayerGuide(true);
        return closePlayer(true);
      }
      if (k >= 48 && k <= 57) return digit(k - 48, k, repeat);
      if (k >= 96 && k <= 105) return digit(k - 96, k, repeat);
      if ((k === KEY.chUp || k === KEY.chDown) && player.list && !player.pick && player.groups.length > 1) {
        listIdle();
        player.pickGroup = false;
        stepGroup(k === KEY.chUp ? 1 : -1);
        return renderList();
      }
      if (k === KEY.chUp) return zapStep(1, k);
      if (k === KEY.chDown) return zapStep(-1, k);
      if (k === KEY.info) return showBand(true);
      // Pause on the remote is play too, on a remote with one button for both.
      if (k === KEY.pause) return tvStream.paused ? tsPlay() : tsPause();
      if (k === KEY.play) return tsPlay();
      if ((k === KEY.rewind || k === KEY.forward) && !player.list && !tsCanSeek()) {
        if (canRewind()) return liveSeek(k === KEY.rewind ? TS_STEP_S : -TS_STEP_S);
        streamEvent('no-rewind', seekableDetail());
        tvStream.noPauseAt = Date.now();
        return showBand();
      }
      if (k === KEY.stop) return tsBehindLive() ? askBackToLive() : undefined;
      if (k === KEY.yellow && !tvStream.switchable && canToggleBandDetails()) return toggleBandDetails();
      if (k === KEY.yellow || k === KEY.green || k === KEY.blue) return openPick(k === KEY.yellow ? 'format' : k === KEY.green ? 'audio' : 'text');
      // A remote's own previous-channel button goes back from a list too, once for a press held.
      if (k === KEY.prevChannel) {
        if (repeat) return;
        if (player.list) closeList();
        return previousChannel();
      }
      if (k === KEY.red && !player.list) return previousChannel();
      if (player.list && player.pick) {
        listIdle();
        var picks = pickRows(player.pick), pickWas = player.pcol;
        if (k === KEY.up) player.pcol = Math.max(0, player.pcol - 1);
        else if (k === KEY.down) player.pcol = Math.min(picks.length - 1, player.pcol + 1);
        else if (k === KEY.left) return leavePick();
        else if (k === KEY.ok || (k === KEY.right && picks[player.pcol] && picks[player.pcol].more)) return picks[player.pcol] ? takePick(player.pick, picks[player.pcol]) : closeList();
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
        } else if (k === KEY.left) return leavePick();
        if (player.gcol !== was) navTick();
        return renderList();
      }
      if (player.list) {
        listIdle();
        var list = groupItems(), listAt = player.group + '|' + player.lcol;
        if (k === KEY.up) player.lcol = Math.max(0, player.lcol - 1);
        else if (k === KEY.down) player.lcol = Math.min(list.length - 1, player.lcol + 1);
        else if ((k === KEY.left || k === KEY.right) && player.groups.length > 1) { stepGroup(k === KEY.left ? -1 : 1); return renderList(); }
        else if (k === KEY.left && player.pickBack.length) return leavePick();
        else if (k === KEY.right) { navTick(); return closeList(); }
        else if (k === KEY.ok) {
          var pick = list[player.lcol];
          // The group it was picked in is the one channel up and down now go through.
          player.scope = player.groups[player.group];
          if (pick && pick.id !== playerChannel().id) {
            closeList();
            // Closing it may have taken up a lineup the channel is no longer in.
            var to = indexIn(player.items, pick.id);
            return to === -1 ? toast(t('home.tv.channelGone', 'This channel is no longer in the lineup'), '', 'bad') : zapTo(to);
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
      if (k === KEY.up) return zapStep(1, k);
      if (k === KEY.down) return zapStep(-1, k);
      // In a recording, left and right go back and forward; OK opens the list.
      if (skipKey(k) && tsCanSeek()) return tsSeekDown(k, repeat);
      if (k === KEY.left) { navTick(); return openList(); }
      if (k === KEY.right && !repeat && onRadio()) return nextRadioScreen();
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
      if (i === -1) return toast(t('home.tv.previous', 'Previous channel'), t('home.tv.noPrevious', 'No other channel watched yet'), 'note');
      navTick();
      zapTo(i);
    }

    // A track's name: the stream's label, else its language, else its place.
    function trackName(tr, i) {
      return tr.label || (tr.lang ? tr.lang.toUpperCase() : '') || t('home.tv.trackN', 'Track {n}', { n: i + 1 });
    }

    /*
     * The player's menu and its lists, in the panel on the right, the one
     * playing with a tick: up and down to another, OK to take it, Left or Back
     * to close them. OK held: the menu, with what the channel has (menuRows);
     * Green: the sound tracks, Blue: the subtitles (Off first), Yellow: MPEG-TS
     * or HLS. One opened over the channels or another list takes its place, and
     * Left goes back to it; Right goes on from a row that opens another. Sound and subtitles where the TV's own player lists
     * them, or a tuner's relay read them (lib/home-iptv).
     */
    function openPick(kind, reread) {
      if (!player.open) return;
      if (kind === 'audio' || kind === 'text' || kind === 'format') {
        var mine = streaming(playerChannel());
        var recordingSound = kind === 'audio' && tvStream.timeshift && tvStream.serverAudio;
        if (!mine || (kind !== 'format' && !tvStream.playing && !recordingSound)) return;
        if (kind === 'format' && player.catchup) return;
        if (kind === 'format' && !tvStream.switchable) return toast(t('home.tv.streamTitle', 'Stream'), t('home.tv.oneFormat', 'This channel has one kind of stream here'), 'note');
        var tracks = pickRows(kind);
        if (kind === 'audio' && tracks.length < 2) return toast(t('home.tv.sound', 'Sound'), t('home.tv.oneSound', 'This channel has one sound track here'), 'note');
        // One of the TV's own channels may have got its subtitles, or the language wanted, since it was tuned.
        if (kind === 'text' && tvStream.item.tuner && tvStream.tvTextOn === null && !reread) {
          return iptvPlayer.readTvText(function () {
            iptvPlayer.syncTvText();
            openPick(kind, true);
          });
        }
        if (kind === 'text' && tracks.length < 2) return toast(t('home.tv.subtitles', 'Subtitles'), t('home.tv.noSubtitles', 'This channel has no subtitles here'), 'note');
      }
      // Where Left and Back go back to: the list showing now, the channels, or nothing.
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
      clearBand();
      if ($('player').className !== 'list') $('chlist').style.marginTop = careShift() + 'px';
      $('player').className = 'list';
      listIdle();
    }

    // Left or Back: the list this one was opened over, on the row that opened it, or the picture.
    function leavePick() {
      var back = player.pickBack.pop(), from = player.pick || (player.fromGroups ? 'groups' : 'list');
      navTick();
      if (!back) return closeList();
      if (back === 'channels') {
        player.pick = '';
        return renderList();
      }
      showPick(back);
      pickRows(back).forEach(function (r, i) { if (r.act === from) player.pcol = i; });
      renderList();
    }

    // The channel list, or its groups, from the menu.
    function pickChannels(groups) {
      player.pickBack.push(player.pick);
      player.pick = '';
      openList(groups);
    }

    // The row taken from a list.
    function takePick(kind, row) {
      if (kind === 'menu') {
        if (row.act === 'audio' || row.act === 'text' || row.act === 'format' || row.act === 'sport' || row.act === 'recent' || row.act === 'source') return openPick(row.act);
        if (row.act === 'list' || row.act === 'groups') return pickChannels(row.act === 'groups');
        closeList();
        if (row.act === 'pause') return playerKey(KEY.pause);
        if (row.act === 'prev') return previousChannel();
        if (row.act === 'guide') return playerToGuide();
        if (row.act === 'lg') return openTuner(playerChannel());
        if (row.act === 'restart') return startOver();
        if (row.act === 'live') return backToLive();
        return;
      }
      if (kind === 'recent') {
        closeList();
        var at = indexIn(player.items, row.item.id);
        // Outside the group channel up and down went through, as one reached by its number is.
        if (at !== -1) { player.scope = null; zapTo(at, !tsRecording()); }
        return;
      }
      if (kind === 'sport') {
        var ev = row.ev;
        // One still to come is asked to be told of, and the list stays for another.
        if (ev.start > Date.now() + SPORT_EARLY_MS) return toggleReminder(ev.item, { start: ev.start, end: ev.end, title: ev.title });
        closeList();
        player.scope = null;
        var to = indexIn(player.items, ev.item.id);
        if (to !== -1 && (player.catchup || to !== player.idx)) zapTo(to, !tsRecording());
        return;
      }
      closeList();
      if (kind === 'source') return chooseSource(playerChannel(), row.source);
      if (kind === 'format') { if (!row.on) switchFormat(row.out); return; }
      // Said in a toast where it changes the stream's tracks.
      var done = kind === 'audio' ? iptvPlayer.selectAudio(row.track) : iptvPlayer.selectText(row.track);
      if (done) toast(kind === 'audio' ? t('home.tv.sound', 'Sound') : t('home.tv.subtitles', 'Subtitles'), row.label);
    }

    function pickRows(kind) {
      if (kind === 'menu') return menuRows();
      if (kind === 'source') return sourceRows(playerChannel() || {});
      if (kind === 'sport') {
        return sportTiles().map(function (e) {
          return { ev: e, on: hasReminder(e.item, e), logo: true, item: e.item, sub: e.item.name,
            label: (e.live ? t('home.tv.onNow', 'On now') : hm(new Date(e.start))) + ' · ' + titleCase(e.title) };
        });
      }
      if (kind === 'recent') {
        return recentItems().map(function (it) {
          var now = tvNow(it.id);
          return { logo: true, item: it, label: it.name, num: it.number, sub: now ? now.title : '' };
        });
      }
      if (kind !== 'format') return trackRows(kind);
      return streamOutputs().map(function (o) {
        return { label: outputLabel(o), out: o, on: o === currentOutput() };
      });
    }

    // The sound track or subtitles in use, by name.
    function trackNow(kind) {
      var on = trackRows(kind).filter(function (r) { return r.on; })[0];
      return on ? on.label : '';
    }

    // What OK held offers in the player: only what the channel playing has, with what each is set to.
    function menuRows() {
      var rows = /** @type {any[]} */ ([]), it = playerChannel(), radio = !!(it && it.radio), prev = hasPrevious() ? player.items[indexIn(player.items, player.prevId)] : null;
      if (player.catchup) rows.push({ act: 'pause', label: tvStream.paused ? t('home.tv.menuResume', 'Play on') : t('home.tv.menuPause', 'Pause') });
      if (player.catchup && player.catchup.prog.over) rows.push({ act: 'live', label: t('home.tv.menuLive', 'Back to live') });
      if (canStartOver()) rows.push({ act: 'restart', label: t('home.tv.menuStartOver', 'Start over'), sub: tvNow(it.id).title });
      var top = rows.length;
      if (prev) rows.push({ act: 'prev', label: t('home.tv.previous', 'Previous channel'), sub: prev.name });
      // Previous channel covers the one channel watched before; the list is for more.
      if (recentItems().length > 1) rows.push({ act: 'recent', more: true, label: t('home.tv.menuRecent', 'Recent channels') });
      if (!player.catchup && player.items.length > 1) rows.push({ act: 'list', more: true, label: t('home.tv.menuList', 'Channel list') });
      if (!player.catchup && listGroups().length > 1) rows.push({ act: 'groups', more: true, label: t('home.tv.groups', 'Groups') });
      if (backPrevious()) rows.push({ act: 'guide', more: true, label: t('home.tv.menuGuide', 'TV guide') });
      if (!radio && sportTiles().length) rows.push({ act: 'sport', more: true, label: t('home.sport.menu', 'Sport now') });
      if (top && rows[top]) rows[top].part = true;
      // The channel's own: its tracks once it plays, and what else it can be played from.
      var own = rows.length, had = tvStream.playing && streaming(it) ? iptvPlayer.tracks() : null;
      if (had && had.audio.length > 1) rows.push({ act: 'audio', more: true, label: t('home.tv.sound', 'Sound'), value: trackNow('audio') });
      if (had && had.text.length && !radio) rows.push({ act: 'text', more: true, label: t('home.tv.subtitles', 'Subtitles'), value: trackNow('text') });
      if (!player.catchup && it && it.sources) rows.push({ act: 'source', more: true, label: t('home.tv.source', 'Source'), value: sourceNow(it) });
      if (!player.catchup && tvStream.switchable && streaming(it)) rows.push({ act: 'format', more: true, label: t('home.tv.streamTitle', 'Stream'), value: outputLabel(currentOutput()) });
      // A TV channel in the player has the TV's first sound track, and subtitles only where the TV lists them. LG's app has both.
      if (tvStream.item && tvStream.item.tuner) rows.push({ act: 'lg', label: t('home.tv.menuLg', 'Open in LG\u2019s Live TV'), sub: t('home.tv.menuLgDesc', 'For the red button and LG\u2019s own menus') });
      if (own && rows[own]) rows[own].part = true;
      return rows;
    }

    /*
     * A row's picture: a loudspeaker for sound and a caption box for subtitles
     * (struck through for Off), the logo of a sport event's channel, and a
     * line drawing for each of the menu's other rows.
     */
    var PICK_SPEAKER = '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>';
    var PICK_CAPTIONS = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h4M13 15h4M7 11h10"/>';
    var PICK_MENU = {
      // Two ways in to one.
      source: '<path d="M4 6h5l3 6h8M4 18h5l3-6"/><path d="M17 9l3 3-3 3"/>',
      // A curved arrow back.
      prev: '<path d="M9 13 4 8l5-5"/><path d="M4 8h10a6 6 0 0 1 0 12h-4"/>',
      // A broadcast: a dot with waves either side.
      format: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
      list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
      // Two stacked cards.
      groups: '<rect x="3" y="9" width="18" height="11" rx="2"/><path d="M6 5h12"/>',
      // A grid of programmes.
      guide: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M9 10v9M9 14.5h12"/>',
      pause: '<path d="M9 5v14M15 5v14"/>',
      play: '<path d="M7 5l12 7-12 7z"/>',
      // To the beginning: a bar and an arrowhead pointing at it.
      restart: '<path d="M6 5v14"/><path d="M19 5 9 12l10 7z"/>',
      // Live: a dot in a ring.
      live: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
      // A television.
      lg: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 20h8"/>',
      // A clock face.
      recent: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
      sport: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5l4 2.9-1.5 4.6h-5L8 10.4z"/><path d="M12 3v4.5M16 10.4l4.3-1.4M14.5 15l2.6 3.8M9.5 15l-2.6 3.8M8 10.4 3.7 9"/>'
    };
    function pickIcon(kind, r) {
      if (kind === 'sport' || kind === 'recent') return glyphHtml(r.item);
      var act = kind === 'menu' ? r.act : kind;
      if (act === 'audio') return '<svg viewBox="0 0 24 24" aria-hidden="true">' + PICK_SPEAKER + '</svg>';
      if (act === 'text') return '<svg viewBox="0 0 24 24" aria-hidden="true">' + PICK_CAPTIONS + (r.off ? '<path d="M4 4l16 16"/>' : '') + '</svg>';
      // Pause shows what OK does: play while paused.
      var drawing = PICK_MENU[act === 'pause' && tvStream.paused ? 'play' : act];
      return drawing ? '<svg viewBox="0 0 24 24" aria-hidden="true">' + drawing + '</svg>' : '';
    }

    function renderPick() {
      var kind = player.pick, rows = pickRows(kind), it = playerChannel(), name = it ? it.name : '', now = it ? tvNow(it.id) : null;
      // The menu under the channel's name, with what is on; a list from it under its own, with the channel's.
      var title = kind === 'audio' ? t('home.tv.sound', 'Sound') : kind === 'text' ? t('home.tv.subtitles', 'Subtitles')
        : kind === 'format' ? t('home.tv.streamTitle', 'Stream') : kind === 'source' ? t('home.tv.source', 'Source')
          : kind === 'recent' ? t('home.tv.menuRecent', 'Recent channels') : kind === 'sport' ? ROW_TITLES.sport : name;
      var under = kind !== 'menu' ? name : player.catchup ? player.catchup.prog.title : now ? now.title : '';
      player.pcol = Math.max(0, Math.min(player.pcol, rows.length - 1));
      var from = menuFrom(player.pcol, rows.length);
      drawList(title, esc(under), rows.slice(from, from + MENU_ROWS).map(function (r) {
        return { pic: pickIcon(kind, r), logo: r.logo, num: r.num, name: r.label, sub: r.sub, value: r.value || r.codec || '', on: r.on, more: r.more, part: r.part };
      }), 'data-lp', player.pcol, from);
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
      var l = tvStream.playing && streaming(playerChannel()) ? iptvPlayer.tracks() : null, hints = [];
      if (l && l.audio.length > 1) hints.push(t('home.tv.keySound', 'Green: Sound track'));
      if (it && tvStream.switchable && streaming(it) && tvStream.format) {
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
      renderConnecting(cu.prog.title);
      clearInterval(cu.tick);
      cu.from = offset || 0;
      // The time played, on the band while it shows.
      cu.tick = setInterval(function () {
        if (player.catchup !== cu) return;
        // An M3U archive that plays on into live (lib/iptv-catchup) ends where the programme does.
        if (tvStream.catchup && tvStream.catchup.open && !cu.prog.over && tvStream.playing &&
            iptvPlayer.catchupPosition() >= (cu.prog.end - cu.prog.start) / 1000) {
          stopTvStream();
          return catchupState('ended');
        }
        if (player.open && /\bband\b/.test($('player').className)) renderBand();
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
        /*
         * Started over: the archive has caught up with the channel, which goes on live.
         * An M3U's archive asked for up to now ends there: the next part is asked for
         * from where it stopped while that is still well behind live.
         */
        if (pr.over) {
          var overAt = tvStream.catchup ? iptvPlayer.catchupPosition() : 0, overIt = playerChannel();
          if (overIt && overIt.catchup && overAt - (player.catchup.from || 0) >= ARCHIVE_LAG_S &&
              Date.now() - (pr.start + overAt * 1000) > ARCHIVE_LAG_S * 1000) return startCatchup(overAt);
          return zapTo(player.idx, true);
        }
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
      bandChannel(it, true);
      bandText('bdNow', p.title);
      bandHtml('bdNext', '<b>' + esc(p.rid ? t('home.tv.recorded', 'Recording') : t('home.tv.archive', 'Archive')) + '</b>' +
        (tvStream.paused ? '<b>' + esc(t('home.tv.paused', 'Paused')) + '</b>' : '') +
        '<span class="t">' + esc(playClock(at) + ' / ' + playClock(len)) + '</span>');
      bandText('bdTime', (day ? day + ' ' : '') + hm(new Date(p.start)) + '\u2013' + hm(new Date(p.end)));
      // The bar is what has aired, all of a programme gone by; the dot where the picture is.
      $('bdBar').style.width = (p.over ? Math.round(Math.min(100, Math.max(0, (Date.now() - p.start) / (p.end - p.start) * 100)) * 10) / 10 : 100) + '%';
      $('bdBar').parentNode.style.visibility = '';
      seekDot(at / len * 100);
      var fmt = formatText();
      bandHtml('bdFmt', spans((fmt.length ? [fmt.join('\u2002\u2002')] : []).concat(keyHints(null, t('home.tv.archiveKeys', 'Left and right: 30 s back and on')))));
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
      if (skipKey(k)) {
        cu.presses = (cu.presses || 0) + 1;
        catchupStep((skipsBack(k) ? -1 : 1) * (cu.presses > CU_LONG_AFTER ? CU_STEP_LONG_S : CU_STEP_S));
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
      renderConnecting(it.name, outputLabel(to));
      showBand();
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
      // Over the picture the pointer keeps the band up, to reach its bar and Back to live, but never shows it: the remote
      // always moves a little in the hand. A click on the picture is OK, which does.
      if (!player.list) {
        if (player.open && !player.digits && /\bband\b/.test($('player').className)) armBandTimer(true, contains($('band'), target));
        return;
      }
      if (player.pickGroup) return;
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

    // onFocus: the wheel has just moved the focus, so a click is OK on it wherever the pointer rests.
    function playerClick(target, onFocus) {
      if (player.list && onFocus) return playerKey(KEY.ok);
      if (!player.list && contains($('bdLive'), target) && /\bon\b/.test($('bdLive').className)) { seekPressAt = Date.now(); return goLive(); }
      if (!player.list && (seekPressed() || contains($('bdBar').parentNode, target) && /\bseek\b/.test($('bdBar').parentNode.className))) return;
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
      if (player.list) return within(target, 'chlist') ? undefined : closeList();
      if (player.failed) return startPlayerStream();
      if (canToggleBandDetails()) {
        var band = $('band');
        while (target && target !== band) target = target.parentNode;
        if (target === band) return toggleBandDetails();
      }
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
    var HALF_HOUR = 30 * 60000;
    // Match .gr and .gch (including its gap) in home-iptv.css. Fewer time
    // slots leave room for larger titles without scaling the entire app.
    var guideSizes = {
      standard: { row: 79, channel: 372, span: 5 * HALF_HOUR },
      large: { row: 92, channel: 424, span: 4 * HALF_HOUR },
      extraLarge: { row: 103, channel: 484, span: 3 * HALF_HOUR }
    };
    var guideSize = guideSizes.standard, guideLane = 1696 - guideSize.channel;
    var GUIDE_BACK_MS = 2 * 3600000, GUIDE_AHEAD_MS = 24 * 3600000;
    // byDay[id][day]: a channel's programmes from one day file. days[id@day]:
    // 'loading', 'done', or the time a request failed, to try again a minute on.
    var GUIDE_CACHE_MS = 10 * 60000;
    // fromBack: Back brought it up over the channel, and nothing has been pressed in it since. Moving the pointer doesn't count: it moves with the hand.
    var guide = { open: false, fromBack: false, info: false, okDown: false, tabs: false, groups: [], group: 0, list: [], row: 0, top: 0, at: 0, start: 0, byDay: {}, days: {},
      loadedAt: 0 };

    function guideAll() { return lineupItems(); }
    // A tab's channels: all of them, those on Home, one of the owner's lists, or a section.
    function guideTabList(key) {
      var all = guideAll(), own = ownList(key);
      if (key === '') return all;
      if (key === '*') return homeOnes(all);
      if (key === RADIO_TAB) return all.filter(function (x) { return !!x.radio; });
      if (own) return inList(own, all);
      return all.filter(function (x) { return sectionOf(x) === key; });
    }

    /*
     * The tabs: everything first, then only what narrows it down. Those on
     * Home have one where they are not simply all of it, and a section where
     * it is a group added whole or the owner named it: the channels added one
     * by one are no group anyone chose, and are found under All.
     */
    function guideTabConfigKey(key) { return key === '' ? '~all' : key; }

    function guideTabsOf(all) {
      var groups = [''];
      if (tvLineup && all.some(function (it) { return it.fav; }) && all.some(function (it) { return !it.fav; })) groups.push('*');
      // The radio stations, where they are among TV channels.
      if (all.some(function (it) { return it.radio; }) && all.some(function (it) { return !it.radio; })) groups.push(RADIO_TAB);
      groups = groups.concat(ownListKeys());
      all.forEach(function (it) {
        var key = sectionOf(it), sec = tvLineup && tvLineup.bySection[key];
        if (groups.indexOf(key) === -1 && !(sec && sec.kind !== 'group' && !sec.name)) groups.push(key);
      });
      var lay = h.layout() || {};
      var hidden = lay.guideTabHidden || [];
      // One group holding every channel is All again, whatever other tabs there are.
      var only = all.length ? sectionOf(all[0]) : '', at = only && hidden.indexOf('~all') === -1 ? groups.indexOf(only) : -1;
      if (at !== -1 && all.every(function (it) { return sectionOf(it) === only; })) groups.splice(at, 1);
      // Last: what is recorded, or set to be.
      if (recs.length) groups.push(REC_TAB);
      var natural = groups;
      // Check the order before hiding tabs, since hiding is a separate setting.
      var order = lay.guideTabOrder || [];
      var reordered = false;
      if (order.length) {
        var ordered = [];
        order.forEach(function (tok) {
          var k = tok === '~all' ? '' : tok;
          if (groups.indexOf(k) !== -1 && ordered.indexOf(k) === -1) ordered.push(k);
        });
        groups.forEach(function (k) { if (ordered.indexOf(k) === -1) ordered.push(k); });
        reordered = ordered.some(function (k, i) { return k !== groups[i]; });
        groups = ordered;
      }
      if (hidden.length) {
        var shown = groups.filter(function (k) { return hidden.indexOf(guideTabConfigKey(k)) === -1; });
        if (shown.length) {
          groups = shown;
          natural = natural.filter(function (k) { return hidden.indexOf(guideTabConfigKey(k)) === -1; });
        }
      }
      return { groups: groups, reordered: reordered, natural: natural };
    }

    function guideGroupsOf(all) { return guideTabsOf(all).groups; }

    // The tabs again after the lists changed, staying on the tab and channel in focus where they still are.
    function guideRegroup(recordingsArrived) {
      // Opened before the lineup came, with only Home's channels and no tabs for the lists: opened again with them, unless a key has moved it since.
      if (guide.early && tvLineup) {
        var untouched = guide.early === guidePlace();
        guide.early = '';
        if (untouched && !player.open && guideAll().length) return openGuide(null, true);
      }
      var key = guide.groups[guide.group], it = guide.list[guide.row];
      guide.groups = guideGroupsOf(guideAll());
      // On a fresh opening the recordings reply may add or remove the chosen tab.
      if (recordingsArrived && guide.recordingStart) {
        var start = guide.recordingStart;
        guide.recordingStart = null;
        if (start.place === guidePlace() && (key === REC_TAB) !== (guide.groups.indexOf(REC_TAB) !== -1)) {
          return openGuide(start.fromId, true, start.fromPlayer, true);
        }
      }
      var g = guide.groups.indexOf(key);
      guide.group = g === -1 ? 0 : g;
      guide.list = guideTabList(guide.groups[guide.group]);
      var row = it ? indexIn(guide.list, it.id) : -1;
      guide.row = row === -1 ? Math.min(guide.row, Math.max(0, guide.list.length - 1)) : row;
      renderGuide();
    }

    // Keep the player's stream open behind the guide when the owner turned that
    // on, or has it follow the Appearance tab's Transparency; or always for radio (audio-only, no video decoder or preview conflict).
    function keepBehindGuide() {
      if (!player.open) return false;
      var lay = h.layout();
      if (lay && (lay.guideOverlay === true || lay.guideOverlay === 'appearance' && lay.inputBarTransparent === true && lay.surfaceTone !== 'black')) return true;
      var cur = playerChannel();
      return !!((tvStream && tvStream.radio) || (cur && cur.radio));
    }

    // The player keeps the full-screen video and its lease. Only the
    // controls change while the guide has focus. byBack: Back brings it up, not the Guide button.
    function togglePlayerGuide(byBack) {
      if (guide.open) return closeGuide();
      if (player.askLive || !guideAll().length) return;
      if (player.list) closeList();
      clearDigits();
      clearBand();
      $('player').className = '';
      if (player.fromGuide) guideReturn(player.fromGuide, playerChannel());
      else openGuide(playerChannel().id, false, true);
      guide.fromBack = !!byBack;
      radioArt();
    }

    // The channel the guide opens on: the one LG's Live TV is showing behind it (lib/home channelOnTv), else the one last watched here.
    function onTv() { return (h.data() && h.data().onTv) || ''; }
    function guideStart(all) {
      var id = onTv();
      return id && indexIn(all, id) !== -1 ? id : player.lastId;
    }

    function guideSourceGroup(all, id, groups) {
      if (!tvLineup || !id || id === onTv()) return -1;
      var it = all[indexIn(all, id)];
      if (!it || it.tuner || !it.pl) return -1;
      var section = sectionOf(it), group = section ? groups.indexOf(section) : -1;
      // Several sections can belong to one playlist; the TV's own tuner is a source of its own.
      if (group !== -1 && all.some(function (c) { return c.tuner || (c.pl && c.pl !== it.pl); })) return group;
      return -1;
    }

    function openGuide(fromId, keepRead, fromPlayer, recordingsLoaded) {
      var all = guideAll();
      if (!all.length) return;
      var openingId = fromId;
      var explicitFrom = !!fromId, lastTuner = false, early = !tvLineup && !fromId;
      var freshOpening = fromPlayer || !fromId;
      var playing = !fromId && player.open ? playerChannel() : null;
      // Opened on no channel in particular: on the one being watched.
      if (!fromId) fromId = guideStart(all);
      if (!explicitFrom && fromId) {
        // One of the TV's own channels is found in its own list, which is seldom the first.
        var lastAt = indexIn(all, fromId);
        lastTuner = lastAt !== -1 && !!all[lastAt].tuner;
        explicitFrom = lastTuner || fromId === onTv();
      }
      stopPreview();
      guide.open = true;
      iptvPlayer.syncTvText();
      guide.tabs = false;
      var tabs = guideTabsOf(all);
      guide.groups = tabs.groups;
      var opening = freshOpening ? (h.layout() || {}).guideOpenTab : '';
      var fixedGroup = opening && opening !== '~playing' ? guide.groups.indexOf(opening === '~all' ? '' : opening) : -1;
      var useFirstTab = freshOpening && tabs.reordered && opening !== '~playing' && fixedGroup === -1;
      var stayOnTab = useFirstTab || fixedGroup !== -1;
      var sourceId = playing ? playing.id : fromId;
      var sourceGroup = freshOpening && !stayOnTab && !lastTuner ? guideSourceGroup(all, sourceId, guide.groups) : -1;
      if (fixedGroup !== -1 || sourceGroup !== -1) fromId = sourceId;
      var searchTabs = opening === '~playing' ? tabs.natural : guide.groups;
      var firstGroup = guide.groups.indexOf(searchTabs[0]);
      guide.group = fixedGroup !== -1 ? fixedGroup : sourceGroup !== -1 ? sourceGroup : firstGroup;
      guide.list = guideTabList(guide.groups[guide.group]);
      if (fixedGroup !== -1 && onRecTab()) recFocus = 0;
      var row = fromId ? indexIn(guide.list, fromId) : -1;
      // Among every channel it would be far down, past the playlists': its own list shows its neighbours.
      if (!stayOnTab && lastTuner && searchTabs[0] === '') row = -1;
      if (!stayOnTab && explicitFrom && row === -1) {
        var fallback = guide.groups.indexOf('');
        if (fallback !== -1 && !lastTuner) {
          var allList = guideTabList('');
          var allRow = indexIn(allList, fromId);
          if (allRow !== -1) { guide.group = fallback; guide.list = allList; row = allRow; }
        }
        if (row === -1) {
          for (var gi = 1; gi < searchTabs.length; gi++) {
            var key = searchTabs[gi];
            if (key === REC_TAB || (lastTuner && !key)) continue;
            var gl = guideTabList(key), gr = indexIn(gl, fromId);
            if (gr !== -1) { guide.group = guide.groups.indexOf(key); guide.list = gl; row = gr; break; }
          }
          // Its own list may be hidden from the tabs: every channel then.
          if (row === -1 && lastTuner && fallback !== -1) {
            guide.group = fallback;
            guide.list = guideTabList('');
            row = indexIn(guide.list, fromId);
          }
        }
      }
      guide.row = Math.max(0, row);
      guide.top = 0;
      guide.start = Math.floor(Date.now() / HALF_HOUR) * HALF_HOUR;
      guide.at = Date.now();
      guide.early = early ? guidePlace() : '';
      guide.recordingStart = opening === REC_TAB && !recordingsLoaded ? { place: guidePlace(), fromId: openingId, fromPlayer: fromPlayer } : null;
      // Read afresh each time it opens: the server refreshes the guide meanwhile.
      if (!keepRead) clearGuideCache();
      loadReminders();
      if (!recordingsLoaded) loadRecordings();
      stageClass();
      renderGuide();
      return stayOnTab || sourceGroup !== -1;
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
    // The radio stations' tab: no section's key (an 's' and its hash) nor a group a list would name.
    var RADIO_TAB = '~radio';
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
      if (guide.open) guideRegroup(true);
      // One being recorded grows: its size and state are read again while its tab shows.
      clearTimeout(recTimer);
      if (guide.open && onRecTab() && recs.some(function (r) { return r.state === 'recording' || r.state === 'scheduled'; })) {
        recTimer = setTimeout(function () { if (guide.open && onRecTab()) loadRecordings(); }, 5000);
      }
    }
    // The recording of a programme, made or to be made: by its channel and overlapping hours.
    // One of the TV's own channels that is on the internet too is recorded from there (rec).
    function recordId(it) { return it.rec || it.id; }
    function canRecordIt(it) { return !it.tuner || !!it.rec; }
    function recordingOf(it, p) {
      if (!it || !p) return null;
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i];
        if ((r.id === it.id || r.id === it.rec || hasSource(it, r.id)) && (r.state === 'scheduled' || r.state === 'recording') && r.start < p.end && p.start < r.end) return r;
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
        : { id: recordId(it), start: p.start, end: p.end, title: p.title };
      postJson('/api/iptv/record', body, function (r, status, no) {
        if (!r || !r.ok) return toast(p.title, recordRefusal(no), 'bad');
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
          return toast(p.title, no && no.error === 'series-full' ? t('home.tv.seriesFull', 'There can be {n} series at most', { n: no.max }) : recordRefusal(no), 'bad');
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
          '<div class="gc rcd' + (r.state === 'recording' ? ' live' : r.state === 'failed' ? ' past' : '') + (focus ? ' focus' : '') + '" style="left:0;width:' + (guideLane - 4) + 'px">' +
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
      if (!it) return toast(r.title, t('home.tv.recNoChannel', 'Its channel is no longer in the lineup'), 'bad');
      if (player.open) closePlayer();
      var back = { group: REC_TAB, fromTop: 0, start: guide.start, archive: 0 };
      leaveGuide();
      clearGuideDom();
      stageClass();
      openPlayer(it, { start: r.start, end: r.end, title: r.title, rid: r.rid, part: 1, parts: r.parts || 1,
        url: '/api/iptv/recording?rid=' + encodeURIComponent(r.rid) + '&part=1' });
      player.fromGuide = back;
    }

    function removeRecording(r) {
      postJson('/api/iptv/record', { action: 'remove', rid: r.rid }, function (res) {
        if (!res || !res.ok) return toast(r.title, t('home.tv.saveFailed', 'That didn\u2019t save'), 'bad');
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
            : t('home.tv.saveFailed', 'That didn\u2019t save'), 'bad');
        }
        reminders = {};
        (r.reminders || []).forEach(function (x) { reminders[x.id + '@' + x.start] = true; });
        toast(p.title, on ? t('home.tv.reminderSet', 'Reminder set: the TV asks a minute before {time}', { time: when }) : t('home.tv.reminderOff', 'Reminder taken off'), on ? 'bell' : 'done');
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
      guideInfoClose();
    }

    function leaveGuide() {
      guide.open = guide.fromBack = false;
      iptvPlayer.syncTvText();
      stopLongTitles();
      h.guideGone();
    }

    function closeGuide() {
      if (!guide.open) return;
      leaveGuide();
      clearGuideDom();
      if (player.open) {
        stageClass();
        radioArt();
        if (player.failed || tvStream.paused) showBand(true);
        return;
      }
      stopPreview();
      // A fresh open discards these listings anyway. Drop them now and
      // invalidate replies still in flight. Playback above can reuse them.
      clearGuideCache();
      stageClass();
      render();
      renderNow();
      if (rowEdited) { rowEdited = false; load(null, false, null, h.cataloguesSent()); }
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
    // A radio station's programme can be on for most of a day.
    var RADIO_LOOKBACK_MS = 24 * 3600000;
    // The TV's own channels are read from its listings six hours at a time ('YYYYMMDD-0' to '-3'),
    // each with what is still on at its start, so nothing earlier is asked for.
    function tunerBlock(ms) { return utcDay(ms) + '-' + Math.floor(new Date(ms).getUTCHours() / 6); }
    var tunerListed = false;
    function needSchedule(it) {
      var days = [];
      // On several sources, and the one shown without a guide: another's listings.
      var from = it.epg || it;
      (from.tuner ? [guide.start, guide.start + guideSize.span - 1] : [guide.start - (it.radio ? RADIO_LOOKBACK_MS : GUIDE_LOOKBACK_MS), guide.start, guide.start + guideSize.span]).forEach(function (ms) {
        var d = from.tuner ? tunerBlock(ms) : utcDay(ms);
        if (days.indexOf(d) === -1) days.push(d);
      });
      days.forEach(function (day) {
        var key = it.id + '@' + day, was = guide.days[key];
        if (was === 'loading' || was === 'done' || (typeof was === 'number' && Date.now() - was < 60000)) return;
        guide.days[key] = 'loading';
        var stamp = guide.loadedAt;
        getJson('/api/iptv/schedule?pl=' + encodeURIComponent(from.pl) + '&key=' + encodeURIComponent(from.key) + '&day=' + day, function (r, status) {
          if (stamp !== guide.loadedAt) return;
          if (Object.prototype.toString.call(r) !== '[object Array]') {
            // No file for that day is an answer; anything else is tried again.
            guide.days[key] = status === 404 ? 'done' : Date.now();
            return scheduleReady(it);
          }
          // The TV has listings only once it has been on a channel: none yet is asked again.
          guide.days[key] = from.tuner && !r.length ? Date.now() : 'done';
          if (from.tuner && r.length) tunerListed = true;
          var list = [];
          r.forEach(function (p) {
            if (!p || typeof p[0] !== 'number' || typeof p[1] !== 'number') return;
            var title = String(p[2] || ''), split = p[4];
            list.push({ start: p[0], end: p[1], title: title, guideTitle: split ? title.slice(0, split) : title,
              sub: split ? title.slice(split + 2) : '', desc: String(p[3] || '') });
          });
          (guide.byDay[it.id] = guide.byDay[it.id] || {})[day] = list;
          scheduleReady(it);
        });
      });
    }

    // A channel's programmes in the hours shown, from every day file it has, each once.
    function guideProgs(it) {
      var end = guide.start + guideSize.span, days = guide.byDay[it.id] || {}, seen = {}, out = [];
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

    // Hours no programme is given for get a cell of their own in a row that has
    // others, so that the channel can be played from there too. Shorter ones
    // have no room for the words.
    var GUIDE_GAP_MS = 15 * 60000;
    function guideRowCells(it) {
      var progs = guideProgs(it), at = guide.start, out = [];
      if (!progs.length) return out;
      function gapTo(end) {
        if (end - at >= GUIDE_GAP_MS) out.push({ start: at, end: end, gap: true });
      }
      progs.forEach(function (p) {
        gapTo(p.start);
        out.push(p);
        at = Math.max(at, p.end);
      });
      gapTo(guide.start + guideSize.span);
      return out;
    }

    // The cell in focus on a row: the one at the time in focus, else the nearest.
    function guideFocusCell(it, cells) {
      var list = cells || guideRowCells(it), best = null;
      for (var i = 0; i < list.length; i++) {
        if (list[i].start <= guide.at && guide.at < list[i].end) return list[i];
        if (!best || Math.abs(list[i].start - guide.at) < Math.abs(best.start - guide.at)) best = list[i];
      }
      return best;
    }
    // The programme in focus, if a programme is.
    function guideFocus(it) {
      var cell = guideFocusCell(it);
      return cell && !cell.gap ? cell : null;
    }

    /*
     * A tab none of whose channels has anything to put against the hours, such
     * as radio stations without a guide or a provider's pay-per-view events, is
     * a plain list of its channels rather than rows of empty cells.
     */
    function guideIsPlainList() {
      return !onRecTab() && guide.list.length > 0 && guide.list.every(function (it) { return !hasListings(it) && (!!it.radio || (!it.tuner && tvGuideRead)); });
    }
    function hasListings(it) {
      var days = guide.byDay[it.id];
      for (var d in days) if (days.hasOwnProperty(d) && days[d].length) return true;
      return tvShows(it.id).length > 0;
    }
    function guideTabName(key) {
      return key === '' ? t('home.tv.guideAll', 'All') : key === '*' ? t('tv.iptv.onHome', 'On Home') : key === RADIO_TAB ? t('home.tvm.bandRadio', 'Radio') : key === REC_TAB ? t('home.tv.recordings', 'Recordings') : sectionName(key);
    }

    function renderGuideRows(body, visible, now, k) {
      var tabs = $('gTabs');
      tabs.className = guide.tabs ? 'focus' : '';
      tabs.innerHTML = guide.groups.map(function (g, i) {
        return '<span data-gt="' + i + '"' + (i === guide.group ? ' class="on"' : '') + '>' + esc(guideTabName(g)) + '</span>';
      }).join('');
      // A lineup of many sections runs past the edge: the chosen tab is kept in view.
      var onTab = tabs.children[guide.group];
      if (onTab && onTab.offsetLeft + onTab.offsetWidth > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = onTab.offsetLeft + onTab.offsetWidth - tabs.clientWidth;
      else if (onTab && onTab.offsetLeft < tabs.scrollLeft) tabs.scrollLeft = onTab.offsetLeft;
      var times = '';
      for (var t0 = guide.start; t0 < guide.start + guideSize.span; t0 += HALF_HOUR) {
        // Another day than today is named, at the start of the hours shown and at midnight.
        var day = t0 === guide.start || new Date(t0).getHours() + new Date(t0).getMinutes() === 0 ? guideDay(t0) : '';
        times += '<span style="left:' + Math.round((t0 - guide.start) * k) + 'px">' + esc((day ? day + ' ' : '') + hm(new Date(t0))) + '</span>';
      }
      var plain = guideIsPlainList(), layout = h.layout() || {};
      // Over a station there is no picture to see through to, unless its drawing is behind.
      var on = player.open ? playerChannel() : null, heard = !!on && !!on.radio && !$('stage').hasAttribute('data-scene');
      $('guide').className = (plain ? 'plain ' : '') + (heard ? 'heard ' : '') + (layout.tileHighlight ? 'custom-fill' : layout.surfaceTone === 'black' ? '' : 'light-fill');
      if (onRecTab()) { renderRecordings(); return false; }
      $('gTimes').innerHTML = plain ? '' : times;
      if (guide.row < guide.top) guide.top = guide.row;
      if (guide.row >= guide.top + visible) guide.top = guide.row - visible + 1;
      guidePlain = plain;
      guideFrom = guide.list.some(function (it) { return !!it.tuner; }) && guide.list.some(function (it) { return !it.tuner; });
      guideMixed = plain && guide.list.some(function (it) { return it.group !== guide.list[0].group; });
      var html = '';
      for (var r = guide.top; r < Math.min(guide.list.length, guide.top + visible); r++) {
        html += guideRowHtml(r, now, k, r === guide.row && !guide.tabs);
      }
      body.innerHTML = html;
      wireGlyphs(body);
      return true;
    }

    // guideFrom: the list has both the TV's own channels and a playlist's, so each row says which it is.
    var guidePlain = false, guideMixed = false, guideFrom = false;
    function dayLoading(it, ms) {
      return guide.days[it.id + '@' + ((it.epg || it).tuner ? tunerBlock(ms) : utcDay(ms))] === 'loading';
    }

    function guideCells(it, focusRow, now, k) {
      var cells = '';
      var list = guideRowCells(it), focus = focusRow ? guideFocusCell(it, list) : null;
      list.forEach(function (p) {
        var left = Math.max(0, (p.start - guide.start) * k), right = Math.min(guideLane, (p.end - guide.start) * k);
        var cls = 'gc' + (p.gap ? ' none' + (p.end <= now ? ' past' : '') : p.end <= now ? ' past' + (inArchive(it, p) ? ' arch' : '') : p.start <= now ? ' live' : hasReminder(it, p) ? ' rem' : '') +
          (!p.gap && recordingOf(it, p) ? ' recm' : '') + (p === focus ? ' focus' : '');
        var width = Math.max(8, Math.round(right - left) - 4), fill = '';
        if (!p.gap && p.start <= now && now < p.end) {
          // Measure from the visible edge so clipped programmes line up with the clock too.
          var elapsed = Math.round((now - guide.start) * k) - Math.round(left);
          fill = '<span class="elapsed" style="width:' + Math.max(0, Math.min(width, elapsed)) + 'px"></span>';
        }
        cells += '<div class="' + cls + '" data-s="' + p.start + '" style="left:' + Math.round(left) + 'px;width:' + width + 'px">' + fill +
          (p.gap ? '<b>' + esc(dayLoading(it, p.start) ? '\u2026' : t('home.tv.noListings', 'No listings')) + '</b>'
            : '<b>' + esc(p.guideTitle || p.title) + '</b><i>' + esc(hm(new Date(p.start)) + ' \u2013 ' + hm(new Date(p.end))) + '</i>') + '</div>';
      });
      if (!list.length) {
        cells = '<div class="gc none' + (focusRow ? ' focus' : '') + '" style="left:0;width:' + (guideLane - 4) + 'px"><b>' +
          esc(dayLoading(it, guide.start) ? '\u2026' : it.tuner && !tunerListed ? t('home.tv.tunerNoListings', 'Listings arrive once the TV has been on a TV channel for a minute') : t('home.tv.noListings', 'No listings')) + '</b></div>';
      }
      return cells;
    }

    function guideRowHtml(r, now, k, focusRow) {
      var it = guide.list[r];
      if (!guidePlain) needSchedule(it);
      var cells = guidePlain ? '' : guideCells(it, focusRow, now, k);
      var from = guideMixed && it.group ? '<span class="rgrp">' + esc(it.group) + '</span>' : '';
      // The quality tells two copies of a channel apart, whose names are the same once tidied.
      var under = (it.number ? '<em>' + esc(it.number) + '</em>' : '') + (!guidePlain && guideFrom && it.group ? '<em>' + esc(it.group) + '</em>' : '') + esc(tagText(it.tags)) + (it.locked ? '<em class="lk">PIN</em>' : '');
      return '<div class="gr' + (focusRow ? ' focus' : '') + '" data-g="' + r + '"><div class="gch"><span class="glyph">' + glyphHtml(it) + '</span>' +
        '<span class="gtx"><span class="gnm">' + esc(it.name) + '</span><span class="gsub">' + under + '</span></span>' + from + '</div><div class="lane">' + cells + '</div></div>';
    }

    // A schedule can arrive after the channel has scrolled away. Keep its
    // cached data, but only repaint a lane still on screen.
    function scheduleReady(it) {
      if (!guide.open || onRecTab()) return;
      if (guidePlain) {
        if (!guideIsPlainList()) renderGuide();
        return;
      }
      var rows = $('gBody').children;
      for (var i = 0; i < rows.length; i++) {
        var r = guide.top + i;
        if (!guide.list[r] || guide.list[r].id !== it.id) continue;
        var focus = r === guide.row && !guide.tabs;
        rows[i].querySelector('.lane').innerHTML = guideCells(guide.list[r], focus, Date.now(), guideLane / guideSize.span);
        if (focus) { renderNow(); armLongTitles(); }
      }
    }

    // At either edge only one channel changes. Leave the other rows and
    // their decoded logos in place, even while the new schedule loads.
    function updateGuideHighlight(body, visible, now, k) {
      if (guide.tabs || onRecTab() || body.children.length !== Math.min(guide.list.length - guide.top, visible)) return false;
      var previous = body.querySelector('.gr.focus');
      if (!previous) return false;
      var offset = guide.row - guide.top;
      if (offset === -1 || offset === visible) {
        if (visible < 2 || body.children.length !== visible) return false;
        var up = offset === -1;
        body.removeChild(body.children[up ? visible - 1 : 0]);
        guide.top += up ? -1 : 1;
        offset = up ? 0 : visible - 1;
        body.insertAdjacentHTML(up ? 'afterbegin' : 'beforeend', guideRowHtml(guide.row, now, k, false));
        wireGlyphs(body.children[offset]);
      }
      var row = offset >= 0 && offset < visible ? body.children[offset] : null;
      if (!row || +row.getAttribute('data-g') !== guide.row) return false;
      if (guidePlain) {
        previous.classList.remove('focus');
        row.classList.add('focus');
        return true;
      }
      var inFocus = guideFocusCell(guide.list[guide.row]);
      var cell = inFocus ? row.querySelector('.gc[data-s="' + inFocus.start + '"]') : row.querySelector('.gc.none');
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
      var size = guideSizes[(h.layout() || {}).guideTextSize] || guideSizes.standard;
      if (size !== guideSize) {
        guideSize = size;
        guideLane = 1696 - size.channel;
        keepRows = false;
      }
      var now = Date.now(), k = guideLane / guideSize.span;
      var body = $('gBody'), visible = guideRowsShown();
      if (!(keepRows && updateGuideHighlight(body, visible, now, k)) && !renderGuideRows(body, visible, now, k)) return;
      var nowX = (now - guide.start) * k;
      $('gNow').style.display = !guidePlain && nowX >= 0 && nowX <= guideLane ? 'block' : 'none';
      $('gNow').style.left = Math.round(112 + guideSize.channel + nowX) + 'px';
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

    // With the TV's own channels in it, it is more than IPTV's.
    function guideTitle() {
      var st = h.data() && h.data().iptvStatus;
      return st && st.tuner ? t('home.tv.tvGuide', 'TV Guide') : t('home.tv.guide', 'IPTV Guide');
    }

    // The top strip names the programme in focus, its time and what it is about.
    function renderGuideStrip() {
      if (onRecTab()) return renderRecStrip();
      var it = guide.list[guide.row], p = it && !guide.tabs ? guideFocus(it) : null;
      var now = Date.now(), live = p && p.start <= now && now < p.end;
      $('source').className = !it ? 'none' : live ? 'on-air' : '';
      $('srcKind').textContent = live ? t('home.tv.onNow', 'On now')
        : inArchive(it, p) ? t('home.tv.archiveKind', 'From the archive: OK plays it')
        : p && p.start > Date.now() ? (hasReminder(it, p) ? t('home.tv.reminderKind', 'Reminder set: OK takes it off') : t('home.tv.remindKind', 'Still to come: OK sets a reminder'))
        : it && it.radio ? t('home.tvm.bandRadio', 'Radio')
        : guideTitle();
      setStripTitle(p ? p.guideTitle || p.title : it ? it.name : ' ');
      var pDay = p ? guideDay(p.start) : '';
      $('srcVia').textContent = it ? (p ? t('home.tv.guideVia', '{name}, {from} to {to}', { name: it.name, from: (pDay ? pDay + ' ' : '') + hm(new Date(p.start)), to: hm(new Date(p.end)) })
        : tvUnplayable(it) || (it.radio && it.group ? it.group : '')) : ' ';
      var details = $('srcDesc'), episode = p && p.sub, synopsis = p && p.desc;
      details.textContent = '';
      if (episode && (!synopsis || synopsis === episode ||
          (episode.slice(-1) === '…' && synopsis.indexOf(episode.slice(0, -1)) === 0))) {
        // Some XMLTV subtitles contain "Episode name: synopsis". Never split the programme title.
        synopsis = synopsis || episode;
        var parts = /^([^:!?;]{1,60}): (\S+ +\S+ +.+)$/.exec(synopsis);
        episode = parts ? parts[1] : '';
        if (parts) synopsis = parts[2];
      }
      if (episode) {
        var heading = document.createElement('strong');
        heading.textContent = episode;
        details.appendChild(heading);
      }
      if (synopsis) details.appendChild(document.createTextNode(synopsis));
    }

    function guideRowsShown() {
      return Math.max(1, Math.floor(($('gBody').clientHeight || 674) / guideSize.row));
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
      if (player.open && k === KEY.stop && tsRecording()) {
        closeGuide();
        return playerKey(k);
      }
      // The pointer showing or hiding reaches the page as a key.
      if (k === 1536 || k === 1537) return;
      if (guideInfoClose()) return;
      var again = guide.fromBack;
      guide.fromBack = false;
      if (k === KEY.back) {
        // Straight after the Back that brought the guide up, it leaves the channel too, or the two would only take turns.
        if (!again || backPrevious()) return guideBack();
        closeGuide();
        return closePlayer();
      }
      if (k === KEY.prevChannel) return guidePrevious();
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
        if (player.open) closePlayer();
        closeGuide();
        return openSearch(true);
      } else if (k === KEY.red || k === KEY.green) {
        if (guideIsPlainList()) return;
        // A day back or on, for an archive's earlier days.
        var was = guide.start;
        guideShift(k === KEY.red ? -DAY_MS : DAY_MS);
        guide.at += guide.start - was;
      } else if (k === KEY.left || k === KEY.right) {
        if (guideIsPlainList()) return;
        var list = it ? guideRowCells(it) : [], cur = it ? guideFocusCell(it, list) : null, i = cur ? list.indexOf(cur) : -1;
        var next = k === KEY.right ? list[i + 1] : list[i - 1];
        if (next) {
          guide.at = Math.max(next.start, guide.start);
          if (next.start < guide.start) { guideShift(-HALF_HOUR); guide.at = next.start; }
          if (next.start >= guide.start + guideSize.span - HALF_HOUR) guideShift(HALF_HOUR);
        } else {
          guideShift(k === KEY.right ? HALF_HOUR : -HALF_HOUR);
          guide.at = k === KEY.right ? Math.max(guide.at, guide.start + guideSize.span - HALF_HOUR) : Math.min(guide.at, guide.start);
        }
      } else if (k === KEY.ok) return guideOpen(it);
      else if (k === KEY.info) return closeGuide();
      else return;
      if (guidePlace() === placed) return;
      navTick();
      renderGuide(guide.start === start);
    }

    // A programme on now plays its channel, one gone by plays from the archive if it has it; one to come sets a reminder or takes it off.
    // live: the channel itself, whatever programme is in focus.
    function guideOpen(it, live, confirmed) {
      if (!it) return;
      var p = live ? null : guideFocus(it), now = Date.now();
      if (p && p.start > now) return toggleReminder(it, p);
      var archived = p && p.end <= now && inArchive(it, p);
      if (p && p.end <= now && !archived) return toast(p.title, t('home.tv.finished', 'That has finished'), 'note');
      if (!confirmed && player.open && tsRecording() && (archived || playerChannel().id !== it.id)) {
        closeGuide();
        return askChangeChannel(function () { guideOpen(it, live, true); });
      }
      // The guide stays as it is behind LG's Live TV, for the way back.
      if (!inPlayer(it)) return openTuner(it);
      if (player.open) {
        if (!archived && !player.catchup && playerChannel().id === it.id) return closeGuide();
        closePlayer();
      }
      var back = { group: guide.groups[guide.group], fromTop: guide.row - guide.top, start: guide.start, archive: archived ? p.start : 0 };
      leaveGuide();
      clearGuideDom();
      stageClass();
      openPlayer(it, archived ? p : null, guide.groups[guide.group] || null);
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
      var openingTabChosen = openGuide(it.id, Date.now() - guide.loadedAt < GUIDE_KEEP_MS, back.fresh);
      if (!guide.open) return;
      // From a recording: its tab again.
      if (back.group === REC_TAB && guide.groups.indexOf(REC_TAB) !== -1) {
        guideSetGroup(guide.groups.indexOf(REC_TAB));
        return renderGuide();
      }
      var g = openingTabChosen ? -1 : guide.groups.indexOf(back.group), list = g === -1 ? null : guideTabList(back.group);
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

    // Back from the search opened in the guide, where there are no rows to go to.
    function guideAgain() {
      guideReturn({ group: guide.groups[guide.group], fromTop: guide.row - guide.top, start: guide.start, archive: 0 }, guide.list[guide.row]);
      if (!guide.open) openGuide(null);
    }

    // The row under the pointer, and the programme in it, are the focus.
    function guidePointer(target) {
      if (guide.info) return;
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
      guide.fromBack = false;
      if (guideInfoClose()) return;
      if (!within(target, 'guide')) return closeGuide();
      var tab = guideTabAt(target);
      if (tab !== -1) {
        if (tab !== guide.group) { navTick(); guideSetGroup(tab); }
        guide.tabs = true;
        return renderGuide();
      }
      if (within(target, 'gTabs')) return;
      guidePointer(target);
      // The channel's name is the channel as it is now, not the hour the pointer was last over.
      var cell = target;
      while (cell && cell !== document.body && !(cell.className && /\bgch\b/.test(cell.className))) cell = cell.parentNode;
      if (cell && cell !== document.body && !onRecTab()) return guideOpen(guide.list[guide.row], true);
      guideKey(KEY.ok);
    }

    // The pointer held on a row is OK held: what opens its menu, or null off the rows.
    function guideHold(target) {
      if (guide.info) return null;
      var row = target;
      while (row && row !== document.body && !(row.className && /\bgr\b/.test(row.className))) row = row.parentNode;
      if (!row || row === document.body) return null;
      return function () {
        guidePointer(target);
        guideKey(KEY.yellow);
      };
    }

    /*
     * Yellow on a channel in the guide: the owner's lists (lib/iptv-lineup
     * lists), each marked where the channel is in it. OK puts it in or takes
     * it out; the last row makes a new list, named on the TV's keyboard.
     * Lists show as tabs in the guide and pages of the player's channel list.
     */
    // prog: the programme in focus, which the first row records if it has not ended.
    // kind: 'guide' (a channel in the guide), 'rec' (a recording, in rec) or 'player'.
    var lmenu = { open: false, okDown: false, kind: 'guide', it: null, prog: null, rec: null, row: 0, typing: false, busy: false, sure: false };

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

    // OLED care: up to 6 px either way, 2 px further every five and a half hours, so an edge or a word drawn in the same
    // place at each opening does not always light the same pixels. Read as it opens, never while it is up.
    function careShift() { var n = Math.floor(Date.now() / 198e5) % 12; return (n < 7 ? n : 12 - n) * 2 - 6; }
    function openListMenu(it, prog) {
      if (!it || !tvLineup) return;
      lmenu.open = true;
      lmenu.kind = 'guide';
      lmenu.it = it;
      lmenu.rec = null;
      lmenu.prog = prog && prog.end > Date.now() ? prog : null;
      lmenu.sure = false;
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
      if (!player.open || seekPressed()) return;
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
      var it = lmenu.it, rows = /** @type {any[]} */ ([]);
      if (lmenu.kind === 'rec') {
        if (lmenu.rec.bytes > 0) rows.push({ kind: 'rec-play', label: t('home.tv.menuPlay', 'Play'), sub: t('home.tv.menuPlayDesc', 'Plays the recording from its start') });
        rows.push({ kind: 'rec-remove', label: t('home.tv.menuRemove', 'Remove, and its file from the USB stick'), sub: t('home.tv.menuRemoveDesc', 'It cannot be undone') });
        return rows;
      }
      if (lmenu.kind === 'sport') {
        return sportTiles().map(function (e) {
          return { kind: 'sport', ev: e, on: hasReminder(e.item, e), logo: true, item: e.item, sub: e.item.name,
            label: (e.live ? t('home.tv.onNow', 'On now') : hm(new Date(e.start))) + ' \u00b7 ' + titleCase(e.title) };
        });
      }
      if (lmenu.kind === 'source') {
        return sourceRows(it).concat({ act: '', kind: 'separate', part: true, on: false, label: t('home.tv.separate', 'Separate these channels'), sub: t('home.tv.separateDesc', 'Each goes back to its own place in the guide') });
      }
      if (lmenu.kind === 'same') {
        var alike = alikeTo(it);
        if (!alike.length) return [{ kind: 'none', label: t('home.tv.sameNone', 'No channel with a similar name'), sub: t('home.tv.sameNoneDesc', 'Any two can be combined in Manage channels on the web dashboard') }];
        return alike.map(function (c) { return { kind: 'with', logo: true, item: c, label: c.name, sub: c.group || '' }; });
      }
      if (lmenu.kind === 'groups') {
        return guide.groups.map(function (g, i) {
          var count = g === REC_TAB ? -1 : guideTabList(g).length;
          return { kind: 'group', group: i, on: i === guide.group,
            sub: count < 0 ? '' : count === 1 ? t('home.tv.oneChannel', '1 channel') : t('home.tv.channels', '{n} channels', { n: count }),
            label: guideTabName(g) };
        });
      }
      function toggle(kind, on, label, more) {
        var row = { kind: kind, set: true, on: on, label: label };
        for (var k in more) row[k] = more[k];
        rows.push(row);
      }
      // First: another group, without going up to the tabs.
      if (guide.groups.length > 1) rows.push({ kind: 'groups', more: true, label: t('home.tv.menuGroups', 'Groups'), value: guideTabName(guide.groups[guide.group]) });
      if (!it.radio && sportTiles().length) rows.push({ kind: 'sports', more: true, label: t('home.sport.menu', 'Sport now') });
      var own = rows.length;
      // In one of the owner's lists: the channel's place in it.
      var inOwn = guide.open && ownList(guide.groups[guide.group]);
      if (inOwn && inOwn.ids.length > 1 && inOwn.ids.indexOf(it.id) !== -1) {
        rows.push({ kind: 'move', dir: -1, label: t('home.tv.moveUp', 'Move up in {list}', { list: inOwn.name }) });
        rows.push({ kind: 'move', dir: 1, label: t('home.tv.moveDown', 'Move down in {list}', { list: inOwn.name }) });
        rows.push({ kind: 'move', dir: 'first', label: t('home.tv.moveFirst', 'Move first in {list}', { list: inOwn.name }) });
      }
      if (lmenu.prog && canRecordIt(it)) toggle('record', !!recordingOf(it, lmenu.prog), t('home.tv.recordRow', 'Record: {title}', { title: lmenu.prog.title }), { sub: t('home.tv.recordDesc', 'To the USB stick, until the programme ends') });
      if (lmenu.prog && !it.tuner && !it.epg && plainTitle(lmenu.prog.title)) toggle('series', !!seriesOf(it, lmenu.prog), t('home.tv.seriesRow', 'Record every episode'), { sub: t('home.tv.seriesDesc', 'Each one the guide lists on this channel, to the USB stick') });
      if (it.sources) rows.push({ kind: 'sources', more: true, label: t('home.tv.source', 'Source'), value: sourceNow(it) });
      tvLineup.lists.forEach(function (l) { toggle('list', l.ids.indexOf(it.id) !== -1, t('home.tv.listRow', 'List: {list}', { list: l.name }), { list: l }); });
      rows.push({ kind: 'new', more: true, label: t('home.tv.listNew', 'New list') });
      toggle('home', !!it.fav, t('tv.iptv.onHome', 'On Home'));
      toggle('lock', !!it.locked, t('home.tv.lockRow', 'Locked with the PIN'));
      rows.push({ kind: 'sames', more: true, label: t('home.tv.same', 'Same channel as\u2026'), sub: t('home.tv.sameDesc', 'Shows a channel you have twice only once') });
      if (tvLineup.bySection[it.sid]) {
        rows.push({ kind: 'drop', label: lmenu.sure ? t('home.tv.dropSure', 'Press OK again to remove it') : t('home.tv.drop', 'Remove from my channels'),
          sub: t('home.tv.dropDesc', 'It stays with the provider, to add again') });
      }
      if (own) rows[own].part = true;
      // The guide's own.
      rows.push({ kind: 'search', part: true, more: true, label: t('home.tv.menuSearch', 'Search channels and programmes') });
      if (guide.open) rows.push({ kind: 'find', more: true, label: t('tv.iptv.find', 'Find channels') });
      if (!it.radio && guideBackMs() > GUIDE_BACK_MS) {
        rows.push({ kind: 'day-back', label: t('home.tv.menuDayBack', 'A day back') });
        rows.push({ kind: 'day-on', label: t('home.tv.menuDayOn', 'A day on') });
      }
      return rows;
    }
    /*
     * Drawn in the player's panel (drawPanel), on the guide's right.
     */
    var LM_PICTURES = {
      groups: '<path d="M3 8h18v12H3z"/><path d="M3 8l2-4h5l2 4"/>',
      move: { '-1': '<path d="M12 19V5M6 11l6-6 6 6"/>', '1': '<path d="M12 5v14M6 13l6 6 6-6"/>', first: '<path d="M12 20V8M6 14l6-6 6 6M5 4h14"/>' },
      record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
      // Every episode: the record dot, and another behind it.
      series: '<circle cx="9.5" cy="12" r="6.5"/><circle cx="9.5" cy="12" r="2.5"/><path d="M16 6.2a6.5 6.5 0 0 1 0 11.6"/>',
      new: '<path d="M12 5v14M5 12h14"/>',
      home: '<path d="M4 11l8-7 8 7v9H4z"/>',
      // Two ways in to one screen; two screens as one; and apart again.
      sources: '<path d="M4 6h5l3 6h8M4 18h5l3-6"/><path d="M17 9l3 3-3 3"/>',
      sames: '<rect x="3" y="5" width="12" height="9" rx="1.5"/><path d="M9 14v5h12V10h-6"/>',
      separate: '<rect x="3" y="7" width="7" height="10" rx="1.5"/><rect x="14" y="7" width="7" height="10" rx="1.5"/>',
      drop: '<path d="M5 12h14"/>',
      lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
      find: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 7.5v6M7.5 10.5h6"/>',
      search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>',
      'day-back': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M13.5 13l-3 2.5 3 2.5"/>',
      'day-on': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M10.5 13l3 2.5-3 2.5"/>',
      'rec-remove': '<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>'
    };
    // A group's picture: all channels, the favourites, the recordings, one of the owner's lists, or a section.
    var GROUP_PICTURES = {
      all: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
      favourites: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z"/>',
      recordings: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
      radio: '<rect x="3.5" y="8" width="17" height="12" rx="2"/><path d="M7 8l9-4.5"/><circle cx="15.5" cy="14" r="2.5"/><path d="M7 12.5h3M7 15.5h3"/>'
    };
    function groupPicture(key, all) {
      var drawing = all ? GROUP_PICTURES.all : key === '*' ? GROUP_PICTURES.favourites : key === RADIO_TAB ? GROUP_PICTURES.radio : key === REC_TAB ? GROUP_PICTURES.recordings
        : ownList(key) ? PICK_MENU.list : LM_PICTURES.groups;
      return '<svg viewBox="0 0 24 24" aria-hidden="true">' + drawing + '</svg>';
    }
    function listMenuPicture(r) {
      if (r.kind === 'group') return groupPicture(guide.groups[r.group], guide.groups[r.group] === '');
      if (r.kind === 'sport' || r.kind === 'with') return glyphHtml(r.item);
      if (r.act === 'source') return pickIcon('source', r);
      var drawing = r.kind === 'move' ? LM_PICTURES.move[String(r.dir)] : r.kind === 'sports' ? PICK_MENU.sport
        : r.kind === 'list' ? PICK_MENU.list : r.kind === 'rec-play' ? PICK_MENU.play : LM_PICTURES[r.kind];
      return drawing ? '<svg viewBox="0 0 24 24" aria-hidden="true">' + drawing + '</svg>' : '';
    }
    function renderListMenu() {
      var rows = listMenuRows(), kind = lmenu.kind, it = lmenu.it;
      lmenu.row = Math.max(0, Math.min(lmenu.row, rows.length - 1));
      $('lmTitle').textContent = kind === 'rec' ? lmenu.rec.title : kind === 'groups' ? t('home.tv.groups', 'Groups') : kind === 'sport' ? ROW_TITLES.sport
        : kind === 'same' ? t('home.tv.same', 'Same channel as\u2026') : kind === 'source' ? t('home.tv.source', 'Source') : it.name;
      $('lmSub').textContent = kind === 'rec' || kind === 'groups' || kind === 'sport' ? '' : kind !== 'guide' ? it.name : lmenu.prog ? lmenu.prog.title : '';
      var from = menuFrom(lmenu.row, rows.length);
      drawPanel('lmItems', rows.slice(from, from + MENU_ROWS).map(function (r) {
        // What is switched on or off says so; a tick is for the one of several in use.
        return { pic: listMenuPicture(r), logo: r.logo, name: r.label, sub: r.sub, more: r.more, part: r.part, on: r.on && !r.set,
          value: r.set ? (r.on ? t('common.on', 'On') : t('common.off', 'Off')) : r.value };
      }), 'data-lm', lmenu.typing ? -1 : lmenu.row, from);
      if (!$('lmenu').className) $('lmenu').style.marginTop = careShift() + 'px';
      $('lmenu').className = 'on' + (lmenu.typing ? ' typing' : '');
    }

    /*
     * The channels a channel may be: those sharing words of its name, the
     * nearest first. Radio is offered with radio alone.
     */
    function alikeTo(it) {
      function words(name) { return String(name).toLowerCase().split(/[\s.,&\/|:()\[\]-]+/).filter(Boolean); }
      var mine = words(it.name), out = [];
      tvLineup.channels.forEach(function (c, i) {
        if (c.id === it.id || !!c.radio !== !!it.radio) return;
        var theirs = words(c.name), score = 0;
        // A word shortened counts for the part it has: "Scot" for "Scotland".
        mine.forEach(function (w) {
          var best = 0;
          theirs.forEach(function (x) {
            var short = Math.min(w.length, x.length);
            if (w === x) best = Math.max(best, 1 + short);
            else if (short > 2 && w.slice(0, short) === x.slice(0, short)) best = Math.max(best, short);
          });
          score += best;
        });
        if (!score) return;
        if (mine.join('') === theirs.join('')) score += 100;
        out.push({ c: c, i: i, score: score - Math.abs(mine.length - theirs.length) });
      });
      out.sort(function (a, b) { return b.score - a.score || a.i - b.i; });
      return out.slice(0, 20).map(function (x) { return x.c; });
    }

    // Another of a channel's sources from now on. The lineup read again brings it to the guide and the player.
    function chooseSource(it, s) {
      if (s.off) return toast(it.name, t('home.tv.unavailable', 'Stream unavailable'), 'bad');
      // Asked for: tried again, also where it would not play a moment ago.
      delete sourceBad[s.id];
      if (s.id === it.id) {
        if (player.open && !guide.open && it === playerChannel() && tvStream.item && tvStream.item.standsFor === it) startPlayerStream();
        return;
      }
      editChannel(it, { action: 'source', id: it.id, use: s.id }, function () {
        toast(it.name, t('home.tv.sourceSet', 'Now played from {name}', { name: sourceName(s) }));
        // One that opens in LG's Live TV leaves the player.
        if (player.open && !guide.open && s.tuner && !playsHere(s)) openTuner({ id: s.id, name: it.name, locked: it.locked, tuner: s.tuner });
      });
    }

    // The channel on Home's row or off it, or out of the lineup; Home draws its row again once the guide closes.
    var rowEdited = false;
    function editChannel(it, body, apply) {
      if (lmenu.busy) return;
      lmenu.busy = true;
      postJson('/api/iptv/lineup', body, function (r, status, no) {
        lmenu.busy = false;
        if (!r || !r.ok) {
          return toast(t('home.tv.saveFailed', 'That didn\u2019t save'), no && no.error === 'full' ? t('home.tv.full', 'The row holds {max} channels; remove one first', { max: no.max || 60 }) : '', 'bad');
        }
        rowEdited = true;
        apply();
        navTick();
      });
    }
    function setOnHome(it, on) {
      editChannel(it, { action: 'star', id: it.id, on: on }, function () {
        it.fav = on;
        if (lmenu.open) renderListMenu();
        if (guide.open) guideRegroup();
      });
    }
    function dropChannel(it) {
      editChannel(it, { action: 'remove', ids: [it.id] }, function () {
        tvLineup.channels = tvLineup.channels.filter(function (c) { return c.id !== it.id; });
        closeListMenu();
        if (!guide.open) return;
        if (tvLineup.channels.length) guideRegroup(); else closeGuide();
        toast(it.name, t('home.tv.dropped', 'Removed from my channels'));
      });
    }

    // A list changed on the server, and here at once: the tabs follow before the lineup is read again.
    function setInList(list, name, on) {
      var it = lmenu.it;
      if (lmenu.busy) return;
      lmenu.busy = true;
      postJson('/api/iptv/lineup', { action: 'list', list: list ? list.id : 'new', name: name || '', id: it.id, on: on }, function (r, status, no) {
        lmenu.busy = false;
        if (!r || !r.ok) return toast(t('home.tv.saveFailed', 'That didn\u2019t save'), no && no.error === 'lists' ? t('home.tv.listsFull', 'There can be {n} lists at most', { n: no.max }) : '', 'bad');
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
        if (!r || !r.ok) return toast(t('home.tv.saveFailed', 'That didn\u2019t save'), '', 'bad');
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
          if (!r || !r.ok) return toast(it.name, t('home.tv.saveFailed', 'That didn\u2019t save'), 'bad');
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
        if (!r || !r.ok) return toast(it.name, t('home.tv.saveFailed', 'That didn\u2019t save'), 'bad');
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
      // As in the player's menu: Left or Back comes back from Groups or Sport now, and closes the menu itself; Right goes on from a row that opens another list.
      if (k === KEY.right) {
        if (!row || !row.more) return true;
        k = KEY.ok;
      }
      if ((k === KEY.left || k === KEY.back) && lmenu.kind !== 'guide' && lmenu.kind !== 'rec' && lmenu.it) {
        var from = lmenu.kind;
        lmenu.row = 0;
        lmenu.kind = 'guide';
        listMenuRows().forEach(function (x, i) { if (x.kind === from || x.kind === from + 's') lmenu.row = i; });
        renderListMenu();
        return true;
      }
      if (k === KEY.back || k === KEY.yellow || k === KEY.left) { closeListMenu(); return true; }
      if (k !== KEY.ok) lmenu.sure = false;
      if (k === KEY.up) lmenu.row = Math.max(0, lmenu.row - 1);
      else if (k === KEY.down) lmenu.row = Math.min(rows.length - 1, lmenu.row + 1);
      else if (k === KEY.ok) {
        if (!row) return true;
        if (row.kind === 'find' && player.open) closePlayer();
        if ((row.kind || '').charAt(1) === '-' || row.kind === 'rec-play' || row.kind === 'rec-remove' || row.kind === 'search' || row.kind === 'day-back' || row.kind === 'day-on') {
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
        if (row.kind === 'none') return true;
        if (row.act === 'source') { closeListMenu(); chooseSource(lmenu.it, row.source); return true; }
        if (row.kind === 'with' || row.kind === 'separate') {
          var one = lmenu.it, joined = row.kind === 'with';
          closeListMenu();
          editChannel(one, joined ? { action: 'combine', ids: [one.id, row.item.id] } : { action: 'separate', id: one.id }, function () {
            toast(one.name, joined ? t('home.tv.sameSet', 'One channel in the guide now, with a choice of source') : t('home.tv.separated', 'Separate channels again'));
          });
          return true;
        }
        if (row.kind === 'sources' || row.kind === 'sames') {
          lmenu.kind = row.kind === 'sources' ? 'source' : 'same';
          lmenu.row = 0;
          listMenuRows().forEach(function (x, i) { if (x.on) lmenu.row = i; });
          renderListMenu();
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
            if (guide.open) closeGuide();
            player.scope = null;
            var to = indexIn(player.items, ev.item.id);
            if (to !== -1 && (player.catchup || to !== player.idx)) zapTo(to, !tsRecording());
          } else {
            leaveGuide();
            stageClass();
            openPlayer(ev.item);
          }
          return true;
        }
        if (row.kind === 'find') {
          finderFrom = lmenu.it.id;
          closeListMenu();
          leaveGuide();
          clearGuideDom();
          channelFinder.openFind();
          return true;
        }
        if (row.kind === 'home') { setOnHome(lmenu.it, !row.on); return true; }
        if (row.kind === 'drop') {
          if (lmenu.sure) dropChannel(lmenu.it);
          else { lmenu.sure = true; renderListMenu(); }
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

    // The channel finder the TV app's IPTV tab opens too (iptv-finder.js), here offering Home's row first.
    var adder = { open: false, okDown: false };
    // The channel the guide was on where its menu opened the finder: Back returns there.
    var finderFrom = '';
    var FINDER_KEYS = [['back', 'back'], ['ok', 'ok'], ['up', 'up'], ['down', 'down'], ['left', 'left'], ['right', 'right'], ['chUp', 'pageUp'], ['chDown', 'pageDown']];
    var channelFinder = /** @type {any} */ (window).TVWebIptvFinder.install({
      esc: esc,
      flash: toast,
      homeFirst: true,
      getJson: getJson,
      // With a refusal's body, for its reason.
      postJson: function (url, body, cb) { postJson(url, body, function (r, status, refused) { cb(r || refused); }); },
      place: function (screen) { $('adder').appendChild(screen); },
      shown: function () {
        adder.open = true;
        stopPreview();
        stageClass();
      },
      closed: function (changed) {
        adder.open = false;
        stageClass();
        if (changed) load(null, false, null, h.cataloguesSent());
        else if (!finderFrom) applyFocus();
        if (finderFrom) openGuide(finderFrom);
        finderFrom = '';
      }
    });

    function adderKey(k) {
      for (var i = 0; i < FINDER_KEYS.length; i++) if (KEY[FINDER_KEYS[i][0]] === k) return channelFinder.key(FINDER_KEYS[i][1]);
      return channelFinder.key('');
    }

    return {
      GUIDE_CACHE_MS: GUIDE_CACHE_MS,
      SPORT_EARLY_MS: SPORT_EARLY_MS,
      adder: adder,
      adderClick: channelFinder.click,
      adderHover: channelFinder.hover,
      adderKey: adderKey,
      adderTyping: channelFinder.isTyping,
      clearGuideCache: clearGuideCache,
      closeAdder: channelFinder.close,
      closeGuide: closeGuide,
      closePin: closePin,
      closePlayer: closePlayer,
      formatText: formatText,
      glyphHtml: glyphHtml,
      guide: guide,
      backToGuide: backToGuide,
      guideAgain: guideAgain,
      guideBack: guideBack,
      guideClick: guideClick,
      guideHold: guideHold,
      guideDay: guideDay,
      guideKey: guideKey,
      guidePointer: guidePointer,
      hasLogo: hasLogo,
      hasReminder: hasReminder,
      inArchive: inArchive,
      judgeLogo: judgeLogo,
      lineupItems: lineupItems,
      indexIn: indexIn,
      lineupReady: function () { return tvLineup !== null; },
      listMenuClick: listMenuClick,
      mediaEl: mediaEl,
      listMenuKey: listMenuKey,
      lmenu: lmenu,
      loadLineup: loadLineup,
      loadReminders: loadReminders,
      lockedNow: lockedNow,
      okHold: okHold,
      okRelease: okRelease,
      openAdder: channelFinder.openFind,
      guideGroupsOf: guideGroupsOf,
      guideTabName: guideTabName,
      openGuide: openGuide,
      keepBehindGuide: keepBehindGuide,
      togglePlayerGuide: togglePlayerGuide,
      openLast: openLast,
      channelOf: channelOf,
      playingTv: function () { return player.open && fromTv(playerChannel()); },
      openPlayer: openPlayer,
      programmeInfo: programmeInfo,
      openPlayerMenu: openPlayerMenu,
      playerWheel: playerWheel,
      pctOf: pctOf,
      pin: pin,
      pinKey: pinKey,
      pinpad: pinpad,
      playTvStream: playTvStream,
      playable: playable,
      inPlayer: inPlayer,
      player: player,
      playerClick: playerClick,
      playerKey: playerKey,
      playerKeyUp: playerKeyUp,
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
