/**
 * test/test-i18n-plurals.js - a count takes the form its language has for it,
 * alike on a page and in the server's messages, and by Unicode's own rules.
 */
// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var say = require('../server/lib/say');

console.log('Running test-i18n-plurals.js ...');

var ROOT = path.join(__dirname, '..');
var SRC = fs.readFileSync(path.join(ROOT, 'server', 'assets', 'i18n.js'), 'utf8');
var EN = '{n} channels';
// The forms check-strings.py lets each language have.
var FORMS = JSON.parse(/^PLURAL_FORMS = (\{.*\})$/m.exec(fs.readFileSync(path.join(ROOT, 'scripts', 'check-strings.py'), 'utf8'))[1]);

function page(lang, dict) {
  var win = {
    navigator: { languages: [lang], language: lang },
    location: { pathname: '/', search: '?lang=' + lang },
    localStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
    document: { readyState: 'complete', documentElement: { setAttribute: function () {} },
      querySelectorAll: function () { return []; }, addEventListener: function () {} },
    XMLHttpRequest: function () {
      this.open = function () {};
      this.send = function () { this.status = 200; this.responseText = JSON.stringify(dict); };
    }
  };
  win.window = win;
  vm.runInNewContext(SRC, win);
  return function (n) { return win.I18N.t('x.count', EN, { n: n }); };
}

var dir = path.join(os.tmpdir(), 'i18n-plurals-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
process.on('exit', function () {
  fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
  fs.rmdirSync(dir);
});
var langs = ['es'].concat(Object.keys(FORMS));
langs.forEach(function (lang) {
  var entry = { text: 'text {n}', from: EN };
  (FORMS[lang] || []).forEach(function (f) { entry[f] = f + ' {n}'; });
  fs.writeFileSync(path.join(dir, lang + '.json'), JSON.stringify({ 'x.count': entry }));
});
say.init(dir);

function server(lang, n) {
  return JSON.parse(say.translateBody(JSON.stringify({ message: say.msg('x.count', EN, { n: n }) }), lang)).message;
}

// Node has them from 10; the TV's own never does.
var Rules = typeof Intl !== 'undefined' && /** @type {any} */ (Intl).PluralRules;
var compared = 0;
langs.forEach(function (lang) {
  var show = page(lang, JSON.parse(fs.readFileSync(path.join(dir, lang + '.json'), 'utf8')));
  var known = Rules && Rules.supportedLocalesOf([lang]).length ? new Rules(lang) : null;
  var used = {};
  for (var n = 0; n <= 1130; n++) {
    var got = show(n);
    used[got.split(' ')[0]] = true;
    assert.strictEqual(server(lang, n), got, lang + ' ' + n + ': the server and the page agree');
    if (!known) continue;
    var form = known.select(n);
    assert.strictEqual(got, ((FORMS[lang] || []).indexOf(form) !== -1 ? form : 'text') + ' ' + n, lang + ' ' + n);
    compared++;
  }
  (FORMS[lang] || []).forEach(function (f) { assert.ok(used[f], lang + ' uses ' + f); });
  // Written out for reading, in the ways browsers do.
  ['1,002', '1.002', '1 002', '1\u00a0002', '1\u202f002', '1\u2019002', '\u0661\u066c\u0660\u0660\u0662'].forEach(function (s) {
    assert.strictEqual(show(s).split(' ')[0], show(1002).split(' ')[0], lang + ' ' + s);
    assert.strictEqual(server(lang, s), show(s));
  });
  ['1.5', '2,5', 'many', ''].forEach(function (s) { assert.strictEqual(show(s), 'text ' + s, lang + ' ' + s); });
});
console.log('  \u2713 the form for each count in ' + langs.length + ' languages, on the page and from the server' +
  (compared ? ', as Unicode has it for ' + compared : ''));

// One with some of its forms, or none, shows its text for the rest.
var some = page('pl', { 'x.count': { text: '{n} kanałów', few: '{n} kanały', from: EN } });
assert.strictEqual(some(1), '1 kanałów');
assert.strictEqual(some(3), '3 kanały');
assert.strictEqual(page('pl', { 'x.count': { text: 'Kanały: {n}', from: EN } })(3), 'Kanały: 3');
assert.strictEqual(page('pl', { 'x.count': { text: '{n} kanałów', few: '{n} kanały', from: '{n} stations' } })(3), '3 channels', 'made from other English');
console.log('  \u2713 text stands in for a form left out');
console.log('ALL test-i18n-plurals.js assertions passed!\n');
