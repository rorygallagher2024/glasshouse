// Run the installer with one file and stub transports. Stop at the first
// telnet probe, before any sockets, sleeps or TV commands.
var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');
var tmp = path.join(os.tmpdir(), 'glasshouse-deploy-' + process.pid);
var script = path.join(tmp, 'deploy.sh');
var source = fs.readFileSync(path.join(__dirname, '../server/deploy.sh'), 'utf8');
fs.mkdirSync(tmp);
fs.writeFileSync(script, source.replace(/^FILES="[^"]*"/m, 'FILES="tvweb.js"'));
fs.writeFileSync(path.join(tmp, 'tvweb.js'), '');
fs.writeFileSync(path.join(tmp, '50-tvweb.sh'), '');

var stubs = [
  'nc() { exit 23; }',
  'ssh() {',
  '  case "$*" in',
  '    *bundle.tar*) tar -tf - | grep -q config.seed.json || exit 12 ;;',
  '    *) cat >/dev/null; echo TVWEB_INSTALLED 1; echo TVWEB_WEB_LOCAL ;;',
  '  esac',
  '}'
].join('\n');

var cases = [
  // The result of a changed host key or refused login must reach the user.
  [false, '', 'ssh() { echo "SSH refused" >&2; return 255; }', 1, /SSH refused/],
  [false, '', 'ssh() { return 127; }', 1, /SSH transfer failed/],
  [false, 'config.json', '', 0, /dashboard answers only/],
  [true, 'config.json', '', 1, /unencrypted/],
  [true, 'config.fixture.json', '', 1, /unencrypted/],
  [true, '', '', 23, null]
];

function next() {
  if (!cases.length) {
    fs.readdirSync(tmp).forEach(function (name) { fs.unlinkSync(path.join(tmp, name)); });
    fs.rmdirSync(tmp);
    console.log('deploy: SSH and explicit telnet checks passed');
    return;
  }
  var item = cases.shift();
  var args = ['-c', stubs + '\n' + item[2] + '\nsource "$0"', script, 'fixture'];
  if (item[0]) args.push('--telnet');
  if (item[1]) fs.writeFileSync(path.join(tmp, item[1]), '{}');
  child.execFile('bash', args, { cwd: tmp }, function (err, out, errors) {
    if (item[1]) fs.unlinkSync(path.join(tmp, item[1]));
    assert.strictEqual(err ? err.code : 0, item[3], out + errors);
    if (item[4]) assert.ok(item[4].test(out + errors), out + errors);
    next();
  });
}
next();
