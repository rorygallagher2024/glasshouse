/*
 * The size Glasshouse's apps ask the TV to draw them at, their appinfo.json's
 * "resolution".
 *
 * 1920x1080 everywhere but on a TV that is not 4K, where LG draws web apps on
 * a 1280x720 surface: one that asks for 1920x1080 there is not scaled down but
 * cut off, so only its top left two thirds are seen (a 49LH630V on webOS 3.0,
 * #1675). Asked for at 1280x720, it fills the screen, and the pages fit
 * themselves to it.
 *
 * The TV's own graphics size does not tell the two apart: that 49LH630V has a
 * 1920x1080 framebuffer, as has a 55EG910V (webOS 2.2.3), which is not 4K
 * either and shows a 1920x1080 app whole. On webOS 7 (a 32LQ630BPSA, 1366x768,
 * #2895), 1920x1080 fills the screen while 1280x720 sits in the top-left two
 * thirds. So only webOS 3 to 6 switch to 1280x720; webOS 2 and webOS 7+ keep
 * 1920x1080 (removing any stale app-size file from an earlier release).
 *
 * The answer is kept in a file beside the server, which install-app.sh reads
 * as it packages an app. There is no file where 1920x1080 is right.
 */
var fs = require('fs');
var path = require('path');

var FULL = '1920x1080';
var SMALL = '1280x720';
var FILE = 'app-size';

var file = null;
var lunaFn = null;
var asks = false;

/* opts.luna: luna(uri, params, cb); opts.stateDir: where the file goes;
 * opts.webosVersion: as the TV reports it. */
function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  file = opts.stateDir ? path.join(opts.stateDir, FILE) : null;
  var major = parseInt(String(opts.webosVersion || ''), 10);
  asks = major >= 3 && major <= 6;
}

function size() {
  try { return fs.readFileSync(file, 'utf8').trim() === SMALL ? SMALL : FULL; }
  catch (e) { return FULL; }
}

/* cb(changed): whether the apps now need another size than before. Without a
 * clear answer the size stays as it is. */
function detect(cb) {
  if (!file) return cb(false);
  if (!asks) {
    if (size() === FULL) return cb(false);
    try { fs.unlinkSync(file); } catch (e) { return cb(false); }
    console.log('apps: drawn at ' + FULL + ' on this TV');
    return cb(true);
  }
  if (!lunaFn) return cb(false);
  lunaFn('com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['UHD'] }, function (r) {
    var uhd = r ? String(r.UHD) : '';
    if (uhd !== 'true' && uhd !== 'false') return cb(false);
    var want = uhd === 'false' ? SMALL : FULL;
    if (want === size()) return cb(false);
    try {
      if (want === SMALL) fs.writeFileSync(file, SMALL + '\n');
      else fs.unlinkSync(file);
    } catch (e) {
      console.error('apps: could not keep the size apps are drawn at: ' + e.message);
      return cb(false);
    }
    console.log('apps: drawn at ' + want + ' on this TV');
    cb(true);
  });
}

module.exports = { init: init, size: size, detect: detect, FULL: FULL, SMALL: SMALL };
