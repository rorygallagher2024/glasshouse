/**
 * test/test-error-box.js - A failure is shown in the dashboard's error box,
 * never as plain text (docs/development/dashboard-design.md)
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-error-box.js ...');

if (parseInt(process.versions.node.split('.')[0], 10) < 8) {
  console.log('  - skipped: UI files use async/await (needs Node 8+)');
  process.exit(0);
}

var dir = path.join(__dirname, '../server/assets/ui');
var context = vm.createContext({ token: '' });
vm.runInContext(fs.readFileSync(path.join(dir, 'format.js'), 'utf8'), context);

assert.strictEqual(context.errorBox('the install failed: <b>x</b>'),
  '<div class="err-note" role="alert">The install failed: &lt;b&gt;x&lt;/b&gt;</div>');
assert.strictEqual(context.errorBox('no space', 'Clock & co was not installed.'),
  '<div class="err-note" role="alert"><b>Clock &amp; co was not installed.</b>No space</div>');

var writes = 0, html = '';
var note = { querySelector: function () { return html ? { textContent: 'No space' } : null; } };
Object.defineProperty(note, 'innerHTML', { set: function (v) { writes++; html = v; } });
context.noteError(note, 'no space');
context.noteError(note, 'no space');
assert.strictEqual(writes, 1, 'the same error is not written again');
context.noteError(note, 'no network');
assert.strictEqual(writes, 2, 'another error is');
context.noteError(null, 'no space');
console.log('  - the box escapes its text, and is not written again for the same error');

var plain = [];
fs.readdirSync(dir).filter(function (f) { return /\.js$/.test(f); }).forEach(function (f) {
  fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach(function (line, i) {
    if (/\.(textContent|innerHTML) = .*\b(e|err)\.message\b/.test(line) && !/errorBox\(/.test(line)) plain.push(f + ':' + (i + 1) + ' ' + line.trim());
  });
});
assert.deepStrictEqual(plain, [], 'show a failure with noteError() or errorBox() (server/assets/ui/format.js):\n' + plain.join('\n'));
console.log('  - no file writes an error as plain text');
