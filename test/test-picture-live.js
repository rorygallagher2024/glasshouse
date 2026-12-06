var assert = require('assert');
var pictureLive = require('../server/lib/picture-live');

function mockReader(files, log) {
  return function (p) {
    if (log) log.push(p);
    return Object.prototype.hasOwnProperty.call(files, p) ? files[p] : null;
  };
}

// 1. Returns null when nothing is readable and never touches legacy /proc/lg/{be,de,pe}/* paths
var readPaths = [];
assert.strictEqual(pictureLive.read({ input: 'hdmi2' }, mockReader({}, readPaths)), null);
assert.strictEqual(readPaths.some(function (p) { return /^\/proc\/lg\/(be|de|pe)\//.test(p); }), false,
  'never reads legacy be/de/pe MCU procfs nodes');

// 2. B8 (webOS 4) HDMI 20 signal parsing (safe /proc/lg/hdmi20 only)
var b8Files = {
  '/proc/lg/hdmi20/port2/status': [
    'connected: on',
    'device-id: 2',
    'timing-invalid: no (0)',
    'deep-color-mode: 24 bpp',
    'pixel-clock: 595426 kHz',
    'pixel-clock-V: 60 Hz',
    'interlaced: no',
    'vertical-active: 2160',
    'horizontal-active: 3840',
    'AVI-Y1-0: 0x00000000 (Video format)',
    'AVI-Q1-0: 0x00000002 (RGA Quantization Range)'
  ].join('\n')
};

var b8 = pictureLive.read({ input: 'hdmi2', pictureMode: 'dolbyHdrCinema', dynamicRange: 'dolbyHdr' }, mockReader(b8Files));
assert.deepEqual(b8.signal, {
  width: 3840, height: 2160, refreshHz: 60, bitDepth: 8,
  pixelClockMhz: 595, colorSpace: 'RGB', quantization: 'full'
});
assert.strictEqual(b8.scaling, undefined);
assert.strictEqual(b8.latency, undefined);
assert.strictEqual(b8.engine, undefined);

// 3. Non-HDMI inputs never leak stale HDMI signal data
assert.strictEqual(pictureLive.read({ input: 'default', pictureMode: 'cinema', dynamicRange: 'sdr' }, mockReader(b8Files)), null);
assert.strictEqual(pictureLive.read({ input: 'browser', pictureMode: 'cinema', dynamicRange: 'sdr' }, mockReader(b8Files)), null);

// 4. C2 (webOS 9) hdmi_status + scaler + vpq + vbe parsing (Game low-delay)
var c2Files = {
  '/proc/lgtv-driver/hdmi_status/hdmi.p0': [
    'hwport:0',
    'timing_v_freq:12000',
    'timing_active_w:3840',
    'timing_active_h:2160',
    'timing_scan_type:0',
    'color_depth:30',
    'allm_mode:1',
    'drm_eotf_type:2',
    'drm_max_display_mastering_luminance:1000',
    'drm_maximum_content_light_level:800',
    'drm_maximum_frame_average_light_level:240',
    'spd_vendor_name:"Sony"',
    'spd_product_description:"PS5"',
    'avi_mode:1',
    'avi_pixel_encoding:0',
    'avi_rgb_quantization_range:1'
  ].join('\n'),
  '/proc/lgtv-driver/scaler/main.p0': [
    'open=1',
    'source_w=1920',
    'source_h=1080',
    'crop_w=1920',
    'crop_h=1080',
    'out_w=3840',
    'out_h=2160',
    'rgb444=1',
    'frame_delay=2'
  ].join('\n'),
  '/proc/lgtv-driver/vpq/pq-status': [
    'MEMC_MOTION_COMP={memc_type:0,blur_level:0,judder_level:0}',
    'FILM_DETECTION={enable:true,detected_film_freq:24,cadence:INVALID}',
    'MEMC_MOTION_PRO=0',
    'VPQ_LOW_DELAY_MODE=1',
    'VPQ_REAL_CINEMA=0',
    'VPQ_PICTURE_CTRL={picture_ui_value:{85,50,55,0},chipData_contrast:471,chipData_brightness:512,chipData_saturation:131,chipData_hue:128}',
    'VPQ_COLORTEMP_DATA={gain:{192, 180, 160}, offset:{64, 64, 64}}',
    'VPQ_GAMUT_MATRIX_POST={gamma:1, degamma:1, matrix:{10000, 0, 0}}',
    'VPQ_PQ_MODE_INFO={hdrStatus:hdr10,colorimetry:bt2020,peakLuminance:1000}'
  ].join('\n'),
  '/proc/lgtv-driver/vbe/vbe-status': 'vbe_outputFrameRate=120\nvbe_orbit_on=1\nvbe_cpc=112\n'
};

var c2 = pictureLive.read({ input: 'hdmi1', pictureMode: 'game', dynamicRange: 'hdr' }, mockReader(c2Files));
assert.deepEqual(c2.signal, {
  width: 3840, height: 2160, refreshHz: 120, bitDepth: 10, allm: true,
  colorSpace: 'RGB', quantization: 'limited', eotf: 'HDR10',
  maxCll: 800, maxFall: 240, maxMasteringNits: 1000, deviceName: 'Sony PS5'
});
assert.deepEqual(c2.scaling, {
  sourceW: 1920, sourceH: 1080, outW: 3840, outH: 2160,
  cropped: false, native1to1: false
});
assert.deepEqual(c2.latency, { lowDelay: true, hdmi444: true, frameDelay: 2 });
assert.deepEqual(c2.engine, {
  memc: { type: 0, blur: 0, judder: 0 },
  motionPro: false,
  realCinema: false,
  film: { enabled: true, freq: 24 },
  chipCtrl: { contrast: 471, brightness: 512, saturation: 131, hue: 128 },
  colorTempGain: [192, 180, 160],
  gamut: { gamma: 1, degamma: 1 },
  peakNits: 1000,
  panelHz: 120,
  orbitOn: true,
  cpc: 112
});

console.log('ALL test-picture-live.js assertions passed!');
