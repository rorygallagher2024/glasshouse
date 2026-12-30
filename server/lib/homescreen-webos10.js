/*
 * lib/homescreen-webos10.js - the parts of LG's Home screen on webOS 10,
 * switched off through an overlay on the home app's own layout
 *
 * What is offered is what has been shown to work on webOS 10 TVs
 * (github.com/mareklarek/webos10-homescreen-customization): taking out the
 * Quick Cards and the recommended shelf, and shrinking the side icons to
 * nothing, placed after the banner. Taking the side icons out instead left
 * the screen black. Shared overlay, language, banner and restart logic live in
 * lib/homescreen-flutter.js.
 *
 * Strict ES5: runs on node 0.12.
 */
var flutter = require('./homescreen-flutter');
var msg = require('./say').msg;
var toBuffer = require('./util').toBuffer;

var PARTS = [
  { id: 'sideIcons', item: 'globalline' },
  { id: 'quickCards', item: 'qcardList' },
  { id: 'recommended', item: 'recommendedShelf' },
  { id: 'bannerText' }
];
// 64 x 30, black: the home app scales the banner's picture to the banner.
var BLACK_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAeCAIAAAATj48OAAAAHElEQVR42u3BMQEAAADCoPVPbQsvoAAAAAAA4G0WngABFbrsPAAAAABJRU5ErkJggg==';

// The single-line items this module changes, each present once.
function recognised(xml) {
  if (!xml) return false;
  return PARTS.every(function (p) {
    if (!p.item) return true;
    var n = xml.split('\n').filter(function (l) { return l.indexOf('id="' + p.item + '"') !== -1; }).length;
    return n === 1;
  }) && /<item id="herobanner"[^>]*\/>/.test(xml) && /id="container" hasChildren="true"/.test(xml);
}

function partTitle(id) {
  if (id === 'sideIcons') return msg('srv.home.sideIcons', 'Side buttons');
  return null;
}

function partDesc(id) {
  if (id === 'sideIcons') return msg('srv.home.sideIcons.desc', 'The profile, notifications, settings and search buttons beside the banner. Settings and search stay on the remote\'s own buttons.');
  return null;
}

/*
 * The home app lays the rows out top to bottom from their heights, so a row
 * that is only removed pulls the apps row up to the middle of the screen
 * (#612). The banner takes over the height of each removed row and the gap
 * above it, keeping the apps row where LG puts it. With the side buttons
 * hidden the banner also takes their width and the gap above the container,
 * as LG's 3492-wide banner left a strip of black down the right and along the
 * top (#833); the rows add up to LG's height as before.
 */
function buildLayout(lg, hidden) {
  var lines = lg.split('\n');
  var sideHidden = hidden.indexOf('sideIcons') !== -1;
  var sideLine = null;
  var freed = 0;
  var top = 0;
  var fullWidth = 0;
  var inContainer = false;
  var out = [];
  lines.forEach(function (l) {
    if ((hidden.indexOf('quickCards') !== -1 && l.indexOf('id="qcardList"') !== -1) ||
        (hidden.indexOf('recommended') !== -1 && l.indexOf('id="recommendedShelf"') !== -1)) {
      freed += flutter.itemHeight(l);
      // The gap after the apps row stays: it keeps the row off the bottom edge.
      var prev = out[out.length - 1];
      if (l.indexOf('qcardList') !== -1 && prev && prev.indexOf('id="margin"') !== -1) freed += flutter.itemHeight(out.pop());
      return;
    }
    if (sideHidden && l.indexOf('id="globalline"') !== -1) {
      sideLine = l.replace(/itemWidth="\d+"/, 'itemWidth="0"').replace(/itemHeight="\d+"/, 'itemHeight="0"');
      return;
    }
    if (/id="container"/.test(l)) {
      inContainer = true;
      fullWidth = flutter.itemWidth(l);
    }
    // The gap above the banner, where it is the first row.
    if (sideHidden && !inContainer && !top && /id="margin"/.test(l) && flutter.itemHeight(l)) {
      top = flutter.itemHeight(l);
      l = l.replace(/itemHeight="\d+"/, 'itemHeight="0"');
    }
    if (sideHidden && fullWidth && /<item id="herobanner"/.test(l)) l = l.replace(/itemWidth="\d+"/, 'itemWidth="' + fullWidth + '"');
    out.push(l);
    if (sideLine && /<item id="herobanner"/.test(l)) {
      out.push(sideLine);
      sideLine = null;
    }
  });
  var grow = freed + top;
  if (grow) {
    out = out.map(function (l) {
      if (!/id="(container|herobanner|globalline)"/.test(l) || !flutter.itemHeight(l)) return l;
      return l.replace(/itemHeight="\d+"/, 'itemHeight="' + (flutter.itemHeight(l) + grow) + '"');
    });
  }
  return out.join('\n');
}

module.exports = flutter.create({
  id: 'webos10',
  label: 'webOS 10',
  versionRe: /^10\./,
  parts: PARTS,
  partTitle: partTitle,
  partDesc: partDesc,
  sizingParts: ['sideIcons', 'quickCards', 'recommended'],
  defaultShape: '3492x900',
  bannerImages: ['bg_banner_img.png'],
  blackBanner: function () { return toBuffer(BLACK_PNG, 'base64'); },
  recognised: recognised,
  buildLayout: buildLayout
});
