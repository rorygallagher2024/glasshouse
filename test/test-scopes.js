/**
 * test/test-scopes.js - The scopes of the displayed picture: what each scope
 * counts from a captured frame, and when no capture is taken (lib/scopes.js).
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var scopes = require('../server/lib/scopes');

console.log('Running test-scopes.js ...');

function field(w, h, rgb) {
  var rows = [];
  for (var y = 0; y < h; y++) {
    var row = [];
    for (var x = 0; x < w; x++) row.push(typeof rgb === 'function' ? rgb(x, y) : rgb);
    rows.push(row);
  }
  return rows;
}
function sum(list) { return list.reduce(function (a, b) { return a + b; }, 0); }
function bmp(rows) {
  var w = rows[0].length, h = rows.length, stride = Math.ceil(w * 3 / 4) * 4;
  var buf = new Buffer(54 + stride * h);
  buf.fill(0);
  buf.write('BM', 0);
  buf.writeUInt32LE(54, 10); buf.writeInt32LE(w, 18); buf.writeInt32LE(h, 22);
  buf.writeUInt16LE(24, 28);
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    var p = 54 + (h - 1 - y) * stride + x * 3, c = rows[y][x];
    buf[p] = c[2]; buf[p + 1] = c[1]; buf[p + 2] = c[0];
  }
  return buf;
}

// A black screen is no scope: protected video captures as one.
assert.deepEqual(scopes.compute('waveform', field(8, 4, [0, 0, 0]), {}), { black: true });
assert.strictEqual(scopes.compute('nope', field(8, 4, [9, 9, 9]), {}), null);

// A grey ramp across the width: each column holds its own level, rising to the right.
var ramp = scopes.compute('waveform', field(8, 4, function (x) { var v = Math.round(x * 255 / 7); return [v, v, v]; }), { hdr: 'SDR', colorimetry: 'BT.709' });
assert.strictEqual(sum(ramp.counts), 32);
assert.strictEqual(ramp.counts[(ramp.h - 1) * ramp.w + 0], 4, 'the darkest column sits on the bottom row');
assert.strictEqual(ramp.counts[0 * ramp.w + 7], 4, 'the brightest column sits on the top row');

// Parade: a pure red field has red on top and nothing else.
var parade = scopes.compute('parade', field(4, 4, [255, 0, 0]), {});
assert.strictEqual(parade.planes.length, 3);
assert.strictEqual(sum(parade.planes[0].slice(0, 4)), 4 * 4);
assert.strictEqual(sum(parade.planes[1].slice(0, parade.w)), 0);

// Vectorscope: grey sits in the centre, red is up and slightly left of it, as on a vectorscope.
var greyVec = scopes.compute('vector', field(4, 4, [128, 128, 128]), {});
assert.strictEqual(greyVec.counts[32 * 64 + 32] + greyVec.counts[31 * 64 + 31] + greyVec.counts[32 * 64 + 31] + greyVec.counts[31 * 64 + 32], 16);
var redVec = scopes.compute('vector', field(4, 4, [255, 0, 0]), {});
var at = redVec.counts.indexOf(16);
assert.ok(at % 64 < 32 && Math.floor(at / 64) < 32, 'red is in the upper left');

// CIE xy: white lands on the white point; a 2020 green is far from a 709 green.
var white = scopes.compute('cie', field(4, 4, [200, 200, 200]), { hdr: 'SDR', colorimetry: 'BT.709' });
var wi = white.counts.indexOf(16);
assert.strictEqual(Math.floor(wi % 80 / 80 * 0.8 * 100) / 100, 0.31, 'x of white is about 0.31');
var g709 = scopes.compute('cie', field(4, 4, [0, 255, 0]), { colorimetry: 'BT.709' });
var g2020 = scopes.compute('cie', field(4, 4, [0, 255, 0]), { colorimetry: 'BT.2020' });
assert.notStrictEqual(g709.counts.indexOf(16), g2020.counts.indexOf(16));
assert.strictEqual(g2020.primaries, 'bt2020');

// Gamut zebra: nothing in a 709 signal; the 2020 green is outside P3 as well.
assert.strictEqual(scopes.compute('zebra', field(4, 4, [0, 255, 0]), { colorimetry: 'BT.709' }).outside, 0);
var z = scopes.compute('zebra', field(4, 4, [0, 255, 0]), { colorimetry: 'BT.2020' });
assert.strictEqual(z.outside, 16);
assert.strictEqual(z.flags[0], 2);
assert.strictEqual(scopes.compute('zebra', field(4, 4, [128, 128, 128]), { colorimetry: 'BT.2020' }).outside, 0, 'grey is inside every gamut');

// False colour: the darkest and the brightest pixels fall in the first and the last band.
var fc = scopes.compute('false', field(2, 1, function (x) { return x ? [255, 255, 255] : [1, 1, 1]; }), {});
assert.deepEqual(fc.bands, [0, fc.edges.length]);

// Each kind's permission: counts with screen, a value per pixel with screenImage.
assert.strictEqual(scopes.permissionFor('waveform'), 'screen');
assert.strictEqual(scopes.permissionFor('waveform,vector'), 'screen');
assert.strictEqual(scopes.permissionFor('false'), 'screenImage');
assert.strictEqual(scopes.permissionFor('zebra'), 'screenImage');

// HDR is flagged for the page to add its approximate-readings note.
assert.strictEqual(scopes.compute('cie', field(4, 4, [180, 180, 180]), { hdr: 'HDR10' }).hdr, true);
assert.strictEqual(scopes.compute('cie', field(4, 4, [180, 180, 180]), { hdr: 'SDR' }).hdr, false);

// Histogram: a two-tone frame fills two luma bins; red lands in the red counts only.
var hist = scopes.compute('histogram', field(4, 2, function (x) { return x < 2 ? [0, 0, 0] : [255, 255, 255]; }).map(function (row, y) { return y ? row : [[10, 10, 10], [10, 10, 10], [255, 255, 255], [255, 255, 255]]; }), {});
assert.strictEqual(sum(hist.luma), 8);
assert.strictEqual(hist.luma[hist.bins - 1], 4, 'white is in the top bin');
var redHist = scopes.compute('histogram', field(4, 4, [255, 0, 0]), {});
assert.strictEqual(redHist.r[redHist.bins - 1], 16);
assert.strictEqual(redHist.g[0], 16);
assert.strictEqual(sum(redHist.b), 16);

// The RGB overlay carries the three planes, as the parade does.
assert.strictEqual(scopes.compute('overlay', field(4, 4, [255, 0, 0]), {}).planes.length, 3);

// Vectorscope graticule: 12 targets, red at 100 % is up and left of the centre, 75 % is nearer the centre, and the skin line is at 123 degrees.
var vec = scopes.compute('vector', field(4, 4, [128, 128, 128]), {});
assert.strictEqual(vec.targets.length, 12);
assert.strictEqual(vec.skin, 123);
function target(name, amp) { return vec.targets.filter(function (t) { return t.name === name && t.amp === amp; })[0]; }
assert.ok(target('R', 1).x < 0.5 && target('R', 1).y < 0.5, 'red is in the upper left');
assert.ok(Math.abs(target('R', 0.75).x - 0.5) < Math.abs(target('R', 1).x - 0.5), '75 % is nearer the centre');
assert.ok(target('B', 1).x > 0.5, 'blue is on the right');
assert.ok(target('Yl', 1).x < target('R', 1).x, 'yellow is left of red');
var angleOfRed = Math.atan2(0.5 - target('R', 1).y, target('R', 1).x - 0.5) * 180 / Math.PI;
assert.ok(angleOfRed > 95 && angleOfRed < 110, 'red is at about 103 degrees: ' + angleOfRed);

// u'v': D65 white lands near (0.198, 0.468).
var uv = scopes.compute('cieuv', field(4, 4, [200, 200, 200]), { hdr: 'SDR', colorimetry: 'BT.709' });
var ui = uv.counts.indexOf(16);
assert.strictEqual(uv.space, 'uv');
assert.ok(Math.abs((ui % 80 + 0.5) / 80 * uv.xMax - 0.1978) < 0.01, 'u of white');
assert.ok(Math.abs((1 - (Math.floor(ui / 80) + 0.5) / 80) * uv.yMax - 0.4683) < 0.01, 'v of white');

// Peak and average level of the frame, as code values and per cent.
var st = scopes.compute('waveform', field(2, 1, function (x) { return x ? [255, 255, 255] : [0, 0, 1 + 0]; }), {}).stats;
assert.strictEqual(st.peak, 255);
assert.strictEqual(st.peakPct, 100);
assert.strictEqual(st.avg, 128);
assert.strictEqual(st.avgPct, 50);
assert.deepEqual(st.rgbPeak, [255, 255, 255]);

// One capture feeds several panels; a still scope or a long list is refused.
var multi = scopes.compute('waveform,histogram,vector,cie', field(4, 4, [90, 120, 200]), {});
assert.strictEqual(multi.multi, true);
assert.deepEqual(Object.keys(multi.panels).sort(), ['cie', 'histogram', 'vector', 'waveform']);
assert.ok(multi.stats && multi.stats.peak > 0);
assert.strictEqual(scopes.compute('waveform,zebra', field(4, 4, [90, 120, 200]), {}), null);
assert.strictEqual(scopes.compute('waveform,vector,cie,parade,overlay', field(4, 4, [90, 120, 200]), {}), null);
assert.strictEqual(scopes.compute('waveform,nope', field(4, 4, [90, 120, 200]), {}), null);
assert.deepEqual(scopes.compute('waveform,vector', field(4, 4, [0, 0, 0]), {}), { black: true });

// The guard asks fresh and refuses only for PicCap, Hue Sync and game mode; HDCP and apps are captured.
(function () {
  var freshAsked = [];
  function guardWith(o) {
    return scopes.guard({
      piccap: { isInstalled: function () { return !!o.piccapInstalled; }, status: function (cb, fresh) { freshAsked.push('piccap:' + fresh); cb(o.piccap === undefined ? null : o.piccap); } },
      huesync: { isInstalled: function () { return !!o.huesyncInstalled; }, status: function (cb, fresh) { freshAsked.push('huesync:' + fresh); cb(o.huesync === undefined ? null : o.huesync); } },
      luna: function (uri, params, cb) {
        if (/videooutput/.test(uri)) return cb(o.vo === undefined ? { returnValue: true } : o.vo);
        if (/settingsservice/.test(uri)) return cb(o.ps === undefined ? { returnValue: false } : o.ps);
        cb(o.fg === undefined ? { appId: 'com.webos.app.hdmi2' } : o.fg);
      },
      signalFormat: function () { return o.format === undefined ? { game_mode: !!o.game } : o.format; }
    });
  }
  function busy(o) { var out; guardWith(o)(function (b) { out = b; }); return out; }
  assert.strictEqual(busy({}), null, 'an HDMI input with HDCP off is shown');
  assert.deepEqual(freshAsked, ['piccap:true', 'huesync:true']);
  assert.strictEqual(busy({ piccap: { running: true, fresh: true } }), 'piccap');
  assert.strictEqual(busy({ huesync: { streaming: true, fresh: true } }), 'huesync');
  assert.strictEqual(busy({ piccap: { running: false, fresh: true }, huesync: { streaming: false, fresh: true } }), null);
  assert.strictEqual(busy({ piccap: { running: false, fresh: false } }), 'unverified', 'PicCap status read failed');
  assert.strictEqual(busy({ huesync: { streaming: false } }), 'unverified', 'Hue Sync status read failed');
  assert.strictEqual(busy({ piccapInstalled: true }), 'unverified', 'PicCap installed, no valid status');
  assert.strictEqual(busy({ huesyncInstalled: true }), 'unverified', 'Hue Sync installed, no valid status');
  assert.strictEqual(busy({ game: true }), 'game');
  assert.strictEqual(busy({ vo: { returnValue: false } }), 'unverified', 'game mode unreadable');
  // webOS 4: no videooutput service, so the picture mode says.
  var noVo = { returnValue: false, errorText: 'Service does not exist: com.webos.service.videooutput.' };
  assert.strictEqual(busy({ vo: noVo, ps: { returnValue: true, settings: { pictureMode: 'dolbyHdrCinema' } } }), null);
  assert.strictEqual(busy({ vo: noVo, ps: { returnValue: true, settings: { pictureMode: 'hdrGame' } } }), 'game');
  assert.strictEqual(busy({ vo: noVo }), 'unverified', 'picture mode unreadable');
  assert.strictEqual(busy({ vo: null }), 'unverified');
  assert.strictEqual(busy({ format: null }), 'unverified', 'no connected sink');
  assert.strictEqual(busy({ format: {} }), 'unverified', 'no game mode flag');
  assert.strictEqual(busy({ fg: { appId: 'netflix' } }), null, 'an app is captured');
  assert.strictEqual(busy({ fg: null }), null, 'no foreground');
  assert.strictEqual(busy({ stats: { app_id: 'com.webos.app.hdmi2', hdmi_diag: { hdcp: 'HDCP23' } } }), null, 'an HDMI input under HDCP 2.3 is captured');
})();

// Capturing: through the TV's service, nothing taken when blocked, and the file is removed.
var calls = [], removed = 0, frame = bmp(field(8, 4, [90, 120, 200]));
function fakeInit(blocked, lunaFn) {
  calls = []; removed = 0;
  scopes.init({
    luna: lunaFn || function (uri, params, cb) { calls.push([uri, params]); process.nextTick(function () { cb({ returnValue: true }); }); },
    readFile: function () { return frame; },
    removeFile: function () { removed++; },
    now: (function () { var t = 0; return function () { t += 1000; return t; }; })(),
    blocked: function (cb) { cb(blocked); }
  });
}
fakeInit('game');
scopes.read('waveform', {}, function (r) {
  assert.deepEqual(r, { ok: false, reason: 'blocked', busy: 'game' });
  assert.strictEqual(calls.length, 0, 'no capture in game mode');
  fakeInit('piccap');
  scopes.read('waveform', {}, function (r2) {
    assert.strictEqual(r2.busy, 'piccap');
    assert.strictEqual(calls.length, 0);
    fakeInit(null);
    scopes.read('bogus', {}, function (r3) {
      assert.strictEqual(r3.reason, 'bad');
      scopes.read('vector', { hdr: 'SDR', colorimetry: 'BT.709' }, function (r4) {
        assert.strictEqual(r4.ok, true);
        assert.strictEqual(r4.still, false);
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0][1].method, 'VIDEO');
        assert.strictEqual(calls[0][1].format, 'BMP');
        assert.ok(removed >= 1, 'the capture file is deleted');
        var before = calls.length;
        scopes.read('waveform,vector,cie,histogram', {}, function (rm) {
          assert.strictEqual(rm.ok, true);
          assert.strictEqual(calls.length - before, 1, 'one capture for four panels');
          assert.strictEqual(Object.keys(rm.data.panels).length, 4);
          scopes.read('false', {}, function (r5) {
            assert.strictEqual(r5.ok, true);
            assert.strictEqual(r5.still, true);
            assert.strictEqual(r5.data.bands.length, r5.data.w * r5.data.h);
            // A TV with neither capture service is not asked again.
            fakeInit(null, function (uri, params, cb) { calls.push(uri); process.nextTick(function () { cb({ returnValue: false, errorText: 'Service does not exist: ' + uri }); }); });
            scopes.read('waveform', {}, function (r6) {
              assert.strictEqual(r6.reason, 'unsupported');
              assert.strictEqual(calls.length, 2);
              scopes.read('waveform', {}, function (r7) {
                assert.strictEqual(r7.reason, 'unsupported');
                assert.strictEqual(calls.length, 2, 'not asked again');
                console.log('test-scopes.js passed');
              });
            });
          });
        });
      });
    });
  });
});
