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
var etc = path.join(root, 'etc'), bus = path.join(root, 'bus'), gpio = path.join(root, 'gpio'), state = path.join(root, 'state'), offFile = path.join(root, 'off');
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
function pins() { return [97, 22, 44].map(function (p) { return fs.readFileSync(path.join(gpio, 'gpio' + p, 'value'), 'utf8').trim(); }).join(''); }
var asked = 0, answer = PINS, fail = null;
function exec(cmd, args, opts, cb) { asked++; cb(fail, answer); }
function start(more) {
  var o = { stateDir: state, etcDir: etc, usbDir: bus, gpioDir: gpio, offFile: offFile, exec: exec, pythons: [process.execPath], settleMs: 1000000 };
  Object.keys(more || {}).forEach(function (k) { o[k] = more[k]; });
  asked = 0; answer = PINS; fail = null;
  usb.init(o);
}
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
assert.strictEqual(usb.kept(), 0);
assert.ok(set('on').ok);
assert.strictEqual(pins(), '111');
unplug('7-1');
plug('8-1', '18d1', 'usbfs');
plug('4-1', '0781', 'usb-storage');
plug('5-1.2', '046d', 'usbhid');
assert.ok(set('off').ok);
assert.strictEqual(pins(), '101', 'only the phone\'s is off');
assert.strictEqual(usb.kept(), 2);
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
  { n: 1, on: true, devices: [] },
  { n: 2, on: true, devices: [{ name: 'Pixel', maker: 'Google', kind: 'phone', mbps: 480, milliamps: 500 }] },
  { n: 3, on: true, devices: [{ name: null, maker: null, kind: 'drive', mbps: 5000, milliamps: 896 }] }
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
