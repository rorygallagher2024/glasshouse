/* The labelled USB 3 socket on two C1 sets, with private GPIO and USB trees. */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var usb = require('../server/lib/usbpower');
var util = require('../server/lib/util');
var controls = require('../server/lib/controls');
var root = path.join(os.tmpdir(), 'c1-usb3-' + process.pid);
var control = '/sys/class/gpio/gpio86/';
var fault = '/sys/class/gpio/gpio85/';
var devices = '/sys/bus/usb/devices/';
var marker = '/var/run/tvweb-c1-usb3-off';
var device = { modelName: 'OLED65C1PUB', boardType: 'O20N_ATSC_US', firmwareVersion: '03.53.45' };

function put(file, value) {
  util.mkdirp(path.dirname(root + file));
  fs.writeFileSync(root + file, value + '\n');
}
function expectPower(want) { assert.strictEqual(util.readTrimmed(root + control + 'value'), want); }
function change(value, ok) {
  var result;
  controls.doControl('usbPower', value, function (r) { result = r; });
  assert.strictEqual(result.ok, ok, result.error);
}
function start() {
  usb.init({ stateDir: root, root: root, sysDir: root + devices, offFile: root + '/hubs-off',
    pythons: [], exec: function () { assert.fail('the socket switch must not send hub commands'); } });
  usb.restoreThird();
}
function rm(dir) {
  fs.readdirSync(dir).forEach(function (name) {
    var f = path.join(dir, name);
    if (fs.lstatSync(f).isDirectory()) rm(f);
    else fs.unlinkSync(f);
  });
  fs.rmdirSync(dir);
}

fs.mkdirSync(root);
try {
  put('/proc/lg/base/chip_name', 'o20');
  put('/proc/lg/base/chip_rev', '0x24b0');
  put(control + 'direction', 'out');
  put(control + 'active_low', '0');
  put(control + 'value', '1');
  put(fault + 'direction', 'in');
  put(fault + 'active_low', '0');
  put(fault + 'value', '1');
  put(devices + '5-1/idVendor', '043e');
  put(devices + '5-1/idProduct', '310e');
  put('/sys/block/mmcblk0/size', '1');
  util.mkdirp(root + '/var/run');
  controls.init({ config: { allowControl: true }, usbPower: usb,
    clearLunaCache: function () {}, telemetry: { clearCache: function () {} } });
  start();
  usb.powerChanged('Active Standby');
  change('standby3', false);
  Object.keys(device).forEach(function (key) {
    var wrong = JSON.parse(JSON.stringify(device));
    wrong[key] += '0';
    usb.identify(wrong);
    assert.strictEqual(usb.thirdOffered(), false);
    change('standby3', false);
  });
  usb.identify(device);
  assert.strictEqual(usb.thirdOffered(), true);
  assert.strictEqual(usb.mode(), 'on');
  change(['standby3'], false);
  change('standby1', false);
  change('standby2', false);
  expectPower('1');
  fs.mkdirSync(root + '/usb-power.json.tmp');
  change('standby3', false);
  fs.rmdirSync(root + '/usb-power.json.tmp');
  expectPower('1');
  change('standby3', true);
  expectPower('0');
  usb.powerChanged('Active');
  usb.powerChanged('Screen Saver');
  usb.powerChanged('Screen Off');
  expectPower('1');
  usb.powerChanged('Active Standby');
  expectPower('0');
  change('on', true);
  expectPower('1');
  change('standby3', true);
  expectPower('0');

  // A replacement process has no in-memory knowledge of the power cut.
  start();
  expectPower('1');
  usb.powerChanged('Active Standby');
  usb.identify(device);
  assert.strictEqual(usb.mode(), 'standby3');
  usb.powerChanged('Active Standby');
  expectPower('1');
  usb.powerChanged('Active');
  usb.powerChanged('Active Standby');
  expectPower('0');
  assert.ok(usb.restoreThird());
  assert.ok(usb.restoreThird());
  assert.ok(!fs.existsSync(root + marker));
  expectPower('1');
  start();
  usb.identify(device);
  usb.powerChanged('Active Standby');
  expectPower('1');
  usb.powerChanged('Active');
  usb.powerChanged('Active Standby');
  expectPower('0');
  put(fault + 'value', '0');
  usb.powerChanged('Active');
  assert.strictEqual(usb.restoreThird(), false);
  assert.ok(fs.existsSync(root + marker));
  expectPower('0');
  put(fault + 'value', '1');
  usb.retryRestore();
  expectPower('1');

  usb.powerChanged('Active');
  put(devices + '2-1/idVendor', '1234');
  usb.powerChanged('Active Standby');
  expectPower('1');
  rm(root + devices + '2-1');
  put('/sys/block/sda/size', '1');
  usb.powerChanged('Active Standby');
  expectPower('1');
  rm(root + '/sys/block/sda');
  // Returning from all sockets restores the hubs first. In the opposite
  // direction the labelled socket must already be back on before hub I/O.
  var hub = root + '/generic-ehci.0/usb1', calls = [];
  put('/generic-ehci.0/usb1/maxchild', '1');
  put('/generic-ehci.0/usb1/speed', '480');
  fs.symlinkSync(hub, root + devices + 'usb1');
  put('/generic-ehci.3/usb5/maxchild', '1');
  fs.symlinkSync(root + '/generic-ehci.3/usb5', root + devices + 'usb5');
  usb.init({ stateDir: root, root: root, sysDir: root + devices, offFile: root + '/hubs-off',
    pythons: [process.execPath], exec: function (cmd, args, opts, cb) {
      expectPower('1');
      assert.deepEqual(args.slice(3), ['1:1:0']);
      calls.push(args[2]);
      cb(null, '1:1:' + (args[2] === 'on' ? '1' : '0'));
    } });
  usb.identify(device);
  usb.powerChanged('Active Standby');
  change('standby', true);
  change('standby3', true);
  expectPower('0');
  change('off', true);
  change('on', true);
  assert.deepEqual(calls, ['off', 'on', 'off', 'on']);
  fs.unlinkSync(root + devices + 'usb1');
  fs.unlinkSync(root + devices + 'usb5');
  put(control + 'value', '0');
  change('standby3', false);
  usb.powerChanged('Active Standby');
  usb.restoreThird();
  assert.ok(!fs.existsSync(root + marker));
  expectPower('0');
  put(marker, 'unrelated');
  assert.strictEqual(usb.restoreThird(), false);
  expectPower('0');
  fs.unlinkSync(root + marker);
  put(control + 'active_low', '1');
  usb.identify(device);
  assert.strictEqual(usb.thirdOffered(), false);
  assert.strictEqual(usb.mode(), 'on');
  console.log('test-usb3.js passed');
} finally { rm(root); }
