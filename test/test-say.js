/**
 * test/test-say.js - Server messages come back in the page's language
 */

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');

var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'say-')) : path.join(os.tmpdir(), 'say-' + process.pid);
if (!fs.existsSync(dir)) fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'es.json'), JSON.stringify({
  'srv.power.on': { text: 'Encendida', from: 'On' },
  'srv.saver.clock': { text: 'Reloj', from: 'Clock' },
  'srv.update.failed': { text: 'La actualización falló: {error}', from: 'The update failed: {error}' },
  'srv.daemon.uploadd': { text: 'Cargador de diagnósticos', from: 'Diagnostics uploader' },
  'srv.privacy.running': { text: '{name} en marcha', from: '{name} is running' },
  'srv.blank': { text: ' \t\u00a0', from: 'Not connected' },
  'srv.old': { text: 'Viejo', from: 'Old words' },
  'srv.list': { text: '{items} y {last}', from: '{items} and {last}' },
  'srv.consent.acceptedUnder': { text: 'Aceptado en {agreements}.', from: 'Accepted under {agreements}.' }
}));

fs.writeFileSync(path.join(dir, 'pt-br.json'), JSON.stringify({
  'srv.power.on': { text: 'Ligada', from: 'On' }
}));

var say = require('../server/lib/say');
var msg = say.msg;
say.init(dir);

console.log('Running test-say.js ...');

// 1. msg() is the plain English, so the server and Home Assistant are unchanged
var on = msg('srv.power.on', 'On');
var failed = msg('srv.update.failed', 'The update failed: {error}', { error: 'disk full' });
var running = msg('srv.privacy.running', '{name} is running', { name: msg('srv.daemon.uploadd', 'Diagnostics uploader') });
var stale = msg('srv.old', 'New words');
assert.strictEqual(on, 'On');
assert.strictEqual(failed, 'The update failed: disk full');
assert.strictEqual(running, 'Diagnostics uploader is running');
console.log('  ✓ msg() returns the English, filled in');

// 2. The page's language comes from its header, and only one with a file
assert.strictEqual(say.langOf({ headers: { 'x-glasshouse-lang': 'es' } }), 'es');
assert.strictEqual(say.langOf({ headers: { 'x-glasshouse-lang': 'pt-br' } }), 'pt-br');
assert.strictEqual(say.langOf({ headers: { 'x-glasshouse-lang': 'fr' } }), null);
assert.strictEqual(say.langOf({ headers: {} }), null);
console.log('  ✓ the language is the one a page asked for, if there is a file');

// 3. Display fields are translated; values, and anything msg() did not make, are not
var body = JSON.stringify({
  ok: false, error: failed,
  powerState: { raw: 'On', label: on },
  modes: [{ id: 'clock', label: msg('srv.saver.clock', 'Clock') }, { id: 'x', label: 'Clock radio' }],
  items: [{ label: running }],
  note: stale
});
assert.strictEqual(JSON.parse(say.translateBody(JSON.stringify({ label: on }), 'pt-br')).label, 'Ligada');
var out = JSON.parse(say.translateBody(body, 'es'));
assert.strictEqual(out.error, 'La actualización falló: disk full');
assert.strictEqual(out.powerState.label, 'Encendida');
assert.strictEqual(out.powerState.raw, 'On', 'a raw value reading the same as a message is left alone');
assert.strictEqual(out.modes[0].label, 'Reloj');
assert.strictEqual(out.modes[1].label, 'Clock radio');
assert.strictEqual(out.items[0].label, 'Cargador de diagnósticos en marcha', 'a message inside a message is translated too');
console.log('  ✓ display fields are translated, raw values and other text are not');

// An app or an input keeps its name where it reads the same as a message
var named = JSON.parse(say.translateBody(JSON.stringify({
  apps: [
    { id: 'be.example.clock', title: 'Clock', note: on },
    { id: 'com.webos.app.hdmi1', name: 'Clock' },
    { id: 'com.tvweb.addon.clock', name: 'Clock' },
    { id: 'com.tvweb.clock', title: 'Clock' },
    { id: 'com.webos.app.livetv', title: 'Clock' },
    { id: 'media:clock', title: 'Clock' },
    { key: 'recent', id: 'be.example.clock', title: 'Clock' },
    { id: 'clock', title: 'Clock' }
  ]
}), 'es')).apps;
assert.deepEqual(named.map(function (a) { return a.title || a.name; }),
  ['Clock', 'Clock', 'Clock', 'Reloj', 'Reloj', 'Reloj', 'Reloj', 'Reloj']);
assert.strictEqual(named[0].note, 'Encendida', 'the rest of an app\'s row is translated');
console.log('  ✓ an app\'s or an input\'s own name is never translated');

// 4. A translation made from different English is not used
assert.strictEqual(out.note, 'New words');
var blank = say.msg('srv.blank', 'Not connected');
assert.strictEqual(say.forLocale(blank, 'es'), 'Not connected');
assert.strictEqual(say.textForLocale('srv.blank', blank, 'es'), 'Not connected');
console.log('  ✓ an outdated translation leaves the English');

// 5. English, or a body that is not JSON, goes out as it came
assert.strictEqual(say.translateBody(body, null), body);
assert.strictEqual(say.translateBody('not json', 'es'), 'not json');
console.log('  ✓ English and non-JSON bodies are untouched');

// 6. A list's joining word is a message too; the TV's own names are left alone
var names = say.list(['Términos', 'Privacidad', 'Anuncios']);
assert.strictEqual(names, 'Términos, Privacidad and Anuncios');
assert.strictEqual(say.list(['Solo']), 'Solo');
var detail = msg('srv.consent.acceptedUnder', 'Accepted under {agreements}.', { agreements: names });
var translated = JSON.parse(say.translateBody(JSON.stringify({ detail: detail }), 'es'));
assert.strictEqual(translated.detail, 'Aceptado en Términos, Privacidad y Anuncios.');
console.log('  ✓ a sentence built from a list is translated, joining word and all');

// 7. A toast, with no page to translate it, in the TV's language
var failed = msg('srv.update.failed', 'The update failed: {error}', { error: 'disk full' });
assert.strictEqual(say.forLocale(failed, 'es_ES'), 'La actualización falló: disk full');
assert.strictEqual(say.forLocale(failed, 'pt-BR'), failed, 'a region with its own file and no entry stays in English');
assert.strictEqual(say.forLocale(failed, 'en_GB'), failed);
assert.strictEqual(say.forLocale(failed, ''), failed);
console.log('  ✓ a message for the TV follows the TV\'s language');

// 8. A language file is read when it is first asked for, once, and not at start
var dir2 = dir + '-lazy';
if (!fs.existsSync(dir2)) fs.mkdirSync(dir2);
fs.writeFileSync(path.join(dir2, 'it.json'), 'not read yet');
fs.writeFileSync(path.join(dir2, 'sv.json'), '{ broken');
var reads = [];
var readFileSync = fs.readFileSync;
fs.readFileSync = function (f) { reads.push(path.basename(String(f))); return readFileSync.apply(fs, arguments); };
say.init(dir2);
assert.deepStrictEqual ? assert.deepStrictEqual(reads, []) : assert.deepEqual(reads, []);
// Written after the start: the start read nothing, so the first use sees this.
fs.writeFileSync(path.join(dir2, 'it.json'), JSON.stringify({ 'srv.power.on': { text: 'Accesa', from: 'On' } }));
say.define('srv.saver.lazy', 'Lazy clock', { it: 'Orologio pigro' });
assert.strictEqual(say.forLocale(on, 'en_GB'), on);
assert.strictEqual(reads.length, 0, 'English reads no file');
assert.strictEqual(say.langOf({ headers: { 'x-glasshouse-lang': 'it' } }), 'it');
assert.strictEqual(JSON.parse(say.translateBody(JSON.stringify({ label: on }), 'it')).label, 'Accesa');
assert.strictEqual(JSON.parse(say.translateBody(JSON.stringify({ label: 'Lazy clock' }), 'it')).label, 'Orologio pigro',
  'a translation given before the file was read is kept');
assert.strictEqual(say.forLocale(on, 'it_IT'), 'Accesa');
assert.strictEqual(reads.filter(function (f) { return f === 'it.json'; }).length, 1, 'read once');
var errors = console.error;
console.error = function () {};
assert.strictEqual(say.langOf({ headers: { 'x-glasshouse-lang': 'sv' } }), null, 'a file that does not parse is no language');
assert.strictEqual(say.translateBody(JSON.stringify({ label: on }), 'sv'), JSON.stringify({ label: on }));
console.error = errors;
assert.strictEqual(reads.filter(function (f) { return f === 'sv.json'; }).length, 1, 'tried once');
fs.readFileSync = readFileSync;
console.log('  ✓ each language file is read on first use, once');

// 9. Czech, from the repository's own file: the header, the TV's locale in each
// spelling, and English where a message has changed
var czechDir = path.join(__dirname, '..', 'server', 'assets', 'i18n');
var cs = JSON.parse(fs.readFileSync(path.join(czechDir, 'cs.json'), 'utf8'));
var csKey = Object.keys(cs).filter(function (k) { return /^srv\./.test(k) && cs[k].from.indexOf('{') < 0 && cs[k].from !== cs[k].text; })[0];
say.init(czechDir);
var csEnglish = say.msg(csKey, cs[csKey].from);
assert.strictEqual(say.langOf({ headers: { 'x-glasshouse-lang': 'cs' } }), 'cs');
assert.strictEqual(say.langOf({ headers: { 'x-glasshouse-lang': 'CS' } }), 'cs');
assert.strictEqual(JSON.parse(say.translateBody(JSON.stringify({ message: csEnglish }), 'cs')).message, cs[csKey].text);
['cs_CZ', 'cs-CZ', 'cs'].forEach(function (locale) {
  assert.strictEqual(say.forLocale(csEnglish, locale), cs[csKey].text, locale);
});
var csChanged = say.msg(csKey, cs[csKey].from + ' and more');
assert.strictEqual(say.forLocale(csChanged, 'cs_CZ'), csChanged, 'changed English stays English');
console.log('  ✓ Czech server messages follow the header and the TV\'s locale');

// 10. Uncompacted files hash "from", drop browser-only prefixes, and keep server and test prefixes
var dir3 = dir + '-compact';
if (!fs.existsSync(dir3)) fs.mkdirSync(dir3);
fs.writeFileSync(path.join(dir3, 'de.json'), JSON.stringify({
  'srv.compact.msg': { text: 'Meldung', from: 'Notice' },
  'srv.compact.count': { text: '{n} Elemente', one: '{n} Element', from: '{n} items' },
  'x.count': { text: '{n} Testwerte', one: '{n} Testwert', from: '{n} values' },
  'metrics.title': { text: 'Metriken', from: 'Metrics' },
  'tv.heading': { text: 'Fernseher', from: 'TV' },
  'home.tv.guide': { text: 'TV-Programm', from: 'TV guide' },
  'apps.install.title': { text: 'Installieren', from: 'Install' },
  'audio.output.title': { text: 'Audioausgabe', from: 'Audio output' },
  'home.now.lastWatched': { text: 'Zuletzt gesehen', from: 'Last watched' },
  'apps.remoteKeys.numberPadLocked': { text: 'Ziffernblock gesperrt', from: 'Number pad locked' },
  'audio.bt.connectWait': { text: 'Verbinde mit {name}', from: 'Connecting to {name}' }
}));
say.init(dir3);
var deNotice = say.msg('srv.compact.msg', 'Notice');
var deChanged = say.msg('srv.compact.msg', 'Other notice');
var deMetrics = say.msg('metrics.title', 'Metrics');
var deTv = say.msg('tv.heading', 'TV');
var deTest = say.msg('x.count', '{n} values', { n: 2 });
assert.strictEqual(say.forLocale(deNotice, 'de_DE'), 'Meldung');
assert.strictEqual(say.forLocale(deChanged, 'de_DE'), deChanged, 'changed English stays English after hashing from');
assert.strictEqual(say.forLocale(deTest, 'de_DE'), '2 Testwerte', 'non-browser test prefix stays available');
assert.strictEqual(say.forLocale(deMetrics, 'de_DE'), 'Metrics', 'browser-only prefix metrics is skipped');
assert.strictEqual(say.forLocale(deTv, 'de_DE'), 'TV', 'browser-only prefix tv is skipped');
assert.strictEqual(say.textForLocale('home.tv.guide', 'TV guide', 'de_DE'), 'TV guide', 'browser-only home subkey is skipped');
assert.strictEqual(say.textForLocale('apps.install.title', 'Install', 'de_DE'), 'Install', 'browser-only apps subkey is skipped');
assert.strictEqual(say.textForLocale('audio.output.title', 'Audio output', 'de_DE'), 'Audio output', 'browser-only audio subkey is skipped');
assert.strictEqual(say.textForLocale('home.now.lastWatched', 'Last watched', 'de_DE'), 'Zuletzt gesehen', 'server home subkey is kept');
assert.strictEqual(say.textForLocale('apps.remoteKeys.numberPadLocked', 'Number pad locked', 'de_DE'), 'Ziffernblock gesperrt', 'server apps subkey is kept');
assert.strictEqual(say.textForLocale('audio.bt.connectWait', 'Connecting to {name}', 'de_DE'), 'Verbinde mit {name}', 'server audio subkey is kept');
console.log('  ✓ dict loading hashes "from" and skips browser-only prefixes and subkeys');

// 11. Guard: every literal key used on the server is kept by say._keepsKey()
var serverRoot = path.join(__dirname, '..', 'server');
var serverFiles = [path.join(serverRoot, 'tvweb.js')];
fs.readdirSync(path.join(serverRoot, 'lib')).forEach(function (f) {
  if (/\.js$/.test(f)) serverFiles.push(path.join(serverRoot, 'lib', f));
});
var keyRe = /\b(?:msg|textForLocale|define)\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g;
serverFiles.forEach(function (file) {
  var src = fs.readFileSync(file, 'utf8');
  var m;
  while ((m = keyRe.exec(src))) {
    assert.ok(say._keepsKey(m[1]),
      path.basename(file) + ' uses key "' + m[1] + '" excluded from say.js');
  }
});
console.log('  ✓ no server module uses a key excluded from say.js');

console.log('ALL test-say.js assertions passed!\n');
