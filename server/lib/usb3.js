/*
 * The socket labelled USB 3 on the C1. A hub's speed or bus number does
 * not identify that socket. LG already exported its switch (GPIO 86) and
 * overcurrent input (85) on this board and firmware. Never configure pins.
 */
var fs = require('fs');
var util = require('./util');
var read = util.readTrimmed;
var root = '', marker, control, fault, supported;
var profile = 'OLED65C1PUB O20N_ATSC_US 03.53.45';
var retry = false;

function init(dir) {
  root = dir || '';
  marker = root + '/var/run/tvweb-c1-usb3-off';
  control = root + '/sys/class/gpio/gpio86/';
  fault = root + '/sys/class/gpio/gpio85/';
  supported = false;
  retry = false;
}

function pinsMatch() {
  return read(root + '/proc/lg/base/chip_name') === 'o20' &&
    read(root + '/proc/lg/base/chip_rev') === '0x24b0' &&
    read(control + 'direction') === 'out' && read(control + 'active_low') === '0' &&
    read(fault + 'direction') === 'in' && read(fault + 'active_low') === '0';
}

function identify(device) {
  // Use LG's reply, never the user-editable model in config.json.
  supported = !!device && device.modelName === 'OLED65C1PUB' &&
    device.boardType === 'O20N_ATSC_US' && device.firmwareVersion === '03.53.45' && pinsMatch();
}

function offered() { return supported; }

// A light does not enumerate. 5-1 is the C1's own wireless device. Leave
// power alone if any other device, including a storage device, is present.
function lightsOnly() {
  var dir = root + '/sys/bus/usb/devices/';
  var devices = fs.readdirSync(dir).filter(function (d) { return /^\d+-[\d.]+$/.test(d); });
  return devices.length === 1 && devices[0] === '5-1' &&
    read(dir + '5-1/idVendor') === '043e' && read(dir + '5-1/idProduct') === '310e' &&
    !fs.readdirSync(root + '/sys/block').some(function (d) { return /^sd[a-z]/.test(d); });
}

// Only an identified server can create the marker. It is in RAM and lasts
// for this boot, so tvwebctl can also restore after killing a wedged server.
function switchPower(off) {
  try {
    var ours = fs.existsSync(marker);
    if (!off && !ours) return true;
    if (off && !supported) return false;
    if (ours) {
      var stat = fs.lstatSync(marker);
      if (!stat.isFile() || stat.uid !== process.getuid() || read(marker) !== profile) return false;
    }
    if (!pinsMatch() || read(fault + 'value') !== '1') return false;
    var current = read(control + 'value');
    if (current !== '0' && current !== '1') return false;
    if (off && !ours && current === '0') return false;
    var target = off ? '0' : '1';
    if (current !== target) {
      if (off) {
        if (!lightsOnly()) return false;
        if (!ours) fs.writeFileSync(marker, profile + '\n', { flag: 'wx', mode: 384 });
      }
      fs.writeFileSync(control + 'value', target + '\n');
      if (read(control + 'value') !== target) return false;
    }
    if (!off) fs.unlinkSync(marker);
    return true;
  } catch (e) {
    console.error('usb3: ' + e.message);
    return false;
  }
}

function apply(off) {
  var ok = switchPower(off);
  // If the overcurrent input trips on wake, retry only the restoration.
  retry = !off && !ok;
  return ok;
}

function restore() { return apply(false); }
function retryRestore() { if (retry) restore(); }

if (require.main === module && process.argv[2] === '--restore') {
  init('');
  if (!restore()) process.exit(1);
}

module.exports = { init: init, identify: identify, offered: offered, apply: apply, restore: restore, retryRestore: retryRestore };
