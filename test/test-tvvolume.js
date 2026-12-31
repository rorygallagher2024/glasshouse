/**
 * test/test-tvvolume.js - the TV's own volume for webOS 11's overlay: followed
 * only while the sound goes to the TV's speakers alone, and drawn for a key,
 * also one at the end of the scale, but not for the state as it was
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var tvVolume = require('../server/lib/tvvolume');

console.log('Running test-tvvolume.js ...');

var subs, on, shown, follows;
function Subscription(uri, payload, ready, handlers) {
  this.uri = uri; this.payload = payload; this.handlers = handlers; this.running = false;
  subs.push(this);
}
Subscription.prototype.start = function () { this.running = true; };
Subscription.prototype.stop = function () { this.running = false; };

function start() {
  subs = []; shown = []; follows = [];
  on = true;
  tvVolume.init({ subscription: Subscription, enabled: function () { return on; },
    following: function (yes) { follows.push(yes); }, show: function (level, muted) { shown.push([level, muted]); } });
  follows = [];
  tvVolume.refresh();
}
// As an OLED55B6 (webOS 11.2.0) answers.
function says(changes) {
  var status = { volumeLimitable: true, activeStatus: true, maxVolume: 100, ossActivate: false, volumeLimiter: 'none', soundOutput: 'tv_speaker',
    volume: 5, dedicatedSpeakerConnected: false, mode: 'normal', externalDeviceControl: false, muteStatus: false, volumeSyncable: true, adjustVolume: true };
  Object.keys(changes || {}).forEach(function (k) { status[k] = changes[k]; });
  subs[subs.length - 1].handlers.message({ returnValue: true, volumeStatus: status });
}
function following() { return follows[follows.length - 1]; }

start();
assert.deepEqual([subs[0].uri, subs[0].payload, subs[0].running], ['com.webos.service.audio/master/getVolume', { subscribe: true }, true]);
says();
assert.strictEqual(following(), true);
assert.deepEqual(shown, [], 'the state as it was is not a key');
says({ volume: 6 });
says({ volume: 6, muteStatus: true });
says({ volume: 100 });
says({ volume: 100 });
assert.deepEqual(shown, [[6, false], [6, true], [100, false], [100, false]]);
console.log('  ✓ a changed level, a mute and a press at the end of the scale are drawn, the first message is not');

shown = [];
says({ volume: 100, activeStatus: false });
says({ volume: 90, activeStatus: false });
assert.deepEqual(shown, [], 'nor while the TV has its volume inactive');
['external_arc', 'bt_soundbar', 'headphone', 'tv_external_speaker'].forEach(function (output) {
  says({ soundOutput: output, volume: 20 });
  assert.strictEqual(following(), false, output);
  says({ soundOutput: output, volume: 21 });
});
says({ volume: 30 });
assert.strictEqual(following(), true);
assert.deepEqual(shown, [], 'the level another output leaves is not a key');
says({ adjustVolume: false });
assert.strictEqual(following(), false);
says({ volume: -1 });
assert.strictEqual(following(), false);
console.log('  ✓ only the TV\'s own speakers alone are followed, and only where the TV sets their level');

says({ volume: 7 });
subs[0].handlers.close();
assert.strictEqual(following(), false, 'LG\'s bar is back while the TV tells nothing');
says({ volume: 8 });
assert.deepEqual(shown, []);
subs[0].handlers.message({ returnValue: false });
assert.strictEqual(following(), true, 'a refusal changes nothing');
tvVolume.refresh();
assert.strictEqual(subs.length, 1, 'one subscription however often it is asked');
on = false;
tvVolume.refresh();
assert.strictEqual(subs[0].running, false);
assert.strictEqual(following(), false);
console.log('  ✓ a closed subscription and the setting switched off give LG\'s bar back');
console.log('test-tvvolume.js passed');
