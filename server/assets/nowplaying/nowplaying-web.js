/*
 * Glasshouse's Now playing card for a web screen saver, the same as
 * GlasshouseNowPlaying.qml draws in a QML one. Put into the saver's page
 * before </body> while it is on, with __TVWEB_NOW_PLAYING__ its address.
 * Strict ES5: the TV's own browser runs it.
 */
(function () {
  var feed = '__TVWEB_NOW_PLAYING__';
  if (!feed || !document.body) return;
  var shownId = -1, primed = false, holdMs = 6000, timer = null, hideTimer = null;
  var css = document.createElement('style');
  css.textContent =
    '#gh-np{position:fixed;right:3.4vw;bottom:6vh;z-index:2147483647;display:flex;align-items:center;' +
    'min-width:28vw;max-width:46vw;height:7.1vw;padding:0 1.35vw 0 .95vw;border-radius:1vw;box-sizing:border-box;' +
    'background:#191a1d;border:1px solid rgba(255,255,255,.14);color:#f4f4f6;' +
    'font-family:Manrope,"LG Smart UI",sans-serif;opacity:0;transform:translateY(1.15vw);pointer-events:none;' +
    'transition:opacity .9s cubic-bezier(.2,.7,.2,1),transform .9s cubic-bezier(.2,.7,.2,1)}' +
    '#gh-np.on{opacity:1;transform:none}' +
    '#gh-np.off{opacity:0;transform:translateY(-.4vw);transition-duration:1.4s}' +
    '#gh-np img{flex:none;width:5.2vw;height:5.2vw;border-radius:.6vw;object-fit:cover;margin-right:1.1vw}' +
    '#gh-np .w{min-width:0;flex:1}' +
    '#gh-np .w div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#gh-np .s{color:#a9a9b1;font-size:.95vw;font-weight:600}' +
    '#gh-np .t{font-size:1.36vw;font-weight:600}' +
    '#gh-np .a{color:#c9c9cf;font-size:1.1vw}' +
    '#gh-np .b{height:.17vw;border-radius:1vw;background:rgba(255,255,255,.12);margin-top:.55vw;overflow:hidden}' +
    '#gh-np .b i{display:block;height:100%;background:#ece7df;width:0}';
  document.head.appendChild(css);
  var card = document.createElement('div');
  card.id = 'gh-np';
  card.innerHTML = '<img alt=""><div class="w"><div class="s"></div><div class="t"></div><div class="a"></div><div class="b"><i></i></div></div>';
  document.body.appendChild(card);
  function part(sel) { return /** @type {HTMLElement} */ (card.querySelector(sel)); }
  var img = /** @type {HTMLImageElement} */ (card.querySelector('img'));
  var where = part('.s'), title = part('.t'), artist = part('.a'), bar = part('.b'), fill = part('.b i');

  function coverUrl(id) {
    var at = feed.indexOf('?');
    return (at === -1 ? feed : feed.slice(0, at)) + '/cover?id=' + id + (at === -1 ? '' : '&' + feed.slice(at + 1));
  }

  function show(it, look) {
    var blue = look.surfaceTone === 'blue-grey';
    card.style.backgroundColor = look.surfaceTone === 'black' ? '#000' :
      look.transparent ? (blue ? 'rgba(12,18,27,.82)' : 'rgba(17,18,20,.82)') : (blue ? '#101923' : '#191a1d');
    title.textContent = it.title;
    artist.textContent = it.artist || it.album || '';
    where.textContent = it.where || '';
    img.style.display = it.cover ? '' : 'none';
    if (it.cover) img.src = coverUrl(it.id);
    bar.style.display = it.duration > 0 ? '' : 'none';
    if (it.duration > 0) {
      fill.style.transition = 'none';
      fill.style.width = Math.min(100, it.position / it.duration * 100) + '%';
      void fill.offsetWidth;
      fill.style.transition = 'width ' + (holdMs / 1000 + 2) + 's linear';
      fill.style.width = Math.min(100, (it.position + holdMs / 1000 + 2) / it.duration * 100) + '%';
    }
    clearTimeout(hideTimer);
    card.className = '';
    void card.offsetWidth;
    card.className = 'on';
    hideTimer = setTimeout(function () { card.className = 'off'; }, holdMs);
  }

  function ask() {
    var x = new XMLHttpRequest();
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      var r = null;
      try { r = x.status === 200 ? JSON.parse(x.responseText) : null; } catch (e) {}
      var wait = 2500;
      if (!r || !r.enabled) wait = 30000;
      else {
        if (typeof r.seconds === 'number') holdMs = r.seconds * 1000;
        var it = r.item;
        if (!primed) { primed = true; if (it) shownId = it.id; }
        else if (it && it.id !== shownId && it.age <= 10000) { shownId = it.id; show(it, r); }
      }
      timer = setTimeout(ask, wait);
    };
    x.open('GET', feed);
    x.send();
  }
  ask();
})();
