/**
 * test/test-tesseract.js - The tesseract screen saver's shader: every motion
 * comes round within the clock it runs on, so it loops without a jump, the 48
 * strips of its mesh are the 32 edges and 16 corners of a 4D cube, and the
 * figure stays on screen
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

console.log('Running test-tesseract.js ...');

var qml = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'screensavers', 'tesseract', 'main.qml'), 'utf8');
function one(re, what) {
  var m = re.exec(qml);
  assert.ok(m, what + ' is in the shader');
  return m.slice(1).map(Number);
}

// The clock is a whole number of every period.
var clock = one(/from: 0; to: (\d+); duration: (\d+);/, 'the clock');
(function () {
  assert.strictEqual(clock[1], clock[0] * 1000, 'the clock runs in seconds');
  var periods = [], re = /phase\((\d+)\.0\)/g, m;
  while ((m = re.exec(qml))) periods.push(+m[1]);
  assert.ok(periods.length >= 7, 'every motion has its period: ' + periods);
  periods.forEach(function (p) { assert.strictEqual(clock[0] % p, 0, clock[0] + ' s is not a whole number of ' + p + ' s'); });
  console.log('  ✓ all ' + periods.length + ' motions come round within the ' + clock[0] / 3600 + '-hour clock');
})();

// The corners each strip joins, numbered as the vertex shader numbers them.
(function () {
  assert.deepEqual(one(/resolution: Qt\.size\((\d+), (\d+)\)/, 'the mesh'), [1, 48 * 4 - 1]);
  assert.ok(qml.indexOf('from = vec4(-1.0, bits.xyz)') > 0 && qml.indexOf('from = vec4(bits.x, -1.0, bits.yz)') > 0 &&
    qml.indexOf('from = vec4(bits.xy, -1.0, bits.z)') > 0 && qml.indexOf('from = vec4(bits.xyz, -1.0)') > 0);
  var seen = {}, degree = {};
  for (var id = 0; id < 32; id++) {
    var axis = Math.floor(id / 8), n = id - axis * 8, bits = [n % 2, Math.floor(n / 2) % 2, Math.floor(n / 4) % 2];
    var a = bits.slice(), b = bits.slice();
    a.splice(axis, 0, 0);
    b.splice(axis, 0, 1);
    assert.ok(!seen[a + '-' + b], 'edge ' + a + ' to ' + b + ' once');
    seen[a + '-' + b] = true;
    degree[a] = (degree[a] || 0) + 1;
    degree[b] = (degree[b] || 0) + 1;
  }
  var corners = Object.keys(degree);
  assert.strictEqual(corners.length, 16);
  corners.forEach(function (c) { assert.strictEqual(degree[c], 4); });
  console.log('  ✓ 32 edges between 16 corners, four at each');
})();

// The same turns and projections here, with the shader's own numbers.
(function () {
  var xw = one(/p\.xw = turn\(phase\((\d+)\.0\)\)/, 'the XW turn'), zw = one(/p\.zw = turn\(phase\((\d+)\.0\) \+ ([\d.]+)\)/, 'the ZW turn');
  var yw = one(/p\.yw = turn\(([\d.]+) \* sin\(phase\((\d+)\.0\)\)\)/, 'the YW turn'), view = one(/p\.xyz \/ \(([\d.]+) - p\.w\)/, 'the 4D view');
  var yaw = one(/q\.xz = turn\(phase\((\d+)\.0\)\)/, 'the yaw'), pitch = one(/q\.yz = turn\(([\d.]+) \+ ([\d.]+) \* sin\(phase\((\d+)\.0\)\)\)/, 'the pitch');
  var flat = one(/\* ([\d.]+) \/ \(([\d.]+) - q\.z\)/, 'the 3D view');
  var drift = one(/960\.0 \+ ([\d.]+) \* sin\(phase\((\d+)\.0\)\), 540\.0 \+ ([\d.]+) \* sin\(phase\((\d+)\.0\) \+ ([\d.]+)\)/, 'the drift');
  function phase(t, period) { return (t % period) * 2 * Math.PI / period; }
  function turn(p, i, j, a) {
    var c = Math.cos(a), s = Math.sin(a), x = p[i], y = p[j];
    p[i] = c * x - s * y;
    p[j] = s * x + c * y;
  }
  var reachX = 0, reachY = 0;
  for (var t = 0; t < clock[0]; t += 2) {
    for (var n = 0; n < 16; n++) {
      var p = [n & 1 ? 1 : -1, n & 2 ? 1 : -1, n & 4 ? 1 : -1, n & 8 ? 1 : -1];
      turn(p, 0, 3, phase(t, xw[0]));
      turn(p, 2, 3, phase(t, zw[0]) + zw[1]);
      turn(p, 1, 3, yw[0] * Math.sin(phase(t, yw[1])));
      var q = [p[0] / (view[0] - p[3]), p[1] / (view[0] - p[3]), p[2] / (view[0] - p[3])];
      turn(q, 0, 2, phase(t, yaw[0]));
      turn(q, 1, 2, pitch[0] + pitch[1] * Math.sin(phase(t, pitch[2])));
      assert.ok(q[2] < flat[1] - 1, 'always in front of the eye');
      reachX = Math.max(reachX, Math.abs(q[0] * flat[0] / (flat[1] - q[2]) + drift[0] * Math.sin(phase(t, drift[1]))));
      reachY = Math.max(reachY, Math.abs(-q[1] * flat[0] / (flat[1] - q[2]) + drift[2] * Math.sin(phase(t, drift[3]) + drift[4])));
    }
  }
  var glow = 14;  // half the widest halo, with its soft edge
  assert.ok(reachX + glow < 960, 'x reaches ' + reachX.toFixed(0));
  assert.ok(reachY + glow < 540, 'y reaches ' + reachY.toFixed(0));
  console.log('  ✓ always on screen: at most ' + Math.round(reachX) + ' of 960 px across and ' + Math.round(reachY) + ' of 540 down from the middle');
})();

console.log('test-tesseract.js passed');
