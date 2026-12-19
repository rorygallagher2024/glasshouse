/*
 * lib/iptv-logos.js - better logos for channels whose own is missing or
 * small, from the tv-logos collection (github.com/tv-logo/tv-logos). Nothing
 * of it is part of Glasshouse: with the switch on, the TV reads the list of
 * the channel's country and fetches the logo of that name.
 *
 * Only which file is whose, here; lib/iptv-worker.js does the fetching.
 */
'use strict';

var parse = require('./iptv-parse');

var SITE = {
  // One folder's file names, whatever their number: the contents API stops at 1,000.
  index: 'https://api.github.com/repos/tv-logo/tv-logos/git/trees/main:countries/',
  files: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/'
};
var FOLDERS = { al: 'albania', ar: 'argentina', au: 'australia', at: 'austria', az: 'azerbaijan', be: 'belgium', br: 'brazil', bg: 'bulgaria',
  ca: 'canada', cl: 'chile', cr: 'costa-rica', hr: 'croatia', cz: 'czech-republic', dk: 'nordic/denmark', fi: 'nordic/finland', fr: 'france',
  de: 'germany', gr: 'greece', hk: 'hong-kong', hu: 'hungary', is: 'nordic/iceland', 'in': 'india', id: 'indonesia', ie: 'ireland', il: 'israel',
  it: 'italy', lb: 'lebanon', lt: 'lithuania', lu: 'luxembourg', my: 'malaysia', mt: 'malta', mx: 'mexico', nl: 'netherlands', nz: 'new-zealand',
  no: 'nordic/norway', ph: 'philippines', pl: 'poland', pt: 'portugal', ro: 'romania', ru: 'russia', rs: 'serbia', sg: 'singapore', sk: 'slovakia',
  si: 'slovenia', za: 'south-africa', es: 'spain', se: 'nordic/sweden', ch: 'switzerland', tr: 'turkey', ua: 'ukraine', ae: 'united-arab-emirates',
  uk: 'united-kingdom', us: 'united-states' };
// Channels that are one brand in many countries, looked in after the channel's own.
var EVERYWHERE = 'international';

// The folders to look in for a channel, its country's first; none where its country is not known.
function foldersFor(ch) {
  var cc = parse.looseKeys(ch).country;
  return FOLDERS.hasOwnProperty(cc) ? [FOLDERS[cc], EVERYWHERE] : [];
}

// The file names a folder's listing gives, or null where it is not one.
function namesIn(doc) {
  if (!doc || Object.prototype.toString.call(doc.tree) !== '[object Array]') return null;
  return doc.tree.filter(function (f) { return f && f.type === 'blob' && /^[a-z0-9][a-z0-9._+-]{0,120}\.png$/i.test(f.path); })
    .map(function (f) { return f.path; }).slice(0, 4000);
}

/*
 * A folder's files by loose name: "tvp-kultura-pl.png" is tvpkultura. Of one
 * name's files the shortest: the others carry a mark ("tvp1-hd-pl.png").
 */
function byName(names) {
  var out = {};
  names.forEach(function (f) {
    var key = parse.looseName(f.replace(/\.png$/i, '').replace(/-[a-z]{2,3}$/i, '').replace(/-/g, ' ')).key;
    if (key && (!out.hasOwnProperty(key) || f.length < out[key].length)) out[key] = f;
  });
  return out;
}

// The channel's file in a folder read with byName, or null. By its name, and only then its guide id.
function fileFor(ch, files) {
  var keys = parse.looseKeys(ch).keys;
  for (var i = 0; i < keys.length; i++) if (files.hasOwnProperty(keys[i])) return files[keys[i]];
  return null;
}

// A picture's width and height from its first bytes, or null where they do not say.
function imageSize(buf) {
  var type = parse.imageType(buf);
  if (type === 'image/png') return buf.length >= 24 ? { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) } : null;
  if (type === 'image/jpeg') {
    for (var i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) return null;
      var m = buf[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return null;
  }
  if (type === 'image/webp' && buf.length >= 30) {
    var kind = buf.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { w: 1 + (buf.readUInt16LE(24) | buf[26] << 16), h: 1 + (buf.readUInt16LE(27) | buf[29] << 16) };
    if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { var b = buf.readUInt32LE(21); return { w: 1 + (b & 0x3fff), h: 1 + ((b >>> 14) & 0x3fff) }; }
  }
  return null;
}

// Smaller both ways than its place in the programme band, where it is drawn larger than it is.
function isSmall(buf) {
  var s = imageSize(buf);
  return !!s && s.w < 220 && s.h < 132;
}

module.exports = { SITE: SITE, EVERYWHERE: EVERYWHERE, foldersFor: foldersFor, namesIn: namesIn, byName: byName, fileFor: fileFor, imageSize: imageSize, isSmall: isSmall };
