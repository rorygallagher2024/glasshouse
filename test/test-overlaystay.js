// server/lib/overlaystay.js: LG's two-minute limit on overlays, raised only while one is being watched.
var assert = require('assert');
var stay = require('../server/lib/overlaystay');

var KEY = 'com.webos.surfacemanager.userActivityTimeout';
var tv = { value: 120000, sets: [] };
function luna(uri, params, cb) {
  if (/getConfigs$/.test(uri)) {
    var configs = {};
    if (tv.value !== undefined) configs[KEY] = tv.value;
    return cb({ returnValue: true, configs: configs });
  }
  tv.value = params.configs[KEY];
  tv.sets.push(tv.value);
  cb({ returnValue: true });
}

console.log('Running test-overlaystay.js ...');

stay.init({ luna: luna });
assert.deepEqual(tv.sets, [], 'nothing is set at the start');
stay.hold();
stay.hold();
assert.strictEqual(tv.sets.length, 1);
assert.ok(tv.value > 600000, 'longer than the longest card');
stay.release();
stay.release();
assert.strictEqual(tv.value, 120000);
assert.strictEqual(tv.sets.length, 2);
console.log('  \u2713 raised for a hold, LG\'s value back after it');

tv.value = 300000;
stay.hold();
stay.release();
assert.strictEqual(tv.value, 300000);
console.log('  \u2713 a value the TV had of its own comes back');

tv.value = 120000;
stay.hold();
var raised = tv.value;
stay.release();
tv.value = raised;
stay.init({ luna: luna });
assert.strictEqual(tv.value, 120000);
console.log('  \u2713 one a stopped server left raised is put back as it starts');

tv = { value: undefined, sets: [] };
stay.hold();
stay.release();
assert.deepEqual(tv.sets, []);
console.log('  \u2713 a TV without the setting is left alone');

console.log('\nALL test-overlaystay.js assertions passed!');
