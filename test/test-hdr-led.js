// Static 1x1 Rec.2020 PQ (cICP) HDR PNGs for the header's power status dot.
var fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib'), assert = require('assert');
if (Number(process.versions.node.split('.')[0]) < 8) {
  console.log('test-hdr-led.js: browser script skipped on legacy node');
} else {
  var ledImg = null;
  var dot = {
    querySelector: function () { return ledImg; },
    appendChild: function (child) { ledImg = child; }
  };
  var rootTheme = null;
  var hdrMatches = true;
  var context = {
    q: function (id) { return id === 'state' ? { querySelector: function () { return dot; } } : null; },
    t: function (k, s) { return s; },
    api: function (u) { return u; },
    location: { search: '' },
    localStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
    document: {
      hidden: false, querySelectorAll: function () { return []; }, addEventListener: function () {},
      createElement: function () { return { style: {}, setAttribute: function () {} }; },
      body: { prepend: function () {} },
      documentElement: {
        getAttribute: function (k) { return k === 'data-theme' ? rootTheme : null; },
        classList: { add: function () {}, remove: function () {}, toggle: function () {} },
        style: { setProperty: function () {} }
      }
    },
    window: {
      CSS: { registerProperty: function () {} },
      matchMedia: function () { return { get matches() { return hdrMatches; } }; }
    },
    CSS: { registerProperty: function () {} },
    setTimeout: function () { return 1; }, clearTimeout: function () {},
    URLSearchParams: require('url').URLSearchParams
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/glow.js'), 'utf8'), context);

  var urls = vm.runInContext('HDR_LED_PNG', context);
  ['on', 'amber'].forEach(function (k) {
    assert.ok(/^data:image\/png;base64,/.test(urls[k]), k + ' is a PNG data URL');
    var buf = Buffer.from(urls[k].replace(/^data:image\/png;base64,/, ''), 'base64');
    assert.deepStrictEqual(Array.from(buf.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], k + ' PNG signature');
    var chunks = {}, off = 8;
    while (off < buf.length) {
      var len = buf.readUInt32BE(off);
      chunks[buf.slice(off + 4, off + 8).toString('ascii')] = buf.slice(off + 8, off + 8 + len);
      off += 12 + len;
    }
    assert.strictEqual(chunks.IHDR.readUInt32BE(0), 1);
    assert.strictEqual(chunks.IHDR.readUInt32BE(4), 1);
    assert.strictEqual(chunks.IHDR[8], 16, k + ' 16-bit depth');
    assert.strictEqual(chunks.IHDR[9], 2, k + ' RGB color type');
    assert.deepStrictEqual(Array.from(chunks.cICP), [9, 16, 0, 1], k + ' BT.2020 PQ cICP');
    var raw = zlib.inflateSync(chunks.IDAT);
    assert.strictEqual(raw.length, 7);
    var maxCh = Math.max(raw.readUInt16BE(1), raw.readUInt16BE(3), raw.readUInt16BE(5));
    // 203 nits SDR reference white in ST 2084 PQ is ~38036 in 16-bit.
    assert.ok(maxCh > 38036, k + ' exceeds SDR white (' + maxCh + ')');
  });

  vm.runInContext('glowNoteStats({ powerState: { systemOn: true, screenOn: true } })', context);
  assert.ok(ledImg, 'HDR LED image appended on HDR display');
  assert.strictEqual(ledImg.src, urls.on);
  assert.strictEqual(ledImg.style.display, 'block');

  vm.runInContext('glowNoteStats({ powerState: { systemOn: false, raw: "Standby" } })', context);
  assert.strictEqual(ledImg.src, urls.amber);
  assert.strictEqual(ledImg.style.display, 'block');

  rootTheme = 'light';
  vm.runInContext('updateHdrLed()', context);
  assert.strictEqual(ledImg.style.display, 'none', 'hidden in light theme');

  rootTheme = null;
  hdrMatches = false;
  vm.runInContext('updateHdrLed()', context);
  assert.strictEqual(ledImg.style.display, 'none', 'hidden on SDR display');

  console.log('test-hdr-led.js passed');
}
