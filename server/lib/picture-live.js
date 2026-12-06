/*
 * Read-only hardware video pipeline, signal, scaling, and latency insights from
 * /proc/lg/hdmi20/* (webOS 4) and /proc/lgtv-driver/* (webOS 9+).
 * Strict ES5 for Node 0.10/0.12 on TVs; returns null when nothing is exposed.
 * Legacy /proc/lg/{be,de,pe}/* MCU procfs nodes are avoided: reading them
 * during mode/input switches can lock up or blank older LG OLED panels.
 */
var fs = require('fs');

function defaultReadFile(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    return null;
  }
}

function parseIntStrict(s) {
  if (s === undefined || s === null) return null;
  var m = String(s).trim().match(/^-?\d+/);
  return m ? parseInt(m[0], 10) : null;
}

function parseHexOrInt(s) {
  if (s === undefined || s === null) return null;
  var str = String(s).trim();
  var hm = str.match(/^0x[0-9a-f]+/i);
  if (hm) return parseInt(hm[0], 16);
  return parseIntStrict(str);
}

function parseColonMap(text) {
  var map = {};
  if (!text) return map;
  var lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var idx = line.indexOf(':');
    if (idx <= 0) continue;
    var k = line.slice(0, idx).trim();
    var v = line.slice(idx + 1).trim();
    if (k) map[k] = v;
  }
  return map;
}

function parseEqMap(text) {
  var map = {};
  if (!text) return map;
  var lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var idx = line.indexOf('=');
    if (idx <= 0) continue;
    var k = line.slice(0, idx).trim();
    var v = line.slice(idx + 1).trim();
    if (k) map[k] = v;
  }
  return map;
}

function bitDepthFromValue(val) {
  var n = parseIntStrict(val);
  if (n === 24 || n === 8) return 8;
  if (n === 30 || n === 10) return 10;
  if (n === 36 || n === 12) return 12;
  if (n === 48 || n === 16) return 16;
  return null;
}

function pixelEncodingName(code) {
  if (code === 0) return 'RGB';
  if (code === 1) return 'YCbCr 4:2:2';
  if (code === 2) return 'YCbCr 4:4:4';
  if (code === 3) return 'YCbCr 4:2:0';
  return null;
}

function eotfName(code) {
  if (code === 2) return 'HDR10';
  if (code === 3) return 'HLG';
  return null;
}

function unquoteTrim(s) {
  if (!s) return '';
  return String(s).trim().replace(/^"(.*)"$/, '$1').trim();
}

function parseHdmiStatusText(text) {
  var m = parseColonMap(text);
  var w = parseIntStrict(m.timing_active_w);
  var h = parseIntStrict(m.timing_active_h);
  if (!w || !h || w <= 0 || h <= 0) return null;

  var out = { width: w, height: h };
  var vf = parseIntStrict(m.timing_v_freq);
  if (vf && vf > 0) {
    if (vf >= 2000) out.refreshHz = Math.round((vf / 100) * 100) / 100;
    else if (vf >= 200) out.refreshHz = Math.round((vf / 10) * 10) / 10;
    else out.refreshHz = vf;
  }
  var scan = parseIntStrict(m.timing_scan_type);
  if (scan === 1) out.interlaced = true;

  var bpc = bitDepthFromValue(m.color_depth);
  if (bpc) out.bitDepth = bpc;
  if (parseIntStrict(m.allm_mode) === 1) out.allm = true;

  if (parseIntStrict(m.avi_mode) === 1) {
    var enc = parseIntStrict(m.avi_pixel_encoding);
    var cs = pixelEncodingName(enc);
    if (cs) out.colorSpace = cs;
    if (enc === 0) {
      var rq = parseIntStrict(m.avi_rgb_quantization_range);
      if (rq === 1) out.quantization = 'limited';
      else if (rq === 2) out.quantization = 'full';
    } else if (enc !== null) {
      var yq = parseIntStrict(m.avi_ycc_quantization_range);
      if (yq === 0) out.quantization = 'limited';
      else if (yq === 1) out.quantization = 'full';
    }
  }

  var eotf = eotfName(parseIntStrict(m.drm_eotf_type));
  if (eotf) out.eotf = eotf;
  var maxCll = parseIntStrict(m.drm_maximum_content_light_level);
  if (maxCll && maxCll > 0) out.maxCll = maxCll;
  var maxFall = parseIntStrict(m.drm_maximum_frame_average_light_level);
  if (maxFall && maxFall > 0) out.maxFall = maxFall;
  var maxMast = parseIntStrict(m.drm_max_display_mastering_luminance);
  if (maxMast && maxMast > 0) out.maxMasteringNits = maxMast;

  var vendor = unquoteTrim(m.spd_vendor_name);
  var prod = unquoteTrim(m.spd_product_description);
  var dev = [vendor, prod].filter(Boolean).join(' ');
  if (dev) out.deviceName = dev;
  return out;
}

function parseHdmi20PortText(text) {
  var m = parseColonMap(text);
  if (!/^on\b/i.test(String(m.connected || ''))) return null;
  if (/^yes\b/i.test(String(m['timing-invalid'] || ''))) return null;
  var w = parseIntStrict(m['horizontal-active']);
  var h = parseIntStrict(m['vertical-active']);
  if (!w || !h || w <= 0 || h <= 0) return null;

  var out = { width: w, height: h };
  var hz = parseIntStrict(m['pixel-clock-V']);
  if (hz && hz > 0) {
    out.refreshHz = hz;
  } else {
    var rr = parseIntStrict(m['refresh-rate']);
    if (rr && rr >= 2000 && rr <= 24000) out.refreshHz = Math.round((rr / 100) * 100) / 100;
  }
  if (/^yes\b/i.test(String(m.interlaced || ''))) out.interlaced = true;

  var bpc = bitDepthFromValue(m['deep-color-mode']);
  if (bpc) out.bitDepth = bpc;
  var pclk = parseIntStrict(m['pixel-clock']);
  if (pclk && pclk > 0) out.pixelClockMhz = Math.round(pclk / 1000);
  var devId = parseIntStrict(m['device-id']);
  if (devId !== null) out.deviceId = devId;

  var enc = parseHexOrInt(m['AVI-Y1-0']);
  var cs = pixelEncodingName(enc);
  if (cs) out.colorSpace = cs;
  if (enc === 0) {
    var rq = parseHexOrInt(m['AVI-Q1-0']);
    if (rq === 1) out.quantization = 'limited';
    else if (rq === 2) out.quantization = 'full';
  }
  return out;
}

function pickPortEntry(entries, preferredIndices) {
  var i;
  for (i = 0; i < preferredIndices.length; i++) {
    var idx = preferredIndices[i];
    if (idx >= 0 && idx < entries.length && entries[idx]) return entries[idx];
  }
  var active = [];
  for (i = 0; i < entries.length; i++) {
    if (entries[i]) active.push(entries[i]);
  }
  return active.length === 1 ? active[0] : null;
}

function readSignal(hdmiNum, readFile) {
  if (!hdmiNum) return null;
  var i, entries = [], text;
  for (i = 0; i < 4; i++) {
    text = readFile('/proc/lgtv-driver/hdmi_status/hdmi.p' + i);
    entries.push(text ? parseHdmiStatusText(text) : null);
  }
  var picked = pickPortEntry(entries, [hdmiNum - 1, hdmiNum]);
  if (picked) return picked;

  entries = [];
  for (i = 0; i < 4; i++) {
    text = readFile('/proc/lg/hdmi20/port' + i + '/status');
    var parsed = text ? parseHdmi20PortText(text) : null;
    if (parsed && parsed.deviceId === hdmiNum) {
      delete parsed.deviceId;
      return parsed;
    }
    if (parsed) delete parsed.deviceId;
    entries.push(parsed);
  }
  return pickPortEntry(entries, [hdmiNum, hdmiNum - 1]);
}

function parseBracedFields(str) {
  var res = {};
  if (!str) return res;
  var inner = String(str).replace(/^\{|\}$/g, '');
  var parts = inner.split(',');
  for (var i = 0; i < parts.length; i++) {
    var idx = parts[i].indexOf(':');
    if (idx <= 0) continue;
    res[parts[i].slice(0, idx).trim()] = parts[i].slice(idx + 1).trim();
  }
  return res;
}

function readScaling(scalerMap) {
  if (parseIntStrict(scalerMap.open) === 1) {
    var sw = parseIntStrict(scalerMap.source_w);
    var sh = parseIntStrict(scalerMap.source_h);
    var ow = parseIntStrict(scalerMap.out_w);
    var oh = parseIntStrict(scalerMap.out_h);
    if (sw > 0 && sh > 0 && ow > 0 && oh > 0) {
      var cw = parseIntStrict(scalerMap.crop_w);
      var ch = parseIntStrict(scalerMap.crop_h);
      var cropped = !!(cw && cw > 0 && (cw < sw || (ch && ch > 0 && ch < sh)));
      return {
        sourceW: sw, sourceH: sh, outW: ow, outH: oh,
        cropped: cropped,
        native1to1: sw === ow && sh === oh && !cropped
      };
    }
  }
  return null;
}

function readLatency(pqMap, scalerMap) {
  var out = {};
  var hasLowDelaySignal = false;
  var lowDelay = false;

  var checks = [
    pqMap.VPQ_LOW_DELAY_MODE,
    pqMap.MEMC_LOWDELAY_MODE
  ];
  for (var i = 0; i < checks.length; i++) {
    var v = parseIntStrict(checks[i]);
    if (v !== null) {
      hasLowDelaySignal = true;
      if (v === 1) lowDelay = true;
    }
  }
  if (hasLowDelaySignal) out.lowDelay = lowDelay;

  if (parseIntStrict(scalerMap.rgb444) === 1) {
    out.hdmi444 = true;
  }

  var scalerFrames = parseIntStrict(scalerMap.frame_delay);
  if (scalerFrames && scalerFrames > 0) out.frameDelay = scalerFrames;

  return Object.keys(out).length ? out : null;
}

function readEngine(pqMap, vbeMap) {
  var out = {};

  if (pqMap.MEMC_MOTION_COMP) {
    var mc = parseBracedFields(pqMap.MEMC_MOTION_COMP);
    var mt = parseIntStrict(mc.memc_type);
    var mb = parseIntStrict(mc.blur_level);
    var mj = parseIntStrict(mc.judder_level);
    if (mt !== null || mb !== null || mj !== null) {
      out.memc = { type: mt, blur: mb, judder: mj };
    }
  }

  if (pqMap.MEMC_MOTION_PRO !== undefined) {
    out.motionPro = parseIntStrict(pqMap.MEMC_MOTION_PRO) === 1;
  }
  if (pqMap.VPQ_REAL_CINEMA !== undefined) {
    out.realCinema = parseIntStrict(pqMap.VPQ_REAL_CINEMA) === 1;
  }
  if (pqMap.FILM_DETECTION) {
    var fd = parseBracedFields(pqMap.FILM_DETECTION);
    var freq = parseIntStrict(fd.detected_film_freq);
    var film = { enabled: fd.enable === 'true' };
    if (freq && freq > 0) film.freq = freq;
    if (fd.cadence && fd.cadence !== 'INVALID') film.cadence = fd.cadence;
    out.film = film;
  }
  if (pqMap.VPQ_PICTURE_CTRL) {
    var pc = parseBracedFields(pqMap.VPQ_PICTURE_CTRL);
    var cc = parseIntStrict(pc.chipData_contrast);
    var cb = parseIntStrict(pc.chipData_brightness);
    var cs = parseIntStrict(pc.chipData_saturation);
    var ch = parseIntStrict(pc.chipData_hue);
    if (cc !== null && cs !== null) {
      out.chipCtrl = { contrast: cc, brightness: cb, saturation: cs, hue: ch };
    }
  }
  if (pqMap.VPQ_COLORTEMP_DATA) {
    var ct = String(pqMap.VPQ_COLORTEMP_DATA).match(/gain:\{(\d+),\s*(\d+),\s*(\d+)\}/);
    if (ct) out.colorTempGain = [parseInt(ct[1], 10), parseInt(ct[2], 10), parseInt(ct[3], 10)];
  }
  if (pqMap.VPQ_GAMUT_MATRIX_POST) {
    var gm = parseBracedFields(pqMap.VPQ_GAMUT_MATRIX_POST);
    var g = parseIntStrict(gm.gamma);
    var dg = parseIntStrict(gm.degamma);
    if (g !== null || dg !== null) out.gamut = { gamma: g, degamma: dg };
  }
  if (pqMap.VPQ_PQ_MODE_INFO) {
    var mi = parseBracedFields(pqMap.VPQ_PQ_MODE_INFO);
    var pn = parseIntStrict(mi.peakLuminance);
    if (pn && pn > 0) out.peakNits = pn;
  }
  if (pqMap.VPQ_BYPASS_BLOCK) {
    var bp = parseBracedFields(pqMap.VPQ_BYPASS_BLOCK);
    if (parseIntStrict(bp.bOnOff) === 1) out.bypass = true;
  }

  var panelHz = parseIntStrict(vbeMap.vbe_outputFrameRate);
  if (panelHz && panelHz > 0) out.panelHz = panelHz;
  if (vbeMap.vbe_orbit_on !== undefined) out.orbitOn = parseIntStrict(vbeMap.vbe_orbit_on) === 1;
  var cpc = parseIntStrict(vbeMap.vbe_cpc);
  if (cpc !== null) out.cpc = cpc;

  return Object.keys(out).length ? out : null;
}

/**
 * Collect read-only video pipeline telemetry for /api/picture.
 * @param {?{input?: ?string, pictureMode?: ?string, dynamicRange?: ?string}} dimension
 * @param {?(path: string) => ?string} [readFileOpt]
 */
function read(dimension, readFileOpt) {
  var readFile = readFileOpt || defaultReadFile;
  var input = dimension && dimension.input ? String(dimension.input) : '';
  var hdmiMatch = input.match(/^hdmi([1-4])$/);
  var hdmiNum = hdmiMatch ? parseInt(hdmiMatch[1], 10) : 0;

  var signal = readSignal(hdmiNum, readFile);
  var scalerMap = parseEqMap(readFile('/proc/lgtv-driver/scaler/main.p0'));
  var pqMap = parseEqMap(readFile('/proc/lgtv-driver/vpq/pq-status'));
  var vbeMap = parseEqMap(readFile('/proc/lgtv-driver/vbe/vbe-status'));

  var scaling = readScaling(scalerMap);
  var latency = readLatency(pqMap, scalerMap);
  var engine = readEngine(pqMap, vbeMap);

  if (!signal && !scaling && !latency && !engine) return null;
  var out = {};
  if (signal) out.signal = signal;
  if (scaling) out.scaling = scaling;
  if (latency) out.latency = latency;
  if (engine) out.engine = engine;
  return out;
}

module.exports = { read: read };
