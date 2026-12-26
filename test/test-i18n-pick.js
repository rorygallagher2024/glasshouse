/**
 * test/test-i18n-pick.js - which language server/assets/i18n.js picks: the
 * browser's, unless it is translated only in part and does not cover the page
 * (PARTIAL), and one chosen or asked for in the address whatever it covers
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-i18n-pick.js ...');

var SRC = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'i18n.js'), 'utf8');

// i18n.js run as a page would, with the browser's language, its stored choice
// and the page's address; it returns the I18N it sets up.
function load(opts) {
  var store = {};
  if (opts.stored) store.lang = opts.stored;
  var win = {
    navigator: { languages: opts.languages || [opts.browser], language: opts.browser },
    location: { pathname: opts.page, search: opts.search || '' },
    localStorage: {
      getItem: function (k) { return store.hasOwnProperty(k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    },
    document: {
      readyState: 'complete',
      documentElement: { setAttribute: function () {} },
      querySelectorAll: function () { return []; },
      addEventListener: function () {}
    },
    XMLHttpRequest: function () {
      this.open = function () {};
      this.send = function () { this.status = opts.status || 200; this.responseText = opts.file || '{}'; };
    }
  };
  if (opts.onTv !== undefined) win.GLASSHOUSE_LANG = opts.onTv;
  win.window = win;
  vm.runInNewContext(opts.src || SRC, win);
  return win.I18N;
}

load.hash = function (english) {
  var h = 0x811c9dc5;
  for (var i = 0; i < english.length; i++) {
    h ^= english.charCodeAt(i);
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
  }
  return h.toString(36);
};

var HOME = '/assets/home.html', TV = '/assets/dashboard.html', WEB = '/';

var languages = ['en-GB'];
var home = load({ browser: 'en-GB', languages: languages, page: HOME, search: '?t=42' });
assert.strictEqual(home.homeLanguageUrl(''), '');
assert.strictEqual(home.homeLanguageUrl('en_US'), '');
languages[0] = 'de-DE'; // The browser can change before the page has redrawn.
assert.strictEqual(home.homeLanguageUrl('de_DE'), HOME + '?t=42&menuLang=de');
var german = load({ browser: 'en-GB', page: HOME, search: '?t=42&menuLang=de' });
assert.strictEqual(german.lang(), 'de');
assert.strictEqual(german.homeLanguageUrl('de_AT'), '');
assert.strictEqual(german.homeLanguageUrl('en_GB'), HOME + '?t=42&menuLang=en');
assert.strictEqual(home.homeLanguageUrl('pt_BR'), HOME + '?t=42&menuLang=pt-br');
assert.strictEqual(load({ page: HOME, stored: 'fr' }).homeLanguageUrl('de_DE'), '');
assert.strictEqual(load({ page: HOME, search: '?lang=es' }).homeLanguageUrl('de_DE'), '');
assert.strictEqual(load({ page: HOME, search: '?menuLang=de', status: 404 }).homeLanguageUrl('de_DE'), '');
assert.strictEqual(load({ page: WEB, browser: 'en', search: '?menuLang=de' }).lang(), 'en');

// No language is partial now, so one is made so here: German, covering Glasshouse Home and nothing else.
var NONE_PARTIAL = 'var PARTIAL = {};';
assert.ok(SRC.indexOf(NONE_PARTIAL) !== -1, 'no language is partial');
var PART = SRC.replace(NONE_PARTIAL, "var PARTIAL = { de: ['home'] };");
assert.strictEqual(load({ src: PART, browser: 'de-DE', page: HOME }).lang(), 'de', 'Glasshouse Home, which it covers');
assert.strictEqual(load({ src: PART, browser: 'de-DE', page: WEB }).lang(), 'en', 'not the dashboard, which it does not');
assert.strictEqual(load({ src: PART, browser: 'de-DE', page: TV }).lang(), 'en', 'nor the TV app');
console.log('  ✓ a partial language is picked from the browser only on the pages it covers');

assert.strictEqual(load({ src: PART, browser: 'de-DE', page: WEB, stored: 'de' }).lang(), 'de', 'chosen in the list');
assert.strictEqual(load({ src: PART, browser: 'en-US', page: WEB, search: '?lang=de' }).lang(), 'de', 'asked for in the address');
console.log('  ✓ chosen, or asked for in the address, it is used on every page');

// A complete language follows the browser on every page.
[HOME, TV, WEB].forEach(function (p) {
  assert.strictEqual(load({ browser: 'de-DE', page: p }).lang(), 'de', p);
  assert.strictEqual(load({ browser: 'es-ES', page: p }).lang(), 'es', p);
  assert.strictEqual(load({ browser: 'fr-FR', page: p }).lang(), 'fr', p);
  assert.strictEqual(load({ browser: 'vi-VN', page: p }).lang(), 'vi', p);
});
assert.strictEqual(load({ browser: 'xx-XX', page: WEB }).lang(), 'en', 'a language without a file');
console.log('  ✓ a complete language follows the browser everywhere');

// The server's word for the language chosen on the TV app, on the TV's own pages.
[HOME, TV].forEach(function (p) {
  assert.strictEqual(load({ browser: 'fr-FR', page: p, onTv: 'en' }).lang(), 'en', p);
  assert.strictEqual(load({ browser: 'fr-FR', page: p, onTv: 'de', stored: 'es' }).lang(), 'de', p);
  assert.strictEqual(load({ browser: 'fr-FR', page: p, onTv: 'de' }).stored(), 'de', p);
});
assert.strictEqual(load({ browser: 'fr-FR', page: HOME, onTv: '', stored: 'es' }).lang(), 'fr', 'the TV\'s own, whatever its browser has saved');
assert.strictEqual(load({ browser: 'fr-FR', page: WEB, onTv: '', stored: 'es' }).lang(), 'es', 'but not on the web dashboard');
assert.strictEqual(load({ browser: 'fr-FR', page: WEB, onTv: 'en' }).lang(), 'fr', 'the web dashboard opened on the TV keeps its own');
console.log('  ✓ the language chosen on the TV app is used on the TV\'s own pages');

// A language with its region is its own: other regions are not given it.
assert.strictEqual(load({ browser: 'pt-BR', page: WEB }).lang(), 'pt-br', 'its region, as the browser writes it');
assert.strictEqual(load({ browser: 'pt-PT', page: WEB }).lang(), 'pt', 'another region of the language');
assert.strictEqual(load({ browser: 'en-US', page: WEB, search: '?lang=pt-br' }).lang(), 'pt-br', 'asked for in the address');
assert.strictEqual(load({ browser: 'en-US', page: WEB, stored: 'pt-br' }).lang(), 'pt-br', 'chosen in the list');
assert.strictEqual(load({ browser: 'es-MX', page: WEB }).lang(), 'es', 'a region with no file of its own is the language');
console.log('  ✓ a language with its region is picked whole');

var web = load({ browser: 'en-GB', page: WEB });
assert.strictEqual(load({ src: PART, browser: 'en-GB', page: WEB }).complete('de'), false, 'the list marks a partial language on the dashboard');
assert.strictEqual(web.complete('de'), true);
assert.strictEqual(web.complete('es'), true);
assert.strictEqual(web.names.de, 'Deutsch');
assert.strictEqual(web.complete('vi'), true);
assert.strictEqual(web.names.vi, 'Tiếng Việt');
console.log('  ✓ the list knows which languages are partial');

// Czech is complete: it follows the browser on every page, with or without a region.
[HOME, TV, WEB].forEach(function (p) {
  assert.strictEqual(load({ browser: 'cs-CZ', page: p }).lang(), 'cs', p);
  assert.strictEqual(load({ browser: 'cs', page: p }).lang(), 'cs', p);
});
assert.strictEqual(load({ browser: 'en-US', page: WEB, search: '?lang=cs' }).lang(), 'cs', 'asked for in the address');
assert.strictEqual(load({ browser: 'en-US', page: WEB, search: '?lang=cs_CZ' }).lang(), 'cs', 'a locale written with an underscore');
assert.strictEqual(load({ browser: 'cs-CZ', page: WEB, search: '?lang=xx' }).lang(), 'en', 'a language without a file is English');
assert.strictEqual(load({ browser: 'en-US', page: WEB, stored: 'cs' }).lang(), 'cs', 'chosen in the list');
assert.strictEqual(load({ browser: 'cs-CZ', page: WEB, stored: 'en' }).lang(), 'en', 'English chosen over a Czech browser');
assert.strictEqual(load({ browser: 'cs-CZ', page: WEB, stored: 'es' }).lang(), 'es', 'another language chosen over a Czech browser');
assert.strictEqual(load({ browser: 'cs-CZ', page: WEB, stored: 'auto' }).lang(), 'cs', 'back to the language of the browser');
assert.strictEqual(load({ browser: 'cs-CZ', page: WEB, stored: 'xx' }).lang(), 'cs', 'a stored code with no file is ignored');
var czech = load({ browser: 'en-GB', page: WEB });
assert.strictEqual(czech.complete('cs'), true);
assert.strictEqual(czech.names.cs, 'Čeština');
czech.choose('cs');
assert.strictEqual(czech.stored(), 'cs', 'the choice is kept');
czech.choose('auto');
assert.strictEqual(czech.stored(), 'auto', 'and given up');
console.log('  ✓ Czech is picked from the browser, the address or the list, and left again');

// The catalogue as the page reads it: the real file, then one in the released
// package's form, a missing key, changed English, a file that is not there or broken.
var catalogue = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'i18n', 'cs.json'), 'utf8');
var entries = JSON.parse(catalogue);
var keys = Object.keys(entries);
var key = keys.filter(function (k) { return entries[k].from.indexOf('{') < 0 && entries[k].from !== entries[k].text; })[0];
var cs = load({ browser: 'cs-CZ', page: WEB, file: catalogue });
assert.strictEqual(cs.t(key, entries[key].from), entries[key].text, 'translated');
assert.strictEqual(cs.t('no.such.key', 'Some English'), 'Some English', 'a missing key stays English');
assert.strictEqual(cs.t(key, entries[key].from + ' (new)'), entries[key].from + ' (new)', 'changed English stays English');
assert.strictEqual(cs.t('x', '{n} items', { n: 3 }), '3 items');
var fillKey = keys.filter(function (k) { return /\{n\}/.test(entries[k].from) && !/\{(?!n\})/.test(entries[k].from); })[0];
assert.strictEqual(cs.t(fillKey, entries[fillKey].from, { n: 7 }), entries[fillKey].text.replace(/\{n\}/g, '7'), 'a placeholder is filled in Czech');
var packed = {};
keys.forEach(function (k) { packed[k] = { text: entries[k].text, h: load.hash(entries[k].from) }; });
var small = load({ browser: 'cs-CZ', page: WEB, file: JSON.stringify(packed) });
assert.strictEqual(small.t(key, entries[key].from), entries[key].text, 'the packaged form translates');
assert.strictEqual(small.t(key, entries[key].from + ' (new)'), entries[key].from + ' (new)', 'and drops a translation of other English');
var blanks = load({ browser: 'cs-CZ', page: WEB, file: JSON.stringify({
  edit: { from: 'Edit', text: '' },
  count: { h: load.hash('{n} items'), text: ' \t\u00a0' }
}) });
assert.strictEqual(blanks.t('edit', 'Edit'), 'Edit');
assert.strictEqual(blanks.t('count', '{n} items', { n: 3 }), '3 items');
var broken = load({ browser: 'cs-CZ', page: WEB, file: '{ broken' });
assert.strictEqual(broken.lang(), 'en', 'a catalogue that does not parse leaves English');
assert.strictEqual(broken.t(key, entries[key].from), entries[key].from);
var gone = load({ browser: 'cs-CZ', page: WEB, status: 404, file: 'Not found' });
assert.strictEqual(gone.t(key, entries[key].from), entries[key].from, 'a catalogue that is not there leaves English');
console.log('  ✓ Czech text, and English where the catalogue lacks, outdates or fails');

// Lithuanian is complete: it follows the browser on every page.
[HOME, TV, WEB].forEach(function (p) {
  assert.strictEqual(load({ browser: 'lt-LT', page: p }).lang(), 'lt', p);
});
assert.strictEqual(load({ browser: 'en-US', page: WEB, search: '?lang=lt' }).lang(), 'lt', 'asked for in the address');
assert.strictEqual(web.complete('lt'), true);
assert.strictEqual(web.names.lt, 'Lietuvių');
console.log('  ✓ Lithuanian is picked from the browser or the address');

// Serbian is complete: it follows the browser on every page.
[HOME, TV, WEB].forEach(function (p) {
  assert.strictEqual(load({ browser: 'sr-RS', page: p }).lang(), 'sr', p);
});
assert.strictEqual(load({ browser: 'en-US', page: WEB, search: '?lang=sr' }).lang(), 'sr', 'asked for in the address');
assert.strictEqual(web.complete('sr'), true);
assert.strictEqual(web.names.sr, 'Srpski');
console.log('  ✓ Serbian is picked from the browser or the address');

// Dutch is complete: it follows the browser on every page.
[HOME, TV, WEB].forEach(function (p) {
  assert.strictEqual(load({ browser: 'nl-NL', page: p }).lang(), 'nl', p);
});
assert.strictEqual(load({ browser: 'en-US', page: WEB, search: '?lang=nl' }).lang(), 'nl', 'asked for in the address');
assert.strictEqual(web.complete('nl'), true);
assert.strictEqual(web.names.nl, 'Nederlands');
console.log('  ✓ Dutch is picked from the browser or the address');

console.log('ALL test-i18n-pick.js assertions passed!');
