/**
 * test/test-appvpn.js - the VPN for an app: what GlassTunnel's Luna service is
 * asked, how its answers reach the dashboard, and Glasshouse Home's wait
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var appvpn = require('../server/lib/appvpn');

console.log('Running test-appvpn.js ...');

var SERVICE = 'io.github.nougat00.glasstunnel.service/';
var dir = path.join(os.tmpdir(), 'tvweb-appvpn-' + process.pid);
var asked = [], reply, hold = null;
function luna(uri, payload, cb) {
  asked.push([uri.replace(SERVICE, ''), payload]);
  if (hold) hold = function () { cb(reply); }; else cb(reply);
}
function fresh() {
  asked = [];
  hold = null;
  reply = { returnValue: true, active: 'home', apps: { youtube: 'films' }, uploaded: 'x', profiles: [
    { id: 'films', name: 'Films', networks: [], state: 'connected', used: true, wide: true, down: 5, up: 6 },
    { id: 'home', name: 'Home', networks: ['192.168.50.0/24'], state: 'off', used: false, wide: false, down: 0, up: 0, problem: 'Nie da się.' }] };
  appvpn.init({ luna: luna, serviceDir: dir, launchWaitMs: 60 });
}
var called;
function note(r) { called = r; }

fresh();
appvpn.start();
appvpn.status('pl', note);
assert.strictEqual(called, null);
called = false;
appvpn.beforeLaunch('youtube', function () { called = true; });
assert.strictEqual(called, true);
assert.strictEqual(asked.length, 0);
console.log('  ✓ without GlassTunnel nothing is asked');

fs.mkdirSync(dir);
fresh();
appvpn.status('pl', note);
assert.deepEqual(asked, [['status', { lang: 'pl' }]]);
assert.deepEqual(called, { ok: true, apps: { youtube: 'films' }, rest: 'home', profiles: [
  { id: 'films', name: 'Films', networks: [], state: 'connected', used: true, wide: true, down: 5, up: 6, error: '' },
  { id: 'home', name: 'Home', networks: ['192.168.50.0/24'], state: 'off', used: false, wide: false, down: 0, up: 0, error: 'Nie da się.' }] });
appvpn.status('"; x', note);
assert.deepEqual(asked.pop(), ['status', {}]);
reply = null;
appvpn.status('', note);
assert.strictEqual(called.ok, false);
assert.ok(/GlassTunnel did not answer/.test(JSON.stringify(called.error)));
reply = { returnValue: true, error: 'Turn on root access.' };
appvpn.status('', note);
assert.deepEqual(called, { ok: false, error: 'Turn on root access.' });
console.log('  ✓ its profiles and choices, in the language asked for, or why there are none');

fresh();
appvpn.change({ action: 'app', id: 'youtube', profile: 'home' }, 'de', note);
assert.deepEqual(asked.pop(), ['assign', { app: 'youtube', id: 'home', lang: 'de' }]);
appvpn.change({ action: 'app', profile: 'films' }, '', note);
assert.deepEqual(asked.pop(), ['assign', { app: '', id: 'films' }]);
reply.error = 'Profile not found.';
appvpn.change({ action: 'app', id: 'youtube' }, '', note);
assert.deepEqual(asked.pop(), ['assign', { app: 'youtube', id: '' }]);
assert.strictEqual(called.ok, false);
assert.strictEqual(called.error, 'Profile not found.');
assert.strictEqual(called.profiles.length, 2);
[{ action: 'app', id: 'a b' }, { action: 'app', id: 'youtube', profile: '../x' }, { action: 'delete', id: 'home' }, null].forEach(function (body) {
  appvpn.change(body, '', note);
  assert.deepEqual(called, { ok: false, error: 'bad request' });
});
assert.strictEqual(asked.length, 0);
console.log('  ✓ a choice is passed on, and nothing else can be asked');

fresh();
reply.url = 'http://192.0.2.5:4000/key/';
appvpn.change({ action: 'add' }, '', note);
assert.deepEqual(asked.pop(), ['upload', {}]);
assert.strictEqual(called.url, reply.url);
reply.url = 'https://192.0.2.5/key/';
appvpn.change({ action: 'add' }, '', note);
assert.strictEqual(called.url, reply.url);
console.log('  ✓ GlassTunnel says where new files go');

['javascript:alert(1)', 'JavaScript:alert(1)//http://x', 'data:text/html,x', 'file:///etc/passwd', '//192.0.2.5/', ' http://192.0.2.5/',
  'http://192.0.2.5/a b', 'http://192.0.2.5/\n', 'http://192.0.2.5/\u0000', 'java\tscript:alert(1)', 'http://', '', null, undefined, ['http://192.0.2.5/']].forEach(function (url) {
  reply.url = url;
  appvpn.change({ action: 'add' }, '', note);
  assert.strictEqual(called.ok, false, 'refused: ' + url);
  assert.ok(!('url' in called));
  assert.ok(/GlassTunnel did not answer/.test(JSON.stringify(called.error)));
});
console.log('  ✓ only an http or https address is passed on');

fresh();
appvpn.start();
asked = [];
called = 0;
function opened() { called++; }
appvpn.beforeLaunch('netflix', opened);
appvpn.beforeLaunch('constructor', opened);
assert.strictEqual(called, 2);
assert.strictEqual(asked.length, 0);
hold = true;
appvpn.beforeLaunch('youtube', opened);
assert.deepEqual(asked, [['prepare', { app: 'youtube', wait: 60 }]]);
assert.strictEqual(called, 2, 'waits');
hold();
assert.strictEqual(called, 3);
hold = true;
appvpn.beforeLaunch('youtube', opened);
setTimeout(function () {
  assert.strictEqual(called, 4, 'not for long');
  hold();
  assert.strictEqual(called, 4, 'once');
  console.log('  ✓ Home waits for an app\'s VPN, but not for long');
  fs.rmdirSync(dir);
  console.log('test-appvpn.js: all passed');
}, 150);
