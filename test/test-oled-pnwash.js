/**
 * test/test-oled-pnwash.js - whether a panel cycle runs, from pnwash/state and jobScope (#2313)
 */
var assert = require('assert');
var fs = require('fs');

var files = {};
var origRead = fs.readFileSync;
fs.readFileSync = function (p) {
  if (String(p).indexOf('/mnt/lg/cmn_data/pnwash/') === 0) {
    if (!files.hasOwnProperty(p)) { var e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
    return files[p];
  }
  return origRead.apply(fs, arguments);
};
var oled = require('../server/lib/oled');

function running(state, jobScope) {
  files = {};
  if (state !== null) files['/mnt/lg/cmn_data/pnwash/state'] = state + '\n';
  if (jobScope !== null) files['/mnt/lg/cmn_data/pnwash/jobScope'] = jobScope + '\n';
  return oled.pnwashRunning();
}

// An OLED65E6V (webOS 3) keeps jobScope at 1 with the TV on and nothing running.
assert.strictEqual(running('0 1', '1'), false, 'E6, TV on: no cycle');
assert.strictEqual(running('2 1', '1'), true, 'E6, short cycle in standby');
// A C2 (webOS 9.2.2) has no jobScope.
assert.strictEqual(running('0 11', null), false, 'C2, TV on');
assert.strictEqual(running('2 11', null), true, 'C2, cycle running');
// Without a state file, jobScope is all there is.
assert.strictEqual(running(null, '1'), true, 'jobScope alone: running');
assert.strictEqual(running(null, '0'), false, 'jobScope alone: not running');
assert.strictEqual(running(null, null), false, 'neither file');

fs.readFileSync = origRead;
console.log('All pnwash tests passed.');
