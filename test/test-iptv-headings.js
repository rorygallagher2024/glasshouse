/*
 * A provider's headings in its channel list are left out of search and
 * browse, but not a channel written the same way that names a guide.
 */
var assert = require('assert');
var worker = require('../server/lib/iptv-worker');

console.log('Running test-iptv-headings.js ...');

['### UK General ###', '=== SPORT ===', '***** DE | NEWS *****', '|| 4K ||', '*** Guidelines ***', '*** Programmers ***', '=== PROGRAMAS ===',
  '### Guiana ###'].forEach(function (name) {
  assert.strictEqual(worker._isHeading(name), true, name);
});
['*** DYN Programm Guide ***', '### EPG ###', '## Sky Programmübersicht ##', '*** Schedule ***', '*** TV Programme ***',
  '*** PROGRAMMGUIDE ***', '*** Gu\u00eda TV ***', '*** GU\u00cdA TV ***', '*** Guia TV ***', '*** Horario ***', '*** Hor\u00e1rios ***',
  '*** Programaci\u00f3n ***', '*** PROGRAMA\u00c7\u00c3O ***', '*** Programacao ***', 'Das Erste HD', 'BBC One'].forEach(function (name) {
  assert.strictEqual(worker._isHeading(name), false, name);
});
console.log('  \u2713 headings are left out, a channel written as one that names a guide is not');
console.log('ALL test-iptv-headings.js assertions passed!');
