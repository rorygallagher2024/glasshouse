'use strict';
// The ConnMan HTTP-check overlay (#2244): when Glasshouse turns off LG's
// DNS-only online check, and the helper's rewrite of ConnMan's main.conf.
var fs = require('fs');
var assert = require('assert');
var vm = require('vm');
var path = require('path');
var childProcess = require('child_process');
var os = require('os');

var helper = path.join(__dirname, '../server/lib/connman-http.sh');
var source = fs.readFileSync(path.join(__dirname, '../server/lib/local-connectivity.js'), 'utf8');

// --- local-connectivity.js: when the helper is called -----------------------
var conf = '', existing = {}, calls = [], answer = 'ready';
var disk = {
  constants: { X_OK: 1 },
  accessSync: function () {},
  statSync: function () { throw Error('unavailable'); },
  readFileSync: function (name) {
    if (name === '/etc/connman/main.conf') return conf;
    throw Error(name);
  },
  existsSync: function (name) { return !!existing[name]; },
  promises: {}
};
var ctx = {
  exports: {}, __dirname: __dirname, process: Object.create(process), Buffer: Buffer,
  AbortController: AbortController, URL: URL, setTimeout: function () {}, clearTimeout: function () {},
  require: function (name) {
    if (name === 'fs') return disk;
    if (name === 'child_process') return { execFile: function () {}, execFileSync: function () { return ''; } };
    if (name === 'dns') return { promises: {} };
    return require(name);
  }
};
vm.createContext(ctx);
vm.runInContext(source, ctx);
ctx.connmanHttp = function (action) { calls.push(action); return answer; };

conf = '[General]\nIpv4StatusUrl=http://lgtvonline.lge.com/\nTakeDnsIpResolutionAsOnline=true\n';
assert.strictEqual(ctx.dnsOnlyCheck(), true, 'DNS-only under [General]');
conf = '[General]\nTakeDnsIpResolutionAsOnline = true \r\n';
assert.strictEqual(ctx.dnsOnlyCheck(), true, 'spaces and CRLF');
conf = '[General]\nTakeDnsIpResolutionAsOnline=false\n';
assert.strictEqual(ctx.dnsOnlyCheck(), false, 'already the HTTP check');
conf = '[General]\n#TakeDnsIpResolutionAsOnline=true\n';
assert.strictEqual(ctx.dnsOnlyCheck(), false, 'commented out');
conf = '[General]\nIpv4StatusUrl=x\n[Other]\nTakeDnsIpResolutionAsOnline=true\n';
assert.strictEqual(ctx.dnsOnlyCheck(), false, 'only [General] counts');

// No DNS-only check and no restart pending: nothing to do.
conf = '[General]\nTakeDnsIpResolutionAsOnline=false\n';
assert.strictEqual(ctx.prepareHttpCheck(), true);
assert.deepStrictEqual(calls, [], 'the helper is not run');

// DNS-only: the helper switches it, and the check waits while ConnMan restarts.
conf = '[General]\nTakeDnsIpResolutionAsOnline=true\n';
answer = 'restarting';
assert.strictEqual(ctx.prepareHttpCheck(), false, 'waits for the restart');
answer = 'ready';
assert.strictEqual(ctx.prepareHttpCheck(), true, 'goes on once ready');
assert.deepStrictEqual(calls, ['enable', 'enable']);
answer = 'something else';
assert.throws(function () { ctx.prepareHttpCheck(); }, /ConnMan HTTP mode unavailable/);

// The overlay already in place reads as false, but a pending restart is still followed.
calls = [];
conf = '[General]\nTakeDnsIpResolutionAsOnline=false\n';
existing['/run/glasshouse-connman-http/restart'] = true;
answer = 'ready';
assert.strictEqual(ctx.prepareHttpCheck(), true);
assert.deepStrictEqual(calls, ['enable'], 'a pending restart is checked');
existing = {};

// Restoring: only when the overlay exists.
calls = [];
assert.strictEqual(ctx.restoreHttpCheck(), false, 'nothing to restore');
assert.deepStrictEqual(calls, []);
existing['/run/glasshouse-connman-http'] = true;
answer = 'restored';
assert.strictEqual(ctx.restoreHttpCheck(), true);
assert.deepStrictEqual(calls, ['restore']);
existing = {};

// --- connman-http.sh ----------------------------------------------------------
var script = fs.readFileSync(helper, 'utf8');
var m = /rewrite\(\) \{\n\s*awk '([\s\S]*?)' "\$conf"/.exec(script);
assert(m, 'the rewrite program is found in connman-http.sh');
var program = m[1];
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connman-http-'));
function rewrite(text) {
  var file = path.join(dir, 'main.conf');
  fs.writeFileSync(file, text);
  var r = childProcess.spawnSync('awk', [program, file], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout };
}
var lg = '[General]\nIpv4StatusUrl=http://lgtvonline.lge.com/\nTakeDnsIpResolutionAsOnline=true\nEnableOnlineCheck=true\n';
var done = rewrite(lg);
assert.strictEqual(done.code, 0);
assert.strictEqual(done.out, lg.replace('TakeDnsIpResolutionAsOnline=true', 'TakeDnsIpResolutionAsOnline=false'),
  'only that option changes');
assert.strictEqual(rewrite('[General]\nTakeDnsIpResolutionAsOnline = true  \n').out,
  '[General]\nTakeDnsIpResolutionAsOnline = false\n', 'spacing before the value is kept');
assert.strictEqual(rewrite('[General]\nTakeDnsIpResolutionAsOnline=false\n').code, 2, 'already false: refused');
assert.strictEqual(rewrite('[General]\nIpv4StatusUrl=x\n').code, 2, 'missing: refused');
assert.strictEqual(rewrite('[General]\nTakeDnsIpResolutionAsOnline=true\nTakeDnsIpResolutionAsOnline=true\n').code, 2,
  'twice: refused');
assert.strictEqual(rewrite('[Other]\nTakeDnsIpResolutionAsOnline=true\n').code, 2, 'outside [General]: refused');
fs.rmSync(dir, { recursive: true, force: true });

// Not root: the helper refuses before touching anything.
if (process.getuid && process.getuid() !== 0) {
  var r = childProcess.spawnSync('/bin/sh', [helper, 'enable'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert(/Root required/.test(r.stderr), r.stderr);
}

console.log('All connman-http tests passed.');
