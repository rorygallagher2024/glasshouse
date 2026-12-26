/*
 * Strings shown on the dashboards, and their translations.
 *
 * English is written where each string is used, next to a key that names it:
 *
 *   <div data-t="server.updates">Server updates</div>
 *   t('server.install', 'Install v{version}', { version: v })
 *
 * A translation lives in /assets/i18n/<lang>.json under the same key, with the
 * English it was made from:
 *
 *   { "server.updates": { "text": "Actualizaciones", "from": "Server updates" } }
 *
 * When the English changes, "from" no longer matches and the English is shown
 * until the translation is redone, rather than a translation of the old words.
 * The released package has "h", a hash of it, in its place (madeFrom below).
 * docs/STRINGS.md has the rules; scripts/check-strings.py enforces them.
 *
 * ES5: the dashboard on the TV runs in the TV's own browser, which on webOS 4
 * parses nothing newer.
 */
(function (root) {
  // Languages that have a file in /assets/i18n/. English needs none.
  var LANGS = ['es', 'de', 'ru', 'hu', 'it', 'ar', 'pt', 'pt-br', 'pl', 'fr', 'sv', 'vi', 'fi', 'tr', 'cs', 'lt', 'sr', 'nl'];
  // Each language in its own words, as the language list shows it, so it can
  // be found whatever the page is in.
  var NAMES = { en: 'English', es: 'Español', de: 'Deutsch', ru: 'Русский', hu: 'Magyar', it: 'Italiano', ar: 'العربية', pt: 'Português', 'pt-br': 'Português (Brasil)', pl: 'Polski', fr: 'Français', sv: 'Svenska', vi: 'Tiếng Việt', fi: 'Suomi', tr: 'Türkçe', cs: 'Čeština', lt: 'Lietuvių', sr: 'Srpski', nl: 'Nederlands' };
  /*
   * Languages translated only in part, with the pages they cover in full:
   * 'web' (the dashboard), 'tv' (the TV app) and 'home' (Glasshouse Home).
   * Following the browser's language, one is used only on those pages, so no
   * page mixes it with English; elsewhere it is used only once chosen.
   */
  var PARTIAL = {};
  /*
   * Languages written right to left. The page is laid out that way only where
   * it is used with a pointer: on the TV app, Glasshouse Home and the TV's setup
   * page the remote's Left and Right still move as laid out left to right, so
   * those keep that layout, with the text in its language.
   */
  var RTL = { ar: true };

  var dict = {};
  var lang = 'en';
  var requestedLang;

  // The choice made on this browser's Server tab: 'en', one of LANGS, or
  // 'auto' (as when nothing is stored) to follow the browser's own language.
  function stored() {
    // Chosen on the TV app, for all the TV shows, '' for the TV's own: the server
    // puts it in front of this script, for the TV only. Never the one saved in
    // the TV's browser, which is for the web dashboard opened there.
    if (typeof root.GLASSHOUSE_LANG === 'string' && !/^\/(index\.html)?$/.test(location.pathname)) return root.GLASSHOUSE_LANG || 'auto';
    var v = null;
    try { v = localStorage.getItem('lang'); } catch (e) { /* private window */ }
    return v === 'en' || LANGS.indexOf(v) >= 0 ? v : 'auto';
  }

  function choose(v) {
    try {
      if (v === 'auto') localStorage.removeItem('lang');
      else localStorage.setItem('lang', v);
    } catch (e) { /* private window */ }
  }

  function pick(menuLocale) {
    var m = /[?&]lang=([a-z]{2}(?:-[a-z]{2})?)/i.exec(location.search);
    var chosen = stored();
    var auto = !m && chosen === 'auto';
    var menu = page() === 'home' && (menuLocale || (/[?&]menuLang=([a-z-]+)/i.exec(location.search) || [])[1]);
    var want = m ? m[1] : !auto ? chosen
             : menu || (navigator.languages && navigator.languages[0]) || navigator.language || 'en';
    want = String(want).toLowerCase();
    // A code with its region, pt-br, is a language of its own; any other
    // region, es-MX, is the language.
    if (LANGS.indexOf(want) < 0) want = want.slice(0, 2);
    if (LANGS.indexOf(want) < 0) return 'en';
    return auto && !covers(want, page()) ? 'en' : want;
  }

  // A resident Home can keep the old navigator.language even across a reload.
  // Compare the requested languages, so a missing translation file cannot loop.
  function homeLanguageUrl(locale) {
    if (!locale || page() !== 'home') return '';
    var next = pick(locale.replace(/_/g, '-'));
    if (next === requestedLang) return '';
    var query = location.search;
    var param = 'menuLang=' + next;
    query = /[?&]menuLang=/.test(query) ? query.replace(/([?&])menuLang=[^&]*/, '$1' + param)
      : query + (query ? '&' : '?') + param;
    return location.pathname + query + (location.hash || '');
  }

  // Which of the pages this is, for PARTIAL.
  function page() {
    var p = location.pathname;
    return /\/home\.html$/.test(p) ? 'home' : /\/dashboard\.html$/.test(p) ? 'tv' : 'web';
  }

  // Whether language code is translated in full on page.
  function covers(code, where) {
    return !PARTIAL.hasOwnProperty(code) || PARTIAL[code].indexOf(where) >= 0;
  }

  /*
   * Synchronous, so every string on the page, and every one built after it,
   * comes out in the one language from the first paint. The file is small and
   * on the same TV; an asynchronous load would show English first and need each
   * page to start over once it arrived.
   */
  function load() {
    requestedLang = pick();
    lang = requestedLang;
    if (lang === 'en') return;
    try {
      var x = new XMLHttpRequest();
      // The phone's setup link answers only with its one-time code.
      var code = /[?&]c=([0-9a-f]+)/.exec(location.search);
      x.open('GET', '/assets/i18n/' + lang + '.json' + (code ? '?c=' + code[1] : ''), false);
      x.send(null);
      if (x.status === 200) dict = JSON.parse(x.responseText);
      document.documentElement.setAttribute('lang', lang);
      if (RTL[lang] && page() === 'web' && !/\/setup\.html$/.test(location.pathname)) {
        document.documentElement.setAttribute('dir', 'rtl');
      } else if (RTL[lang]) {
        // Laid out left to right, a title and a note beside it, both right to
        // left, read as one run and swapped places: each span keeps its own.
        var style = document.createElement('style');
        style.textContent = 'span{unicode-bidi:-webkit-isolate;unicode-bidi:isolate}';
        (document.head || document.documentElement).appendChild(style);
      }
    } catch (e) {
      dict = {};
      lang = 'en';
    }
  }

  function fill(text, vars) {
    if (!vars) return text;
    return text.replace(/\{(\w+)\}/g, function (whole, name) {
      return vars[name] === undefined ? whole : String(vars[name]);
    });
  }

  /*
   * The released package carries a short hash of the English in place of the
   * English (scripts/build-ipk.py), which is most of each file: FNV-1a over
   * the UTF-16 code units, in base 36. The files in the repository, and those
   * deploy.sh sends, keep "from", which is compared as it is.
   */
  var hashes = {};
  function englishHash(s) {
    if (Object.prototype.hasOwnProperty.call(hashes, s)) return hashes[s];
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return (hashes[s] = h.toString(36));
  }

  function madeFrom(entry, english) {
    if (!entry || typeof entry.text !== 'string' || !/\S/.test(entry.text)) return false;
    if (typeof entry.from === 'string') return entry.from === english;
    return typeof entry.h === 'string' && entry.h === englishHash(String(english));
  }

  /*
   * A count takes a different form of the words after it in some languages: 2
   * kanały but 5 kanałów. A translation of a string with {n} can hold those
   * forms beside "text", which serves every other number:
   *
   *   { "text": "{n} kanałów", "few": "{n} kanały", "one": "{n} kanał", "from": "{n} channels" }
   *
   * The names and the numbers are those of Unicode's plural rules, for whole
   * numbers: d is the last digit, h the last two. Intl.PluralRules has them,
   * but not on the older TVs. The same as in server/lib/say.js.
   */
  function pluralForm(code, n) {
    var d = n % 10, h = n % 100;
    var few = d >= 2 && d <= 4 && !(h >= 12 && h <= 14);
    if (code === 'pl') return n === 1 ? 'one' : few ? 'few' : 'text';
    if (code === 'cs') return n === 1 ? 'one' : n >= 2 && n <= 4 ? 'few' : 'text';
    if (code === 'ru' || code === 'sr') return d === 1 && h !== 11 ? 'one' : few ? 'few' : 'text';
    if (code === 'lt') return h >= 11 && h <= 19 || d === 0 ? 'text' : d === 1 ? 'one' : 'few';
    if (code === 'ar') return n === 0 ? 'zero' : n === 1 ? 'one' : n === 2 ? 'two' : h >= 3 && h <= 10 ? 'few' : h >= 11 ? 'many' : 'text';
    return 'text';
  }

  // The words for the count in vars.n, which can come written out for reading, 1,234.
  function wordsFor(entry, code, vars) {
    if (!vars || vars.n === undefined) return entry.text;
    var n = String(vars.n).replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x660); })
      .replace(/\D(?=\d{3}(\D|$))/g, '');
    var form = /^\d+$/.test(n) ? entry[pluralForm(code, Number(n))] : null;
    return typeof form === 'string' ? form : entry.text;
  }

  // The key is what a translation is looked up by; the English is shown when
  // there is none, or when the one there was made from different words.
  function t(key, english, vars) {
    var entry = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : null;
    return fill(madeFrom(entry, english) ? wordsFor(entry, lang, vars) : english, vars);
  }

  // Markup text is written across lines like any other; compare it as it reads.
  function squash(s) {
    return String(s).replace(/\s+/g, ' ').replace(/^ | $/g, '');
  }

  // Text in the markup: data-t on the element holding it, data-t-title and the
  // like for an attribute. Nothing to do in English, which is already there.
  function apply(scope) {
    if (lang === 'en') return;
    var els = (scope || document).querySelectorAll('[data-t]');
    for (var i = 0; i < els.length; i++) {
      els[i].textContent = t(els[i].getAttribute('data-t'), squash(els[i].textContent));
    }
    var attrs = ['title', 'aria-label', 'placeholder'];
    for (var a = 0; a < attrs.length; a++) {
      var named = (scope || document).querySelectorAll('[data-t-' + attrs[a] + ']');
      for (var j = 0; j < named.length; j++) {
        var el = named[j];
        el.setAttribute(attrs[a], t(el.getAttribute('data-t-' + attrs[a]), squash(el.getAttribute(attrs[a]) || '')));
      }
    }
  }

  /*
   * Messages from the server - errors, and names such as a screen saver's -
   * come back in the page's language when it says which it is on its own
   * requests. English says nothing, and the server answers in English.
   */
  function tellServer() {
    if (lang === 'en') return;
    var send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      try { this.setRequestHeader('X-Glasshouse-Lang', lang); } catch (e) {}
      return send.apply(this, arguments);
    };
    if (root.fetch && root.Headers) {
      var fetch = root.fetch;
      root.fetch = function (input, init) {
        init = init || {};
        var headers = new root.Headers(init.headers || (input && input.headers) || {});
        headers.set('X-Glasshouse-Lang', lang);
        init.headers = headers;
        return fetch.call(this, input, init);
      };
    }
  }

  load();
  tellServer();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { apply(); });
  } else {
    apply();
  }

  root.t = t;
  root.I18N = { homeLanguageUrl: homeLanguageUrl, t: t, apply: apply, lang: function () { return lang; }, languages: LANGS, names: NAMES, stored: stored, choose: choose,
    // Whether a language covers this page in full: one that does not is
    // only used here once chosen.
    complete: function (code) { return covers(code, page()); } };
// Untyped for the type check, which does not know the two names added to it.
})(/** @type {any} */ (window));
