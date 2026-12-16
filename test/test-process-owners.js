'use strict';
var assert = require('assert');
var env = require('./mocks/mock-env').createMockEnv();
env.install();
var telemetry = require('../server/lib/telemetry');
var reply, replaced = true, onLookup, calls = 0;
telemetry.init({
  home: { LG_HOME: 'com.webos.app.home', replacesLgHome: function () { return replaced; } },
  luna: function (uri, params, cb) {
    if (uri !== 'com.webos.applicationManager/running') return cb(null);
    calls++;
    if (onLookup) onLookup();
    cb(reply);
  }
});
function start(pid, tick) {
  env.files['/proc/' + pid + '/stat'] = pid + ' (WebAppMgr) S ' + new Array(19).join('0 ') + tick;
}
function rows(lines, samples) {
  var r = telemetry.parseProcesses(lines.join('\n'), true), result;
  telemetry.labelProcesses(r, samples, function (out) { result = out.top; });
  return result;
}

var system = rows([
  '3623 8192 WebAppMgr /usr/bin/WebAppMgr --path=/usr/palm/applications/com.webos.app.browser',
  '2176 4096 surface-manager /usr/bin/surface-manager-starfish',
  '2594 2048 WebAppMgr /usr/bin/WebAppMgr --type=zygote'
]);
assert.strictEqual(system[0].shared, true);
assert.strictEqual(system[1].shared, true);
assert.strictEqual(system[2].shared, undefined);
assert.strictEqual(calls, 0);

var renderer = ['4346 4096 WebAppMgr /usr/bin/WebAppMgr --type=renderer'];
start(4346, 21);
reply = { running: [{ id: 'com.tvweb.homebar', webprocessid: '4346', processid: '3623' }] };
assert.strictEqual(rows(renderer)[0].appName, 'Glasshouse Bar');
assert.strictEqual(rows(renderer, {4346: {start: '21'}})[0].appName, 'Glasshouse Bar');
reply.running.push({ id: 'other', webprocessid: 4346 });
var shared = rows(renderer)[0];
assert.strictEqual(shared.shared, true);
assert.strictEqual(shared.appName, undefined);
reply = { running: [{ id: 'com.webos.app.home', appType: 'web', processid: '4346' }] };
assert.strictEqual(rows(renderer)[0].appName, 'Glasshouse Home');
replaced = false;
assert.strictEqual(rows(renderer)[0].appName, 'com.webos.app.home');
reply = { running: [{ id: 'com.tvweb.dashboard', webprocessid: 4346 }] };
assert.strictEqual(rows(renderer)[0].appName, 'Glasshouse');
onLookup = function () { start(4346, 22); };
assert.strictEqual(rows(renderer)[0].appName, undefined);
assert.strictEqual(rows(renderer, {4346: {start: '21'}})[0].appName, undefined);
reply = null;
assert.deepEqual(rows(renderer), [{pid: 4346, name: 'WebAppMgr (renderer)', mb: 4}]);
var before = {procs: {4346: {start: '21', ticks: 3}}};
var after = {procs: {4346: {start: '22', ticks: 12}}};
assert.deepEqual(telemetry.cpuProcessRows(before, after, 100).rows, []);
env.restore();
console.log('  ✓ renderer ownership, shared processes, missing data and recycled PIDs');
