/* The web readout and absolute-set support are independent on HDMI ARC. */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var js = fs.readFileSync(path.join(__dirname, '../server/assets/ui/readouts.js'), 'utf8');
var from = js.indexOf('    const arc = /^(external_arc');
var to = js.indexOf("    q('mute').classList.toggle('on', muted);", from);
assert.ok(from >= 0 && to > from, 'run the web stats readout code');
var readout = js.slice(from, to);
function draw(stats) {
  var nodes = {};
  function get(key) {
    if (nodes[key]) return nodes[key];
    return (nodes[key] = {
      classList: { toggle: function () {} }, style: {}, buttons: [{}, {}],
      setAttribute: function () {}, querySelectorAll: function () { return this.buttons; }
    });
  }
  vm.runInNewContext(readout, {
    d: stats, q: get, getLease: function () { return undefined; },
    volDragging: false, volSettleUntil: 0, asleep: false, muted: false,
    t: function (_, fallback) { return fallback; }
  });
  return nodes;
}
var arc = { volume: 16, muted: false, volume_control: 'level', sound: { output_raw: 'external_arc' } };
var n = draw(arc);
assert.strictEqual(n.vol.textContent, '—', 'do not label an unsynced TV-side number as the ARC level');
assert.strictEqual(n['vol-slider'].disabled, true);
assert.strictEqual(n['vol-slider'].value, 0, 'the disabled slider does not keep the TV-side value');
assert.strictEqual(n['vol-steps'].hidden, false);
arc.arc_receiver = { level: 28, muted: false };
n = draw(arc);
assert.strictEqual(n.vol.textContent, '28', 'the Remote rocker mirrors the CEC number');
assert.strictEqual(n['hdr-vol-val'].textContent, '28');
assert.strictEqual(n['vol-slider'].disabled, true, 'a readable level is not a settable level');
arc.arc_receiver = { level: null, muted: true };
assert.strictEqual(draw(arc).vol.textContent, 'MUTED', 'mute does not require a numeric level');
arc.arc_receiver = null;
arc.arc_volume_syncable = true;
n = draw(arc);
assert.strictEqual(n['vol-slider'].disabled, false, 'genuinely synchronized receiver still accepts a direct level');
assert.strictEqual(n.vol.textContent, '16');
arc.sound.output_raw = 'tv_speaker';
arc.arc_receiver = { level: 28, muted: true };
assert.strictEqual(draw(arc).vol.textContent, '16', 'ordinary outputs ignore ARC data');
console.log('test-arc-web-readouts.js passed');
