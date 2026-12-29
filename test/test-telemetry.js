/**
 * test/test-telemetry.js - Unit tests for telemetry subsystem
 */

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var mockEnv = require('./mocks/mock-env').createMockEnv();
mockEnv.install();

var telemetry = require('../server/lib/telemetry');

var oledMock = {
  detectOled: function (cb) { cb(true); },
  getIsOled: function () { return true; },
  refreshOledStats: function (settings, ps, cb) {
    cb({ panel_hours: 3500, screen_shift: 'on', logo_dimming: 'light' });
  }
};

var privacyMock = {
  isAdBlockActive: function () { return true; },
  collectPrivacy: function (cb) {
    cb({ adblock: { enabled: true, mode: 'full' } });
  }
};

var screensaversMock = {
  screensaverMode: function () { return 'stock'; },
  screensaverLevel: function () { return 'dim'; },
  launchedShowing: function () { return false; }
};

// The frame rate game.js reads for the app on screen.
var gameAsked = [];
var gameReading = { frameRate: 119, vrrType: 'gsync', port: 'HDMI2' };
var gameMock = {
  read: function (appId, cb) {
    gameAsked.push(appId);
    cb(appId ? gameReading : null);
  }
};

telemetry.init({
  luna: mockEnv.mockLuna,
  game: gameMock,
  lunaCached: mockEnv.mockLunaCached,
  config: { port: 8080, allowControl: true },
  oled: oledMock,
  privacy: privacyMock,
  screensavers: screensaversMock,
  tvwebVersion: '0.36.0'
});

console.log('Running test-telemetry.js ...');

// 1. eMMC wear tests
(function testDynamicRange() {
  var f = telemetry.formatDynamicRange;
  assert.strictEqual(f('sdr'), 'SDR');
  assert.strictEqual(f(''), 'SDR');
  assert.strictEqual(f('hdr'), 'HDR');
  assert.strictEqual(f('hdrALLM'), 'HDR \u00b7 Low latency');
  assert.strictEqual(f('dolbyHdrALLM'), 'Dolby Vision \u00b7 Low latency');
  assert.strictEqual(f('technicolorHdr'), 'Technicolor HDR');
  assert.strictEqual(f('hlg'), 'HLG');
  assert.strictEqual(f('hdr10Plus'), 'HDR10 Plus');
  console.log('  dynamic range names are readable');
})();

(function testSignalHdr() {
  assert.deepEqual(telemetry.signalFormat(require('./fixtures/videooutput-cx-webos5-hdr.json')), {
    type: 'hdr10', type_display: 'HDR10', eotf: 'pq', colorimetry: 'BT2020_RGBORYCbCr', encoding: 'YCbCr422',
    max_luminance: 400, min_luminance: 0.0049, max_cll: 0, max_fall: 0,
    game_mode: false, freesync: false
  });
  assert.strictEqual(telemetry.signalFormat(require('./fixtures/videooutput-c4-webos9-standby.json')), null);
  assert.strictEqual(telemetry.signalFormat({ returnValue: false }), null);
  // Without static metadata there is no EOTF or luminance, and colormetry
  // other than FUTURE is the colorimetry itself.
  assert.deepEqual(telemetry.signalFormat({ video: [
    { sink: 'MAIN', connected: false, videoInfo: null },
    { sink: 'SUB0', connected: true, videoInfo: { hdrType: 'DOLBY_VISION', colormetry: 'BT709', isGameMode: 1, freesyncEnabled: 1 } }
  ] }), {
    type: 'dolby_vision', type_display: 'Dolby Vision', eotf: null, colorimetry: 'BT709', encoding: null,
    max_luminance: null, min_luminance: null, max_cll: null, max_fall: null,
    game_mode: true, freesync: true
  });
  assert.strictEqual(telemetry.signalFormat({ video: [
    { sink: 'MAIN', connected: true, videoInfo: { hdrType: 'NONE', colormetry: 'BT709' } }
  ] }).type, 'sdr', 'an SDR source is sdr, not none');
  assert.strictEqual(telemetry.signalFormat({ video: [
    { sink: 'MAIN', connected: true, videoInfo: { hdrType: 'DOLBY_LL' } }
  ] }).type, 'dolby_vision_low_latency', 'player-led Dolby Vision');
  console.log('  ✓ signalFormat reads the connected sink\'s format and HDR metadata');
})();

(function testEmmc() {
  var info = telemetry.emmcInfo();
  assert.strictEqual(info.wear, '0-10%', 'Expected 0-10% wear');
  assert.strictEqual(info.eol, 'Normal', 'Expected Normal EOL');
  assert.ok(info.health.indexOf('>90%') !== -1, 'Expected healthy drive');
  assert.strictEqual(info.life_est_a, 1, 'the type A estimate as the card gives it');
  assert.strictEqual(info.life_est_b, 1);
  console.log('  ✓ emmcInfo parses healthy multi-region eMMC');
  // webOS 2 (a 55EG910V, 2.2.3): the card's registers, 512 bytes in hexadecimal.
  function registers(rev, eol, a, b) {
    var out = [];
    for (var i = 0; i < 512; i++) out.push(i === 192 ? rev : i === 267 ? eol : i === 268 ? a : i === 269 ? b : '00');
    return out.join('') + '\n';
  }
  var card = telemetry.emmcFromRegisters(registers('07', '01', '01', '00'));
  assert.strictEqual(card.wear, '0-10%');
  assert.strictEqual(card.eol, 'Normal');
  assert.strictEqual(card.life_est_a, 1);
  assert.strictEqual(card.life_est_b, null, 'an estimate the card does not define');
  assert.strictEqual(telemetry.emmcFromRegisters(registers('07', '02', '09', '00')).wear, '80-90%');
  assert.strictEqual(telemetry.emmcFromRegisters(registers('06', '00', '00', '00')), null, 'a card older than eMMC 5.0');
  assert.strictEqual(telemetry.emmcFromRegisters('mount: failed'), null);
  console.log('  ✓ the wear is read from the card\'s own registers where the kernel does not name it');
})();

// 1b. The Magic Remote's pairing file
(function testRemoteInfo() {
  // As a C4 (webOS 10.3.1) writes it: the battery line is the Mid and Low thresholds.
  var c4 = telemetry.parseRemoteInfo('Name = LGE MR24\nBDAddr = 00:00:5e:00:53:02\n' +
    'fwVer = 23.63(H).04.1.0.192.7.1.0.62.1\nBattery = 52(M) 35(L)\nhidraw = /dev/hidraw0');
  assert.strictEqual(c4.battery, null, 'the thresholds are no battery level');
  assert.strictEqual(c4.batteryMid, 52, 'Mid threshold is parsed');
  assert.strictEqual(c4.batteryLow, 35, 'Low threshold is parsed');
  assert.strictEqual(c4.model, 'LGE MR24');
  assert.strictEqual(c4.firmware, '23.63(H).04.1.0.192.7.1.0.62.1');
  var mr20 = telemetry.parseRemoteInfo('Name = LGE MR20\nBattery = 80');
  assert.strictEqual(mr20.battery, 80, 'a plain level is read');
  assert.strictEqual(mr20.batteryMid, null);
  assert.strictEqual(mr20.batteryLow, null);
  assert.strictEqual(telemetry.parseRemoteInfo('Battery = 80').battery, 80, 'with no name');
  assert.strictEqual(telemetry.parseRemoteInfo('hidraw = /dev/hidraw0'), null);
  assert.strictEqual(telemetry.parseRemoteInfo(null), null);
  console.log('  ✓ the remote\'s battery thresholds are not read as its level, a plain level is');
})();

// 2. onlineCpus tests
(function testOnlineCpus() {
  var cpus = telemetry.onlineCpus();
  assert.deepEqual(cpus, [0, 1, 2, 3], 'Expected 4 online cores');

  // Test custom range strings
  mockEnv.files['/sys/devices/system/cpu/online'] = '0,2-3\n';
  assert.deepEqual(telemetry.onlineCpus(), [0, 2, 3], 'Expected disjoint core range');

  // Test fallback to status line
  mockEnv.files['/sys/devices/system/cpu/online'] = null;
  assert.deepEqual(telemetry.onlineCpus('cpu_num: 2'), [0, 1], 'Expected fallback to cpu_num count');
  console.log('  ✓ onlineCpus handles ranges and status fallbacks');
})();

// CPU use is measured over the window, against every core present
(function testStatCpu() {
  function stat(rows) {
    mockEnv.files['/proc/stat'] = 'cpu  0 0 0 0 0 0 0 0 0 0\n' + rows.map(function (r, i) {
      return 'cpu' + r[0] + ' ' + r[1] + ' 0 0 ' + r[2] + ' 0 0 0 0 0 0';
    }).join('\n') + '\n';
  }
  // cpu0 and cpu1 online, 1000 ticks each in the window; cpu0 busy 200, cpu1 busy 100
  stat([[0, 1000, 9000], [1, 500, 9500]]);
  telemetry.statCpu(4, 100000);
  stat([[0, 1200, 9800], [1, 600, 10400]]);
  var r = telemetry.statCpu(4, 110000);
  assert.deepEqual(r.cores, { 0: 20, 1: 10 }, 'each online core against itself');
  assert.strictEqual(r.overall, 8, 'the whole processor, parked cores idle: 300 busy of 4 x 1000');
  // Asked again inside the window: the same reading, the window not cut short
  stat([[0, 1300, 9800], [1, 600, 10400]]);
  assert.strictEqual(telemetry.statCpu(4, 112000), r);
  // A core that goes offline drops out rather than being read as negative
  stat([[0, 1400, 10600]]);
  r = telemetry.statCpu(4, 120000);
  assert.deepEqual(Object.keys(r.cores), ['0']);
  assert.ok(r.overall >= 0 && r.overall <= 100);
  // Home Assistant's window runs from its own last publish, however often
  // the dashboards read in between
  stat([[0, 2000, 20000], [1, 2000, 20000]]);
  telemetry.cpuSincePublish(4, 190000);
  stat([[0, 2100, 20900], [1, 2100, 20900]]);
  telemetry.statCpu(4, 200000);
  stat([[0, 2400, 21600], [1, 2400, 21600]]);
  telemetry.statCpu(4, 210000);
  stat([[0, 2500, 22500], [1, 2500, 22500]]);
  assert.strictEqual(telemetry.cpuSincePublish(4, 250000), 8, '1000 busy of 4 x 3000 since the last publish, not the dashboards\' last window');
  delete mockEnv.files['/proc/stat'];
  console.log('  ✓ CPU use is measured over the window, against every core present');
})();

// 3. socMhz tests
(function testSocMhz() {
  // webOS 4 kHz format: 1200000 -> 1200
  mockEnv.files['/proc/lg/pm/frequency'] = '1200000\n';
  assert.strictEqual(telemetry.socMhz(), 1200, 'Expected 1200 MHz from kHz input');

  // webOS 9+ MHz format: 1200 -> 1200
  mockEnv.files['/proc/lg/pm/frequency'] = '1200\n';
  assert.strictEqual(telemetry.socMhz(), 1200, 'Expected 1200 MHz from MHz input');

  // Out of bounds clock
  mockEnv.files['/proc/lg/pm/frequency'] = '50\n';
  assert.strictEqual(telemetry.socMhz(), null, 'Expected null for impossible clock');
  console.log('  ✓ socMhz correctly scales kHz vs MHz across webOS versions');
})();

// The clock in hertz, unrounded
(function testSocHz() {
  mockEnv.files['/proc/lg/pm/frequency'] = '1400500\n';
  assert.strictEqual(telemetry.socHz(), 1400500000, 'kHz kept to the kHz');
  assert.strictEqual(telemetry.socMhz(), 1401);
  mockEnv.files['/proc/lg/pm/frequency'] = '1200\n';
  assert.strictEqual(telemetry.socHz(), 1200000000);
  mockEnv.files['/proc/lg/pm/frequency'] = '50\n';
  assert.strictEqual(telemetry.socHz(), null);
  delete mockEnv.files['/proc/lg/pm/frequency'];
  console.log('  ✓ socHz gives the clock in hertz');
})();

// Each online core's time by mode, and the boot time, from /proc/stat
(function testCpuTimes() {
  // From a C4: two of four cores online. The last two columns are guest time,
  // which user and nice already count.
  mockEnv.files['/proc/stat'] = [
    'cpu  226653 42 89823 3463643 705 0 3055 0 0 0',
    'cpu0 103220 12 39911 1425675 208 0 2878 0 7 0',
    'cpu1 90592 13 34823 1434212 230 0 86 0 0 0',
    'intr 123 0 0',
    'btime 1791204921',
    'processes 4567'
  ].join('\n') + '\n';
  assert.deepEqual(telemetry.cpuTimes(), {
    cpus: {
      0: { user: 103220, nice: 12, system: 39911, idle: 1425675, iowait: 208, irq: 0, softirq: 2878, steal: 0 },
      1: { user: 90592, nice: 13, system: 34823, idle: 1434212, iowait: 230, irq: 0, softirq: 86, steal: 0 }
    },
    btime: 1791204921
  });
  mockEnv.files['/proc/stat'] = null;
  assert.deepEqual(telemetry.cpuTimes(), { cpus: {}, btime: null });
  delete mockEnv.files['/proc/stat'];
  console.log('  ✓ cpuTimes reads each core\'s time by mode, and btime');
})();

// 4. swapBacking tests
(function testSwapBacking() {
  mockEnv.files['/proc/swaps'] = 'Filename\t\t\t\tType\t\tSize\tUsed\tPriority\n/dev/block/zram0 partition\t524284\t120000\t-1\n';
  assert.strictEqual(telemetry.swapBacking(), 'zram', 'Expected zram swap backing');
  console.log('  ✓ swapBacking identifies zram');
})();

// 5. wifi tests
(function testWifi() {
  var w = telemetry.wifi();
  assert.ok(w, 'Expected wifi object');
  assert.strictEqual(w.link, 76, 'Expected link quality 76');
  assert.strictEqual(w.level, -63, 'Expected RSSI -63');
  console.log('  ✓ wifi parses wireless status and dBm level');
})();

// 6. HDMI ports tests
(function testHdmiPorts() {
  var ports = telemetry.hdmiPorts();
  assert.ok(ports.length >= 2, 'Expected at least 2 HDMI ports');

  // Port 0: HDMI 2.0 format
  var p0 = ports[0];
  assert.strictEqual(p0.connected, true);
  assert.strictEqual(p0.resolution, '3840x2160');
  assert.strictEqual(p0.refreshHz, 60);
  assert.strictEqual(p0.pixelClockMhz, 594, 'pixel-clock: is in kHz');

  // Port 1: HDMI 2.1 format (Sig: format)
  var p1 = ports[1];
  assert.strictEqual(p1.connected, true);
  assert.strictEqual(p1.resolution, '3840x2160');
  assert.strictEqual(p1.refreshHz, 120);
  console.log('  ✓ hdmiPorts parses both HDMI 2.0 and HDMI 2.1 PHY timing nodes');
})();

// 6a. Stable Sync Info priority over RAW Sync Info
(function testStableSyncPriority() {
  mockEnv.files['/proc/lg/hdmi20/port2/status'] =
    '[RAW Sync Info]\n' +
    '  [9] Sig:[1920](0)x[1081](0)@[60]Hz\n' +
    '[Stable Sync Info]\n' +
    '  [15] Sig:[1920](0)x[1080](0)@[60]Hz\n' +
    'PHY Lock[1]\n' +
    'connected: on\n';

  assert.strictEqual(telemetry.getVideoSignal(2), '1920x1080 @ 60Hz', 'Stable sync resolution preferred over raw sync jitter');
  var p2 = telemetry.hdmiPorts()[2];
  assert.strictEqual(p2.resolution, '1920x1080', 'hdmiPorts uses stable sync resolution');
  assert.strictEqual(p2.refreshHz, 60);

  // Target port checks
  assert.strictEqual(telemetry.getVideoSignal(0), '3840x2160 @ 60Hz', 'targets port 0 specifically');
  assert.strictEqual(telemetry.getVideoSignal(1), '3840x2160 @ 120Hz', 'targets port 1 specifically');
  assert.strictEqual(telemetry.getVideoSignal(3), null, 'unconnected target port returns null');

  delete mockEnv.files['/proc/lg/hdmi20/port2/status'];
  console.log('  ✓ Stable Sync Info preferred over raw sync jitter and target port respected');
})();

// 6a1. A PC at 1080p 60 in deep colour over TMDS: the total width counts
// characters, so the clock is the Pixel Clk field.
(function testDeepColourClock() {
  ['8', '10', '12'].forEach(function (depth) {
    mockEnv.files['/proc/lg/hdmi20/port2/status'] =
      fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', 'port0-1080p-' + depth + 'bit.status'), 'utf8');
    var deep = telemetry.hdmiPorts()[2];
    assert.strictEqual(deep.pixelClockMhz, 148.5, depth + '-bit TMDS');
    assert.strictEqual(deep.resolution, '1920x1080', depth + '-bit TMDS, VIC 16');
  });
  delete mockEnv.files['/proc/lg/hdmi20/port2/status'];
  console.log('  ✓ the pixel clock on a deep-colour TMDS link is the receiver\'s Pixel Clk');
})();

// 6a1b. The VIC's size over a measured one a line off it, as a C4 measures
// TMDS; a measured size the VIC does not describe is kept.
(function testVicSize() {
  function sizeWith(sig, vic) {
    mockEnv.files['/proc/lg/hdmi20/port2/status'] =
      '[Stable Sync Info]\n  [15] Sig:' + sig + ' (0). vo/ho:(65530)/(2152)\n' +
      '  [17] VIC Code[' + vic + '] / VIC Vfreq[600] / DeepColorMode[ 8BIT]\nPHY Lock[1]\n';
    return telemetry.hdmiPorts()[2];
  }
  // A C4's streamer at 2160p 60 over TMDS: Sig:[3840](4400)x[2161](2250), VIC 97.
  mockEnv.files['/proc/lg/hdmi20/port2/status'] =
    fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', 'port3-2160p.status'), 'utf8');
  var p = telemetry.hdmiPorts()[2];
  assert.strictEqual(p.resolution, '3840x2160', 'VIC 97 is 2160p');
  assert.strictEqual(p.pixelClockMhz, 594, 'the Pixel Clk field, in kHz on TMDS');
  assert.strictEqual(telemetry.getVideoSignal(2), '3840x2160 @ 60Hz');
  assert.strictEqual(sizeWith('[2560](2720)x[1440](1481)@[60]Hz', 16).resolution, '2560x1440',
    'a size far from the VIC\'s is kept');
  assert.strictEqual(sizeWith('[1920](2200)x[1081](1125)@[60]Hz', 0).resolution, '1920x1081',
    'no VIC, no correction');
  delete mockEnv.files['/proc/lg/hdmi20/port2/status'];
  console.log('  ✓ the VIC\'s size is used where the measured one is a line off it');
})();

// 6a1c. A C4's streamer asleep on its input: PHY Lock[0] and 5V present, with
// its last 2160p 60 timing left in the stable section.
(function testSleepingSource() {
  mockEnv.files['/proc/lg/hdmi20/port2/status'] =
    fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', 'port3-asleep.status'), 'utf8');
  var p = telemetry.hdmiPorts()[2];
  assert.strictEqual(p.connected, false, 'no lock, no source sending');
  assert.strictEqual(p.resolution, null, 'the leftover timing is not reported');
  assert.strictEqual(p.pixelClockMhz, null);
  assert.strictEqual(telemetry.getVideoSignal(2), null);
  // The same receiver locked reads as before.
  mockEnv.files['/proc/lg/hdmi20/port2/status'] =
    fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', 'port3-2160p.status'), 'utf8');
  assert.strictEqual(telemetry.hdmiPorts()[2].connected, true);
  delete mockEnv.files['/proc/lg/hdmi20/port2/status'];
  console.log('  ✓ a sleeping source\'s leftover timing is not a signal');
})();

// 6a1d. A powered source on each input's cable, linked or not, by the input map.
(function testHdmiSources() {
  function fixture(name) {
    return fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', name + '.status'), 'utf8');
  }
  var status = [fixture('port0'), fixture('port1'), null, fixture('port3-asleep')];
  assert.deepEqual(telemetry.hdmiSources(status, { 1: 3, 2: 2, 3: 1, 4: 0 }), [
    { input: 1, receiver: 3, powered: true },
    { input: 3, receiver: 1, powered: false },
    { input: 4, receiver: 0, powered: true }
  ], 'asleep without a lock is still powered; an unread receiver is left out');
  assert.deepEqual(telemetry.hdmiSources(['connected: on\n', null, null, null], { 1: 0 }), [],
    'the HDMI 2.0 driver\'s files have no 5V field');
  console.log('  ✓ a powered source is told from a link, by the input map');
})();

// 6a1e. The rate the receiver measures, which QMS changes while the mode stays (#565)
(function testMeasuredRate() {
  [[5999, 60], [5994, 59.94], [4999, 50], [2399, 24], [2397, 23.98], [2398, 23.98], [2997, 29.97], [11999, 120], [11988, 119.88],
    [8731, 87.31], [0, null]].forEach(function (c) {
    assert.strictEqual(telemetry.measuredRate('[12] cvi_vfreq[' + c[0] + ']'), c[1], c[0] + ' hundredths');
  });
  assert.strictEqual(telemetry.measuredRate('link_frame_rate_x100_hz:5994\ntiming_v_freq:600\n'), 59.94, 'Realtek\'s in hundredths');
  assert.strictEqual(telemetry.measuredRate('timing_v_freq:500\n'), 50, 'and in tenths');
  assert.strictEqual(telemetry.measuredRate('connected: on\n'), null, 'a driver without one');

  // The C4 of #565 with its streamer at 24 Hz: the mode still 60 Hz.
  var status = fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', 'port3-2160p.status'), 'utf8');
  var qms = status.replace('cvi_vfreq[5999]', 'cvi_vfreq[2399]').replace('QMSMode[0]', 'QMSMode[1]')
    .replace(/\(2250\)@\[60\]/g, '(2252)@[59]');
  assert.strictEqual(telemetry.parseTiming(status).refreshHz, 60);
  assert.strictEqual(telemetry.parseTiming(qms).refreshHz, 24);
  assert.strictEqual(telemetry.parseTiming(qms).pixelClockKhz, telemetry.parseTiming(status).pixelClockKhz, 'the clock is the mode\'s');
  assert.strictEqual(telemetry.parseTiming(qms.replace('isFreeSync[0]', 'isFreeSync[2]')).refreshHz, 59, 'with VRR the mode\'s own rate');
  var asleep = fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', 'port3-asleep.status'), 'utf8');
  assert.strictEqual(telemetry.parseTiming(asleep).refreshHz, null, 'the rate left behind by a sleeping source is not a signal\'s');
  console.log('  ✓ the refresh rate is the measured one, under QMS too');
})();

// 6a2. isFreeSync is a mode: G-SYNC over HDMI reads 2, and is VRR
(function testVrrMode() {
  function vrrWith(mode) {
    mockEnv.files['/proc/lg/hdmi20/port3/status'] =
      'PHY Lock[1]\nconnected: on\n' +
      '[41] wasEDID[1], Disabled[0], isFreeSync[' + mode + '], isAllm[1], isMute[0]\n' +
      '[42] VRR Min[0]/Max[0], RepeaterHPD[0], isSleepMode[0], DDCMon[0]\n';
    var d = telemetry.getActiveHdmiDiagnostics(3);
    delete mockEnv.files['/proc/lg/hdmi20/port3/status'];
    return d.vrr;
  }
  assert.strictEqual(vrrWith(2), true, 'G-SYNC (HDMI Forum VRR) is VRR');
  assert.strictEqual(vrrWith(1), true, 'FreeSync is VRR');
  assert.strictEqual(vrrWith(0), false, 'off is not');
  console.log('  ✓ any VRR mode but off reads as VRR, G-SYNC included');
})();

// 6a. The signal's timing as numbers, beside the string made from them, and
// none for a port connected before the receiver has a timing
(function testSignalTiming() {
  var r = telemetry.getHdmiSignal(2, { 2: 1 });
  assert.strictEqual(r.signal, '3840x2160 @ 120Hz');
  assert.deepEqual(r.timing, { width: 3840, height: 2160, refresh_hz: 120 });
  var orig = mockEnv.files['/proc/lg/hdmi20/port0/status'];
  mockEnv.files['/proc/lg/hdmi20/port0/status'] = 'connected: on\n';
  var bare = telemetry.getHdmiSignal(1, { 1: 0 });
  mockEnv.files['/proc/lg/hdmi20/port0/status'] = orig;
  assert.strictEqual(bare.signal, 'Connected');
  assert.strictEqual(bare.timing, null);
  console.log('  ✓ the signal\'s timing is kept as numbers beside its string');
})();

// 6b. An HDMI input is active only while it is on screen
(function testHdmiActive() {
  var fg = 'com.webos.applicationManager/getForegroundAppInfo';
  var orig = mockEnv.luna[fg];
  telemetry.hdmiInputs(function (r) {
    assert.strictEqual(r.inputs[1].active, true, 'the selected input on screen is active');
    assert.strictEqual(r.inputs[0].active, false);
    mockEnv.luna[fg] = { returnValue: true, appId: 'io.github.rorygallagher2024.lg-webos-dashboard' };
    telemetry.hdmiInputs(function (r2) {
      assert.strictEqual(r2.inputs[1].active, false, 'the selected input behind another app is not');
      mockEnv.luna[fg] = orig;
      console.log('  ✓ an HDMI input is active only while it is on screen');
    });
  });
})();

// 6c. A port has a device by eim's hdmiPlugIn or CEC, never by connected
// alone, which is the cable on webOS 9 and true on every port on webOS 10.
// Run last: it sets eim's answer, which the other HDMI steps read too.
function testHdmiDeviceSeen(done) {
  var eim = 'com.webos.service.eim/getAllInputStatus';
  function read(devices, cb) {
    telemetry.clearCache();
    mockEnv.luna[eim] = { returnValue: true, devices: devices };
    telemetry.hdmiInputs(function (r) {
      cb(r.inputs.map(function (i) { return i.deviceSeen ? 'device' : i.cableOnly ? 'cable' : 'empty'; }));
    });
  }
  // A B4 (webOS 10.3.2): a soundbar on 3 and an Xbox on 4, 1 and 2 with no cable.
  read([
    { id: 'HDMI_1', port: 1, hdmiPlugIn: false, connected: true, subCount: 0, lastUniqueId: 255 },
    { id: 'HDMI_2', port: 2, hdmiPlugIn: false, connected: true, subCount: 0, lastUniqueId: 255 },
    { id: 'HDMI_3', port: 3, hdmiPlugIn: true, connected: true, subCount: 2 },
    { id: 'HDMI_4', port: 4, hdmiPlugIn: true, connected: true, subCount: 1 }
  ], function (b4) {
    assert.deepEqual(b4, ['empty', 'empty', 'device', 'device'], 'connected on every port says nothing');
    // A C2 (webOS 9.2): a PC switched off on 1, a cable with nothing on it in 2.
    read([
      { id: 'HDMI_1', port: 1, hdmiPlugIn: true, connected: true, subCount: 0, lastUniqueId: -1 },
      { id: 'HDMI_2', port: 2, hdmiPlugIn: false, connected: true, subCount: 0, lastUniqueId: 255 },
      { id: 'HDMI_3', port: 3, hdmiPlugIn: false, connected: false, subCount: 0, lastUniqueId: -1 },
      { id: 'HDMI_4', port: 4, hdmiPlugIn: false, connected: false, subCount: 0, lastUniqueId: -1 }
    ], function (c2) {
      assert.deepEqual(c2, ['device', 'cable', 'empty', 'empty'], 'connected without hdmiPlugIn is a cable only');
      // A B8 (webOS 4.4.3) gives neither: CEC alone says, here an Apple TV on 2.
      read([
        { id: 'HDMI_1', port: 1, subCount: 0, lastUniqueId: 255 },
        { id: 'HDMI_2', port: 2, subCount: 1, lastUniqueId: 4 },
        { id: 'HDMI_3', port: 3, subCount: 0, lastUniqueId: 255 },
        { id: 'HDMI_4', port: 4, subCount: 0, lastUniqueId: 255 }
      ], function (b8) {
        assert.deepEqual(b8, ['empty', 'device', 'empty', 'empty'], 'without either, CEC says');
        // A B8 with an ARC receiver on HDMI 2 (arcDevice: true, subCount: 0, lastUniqueId: 255).
        telemetry.clearCache();
        mockEnv.luna[eim] = {
          returnValue: true, arcDevice: true,
          devices: [
            { id: 'HDMI_1', port: 1, subCount: 0, lastUniqueId: 255 },
            { id: 'HDMI_2', port: 2, subCount: 0, lastUniqueId: 255 },
            { id: 'HDMI_3', port: 3, subCount: 0, lastUniqueId: 255 },
            { id: 'HDMI_4', port: 4, subCount: 0, lastUniqueId: 255 }
          ]
        };
        telemetry.hdmiInputs(function (r) {
          var b8Arc = r.inputs.map(function (i) { return i.deviceSeen ? 'device' : i.cableOnly ? 'cable' : 'empty'; });
          assert.deepEqual(b8Arc, ['empty', 'device', 'empty', 'empty'], 'arcDevice marks the ARC port seen on webOS 4');
          console.log('  \u2713 a port has a device by hdmiPlugIn or CEC, and a cable alone shows where the TV tells them apart');
          done();
        });
      });
    });
  });
}

(function testHdmiEarcPort() {
  telemetry.clearCache();
  var arcEdidUri = 'com.webos.service.arccontroller/getARCEDIDInfo';
  var origEdid = mockEnv.luna[arcEdidUri];
  var origEim = mockEnv.luna['com.webos.service.eim/getAllInputStatus'];

  // Default when arccontroller is not mocked / absent is port 2
  telemetry.hdmiInputs(function (r) {
    assert.strictEqual(r.earcPort, 2, 'defaults to port 2 when arccontroller is absent');
    assert.strictEqual(r.inputs[0].earc, false, 'HDMI 1 is not eARC');
    assert.strictEqual(r.inputs[1].earc, true, 'HDMI 2 is eARC by default');

    // B4 reports arcHDMIPort: 3 from arccontroller
    telemetry.clearCache();
    mockEnv.luna[arcEdidUri] = { returnValue: true, arcHDMIPort: 3, eARC: true };
    mockEnv.luna['com.webos.service.eim/getAllInputStatus'] = {
      returnValue: true,
      devices: [
        { id: 'HDMI_1', port: 1, label: 'Streamer', activate: false },
        { id: 'HDMI_2', port: 2, label: 'Blu-ray', activate: false },
        { id: 'HDMI_3', port: 3, label: 'Sonos Soundbar', activate: true }
      ]
    };
    telemetry.hdmiInputs(function (rB4) {
      assert.strictEqual(rB4.earcPort, 3, 'B4 reports HDMI 3 as eARC port');
      assert.strictEqual(rB4.inputs[0].earc, false, 'HDMI 1 is not eARC on B4');
      assert.strictEqual(rB4.inputs[1].earc, false, 'HDMI 2 is not eARC on B4');
      assert.strictEqual(rB4.inputs[2].earc, true, 'HDMI 3 is eARC on B4');

      // Fallback: arccontroller absent/failed, but CEC audio receiver is detected on HDMI 2
      telemetry.clearCache();
      mockEnv.luna[arcEdidUri] = { returnValue: false };
      mockEnv.luna['com.webos.service.eim/getAllInputStatus'] = {
        returnValue: true,
        arcDevice: true,
        devices: [
          { id: 'HDMI_1', port: 1, connected: true, hdmiPlugIn: true },
          { id: 'HDMI_2', port: 2, connected: true, hdmiPlugIn: true, subList: [
            { id: 'SIMPLINK', cecpDevType: 5, portId: 2, osdName: 'AV Receiver' }
          ] }
        ]
      };
      telemetry.hdmiInputs(function (rCec) {
        assert.strictEqual(rCec.earcPort, 2, 'identified via detected CEC audio receiver');
        assert.strictEqual(rCec.inputs[1].earc, true, 'HDMI 2 has eARC via CEC');

        // Restore
        telemetry.clearCache();
        mockEnv.luna[arcEdidUri] = origEdid;
        mockEnv.luna['com.webos.service.eim/getAllInputStatus'] = origEim;
        console.log('  ✓ eARC port is dynamically detected from arccontroller, CEC or default');
      });
    });
  });
})();

(function testHdmiSeenKept() {
  var file = '/var/lib/tvweb/hdmi_seen';
  telemetry.noteHdmiSeen({ port: 1, phy_mode: 'FRL 48 Gbps', chroma: null, allm: false, vrr: true });
  assert.strictEqual(mockEnv.files[file], 'allm\nphy_mode\nvrr\n');
  mockEnv.files[file] = 'allm\nhdcp\n';
  telemetry.loadHdmiSeen();
  assert.strictEqual(telemetry.getCapabilitySignature().replace(',play_state', ''), 'allm,hdcp');
  delete mockEnv.files[file];
  telemetry.loadHdmiSeen();
  console.log('  ✓ the HDMI fields seen are kept across restarts');
})();

// 7. Format helpers
(function testFormatters() {
  assert.strictEqual(telemetry.formatPicMode('expert1'), 'ISF Expert (Bright)');
  assert.strictEqual(telemetry.formatSoundOutput('tv_speaker'), 'TV Speaker');
  assert.strictEqual(telemetry.formatSoundOutput('ext_speaker_optical'), 'Optical');
  assert.strictEqual(telemetry.formatSoundOutput('ext_speaker_builtin_lg_optical'), 'Optical');
  assert.strictEqual(telemetry.formatSoundOutput('ext_speaker_arc'), 'HDMI ARC');
  assert.strictEqual(telemetry.formatSoundOutput('usb_speaker'), 'Usb Speaker');
  assert.strictEqual(telemetry.formatPicMode('hdrCinemaBright'), 'HDR Cinema Bright');
  assert.strictEqual(telemetry.formatPicMode('hdrFilmMaker'), 'HDR Filmmaker');
  assert.strictEqual(telemetry.formatPicMode('dolbyHdrSomethingNew'), 'Dolby Vision Something New');
  assert.strictEqual(telemetry.formatDynamicRange('hdr10'), 'HDR10');
  console.log('  ✓ formatters map modes and dynamic ranges');
})();

(function testVolumeControl() {
  var vc = telemetry.volumeControl;
  // C2 (webOS 9.2): the newer service says how
  assert.strictEqual(vc({ adjustVolume: true, externalDeviceControl: false, volume: 9 }), 'level');
  assert.strictEqual(vc({ adjustVolume: false, externalDeviceControl: false, volume: 10 }), 'none', 'optical');
  assert.strictEqual(vc({ adjustVolume: false, externalDeviceControl: true, volumeSyncable: false, volume: 10 }), 'steps', 'HDMI ARC');
  assert.strictEqual(vc({ adjustVolume: false, externalDeviceControl: true, volumeSyncable: true, volume: 24 }), 'level',
    'a soundbar whose level the TV shows and sets (#406)');
  // B8 (webOS 4.4): -1, and the scenario is where the sound actually goes
  assert.strictEqual(vc(null, { volume: 3, scenario: 'mastervolume_tv_speaker' }), 'level');
  assert.strictEqual(vc(null, { volume: -1, scenario: 'mastervolume_ext_speaker_optical' }), 'none',
    'HDMI ARC chosen, no receiver: still optical');
  assert.strictEqual(vc(null, { volume: -1, scenario: 'mastervolume_ext_speaker_arc' }), 'steps');
  assert.strictEqual(vc(null, null), 'level');
  console.log('  ✓ the volume is set, stepped or left alone by where the sound goes');
})();

// A refusal holds for the route it came on, whatever the flags say, and ends
// when the sound goes elsewhere.
(function testVolumeRefusedRoute() {
  var rvc = telemetry.routedVolumeControl;
  var optical = { soundOutput: 'external_optical', adjustVolume: true, externalDeviceControl: false, volume: 10 };
  var speaker = { soundOutput: 'tv_speaker', adjustVolume: true, externalDeviceControl: false, volume: 12 };
  assert.strictEqual(rvc(optical), 'level', 'as the TV reports it');
  telemetry.noteVolumeRefused();
  assert.strictEqual(rvc(optical), 'none', 'refused there');
  assert.strictEqual(rvc(speaker), 'level', 'the sound moved');
  assert.strictEqual(rvc(optical), 'level', 'back on optical, offered again');
  telemetry.noteVolumeRefused();
  assert.strictEqual(rvc(null, { volume: 10, scenario: 'mastervolume_ext_speaker_optical' }), 'level',
    'a route named by the older service is another route');
  console.log('  ✓ a refused volume change holds until the sound goes elsewhere');
})();

// 8. Picture engine info parsing tests
(function testPictureEngineInfo() {
  var orig = mockEnv.files['/proc/lg/pe/hdr_status'];

  // SDR source after HDR content: hdrStatus is hdr10(sdr)
  mockEnv.files['/proc/lg/pe/hdr_status'] =
    'VPQ_PQ_MODE_INFO=\n' +
    '[0]{hdrStatus:hdr10(sdr),colorimetry:bt601,peakLuminance:1000,supportPrime:0,reserved:255}\n' +
    '[1]{hdrStatus:sdr(sdr),colorimetry:bt601,peakLuminance:0,supportPrime:0,reserved:255}\n';
  var pe1 = telemetry.getPictureEngineInfo();
  assert.deepEqual(pe1, { colorimetry: 'BT.601', hdr_mode: 'sdr' });

  // Active HDR10: hdrStatus is hdr10(hdr10)
  mockEnv.files['/proc/lg/pe/hdr_status'] =
    'VPQ_PQ_MODE_INFO=\n' +
    '[0]{hdrStatus:hdr10(hdr10),colorimetry:bt2020,peakLuminance:1000,supportPrime:0,reserved:255}\n' +
    '[1]{hdrStatus:sdr(sdr),colorimetry:bt601,peakLuminance:0,supportPrime:0,reserved:255}\n';
  var pe2 = telemetry.getPictureEngineInfo();
  assert.deepEqual(pe2, { colorimetry: 'BT.2020', hdr_mode: 'hdr10' });

  // Standard SDR: hdrStatus is sdr(sdr)
  mockEnv.files['/proc/lg/pe/hdr_status'] =
    'VPQ_PQ_MODE_INFO=\n' +
    '[0]{hdrStatus:sdr(sdr),colorimetry:bt709,peakLuminance:1000,supportPrime:0,reserved:255}\n' +
    '[1]{hdrStatus:sdr(sdr),colorimetry:bt601,peakLuminance:0,supportPrime:0,reserved:255}\n';
  var pe3 = telemetry.getPictureEngineInfo();
  assert.deepEqual(pe3, { colorimetry: 'BT.709', hdr_mode: 'sdr' });

  // HLG: hdrStatus is hlg(hlg)
  mockEnv.files['/proc/lg/pe/hdr_status'] =
    'VPQ_PQ_MODE_INFO=\n' +
    '[0]{hdrStatus:hlg(hlg),colorimetry:bt2020,peakLuminance:1000,supportPrime:0,reserved:255}\n';
  var pe4 = telemetry.getPictureEngineInfo();
  assert.deepEqual(pe4, { colorimetry: 'BT.2020', hdr_mode: 'hlg' });

  // Unparenthesized fallback
  mockEnv.files['/proc/lg/pe/hdr_status'] = 'hdrStatus:hdr10,colorimetry:bt2020\n';
  var pe5 = telemetry.getPictureEngineInfo();
  assert.deepEqual(pe5, { colorimetry: 'BT.2020', hdr_mode: 'hdr10' });

  // Missing file returns null
  delete mockEnv.files['/proc/lg/pe/hdr_status'];
  assert.strictEqual(telemetry.getPictureEngineInfo(), null);

  mockEnv.files['/proc/lg/pe/hdr_status'] = orig;
  console.log('  ✓ getPictureEngineInfo parses active signal and drops fixed peak luminance');
})();

// 8a. Realtek /proc/lgtv-driver/hdmi_status/hdmi.p* fallback (e.g. 55NANO756PR, webOS 6.5.3)
(function testRealtekHdmiStatus() {
  var lg0 = mockEnv.files['/proc/lg/hdmi20/port0/status'];
  var lg1 = mockEnv.files['/proc/lg/hdmi20/port1/status'];
  delete mockEnv.files['/proc/lg/hdmi20/port0/status'];
  delete mockEnv.files['/proc/lg/hdmi20/port1/status'];

  mockEnv.files['/proc/lgtv-driver/hdmi_status/hdmi.p0'] = [
    '===== HDMI STATUS =====',
    'hpd_state : 1',
    'hwport:1',
    'timing_v_freq:500',
    'timing_active_w:3840',
    'timing_active_h:2160',
    'timing_scan_type:1',
    'color_depth:0',
    'allm_mode:0',
    'avi_pixel_encoding:1',
    'avi_vic:96',
    'phy_lock_status:1',
    'link_hdmi_5v:1',
    'link_frame_rate_x100_hz:5000',
    'link_video_width:3840',
    'link_video_height:2160',
    'link_color_space:1',
    'link_color_depth:8',
    'pixel_clock_khz:594000'
  ].join('\n');
  mockEnv.files['/proc/lgtv-driver/hdmi_status/hdmi.p1'] = [
    '===== HDMI STATUS =====',
    'hpd_state : 1',
    'hwport:2',
    'timing_active_w:0',
    'timing_active_h:0',
    'phy_lock_status:0',
    'link_hdmi_5v:0'
  ].join('\n');
  mockEnv.files['/proc/lgtv-driver/hdmi_status/hdmi.p2'] = [
    '===== HDMI STATUS =====',
    'hpd_state : 1',
    'hwport:3',
    'timing_active_w:3840',
    'timing_active_h:2160',
    'phy_lock_status:0',
    'link_hdmi_5v:1'
  ].join('\n');

  var map = { 1: 0, 2: 1, 3: 2, 4: 3 };
  assert.strictEqual(telemetry.getCapabilities({}).hasHdmiProc, true, 'Realtek hdmi_status counts as HDMI proc');
  var ports = telemetry.hdmiPorts();
  assert.strictEqual(ports.length, 3);
  assert.deepEqual(ports[0], {
    port: 0, connected: true, resolution: '3840x2160', refreshHz: 50,
    pixelClockMhz: 594, colorDepth: '8bit', interlaced: false
  });
  assert.strictEqual(ports[1].connected, false, 'hpd_state alone is not a lock');
  assert.strictEqual(ports[2].connected, false, 'sleeping 5V source with phy_lock_status:0 is not active');
  assert.strictEqual(ports[2].resolution, null, 'stale timing on unlocked Realtek port is ignored');

  assert.strictEqual(telemetry.getVideoSignal(0), '3840x2160 @ 50Hz');
  assert.strictEqual(telemetry.getVideoSignal(1), null);
  var sig = telemetry.getHdmiSignal(1, map);
  assert.strictEqual(sig.signal, '3840x2160 @ 50Hz');
  assert.deepEqual(sig.timing, { width: 3840, height: 2160, refresh_hz: 50 });
  assert.strictEqual(sig.diag.chroma, 'YCbCr 4:2:2');
  assert.strictEqual(sig.diag.allm, false);
  assert.strictEqual(sig.diag.phy_mode, null);
  assert.strictEqual(sig.diag.vrr, null);
  assert.strictEqual(telemetry.getHdmiSignal(2, map), null);
  assert.strictEqual(telemetry.getHdmiSignal(3, map), null);

  var st = telemetry.readHdmiStatus();
  assert.deepEqual(telemetry.hdmiSources(st, map), [
    { input: 1, receiver: 0, powered: true },
    { input: 2, receiver: 1, powered: false },
    { input: 3, receiver: 2, powered: true }
  ]);
  assert.deepEqual(telemetry.hdmiLinks(st, map), []);

  delete mockEnv.files['/proc/lgtv-driver/hdmi_status/hdmi.p0'];
  delete mockEnv.files['/proc/lgtv-driver/hdmi_status/hdmi.p1'];
  delete mockEnv.files['/proc/lgtv-driver/hdmi_status/hdmi.p2'];
  mockEnv.files['/proc/lg/hdmi20/port0/status'] = lg0;
  mockEnv.files['/proc/lg/hdmi20/port1/status'] = lg1;
  console.log('  ✓ Realtek /proc/lgtv-driver/hdmi_status parses timing, chroma, ALLM, and 5V state');
})();

// 9. Capabilities test
(function testCapabilities() {
  var caps = telemetry.getCapabilities({ isOled: true });
  assert.strictEqual(caps.isOled, true);
  assert.strictEqual(caps.thermalPresent, true);
  assert.strictEqual(caps.emmcWearPresent, true);
  console.log('  ✓ getCapabilities produces filter flags');
})();

// 9a. Process lists carry the pid
(function testParseProcesses() {
  var lines = ['  PID   RSS COMMAND          COMMAND'];
  for (var i = 1; i <= 11; i++) {
    lines.push('  ' + (100 + i) + '  ' + (i * 1024) + ' worker' + i + '          /usr/bin/worker' + i + ' --slot ' + i);
  }
  lines.push(' 3794 40960 hal-gal          /usr/sbin/hal-gal -d --config /etc/hal gal.conf');
  lines.push(' 4120 20480                  /usr/bin/kitchen-relay');
  lines.push(' 4121 15360                  /usr/bin/livingroom-feeder --room living room');
  var out = lines.join('\n') + '\n';

  var r = telemetry.parseProcesses(out, false);
  assert.strictEqual(r.count, 14);
  assert.strictEqual(r.top.length, 10, 'ten largest by default');
  assert.deepEqual(r.top[0], { pid: 3794, name: 'hal-gal', mb: 40 });
  assert.deepEqual(r.top[1], { pid: 4120, name: 'kitchen-relay', mb: 20 });
  assert.deepEqual(r.top[2], { pid: 4121, name: 'livingroom-feeder', mb: 15 });
  assert.deepEqual(r.top[3], { pid: 111, name: 'worker11', mb: 11 });

  var all = telemetry.parseProcesses(out, true);
  assert.strictEqual(all.top.length, 14, 'every process with all');
  assert.deepEqual(all.top[13], { pid: 101, name: 'worker1', mb: 1 });
  assert.strictEqual(all.totalMb, r.totalMb);
  console.log('  ✓ parseProcesses reads pids, a blank comm, and every process with all');
})();

(function testCpuProcessRows() {
  var first = { total: 1000, procs: {
    '3794': { ticks: 100, comm: 'hal-gal' },
    '812': { ticks: 50, comm: 'surfacemgr' },
    '900': { ticks: 10, comm: 'idle-one' }
  } };
  var second = { total: 2000, procs: {
    '3794': { ticks: 350, comm: 'hal-gal' },
    '812': { ticks: 100, comm: 'surfacemgr' },
    '900': { ticks: 10, comm: 'idle-one' },
    '950': { ticks: 40, comm: 'just-started' }
  } };
  // Read from /proc for the name, so kept off the real host's processes.
  mockEnv.files['/proc/3794/cmdline'] = '/usr/sbin/hal-gal\0-d\0';
  mockEnv.files['/proc/812/cmdline'] = null;
  var r = telemetry.cpuProcessRows(first, second, 1000);
  assert.deepEqual(r.rows, [
    { pid: 3794, name: 'hal-gal', pct: 25 },
    { pid: 812, name: 'surfacemgr', pct: 5 }
  ]);
  assert.strictEqual(r.busy, 30);
  console.log('  ✓ cpuProcessRows carries the pid of each busy process');
})();

// 9. Installed apps tests
telemetry.refreshInstalledApps(function (apps) {
  assert.ok(Array.isArray(apps), 'Expected array of apps');
  assert.strictEqual(apps.length, 2);
  assert.strictEqual(apps[0].id, 'netflix');
  assert.strictEqual(apps[1].id, 'youtube.leanback.v4');
  console.log('  ✓ refreshInstalledApps parses apps from listApps');

  // Test webOS 6+ shape where listApps returns launchPoints (issue #145)
  telemetry.clearCache();
  var origListApps = mockEnv.luna['com.webos.applicationManager/listApps'];
  mockEnv.luna['com.webos.applicationManager/listApps'] = {
    returnValue: true,
    launchPoints: [
      { id: 'netflix', title: 'Netflix', iconColor: '#E50914' },
      { id: 'com.webos.app.discovery', title: 'Apps', iconColor: 'red' },
      { id: 'com.webos.app.container', title: 'Container' },
      { id: 'hidden.app', title: 'Hidden', visible: false }
    ]
  };

  telemetry.refreshInstalledApps(function (lpApps) {
    assert.strictEqual(lpApps.length, 2);
    assert.strictEqual(lpApps[0].id, 'com.webos.app.discovery');
    assert.strictEqual(lpApps[1].id, 'netflix');
    console.log('  ✓ refreshInstalledApps parses launchPoints array (webOS 6+ / issue #145)');
    assert.strictEqual(lpApps[1].iconColor, '#e50914');
    assert.strictEqual('iconColor' in lpApps[0], false);
    console.log('  ✓ refreshInstalledApps keeps a valid iconColor and drops anything else');

    // A live event expires the stats but keeps the app list: the next read
    // does not scan the apps again.
    telemetry.expireStats();
    mockEnv.luna['com.webos.applicationManager/listApps'] = { returnValue: true, launchPoints: [{ id: 'other', title: 'Other' }] };
    telemetry.refreshInstalledApps(function (kept) {
      assert.strictEqual(kept.length, 2);
      assert.strictEqual(kept[1].id, 'netflix');
      console.log('  ✓ expireStats keeps the installed app list');

      // ...until a minute has passed, when an app removed without an event
      // drops off the list.
      var realNow = Date.now;
      Date.now = function () { return realNow() + 61000; };
      telemetry.refreshInstalledApps(function (rescanned) {
        Date.now = realNow;
        assert.strictEqual(rescanned.length, 1);
        assert.strictEqual(rescanned[0].id, 'other');
        console.log('  ✓ the installed app list is read again after a minute');
      });
    });

    // Test fallback to listLaunchPoints when listApps returns empty/fails
    telemetry.clearCache();
    mockEnv.luna['com.webos.applicationManager/listApps'] = { returnValue: false };
    mockEnv.luna['com.webos.applicationManager/listLaunchPoints'] = {
      returnValue: true,
      launchPoints: [
        { id: 'amazon', title: 'Prime Video' }
      ]
    };

    telemetry.refreshInstalledApps(function (fallbackApps) {
      assert.strictEqual(fallbackApps.length, 1);
      assert.strictEqual(fallbackApps[0].id, 'amazon');
      console.log('  ✓ refreshInstalledApps falls back to listLaunchPoints');

      // Restore original handlers
      mockEnv.luna['com.webos.applicationManager/listApps'] = origListApps;
      mockEnv.luna['com.webos.applicationManager/listLaunchPoints'] = {
        returnValue: true,
        launchPoints: [
          { id: 'netflix', title: 'Netflix' },
          { id: 'youtube.leanback.v4', title: 'YouTube' }
        ]
      };

      // 10. Full collectStats test (async). configd has no input map, so
      // HDMI 1 and 2 are on receivers 3 and 2 by the base table.
      var hdmiFiles = mockEnv.files;
      hdmiFiles['/proc/lg/hdmi20/port3/status'] = hdmiFiles['/proc/lg/hdmi20/port0/status'];
      hdmiFiles['/proc/lg/hdmi20/port2/status'] = hdmiFiles['/proc/lg/hdmi20/port1/status'];
      telemetry.clearCache();
      telemetry.collectStats(function (stats) {
        assert.ok(stats, 'Expected stats payload');
        assert.strictEqual(stats.ok, true);
        assert.strictEqual(stats.tvwebVersion, '0.36.0');
        assert.strictEqual(stats.temp, 48);
        assert.ok(stats.mem && stats.mem.total > 0, 'Expected mem stats');
        assert.ok(stats.swap && stats.swap.total > 0, 'Expected swap stats');
        assert.strictEqual(stats.wifi.level, -63);
        assert.ok(stats.oled && stats.oled.panel_hours === 3500);
        assert.ok(Array.isArray(stats.apps) && stats.apps.length === 2);
        assert.strictEqual(stats.signal, '3840x2160 @ 120Hz', 'stats signal matches active HDMI 2 input');
        assert.ok(stats.hdmi_diag && stats.hdmi_diag.port === 2, 'stats hdmi_diag matches HDMI 2\'s receiver 2');
        assert.deepEqual(stats.source_frame_rate, { hz: 119, vrr_type: 'gsync', port: 'HDMI2' });
        assert.deepEqual(gameAsked, ['com.webos.app.hdmi2']);
        assert.deepEqual(stats.picture_engine, { colorimetry: 'BT.709', hdr_mode: 'sdr' });
        assert.strictEqual(stats.colorimetry, 'BT.709');
        assert.strictEqual(stats.signal_format, null, 'no videooutput reply, no signal format');
        // The mock's picture settings have no dimension: shown as SDR, but not
        // reported as the TV's own value.
        assert.strictEqual(stats.picture.dynamicRange, 'SDR');
        assert.strictEqual(stats.picture.dynamicRange_raw, null);
        // Nor a backlight: the dashboards' 50, and null as read.
        assert.strictEqual(stats.picture.backlight, 50);
        assert.strictEqual(stats.picture.backlight_raw, null);

        console.log('  ✓ collectStats aggregates full telemetry payload including apps');

        // Internal app (Jellyfin/Moonfin/Netflix) foreground reporting null signal
        var origApp = mockEnv.luna['com.webos.applicationManager/getForegroundAppInfo'];
        mockEnv.luna['com.webos.applicationManager/getForegroundAppInfo'] = { returnValue: true, appId: 'org.jellyfin.webos' };
        telemetry.clearCache();
        telemetry.collectStats(function (internalStats) {
          assert.strictEqual(internalStats.signal, null, 'internal app yields null signal');
          assert.strictEqual(internalStats.hdmi_diag, null, 'internal app yields null hdmi_diag');
          assert.strictEqual(internalStats.source_frame_rate, null, 'internal app yields no frame rate');
          assert.strictEqual(gameAsked[gameAsked.length - 1], '', 'off an input, game.js is told so');

          // Switching to HDMI 1 (receiver 3)
          mockEnv.luna['com.webos.applicationManager/getForegroundAppInfo'] = { returnValue: true, appId: 'com.webos.app.hdmi1' };
          telemetry.clearCache();
          telemetry.collectStats(function (hdmi1Stats) {
            assert.strictEqual(hdmi1Stats.signal, '3840x2160 @ 60Hz', 'HDMI 1 yields receiver 3\'s signal');
            assert.ok(hdmi1Stats.hdmi_diag && hdmi1Stats.hdmi_diag.port === 3, 'HDMI 1 yields receiver 3\'s diagnostics');

            // A source at 24 Hz under QMS, LG giving the mode's 60 (#565).
            hdmiFiles['/proc/lg/hdmi20/port3/status'] = fs.readFileSync(path.join(__dirname, 'fixtures', 'hdmi20-c4', 'port3-2160p.status'), 'utf8')
              .replace('cvi_vfreq[5999]', 'cvi_vfreq[2399]').replace('QMSMode[0]', 'QMSMode[1]');
            gameReading = { frameRate: 60, vrrType: 'off', port: 'HDMI1' };
            telemetry.clearCache();
            telemetry.collectStats(function (qmsStats) {
            assert.strictEqual(qmsStats.signal, '3840x2160 @ 24Hz');
            assert.deepEqual(qmsStats.source_frame_rate, { hz: 24, vrr_type: 'off', port: 'HDMI1' }, 'the rate sent, not the mode\'s');
            assert.strictEqual(qmsStats.hdmi_diag.qms, true);
            assert.strictEqual(qmsStats.hdmi_diag.vrr, false, 'QMS is not VRR');
            gameReading = { frameRate: 119, vrrType: 'gsync', port: 'HDMI2' };
            console.log('  ✓ under QMS the frame rate follows the source');

            // HDMI 2 with receiver 2 idle takes nothing from receiver 1.
            delete hdmiFiles['/proc/lg/hdmi20/port2/status'];
            delete hdmiFiles['/proc/lg/hdmi20/port3/status'];
            mockEnv.luna['com.webos.applicationManager/getForegroundAppInfo'] = { returnValue: true, appId: 'com.webos.app.hdmi2' };
            telemetry.clearCache();
            telemetry.collectStats(function (idleStats) {
              assert.strictEqual(idleStats.signal, null, 'receiver 1 is not HDMI 2\'s');
              assert.strictEqual(idleStats.hdmi_diag, null);

              mockEnv.luna['com.webos.applicationManager/getForegroundAppInfo'] = origApp;
              console.log('  ✓ active foreground app determines HDMI signal and diagnostics');

              // 11. LG's Always Ready display reads as switched off, not "Active"
              var settings = mockEnv.luna['com.webos.service.settings/getSystemSettings'].settings;
              settings.lifeOnScreenMode = 'allEnabled';
              settings.backlight = '57';
              mockEnv.luna['com.webos.service.tvpower/power2/getPowerState'] =
                { returnValue: true, state: 'ACTIVE', 'sub state': 'always on display' };
              telemetry.clearCache();
              telemetry.collectStats(function (first) {
                assert.strictEqual(first.alwaysReadyScreen, true);
                assert.strictEqual(first.picture.backlight, 57);
                assert.strictEqual(first.picture.backlight_raw, 57);
                telemetry.clearCache();
                telemetry.collectStats(function (second) {
                  assert.strictEqual(second.powerState.raw, 'Always Ready');
                  delete settings.lifeOnScreenMode;
                  delete settings.backlight;
                  console.log('  ✓ the Always Ready display is reported as its own power state');

                  // 12. In LG's Gallery app, mode reports Gallery and modes array is empty
                  var origPicGet = mockEnv.luna['com.webos.service.settings/getSystemSettings'];
                  mockEnv.luna['com.webos.service.settings/getSystemSettings'] = {
                    returnValue: true,
                    dimension: { input: 'gallery', dynamicRange: 'sdr' },
                    settings: { pictureMode: 'vivid', backlight: '80' }
                  };
                  telemetry.clearCache();
                  telemetry.collectStats(function (galleryStats) {
                    assert.strictEqual(galleryStats.picture.mode, 'Gallery');
                    assert.strictEqual(galleryStats.picture.mode_raw, 'gallery');
                    assert.strictEqual(galleryStats.picture.dynamicRange, 'SDR');
                    assert.deepEqual(galleryStats.picture.modes, []);
                    console.log('  ✓ Gallery app reports Gallery picture mode with locked preset list');
                    mockEnv.luna['com.webos.service.settings/getSystemSettings'] = origPicGet;

                    // 13. A clock stepped back does not keep serving the last stats
                    mockEnv.files['/proc/uptime'] = '99999.00 45678.90\n';
                    var realNow = Date.now;
                    Date.now = function () { return realNow() - 600000; };
                    telemetry.collectStats(function (third) {
                      Date.now = realNow;
                      // Asserted outside: collectStats swallows what its callbacks throw.
                      setImmediate(function () {
                        assert.strictEqual(third.uptime, 99999);
                        console.log('  ✓ a clock stepped back does not keep serving the last stats');
                        audioOutputs();
                      });
                    });
                  });
                });
              });
            });
            });
          });
        });
      });
    });
  });
});

// 13. The audio output is named from the volume service where it answers.
// Replies from a C4 (webOS 9.2) on three outputs.
function audioOutputs() {
  var VOLUME_STATUS = { ossActivate: false, volumeLimiter: 'none', maxVolume: 100, volumeLimitable: true,
    activeStatus: true, soundOutput: 'tv_speaker', volume: 0, mode: 'normal', externalDeviceControl: false,
    muteStatus: false, volumeSyncable: true, adjustVolume: true };
  function volumeStatus(changes) {
    var vs = {}, k;
    for (k in VOLUME_STATUS) vs[k] = VOLUME_STATUS[k];
    for (k in changes) vs[k] = changes[k];
    return { returnValue: true, volumeStatus: vs };
  }
  var NO_SCENARIO = { returnValue: false, errorCode: 3, errorText: 'failed to get parameter (invalid scenario name?)' };
  var cases = [
    ['TV Speaker', { returnValue: true, muted: false, volume: 0, scenario: 'mastervolume_tv_speaker' },
      volumeStatus({}), 'TV Speaker'],
    ['Optical + TV Speaker', { returnValue: true, muted: false, volume: 0, scenario: 'mastervolume_tv_speaker_ext' },
      volumeStatus({ soundOutput: 'tv_external_speaker', volumeSyncable: false }), 'TV Speaker + Optical'],
    ['Bluetooth + TV Speaker, nothing paired', NO_SCENARIO,
      volumeStatus({ soundOutput: 'tv_speaker_bt_surround', externalDeviceControl: true }), 'TV Speaker + Bluetooth'],
    ['neither service naming an output', NO_SCENARIO,
      { returnValue: false, errorText: 'not answering' }, 'Internal'],
    // The newer service refused for good: from here on, an older TV.
    ['a TV without the volume service', { returnValue: true, muted: false, volume: -1, scenario: 'mastervolume_ext_speaker_optical' },
      { returnValue: false, errorCode: -1, errorText: 'Unknown method "getVolume" for category "/master"' }, 'Optical'],
    ['a TV without the volume service, no scenario', NO_SCENARIO, null, 'Internal']
  ];
  var seen = [];
  (function next(i) {
    if (i === cases.length) {
      // Asserted outside: collectStats swallows what its callbacks throw.
      return setImmediate(function () {
        for (var j = 0; j < cases.length; j++) {
          assert.strictEqual(seen[j], cases[j][3], cases[j][0]);
        }
        console.log('  ✓ the audio output is named from the volume service, and from the scenario without it');
        testHdmiDeviceSeen(function () { testNetworkNameWebos2(function () {
          console.log('ALL test-telemetry.js assertions passed!\n');
          mockEnv.restore();
        }); });
      });
    }
    mockEnv.luna['com.webos.audio/getSoundOut'] = cases[i][1];
    mockEnv.luna['com.webos.service.audio/master/getVolume'] = cases[i][2];
    telemetry.clearCache();
    telemetry.collectStats(function (stats) {
      seen.push(stats.audio_output);
      next(i + 1);
    });
  })(0);
}

// webOS 2 answers connectionmanager/getStatus with "Unknown method" and names it getstatus.
function testNetworkNameWebos2(done) {
  var S = 'com.palm.connectionmanager/';
  mockEnv.luna[S + 'getStatus'] = { returnValue: false, errorCode: -1, errorText: 'Unknown method "getStatus" for category "/"' };
  mockEnv.luna[S + 'getstatus'] = { returnValue: true, wifi: { state: 'connected', ssid: 'Example' } };
  mockEnv.luna['com.palm.wifi/getstatus'] = { returnValue: true, networkInfo: { signalBars: 3, signalLevel: 72 } };
  telemetry.clearCache();
  telemetry.collectStats(function (stats) {
    assert.strictEqual(stats.ssid, 'Example', 'the network name is read through the older method name');
    telemetry.clearCache();
    delete mockEnv.luna[S + 'getStatus'];
    telemetry.collectStats(function (again) {
      assert.strictEqual(again.ssid, 'Example', 'and the older name is kept from then on');
      assert.strictEqual(again.wifiPercent, again.wifi ? undefined : 72, 'the signal is a percentage where the driver gives none');
      delete mockEnv.luna[S + 'getstatus'];
      delete mockEnv.luna['com.palm.wifi/getstatus'];
      console.log('  ✓ The network name is read on webOS 2, whose method is getstatus');
      done();
    });
  });
}
