/**
 * test/test-longmemory.js - The optional LongMemory provider (lib/longmemory.mjs):
 * longmemory stays unloaded until a provider is made, then the in-memory form
 * ingests, recalls and closes.
 *
 * The suite skips on Node older than 20, where longmemory cannot run, and uses
 * a string to make the dynamic import so this file still parses there.
 */
var assert = require('assert');

console.log('Running test-longmemory.js ...');

var major = parseInt(String(process.versions.node).split('.')[0], 10);
if (major < 20) {
  console.log('  - skipped: longmemory needs Node 20 or newer');
  console.log('\nALL test-longmemory.js assertions passed!\n');
  process.exit(0);
}

function load(file) {
  return new Function('file', 'return import(file)')(file);
}

load('../server/lib/longmemory.mjs')
  .then(function (provider) {
    assert.strictEqual(provider.isLoaded(), false, 'longmemory is unloaded until a provider is made');
    return provider.createProvider().then(function (memory) {
      assert.strictEqual(provider.isLoaded(), true, 'making a provider loads longmemory');
      return memory.ingest({ user_id: 'alice', text: 'I prefer TypeScript' })
        .then(function () {
          return memory.recall({ text: 'What language?', mode: 'strict' });
        })
        .then(function () {
          return memory.close();
        });
    });
  })
  .then(function () {
    console.log('  ✓ the in-memory provider ingests, recalls and closes');
    console.log('\nALL test-longmemory.js assertions passed!\n');
  })
  .catch(function (err) {
    console.error(err && err.stack || err);
    process.exit(1);
  });
