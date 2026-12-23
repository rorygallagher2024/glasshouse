/*
 * lib/usbpower.js - the power of the TV's USB sockets
 *
 * LG keeps the sockets powered while the TV is on and, on some TVs, while it is
 * off too (Active Standby, as with Stay connected when off), so a light or a
 * charger in one never goes out. A root hub's port has a power bit, which
 * Linux's usbfs lets a program clear and set: the USB hub class's own
 * requests, sent through Python, as Node has no ioctl.
 *
 * The TV's own Wi-Fi and Bluetooth, and with it the Magic Remote, are on one of
 * the same hubs, so:
 *   - a socket is a whole controller, a USB 2 and a USB 3 hub together, or an
 *     EHCI hub and the OHCI one beside it, which share the wires;
 *   - one that has had a device of LG's own in it is never touched, and is
 *     remembered (own), as the device drops off the bus for a moment when the
 *     TV wakes;
 *   - one with any other device the TV can see (a drive, a keyboard, a network
 *     adapter) is left on. A light or a charger is not a device to the TV.
 *
 * Modes: 'on' (LG's own, the default), 'standby' (off while the TV is off) and
 * 'off'. The C1 also has 'standby3' for its labelled third socket alone.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('child_process').execFile;
var util = require('./util');
var usb3 = require('./usb3');

var SYS = '/sys/bus/usb/devices';
var PYTHONS = ['/usr/bin/python3', '/usr/bin/python', '/usr/bin/python2'];
var STATE_FILE = 'usb-power.json';
// In /tmp: a restart of the TV powers the sockets itself, and forgets it.
var OFF_FILE = '/tmp/tvweb-usb-off';
var MODES = ['on', 'standby', 'off', 'standby3'];
var LG = '043e';
// How soon after the TV comes on the sockets are looked at again: its own devices take a moment to come back.
var SETTLE_MS = 20000;

/*
 * argv: on, off or read, then bus:port:superspeed of each. Prints bus:port:0
 * or 1, the power bit read back afterwards. SetPortFeature and
 * ClearPortFeature with PORT_POWER (8), then GetPortStatus, whose power bit
 * is 8 on a USB 2 hub and 9 on a USB 3 one.
 */
var SCRIPT = [
  'import array, fcntl, struct, sys',
  'def ask(f, kind, request, value, index, length):',
  '    data = array.array("B", [0] * max(length, 1))',
  '    call = struct.pack("@BBHHHIP", kind, request, value, index, length, 1000, data.buffer_info()[0])',
  '    fcntl.ioctl(f, (3 << 30) | (len(call) << 16) | (ord("U") << 8), call)',
  '    return data',
  'what = sys.argv[1]',
  'for item in sys.argv[2:]:',
  '    bus, port, fast = [int(n) for n in item.split(":")]',
  '    f = open("/dev/bus/usb/%03d/001" % bus, "rb+", 0)',
  '    if what != "read":',
  '        ask(f, 0x23, 3 if what == "on" else 1, 8, port, 0)',
  '    d = ask(f, 0xA3, 0, 0, port, 4)',
  '    print("%d:%d:%d" % (bus, port, ((d[0] | d[1] << 8) >> (9 if fast else 8)) & 1))',
  '    f.close()'
].join('\n');

var stateDir = '/var/lib/tvweb';
var sysDir = SYS;
var offFile = OFF_FILE;
var execFn = execFile;
var python = null;
var settleMs = SETTLE_MS;
var saved = { mode: 'on', own: [] };
var tvOn = null;
var armed = false;
var found = false;
var settleTimer = null;
var busy = false, again = false;

function read(f) { try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { return ''; } }
function list(d) { try { return fs.readdirSync(d); } catch (e) { return []; } }

/*
 * The controllers as { id, own, used, ports: [{ bus, port, fast }] }, or null
 * where one of them can't be told apart from the rest.
 */
function sockets() {
  var names = list(sysDir), groups = {}, order = [], unknown = false;
  names.forEach(function (n) {
    var m = /^usb(\d+)$/.exec(n);
    if (!m) return;
    var real;
    try { real = fs.realpathSync(path.join(sysDir, n)); } catch (e) { unknown = true; return; }
    var host = path.basename(path.dirname(real));
    if (/vhci|dummy/.test(host)) return;
    // xhci-hcd.0 has a hub for each speed; generic-ehci.1 and generic-ohci.1 share a socket.
    var k = /(xhci|ehci|ohci).*?(\d+)$/.exec(host);
    if (!k) { unknown = true; return; }
    var id = (k[1] === 'xhci' ? 'usb3-' : 'usb2-') + k[2];
    var g = groups[id];
    if (!g) { g = groups[id] = { id: id, own: false, used: false, kinds: {}, ports: [] }; order.push(id); }
    g.kinds[k[1]] = true;
    var bus = +m[1], dir = path.join(sysDir, n);
    var fast = parseFloat(read(path.join(dir, 'speed'))) >= 5000;
    names.forEach(function (d) {
      if (d.indexOf(bus + '-') !== 0 || d.indexOf(':') !== -1) return;
      g.used = true;
      if (read(path.join(sysDir, d, 'idVendor')).toLowerCase() === LG) g.own = true;
    });
    // The OHCI hub has no wires of its own: its partner's bit is the socket's.
    if (k[1] === 'ohci') return;
    for (var p = 1, count = parseInt(read(path.join(dir, 'maxchild')), 10) || 0; p <= count; p++) g.ports.push({ bus: bus, port: p, fast: fast });
  });
  if (unknown) return null;
  // An OHCI hub with no EHCI one of its number could belong to any of them.
  if (order.some(function (id) { return groups[id].kinds.ohci && !groups[id].kinds.ehci; })) return null;
  return order.map(function (id) { return groups[id]; });
}

function save() {
  try { util.writeJsonAtomic(path.join(stateDir, STATE_FILE), saved); return true; } catch (e) {
    console.error('usbpower: ' + e.message);
    return false;
  }
}

// The sockets that are the owner's, with the TV's own noted for good.
function ownersSockets() {
  var all = sockets();
  if (!all) return [];
  var fresh = all.filter(function (g) { return g.own && saved.own.indexOf(g.id) === -1; });
  if (fresh.length) {
    saved.own = saved.own.concat(fresh.map(function (g) { return g.id; }));
    save();
  }
  // Until the TV's own device has been seen there is no telling which socket is its.
  if (!saved.own.length) return [];
  return all.filter(function (g) { return saved.own.indexOf(g.id) === -1 && g.ports.length; });
}

function init(opts) {
  opts = opts || {};
  stateDir = opts.stateDir || stateDir;
  sysDir = opts.sysDir || SYS;
  offFile = opts.offFile || OFF_FILE;
  execFn = opts.exec || execFile;
  settleMs = opts.settleMs === undefined ? SETTLE_MS : opts.settleMs;
  python = (opts.pythons || PYTHONS).filter(function (p) { return fs.existsSync(p); })[0] || null;
  tvOn = null;
  armed = false;
  usb3.init(opts.root);
  found = false;
  clearTimeout(settleTimer);
  var j = util.readJson(path.join(stateDir, STATE_FILE), null) || {};
  saved = { mode: MODES.indexOf(j.mode) === -1 ? 'on' : j.mode, own: Array.isArray(j.own) ? j.own.filter(function (s) { return typeof s === 'string'; }) : [] };
}

// Asked with every reading of the TV; its hubs don't change once it has been found to have some.
function offered() { return found || (found = !!python && ownersSockets().length > 0); }
function mode() { return saved.mode === 'standby3' && !usb3.offered() ? 'on' : saved.mode; }

// A fresh server may first hear Active Standby. Leave the socket powered
// until the TV wakes, or the owner explicitly selects this mode again.
function applyThird() {
  return usb3.apply(armed && tvOn === false && saved.mode === 'standby3' && usb3.offered());
}

function restoreThird() {
  armed = false;
  return usb3.restore();
}

function identify(device) {
  usb3.identify(device);
  if (saved.mode === 'standby3' && usb3.offered()) apply();
}

function send(what, groups, cb) {
  var args = [];
  groups.forEach(function (g) { g.ports.forEach(function (p) { args.push(p.bus + ':' + p.port + ':' + (p.fast ? 1 : 0)); }); });
  if (!args.length) return cb(true);
  execFn(python, ['-c', SCRIPT, what].concat(args), { timeout: 10000 }, function (err, out) {
    if (err) {
      console.error('usbpower: ' + String(err.message).split('\n').pop());
      return cb(false);
    }
    // A USB 3 hub's bit is not asked for: on a B8 (webOS 4.4.3) it reads as on whatever it is sent.
    var want = what === 'on' ? '1' : '0', fast = {};
    groups.forEach(function (g) { g.ports.forEach(function (p) { if (p.fast) fast[p.bus] = true; }); });
    cb(String(out).trim().split('\n').every(function (l) { return fast[l.split(':')[0]] || l.split(':')[2] === want; }));
  });
}

/*
 * The sockets as the mode and the TV have them. Turned on only where this
 * turned them off (the file), so a TV nobody set this on is never written to.
 */
function apply(cb) {
  cb = cb || function () {};
  if (busy) { again = true; return cb(true); }
  // Never let the socket switch and the hub controls fight each other.
  // Returning from a hub mode must power the hubs first.
  if (saved.mode === 'standby3') {
    if (!fs.existsSync(offFile)) return cb(applyThird());
  } else if (!usb3.restore()) return cb(false);
  if (!python) return cb(saved.mode === 'on' && !fs.existsSync(offFile));
  var off = saved.mode === 'off' || (saved.mode === 'standby' && tvOn === false);
  var ours = ownersSockets();
  if (!off) {
    if (!fs.existsSync(offFile)) return cb(true);
    if (!ours.length) return cb(false);
  } else {
    ours = ours.filter(function (g) { return !g.used; });
    if (!ours.length) return cb(true);
    try { fs.writeFileSync(offFile, ''); } catch (e) { return cb(false); }
  }
  busy = true;
  send(off ? 'off' : 'on', ours, function (ok) {
    busy = false;
    if (ok) console.log('usbpower: ' + ours.length + ' USB socket' + (ours.length === 1 ? '' : 's') + (off ? ' off' : ' on'));
    if (ok && !off) try { fs.unlinkSync(offFile); } catch (e) {}
    if (ok && saved.mode === 'standby3') ok = applyThird();
    if (again) { again = false; apply(); }
    cb(ok);
  });
}

// The TV's power state as it changes, and as first read at the server's start.
function powerChanged(state) {
  if (state === 'Active Standby') tvOn = false;
  else if (state === 'Active' || (saved.mode === 'standby3' && (state === 'Screen Off' || state === 'Screen Saver'))) {
    tvOn = true;
    armed = true;
  } else return;
  clearTimeout(settleTimer);
  apply();
  // Linux powers the sockets again as the TV wakes from a deeper sleep.
  if (tvOn && saved.mode === 'off') {
    settleTimer = setTimeout(function () { apply(); }, settleMs);
    if (settleTimer.unref) settleTimer.unref();
  }
}

function setMode(m, cb) {
  if (MODES.indexOf(m) === -1) return cb({ ok: false, error: 'mode' });
  if (m !== 'on' && !(m === 'standby3' ? usb3.offered() : offered())) return cb({ ok: false, error: 'not offered on this TV' });
  if (busy) return cb({ ok: false, error: 'the TV did not switch its USB sockets' });
  var was = saved.mode, wasArmed = armed;
  saved.mode = m;
  if (!save()) { saved.mode = was; return cb({ ok: false, error: 'save' }); }
  if (m === 'standby3') armed = true;
  apply(function (ok) {
    if (ok) return cb({ ok: true });
    saved.mode = was;
    armed = wasArmed;
    save();
    if (was === 'standby3' || m === 'standby3') apply();
    cb({ ok: false, error: 'the TV did not switch its USB sockets' });
  });
}

module.exports = {
  init: init,
  offered: offered,
  thirdOffered: usb3.offered,
  identify: identify,
  restoreThird: restoreThird,
  retryRestore: usb3.retryRestore,
  mode: mode,
  setMode: setMode,
  powerChanged: powerChanged,
  sockets: sockets,
  MODES: MODES,
  SCRIPT: SCRIPT
};
