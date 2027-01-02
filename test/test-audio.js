// Public audio snapshots and the boundary before a privileged helper runs.
var assert = require('assert');
var PassThrough = require('stream').PassThrough;
var fs = require('fs');
var os = require('os');
var crypto = require('crypto');
var child = require('child_process');
var fixture = require('./fixtures/audio-g3.json');
var mock = require('./mocks/mock-env').createMockEnv({ files: fixture.files });
mock.files['/usr/bin/gst-inspect-1.0'] = null;
mock.install();
var audio = require('../server/lib/audio');
var routes = require('../server/lib/routes');
var originalRelease = os.release;
var originalExec = child.execFile;
var originalHash = crypto.createHash;
var originalStat = fs.statSync;
var responses;
var launches = 0;
var reads = 0;
var calls = [];
var mapReads = 0;
var expectedNowMaps = 0;
var before;
var cases = [];
function refuseLaunch() { launches++; throw new Error('A refused override must not start a process'); }
child.execFile = refuseLaunch;
function call(uri, params, cb) {
  reads++;
  calls.push({ uri: uri, params: params });
  var response = responses[uri];
  cb(typeof response === 'function' ? response(params) : response || null);
}
audio.init({ luna: call, lunaCached: function (uri, params, ttl, cb) { call(uri, params, cb); },
  setTimeout: function (fn, ms) { assert.strictEqual(ms, 200); process.nextTick(fn); },
  hdmiReceiverMap: function (cb) { mapReads++; cb({ 1: 3, 2: 2, 3: 1, 4: 0 }); } });

function request(method, body, headers, callback, url) {
  var req = new PassThrough();
  req.url = url || '/api/audio'; req.method = method;
  req.headers = headers || { host: '127.0.0.1', 'content-type': 'application/json' };
  req.connection = { remoteAddress: '127.0.0.1' };
  var code;
  routes.handleRequest(req, { writeHead: function (n) { code = n; }, end: function (s) { callback(code, JSON.parse(s)); } });
  if (method === 'POST') req.end(JSON.stringify(body));
}
function format(st, id) { return st.tv.formats.filter(function (f) { return f.id === id; })[0]; }
function add(name, setup, check, body, headers) { cases.push({ name: name, setup: setup, check: check, body: body, headers: headers }); }

add('TV, receiver, local playback and negotiated transport stay separate', null, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.receiver.link, 'ARC', 'EDID eARC policy must not promote a negotiated ARC link');
  assert.strictEqual(format(st, 'dtshd').advertised, true, 'the actual input EDID is readable with speakers selected');
  assert.strictEqual(format(st, 'dts').receiver, false, 'a PCM-only receiver must not inherit the TV DTS declaration');
  assert.strictEqual(format(st, 'mat').playback, false, 'HDMI MAT advertisement does not declare a local TrueHD decoder');
  assert.strictEqual(format(st, 'dtsx').advertised, true, 'the captured EDID contains 5f7e07, including the DTS:X P1 bit');
  assert.strictEqual(st.live.input, null, 'AudioData with zero rate and an unstarted decoder is not live PCM');
  assert.strictEqual(st.live.inputReadable, true, 'the driver can say what comes in, so no audio is reported, not unavailable');
  assert.strictEqual(st.live.output, null);
});
add('current output settings override whole-category defaults', function () {
  var category = responses['com.webos.service.settings/getSystemSettings'];
  responses['com.webos.service.settings/getSystemSettings'] = function (params) {
    return params.keys ? { returnValue: true, settings: { soundOutput: 'external_arc', soundOutputDigital: 'passThrough' } } : category;
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.settings.soundOutput, 'external_arc');
  assert.strictEqual(st.settings.soundOutputDigital, 'passThrough');
});
add('a refused named output query retains older-TV category values', function () {
  var category = responses['com.webos.service.settings/getSystemSettings'];
  responses['com.webos.service.settings/getSystemSettings'] = function (params) {
    return params.keys ? { returnValue: false } : category;
  };
}, function (code, st) {
  var expected = fixture.responses['com.webos.service.settings/getSystemSettings'].settings;
  assert.strictEqual(code, 200);
  assert.strictEqual(st.settings.soundOutput, expected.soundOutput);
  assert.strictEqual(st.settings.soundOutputDigital, expected.soundOutputDigital);
});
add('inactive receivers do not retain stale advertised capabilities', function () {
  responses['com.webos.service.arccontroller/getARCState'].arcActivation = 'None';
}, function (code, st) {
  assert.strictEqual(st.receiver.formatsKnown, false);
  assert.strictEqual(format(st, 'dts').receiver, null);
});
add('unrecognised receiver descriptors remain unknown instead of rejected', function () {
  responses['com.webos.service.arccontroller/getARCState'].advancedEarcCapability.push({ audioCodingType: 'FutureCodec' });
}, function (code, st) {
  assert.strictEqual(format(st, 'pcm').receiver, true);
  assert.strictEqual(format(st, 'dts').receiver, null);
});
add('corrupt EDID and unknown config do not become unsupported formats', function () {
  mock.files['/proc/lg/hdmi20/port0/edid'] = fixture.files['/proc/lg/hdmi20/port0/edid'].replace('[0x1e]', '[0x1f]');
  responses['com.webos.service.arccontroller/getARCEDIDInfo'].edidInfo = [];
  responses['com.webos.service.config/getConfigs'].configs['tv.model.edidType'] = 'FutureFormat';
}, function (code, st) { assert.strictEqual(format(st, 'dts').advertised, null); });
add('older TVs without these APIs still return a usable unknown snapshot', function () {
  responses = {};
  mock.files['/etc/umediaserver/device_codec_capability_config.json'] = null;
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.receiver.link, 'unknown');
  assert.strictEqual(st.tv.playbackDeclarations, null);
  assert.strictEqual(format(st, 'dts').advertised, null);
});
add('malformed optional records cannot crash the capability endpoint', function () {
  responses['com.webos.service.arccontroller/getARCState'].advancedEarcCapability.unshift(null);
  responses['com.webos.service.arccontroller/getARCEDIDInfo'].edidInfo.unshift(null);
  responses['com.webos.service.eim/getAllInputStatus'].devices.unshift(null);
  mock.files['/etc/umediaserver/device_codec_capability_config.json'] = JSON.stringify({ audioCodecs: [null, {}, { name: 'DTS', channels: 6 }] });
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(format(st, 'dts').playback, true);
  assert.strictEqual(format(st, 'dts').receiver, null);
});

function setupLgEarcCapabilities(dtsx) {
  var arc = responses['com.webos.service.arccontroller/getARCState'];
  arc.arcActivation = 'eARC';
  arc.advancedEarcCapability = [
    { audioCodingType: 'PCM', maxChannelNumber: 8 },
    { audioCodingType: 'DD', maxChannelNumber: 6, hexSAD: '150750' },
    { audioCodingType: 'DD+', maxChannelNumber: 8, hexSAD: '570603' },
    { audioCodingType: 'MAT2PCM', maxChannelNumber: 8, hexSAD: '677e03' },
    { audioCodingType: 'DTSHD_MA', maxChannelNumber: 8, hexSAD: dtsx ? '5f5403' : '5f5401' },
    { audioCodingType: 'ONE_BIT_AUDIO', maxChannelNumber: 6 }
  ];
  if (dtsx) arc.advancedEarcCapability.push({ audioCodingType: 'DTSX_P1', maxChannelNumber: 8, hexSAD: '5f5403' });
  arc.earcCapability = arc.advancedEarcCapability.map(function (x) { return x.audioCodingType; });
}
add('LG capability names keep DD and DD+ distinct and do not infer receiver DTS:X', function () {
  setupLgEarcCapabilities(false);
}, function (code, st) {
  assert.strictEqual(code, 200);
  ['ac3', 'eac3', 'mat', 'dtshd'].forEach(function (id) { assert.strictEqual(format(st, id).receiver, true); });
  assert.strictEqual(format(st, 'dtsx').advertised, true);
  assert.strictEqual(format(st, 'dtsx').receiver, null);
});
add('explicit LG DTSX_P1 is recognised in advanced capabilities', function () {
  setupLgEarcCapabilities(true);
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(format(st, 'dtsx').receiver, true);
});
add('LG aliases are also recognised in the basic capability list', function () {
  setupLgEarcCapabilities(true);
  var arc = responses['com.webos.service.arccontroller/getARCState'];
  arc.advancedEarcCapability = [];
  arc.earcCapability = ['DD+', 'MAT2PCM', 'DTS_X_P1'];
}, function (code, st) {
  assert.strictEqual(format(st, 'eac3').receiver, true);
  assert.strictEqual(format(st, 'ac3').receiver, false);
  assert.strictEqual(format(st, 'mat').receiver, true);
  assert.strictEqual(format(st, 'dtsx').receiver, true);
});
function sadFallback(sad) {
  mock.files['/proc/lg/hdmi20/port0/edid'] = null;
  responses['com.webos.service.arccontroller/getARCEDIDInfo'].edidInfo = [
    { inputType: 'hdmi', port: 4, SADs: sad }
  ];
}
['235f5403', '5f7e07', '265f54035f5401'].forEach(function (sad) {
  add('LG SAD ' + sad + ' advertises DTS:X', function () {
    sadFallback(sad);
  }, function (code, st) {
    assert.strictEqual(code, 200);
    assert.strictEqual(format(st, 'dtsx').advertised, true);
  });
});

['235f5401', '23677e03', '5f54'].forEach(function (sad) {
  add('LG SAD ' + sad + ' leaves DTS:X unknown', function () {
    sadFallback(sad);
  }, function (code, st) {
    assert.strictEqual(code, 200);
    assert.strictEqual(format(st, 'dtsx').advertised, null);
  });
});

function c9Setup() {
  responses['com.webos.service.config/getConfigs'].configs['tv.model.hdmiSwitchType'] = 'HAWK2';
  responses['com.webos.service.config/getConfigs'].configs['tv.model.edidType'] = 'TrueHD';
  responses['com.webos.service.settings/getSystemSettings'].dimension = { input: 'hdmi1' };
  var base = [], extension = [], i;
  for (i = 0; i < 128; i++) { base.push(0); extension.push(0); }
  [0, 255, 255, 255, 255, 255, 255, 0].forEach(function (n, offset) { base[offset] = n; });
  base[126] = 1;
  var data = [0x2f, 0x0d, 7, 7, 0x15, 7, 0x50, 0x57, 7, 1, 0x67, 4, 3, 0x3d, 0x1e, 0xc0];
  extension[0] = 2; extension[1] = 3; extension[2] = 4 + data.length; extension[3] = 0x40;
  data.forEach(function (n, offset) { extension[offset + 4] = n; });
  [base, extension].forEach(function (block) { var sum = 0; for (var j = 0; j < 127; j++) sum += block[j]; block[127] = (-sum) & 255; });
  responses['com.webos.service.tv.systemproperty/getEdidData'] = { returnValue: true, edidData: { length: 256, data: base.concat(extension) } };
  responses['com.webos.service.arccontroller/getARCState'] = { returnValue: false };
  responses['com.webos.service.arccontroller/getARCEDIDInfo'] = { returnValue: false };
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = { returnValue: false };
  ['/proc/lgtv-driver/audio/sndout', '/proc/lgtv-driver/audio/hdmi', '/proc/lgtv-driver/audio/adec.p0', '/proc/lgtv-driver/audio/adec.p1'].forEach(function (name) { mock.files[name] = null; });
  mock.files['/proc/lg/hdmi20/port3/status'] = 'connected: on\ntiming-invalid: no (0)\nstable_cnt: 24 (VIDEO Status)\nAIF-CC2-0: 0x00000005 (channel count)\nAIF-CA7-0: 0x0000000b (channel allocation)\nAIF-SF2-0: 0x00000000 (sample frequency)\n';
}
function c9Mat(kind) {
  c9Setup();
  expectedNowMaps = ['ambiguous', 'no signal', 'native'].indexOf(kind) === -1 ? 1 : 0;
  var input = 'com.webos.service.audio/tv/getAudioInputProperty';
  if (kind === 'no signal') responses[input] = { returnValue: true, audioSignalExist: false };
  if (kind === 'native') responses[input] = { returnValue: true, audioInputProperty: [{ codec: 'pcm' }] };
  var path = '/proc/lg/hdmi20/port3/status';
  mock.files[path] = mock.files[path].replace('0x00000005', '0x00000000');
  mock.files['/proc/aaudio/dot_module_connection'] = 'label="HDMI_IN_0_01"; label="DEC_1_09";' +
    (kind === 'ambiguous' ? ' label="DEC_2_10";' : '');
  mock.files['/proc/aaudio/module/HDMI_IN_0/status'] =
    '= State : 2\n= Hdmi Port No. : 3\n= Hdmi mode : 4\n= ES data type : 22\n= Number of Channels : 2';
  var reads = 0;
  Object.defineProperty(mock.files, '/proc/aaudio/module/DEC_1/status', {
    configurable: true, enumerable: true, get: function () {
      reads++;
      return '*** MATDEC INFO ***\n= State : 2\n= ES Info : Sampling Rate : 48000\n' +
        '= ES Info : Input Channel : 16\n= ES Info : Output Channel : 8\n' +
        '= ES Info : DTHD (0:PCM, 1:DTHD) : ' + (kind === 'mat' ? 0 : 1) +
        '\n= ES Info : ATMOS (1:ATMOS) : ' + (kind === 'switch' ? reads % 2 : 1) +
        '\n= DECInfo : Decoding Count : ' + (kind === 'paused' ? 10 : reads);
    }
  });
  if (kind === 'wrong port') responses['com.webos.service.settings/getSystemSettings'].dimension.input = 'hdmi3';
  if (kind === 'unstable') mock.files[path] = mock.files[path].replace('stable_cnt: 24', 'stable_cnt: 0');
}
['truehd', 'mat', 'paused', 'switch', 'wrong port', 'ambiguous', 'unstable', 'native', 'no signal'].forEach(function (kind) {
  add('C9 MAT decoder ' + kind, function () { c9Mat(kind); }, function (code, st) {
    if (kind === 'native') return assert.strictEqual(st.live.input.codec, 'PCM');
    if (kind !== 'truehd' && kind !== 'mat') return assert.strictEqual(st.live.input, null);
    assert.strictEqual(st.live.inputReadable, true);
    assert.deepEqual(st.live.signal, { decoderOutputChannels: 8 });
    assert.deepEqual(audio.summary(st).source, { codec: kind === 'mat' ? 'Dolby MAT' : 'Dolby TrueHD',
      immersive: 'Dolby Atmos', sampleRate: 48000, channels: null });
  });
});
add('C9 uses its input dimension and authoritative HAWK2 native EDID', c9Setup, function (code, st) {
  assert.strictEqual(st.tv.input, 1);
  assert.deepEqual(calls.filter(function (entry) { return /getEdidData$/.test(entry.uri); })[0].params, { inputType: 0, portNumber: 1 });
  assert.strictEqual(format(st, 'dts').advertised, true, 'TrueHD family must not erase the actual core DTS declaration');
  assert.strictEqual(format(st, 'dtshd').advertised, false, 'the native EDID wins over a lower driver buffer');
  assert.strictEqual(st.live.hdmi.channels, 6);
  assert.strictEqual(st.live.hdmi.channelAllocation, 11);
  assert.strictEqual(st.live.hdmi.sampleRate, null, 'an unspecified frequency is not assumed to be 48 kHz');
  assert.strictEqual(st.live.input, null, 'an InfoFrame does not establish live audio or PCM decoding');
  assert.strictEqual(st.live.inputReadable, false, 'with neither the input service nor the driver, what comes in cannot be read');
  assert.strictEqual(st.receiver.link, 'unknown', 'the eARC setting is not a negotiated link');
});
add('a failed HAWK2 read remains unknown instead of falling back to a family guess', function () {
  c9Setup(); responses['com.webos.service.tv.systemproperty/getEdidData'] = { returnValue: false };
}, function (code, st) { assert.strictEqual(format(st, 'dts').advertised, null); assert.strictEqual(format(st, 'mat').advertised, null); });
add('a corrupt native HAWK2 checksum stays unknown', function () {
  c9Setup(); responses['com.webos.service.tv.systemproperty/getEdidData'].edidData.data[140] ^= 1;
}, function (code, st) { assert.strictEqual(format(st, 'dts').advertised, null); });
add('native EDID length and bytes must agree', function () {
  c9Setup(); responses['com.webos.service.tv.systemproperty/getEdidData'].edidData.length = 128;
}, function (code, st) { assert.strictEqual(format(st, 'pcm').advertised, null); });
add('native EDID byte values must be valid', function () {
  c9Setup(); responses['com.webos.service.tv.systemproperty/getEdidData'].edidData.data[145] = '7';
}, function (code, st) { assert.strictEqual(format(st, 'dts').advertised, null); });
add('stale or unspecified HDMI channel information stays absent', function () {
  c9Setup(); mock.files['/proc/lg/hdmi20/port3/status'] = mock.files['/proc/lg/hdmi20/port3/status'].replace('0x00000005', '0x00000000');
}, function (code, st) { assert.strictEqual(st.live.hdmi, null); });
add('disconnected HDMI must not retain its last audio layout', function () {
  c9Setup(); mock.files['/proc/lg/hdmi20/port3/status'] = mock.files['/proc/lg/hdmi20/port3/status'].replace('connected: on', 'connected: off');
}, function (code, st) { assert.strictEqual(st.live.hdmi, null); });
add('a source without a stable picture must not report cached metadata', function () {
  c9Setup(); mock.files['/proc/lg/hdmi20/port3/status'] = mock.files['/proc/lg/hdmi20/port3/status'].replace('stable_cnt: 24', 'stable_cnt: 0');
}, function (code, st) { assert.strictEqual(st.live.hdmi, null); });
add('an explicit HDMI rate and eight-channel layout are retained as metadata', function () {
  c9Setup(); mock.files['/proc/lg/hdmi20/port3/status'] = mock.files['/proc/lg/hdmi20/port3/status'].replace('0x00000005', '0x00000007').replace('0x00000000 (sample frequency)', '0x00000003 (sample frequency)');
}, function (code, st) { assert.strictEqual(st.live.hdmi.channels, 8); assert.strictEqual(st.live.hdmi.sampleRate, 48000); });
add('non-HDMI C9 app playback does not query an arbitrary HDMI port', function () {
  c9Setup(); responses['com.webos.service.settings/getSystemSettings'].dimension = { input: 'default' };
  responses['com.webos.service.tv.systemproperty/getEdidData'] = null;
}, function (code, st) {
  assert.strictEqual(st.tv.input, null); assert.strictEqual(st.live.hdmi, null); assert.strictEqual(format(st, 'dts').advertised, null);
  assert.strictEqual(calls.filter(function (entry) { return /getEdidData$/.test(entry.uri); }).length, 0);
});
function c9ReceiverSetup() {
  c9Setup();
  responses['com.webos.service.eim/getAllInputStatus'] = { returnValue: true, arcDevice: true, devices: [
    { id: 'HDMI_2', port: 2, connected: true, hdmiPlugIn: true, subList: [
      { id: 'SIMPLINK', cecpDevType: 5, portId: 2, osdName: 'Synthetic soundbar' }
    ] }
  ] };
}
add('C9 detects a CEC soundbar while negotiated transport stays unknown', c9ReceiverSetup, function (code, st) {
  assert.strictEqual(st.receiver.name, 'Synthetic soundbar');
  assert.strictEqual(st.receiver.port, 2);
  assert.strictEqual(st.receiver.detected, true);
  assert.strictEqual(st.receiver.connected, null);
  assert.strictEqual(st.receiver.link, 'unknown');
  assert.strictEqual(st.receiver.formatsKnown, false);
  assert.strictEqual(format(st, 'dts').receiver, null);
});
add('a stale CEC name is not a detected receiver', function () {
  c9ReceiverSetup(); responses['com.webos.service.eim/getAllInputStatus'].devices[0].connected = false;
}, function (code, st) { assert.strictEqual(st.receiver.name, null); assert.strictEqual(st.receiver.detected, null); });
add('a source player is not an audio system', function () {
  c9ReceiverSetup(); responses['com.webos.service.eim/getAllInputStatus'].devices[0].subList[0].cecpDevType = 4;
}, function (code, st) { assert.strictEqual(st.receiver.name, null); });
add('unavailable EIM replies cannot identify a receiver', function () {
  c9ReceiverSetup(); responses['com.webos.service.eim/getAllInputStatus'].returnValue = false;
}, function (code, st) { assert.strictEqual(st.receiver.name, null); });
add('a negative ARC-device flag cannot retain an old CEC receiver', function () {
  c9ReceiverSetup(); responses['com.webos.service.eim/getAllInputStatus'].arcDevice = false;
}, function (code, st) { assert.strictEqual(st.receiver.name, null); });
add('ambiguous audio systems do not select an arbitrary port', function () {
  c9ReceiverSetup(); var d = JSON.parse(JSON.stringify(responses['com.webos.service.eim/getAllInputStatus'].devices[0]));
  d.id = 'HDMI_3'; d.port = 3; d.subList[0].portId = 3;
  responses['com.webos.service.eim/getAllInputStatus'].devices.push(d);
}, function (code, st) { assert.strictEqual(st.receiver.name, null); assert.strictEqual(st.receiver.port, null); });
add('B8 detects an ARC receiver from top-level arcDevice when subList is empty', function () {
  c9Setup();
  delete responses['com.webos.service.arccontroller/getARCState'];
  delete responses['com.webos.service.arccontroller/getARCEDIDInfo'];
  responses['com.webos.service.eim/getAllInputStatus'] = {
    returnValue: true, arcDevice: true, atmosDevice: true,
    devices: [{ id: 'HDMI_2', port: 2, activate: true, lastUniqueId: 255, subList: [], subCount: 0 }]
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.receiver.detected, true);
  assert.strictEqual(st.receiver.name, null);
  assert.strictEqual(st.receiver.port, null);
  assert.strictEqual(st.receiver.link, 'unknown');
});

add('explicit inactive ARC state is preserved despite CEC presence', function () {
  c9ReceiverSetup(); responses['com.webos.service.arccontroller/getARCState'] = { returnValue: true, arcActivation: 'None' };
}, function (code, st) { assert.strictEqual(st.receiver.name, 'Synthetic soundbar'); assert.strictEqual(st.receiver.connected, false); assert.strictEqual(st.receiver.link, 'inactive'); });

add('the G3 cannot execute a G5 override', null, function (code, st) {
  assert.strictEqual(code, 400);
  assert.strictEqual(st.ok, false);
  assert.strictEqual(launches, 0);
}, { enabled: true });
add('matching model/version still refuses an unverified helper', function () {
  responses['com.webos.service.tv.systemproperty/getSystemInfo'].modelName = 'OLED77G5RLA';
  responses['com.webos.service.tv.systemproperty/getSystemInfo'].firmwareVersion = '33.30.80';
  os.release = function () { return '5.4.268-329.ptl4tv.5'; };
  mock.files['/var/lib/lg-dts-core/control.sh'] = '#!/bin/sh\nexit 0\n';
  mock.files['/var/lib/lg-dts-core/manifest.json'] = JSON.stringify({ target: 'OLED77G5RLA 33.30.80', kernel: '5.4.268-329.ptl4tv.5', input: 'HDMI3', output: 'eARC' });
}, function (code, st) {
  assert.strictEqual(code, 400);
  assert.strictEqual(st.ok, false);
  assert.strictEqual(launches, 0);
}, { enabled: true });
add('read-only configuration refuses before inspecting a helper', function () {
  before = reads;
  routes.init({ config: { allowControl: false, token: '', port: 8080 }, audio: audio });
}, function (code) { assert.strictEqual(code, 403); assert.strictEqual(reads, before); }, { enabled: true });
add('cross-origin writes never reach the helper', null, function (code) {
  assert.strictEqual(code, 403);
  assert.strictEqual(launches, 0);
}, { enabled: true }, { host: '127.0.0.1', origin: 'https://untrusted.example', 'content-type': 'application/json' });
add('override requires a boolean', null, function (code) {
  assert.strictEqual(code, 400);
  assert.strictEqual(launches, 0);
}, { enabled: 'yes' });

// The native package's pins, so a mocked file can stand for the pinned binary.
var NATIVE = '/var/lib/lg-dts-native/';
var pins = {};
fs.readFileSync(__dirname + '/../server/lib/audio.js', 'utf8').replace(/"((?:control\.py|gst\/libgstghdts\.so|gh_dts_native-apply[01]\.ko))": "([0-9a-f]{64})"/g,
  function (all, name, hash) { pins[name] = hash; });
assert.strictEqual(Object.keys(pins).length, 4);
var stream = { active: true, carrierWordRate: 768000, sampleRate: 192000, channels: 8, hdReady: true,
  hdFrames: 297, coreOnlyFrames: 0, silentFrames: 145, droppedPartialFrames: 0, lastPayload: 'dtshd', reason: null };
var controller = null;
// The qualified G5 with a verified, enabled HD package playing a DTS:X stream
// to a DTS-HD receiver over eARC.
function nativeG5(changes) {
  changes = changes || {};
  var info = responses['com.webos.service.tv.systemproperty/getSystemInfo'];
  info.modelName = 'OLED83G54LW.BEKYLJP';
  info.firmwareVersion = '33.31.68';
  os.release = function () { return '5.4.268-329.ptl4tv.5'; };
  var arc = responses['com.webos.service.arccontroller/getARCState'];
  arc.arcActivation = 'eARC';
  arc.earcCapability = ['PCM', 'DTS', 'DTSHD'];
  arc.advancedEarcCapability = [{ audioCodingType: 'PCM', maxChannelNumber: 8 }, { audioCodingType: 'DTS', maxChannelNumber: 6 },
    { audioCodingType: 'DTSHD', maxChannelNumber: 8 }];
  var settings = responses['com.webos.service.settings/getSystemSettings'].settings;
  settings.soundOutput = 'external_arc';
  settings.soundOutputDigital = 'passThrough';
  mock.files['/proc/lgtv-driver/audio/sndout'] = fixture.files['/proc/lgtv-driver/audio/sndout'].replace('EArcOnOff=Off', 'EArcOnOff=On');
  mock.files[NATIVE + 'manifest.json'] = '{}';
  Object.keys(pins).forEach(function (name) { mock.files[NATIVE + name] = 'pinned:' + pins[name]; });
  mock.files[NATIVE + 'enabled'] = '';
  mock.files[NATIVE + 'hd-rate'] = '768000\n';
  mock.files['/run/systemd/system/umediaserver.service.d/90-glasshouse-dts.conf'] = '[Service]\nEnvironment=GST_PLUGIN_PATH=' + NATIVE + 'gst\n';
  mock.files['/sys/module/gh_dts_native'] = '';
  mock.files['/sys/module/gh_dts_native/parameters/active'] = '1\n';
  mock.files['/sys/module/gh_dts_native/parameters/carrier_rate'] = '192000\n';
  mock.files['/sys/module/gh_dts_native/parameters/hd_ready'] = '1\n';
  mock.files['/proc/aaudio/dot_block_connection'] = 'renderer_0_out100 -> output_3_in0\n';
  mock.files[NATIVE + 'last-stream.json'] = JSON.stringify(stream);
  Object.keys(changes).forEach(function (path) { mock.files[path] = changes[path]; });
  crypto.createHash = function (kind) {
    var hash = originalHash(kind), pinned = null;
    return { update: function (data) { pinned = /^pinned:([0-9a-f]{64})$/.exec(String(data)); hash.update(data); return this; },
      digest: function (enc) { return pinned ? pinned[1] : hash.digest(enc); } };
  };
  fs.statSync = function (path) {
    if (path === NATIVE + 'gstcool-native.conf' || path === '/etc/gst/gstcool.conf') return { dev: 1, ino: 7 };
    return originalStat.apply(fs, arguments);
  };
  child.execFile = function (file, args, opts, cb) {
    if (file === '/bin/systemctl') return cb(null, 'active\n', '');
    if (file === '/usr/bin/python3' && controller) return controller(args, cb);
    return refuseLaunch();
  };
}
function withStream(fields) {
  var copy = JSON.parse(JSON.stringify(stream));
  Object.keys(fields).forEach(function (key) { copy[key] = fields[key]; });
  return JSON.stringify(copy);
}

add('native HD is reported only with readiness, HD frames and no core substitution', function () { nativeG5(); }, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.override.backend, 'native-apps');
  assert.strictEqual(st.override.available, true);
  assert.strictEqual(st.override.active, true);
  assert.strictEqual(st.override.hdPayloadActive, true);
  assert.strictEqual(st.override.stream.hdFrames, 297);
});
[['core-only frames', { 'last-stream.json': withStream({ coreOnlyFrames: 3 }) }],
  ['a refusal reason', { 'last-stream.json': withStream({ reason: 'hd-not-ready' }) }],
  ['a stream that has ended', { 'last-stream.json': withStream({ active: false }) }],
  ['a fractional count', { 'last-stream.json': withStream({ hdFrames: 1.5 }) }],
  ['a stereo carrier', { 'last-stream.json': withStream({ channels: 2 }) }],
  ['an unsettled output', { '/sys/module/gh_dts_native/parameters/hd_ready': '0\n' }],
  ['a core carrier', { '/sys/module/gh_dts_native/parameters/carrier_rate': '48000\n' }],
  ['a route that is not on eARC output 3', { '/proc/aaudio/dot_block_connection': 'mixer_0_out0 -> output_3_in0\n' }]
].forEach(function (variant) {
  add('native HD is not claimed with ' + variant[0], function () {
    var changes = {};
    Object.keys(variant[1]).forEach(function (key) { changes[key.charAt(0) === '/' ? key : NATIVE + key] = variant[1][key]; });
    nativeG5(changes);
  }, function (code, st) {
    assert.strictEqual(code, 200);
    assert.strictEqual(st.override.hdPayloadActive, false);
  });
});
add('a refused stream\'s reason is reported while forwarding waits', function () {
  nativeG5({ '/sys/module/gh_dts_native/parameters/active': null, '/sys/module/gh_dts_native': null });
  mock.files[NATIVE + 'last-error.json'] = JSON.stringify({ action: 'start', error: 'Native DTS requires HDMI ARC and Pass Through' });
}, function (code, st) {
  assert.strictEqual(st.override.running, true);
  assert.strictEqual(st.override.active, false);
  assert.strictEqual(st.override.lastError, 'Native DTS requires HDMI ARC and Pass Through');
});
add('the forwarder\'s own refusal is reported, but not an enable failure', function () {
  nativeG5({ '/sys/module/gh_dts_native/parameters/active': null, '/sys/module/gh_dts_native': null });
  mock.files[NATIVE + 'last-error.json'] = JSON.stringify({ action: 'acquire', error: 'another stream owns the route' });
}, function (code, st) {
  assert.strictEqual(st.override.lastError, 'another stream owns the route');
});
add('an enable failure is not reported as a refused stream', function () {
  nativeG5({ '/sys/module/gh_dts_native/parameters/active': null, '/sys/module/gh_dts_native': null });
  mock.files[NATIVE + 'last-error.json'] = JSON.stringify({ action: 'enable', error: 'Unknown TV declaration family' });
}, function (code, st) {
  assert.strictEqual(st.override.lastError, null);
});
add('changes left without the enabled marker need restoring, even on another model', function () {
  nativeG5({ '/var/lib/lg-dts-native/enabled': null });
  responses['com.webos.service.tv.systemproperty/getSystemInfo'].modelName = 'OLED65C4';
}, function (code, st) {
  assert.strictEqual(st.override.backend, 'native-apps');
  assert.strictEqual(st.override.needsRestore, true);
  assert.strictEqual(st.override.canDisable, true);
  assert.strictEqual(st.override.available, false);
});
add('HD mode is not enabled for a receiver without DTS-HD', function () {
  nativeG5({ '/var/lib/lg-dts-native/enabled': null, '/sys/module/gh_dts_native': null });
  fs.statSync = originalStat;
  var arc = responses['com.webos.service.arccontroller/getARCState'];
  arc.earcCapability = ['PCM', 'DTS'];
  arc.advancedEarcCapability = [{ audioCodingType: 'PCM', maxChannelNumber: 8 }, { audioCodingType: 'DTS', maxChannelNumber: 6 }];
}, function (code, st) {
  assert.strictEqual(code, 400);
  assert.ok(/DTS-HD/.test(st.error), st.error);
  assert.strictEqual(launches, 0);
}, { enabled: true });
add('native forwarding is not enabled over plain ARC', function () {
  nativeG5({ '/var/lib/lg-dts-native/enabled': null, '/sys/module/gh_dts_native': null,
    '/proc/lgtv-driver/audio/sndout': fixture.files['/proc/lgtv-driver/audio/sndout'] });
  fs.statSync = originalStat;
  responses['com.webos.service.arccontroller/getARCState'].arcActivation = 'ARC';
}, function (code, st) {
  assert.strictEqual(code, 400);
  assert.strictEqual(launches, 0);
}, { enabled: true });
add('a TV with no forwarding helper is not offered the section', null, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.override.offered, false, 'every other TV sees no DTS forwarding');
});
add('the qualified G5 is offered the section', function () { nativeG5(); }, function (code, st) {
  assert.strictEqual(st.override.offered, true);
});
add('an unverified native package is not enabled on the qualified TV', function () {
  nativeG5({ '/var/lib/lg-dts-native/enabled': null, '/sys/module/gh_dts_native': null, '/var/lib/lg-dts-native/control.py': 'changed' });
  fs.statSync = originalStat;
}, function (code, st) {
  assert.strictEqual(code, 400);
  assert.strictEqual(st.ok, false);
  assert.strictEqual(launches, 0);
}, { enabled: true });
add('a failed disable reports the controller\'s reason', function () {
  nativeG5();
  controller = function (args, cb) {
    assert.deepEqual(args, [NATIVE + 'control.py', 'disable']);
    delete mock.files[NATIVE + 'enabled'];
    cb(new Error('exit 1'), '', 'Native DTS: Native DTS decoder rank bind did not release\n');
  };
}, function (code, st) {
  assert.strictEqual(st.ok, false);
  assert.ok(/rank bind did not release$/.test(st.error), st.error);
}, { enabled: false });
add('a disable is not confirmed while changes remain to restore', function () {
  nativeG5();
  controller = function (args, cb) {
    mock.files[NATIVE + 'enabled'] = null;
    mock.files[NATIVE + 'config-original.json'] = '{"original":"TrueHD"}';
    cb(null, '', '');
  };
}, function (code, st) {
  assert.strictEqual(st.ok, false);
  assert.strictEqual(st.status.override.needsRestore, true);
}, { enabled: false });

function realtekEdidStatus(sadBytes) {
  var base = [], ext = [], i;
  for (i = 0; i < 128; i++) { base.push(0); ext.push(0); }
  [0, 255, 255, 255, 255, 255, 255, 0].forEach(function (n, idx) { base[idx] = n; });
  base[126] = 1;
  ext[0] = 2; ext[1] = 3; ext[2] = 4 + sadBytes.length; ext[3] = 0x40;
  sadBytes.forEach(function (n, idx) { ext[idx + 4] = n; });
  [base, ext].forEach(function (blk) {
    var sum = 0;
    for (var j = 0; j < 127; j++) sum += blk[j];
    blk[127] = (-sum) & 255;
  });
  function formatBlock(name, blk) {
    var lines = [name + ' :'];
    for (var off = 0; off < blk.length; off += 16) {
      lines.push(blk.slice(off, off + 16).map(function (b) {
        return '0x' + ('0' + b.toString(16)).slice(-2);
      }).join(',') + ',');
    }
    return lines.join('\n');
  }
  return ['===== HDMI STATUS =====', 'hwport:4', 'phy_lock_status:1',
    formatBlock('edid_data_block0', base), formatBlock('edid_data_block1', ext)].join('\n');
}

add('Realtek reads checksummed EDID bytes from hdmi_status when hdmi20 is absent', function () {
  mock.files['/proc/lg/hdmi20/port0/edid'] = null;
  responses['com.webos.service.arccontroller/getARCEDIDInfo'].edidInfo = [];
  responses['com.webos.service.config/getConfigs'].configs['tv.model.edidType'] = 'Unknown';
  // Header 0x2f = audio tag (1) with 15 bytes: PCM, AC3, EAC3, TrueHD, DTS (no DTS-HD)
  mock.files['/proc/lgtv-driver/hdmi_status/hdmi.p0'] = realtekEdidStatus([
    0x2f, 0x09, 0x57, 0x07, 0x15, 0x07, 0x50, 0x55, 0x07, 0x00, 0x67, 0x04, 0x03, 0x3d, 0x07, 0x50
  ]);
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(format(st, 'pcm').advertised, true);
  assert.strictEqual(format(st, 'dts').advertised, true);
  assert.strictEqual(format(st, 'dtshd').advertised, false);
});

add('full EDID keeps explicit DTS:X across multiple DTS-HD descriptors', function () {
  sadFallback('');
  mock.files['/proc/lgtv-driver/hdmi_status/hdmi.p0'] =
    realtekEdidStatus([0x26, 0x5f, 0x54, 0x03, 0x5f, 0x54, 0x01]);
}, function (code, st) {
  assert.strictEqual(format(st, 'dtshd').advertised, true);
  assert.strictEqual(format(st, 'dtsx').advertised, true);
});
add('full EDID with DTS-HD MA alone leaves DTS:X unknown', function () {
  sadFallback('');
  mock.files['/proc/lgtv-driver/hdmi_status/hdmi.p0'] =
    realtekEdidStatus([0x23, 0x5f, 0x54, 0x01]);
}, function (code, st) {
  assert.strictEqual(format(st, 'dtshd').advertised, true);
  assert.strictEqual(format(st, 'dtsx').advertised, null);
});
add('Realtek bad EDID checksum stays unknown instead of reporting formats', function () {
  mock.files['/proc/lg/hdmi20/port0/edid'] = null;
  responses['com.webos.service.arccontroller/getARCEDIDInfo'].edidInfo = [];
  responses['com.webos.service.config/getConfigs'].configs['tv.model.edidType'] = 'Unknown';
  mock.files['/proc/lgtv-driver/hdmi_status/hdmi.p0'] =
    realtekEdidStatus([0x23, 0x3d, 0x07, 0x50]).replace(/0x3d/, '0x3e');
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(format(st, 'dts').advertised, null);
});

add('Realtek reads HDMI incoming codec and kHz sample rate from driver files', function () {
  c9Setup();
  mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=1\nAudioData=1\nCodec=PCM\nSamplingRate=48\nN=6144\nCTS=148500\n';
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'AdecPortNum=1\nStart=1\nConnect=HDMI0\nSrcCodec=PCM\nSrcSamplingRate=48\nMute=0\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.live.inputReadable, true);
  assert.deepEqual(st.live.input, { codec: 'PCM', sampleRate: 48000 });
});

[['an app', 'default', false], ['HDMI', 'hdmi1', true]].forEach(function (pair) {
  add('webOS 6 without the input service: a silent HDMI driver while ' + pair[0] + ' is on', function () {
    c9Setup();
    responses['com.webos.service.settings/getSystemSettings'].dimension = { input: pair[1] };
    mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=0\nAudioData=0\nCodec=UNKNOWN\nSamplingRate=0\n';
    mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'AdecPortNum=1\nStart=0\nConnect=HDMI_PORT0\n';
  }, function (code, st) {
    assert.strictEqual(code, 200);
    assert.strictEqual(st.live.input, null);
    assert.strictEqual(st.live.inputReadable, pair[2]);
  });
});

var c1Graph = fs.readFileSync(__dirname + '/fixtures/audio-c1-ddp-atmos.txt', 'utf8');
function c1Setup(graph) {
  c9Setup();
  responses['com.webos.service.settings/getSystemSettings'].dimension = { input: 'default' };
  mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=0\nAudioData=0\nCodec=UNKNOWN\nSamplingRate=0\n';
  mock.files['/proc/aaudio/dsp0/dot_registry'] = graph;
}
add('C1 (webOS 6) graph without codec names still identifies Dolby Digital Plus with Atmos', function () {
  c1Setup(c1Graph);
}, function (code, st) {
  assert.strictEqual(st.live.inputReadable, true);
  assert.deepEqual(st.live.input, { codec: 'Dolby Digital Plus', immersive: 'Dolby Atmos', sampleRate: 48000 });
  assert.deepEqual(st.live.signal, { bitrateKbps: 760 });
});
add('a second C1 read straight after, with the byte counts reset, still shows it playing', function () {
  c1Setup(c1Graph.replace(/passed:\d+/g, 'passed:0'));
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'Dolby Digital Plus');
});
add('a C1 decoder nothing passes through is not reported as playing', function () {
  c1Setup(c1Graph.replace(/passed:\d+/g, 'passed:0').replace(/02760002/g, '02760003'));
}, function (code, st) {
  assert.strictEqual(st.live.input, null);
  assert.strictEqual(st.live.inputActive, false);
  assert.strictEqual(st.live.inputReadable, true, 'a loaded decoder with nothing passing is silence, as in a pause');
});
add('a C1 app with no decoder loaded leaves the input unknown', function () {
  c1Setup('digraph {\n rankdir="LR";\n}\n');
}, function (code, st) {
  assert.strictEqual(st.live.inputActive, false);
  assert.strictEqual(st.live.inputReadable, false);
});
// Decoder name and byte counts from a C1 playing YouTube, in dec_ddp's port labels.
add('C1 dec_opus is named Opus', function () {
  c1Setup(c1Graph.replace(/dec_ddp([_:])02760002/g, 'dec_opus$102650002').replace(/passed:731136/g, 'passed:125398')
    .replace('passed:11827260', 'passed:11059200').replace(/,\\l +atmos=\(bool\)true/g, ''));
}, function (code, st) {
  assert.deepEqual(st.live.input, { codec: 'Opus', sampleRate: 48000 });
  assert.deepEqual(st.live.signal, { bitrateKbps: 139 });
});
add('a C1 dec_ddp stream without Atmos plays in a format not reported', function () {
  c1Setup(c1Graph.replace(/atmos=\(bool\)true/g, 'atmos=(bool)false'));
}, function (code, st) {
  assert.strictEqual(st.live.input, null);
  assert.strictEqual(st.live.inputActive, true);
});

add('HDMI_PORT driver fallback preserves Hz sample rate', function () {
  c9Setup();
  mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=1\nAudioData=1\nCodec=PCM\nSamplingRate=48000\nN=6144\nCTS=148500\n';
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'AdecPortNum=1\nStart=1\nConnect=HDMI_PORT3\nMute=0\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.input, { codec: 'PCM', sampleRate: 48000 });
});

add('B8 reads active system audio codec and sample rate from /proc/lg/amst0', function () {
  c9Setup();
  mock.files['/proc/lg/amst0/status'] = 'AUDIO DSP F/W Ver : 04.00.27. .00\nMain Decoder      : 1\n';
  mock.files['/proc/lg/amst0/dec0/status'] = 'bStarted:        OFF\ninput:           AUD_INPUT_HDMI2\ncodec:           AUD_CODEC_UNKNOWN\nsamplingFreq:    0\n';
  mock.files['/proc/lg/amst0/dec1/status'] = 'bStarted:        ON\ninput:           AUD_INPUT_SYSTEM\ncodec:           AUD_CODEC_AAC\nsamplingFreq:    44100\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.live.inputReadable, true);
  assert.deepEqual(st.live.input, { codec: 'AAC', sampleRate: 44100 });
});

add('B8 app audio shows neither the DSP working channel count nor its fixed avgBitRate', function () {
  c9Setup();
  mock.files['/proc/lg/amst0/status'] = 'AUDIO DSP F/W Ver : 04.00.27. .00\nMain Decoder      : 1\n';
  mock.files['/proc/lg/amst0/dec1/status'] = 'bStarted:        ON\ninput:           AUD_INPUT_SYSTEM\ncodec:           AUD_CODEC_AAC\n' +
    'samplingFreq:    48000\navgBitRate:      128000\nchannels:        8\nbitPerSample:    32\n';
  mock.files['/proc/lg/amst0/ren1/status'] = 'bStarted:        ON\ninput:           AUD_INPUT_SYSTEM\nsamplingFreq:    48000\nchannels:        8\nbSetMainRen:     1\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.input, { codec: 'AAC', sampleRate: 48000 });
  assert.strictEqual(st.live.signal, null);
});

add('B8 reports no live audio when /proc/lg/amst0 decoders are off', function () {
  c9Setup();
  mock.files['/proc/lg/amst0/status'] = 'AUDIO DSP F/W Ver : 04.00.27. .00\nMain Decoder      : 1\n';
  mock.files['/proc/lg/amst0/dec0/status'] = 'bStarted:        OFF\ncodec:           AUD_CODEC_UNKNOWN\nsamplingFreq:    0\n';
  mock.files['/proc/lg/amst0/dec1/status'] = 'bStarted:        OFF\ncodec:           AUD_CODEC_UNKNOWN\nsamplingFreq:    0\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.live.inputReadable, true);
  assert.strictEqual(st.live.input, null);
});

add('B8 skips inactive /proc/lg/amst0 decoder and renderer slots', function () {
  c9Setup();
  mock.files['/proc/lg/amst0/status'] = 'AUDIO DSP F/W Ver : 04.00.27. .00\nMain Decoder      : 1\n';
  Object.defineProperty(mock.files, '/proc/lg/amst0/dec0/status', {
    configurable: true, enumerable: true,
    get: function () { throw new Error('must not read inactive dec0'); }
  });
  Object.defineProperty(mock.files, '/proc/lg/amst0/ren0/status', {
    configurable: true, enumerable: true,
    get: function () { throw new Error('must not read inactive ren0'); }
  });
  mock.files['/proc/lg/amst0/dec1/status'] = 'bStarted:        ON\ninput:           AUD_INPUT_SYSTEM\ncodec:           AUD_CODEC_AC3\nsamplingFreq:    48000\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.input, { codec: 'Dolby Digital', sampleRate: 48000 });
});

add('non-HDMI app shows TV-advertised capabilities when all HDMI ports agree (#1888)', function () {
  responses['com.webos.service.settings/getSystemSettings'].dimension = {
    audioOutput: 'default',
    audioInput: 'media',
    soundMode: 'standard',
    soundOutput: 'external_arc'
  };
  responses['com.webos.service.config/getConfigs'].configs['tv.model.edidType'] = 'TrueHD+dts';
  responses['com.webos.service.arccontroller/getARCEDIDInfo'] = {
    eARC: true,
    returnValue: true,
    arcHDMIPort: 2,
    edidInfo: [
      { inputType: 'hdmi', port: 1, SADs: '320f7f075706031507503d1ec05f7e07677e03' },
      { inputType: 'hdmi', port: 2, SADs: '320f7f075706031507503d1ec05f7e07670407' },
      { inputType: 'hdmi', port: 3, SADs: '320f7f075706031507503d1ec05f7e07670407' },
      { inputType: 'hdmi', port: 4, SADs: '320f7f075706031507503d1ec05f7e07670407' }
    ]
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.tv.input, null);
  ['pcm', 'ac3', 'eac3', 'mat', 'dts', 'dtshd', 'dtsx'].forEach(function (id) {
    assert.strictEqual(format(st, id).advertised, true, id + ' advertised across all HDMI ports');
  });
});

add('non-HDMI app keeps differing HDMI port capabilities unknown without edidType override (#1888)', function () {
  responses['com.webos.service.settings/getSystemSettings'].dimension = { audioInput: 'media' };
  responses['com.webos.service.config/getConfigs'].configs['tv.model.edidType'] = 'TrueHD+dts';
  responses['com.webos.service.arccontroller/getARCEDIDInfo'] = {
    returnValue: true,
    edidInfo: [
      { inputType: 'hdmi', port: 1, SADs: '320f7f075706031507503d1ec05f7e07677e03' },
      { inputType: 'hdmi', port: 2, SADs: '2c0f7f07570603150750670407' }
    ]
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  ['pcm', 'ac3', 'eac3', 'mat'].forEach(function (id) {
    assert.strictEqual(format(st, id).advertised, true, id + ' agreed across HDMI ports');
  });
  ['dts', 'dtshd', 'dtsx'].forEach(function (id) {
    assert.strictEqual(format(st, id).advertised, null, id + ' differs between ports so stays unknown');
  });
});

add('active HDMI port keeps its own EDID when other ports differ', function () {
  mock.files['/proc/lg/hdmi20/port2/edid'] = null;
  responses['com.webos.service.settings/getSystemSettings'].dimension = { audioInput: 'hdmi2' };
  responses['com.webos.service.arccontroller/getARCEDIDInfo'] = {
    returnValue: true,
    edidInfo: [
      { inputType: 'hdmi', port: 1, SADs: '320f7f075706031507503d1ec05f7e07677e03' },
      { inputType: 'hdmi', port: 2, SADs: '2c0f7f07570603150750670407' }
    ]
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.tv.input, 2);
  assert.strictEqual(format(st, 'pcm').advertised, true);
  assert.strictEqual(format(st, 'dts').advertised, false);
  assert.strictEqual(format(st, 'dtshd').advertised, false);
  assert.strictEqual(format(st, 'dtsx').advertised, null);
});

function b8AmstSetup(status) {
  responses['com.webos.service.settings/getSystemSettings'].dimension = { input: 'hdmi2' };
  responses['com.webos.service.settings/getSystemSettings'].settings.soundOutput = 'headphone';
  mock.files['/proc/lg/amst0/status'] = status;
  mock.files['/proc/lg/amst0/dec0/status'] = 'bStarted:        ON\ninput:           AUD_INPUT_HDMI2\ncodec:           AUD_CODEC_PCM\ndownmix:         1\nsamplingFreq:    44100\nchannels:        2\n';
  mock.files['/proc/lg/amst0/ren0/status'] = 'bStarted:        ON\ninput:           AUD_INPUT_HDMI2\nsamplingFreq:    44100\nchannels:        2\ndelay:           10\n';
}

add('B8 amst0 gives the channel count and the TV audio delay of the measured headphone path', function () {
  b8AmstSetup('Main Decoder      : 0\nSpeaker         \nDelay             : 30\nAdjust Delay      : 0\nHeadphone       \nDelay             : 35\nAdjust Delay      : 0\nSpdif           \nDelay             : 20\n');
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.signal, { channels: 2 }, 'no port name, no downmix and no speakers from a count alone');
  assert.strictEqual(st.live.tvDelayMs, 45);
});

add('an output whose delay was not measured reports none', function () {
  b8AmstSetup('Main Decoder      : 0\nHeadphone\nDelay             : 35\nSpdif\nDelay             : 20\n');
  responses['com.webos.service.settings/getSystemSettings'].settings.soundOutput = 'external_optical';
}, function (code, st) {
  assert.strictEqual(st.live.tvDelayMs, null);
});

add('the HDMI driver path names no port and leaves ARC output codec to the guarded reading', function () {
  setupLgEarcCapabilities(true);
  responses['com.webos.service.settings/getSystemSettings'].settings.soundOutput = 'external_arc';
  mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=1\nAudioData=1\nCodec=AC3\nSamplingRate=48000\n';
  mock.files['/proc/lgtv-driver/audio/adec.p0'] = 'AdecPortNum=0\nStart=1\nConnect=HDMI_PORT2\nSrcChannel=6\nOutputChannel=2\nSrcSamplingRate=48000\n';
  mock.files['/proc/lgtv-driver/audio/sndout'] = '[ARC]\nOpen=1\nConnect=1\nOutputCodec=AC3\nOutputChannel=6\nDelay=12\nProcessingDelay=8\n[EARC]\nEArcOnOff=On\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.signal, { channels: 6 });
  assert.strictEqual(st.live.tvDelayMs, null, 'sndout delays were not measured');
});

[['5.1', 6], ['7.1', 8], ['2.0', 2], ['8', 8], ['5.1.2', null], ['17', null]].forEach(function (pair) {
  add('HDMI PCM decoder SrcChannel ' + pair[0] + ' reports ' + pair[1] + ' channels', function () {
    setupLgEarcCapabilities(true);
    mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=1\nAudioData=1\nCodec=PCM\nSamplingRate=48\n';
    mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'Start=1\nConnect=HDMI3\nSrcChannel=' + pair[0] + '\nOutputChannel=2\n';
  }, function (code, st) {
    assert.strictEqual(code, 200);
    assert.strictEqual(st.live.signal && st.live.signal.channels, pair[1]);
  });
});

add('speakers come from the InfoFrame allocation only where it agrees with the live count', function () {
  c9Setup();
  mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=1\nAudioData=1\nCodec=AC3\nSamplingRate=48000\n';
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'AdecPortNum=1\nStart=1\nConnect=HDMI_PORT0\nSrcChannel=6\n';
}, function (code, st) {
  assert.deepEqual(st.live.signal, { channels: 6, speakers: ['FL', 'FC', 'FR', 'LFE', 'SL', 'SR'] });
});

add('an InfoFrame that disagrees with the live count draws no speakers', function () {
  c9Setup();
  mock.files['/proc/lgtv-driver/audio/hdmi'] = 'HDMIConnected=1\nAudioData=1\nCodec=PCM\nSamplingRate=48000\n';
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'AdecPortNum=1\nStart=1\nConnect=HDMI_PORT0\nSrcChannel=2\n';
}, function (code, st) {
  assert.deepEqual(st.live.signal, { channels: 2 });
});

add('soundTestAvailable reflects whether com.webos.app.customersupport exists', function () {
  c9Setup();
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.soundTestAvailable, false);
});

add('soundTestAvailable is true when com.webos.app.customersupport exists', function () {
  c9Setup();
  mock.files['/usr/palm/applications/com.webos.app.customersupport'] = '';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.soundTestAvailable, true);
});

add('getAudioInputProperty codec "none" leaves live.input null while keeping inputReadable true', function () {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true,
    audioInputProperty: [{ codec: 'none', pipelineId: '0iujcmk5cd06r6at', immersive: 'none' }]
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.live.input, null);
  assert.strictEqual(st.live.inputActive, false);
  assert.strictEqual(st.live.inputReadable, true);
});

add('getAudioInputProperty glibc "(null)" marks inputActive true when no DSP decoder is present', function () {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true,
    audioInputProperty: [{ codec: '(null)', pipelineId: '_fFU11aCuI2g7UR', immersive: 'none' }]
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.live.input, null);
  assert.strictEqual(st.live.inputActive, true);
  assert.strictEqual(st.live.inputReadable, true);
});

function pcmGraph(input, output, app) {
  return ' subgraph cluster_pcmcvt_1 {\n' +
    '  pcmcvt_1_in0 [label="in0\npassed:4128768\n first(1), prop 00000003,\\l channels=(int)' + input +
    ',\\l bits-per-sample=(int)16,\\l rate=(int)48000,\\l ' + (app ? 'from-appsrc=(int)1,\\l ' : '') + 'codec=(str)\\l"];\n' +
    '  pcmcvt_1_out0 [label="out0\npassed:2721792\n channels=(int)' + output + ',\\l rate=(int)48000,\\l"];\n }\n';
}
function rawPcm(ch) {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true, audioSignalExist: true, audioInputProperty: [{ codec: 'raw', immersive: 'none' }]
  };
  mock.files['/proc/aaudio/dsp2/dot_registry'] = pcmGraph(ch, 2, true);
}
add('native six-channel RAW enters a stereo converter', function () { rawPcm(6); }, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'PCM');
  assert.deepEqual(st.live.signal, { channels: 6, sampleRate: 48000 });
});
add('RAW with no signal field ignores the previous HDMI path', function () {
  rawPcm(6);
  delete responses['com.webos.service.audio/tv/getAudioInputProperty'].audioSignalExist;
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'Start=0\nConnect=HDMI_PORT0\nSrcChannel=2\n';
  mock.files['/proc/aaudio/dsp0/dot_registry'] = ' old_in0 [label="in0\ncodec=(str)pcm, channels=(int)2, rate=(int)48000"];';
  mock.files['/proc/aaudio/dsp2/dot_registry'] += pcmGraph(2, 8, false);
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'PCM');
  assert.deepEqual(st.live.signal, { channels: 6, sampleRate: 48000 });
});
add('explicitly absent signal does not pick up a retained decoder or converter', function () {
  rawPcm(6);
  responses['com.webos.service.audio/tv/getAudioInputProperty'].audioSignalExist = false;
  mock.files['/proc/aaudio/dsp0/dot_registry'] = ' old_in0 [label="in0\ncodec=(str)pcm, channels=(int)2, rate=(int)48000"];';
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'RAW');
  assert.strictEqual(st.live.signal, null);
});
add('transport-stream LPCM uses the app input count', function () {
  rawPcm(6);
  responses['com.webos.service.audio/tv/getAudioInputProperty'].audioInputProperty[0].codec = 'private-ts-lpcm';
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'PCM');
  assert.deepEqual(st.live.signal, { channels: 6, sampleRate: 48000 });
});
['opus', 'mpeg'].forEach(function (codec) {
  add(codec + ' does not inherit PCM channels or rate after HDMI', function () {
    responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
      returnValue: true, audioInputProperty: [{ codec: codec }]
    };
    mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'Start=0\nConnect=HDMI_PORT0\nSrcChannel=2\n';
    mock.files['/proc/aaudio/dsp0/dot_registry'] =
      ' subgraph cluster_dec_pcm_1 {\n  dec_pcm_1_in0 [label="in0\npassed:0\ncodec=(str)pcm, channels=(int)2, rate=(int)48000"];\n }\n';
  }, function (code, st) {
    assert.strictEqual(st.live.input.codec, codec === 'opus' ? 'Opus' : 'MPEG audio');
    assert.strictEqual(st.live.signal, null);
  });
});
add('native stereo remains stereo', function () { rawPcm(2); }, function (code, st) {
  assert.deepEqual(st.live.signal, { channels: 2, sampleRate: 48000 });
});
add('HDMI stereo keeps the decoder count when the TV expands it to eight channels', function () {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true, audioInputProperty: [{ codec: 'pcm', immersive: 'none' }]
  };
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'Start=1\nConnect=HDMI_PORT0\nSrcChannel=2\n';
  mock.files['/proc/aaudio/dsp0/dot_registry'] =
    ' subgraph cluster_dec_pcm_1 {\n  dec_pcm_1_in0 [label="in0\ncodec=(str)pcm, channels=(int)2, rate=(int)48000"];\n }\n';
  mock.files['/proc/aaudio/dsp2/dot_registry'] = pcmGraph(2, 8, false);
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'PCM');
  assert.deepEqual(st.live.signal, { channels: 2, sampleRate: 48000 });
});
add('a stale converter with no input traffic leaves RAW alone', function () {
  rawPcm(6);
  var path = '/proc/aaudio/dsp2/dot_registry';
  mock.files[path] = mock.files[path].replace('passed:4128768', 'passed:0');
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'RAW');
});
add('RAW without an app source stays RAW', function () {
  rawPcm(6);
  mock.files['/proc/aaudio/dsp2/dot_registry'] = pcmGraph(6, 2, false);
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'RAW');
});
add('ambiguous converters leave RAW alone', function () {
  rawPcm(6);
  var path = '/proc/aaudio/dsp2/dot_registry';
  mock.files[path] += mock.files[path];
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'RAW');
  assert.strictEqual(st.live.signal, null);
});

add('getAudioInputProperty "(null)" falls back to /proc/aaudio/dsp0/dot_registry with live bitrate', function () {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true,
    audioInputProperty: [{ codec: '(null)', pipelineId: '_fFU11aCuI2g7UR', immersive: 'none' }]
  };
  mock.files['/proc/aaudio/dsp0/dot_registry'] =
    ' subgraph cluster_dec_heaac_0200f05c_0x607d4c20 {\n' +
    '  label="dec_heaac:0200f05c";\n' +
    '  dec_heaac_0200f05c_0x607d3bf8_in0 [label="in0\npassed:16775\nlast_ms:2483805.030\\l", fillcolor=lightgrey];\n' +
    '  dec_heaac_0200f05c_0x6081e460_out0 [label="out0\npassed:1623272\nchannels=(int)8,\\l bits-per-sample=(int)32,\\l rate=(int)48000,\\l", fillcolor=lightgrey];\n' +
    '  dec_heaac_0200f05c_0x60872458_out1 [label="out1\nchannels=(int)2,\\l rate=(int)48000,\\l es=(bool)true,\\l codec=(str)aac,\\l", fillcolor=lightgrey];\n' +
    ' }\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.input, { codec: 'AAC', sampleRate: 48000 });
  assert.strictEqual(st.live.inputActive, false);
  assert.deepEqual(st.live.signal, { channels: 2, bitrateKbps: 127 });
});

function compressedPorts(decoder, codec, inputLabel, workingCodec) {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true, audioInputProperty: [{ codec: codec, immersive: 'none' }]
  };
  var port = '  dec_' + decoder + '_1_';
  mock.files['/proc/aaudio/dsp0/dot_registry'] =
    ' subgraph cluster_dec_' + decoder + '_1 {\n' +
    port + 'in0 [label="in0\npassed:96000\n' + inputLabel + '"];\n' +
    port + 'out0 [label="out0\npassed:1536000\nchannels=(int)8, bits-per-sample=(int)32, rate=(int)48000,' +
    (workingCodec ? ' codec=(str)' + codec : '') + '"];\n' +
    port + 'out1 [label="out1\nchannels=(int)2, es=(bool)true, rate=(int)48000, codec=(str)' + codec + '"];\n }\n';
}
add('DTS transport width does not supply the source count', function () {
  compressedPorts('dtsx', 'dts', '', false);
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'DTS');
  assert.deepEqual(st.live.signal, { sampleRate: 48000, bitrateKbps: 768 });
});
add('Dolby processing width does not supply the source count', function () {
  compressedPorts('ddp', 'ac3', 'out-channels=(int)8', true);
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'Dolby Digital');
  assert.deepEqual(st.live.signal, { sampleRate: 48000, bitrateKbps: 768 });
});
add('an explicit decoder input count survives a different output width', function () {
  compressedPorts('ddp', 'eac3', 'channels=(int)6', true);
}, function (code, st) {
  assert.strictEqual(st.live.signal.channels, 6);
});

add('back-to-back /proc/aaudio read keeps cached bitrate for the same decoder instance and exposes it alongside getAudioInputProperty', function () {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true,
    audioInputProperty: [{ codec: 'eac3', immersive: 'atmos', channels: 6, samplingRate: 48000 }]
  };
  mock.files['/proc/aaudio/dsp0/dot_registry'] =
    ' subgraph cluster_dec_eac3_0200f05d_0x607d4c20 {\n' +
    '  label="dec_eac3:0200f05d";\n' +
    '  dec_eac3_0200f05d_0x607d3bf8_in0 [label="in0\npassed:96000\n", fillcolor=lightgrey];\n' +
    '  dec_eac3_0200f05d_0x6081e460_out0 [label="out0\npassed:1536000\nchannels=(int)8,\\l bits-per-sample=(int)32,\\l rate=(int)48000,\\l", fillcolor=lightgrey];\n' +
    '  dec_eac3_0200f05d_0x60872458_out1 [label="out1\nchannels=(int)6,\\l rate=(int)48000,\\l es=(bool)true,\\l codec=(str)eac3,\\l", fillcolor=lightgrey];\n' +
    ' }\n';
  var first = audio.aaudioDecoderInput(true);
  assert.strictEqual(first.bitrateKbps, 768);
  // Second read immediately after has passed:0 (reset by kernel); cached bitrate is retained.
  mock.files['/proc/aaudio/dsp0/dot_registry'] = mock.files['/proc/aaudio/dsp0/dot_registry'].replace('passed:1536000', 'passed:0');
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.input, { codec: 'Dolby Digital Plus', immersive: 'Dolby Atmos' });
  assert.deepEqual(st.live.signal, { sampleRate: 48000, channels: 6, bitrateKbps: 768 });
});

add('a PCM decoder in /proc/aaudio gives no bitrate, as its ratio is only the DSP\'s own format', function () {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true,
    audioInputProperty: [{ codec: '(null)', pipelineId: '_pcm' }]
  };
  // As a C2 (webOS 9.2.2) showed it with a MacBook on HDMI sending silence.
  mock.files['/proc/aaudio/dsp0/dot_registry'] =
    ' subgraph cluster_dec_pcm_0200f001_0x60872e80 {\n' +
    '  label="dec_pcm:0200f001";\n' +
    '  dec_pcm_0200f001_0x607d3bf8_in0 [label="in0\npassed:384000\n", fillcolor=lightgrey];\n' +
    '  dec_pcm_0200f001_0x6081e460_out0 [label="out0\npassed:1536000\nchannels=(int)8,\\l bits-per-sample=(int)32,\\l rate=(int)48000,\\l", fillcolor=lightgrey];\n' +
    '  dec_pcm_0200f001_0x60872458_out1 [label="out1\nchannels=(int)2,\\l rate=(int)48000,\\l codec=(str)pcm,\\l", fillcolor=lightgrey];\n' +
    ' }\n';
  assert.strictEqual(audio.aaudioDecoderInput(true).bitrateKbps, 0);
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.live.input.codec, 'PCM');
  assert.ok(!st.live.signal || st.live.signal.bitrateKbps === undefined, JSON.stringify(st.live.signal));
});

add('getAudioInputProperty exposes codec and immersive display strings when playing', function () {
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true,
    audioInputProperty: [{ codec: 'eac3', immersive: 'atmos', channels: 6, samplingRate: 48000 }]
  };
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.deepEqual(st.live.input, { codec: 'Dolby Digital Plus', immersive: 'Dolby Atmos' });
  assert.strictEqual(st.live.inputReadable, true);
});

// The ports of an OLED65G33LA (webOS 11.2, 43.21.71) while Plyn sent each format.
function rendererGraph(es, passed) {
  function port(name, out, fields) {
    return ' subgraph cluster_' + name + ' {\n  ' + name + '_' + out + ' [label="' + out + '\npassed:' + passed +
      '\nlast_ms:16206340.875\n\nfirst(1), prop 00000003,\\l ' + fields + '\\l"];\n }\n';
  }
  var mat = 'channels=(int)8,\\l rate=(int)192000,\\l from-appsrc=(int)1,\\l codec=(str)mat,\\l atmos=(bool)false,\\l es=(bool)true,\\l data-rate=(int)192000';
  return port('gluepr_0410002a_1', 'out0', 'channels=(int)8,\\l rate=(int)48000,\\l from-appsrc=(int)1,\\l codec=(str)eac3') +
    port('gluepr_0410002b_2', 'out0', es === 'mat' ? mat : 'channels=(int)2,\\l rate=(int)48000,\\l from-appsrc=(int)1,\\l codec=(str)eac3,\\l atmos=(bool)true,\\l es=(bool)true,\\l data-rate=(int)192000') +
    // The bypass block outlives the app and can keep its last format.
    port('bypass_04160001_3', 'in0', mat);
}
function declaredByApp(codec, es, passed) {
  // The stream before has ended.
  audio.appSendsMat({ returnValue: true, audioInputProperty: [{ codec: 'none' }] });
  responses['com.webos.service.audio/tv/getAudioInputProperty'] = {
    returnValue: true, audioSignalExist: true, audioInputProperty: [{ codec: codec, immersive: 'none', channels: 8, samplingRate: 48000 }]
  };
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'Start=0\nConnect=HDMI_PORT0\nSrcChannel=2\n';
  mock.files['/proc/aaudio/dsp2/dot_registry'] = rendererGraph(es, passed);
}
['eac3', 'pcm'].forEach(function (codec) {
  add('TrueHD an app sends as MAT is named though it declared ' + codec, function () { declaredByApp(codec, 'mat', 716328960); }, function (code, st) {
    assert.deepEqual(st.live.input, { codec: 'Dolby TrueHD / MAT', immersive: null });
    assert.strictEqual(st.live.signal, null, 'the carrier\'s channels and rate are not the source\'s');
  });
});
add('DD+ from an app stays DD+ after the bypass block kept MAT', function () { declaredByApp('eac3', 'eac3', 17104896); }, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'Dolby Digital Plus');
});
add('a MAT port nothing has passed through is not what plays', function () { declaredByApp('eac3', 'mat', 0); }, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'Dolby Digital Plus');
});
add('HDMI PCM is not renamed by an app\'s MAT port', function () {
  declaredByApp('pcm', 'mat', 716328960);
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = 'Start=1\nConnect=HDMI_PORT0\nSrcChannel=2\n';
}, function (code, st) {
  assert.strictEqual(st.live.input.codec, 'PCM');
  // Home Assistant and Prometheus ask appSendsMat itself, through the stats.
  var reply = responses['com.webos.service.audio/tv/getAudioInputProperty'];
  assert.strictEqual(audio.appSendsMat(reply), false);
  var playing = mock.files['/proc/lgtv-driver/audio/adec.p1'];
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = playing.replace('Start=1', 'Start=0');
  assert.strictEqual(audio.appSendsMat(reply), true);
  mock.files['/proc/lgtv-driver/audio/adec.p1'] = playing;
});
// Each read of the renderer's graph holds the sound up (#2891).
add('the graph is read once for a stream, and again for the next', function () { declaredByApp('eac3', 'eac3', 17104896); }, function () {
  var graph = '/proc/aaudio/dsp2/dot_registry', reads = 0;
  var text = mock.files[graph];
  Object.defineProperty(mock.files, graph, { configurable: true, enumerable: true, get: function () { reads++; return text; } });
  function ask(codec, times) {
    reads = 0;
    var reply = { returnValue: true, audioSignalExist: true, audioInputProperty: [{ codec: codec, immersive: 'none', channels: 6, samplingRate: 48000 }] };
    var answer;
    for (var i = 0; i < times; i++) answer = audio.appSendsMat(reply);
    return answer;
  }
  ask('eac3', 1);
  var once = reads;
  assert.ok(once > 0, 'read as the stream starts');
  assert.strictEqual(ask('eac3', 50), false);
  assert.strictEqual(reads, 0, 'not read again while it plays');
  ask('none', 1);
  text = rendererGraph('mat', 716328960);
  assert.strictEqual(ask('eac3', 50), true, 'the next stream is looked at afresh');
  assert.strictEqual(reads, once, 'and once');
  ask('none', 1);
  // Nothing passed yet: looked at again, but not for ever.
  text = rendererGraph('mat', 0);
  assert.strictEqual(ask('eac3', 1), false);
  text = rendererGraph('mat', 716328960);
  assert.strictEqual(ask('eac3', 1), true, 'found once the sound has started');
  ask('none', 1);
  text = rendererGraph('mat', 0);
  assert.strictEqual(ask('eac3', 50), false);
  assert.strictEqual(reads, once * 3, 'given up after three');
  delete mock.files[graph];
});

function checkArcRequest(route) {
  var arc = calls.filter(function (c) { return c.uri === 'com.webos.service.arccontroller/getARCState'; });
  assert.strictEqual(arc.length, 1, route + ' asks for ARC state once');
  assert.strictEqual(arc[0].params && arc[0].params.subscribe, true, route + ' needs subscribe for a CX to reply');
}

function restore() {
  os.release = originalRelease; child.execFile = originalExec; crypto.createHash = originalHash; fs.statSync = originalStat; mock.restore();
}
var guard = setTimeout(function () { restore(); throw new Error('audio endpoint did not complete'); }, 5000);
function next() {
  var task = cases.shift();
  if (!task) { clearTimeout(guard); restore(); console.log('ALL test-audio.js assertions passed!'); return; }
  responses = JSON.parse(JSON.stringify(fixture.responses));
  calls = [];
  Object.keys(fixture.files).forEach(function (key) { mock.files[key] = fixture.files[key]; });
  Object.keys(mock.files).forEach(function (key) {
    if (/^\/(var\/lib\/lg-dts-|var\/lib\/webosbrew\/|run\/dts25\/|tmp\/dts_restore\.log|sys\/module\/(gh_dts_native|earc_route)|proc\/aaudio\/|proc\/lg\/amst0\/|run\/systemd\/|proc\/lgtv-driver\/hdmi_status\/|usr\/palm\/applications\/|media\/developer\/apps\/)/.test(key)) delete mock.files[key];
  });
  child.execFile = refuseLaunch;
  crypto.createHash = originalHash;
  fs.statSync = originalStat;
  controller = null;
  os.release = function () { return '5.4.268-320'; };
  routes.init({ config: { allowControl: true, token: '', port: 8080 }, audio: audio });
  expectedNowMaps = 0;
  if (task.setup) task.setup();
  request(task.body === undefined ? 'GET' : 'POST', task.body, task.headers, function (code, st) {
    try { task.check(code, st); console.log('  audio: ' + task.name); }
    catch (e) { clearTimeout(guard); restore(); throw e; }
    if (task.body !== undefined || !st.ok) return next();
    checkArcRequest('/api/audio');
    var expected = audio.summary(st), maps = mapReads, processes = launches;
    calls = [];
    request('GET', undefined, null, function (status, result) {
      assert.strictEqual(status, 200);
      assert.deepEqual(result, expected, task.name);
      checkArcRequest('/api/audio/now');
      assert.deepEqual(calls.map(function (c) { return c.uri.split('/').pop(); }).sort(),
        ['getARCState', 'getAudioInputProperty', 'getSystemSettings', 'getSystemSettings']);
      assert.strictEqual(mapReads, maps + expectedNowMaps);
      assert.strictEqual(launches, processes);
      process.nextTick(next);
    }, '/api/audio/now');
  });
}
add('DTS Enabler is reported separately without changing HDMI DTS advertisement', function () {
  mock.files['/proc/lg/hdmi20/port2/edid'] = null;
  responses['com.webos.service.settings/getSystemSettings'].dimension = { audioInput: 'hdmi2' };
  responses['com.webos.service.arccontroller/getARCEDIDInfo'] = {
    returnValue: true,
    edidInfo: [{ inputType: 'hdmi', port: 2, SADs: '2c0f7f07570603150750670407' }]
  };
  mock.files['/var/lib/webosbrew/dts_restore'] = '';
  mock.files['/run/dts25/home'] = '/var/lib/webosbrew';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.tv.dtsEnabler, true);
  assert.strictEqual(format(st, 'dts').advertised, false, 'HDMI DTS advertisement stays unchanged');
});

add('DTS Enabler disabled flag is not reported', function () {
  mock.files['/var/lib/webosbrew/dts_restore'] = '';
  mock.files['/var/lib/webosbrew/dts_restore/disabled'] = '';
  mock.files['/run/dts25/home'] = '/var/lib/webosbrew';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.tv.dtsEnabler, false);
});

add('DTS Enabler init stub with its log from this start is reported', function () {
  mock.files['/var/lib/webosbrew/init.d/restore_dts'] = '#!/bin/sh\n';
  mock.files['/tmp/dts_restore.log'] = '[dts_restore] active\n';
}, function (code, st) {
  assert.strictEqual(code, 200);
  assert.strictEqual(st.tv.dtsEnabler, true);
});

// Keep task setup isolated from earlier test runs.
next();
