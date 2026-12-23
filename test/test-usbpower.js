/**
 * test/test-usbpower.js - the power of the TV's USB sockets, and that the one
 * the TV's own Wi-Fi and Bluetooth are on is never written to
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
var sys = path.join(root, 'bus'), dev = path.join(root, 'devices'), state = path.join(root, 'state'), offFile = path.join(root, 'off');
function mk(d) { if (!fs.existsSync(d)) { mk(path.dirname(d)); fs.mkdirSync(d); } }
function rm(d) {
  if (!fs.existsSync(d) && !isLink(d)) return;
  if (!isLink(d) && fs.statSync(d).isDirectory()) { fs.readdirSync(d).forEach(function (f) { rm(path.join(d, f)); }); fs.rmdirSync(d); } else fs.unlinkSync(d);
}
function isLink(d) { try { return fs.lstatSync(d).isSymbolicLink(); } catch (e) { return false; } }
function hub(n, host, speed) {
  var d = path.join(dev, host, 'usb' + n);
  mk(d);
  fs.writeFileSync(path.join(d, 'speed'), speed + '\n');
  fs.writeFileSync(path.join(d, 'maxchild'), '1\n');
  fs.symlinkSync(d, path.join(sys, 'usb' + n));
}
function plug(name, vendor) { mk(path.join(sys, name)); fs.writeFileSync(path.join(sys, name, 'idVendor'), vendor + '\n'); }
function unplug(name) { rm(path.join(sys, name)); }

// The hubs of an OLED65B8SLC: its Wi-Fi and Bluetooth are on usb5.
function b8() {
  rm(root);
  mk(sys); mk(state);
  hub(1, 'xhci-hcd.0', 480); hub(2, 'xhci-hcd.0', 5000);
  hub(3, 'generic-ehci.0', 480); hub(4, 'generic-ehci.1', 480); hub(5, 'generic-ehci.2', 480);
  hub(6, 'generic-ohci.0', 12); hub(7, 'generic-ohci.1', 12); hub(8, 'generic-ohci.2', 12);
  plug('5-1', '043e');
}
var calls = [], stuck = false;
function exec(cmd, args, opts, cb) {
  var what = args[2], items = args.slice(3);
  calls.push(what + ' ' + items.join(' '));
  // As on the B8, the USB 3 hub says it has power all the time.
  cb(null, items.map(function (i) { return i.split(':').slice(0, 2).join(':') + ':' + (/:1$/.test(i) || (what === 'on') !== stuck ? 1 : 0); }).join('\n') + '\n');
}
function start(more) {
  var o = { stateDir: state, sysDir: sys, offFile: offFile, exec: exec, pythons: [process.execPath], settleMs: 1000000 };
  Object.keys(more || {}).forEach(function (k) { o[k] = more[k]; });
  calls = [];
  usb.init(o);
}
function set(m) { var out; usb.setMode(m, function (r) { out = r; }); return out; }

b8();
start();
assert.strictEqual(usb.offered(), true);
assert.strictEqual(usb.mode(), 'on');
usb.powerChanged('Active');
usb.powerChanged('Active Standby');
assert.deepEqual(calls, [], 'by default nothing is written');
assert.ok(set('standby').ok);
assert.deepEqual(calls, ['off 1:1:0 2:1:1 3:1:0 4:1:0'], 'the TV is off already');
usb.powerChanged('Active');
usb.powerChanged('Active');
assert.deepEqual(calls.slice(1), ['on 1:1:0 2:1:1 3:1:0 4:1:0'], 'on again with the TV, once');
usb.powerChanged('Screen Off');
assert.strictEqual(calls.length, 2, 'the screen alone changes nothing');
console.log('  \u2713 off with the TV and on with it, and never the socket of the TV\'s own Wi-Fi');

// The TV's own device drops off the bus as it wakes, and the server may start just then.
unplug('5-1');
start();
usb.powerChanged('Active Standby');
assert.deepEqual(calls, ['off 1:1:0 2:1:1 3:1:0 4:1:0'], 'its socket is remembered');
b8();
unplug('5-1');
start();
assert.strictEqual(usb.offered(), false, 'never seen: no socket is known to be safe');
assert.strictEqual(set('off').ok, false);
assert.deepEqual(calls, []);
plug('5-1', '043e');
assert.strictEqual(usb.offered(), true, 'offered once it is there');
console.log('  \u2713 the TV\'s own socket is remembered, and nothing is offered until it is known');

// A drive on the USB 3 hub keeps both of its hubs on, a keyboard on an OHCI hub the EHCI one beside it.
b8();
plug('2-1', '0781');
plug('7-1', '046d');
start();
assert.ok(set('off').ok);
assert.deepEqual(calls, ['off 3:1:0']);
assert.ok(set('on').ok);
assert.strictEqual(calls[1].slice(0, 3), 'on ');
assert.ok(!/5:1/.test(calls[1]));
assert.ok(!fs.existsSync(offFile));
console.log('  \u2713 a socket with a device the TV recognises stays on');

// Hubs that can't be told apart, a TV with no Python, and one that does not obey.
b8();
hub(9, 'soc-usb', 480);
start();
assert.strictEqual(usb.offered(), false);
b8();
hub(9, 'vhci_hcd.0', 480);
start();
assert.strictEqual(usb.offered(), true, 'a virtual hub is not a socket');
start({ pythons: ['/nowhere/python'] });
assert.strictEqual(usb.offered(), false);
start();
stuck = true;
assert.strictEqual(set('off').ok, false);
assert.strictEqual(usb.mode(), 'on', 'not kept where the TV did not switch them');
assert.strictEqual(set('maybe').ok, false);
console.log('  \u2713 not offered where the sockets are not certain');

rm(root);
console.log('test-usbpower.js passed');
