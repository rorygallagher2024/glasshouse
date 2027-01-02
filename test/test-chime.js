/**
 * test/test-chime.js - the sound with notifications and camera cards: the
 * dashboard's switch, a message's own "sound" over it, and when none plays.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var chime = require('../server/lib/chime');
var controls = require('../server/lib/controls');

console.log('Running test-chime.js ...');

var config = { allowControl: true }, played = [], can = true, busy = false, tvOn = true;
chime.init({
  config: config,
  tvOn: function () { return tvOn; },
  tvSpeaker: {
    soundAvailable: function (cb) { cb(can); },
    isPlaying: function () { return busy; },
    playSound: function (file, cb) { played.push(path.basename(file)); cb(''); }
  }
});
function plays(sound) { played = []; chime.play(sound); return played.length; }

assert.strictEqual(plays(), 0, 'off unless switched on');
assert.strictEqual(plays(true), 1, 'true plays it with the switch off');
['chime', 'doorbell', 'alert', 'ping'].forEach(function (n) {
  assert.strictEqual(plays(n), 1, n + ' plays with the switch off');
  assert.strictEqual(played[0], n + '.flac', n + ' plays its own sound');
});
plays(true); assert.strictEqual(played[0], 'chime.flac', 'true is the default');
assert.strictEqual(chime.soundFor(' Doorbell '), 'doorbell', 'capitals and spaces are let through');
config.notificationSound = true;
assert.strictEqual(plays(), 1, 'the switch plays it');
assert.strictEqual(played[0], 'chime.flac', 'the switch plays the default');
[false, 'false', 'False', 'off', 0].forEach(function (v) { assert.strictEqual(plays(v), 0, v + ' is silent with the switch on'); });
config.notificationSound = false;
['true', 'True', 'on', 1].forEach(function (v) { assert.strictEqual(plays(v), 1, v + ' plays'); });
console.log('  \u2713 a message\'s "sound" goes before the switch');

['dorbell', 'constructor', '../../etc/passwd'].forEach(function (v) {
  assert.strictEqual(chime.soundFor(v), 'chime', v + ' falls back to the chime');
});
Object.keys(chime.SOUNDS).forEach(function (n) {
  var head = fs.readFileSync(path.join(chime.DIR, chime.SOUNDS[n]));
  assert.strictEqual(head.toString('binary', 0, 4), 'fLaC', n + ' is there');
  // The bits a sample has, in the file's header. paplay plays 24 as white noise (webOS 4.4.3 and 9.2.2).
  assert.strictEqual(((head[20] & 1) << 4 | head[21] >> 4) + 1, 16, n + ' is 16-bit');
});
console.log('  \u2713 an unknown name plays the chime, and every sound has its file, in 16-bit');

busy = true; assert.strictEqual(plays(true), 0, 'not over a voice reply'); busy = false;
tvOn = false; assert.strictEqual(plays(true), 0, 'not with the TV off'); tvOn = true;
can = false; assert.strictEqual(plays(true), 0, 'not where the TV cannot'); can = true;
console.log('  \u2713 silent over a voice reply, with the TV off and where it cannot play');

assert.deepEqual(chime.parseNotice(':washer: Done'), { text: ':washer: Done', sound: undefined });
assert.deepEqual(chime.parseNotice('{"message": "Done", "sound": true}'), { text: 'Done', sound: true });
assert.deepEqual(chime.parseNotice('{"message": 21}'), { text: '21', sound: undefined });
['{not json', '{"a": 1}', '[1]', ''].forEach(function (v) {
  assert.deepEqual(chime.parseNotice(v), { text: v, sound: undefined }, v + ' is shown as sent');
});
console.log('  \u2713 a notification is plain text or JSON with a message');

var saved = null, answer = null;
controls.init({ config: config, luna: function () {}, writeSettings: function (v, cb) { saved = v; cb(null); } });
controls.doControl('notificationSound', 'on', function (r) { answer = r; });
assert.deepEqual([saved, answer, chime.enabled()], [{ notificationSound: true }, { ok: true, on: true }, true]);
controls.doControl('notificationSound', false, function (r) { answer = r; });
assert.deepEqual([saved.notificationSound, answer.on, chime.enabled()], [undefined, false, false]);
console.log('  \u2713 the switch is saved, and used at once');

console.log('ALL test-chime.js assertions passed!');
