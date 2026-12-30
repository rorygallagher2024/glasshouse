'use strict';
// A key set to Sound output (lib/soundkey.js): the ticked outputs in turn,
// quick presses, one that fails, and the preferred output leaving it alone.
var assert = require('assert');
var soundKey = require('../server/lib/soundkey');

var toasts = [], sets = [], chosen = [], now = 'tv_speaker', reads = [], hold = false;
var config = { allowControl: true, soundOutputButton: ['tv_speaker', 'external_arc', 'headphone'] };
soundKey.init({
  config: config,
  luna: function (uri, p, cb) {
    assert.deepEqual(p, { category: 'sound', keys: ['soundOutput'] });
    var answer = function () { cb({ returnValue: true, settings: { soundOutput: now } }); };
    if (hold) reads.push(answer); else answer();
  },
  control: function (action, id, cb) {
    assert.strictEqual(action, 'soundOutput');
    sets.push({ id: id, done: function (ok) { if (ok) now = id; cb({ ok: ok }); } });
  },
  toast: function (text) { toasts.push(text); },
  chosen: function (id) { chosen.push(id); },
  offered: function (cb) { cb(['tv_speaker', 'external_optical', 'external_arc', 'wow_cast']); }
});
function ids() { return sets.map(function (s) { return s.id; }); }

soundKey.press();
assert.deepEqual([ids(), toasts, chosen], [['external_arc'], ['HDMI ARC'], ['external_arc']]);
sets[0].done(true);
soundKey.press(); sets[1].done(true);
soundKey.press(); sets[2].done(true);
assert.deepEqual(ids(), ['external_arc', 'headphone', 'tv_speaker'], 'round to the first again');
console.log('  \u2713 each press moves to the next ticked output and names it');

// While the sound is moving, a press goes further along, and only the last is set next.
sets = []; toasts = [];
soundKey.press(); soundKey.press(); soundKey.press();
assert.deepEqual([ids(), toasts], [['external_arc'], ['HDMI ARC', 'Headphone / AUX', 'TV Speaker']]);
sets[0].done(true);
assert.deepEqual(ids(), ['external_arc', 'tv_speaker']);
sets[1].done(true);
assert.strictEqual(sets.length, 2);
sets = []; toasts = []; hold = true;
soundKey.press(); soundKey.press();
reads[0]();
assert.deepEqual([ids(), toasts], [['headphone'], ['Headphone / AUX']], 'a press before the TV said what is in use counts too');
sets[0].done(true); hold = false;
console.log('  \u2713 quick presses go further along, and the last one named is set');

// One in use that is not ticked, and another name for a ticked one.
sets = []; now = 'external_optical'; soundKey.press();
assert.deepEqual(ids(), ['tv_speaker']); sets[0].done(true);
sets = []; now = 'internal'; soundKey.press();
assert.deepEqual(ids(), ['external_arc']); 
toasts = []; sets[0].done(false);
assert.deepEqual(toasts, ['The TV did not change the sound output.']);
sets = []; soundKey.press(); assert.strictEqual(sets.length, 1, 'a failure does not stop the next press'); sets[0].done(true);
console.log('  \u2713 an output that is not ticked, an older name, and a change the TV refuses');

soundKey.choices(function (list) {
  assert.deepEqual(list, [
    { id: 'tv_speaker', title: 'TV Speaker', on: true }, { id: 'external_optical', title: 'Optical', on: false },
    { id: 'external_arc', title: 'HDMI ARC', on: true }, { id: 'headphone', title: 'Headphone / AUX', on: true }
  ]);
});
sets = []; toasts = [];
config.soundOutputButton = ['tv_speaker']; soundKey.press();
delete config.soundOutputButton; soundKey.press();
assert.deepEqual([sets.length, toasts.length, /at least two/.test(toasts[0])], [0, 2, true]);
config.allowControl = false; config.soundOutputButton = ['tv_speaker', 'headphone']; soundKey.press();
assert.deepEqual([sets.length, toasts.length], [0, 2]);
console.log('  \u2713 the outputs to tick, and nothing set without two of them or with controls off');
