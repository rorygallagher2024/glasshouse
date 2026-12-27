/**
 * test/test-usbpower.js - the power of the TV's USB sockets, and that neither
 * the TV's own Wi-Fi and Bluetooth nor a drive in use loses it
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var usb = require('../server/lib/usbpower');

console.log('Running test-usbpower.js ...');

var root = path.join(os.tmpdir(), 'usbpower-' + process.pid);
var etc = path.join(root, 'etc'), bus = path.join(root, 'bus'), gpio = path.join(root, 'gpio'), state = path.join(root, 'state'), offFile = path.join(root, 'off'), device = path.join(root, 'device_info.json');
function isLink(d) { try { return fs.lstatSync(d).isSymbolicLink(); } catch (e) { return false; } }
function mk(d) { if (!fs.existsSync(d)) { mk(path.dirname(d)); fs.mkdirSync(d); } }
function rm(d) {
  if (!fs.existsSync(d) && !isLink(d)) return;
  if (!isLink(d) && fs.statSync(d).isDirectory()) { fs.readdirSync(d).forEach(function (f) { rm(path.join(d, f)); }); fs.rmdirSync(d); } else fs.unlinkSync(d);
}
// A device, with the driver of its first interface if it has one.
function plug(name, vendor, driver, cls, about) {
  mk(path.join(bus, name));
  Object.keys(about || {}).forEach(function (k) { fs.writeFileSync(path.join(bus, name, k), about[k] + '\n'); });
  fs.writeFileSync(path.join(bus, name, 'idVendor'), vendor + '\n');
  mk(path.join(bus, name + ':1.0'));
  if (cls) fs.writeFileSync(path.join(bus, name + ':1.0', 'bInterfaceClass'), cls + '\n');
  if (driver) { mk(path.join(root, 'drivers', driver)); fs.symlinkSync(path.join(root, 'drivers', driver), path.join(bus, name + ':1.0', 'driver')); }
}
function unplug(name) { rm(path.join(bus, name)); rm(path.join(bus, name + ':1.0')); }

// As on an OLED42C24LA: three sockets, and the TV's own Wi-Fi and Bluetooth on a fourth connection with no switch.
var MAP = {
  chip: '_O22_',
  usbInfoString: [{ super: '6-1', high: '5-1', full: '5-1' }, { super: '0-0', high: '7-1', full: '8-1' }, { super: '4-1', high: '3-1', full: '3-1' }, { super: '2-1', high: '1-1', full: '1-1' }],
  'built-in': [{ super: '0-0', high: '3-1.3', full: '3-1.3' }, { super: '2-1', high: '1-1', full: '1-1' }]
};
var PINS = '1:97\n2:22\n3:44\n';
function c2() {
  rm(root);
  mk(etc); mk(bus); mk(state);
  fs.writeFileSync(path.join(etc, 'usb_port_map_o22.conf'), JSON.stringify(MAP));
  [97, 22, 44, 23].forEach(function (p) {
    mk(path.join(gpio, 'gpio' + p));
    fs.writeFileSync(path.join(gpio, 'gpio' + p, 'direction'), 'out\n');
    fs.writeFileSync(path.join(gpio, 'gpio' + p, 'value'), '1\n');
  });
  plug('1-1', '043e', 'btusb', 'e0');
}
// As on an OLED65C17LB: no map of LG's, and the TV's own Wi-Fi and Bluetooth on 5-1.
var C1_PINS = '1:90\n2:95\n3:86\n';
function c1(model, board) {
  rm(root);
  mk(etc); mk(bus); mk(state);
  fs.writeFileSync(device, JSON.stringify({ product_id: model || 'OLED65C17LB', board_type: board || 'O20_DVB' }));
  [90, 95, 86].forEach(function (p) {
    mk(path.join(gpio, 'gpio' + p));
    fs.writeFileSync(path.join(gpio, 'gpio' + p, 'direction'), 'out\n');
    fs.writeFileSync(path.join(gpio, 'gpio' + p, 'value'), '1\n');
  });
  plug('5-1', '043e', 'btusb', 'e0');
}
function c1Pins() { return [90, 95, 86].map(function (p) { return fs.readFileSync(path.join(gpio, 'gpio' + p, 'value'), 'utf8').trim(); }).join(''); }
function pins() { return [97, 22, 44].map(function (p) { return fs.readFileSync(path.join(gpio, 'gpio' + p, 'value'), 'utf8').trim(); }).join(''); }
var asked = 0, answer = PINS, fail = null;
function exec(cmd, args, opts, cb) { asked++; cb(fail, answer); }
function start(more) {
  var o = { stateDir: state, etcDir: etc, deviceInfo: device, usbDir: bus, gpioDir: gpio, offFile: offFile, exec: exec, pythons: [process.execPath], settleMs: 1000000 };
  Object.keys(more || {}).forEach(function (k) { o[k] = more[k]; });
  asked = 0; answer = PINS; fail = null;
  usb.init(o);
}
function sockets() { var out; usb.connected(function (r) { out = r.sockets; }); return out; }
function pick(l) { var out; usb.setSockets(l, function (r) { out = r; }); return out; }
function noted() { return fs.existsSync(offFile) ? fs.readFileSync(offFile, 'utf8') : null; }
function set(m) { var out; usb.setMode(m, function (r) { out = r; }); return out; }

c2();
start();
usb.powerChanged('Active');
usb.powerChanged('Active Standby');
assert.strictEqual(asked, 0, 'by default the switches are not even looked for');
assert.strictEqual(usb.offered(), true);
assert.strictEqual(usb.mode(), 'on');
assert.strictEqual(pins(), '111');
assert.ok(set('standby').ok);
assert.strictEqual(pins(), '000', 'the TV is off already');
usb.powerChanged('Screen Off');
assert.strictEqual(pins(), '000', 'the screen alone changes nothing');
usb.powerChanged('Active');
assert.strictEqual(pins(), '111', 'on again with the TV');
assert.ok(!fs.existsSync(offFile));
assert.strictEqual(asked, 1, 'looked for once');
assert.strictEqual(fs.readFileSync(path.join(gpio, 'gpio23', 'value'), 'utf8').trim(), '1');
console.log('  \u2713 off with the TV and on with it');

// A phone is only charging; a drive, or a keyboard on a hub in the socket, is in use.
c2();
plug('7-1', '18d1', null);
start();
assert.ok(set('off').ok);
assert.strictEqual(pins(), '000');
assert.ok(set('on').ok);
assert.strictEqual(pins(), '111');
unplug('7-1');
plug('8-1', '18d1', 'usbfs');
plug('4-1', '0781', 'usb-storage');
plug('5-1.2', '046d', 'usbhid');
assert.ok(set('off').ok);
assert.strictEqual(pins(), '101', 'only the phone\'s is off');
assert.deepEqual(sockets().map(function (s) { return s.inUse; }), [true, false, true]);
unplug('4-1');
usb.powerChanged('Active');
assert.strictEqual(pins(), '100', 'off once the drive is out and the TV next comes on');
console.log('  \u2713 a socket with a device in use stays on, and a phone\'s does not');

// What the Metrics tab and Home Assistant are told.
c2();
plug('7-1', '18d1', null, '06', { product: 'Pixel', manufacturer: 'Google', speed: '480', bMaxPower: '500mA', serial: 'SECRET' });
plug('4-1', '043e', 'usb-storage', '08', { speed: '5000', bMaxPower: '896mA' });
start();
var seen = null;
usb.connected(function (r) { seen = r; });
assert.deepEqual(seen, { ok: true, devices: [], sockets: [
  { n: 1, on: true, chosen: true, inUse: false, devices: [] },
  { n: 2, on: true, chosen: true, inUse: false, devices: [{ name: 'Pixel', maker: 'Google', kind: 'phone', mbps: 480, milliamps: 500 }] },
  { n: 3, on: true, chosen: true, inUse: true, devices: [{ name: null, maker: null, kind: 'drive', mbps: 5000, milliamps: 896 }] }
] });
usb.powerChanged('Active');
assert.ok(set('standby').ok);
assert.strictEqual(usb.powered(), true);
usb.powerChanged('Active Standby');
assert.strictEqual(usb.powered(), false);
usb.connected(function (r) { seen = r; });
assert.deepEqual(seen.sockets.map(function (s) { return s.on; }), [false, false, true]);
rm(path.join(etc, 'usb_port_map_o22.conf'));
start();
usb.connected(function (r) { seen = r; });
assert.deepEqual(seen.sockets, []);
assert.deepEqual(seen.devices.map(function (d) { return d.kind; }).sort(), ['drive', 'phone'], 'without the map, the devices alone, and never the TV\'s own');
console.log('  \u2713 lists what is plugged in');

// Some of the sockets, the others staying on.
c2();
start();
assert.ok(pick([3]).ok, 'chosen before anything is turned off');
assert.strictEqual(pins(), '111');
usb.powerChanged('Active');
assert.ok(set('standby').ok);
usb.powerChanged('Active Standby');
assert.strictEqual(pins(), '110');
assert.strictEqual(noted(), '3\n');
assert.deepEqual(sockets().map(function (s) { return s.chosen; }), [false, false, true]);
assert.ok(pick([1, 2]).ok);
assert.strictEqual(pins(), '001', 'one left out has its power back at once');
assert.strictEqual(noted(), '1\n2\n');
start();
assert.strictEqual(pins(), '001');
usb.powerChanged('Active');
assert.strictEqual(pins(), '111', 'a new server knows which it turned off');
assert.strictEqual(noted(), null);
assert.deepEqual(sockets().map(function (s) { return s.chosen; }), [true, true, false], 'and which were chosen');
assert.ok(set('off').ok);
assert.strictEqual(usb.powered(), false);
assert.ok(pick([]).ok);
assert.strictEqual(pins(), '111');
assert.strictEqual(usb.powered(), true, 'none chosen, so all have power');
[[4], ['1'], '1', null, [97]].forEach(function (l) { assert.strictEqual(pick(l).ok, false); });
// One that was off before Glasshouse is not turned on by it.
c2();
fs.writeFileSync(path.join(gpio, 'gpio97', 'value'), '0');
start();
assert.ok(set('off').ok);
assert.ok(set('on').ok);
assert.strictEqual(pins(), '011');
console.log('  \u2713 only the sockets chosen, the rest left on');

// tvwebctl stop, also after 0.192.0, which left the file empty.
[null, ''].forEach(function (old) {
  c2();
  start();
  assert.ok(set('off').ok);
  if (old !== null) fs.writeFileSync(offFile, old);
  start();
  var ok = null;
  usb.restore(function (r) { ok = r; });
  assert.strictEqual(ok, true);
  assert.strictEqual(pins(), '111');
  assert.strictEqual(noted(), null);
  start();
  usb.powerChanged('Active');
  assert.strictEqual(pins(), '000', 'the next server turns them off again');
});
rm(offFile);
console.log('  \u2713 power back when the server is stopped');

// LG powers the sockets as the TV wakes, after the server has seen it wake; a new server puts back what it turned off.
c2();
start({ settleMs: 20 });
assert.ok(set('off').ok);
usb.powerChanged('Active');
fs.writeFileSync(path.join(gpio, 'gpio97', 'value'), '1');
setTimeout(function () {
  assert.strictEqual(pins(), '000', 'off again');
  fs.writeFileSync(path.join(state, 'usb-power.json'), '{"mode":"on","own":["usb3-0"]}');
  start();
  usb.powerChanged('Active');
  assert.strictEqual(pins(), '111');
  console.log('  \u2713 kept off after the TV wakes, and put back on by a new server');

  // The Wi-Fi is never on a switch, even where one has its number; a TV with a hub inside is left alone.
  c2();
  start();
  answer = PINS + '4:23\n';
  assert.ok(set('off').ok);
  assert.strictEqual(fs.readFileSync(path.join(gpio, 'gpio23', 'value'), 'utf8').trim(), '1');
  c2();
  unplug('1-1');
  plug('3-1.3', '043E', 'btusb');
  start();
  assert.strictEqual(usb.offered(), false);
  assert.strictEqual(set('off').ok, false);
  assert.strictEqual(pins(), '111');
  console.log('  \u2713 the TV\'s own Wi-Fi and Bluetooth are never switched off');

  // A C1 has no map of LG's: Glasshouse has one, for that model and board, and only with the switches it was tried with.
  c1();
  start(); answer = C1_PINS;
  assert.ok(set('off').ok);
  assert.strictEqual(c1Pins(), '000');
  assert.deepEqual(sockets().map(function (s) { return s.n; }), [1, 2, 3]);
  assert.ok(set('on').ok);
  assert.strictEqual(c1Pins(), '111');
  // A drive is seen at its high-speed place, a receiver at its full-speed one.
  [['4-1', '8-1'], ['3-1', '7-1'], ['2-1', '6-1']].forEach(function (places, i) {
    places.forEach(function (at) {
      plug(at, '046d', 'usbhid', '03');
      assert.deepEqual(sockets().map(function (s) { return s.inUse; }), [i === 0, i === 1, i === 2], at);
      assert.ok(set('off').ok);
      assert.strictEqual(c1Pins(), ['100', '010', '001'][i], 'the one in use stays on');
      assert.ok(set('on').ok);
      unplug(at);
    });
  });
  // tvwebctl stop, with the Wi-Fi asleep.
  assert.ok(set('off').ok);
  unplug('5-1');
  start(); answer = C1_PINS;
  usb.restore(function (r) { assert.strictEqual(r, true); });
  assert.strictEqual(c1Pins(), '111');
  [
    function () { c1('OLED65C1PUB', 'O20N_ATSC_US'); },
    function () { c1('OLED65C17LB', 'O20_ATSC'); },
    function () { c1('OLED65C1PUB', 'O20_DVB'); },
    function () { c1(); rm(device); },
    function () { c1(); fs.writeFileSync(device, '{'); },
    // A map of LG's that can't be read is no reason to use this one.
    function () { c1(); fs.writeFileSync(path.join(etc, 'usb_port_map_o20.conf'), '{'); }
  ].forEach(function (other, i) {
    other(); start(); answer = C1_PINS;
    assert.strictEqual(set('off').ok, false, 'another TV ' + i);
    assert.strictEqual(c1Pins(), '111');
  });
  ['1:90\n2:95\n3:14\n', '1:90\n2:95\n', '1:95\n2:90\n3:86\n'].forEach(function (other) {
    c1(); start(); answer = other;
    assert.strictEqual(set('off').ok, false, 'another switch: ' + other);
    assert.strictEqual(c1Pins(), '111');
  });
  // Were the Wi-Fi on one of the sockets, that one would stay on.
  c1(); unplug('5-1'); plug('6-1', '043e', 'btusb', 'e0'); start(); answer = C1_PINS;
  set('off');
  assert.strictEqual(c1Pins(), '001');
  // The US model has another board.
  c1('OLED65C1PUB', 'O20_ATSC'); start(); answer = C1_PINS;
  assert.ok(set('off').ok);
  assert.strictEqual(c1Pins(), '000');
  assert.ok(set('on').ok);
  console.log('  \u2713 a C1 without LG\'s map has its own');

  // A B8, whose switches are 90, 95 and 14.
  c1('OLED65B8SLC', 'M16P_DVB');
  fs.renameSync(path.join(gpio, 'gpio86'), path.join(gpio, 'gpio14'));
  var b8Pins = function () { return [90, 95, 14].map(function (p) { return fs.readFileSync(path.join(gpio, 'gpio' + p, 'value'), 'utf8').trim(); }).join(''); };
  start(); answer = '1:90\n2:95\n3:14\n';
  assert.ok(set('off').ok);
  assert.strictEqual(b8Pins(), '000');
  assert.ok(set('on').ok);
  [['2-1', '1-1'], ['4-1', '7-1'], ['3-1', '6-1']].forEach(function (places, i) {
    places.forEach(function (at) {
      plug(at, '046d', 'usbhid', '03');
      assert.deepEqual(sockets().map(function (s) { return s.inUse; }), [i === 0, i === 1, i === 2], at);
      unplug(at);
    });
  });
  start(); answer = C1_PINS;
  assert.strictEqual(set('off').ok, false, 'with a C1\'s switches it is not that TV');
  console.log('  \u2713 and so has a B8');

  // No map, no Python, no library, a pin the TV reads instead of sets, and a switch that does not move.
  c2(); rm(path.join(etc, 'usb_port_map_o22.conf')); start();
  assert.strictEqual(usb.offered(), false);
  assert.strictEqual(asked, 0);
  c2(); start({ pythons: ['/nowhere/python'] });
  assert.strictEqual(usb.offered(), false);
  start(); fail = new Error('libdile_gpio.so.1: cannot open');
  var log = console.error; console.error = function () {};
  assert.strictEqual(usb.offered(), false);
  fs.writeFileSync(path.join(gpio, 'gpio97', 'direction'), 'in\n');
  start();
  assert.ok(set('off').ok);
  assert.strictEqual(pins(), '100');
  c2(); start();
  assert.strictEqual(usb.offered(), true);
  rm(path.join(gpio, 'gpio44', 'value')); mk(path.join(gpio, 'gpio44', 'value'));
  assert.strictEqual(set('off').ok, false);
  assert.strictEqual(usb.mode(), 'on', 'not kept where the TV did not switch them');
  console.error = log;
  assert.strictEqual(set('maybe').ok, false);
  console.log('  \u2713 not offered where the sockets are not certain');

  rm(root);
  console.log('test-usbpower.js passed');
}, 60);
