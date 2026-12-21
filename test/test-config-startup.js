// Run the server's startup settings and command-line processing without
// opening a listener or starting any TV services.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var source = fs.readFileSync(path.join(__dirname, '../server/tvweb.js'), 'utf8');
var start = source.indexOf('var CONFIG = {');
var end = source.indexOf('lunaTransport.setDebug(', start);
assert.ok(start >= 0 && end > start);
var startup = source.slice(start, end);
var primary = '/var/lib/tvweb/config.json';

function boot(saved, fallback, args) {
  var messages = [];
  function record(s) { messages.push(s); }
  function read(file) {
    var value = file === primary ? saved : fallback;
    if (value instanceof Error) throw value;
    if (value === undefined) {
      var err = new Error('missing');
      err.code = 'ENOENT';
      throw err;
    }
    return value;
  }
  var ctx = {
    console: { log: record, warn: record, error: record },
    fs: { lstatSync: read, readFileSync: read, statSync: function () { return { mode: 384 }; } },
    process: { argv: ['node', 'tvweb.js'].concat(args || []) },
    readJson: function () { return null; }
  };
  vm.runInNewContext(startup, ctx);
  assert.strictEqual(messages.join(' ').indexOf('private-value'), -1);
  return ctx;
}

var fresh = boot();
assert.strictEqual(fresh.configUnavailable, false);
assert.strictEqual(fresh.CONFIG.allowControl, true);
var local = boot(undefined, '{"host":"127.0.0.1"}');
assert.strictEqual(local.CONFIG_FILE, './config.json');
assert.strictEqual(local.CONFIG.host, '127.0.0.1');

function restricted(result) {
  assert.strictEqual(result.configUnavailable, true);
  assert.strictEqual(result.CONFIG.host, '127.0.0.1');
  assert.strictEqual(result.CONFIG.allowControl, false);
  assert.strictEqual(result.CONFIG.allowPower, false);
  assert.strictEqual(result.CONFIG.mqtt.enabled, false);
}
[new Error('private-value'), '{"token":"private-value",}', '[]', 'null', 'false',
 '{"host":""}', '{"token":false}', '{"allowControl":"false"}', '{"web":{"enabled":0}}'
].forEach(function (bad) {
  restricted(boot(bad, '{"host":"::"}', ['--host', '0.0.0.0']));
});
restricted(boot('{}', undefined, ['--config', 'missing.json']));
var repaired = boot('{"host":"127.0.0.1","token":"private-value","allowPower":false}');
assert.strictEqual(repaired.configUnavailable, false);
assert.strictEqual(repaired.CONFIG.token, 'private-value');
assert.strictEqual(repaired.CONFIG.allowControl, true);
assert.strictEqual(repaired.CONFIG.allowPower, false);
console.log('config: fresh, restricted and repaired startup passed');
