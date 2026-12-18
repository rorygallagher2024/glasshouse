/*
 * iptv-names.js - IPTV channel and group names made readable, for the pages
 * the TV's own browser shows. Strict ES5, as those pages are.
 */
(function () {
  /*
   * Providers' names as the TV's own pages show them: Glasshouse Home and the TV
   * app's IPTV tab. Playlists prefix a tier or country
   * ("VIP: ", "UK| ") and mark quality in superscript letters ("ᴴᴰ", "ᴿᴬᵂ"),
   * and many are in capitals, so every tile of a row would read "VIP: HARBOUR
   * ...". The prefix goes, the marks become a quiet tag, and capitals are set
   * in title case, short words kept as acronyms (UK, F1) unless they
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
  var DECOR_RE = /[\u2190-\u21ff\u24b6-\u24e9\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff]+/g;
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
    name = name.replace(DECOR_RE, ' ');
    // A tier or country tag before the name: "VIP: ", "UK| ", "[UK] ".
    // A clock an event channel starts with ("18:00 Nashville - Ottawa") is no tag.
    name = name.replace(/^\s*(?!\d{1,2}:\d{2}\b)(\[[^\]]{1,8}\]|[A-Z0-9+]{2,6}\s*[:|\u2022-])\s*/, '');
    name = name.replace(/\s+/g, ' ').replace(/^[\s\/|:&-]+|[\s\/|:&-]+$/g, '');
    // Marks written out at the end ("HARBOUR NEWS HEVC", "CHANNEL 1 HD/4K") go the same way as superscript ones.
    var m;
    while ((m = TAIL_RE.exec(name))) {
      var marks = m[1].replace(/\s/g, '').toUpperCase().split('/');
      for (var j = 0; j < marks.length; j++) if (KEEP_TAGS.test(marks[j]) && tags.indexOf(marks[j]) === -1) tags.push(marks[j]);
      name = name.slice(0, m.index).replace(/[\s\/|:-]+$/, '');
    }
    return { name: titleCase(name) || String(raw || ''), tags: tags };
  }
  function tidyGroup(raw) {
    var g = String(raw || '').replace(SUPER_RE, ' ').replace(DECOR_RE, ' ').replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\/:-]+|[\s\/:-]+$/g, '');
    return titleCase(g);
  }

  // A quality tag as a viewer knows it: "UHD" is written 4K, and "FHD" Full HD.
  var TAG_WORDS = { UHD: '4K', FHD: 'Full HD', '50FPS': '50 fps', '60FPS': '60 fps' };
  function tagText(tags) {
    var out = [];
    (tags || []).forEach(function (tag) {
      var word = TAG_WORDS[tag] || tag;
      if (out.indexOf(word) === -1) out.push(word);
    });
    return out.join(' ');
  }

  var names = { tidyName: tidyName, tidyGroup: tidyGroup, titleCase: titleCase, tagText: tagText };
  if (typeof module !== 'undefined' && module.exports) module.exports = names;
  else /** @type {any} */ (window).TVWebIptvNames = names;
})();
