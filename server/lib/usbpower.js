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
 * 'off'. A mode is for every socket but those left out of it (setSockets). A
 * restart of the TV powers every socket again.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('./children').execFile;
var util = require('./util');

var PYTHONS = ['/usr/bin/python3', '/usr/bin/python', '/usr/bin/python2'];
var STATE_FILE = 'usb-power.json';
// The numbers of the sockets turned off here, a line each. In /tmp: a restart of the TV powers them itself, and forgets it.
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

// Check the name of the overcurrent input on the C1 before using its reading.
var C1_SCRIPT = SCRIPT + '\n' + [
  '    pin = ctypes.c_int(-1)',
  '    if lib.DILE_GPIO_GetGPIOPortNum(b"GPIO_RD_USB3_OCD", ctypes.byref(pin)) == 0:',
  '        print("oc:%d" % pin.value)'
].join('\n');

var dirs = {};
var luna;
var resumeOnWake = false;
var execFn = execFile;
var python = null;
var settleMs = SETTLE_MS;
var saved = { mode: 'on', leave: [] };
var released = false;
var tvOn = null;
// null until looked for, then [{ n, pin, paths }], empty where the TV has none that are certain.
var sockets = null;
var waiting = null;
var settleTimer = null;

function read(f) { try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { return ''; } }
function list(d) { try { return fs.readdirSync(d); } catch (e) { return []; } }
function under(device, port) { return device === port || device.indexOf(port + '.') === 0; }
function paths(entry) { return ['super', 'high', 'full'].map(function (k) { return entry && entry[k]; }).filter(function (p) { return p && p !== '0-0'; }); }

function wireless() {
  var dir = path.join(dirs.usb, '5-1');
  return read(path.join(dir, 'idVendor')).toLowerCase() === LG ? read(path.join(dir, 'idProduct')).toLowerCase() : '';
}

// Only the socket marked USB 3 was switched on both sets. The European
// receiver was on 6-1 (full speed), paired with 2-1 (high speed). The US
// lights drew power without enumerating, so no US data path is assumed.
function c1Map(tv) {
  if (!tv || tv.returnValue === false || tv.firmwareVersion !== '03.53.45') return null;
  if (tv.modelName === 'OLED65C17LB' && tv.boardType === 'O20N_DVB_EU') return { radio: '3110', paths: ['2-1', '6-1'] };
  if (tv.modelName === 'OLED65C1PUB' && tv.boardType === 'O20N_ATSC_US' &&
      read(path.join(dirs.base, 'chip_name')) === 'o20' && read(path.join(dirs.base, 'chip_rev')) === '0x24b0') {
    return { radio: '310e', paths: [] };
  }
  return null;
}

function portMap(cb) {
  var files;
  try { files = fs.readdirSync(dirs.etc); } catch (e) { return cb(null); }
  var names = files.filter(function (f) { return /^usb_port_map_.*\.conf$/.test(f); });
  // A damaged or ambiguous LG map is not permission to guess.
  if (names.length) return cb(names.length === 1 ? util.readJson(path.join(dirs.etc, names[0]), null) : null);
  var radio = wireless();
  var restoring = !fs.existsSync(path.join(dirs.usb, '5-1')) && read(dirs.off) === '3';
  if (radio !== '310e' && radio !== '3110' && !restoring) return cb(null);
  luna('com.webos.service.tv.systemproperty/getSystemProperties', { keys: ['modelName', 'boardType', 'firmwareVersion'] }, function (tv) {
    var c1 = c1Map(tv);
    // A sleeping radio must not strand a socket we switched off.
    if (!c1 || (radio !== c1.radio && !restoring)) return cb(null);
    cb(null, c1);
  });
}

function c1PinsReady() {
  var control = path.join(dirs.gpio, 'gpio86'), fault = path.join(dirs.gpio, 'gpio85');
  return read(path.join(control, 'direction')) === 'out' && read(path.join(control, 'active_low')) === '0' &&
    read(path.join(fault, 'direction')) === 'in' && read(path.join(fault, 'active_low')) === '0' &&
    /^[01]$/.test(read(valueFile(86)));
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
  waiting = [cb];
  function done(found) {
    sockets = found;
    var all = waiting;
    waiting = null;
    all.forEach(function (f) { f(); });
  }
  if (!python) return done([]);
  portMap(function (map, c1) {
    if (!map && !c1) return done([]);
    execFn(python, ['-c', c1 ? C1_SCRIPT : SCRIPT], { timeout: 10000 }, function (err, out) {
      var pins = {};
      if (err) console.error('usbpower: ' + String(err.message).split('\n').pop());
      else String(out).split('\n').forEach(function (l) { var m = /^(\d+|oc):(\d+)$/.exec(l.trim()); if (m) pins[m[1]] = +m[2]; });
      if (!c1) return done(pair(map, pins));
      if (pins[3] !== 86 || pins.oc !== 85 || !c1PinsReady()) return done([]);
      done([{ n: 3, pin: pins[3], paths: c1.paths, radio: c1.radio }]);
    });
  });
}

function holds(s, device) { return s.paths.some(function (p) { return under(device, p); }); }
function inUse(s) {
  var attached = devices();
  if (s.radio) {
    if (attached.indexOf('5-1') === -1 || wireless() !== s.radio) return true;
    if (!s.paths.length) {
      if (attached.length !== 1) return true;
      try { return fs.readdirSync(dirs.block).some(function (d) { return /^sd[a-z]/.test(d); }); } catch (e) { return true; }
    }
    // Only 7-1 and 8-1 were observed in the other sockets. An unplaced
    // device could be on USB 3, even if no driver has claimed it yet.
    if (attached.some(function (d) {
      return d !== '5-1' && !holds(s, d) && !under(d, '7-1') && !under(d, '8-1');
    })) return true;
  }
  return attached.some(function (d) { return holds(s, d) && held(d); });
}

// What a device is, from the classes of its interfaces: the first of these it has.
var KINDS = [['08', 'drive'], ['03', 'input'], ['01', 'audio'], ['0e', 'camera'], ['06', 'phone'], ['02', 'network'], ['0a', 'network'], ['09', 'hub']];

function describe(d) {
  if (d === '5-1' && sockets[0] && sockets[0].radio) return null;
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
        return { n: s.n, on: isOn(s), chosen: chosen(s), inUse: inUse(s), devices: seen.filter(function (d) { return holds(s, d.at); }).map(is) };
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
    base: opts.baseDir || '/proc/lg/base',
    block: opts.blockDir || '/sys/block',
    usb: opts.usbDir || '/sys/bus/usb/devices',
    gpio: opts.gpioDir || '/sys/class/gpio',
    off: opts.offFile || OFF_FILE
  };
  luna = opts.luna || require('./luna').call;
  execFn = opts.exec || execFile;
  settleMs = opts.settleMs === undefined ? SETTLE_MS : opts.settleMs;
  python = (opts.pythons || PYTHONS).filter(function (p) { return fs.existsSync(p); })[0] || null;
  tvOn = null;
  released = false;
  sockets = null;
  waiting = null;
  clearTimeout(settleTimer);
  var j = util.readJson(path.join(dirs.state, STATE_FILE), null) || {};
  saved = { mode: MODES.indexOf(j.mode) === -1 ? 'on' : j.mode, leave: Array.isArray(j.leave) ? j.leave : [] };
  resumeOnWake = saved.mode === 'standby' && read(dirs.off) === '3';
}

// Asked with every reading of the TV: the first one has them looked for.
function offered() {
  if (!sockets) find(function () {});
  return !!sockets && sockets.length > 0;
}
function mode() { return saved.mode; }
function isOn(s) { return read(valueFile(s.pin)) === '1'; }
function chosen(s) { return saved.leave.indexOf(s.n) === -1; }
function powered() { return !wantOff() || (!!sockets && !sockets.some(chosen)); }
function wantOff() {
  // On the C1, a restart or update in standby restores the light until the next cycle.
  var paused = resumeOnWake && sockets && sockets[0] && sockets[0].radio;
  return !released && (saved.mode === 'off' || (saved.mode === 'standby' && tvOn === false && !paused));
}

// The numbers of the sockets turned off here. 0.192.0 left the file empty, for all of them.
function turnedOff() {
  if (!fs.existsSync(dirs.off)) return [];
  var lines = read(dirs.off).split('\n').filter(Boolean).map(Number);
  // 0.192.0 could not switch a C1 without a map. It cannot own this socket.
  if (sockets[0] && sockets[0].radio) return lines.length === 1 && lines[0] === 3 ? [3] : [];
  return lines.length ? lines : sockets.map(function (s) { return s.n; });
}
function note(numbers) {
  if (numbers.length) fs.writeFileSync(dirs.off, numbers.join('\n') + '\n');
  else if (fs.existsSync(dirs.off)) fs.unlinkSync(dirs.off);
}

/*
 * The sockets as the mode, the choice of them and the TV have them. One is
 * turned on only where this turned it off (the file), so a TV nobody set this
 * on is never written to.
 */
function apply(cb) {
  cb = cb || function () {};
  if (!wantOff() && !fs.existsSync(dirs.off)) return cb(true);
  find(function () {
    var ours = turnedOff(), changed = 0;
    function off(s) { return wantOff() && chosen(s); }
    function turn(s, value) {
      if (read(valueFile(s.pin)) === value) return;
      if (s.radio && (!c1PinsReady() || read(valueFile(85)) !== '1')) throw new Error('USB 3 switch or overcurrent input unsafe');
      fs.writeFileSync(valueFile(s.pin), value);
      if (read(valueFile(s.pin)) !== value) throw new Error('the switch of USB ' + s.n + ' did not move');
      changed++;
    }
    var down = sockets.filter(function (s) { return off(s) && read(valueFile(s.pin)) !== '0' && !inUse(s); });
    var up = sockets.filter(function (s) { return !off(s) && ours.indexOf(s.n) !== -1; });
    try {
      down.forEach(function (s) { if (ours.indexOf(s.n) === -1) ours.push(s.n); });
      if (down.length) note(ours);
      down.forEach(function (s) { turn(s, '0'); });
      up.forEach(function (s) { turn(s, '1'); });
      note(ours.filter(function (n) { return !up.some(function (s) { return s.n === n; }); }));
    } catch (e) {
      console.error('usbpower: ' + e.message);
      return cb(false);
    }
    function names(l) { return l.map(function (s) { return s.n; }).join(', '); }
    if (changed) console.log('usbpower:' + (down.length ? ' off ' + names(down) : '') + (up.length ? ' on ' + names(up) : ''));
    cb(true);
  });
}

// Every socket turned off here on again, for a server that is stopped or removed.
function restore(cb) {
  released = true;
  apply(cb);
}

// The TV's power state as it changes, and as first read at the server's start.
function powerChanged(state) {
  if (state === 'Active Standby') tvOn = false;
  else if (state === 'Active') { tvOn = true; resumeOnWake = false; }
  else return;
  clearTimeout(settleTimer);
  apply();
  // A C1 overcurrent fault may have blocked the first restore on wake.
  if (!wantOff() && !fs.existsSync(dirs.off)) return;
  settleTimer = setTimeout(function () { apply(); }, settleMs);
  if (settleTimer.unref) settleTimer.unref();
}

function save() {
  try { util.writeJsonAtomic(path.join(dirs.state, STATE_FILE), saved); return true; } catch (e) {
    console.error('usbpower: ' + e.message);
    return false;
  }
}

// Saves the change and switches the sockets to it, or has both as they were.
function change(next, cb) {
  var was = saved;
  saved = next;
  if (!save()) { saved = was; return cb({ ok: false, error: 'save' }); }
  var paused = resumeOnWake;
  if (was.mode !== next.mode) resumeOnWake = false;
  apply(function (ok) {
    if (ok) return cb({ ok: true });
    resumeOnWake = paused;
    saved = was;
    save();
    apply();
    cb({ ok: false, error: 'the TV did not switch its USB sockets' });
  });
}

function setMode(m, cb) {
  if (MODES.indexOf(m) === -1) return cb({ ok: false, error: 'mode' });
  find(function () {
    if (m !== 'on' && !sockets.length) return cb({ ok: false, error: 'not offered on this TV' });
    change({ mode: m, leave: saved.leave }, cb);
  });
}

// The numbers of the sockets the mode is for. The others stay on.
function setSockets(numbers, cb) {
  find(function () {
    var all = sockets.map(function (s) { return s.n; });
    if (!Array.isArray(numbers) || !all.length || numbers.some(function (n) { return all.indexOf(n) === -1; })) return cb({ ok: false, error: 'sockets' });
    change({ mode: saved.mode, leave: all.filter(function (n) { return numbers.indexOf(n) === -1; }) }, cb);
  });
}

module.exports = {
  init: init,
  offered: offered,
  mode: mode,
  powered: powered,
  connected: connected,
  setMode: setMode,
  setSockets: setSockets,
  restore: restore,
  powerChanged: powerChanged,
  MODES: MODES,
  SCRIPT: SCRIPT
};

// tvwebctl stop, with the server gone.
if (require.main === module && process.argv[2] === '--restore') {
  init({ stateDir: path.join(__dirname, '..') });
  restore(function (ok) { process.exit(ok ? 0 : 1); });
}
