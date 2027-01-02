var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

// readouts.js runs in a modern browser, not the TV's legacy Node runtime.
if (Number(process.versions.node.split('.')[0]) < 16) {
  console.log('test-refresh-rate-ui.js: browser renderer skipped on legacy Node');
  process.exit(0);
}

var context = {
  q: function () { return {}; },
  t: function (key, english) { return english; }
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/readouts.js'), 'utf8'), context);

// Every frame's top left corner, from its path: M x y, then up by v.
function corners(hz) {
  return context.refreshFrames(hz).split('M').slice(1).map(function (frame) {
    var m = /^([\d.]+) ([\d.]+)v(-[\d.]+)l63 33\.6v44l-[\d.]+ -[\d.]+$/.exec(frame);
    assert.ok(m, 'a whole frame: ' + frame);
    return { x: Number(m[1]), y: Number(m[2]) + Number(m[3]) };
  });
}

[[24, 2], [50, 5], [60, 6], [100, 10], [120, 12], [144, 14], [165, 17], [1, 1]].forEach(function (rate) {
  var frames = corners(rate[0]);
  var last = frames[frames.length - 1];
  assert.strictEqual(frames.length, rate[1], rate[0] + ' Hz draws a frame for every 10 Hz');
  assert.ok(Math.abs(last.x - 76) < 0.11 && Math.abs(last.y - 3.2) < 0.21, rate[0] + ' Hz ends at the same depth');
});

var html = fs.readFileSync(path.join(__dirname, '../server/assets/ui.html'), 'utf8');
var box = html.slice(html.indexOf('id="refreshblock"'), html.indexOf('id="remoteblock"'));
assert.ok(/id="refresh-frames"/.test(box) && /id="refresh-hz"/.test(box), 'the drawing is beside the rate');
assert.ok(/\btitle="[^"]+"\s+data-t-title="metrics\.refresh\.sub"/.test(box), 'what the rate means shows on hover');
assert.ok(!/data-t="metrics\.refresh\.sub"/.test(box), 'and is not written out as well');

// The lamp over Room light brightens with the reading, and is never quite out or past full.
var light = html.slice(html.indexOf('id="luxblock"'), html.indexOf('id="refreshblock"'));
assert.ok(/id="lux-glow"/.test(light) && /id="lux"/.test(light), 'the lamp is beside the reading');
var shares = [0, 3, 30, 300, 3000].map(function (lux) { return context.lightShare(lux); });
assert.ok(shares.every(function (s, i) { return !i || s > shares[i - 1]; }), 'more light is a stronger lamp: ' + shares);
assert.ok(shares[0] === 0 && shares[4] === 1, 'from none to full: ' + shares);
console.log('test-refresh-rate-ui.js passed');
