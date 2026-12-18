'use strict';
/*
 * lib/signal.js - what the picture's signal is, as fixed fields for add-ons
 * (GET /api/signal, add-on API level 2) and for the scopes, which pick their
 * primaries and transfer from it. Written by @dizzysound for the signal
 * overlay (#2184).
 *
 * It reads what the server already knows: the stats, and on an HDMI input
 * Glasshouse Home's picture details for it (lib/home-picture). Either may be
 * missing, and a field with no value is null. Luminances are in cd/m²; a
 * MaxCLL or MaxFALL of 0 means the source gave none, and is null.
 *
 * Strict ES5: runs on node 0.12.
 */

var msg = require('./say').msg;

var statsFn = function (cb) { cb(null); };
var pictureFn = function (kind, port, cb) { cb(null); };

function init(opts) {
  opts = opts || {};
  statsFn = typeof opts.stats === 'function' ? opts.stats : function (cb) { cb(null); };
  pictureFn = typeof opts.picture === 'function' ? opts.picture : function (kind, port, cb) { cb(null); };
}

function num(v) {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

// The input's name: HDMI inputs by the name the TV gives them, else the app.
function inputName(stats) {
  var id = String(stats.app_id || '');
  var hdmi = id.match(/^com\.webos\.app\.(hdmi\d)$/);
  if (hdmi && stats.inputs && stats.inputs[hdmi[1]]) return stats.inputs[hdmi[1]];
  return stats.app_name || stats.display_title || null;
}

/*
 * The dynamic range the TV shows the picture in, where nothing better says
 * what the signal is: webOS 4 has no videooutput service to read the
 * signal's HDR type from. HDR10 and HLG are both 'hdr' there.
 */
var RANGES = { sdr: 'SDR', hdr: 'HDR', dolbyHdr: 'Dolby Vision', technicolorHdr: 'Technicolor' };
function rangeOf(picture) {
  var raw = picture && picture.dynamicRange_raw;
  return typeof raw === 'string' && RANGES.hasOwnProperty(raw) ? RANGES[raw] : null;
}

function hdmiPort(stats) {
  var m = String(stats.app_id || '').match(/^com\.webos\.app\.hdmi(\d)$/);
  return m ? parseInt(m[1], 10) : null;
}

/*
 * The fields, from the stats and the input's picture details. Every one is
 * always present, null where it is not known.
 */
function build(stats, pic) {
  stats = stats || {};
  var timing = stats.signal_timing || {};
  var fmt = stats.signal_format || {};
  var diag = stats.hdmi_diag || {};
  var link = stats.source_frame_rate || {};
  var sig = pic && pic.signal ? pic.signal : {};
  var engine = stats.picture_engine || {};
  var hz = num(link.hz) || num(sig.hz) || num(timing.refresh_hz);
  function positive(v) { return num(v) > 0 ? v : null; }
  function bool(a, b) { return typeof a === 'boolean' ? a : typeof b === 'boolean' ? b : null; }
  return {
    input: inputName(stats),
    hdmi: hdmiPort(stats),
    width: num(timing.width) || num(sig.width),
    height: num(timing.height) || num(sig.height),
    hz: hz ? Math.round(hz * 100) / 100 : null,
    hdr: fmt.type_display || (engine.hdr_mode ? String(engine.hdr_mode).toUpperCase() : null) || rangeOf(stats.picture),
    colorimetry: fmt.colorimetry || engine.colorimetry || (typeof stats.colorimetry === 'string' ? stats.colorimetry : null),
    chroma: diag.chroma || null,
    bits: num(sig.bits),
    masteringMax: num(fmt.max_luminance),
    masteringMin: num(fmt.min_luminance),
    maxCll: positive(fmt.max_cll),
    maxFall: positive(fmt.max_fall),
    hdcp: diag.hdcp || null,
    allm: bool(diag.allm, sig.allm),
    vrr: typeof diag.vrr === 'boolean' ? diag.vrr : (link.vrr_type ? link.vrr_type !== 'off' : null),
    vrrMin: num(diag.vrr_min),
    vrrMax: num(diag.vrr_max),
    pictureMode: pic && pic.mode ? pic.mode.display || null : null
  };
}

/*
 * cb({ ok: true, signal }) or { ok: false, error }. The picture details are
 * asked for on an HDMI input only.
 */
function read(cb) {
  statsFn(function (stats) {
    if (!stats) return cb({ ok: false, error: msg('srv.signal.noStats', 'The TV\'s state could not be read.') });
    var port = hdmiPort(stats);
    if (!port) return cb({ ok: true, signal: build(stats, null) });
    pictureFn('input', port, function (pic) {
      cb({ ok: true, signal: build(stats, pic && pic.ok !== false ? pic : null) });
    });
  });
}

module.exports = {
  init: init,
  read: read,
  build: build
};
