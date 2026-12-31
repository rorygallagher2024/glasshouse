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

// A TV that takes its time: each call is answered by hand.
var calls = [];
function answerNext() {
  var call = calls.shift();
  luna(call.uri, call.params, call.cb);
}
function slow(uri, params, cb) { calls.push({ uri: uri, params: params, cb: cb }); }
tv = { value: 120000, sets: [] };
stay.init({ luna: slow });
answerNext();
stay.hold();
answerNext();                       // read; the write that raises it is on its way
stay.release();
while (calls.length) answerNext();
assert.strictEqual(tv.value, 120000, 'let go before it was raised');
stay.hold();
while (calls.length) answerNext();
stay.release();
answerNext();                       // read; the write that puts it back is on its way
stay.hold();
while (calls.length) answerNext();
assert.ok(tv.value > 600000, 'held again before it was put back');
console.log('  \u2713 a hold and a release that overlap end with the last one');

// configd may not answer while the TV starts.
var realSetTimeout = global.setTimeout, waits = [];
global.setTimeout = function (fn, ms) { waits.push(ms); return realSetTimeout(fn, 0); };
stay.release();
while (calls.length) answerNext();
tv.value = raised;
stay.init({ luna: function (uri, params, cb) { if (waits.length < 2) return cb(null); luna(uri, params, cb); } });
realSetTimeout(function () {
  global.setTimeout = realSetTimeout;
  assert.deepEqual(waits, [30000, 30000]);
  assert.strictEqual(tv.value, 120000);
  console.log('  \u2713 no answer: asked again later');
  console.log('\nALL test-overlaystay.js assertions passed!');
}, 200);
