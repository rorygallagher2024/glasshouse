/*
 * lib/usbpower.js - the power of the TV's USB sockets
 *
 * LG keeps the sockets powered while the TV is on and, on some TVs, while it is
 * off too (Active Standby, as with Stay connected when off), so a light or a
 * charger in one never goes out. Each socket's 5 V has a switch of its own, a
 * GPIO that LG's device manager turns off and on by name (GPIO_WR_USB1_CTRL and
 * so on). libdile_gpio knows the number of each on this TV.
 *
 * LG's /etc/usb_port_map_*.conf says which devices are on which socket, in the
 * order of those names. The TV's own Wi-Fi and Bluetooth are in it as built-in,
 * on a connection with no switch. A socket is left on while a driver of the
 * TV's holds the device in it: a drive, a keyboard, a network adapter. A phone
 * is only charging, and to the TV a light is not there at all.
 *
 * Modes: 'on' (LG's own, the default), 'standby' (off while the TV is off) and
 * 'off'. A restart of the TV powers every socket again.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('child_process').execFile;
var util = require('./util');

var PYTHONS = ['/usr/bin/python3', '/usr/bin/python', '/usr/bin/python2'];
var STATE_FILE = 'usb-power.json';
// In /tmp: a restart of the TV powers the sockets itself, and forgets it.
var OFF_FILE = '/tmp/tvweb-usb-off';
var MODES = ['on', 'standby', 'off'];
var LG = '043e';
// LG's device manager powers the sockets as the TV wakes, a moment after it says it is on.
var SETTLE_MS = 20000;

// Prints name:number for each switch this TV has.
var SCRIPT = [
  'import ctypes',
  'lib = ctypes.CDLL("libdile_gpio.so.1")',
  'if lib.DILE_GPIO_Initialize() == 0:',
  '    for n in range(1, 10):',
  '        pin = ctypes.c_int(-1)',
  '        if lib.DILE_GPIO_GetGPIOPortNum(("GPIO_WR_USB%d_CTRL" % n).encode(), ctypes.byref(pin)) == 0:',
  '            print("%d:%d" % (n, pin.value))'
].join('\n');

var dirs = {};
var execFn = execFile;
var python = null;
var settleMs = SETTLE_MS;
var saved = { mode: 'on' };
var tvOn = null;
// null until looked for, then [{ n, pin, paths }], empty where the TV has none that are certain.
var sockets = null;
var waiting = null;
var settleTimer = null;

function read(f) { try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { return ''; } }
function list(d) { try { return fs.readdirSync(d); } catch (e) { return []; } }
function under(device, port) { return device === port || device.indexOf(port + '.') === 0; }
function paths(entry) { return ['super', 'high', 'full'].map(function (k) { return entry && entry[k]; }).filter(function (p) { return p && p !== '0-0'; }); }

function portMap() {
  var name = list(dirs.etc).filter(function (f) { return /^usb_port_map_.*\.conf$/.test(f); });
  return name.length === 1 ? util.readJson(path.join(dirs.etc, name[0]), null) : null;
}

function valueFile(pin) { return path.join(dirs.gpio, 'gpio' + pin, 'value'); }

function devices() { return list(dirs.usb).filter(function (d) { return /^\d+-[\d.]+$/.test(d); }); }

// Whether one of the TV's drivers holds the device: usbfs is a program looking at it.
function held(device) {
  return list(dirs.usb).some(function (i) {
    if (i.indexOf(device + ':') !== 0) return false;
    try { return path.basename(fs.readlinkSync(path.join(dirs.usb, i, 'driver'))) !== 'usbfs'; } catch (e) { return false; }
  });
}

/*
 * The sockets from LG's map and the numbers of the switches ({ 1: 97 }).
 * Some TVs of a year have a hub inside, which moves the sockets round; where a
 * device of LG's own is on one of them, it is such a TV, and it has none here.
 */
function pair(map, pins) {
  var ports = map && map.usbInfoString, own = map && map['built-in'];
  if (!Array.isArray(ports) || !Array.isArray(own)) return [];
  var builtIn = [];
  own.forEach(function (e) { builtIn = builtIn.concat(paths(e)); });
  var out = [];
  ports.forEach(function (e, i) {
    var p = paths(e), pin = pins[i + 1];
    if (pin === undefined || !p.length || p.some(function (x) { return builtIn.indexOf(x) !== -1; })) return;
    if (read(path.join(dirs.gpio, 'gpio' + pin, 'direction')) === 'out') out.push({ n: i + 1, pin: pin, paths: p });
  });
  var inside = devices().some(function (d) {
    return builtIn.indexOf(d) !== -1 && read(path.join(dirs.usb, d, 'idVendor')).toLowerCase() === LG && out.some(function (s) { return holds(s, d); });
  });
  return inside ? [] : out;
}

function find(cb) {
  if (sockets) return cb();
  if (waiting) { waiting.push(cb); return; }
  var map = python && portMap();
  if (!map) { sockets = []; return cb(); }
  waiting = [cb];
  execFn(python, ['-c', SCRIPT], { timeout: 10000 }, function (err, out) {
    var pins = {};
    if (err) console.error('usbpower: ' + String(err.message).split('\n').pop());
    else String(out).split('\n').forEach(function (l) { var m = /^(\d+):(\d+)$/.exec(l.trim()); if (m) pins[m[1]] = +m[2]; });
    sockets = pair(map, pins);
    var all = waiting;
    waiting = null;
    all.forEach(function (f) { f(); });
  });
}

function holds(s, device) { return s.paths.some(function (p) { return under(device, p); }); }
function inUse(s) { return devices().some(function (d) { return holds(s, d) && held(d); }); }

// What a device is, from the classes of its interfaces: the first of these it has.
var KINDS = [['08', 'drive'], ['03', 'input'], ['01', 'audio'], ['0e', 'camera'], ['06', 'phone'], ['02', 'network'], ['0a', 'network'], ['09', 'hub']];

function describe(d) {
  var dir = path.join(dirs.usb, d), classes = {}, network = false;
  list(dirs.usb).forEach(function (i) {
    if (i.indexOf(d + ':') !== 0) return;
    classes[read(path.join(dirs.usb, i, 'bInterfaceClass')).toLowerCase()] = true;
    if (fs.existsSync(path.join(dirs.usb, i, 'net'))) network = true;
  });
  // The TV's own Wi-Fi and Bluetooth, and LG's virtual hubs, are not something plugged in.
  if (classes.e0 && read(path.join(dir, 'idVendor')).toLowerCase() === LG) return null;
  try { if (/\/vhci/.test(fs.realpathSync(dir))) return null; } catch (e) { return null; }
  var kind = network ? 'network' : (KINDS.filter(function (k) { return classes[k[0]]; })[0] || [])[1] || null;
  return { name: read(path.join(dir, 'product')) || null, maker: read(path.join(dir, 'manufacturer')) || null, kind: kind,
    mbps: parseFloat(read(path.join(dir, 'speed'))) || null, milliamps: parseInt(read(path.join(dir, 'bMaxPower')), 10) || null };
}

/*
 * What is plugged in, for the Metrics tab: by socket where they are known, and
 * the devices alone elsewhere. No serial numbers.
 */
function connected(cb) {
  find(function () {
    var seen = devices().map(function (d) { return { at: d, is: describe(d) }; }).filter(function (d) { return d.is; });
    var rest = seen.filter(function (d) { return !sockets.some(function (s) { return holds(s, d.at); }); });
    function is(d) { return d.is; }
    cb({
      ok: true,
      sockets: sockets.map(function (s) {
        return { n: s.n, on: read(valueFile(s.pin)) === '1', devices: seen.filter(function (d) { return holds(s, d.at); }).map(is) };
      }),
      devices: rest.map(is)
    });
  });
}

function init(opts) {
  opts = opts || {};
  dirs = {
    state: opts.stateDir || '/var/lib/tvweb',
    etc: opts.etcDir || '/etc',
    usb: opts.usbDir || '/sys/bus/usb/devices',
    gpio: opts.gpioDir || '/sys/class/gpio',
    off: opts.offFile || OFF_FILE
  };
  execFn = opts.exec || execFile;
  settleMs = opts.settleMs === undefined ? SETTLE_MS : opts.settleMs;
  python = (opts.pythons || PYTHONS).filter(function (p) { return fs.existsSync(p); })[0] || null;
  tvOn = null;
  sockets = null;
  waiting = null;
  clearTimeout(settleTimer);
  var j = util.readJson(path.join(dirs.state, STATE_FILE), null) || {};
  saved = { mode: MODES.indexOf(j.mode) === -1 ? 'on' : j.mode };
}

// Asked with every reading of the TV: the first one has them looked for.
function offered() {
  if (!sockets) find(function () {});
  return !!sockets && sockets.length > 0;
}
function mode() { return saved.mode; }
function powered() { return !wantOff(); }

// How many sockets are on although they were to be off.
function kept() {
  if (!wantOff() || !sockets) return 0;
  return sockets.filter(function (s) { return read(valueFile(s.pin)) === '1'; }).length;
}

function wantOff() { return saved.mode === 'off' || (saved.mode === 'standby' && tvOn === false); }

/*
 * The sockets as the mode and the TV have them. Turned on only where this
 * turned them off (the file), so a TV nobody set this on is never written to.
 */
function apply(cb) {
  cb = cb || function () {};
  var off = wantOff();
  if (!off && !fs.existsSync(dirs.off)) return cb(true);
  find(function () {
    off = wantOff();
    var value = off ? '0' : '1';
    var change = sockets.filter(function (s) { return read(valueFile(s.pin)) !== value && !(off && inUse(s)); });
    try {
      if (off && change.length) fs.writeFileSync(dirs.off, '');
      change.forEach(function (s) { fs.writeFileSync(valueFile(s.pin), value); });
      if (change.some(function (s) { return read(valueFile(s.pin)) !== value; })) throw new Error('a switch did not move');
      if (!off && fs.existsSync(dirs.off)) fs.unlinkSync(dirs.off);
    } catch (e) {
      console.error('usbpower: ' + e.message);
      return cb(false);
    }
    if (change.length) console.log('usbpower: ' + change.length + ' USB socket' + (change.length === 1 ? '' : 's') + (off ? ' off' : ' on'));
    cb(true);
  });
}

// The TV's power state as it changes, and as first read at the server's start.
function powerChanged(state) {
  if (state === 'Active Standby') tvOn = false;
  else if (state === 'Active') tvOn = true;
  else return;
  clearTimeout(settleTimer);
  apply();
  if (!wantOff()) return;
  settleTimer = setTimeout(function () { apply(); }, settleMs);
  if (settleTimer.unref) settleTimer.unref();
}

function save() {
  try { util.writeJsonAtomic(path.join(dirs.state, STATE_FILE), saved); return true; } catch (e) {
    console.error('usbpower: ' + e.message);
    return false;
  }
}

function setMode(m, cb) {
  if (MODES.indexOf(m) === -1) return cb({ ok: false, error: 'mode' });
  find(function () {
    if (m !== 'on' && !sockets.length) return cb({ ok: false, error: 'not offered on this TV' });
    var was = saved.mode;
    saved.mode = m;
    if (!save()) { saved.mode = was; return cb({ ok: false, error: 'save' }); }
    apply(function (ok) {
      if (ok) return cb({ ok: true });
      saved.mode = was;
      save();
      apply();
      cb({ ok: false, error: 'the TV did not switch its USB sockets' });
    });
  });
}

module.exports = {
  init: init,
  offered: offered,
  mode: mode,
  powered: powered,
  kept: kept,
  connected: connected,
  setMode: setMode,
  powerChanged: powerChanged,
  MODES: MODES,
  SCRIPT: SCRIPT
};
