// The TV runs the helper only through the supplied command runner.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var child = require('child_process');
var feature = require('../server/lib/fullscreen');
var pending, opted = false, mounted = false;
var files = {
  readFileSync: function () { return 'VERSION_ID="5.6.2"\n'; },
  existsSync: function (name) { return /enabled$/.test(name) ? opted : mounted; }
};
function command(file, args, options, cb) {
  assert.strictEqual(file, '/bin/sh');
  assert.strictEqual(path.basename(args[0]), 'fullscreen.sh');
  assert.ok(!pending);
  pending = { action: args[1], cb: cb };
}
function finish(action, error, result) {
  assert.strictEqual(pending.action, action);
  var cb = pending.cb;
  pending = null;
  cb(error, result);
}
function ok(result) { assert.strictEqual(result, true); }
function refused(result) { assert.strictEqual(result, false); }
feature.init({ fs: files, execFile: command, uptime: function () { return 60; } });
assert.strictEqual(feature.status(), null);
feature.set(true, refused);
finish('boot', null, 'off\n');
assert.strictEqual(feature.status(), false);
feature.set('true', refused);
feature.set(true, ok);
feature.set(false, refused);
mounted = opted = true;
finish('on', null, 'on\n');
assert.strictEqual(feature.status(), true);
feature.set(false, refused);
feature.uninstall(refused);
finish('off', new Error('busy'));
assert.strictEqual(feature.status(), true);
feature.uninstall(refused);
finish('remove', new Error('busy'));
feature.set(false, ok);
mounted = opted = false;
finish('off', null, 'off');
assert.strictEqual(feature.status(), false);
feature.set(true, refused);
finish('on', new Error('firmware mismatch'));
assert.strictEqual(feature.status(), null);
feature.set(true, refused);
opted = true;
feature.uninstall(ok);
finish('remove', null, 'off');
feature.set(true, refused);

// Exercise the helper's decisions in a disposable directory. Substitute
// every TV operation before running it, including the shell's built-in kill.
var source = fs.readFileSync(path.join(__dirname, '../server/lib/fullscreen.sh'), 'utf8');
var decision = source.slice(source.indexOf('restore() {'));
assert.ok(decision.indexOf('restore() {') === 0);
decision = decision.replace(/kill -HUP/g, 'notify').replace('/var/lib/webosbrew/init.d/75-gh-wipe', '"$dir/other-hook"');
var identity = source.match(/node -e '([\s\S]*?)' "\$info"/);
assert.ok(identity);
var accepts = new Function('process', identity[1]);
var tv = { firmwareVersion: '04.64.00', boardType: 'O20_DVB_EU', sdkVersion: '5.6.2', returnValue: true };
function checkIdentity(code) {
  accepts({ argv: ['node', JSON.stringify(tv)], exit: function (result) { assert.strictEqual(result, code); } });
}
checkIdentity(0);
Object.keys(tv).forEach(function (key) {
  var saved = tv[key];
  tv[key] = null;
  checkIdentity(1);
  tv[key] = saved;
});
var mocks = [
  'set -eu',
  'dir=$(mktemp -d)',
  'trap \'rm -rf "$dir"\' EXIT',
  'tmp=$dir/run; flag=$dir/enabled; target=$dir/target; aliaspath=$dir/alias',
  'export dir tmp flag target aliaspath',
  'cat > "$dir/test" <<\'SCRIPT\'',
  'set -eu',
  'pidoflsm() { cat "$dir/current"; }',
  'ready() { [ "$pid" = "$(pidoflsm)" ] && [ "$pid" -gt 1 ]; }',
  'flock() { [ "$3" = 9 ] && [ ! -e "$dir/busy" ]; }',
  'responds() { [ ! -e "$tmp/unhealthy" ]; }',
  'verified() { [ ! -e "$dir/mismatch" ]; }',
  'stock_files() { [ ! -e "$target" ]; }',
  'owned() { [ -f "$1" ] && cmp -s "$tmp/setting" "$1"; }',
  'mount() { cp "$2" "$3"; cp "$2" "$aliaspath"; }',
  'umount() { rm "$target" "$aliaspath"; }',
  'notify() { echo "$1" >> "$dir/signals"; }',
  'sleep() { if [ -f "$dir/fail" ]; then touch "$tmp/unhealthy"; fi; }',
  decision, 'SCRIPT',
  'run() { /bin/sh "$dir/test" "$@"; }',
  'echo 17 > "$dir/current"',
  'test "$(run boot)" = off && test ! -f "$target" || exit 1',
  'touch "$dir/other-hook"; if run on; then exit 1; fi; rm "$dir/other-hook"',
  'touch "$dir/mismatch"; if run on; then exit 1; fi',
  'rm "$dir/mismatch"; echo foreign > "$target"; if run on; then exit 1; fi',
  'test "$(cat "$target")" = foreign; test ! -f "$dir/signals"; rm "$target"',
  'test "$(run on)" = on; test -f "$flag"; grep -q \'"wiperTime":25\' "$target"',
  'test "$(run boot)" = on; test "$(cat "$dir/signals")" = 17',
  'run stop; test ! -f "$target"; test -f "$flag"',
  'run boot; test -f "$target"; run off; test ! -f "$target"; test ! -f "$flag"',
  'touch "$dir/fail"; if run on; then exit 1; fi',
  'test ! -f "$target"; test ! -f "$flag"; rm "$dir/fail" "$tmp/unhealthy"',
  'run remove; test ! -f "$tmp/pid"',
  'run on; echo 18 > "$dir/current"; touch "$dir/busy"',
  'if run off; then exit 1; fi; test -f "$target"; rm "$dir/busy"',
  'run off; test "$(tail -1 "$dir/signals")" = 18; test ! -f "$tmp/pid"',
  'run on; echo 19 > "$dir/current"; touch "$dir/mismatch"',
  'if run remove; then exit 1; fi; test -f "$tmp/pid"; test "$(tail -1 "$dir/signals")" = 18',
  'rm "$dir/mismatch"; run remove; test "$(tail -1 "$dir/signals")" = 19',
  'test ! -f "$target"; test ! -f "$flag"; test ! -f "$tmp/pid"',
  'run on; run remove; test ! -f "$target"; test ! -f "$flag"'
];
child.execFile('/bin/sh', ['-c', mocks.join('\n')], function (err, out, stderr) {
  assert.ifError(err && new Error(stderr || err.message));
  console.log('test-fullscreen.js passed');
});
