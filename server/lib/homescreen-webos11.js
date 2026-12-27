/*
 * lib/homescreen-webos11.js - the parts of LG's Home screen on webOS 11,
 * switched off through an overlay on the home app's own layout
 *
 * Unlike webOS 10, webOS 11 drops the side buttons (globalline) from home.xml
 * and puts herobanner directly in page 1 alongside qcardList, appList and
 * recommendedShelf (which holds autoFocus="true"), with a full-screen mypage
 * as page 0 (pageCount="2" defaultPage="1"). Taking out recommendedShelf
 * moves autoFocus="true" onto appList.
 *
 * The banner's picture is stored as ASTC textures in
 * images/{hd,2k,4k}/bg_banner_img*.astc; a 32-byte solid-black 5x4 ASTC block
 * blanks it, and Flutter's image decoder also accepts an uploaded JPEG under
 * the .astc name (tried on an OLED65C45LA, webOS 11.2.0). Shared overlay,
 * language, banner and restart logic live in lib/homescreen-flutter.js.
 *
 * Strict ES5: runs on node 0.12.
 */
var flutter = require('./homescreen-flutter');
var msg = require('./say').msg;
var toBuffer = require('./util').toBuffer;

var PARTS = [
  { id: 'myPage', item: 'mypage' },
  { id: 'quickCards', item: 'qcardList' },
  { id: 'recommended', item: 'recommendedShelf' },
  { id: 'bannerText' }
];
var BANNER_IMAGES = [
  'bg_banner_img.astc',
  'bg_banner_img_network.astc',
  'bg_banner_img_wee.astc',
  'bg_banner_img_network_wee.astc'
];
var DEFAULT_BANNER_IMAGES = ['bg_banner_img.astc', 'bg_banner_img_network.astc'];
// 5 x 4 LDR ASTC (1 void-extent block, opaque black): the home app scales it
// to the banner.
var BLACK_ASTC = '13aba15c050401050000040000010000fcfdffffffffffff000000000000ffff';

// The single-line items this module changes, each present once, in webOS 11's
// two-page home.xml layout.
function recognised(xml) {
  if (!xml) return false;
  return PARTS.every(function (p) {
    if (!p.item) return true;
    var n = xml.split('\n').filter(function (l) { return l.indexOf('id="' + p.item + '"') !== -1; }).length;
    return n === 1;
  }) && /<item id="herobanner"[^>]*\/>/.test(xml) && /<item id="appList"[^>]*\/>/.test(xml) &&
    /pageCount="2"/.test(xml) && /defaultPage="1"/.test(xml);
}

function partTitle(id) {
  if (id === 'myPage') return msg('srv.home.myPage', 'My Page');
  return null;
}

function partDesc(id) {
  if (id === 'myPage') return msg('srv.home.myPage.desc', 'The full-screen page to the left of the main Home screen.');
  return null;
}

/*
 * The home app lays page 1's rows out top to bottom from their heights, so
 * removing a row alone pulls the apps row up the screen. The banner takes the
 * height of each removed row (and the gap above qcardList), keeping appList at
 * the bottom with its lower margin. When recommendedShelf is removed, its
 * autoFocus="true" moves to appList. Hiding myPage drops page 0 and sets
 * pageCount="1" defaultPage="0".
 */
function buildLayout(lg, hidden) {
  var hideMyPage = hidden.indexOf('myPage') !== -1;
  var hideQuick = hidden.indexOf('quickCards') !== -1;
  var hideRec = hidden.indexOf('recommended') !== -1;
  var lines = lg.split('\n');
  var freed = 0;
  var out = [];
  var skipPage = false;
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (hideMyPage && /<layout\b/.test(l)) {
      l = l.replace(/pageCount="2"/, 'pageCount="1"').replace(/defaultPage="1"/, 'defaultPage="0"');
    }
    if (hideMyPage && /<page\b/.test(l)) {
      var hasMyPage = false;
      for (var j = i + 1; j < lines.length; j++) {
        if (/<\/page>/.test(lines[j])) break;
        if (lines[j].indexOf('id="mypage"') !== -1) { hasMyPage = true; break; }
      }
      if (hasMyPage) { skipPage = true; continue; }
    }
    if (skipPage) {
      if (/<\/page>/.test(l)) skipPage = false;
      continue;
    }
    if (hideQuick && l.indexOf('id="qcardList"') !== -1) {
      freed += flutter.itemHeight(l);
      var prev = out[out.length - 1];
      if (prev && prev.indexOf('id="margin"') !== -1) freed += flutter.itemHeight(out.pop());
      continue;
    }
    if (hideRec && l.indexOf('id="recommendedShelf"') !== -1) {
      freed += flutter.itemHeight(l);
      continue;
    }
    if (hideRec && l.indexOf('id="appList"') !== -1) {
      l = l.replace(/autoFocus="false"/, 'autoFocus="true"');
    }
    out.push(l);
  }
  if (freed) {
    out = out.map(function (l) {
      if (l.indexOf('id="herobanner"') === -1 || !flutter.itemHeight(l)) return l;
      return l.replace(/itemHeight="\d+"/, 'itemHeight="' + (flutter.itemHeight(l) + freed) + '"');
    });
  }
  return out.join('\n');
}

module.exports = flutter.create({
  id: 'webos11',
  label: 'webOS 11',
  versionRe: /^11\./,
  parts: PARTS,
  partTitle: partTitle,
  partDesc: partDesc,
  sizingParts: ['quickCards', 'recommended'],
  defaultShape: '3840x936',
  bannerImages: BANNER_IMAGES,
  defaultBannerImages: DEFAULT_BANNER_IMAGES,
  matchExistingImages: true,
  blackBanner: function () { return toBuffer(BLACK_ASTC, 'hex'); },
  recognised: recognised,
  buildLayout: buildLayout
});
