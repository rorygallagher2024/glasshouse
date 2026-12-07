// The screen glow says why it is paused while PicCap or Hue Sync captures the screen (#1776).
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
if (Number(process.versions.node.split('.')[0]) < 8) {
  console.log('test-glow-ui.js: browser script skipped on legacy node');
} else {
  function el(id) {
    var classes = {};
    return { id: id, hidden: true, textContent: '', title: '', attrs: {},
      setAttribute: function (k, v) { this.attrs[k] = v; },
      classList: { toggle: function (c, on) { classes[c] = on === undefined ? !classes[c] : !!on; }, add: function (c) { classes[c] = true; },
        remove: function (c) { delete classes[c]; }, contains: function (c) { return !!classes[c]; } } };
  }
  var els = { 'glow-toggle': el('glow-toggle'), 'nav-pref-glow': el('nav-pref-glow'), 'nav-pref-glow-note': el('nav-pref-glow-note'), state: el('state') };
  els.state.classList.add('on');
  var answer = { ok: false, busy: 'piccap' };
  var store = { 'glasshouse.glow': '1' };
  var context = {
    q: function (id) { return els[id] || null; },
    t: function (key, text) { return text; },
    api: function (u) { return u; },
    location: { search: '' },
    localStorage: { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = v; }, removeItem: function (k) { delete store[k]; } },
    document: { hidden: false, querySelectorAll: function () { return []; }, addEventListener: function () {},
      createElement: function () { return el('x'); }, body: { prepend: function () {} },
      documentElement: { classList: el('root').classList, style: { setProperty: function () {} } } },
    window: { CSS: { registerProperty: function () {} } },
    CSS: { registerProperty: function () {} },
    setTimeout: function () { return 1; }, clearTimeout: function () {},
    fetch: function () { return Promise.resolve({ json: function () { return Promise.resolve(answer); } }); },
    Promise: Promise,
    URLSearchParams: require('url').URLSearchParams
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/glow.js'), 'utf8'), context);
  vm.runInContext('glowAllowed(true);', context);
  assert.strictEqual(els['nav-pref-glow-note'].hidden, true, 'nothing said before a reading');
  vm.runInContext('glowTick()', context).then(function () {
    assert.strictEqual(els['nav-pref-glow-note'].hidden, false);
    assert.strictEqual(els['nav-pref-glow-note'].textContent, 'Paused while PicCap is capturing the screen.');
    assert.strictEqual(els['glow-toggle'].title, 'Screen glow: paused while PicCap is capturing the screen (click to switch off)');
    assert.ok(els['glow-toggle'].classList.contains('glow-paused'));
    answer = { ok: false, busy: 'huesync' };
    return vm.runInContext('glowTick()', context);
  }).then(function () {
    assert.strictEqual(els['nav-pref-glow-note'].textContent, 'Paused while Hue Sync is capturing the screen.');
    answer = { ok: true, left: [200, 40, 40], right: [40, 40, 200], light: 0.5 };
    return vm.runInContext('glowTick()', context);
  }).then(function () {
    assert.strictEqual(els['nav-pref-glow-note'].hidden, true, 'said no more once the glow reads again');
    assert.ok(!els['glow-toggle'].classList.contains('glow-paused'));
    vm.runInContext('toggleGlow()', context);
    answer = { ok: false, busy: 'piccap' };
    return vm.runInContext('glowTick()', context);
  }).then(function () {
    assert.strictEqual(els['nav-pref-glow-note'].hidden, true, 'switched off: nothing to say');

    // Verify 1x1 16-bit Rec.2020 PQ (cICP) HDR PNG generation for the power LED.
    var zlib = require('zlib');
    var onPng = Buffer.from(vm.runInContext('hdrLedPngBytes([48, 232, 102], 440)', context));

    function parsePng(buf) {
      assert.deepStrictEqual(Array.from(buf.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
      var chunks = {};
      var off = 8;
      while (off < buf.length) {
        var len = buf.readUInt32BE(off);
        var type = buf.slice(off + 4, off + 8).toString('ascii');
        var data = buf.slice(off + 8, off + 8 + len);
        var crc = buf.readUInt32BE(off + 8 + len);
        var expectedCrc = vm.runInContext('hdrCrc32(new Uint8Array(' + JSON.stringify(Array.from(buf.slice(off + 4, off + 8 + len))) + '), 0, ' + (4 + len) + ')', context);
        assert.strictEqual(crc, expectedCrc, 'valid CRC32 for ' + type);
        chunks[type] = data;
        off += 12 + len;
      }
      return chunks;
    }

    var chunks = parsePng(onPng);
    assert.strictEqual(chunks.IHDR.readUInt32BE(0), 1);
    assert.strictEqual(chunks.IHDR.readUInt32BE(4), 1);
    assert.strictEqual(chunks.IHDR[8], 16, '16-bit depth');
    assert.strictEqual(chunks.IHDR[9], 2, 'RGB color type');
    assert.deepStrictEqual(Array.from(chunks.cICP), [9, 16, 0, 1], 'BT.2020 PQ full-range cICP');

    var raw = zlib.inflateSync(chunks.IDAT);
    assert.strictEqual(raw.length, 7);
    var greenPq = raw.readUInt16BE(3);
    var sdrWhitePq = vm.runInContext('hdrNitsToPq16(203)', context);
    assert.ok(greenPq > sdrWhitePq, 'HDR green LED exceeds SDR white (' + greenPq + ' > ' + sdrWhitePq + ')');

    console.log('test-glow-ui.js passed');
  }).catch(function (e) { console.error(e); process.exit(1); });
}
