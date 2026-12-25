/**
 * test/test-deploy.js - this computer's config.json over telnet: sent only to
 * a TV that has none, with a line saying it went unencrypted.
 *
 * Runs deploy.sh with one file in its bundle, against a stand-in for nc that
 * answers as the TV's shell would. Strict ES5 and node 0.10 APIs.
 */
var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');

var tmp = path.join(os.tmpdir(), 'glasshouse-deploy-' + process.pid);
var script = path.join(tmp, 'deploy.sh');
var sent = path.join(tmp, 'sent');
var source = fs.readFileSync(path.join(__dirname, '../server/deploy.sh'), 'utf8');

fs.mkdirSync(tmp);
fs.writeFileSync(script, source.replace(/^FILES="[^"]*"/m, 'FILES="tvweb.js"'));
fs.writeFileSync(path.join(tmp, 'tvweb.js'), '');
fs.writeFileSync(path.join(tmp, '50-tvweb.sh'), '');

// The TV, over telnet. --telnet leaves out the look for SSH on port 22: with
// sleep stood in for, its probe would be stopped as it starts, when a Linux bash
// can still run the installer's own clean-up in it. ANSWER is what it says about its own
// config.json, and every line it is sent is kept.
var tv = [
  'sleep() { :; }',
  'nc() {',
  '  if [ "$1" = -z ]; then [ "$5" = 23 ]; return; fi',
  '  while IFS= read -r line; do',
  '    printf "%s\\n" "$line" >> "$SENT"',
  '    case "$line" in',
  '      PS1=*) echo __TVWEB_START__ ;;',
  // An echo of the question must not be taken for the answer.
  '      *_KEPT__*) echo "$line"; [ -z "$ANSWER" ] || echo "__TVWEB_CONFIG_${ANSWER}__" ;;',
  '      *__TVWEB_DONE__*) echo TVWEB_INSTALLED 1; echo TVWEB_WEB_LOCAL; echo __TVWEB_DONE__; return ;;',
  '    esac',
  '  done',
  '}'
].join('\n');

// [this computer's config, the TV's answer, whether it is sent]
var cases = [
  ['config.json', 'NONE', true],
  ['config.fixture.json', 'NONE', true],
  ['config.json', 'KEPT', false],
  ['config.json', '', false],
  ['', '', false]
];

function check(item, out, next) {
  var lines = fs.readFileSync(sent, 'utf8');
  var text = /<<'__TVWEB_B64__'\n([\s\S]*?)\n__TVWEB_B64__/.exec(lines)[1];
  var tar = typeof Buffer.from === 'function' && Buffer.from !== Uint8Array.from ? Buffer.from(text, 'base64') : new Buffer(text, 'base64');
  assert.strictEqual(tar.toString('binary').indexOf('config.seed.json') !== -1, item[2], 'in the bundle: ' + item);
  assert.strictEqual(tar.toString('binary').indexOf('private-value') !== -1, item[2], 'its contents: ' + item);
  assert.ok(tar.toString('binary').indexOf('tvweb.js') !== -1, 'the server is sent');
  // The TV checks the bundle against this sum, so it is that of the one sent.
  assert.ok(lines.indexOf(require('crypto').createHash('md5').update(tar).digest('hex')) !== -1, 'its sum: ' + item);
  assert.strictEqual(/sent unencrypted/.test(out), item[2], out);
  assert.strictEqual(/so yours was not sent/.test(out), !!item[0] && !item[1], out);
  assert.ok(/answers only on the TV itself/.test(out), out);
  assert.strictEqual(out.indexOf('__TVWEB_'), -1, out);
  next();
}

(function next() {
  if (!cases.length) {
    fs.readdirSync(tmp).forEach(function (name) { fs.unlinkSync(path.join(tmp, name)); });
    fs.rmdirSync(tmp);
    console.log('ALL test-deploy.js assertions passed!');
    return;
  }
  var item = cases.shift(), env = {};
  Object.keys(process.env).forEach(function (k) { env[k] = process.env[k]; });
  env.SENT = sent;
  env.ANSWER = item[1];
  if (item[0]) fs.writeFileSync(path.join(tmp, item[0]), '{"token":"private-value"}');
  fs.writeFileSync(sent, '');
  child.execFile('bash', ['-c', tv + '\nsource "$0"', script, 'fixture', '--telnet'], { cwd: tmp, env: env }, function (err, out, errors) {
    if (item[0]) fs.unlinkSync(path.join(tmp, item[0]));
    assert.ok(!err, out + errors);
    check(item, out, next);
  });
})();
