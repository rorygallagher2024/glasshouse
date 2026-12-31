/*
 * The apps and inputs that open before the Glasshouse server answers, for the
 * two pages the TV itself can open at a cold start: Glasshouse Home's app
 * (home-app) and the input the TV starts on (home-input-app). Copied beside
 * each, into early/, with the list and its icons by lib/home-early.js, as a
 * page there can load files from its own folder only. Drawn as on Glasshouse
 * Home (home.html .row, .tile, .app and .dev), and opened from here, as the
 * server is not there to ask. Strict ES5: the TV's own browser runs it.
 */
(function (root) {
  var CSS = "@font-face{font-family:'Manrope';src:url('early/Manrope-Regular.ttf') format('truetype');font-weight:400}" +
    "@font-face{font-family:'Manrope';src:url('early/Manrope-SemiBold.ttf') format('truetype');font-weight:600}" +
    "@font-face{font-family:'Outfit';src:url('early/Outfit-Regular.ttf') format('truetype');font-weight:400}" +
    "#early{position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden;background:#000;color:#ece7df;font-family:'Manrope',sans-serif}" +
    // On a TV that is not 4K the page is 1280x720 (lib/appsize.js).
    '@media (width:1280px){#early{-webkit-transform:scale(.66667);transform:scale(.66667);-webkit-transform-origin:0 0;transform-origin:0 0}}' +
    '#early .logo{position:absolute;left:94px;top:96px;width:88px;height:88px}' +
    '#early .note{position:absolute;left:206px;right:112px;top:120px;font-size:28px;line-height:40px;color:#a39d93}' +
    '#early .rows{position:absolute;left:0;right:0;top:330px}' +
    '#early .row{margin-bottom:44px}' +
    '#early h2{margin:0;padding:0 112px;font-size:25px;font-weight:600;margin-bottom:10px}' +
    '#early .track{position:relative;left:0;padding-left:98px;white-space:nowrap;font-size:0}' +
    '#early .tile{display:inline-block;vertical-align:top;margin-right:8px;border-radius:16px;outline:3px solid transparent;opacity:.85}' +
    '#early .tile.focus{background:rgba(255,255,255,.11);outline-color:#ece7df;opacity:1}' +
    '#early .nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#early .app{width:168px;padding:14px;text-align:center}' +
    '#early .app img,#early .mono{display:block;width:112px;height:112px;margin:0 auto;border-radius:14px}' +
    "#early .mono{background:#2a2825;font-family:'Outfit',sans-serif;font-size:44px;line-height:112px}" +
    '#early .app .nm{font-size:21px;font-weight:600;margin-top:12px}' +
    '#early .dev{width:418px;height:112px;padding:30px 20px}' +
    '#early .dico{display:inline-block;vertical-align:middle;width:52px;height:52px;margin-right:18px}' +
    '#early .dico svg{display:block;width:100%;height:100%}' +
    "#early .dev .nm{display:inline-block;vertical-align:middle;max-width:300px;font-family:'Outfit',sans-serif;font-size:30px;line-height:52px}";
  // The Glasshouse mark, as in favicon.svg.
  var MARK = '<svg class="logo" viewBox="0 0 512 512"><path d="M358 214 L256 134 L154 214 V342 A34 34 0 0 0 188 376 H324 A34 34 0 0 0 358 342 V286 H272" ' +
    'fill="none" stroke="#ece7df" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // Home does not take over under a finger still moving along a row.
  var QUIET_MS = 2500;
  var REFUSED_MS = 5000;

  var list = root.glasshouseEarly;
  if (!list || !list.rows || !list.rows.length) return;
  var rows = list.rows, words = list.text;
  var box = null, shown = false, opened = false, keyAt = 0, row = 0, cols = [], noteTimer = null, note = null, rowEls = null;

  function esc(t) {
    return String(t === undefined || t === null ? '' : t).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function tileHtml(key, tile) {
    if (key === 'app') {
      return '<div class="tile app">' + (tile.icon ? '<img src="early/' + esc(tile.icon) + '" alt="">'
        : '<div class="mono">' + esc(tile.name.charAt(0).toUpperCase()) + '</div>') + '<div class="nm">' + esc(tile.name) + '</div></div>';
    }
    return '<div class="tile dev">' + (root.glasshouseDevIcon ? root.glasshouseDevIcon(tile.icon) : '') + '<div class="nm">' + esc(tile.name) + '</div></div>';
  }

  function show() {
    if (shown) return;
    shown = true;
    if (!box) {
      var css = document.createElement('style');
      css.textContent = CSS;
      document.head.appendChild(css);
      box = document.createElement('div');
      box.id = 'early';
      note = document.createElement('div');
      note.className = 'note';
      rowEls = document.createElement('div');
      rowEls.className = 'rows';
      var html = '';
      for (var r = 0; r < rows.length; r++) {
        var tiles = '';
        for (var i = 0; i < rows[r].tiles.length; i++) tiles += tileHtml(rows[r].key, rows[r].tiles[i]);
        html += '<div class="row"><h2>' + esc(words[rows[r].key]) + '</h2><div class="track">' + tiles + '</div></div>';
        cols.push(0);
      }
      rowEls.innerHTML = html;
      box.innerHTML = MARK;
      box.appendChild(note);
      box.appendChild(rowEls);
      document.body.appendChild(box);
    }
    note.textContent = words.starting;
    box.style.display = '';
    focus();
  }

  function hide() {
    if (!shown) return;
    shown = false;
    box.style.display = 'none';
  }

  function focus() {
    for (var r = 0; r < rowEls.children.length; r++) {
      var track = rowEls.children[r].children[1], tiles = track.children;
      for (var i = 0; i < tiles.length; i++) {
        tiles[i].className = tiles[i].className.replace(' focus', '') + (r === row && i === cols[r] ? ' focus' : '');
      }
      // The tile in focus stays inside the margins.
      var hit = tiles[cols[r]], over = hit.offsetLeft + hit.offsetWidth - (1920 - 98);
      track.style.left = (over > 0 ? -over : 0) + 'px';
    }
  }

  function refused() {
    note.textContent = words.refused;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { note.textContent = words.starting; }, REFUSED_MS);
  }

  function launch(tile) {
    clearTimeout(noteTimer);
    note.textContent = words.starting;
    try {
      var bridge = new root.PalmServiceBridge();
      bridge.onservicecallback = function (text) {
        var r = null;
        try { r = JSON.parse(text); } catch (e) {}
        if (r && r.returnValue) opened = true; else refused();
      };
      bridge.call('luna://com.webos.applicationManager/launch', JSON.stringify({ id: tile.id, params: tile.params || {} }));
    } catch (e) { refused(); }
  }

  document.addEventListener('keydown', function (e) {
    if (!shown) return;
    var k = e.keyCode, tiles = rows[row].tiles;
    if (k !== 13 && !(k >= 37 && k <= 40)) return;
    e.preventDefault();
    keyAt = Date.now();
    if (k === 13) { if (!e.repeat) launch(tiles[cols[row]]); return; }
    if (k === 37 && cols[row] > 0) cols[row]--;
    if (k === 39 && cols[row] < tiles.length - 1) cols[row]++;
    if (k === 38 && row > 0) row--;
    if (k === 40 && row < rows.length - 1) row++;
    focus();
  });

  root.glasshouseEarlyHome = {
    // Shown only once the server is late: with it up, Home is there within this.
    LATE_MS: 700,
    show: show,
    hide: hide,
    // Something was opened from here.
    opened: function () { return opened; },
    // How long until Home may take over.
    wait: function () { return shown ? Math.max(0, keyAt + QUIET_MS - Date.now()) : 0; }
  };
// Untyped for the type check, which does not know the names added to it.
})(/** @type {any} */ (window));
