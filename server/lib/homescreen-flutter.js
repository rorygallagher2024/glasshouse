/*
 * lib/homescreen-flutter.js - shared overlay machinery for LG's Flutter Home
 * app on webOS 10 and 11
 *
 * LG's Flutter home app reads home.xml from its assets folder on the read-only
 * system and looks nowhere writable for it (a C4 on 11.2.0, #612). A changed
 * home.xml is laid over LG's folder with an overlay mount, leaving every other
 * file LG's, and the home app is restarted to read it. The mount does not
 * survive a restart of the TV, so reapply() puts it back when the server
 * starts.
 *
 * The banner's text lives in i18n, a symlink to LG's language files elsewhere,
 * so hiding it lays an i18n folder copied from LG's over the symlink with the
 * two strings blank. The banner's picture lives in images/{hd,2k,4k}/ and is
 * linked across size folders so /tmp holds only one copy.
 *
 * While Glasshouse Home has LG's Home's place its app is bind-mounted over
 * com.webos.app.home (lib/home-takeover.js), hiding home.xml. A temporary bind
 * of the folder above, leaving that mount out, lets supported() read LG's
 * home.xml; edits and reapply() wait until that mount is off.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('./children').execFile;
var execFileSync = require('child_process').execFileSync;
var msg = require('./say').msg;

var HOME_ID = 'com.webos.app.home';
// The banner's headline and button, as keys in each of LG's language files.
var BANNER_STRINGS = ['Start a new experience with webOS.', 'Go to Apps'];
var BANNER_SIZES = ['hd', '2k', '4k'];
// lg, black or own (the owner's picture, uploaded).
var BANNERS = ['lg', 'black', 'own'];
var MAX_BANNER_BYTES = 5 * 1024 * 1024;

function itemHeight(l) {
  var m = /itemHeight="(\d+)"/.exec(l);
  return m ? Number(m[1]) : 0;
}

function itemWidth(l) {
  var m = /itemWidth="(\d+)"/.exec(l);
  return m ? Number(m[1]) : 0;
}

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; }
}

function sh(cmd, cb) {
  execFile('/bin/sh', ['-c', cmd], { timeout: 8000 }, function (err, out, errOut) {
    cb(err ? (String(errOut || '').trim() || err.message) : null);
  });
}

function q(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

function mkdirp(dir) {
  if (fs.existsSync(dir)) return;
  mkdirp(path.dirname(dir));
  fs.mkdirSync(dir);
}

function sharedPartTitle(id) {
  switch (id) {
    case 'quickCards': return msg('srv.home.quickCards', 'Quick Cards');
    case 'recommended': return msg('srv.home.recommended', 'Recommended shelf');
    case 'bannerText': return msg('srv.home.bannerText', 'Banner text');
  }
  return id;
}

function sharedPartDesc(id) {
  switch (id) {
    case 'quickCards': return msg('srv.home.quickCards.desc', 'The coloured buttons for LG\'s offers, Sports, Gaming, Music and others.');
    case 'recommended': return msg('srv.home.recommended.desc', 'The row of programmes and films LG recommends, below the apps.');
    case 'bannerText': return msg('srv.home.bannerText.desc', 'The line inviting a new experience with webOS, and the Go to Apps button, over the banner\'s picture.');
  }
  return '';
}

function create(spec) {
  var PARTS = spec.parts;
  var OWN_BANNER_PREFIX = 'home-' + spec.id + '-banner';
  var OWN_BANNER_RE = new RegExp('^home-' + spec.id + '-banner(-\\d+x\\d+)?\\.jpg$');
  var bannerUploading = false;

  var lunaFn = null;
  var config = null;
  var webosVersion = null;
  var appDir = '/usr/palm/applications/' + HOME_ID;
  var assetsDir = '/usr/palm/applications/com.webos.app.home/data/flutter_assets/assets';
  var stateDir = '/var/lib/tvweb';
  var overlayDir = '/tmp/glasshouse-home';
  var lgAppsView = '/tmp/glasshouse-lg-apps';
  // Where the i18n symlink points on webOS 10 and 11, for when it cannot be read.
  var l10nDir = '/mnt/lg/wee/ui_l10n/usr/palm/applications/com.webos.app.home/data/flutter_assets/assets/i18n';
  var mountsFile = '/proc/mounts';
  var filesystemsFile = '/proc/filesystems';
  var checkpointDirs = ['/tmp/checkpoint', '/mnt/lg/cmn_data/checkpoint'];
  var procDir = '/proc';
  var runSync = null;
  var supportedCache = null;
  var lgXmlCache = null;

  // Paths are options so tests can use a stand-in folder.
  function init(opts) {
    opts = opts || {};
    lunaFn = opts.luna || null;
    config = opts.config || null;
    webosVersion = opts.webosVersion || null;
    ['appDir', 'assetsDir', 'stateDir', 'overlayDir', 'lgAppsView', 'l10nDir', 'mountsFile', 'filesystemsFile', 'checkpointDirs', 'procDir'].forEach(function (k) {
      if (opts[k]) setPath(k, opts[k]);
    });
    runSync = opts.runSync || function (file, args) { execFileSync(file, args, { timeout: 4000 }); };
    supportedCache = null;
    lgXmlCache = null;
  }

  function setPath(k, v) {
    if (k === 'appDir') appDir = v;
    else if (k === 'assetsDir') assetsDir = v;
    else if (k === 'stateDir') stateDir = v;
    else if (k === 'overlayDir') overlayDir = v;
    else if (k === 'lgAppsView') lgAppsView = v;
    else if (k === 'l10nDir') l10nDir = v;
    else if (k === 'mountsFile') mountsFile = v;
    else if (k === 'filesystemsFile') filesystemsFile = v;
    else if (k === 'checkpointDirs') checkpointDirs = v;
    else if (k === 'procDir') procDir = v;
  }

  function homeXml() { return path.join(assetsDir, 'home.xml'); }
  // LG's own home.xml, kept: once the overlay is mounted it cannot be read.
  function lgCopy() { return path.join(stateDir, 'home-' + spec.id + '-lg.xml'); }
  function stateFile() { return path.join(stateDir, 'home-' + spec.id + '.json'); }

  /*
   * The owner's picture, one file for each shape the banner can take: the home
   * app fits the picture to the banner's height and centres it, so a picture
   * cropped for one shape shows bars when parts are toggled (#833).
   */
  function ownBannerFile(shape) {
    return path.join(stateDir, OWN_BANNER_PREFIX + (shape ? '-' + shape : '') + '.jpg');
  }

  function ownBannerFiles() {
    var names = [];
    try { names = fs.readdirSync(stateDir); } catch (e) {}
    return names.filter(function (n) { return OWN_BANNER_RE.test(n); })
      .map(function (n) { return path.join(stateDir, n); });
  }

  // The file for the banner's shape now, else the unshaped one, else any.
  function ownBannerFor(shape) {
    var files = ownBannerFiles();
    if (files.indexOf(ownBannerFile(shape)) !== -1) return ownBannerFile(shape);
    if (files.indexOf(ownBannerFile()) !== -1) return ownBannerFile();
    return files[0] || null;
  }

  // "3492x900" / "3840x936": the banner's size in a layout (3840 across).
  function shapeOf(xml) {
    var m = /<item id="herobanner"[^>]*itemWidth="(\d+)"[^>]*itemHeight="(\d+)"/.exec(xml || '');
    return m ? m[1] + 'x' + m[2] : null;
  }

  // Every shape the banner takes, one for each mix of the parts that size it.
  function bannerShapes(lg) {
    var sizing = spec.sizingParts;
    var shapes = [];
    for (var bits = 0; bits < 1 << sizing.length; bits++) {
      var hidden = sizing.filter(function (id, i) { return bits & (1 << i); });
      var shape = shapeOf(spec.buildLayout(lg, hidden));
      if (shape && shapes.indexOf(shape) === -1) shapes.push(shape);
    }
    return shapes;
  }

  function mounted() {
    var m = readText(mountsFile) || '';
    return m.split('\n').some(function (l) {
      var f = l.split(' ');
      return f[1] === assetsDir && f[2] === 'overlay';
    });
  }

  function homeAppHidden() {
    var m = readText(mountsFile) || '';
    return m.split('\n').some(function (l) {
      var f = l.split(' ');
      return f[1] === appDir;
    });
  }

  // LG's file from under Glasshouse Home's bind mount over com.webos.app.home.
  function readUnderMount(file) {
    var rel = path.relative(appDir, file);
    if (!rel || rel.charAt(0) === '/' || rel === '..' || rel.indexOf('..' + path.sep) === 0) return null;
    var bound = false;
    var text = null;
    try {
      try { fs.mkdirSync(lgAppsView); } catch (e) {}
      runSync('/bin/mount', ['--bind', path.dirname(appDir), lgAppsView]);
      bound = true;
      text = readText(path.join(lgAppsView, path.basename(appDir), rel));
    } catch (e) {
      console.error('homescreen: could not read LG\'s home app under Glasshouse Home: ' + e.message);
    }
    if (bound) {
      try { runSync('/bin/umount', [lgAppsView]); } catch (e) {
        try { runSync('/bin/umount', ['-l', lgAppsView]); } catch (e2) {}
      }
    }
    try { fs.rmdirSync(lgAppsView); } catch (e) {}
    return text;
  }

  // LG's layout: from our saved copy while our overlay covers it, from the
  // folder while nothing is mounted over it, or from under Glasshouse Home's
  // bind mount over com.webos.app.home.
  function lgLayout() {
    if (mounted()) return readText(lgCopy());
    var direct = readText(homeXml());
    if (direct !== null) return direct;
    if (lgXmlCache !== null) return lgXmlCache;
    if (!homeAppHidden()) return null;
    var under = readUnderMount(homeXml());
    if (under !== null) lgXmlCache = under;
    return under;
  }

  function supported() {
    if (supportedCache !== null) return supportedCache;
    supportedCache = spec.versionRe.test(String(webosVersion || '')) &&
      /\boverlay\b/.test(readText(filesystemsFile) || '') && spec.recognised(lgLayout());
    return supportedCache;
  }

  function allowed() { return !!(config && config.allowHomeLayout === true); }

  function readState() {
    var st;
    try { st = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}; } catch (e) { st = {}; }
    var hidden = Array.isArray(st.hidden) ? st.hidden.filter(function (id) { return PARTS.some(function (p) { return p.id === id; }); }) : [];
    var choice = BANNERS.indexOf(st.banner) !== -1 ? st.banner : 'lg';
    if (choice === 'own' && !ownBannerFiles().length) choice = 'lg';
    return { hidden: hidden, banner: choice };
  }

  function readHidden() { return readState().hidden; }

  function changed(st) { return st.hidden.length > 0 || st.banner !== 'lg'; }

  function writeState(st) {
    if (changed(st)) fs.writeFileSync(stateFile(), JSON.stringify(st) + '\n', 'utf8');
    else if (fs.existsSync(stateFile())) fs.unlinkSync(stateFile());
  }

  function parts() {
    var hidden = readHidden();
    return PARTS.map(function (p) {
      var title = (spec.partTitle && spec.partTitle(p.id)) || sharedPartTitle(p.id);
      var desc = (spec.partDesc && spec.partDesc(p.id)) || sharedPartDesc(p.id);
      return { id: p.id, title: title, desc: desc, shown: hidden.indexOf(p.id) === -1 };
    });
  }

  /*
   * The overlay on top of LG's folder, replacing any before: our home.xml, and
   * the banner's text and picture where they are changed. The files are written
   * once the old overlay is off, so LG's language files can be read.
   */
  function mountLayout(xml, st, cb) {
    var upper = path.join(overlayDir, 'upper');
    var work = path.join(overlayDir, 'work');
    sh('umount ' + q(assetsDir) + ' 2>/dev/null; rm -rf ' + q(overlayDir) + ' && mkdir -p ' + q(upper) + ' ' + q(work), function (err) {
      if (err) return cb(err);
      try {
        mkdirp(upper);
        fs.writeFileSync(path.join(upper, 'home.xml'), xml, 'utf8');
        if (st.hidden.indexOf('bannerText') !== -1) writeLanguageFiles(path.join(upper, 'i18n'));
        if (st.banner !== 'lg') writeBanner(upper, st.banner, shapeOf(xml));
      } catch (e) {
        return cb(e.message);
      }
      sh('mount -t overlay overlay -o ' + q('lowerdir=' + assetsDir + ',upperdir=' + upper + ',workdir=' + work) + ' ' + q(assetsDir), cb);
    });
  }

  // LG's language files: where the i18n symlink points, or the folder itself.
  function languageSource() {
    var link = path.join(assetsDir, 'i18n');
    try {
      if (fs.lstatSync(link).isSymbolicLink()) return path.resolve(assetsDir, fs.readlinkSync(link));
      return link;
    } catch (e) {
      return l10nDir;
    }
  }

  /*
   * A copy of LG's language files with the banner's strings blank, added where
   * a file lacks them: the text is looked up by its English, which a language
   * without the key shows as it is.
   */
  function writeLanguageFiles(dest) {
    var src = languageSource();
    var names = fs.readdirSync(src);
    mkdirp(dest);
    names.forEach(function (name) {
      var from = path.join(src, name), to = path.join(dest, name);
      if (fs.statSync(from).isDirectory()) return;
      var text = fs.readFileSync(from, 'utf8');
      if (/\.json$/i.test(name)) {
        try {
          var strings = JSON.parse(text);
          if (strings && typeof strings === 'object' && !Array.isArray(strings)) {
            BANNER_STRINGS.forEach(function (k) { if (typeof strings[k] === 'string' || !(k in strings)) strings[k] = ''; });
            text = JSON.stringify(strings);
          }
        } catch (e) {}
      }
      fs.writeFileSync(to, text, 'utf8');
    });
  }

  // The picture in each size folder LG has, linked rather than copied: /tmp is memory.
  function writeBanner(upper, choice, shape) {
    var own = choice === 'own' && ownBannerFor(shape);
    var data = own ? fs.readFileSync(own) : spec.blackBanner();
    var first = null;
    BANNER_SIZES.forEach(function (size) {
      var srcDir = path.join(assetsDir, 'images', size);
      if (!fs.existsSync(srcDir)) return;
      var names = spec.bannerImages;
      if (spec.matchExistingImages) {
        names = names.filter(function (n) { return fs.existsSync(path.join(srcDir, n)); });
        if (!names.length) names = spec.defaultBannerImages || spec.bannerImages;
      }
      var dir = path.join(upper, 'images', size);
      mkdirp(dir);
      names.forEach(function (name) {
        var file = path.join(dir, name);
        if (first) {
          try { return fs.linkSync(first, file); } catch (e) {}
        }
        fs.writeFileSync(file, data);
        first = first || file;
      });
    });
  }

  function unmountLayout(cb) {
    sh('umount ' + q(assetsDir) + ' 2>/dev/null; rm -rf ' + q(overlayDir) + '; true', function () { cb(); });
  }

  /*
   * Applies the choices: the overlay when anything is changed, none otherwise,
   * and the home app restarted to read it.
   */
  function apply(st, cb) {
    if (!changed(st)) {
      return unmountLayout(function () { restartHome(cb); });
    }
    var lg = lgLayout();
    if (!spec.recognised(lg)) return cb(msg('srv.home.noLayout', 'Could not read LG\'s Home screen layout'));
    try { fs.writeFileSync(lgCopy(), lg, 'utf8'); } catch (e) { return cb(e.message); }
    mountLayout(spec.buildLayout(lg, st.hidden), st, function (err) {
      if (err) return cb(err);
      restartHome(cb);
    });
  }

  // cb's refusal where the layout cannot be changed now, or null.
  function refusal() {
    if (!supported()) return { ok: false, error: msg('srv.home.unsupported', 'This TV\'s Home screen cannot be changed from here') };
    if (homeAppHidden()) return { ok: false, error: msg('srv.home.glasshouseHomeOn', 'Glasshouse Home is in LG\'s Home\'s place. Switch it off on the Home tab to change LG\'s Home screen.') };
    if (!allowed()) return { ok: false, error: msg('srv.home.notAllowed', 'Switch on Home screen layout first. It is experimental on this TV.') };
    return null;
  }

  function save(st, cb) {
    try { writeState(st); } catch (e) { return cb({ ok: false, error: e.message }); }
    apply(st, function (err) { cb(err ? { ok: false, error: err } : { ok: true }); });
  }

  function setPart(id, shown, cb) {
    var refused = refusal();
    if (refused) return cb(refused);
    if (!PARTS.some(function (p) { return p.id === id; })) return cb({ ok: false, error: msg('srv.home.unknownPart', 'There is no such part of the Home screen') });
    var st = readState();
    st.hidden = st.hidden.filter(function (h) { return h !== id; });
    if (!shown) st.hidden.push(id);
    console.log('homescreen: ' + id + (shown ? ' shown' : ' hidden') + ' (' + spec.label + ')');
    save(st, cb);
  }

  /*
   * The banner's picture: { choice, own, width, height, shapes }, the size
   * being the banner's in the layout's units (3840 across), which grows with
   * the rows hidden, and shapes every size it can take, for an upload to be
   * cropped to each.
   */
  function banner() {
    var st = readState();
    var lg = lgLayout();
    var ok = spec.recognised(lg);
    var shape = (ok && shapeOf(spec.buildLayout(lg, st.hidden))) || spec.defaultShape;
    return { choice: st.banner, own: ownBannerFiles().length > 0,
             width: Number(shape.split('x')[0]), height: Number(shape.split('x')[1]),
             shapes: ok ? bannerShapes(lg) : [shape] };
  }

  // LG's picture, black, or the owner's uploaded one.
  function setBanner(choice, cb) {
    var refused = refusal();
    if (refused) return cb(refused);
    if (BANNERS.indexOf(choice) === -1) return cb({ ok: false, error: msg('srv.home.unknownBanner', 'There is no such banner picture') });
    if (choice === 'own' && !ownBannerFiles().length) return cb({ ok: false, error: msg('srv.home.noOwnBanner', 'Upload a picture first') });
    var st = readState();
    st.banner = choice;
    console.log('homescreen: banner picture ' + choice + ' (' + spec.label + ')');
    save(st, cb);
  }

  /*
   * The owner's picture, a JPEG the browser has cropped to one of the banner's
   * shapes (?shape=...), kept in the state folder. The shape the banner has now
   * is sent first: it replaces the pictures from before, and is chosen and
   * shown; the others are only kept, for when the parts shown change. Without a
   * shape, the picture is used for every one. cb({ ok, error, status }).
   */
  function uploadBanner(req, cb) {
    function refused(text, code) { cb({ ok: false, error: text, status: code || 400 }); }
    var notNow = refusal();
    if (notNow) return refused(notNow.error, 409);
    var shape = String(require('url').parse(req.url || '', true).query.shape || '');
    var info = banner();
    if (shape && info.shapes.indexOf(shape) === -1) return refused(msg('srv.home.bannerShape', 'The picture is not cropped to a shape the banner takes.'));
    var current = !shape || shape === info.width + 'x' + info.height;
    if (bannerUploading) return refused(msg('srv.home.bannerUploading', 'Wait for the picture to finish uploading.'), 409);
    bannerUploading = true;
    require('./home-wallpapers').receiveJpeg(req, { maxBytes: MAX_BANNER_BYTES, maxWidth: 3840, maxHeight: 2160 }, function (kind, buf) {
      function done(r) { bannerUploading = false; cb(r); }
      if (kind === 'aborted') { bannerUploading = false; return; }
      if (kind === 'size') return done({ ok: false, status: 413, error: msg('srv.home.bannerSize', 'The picture must be at most 5 MB and state its size.') });
      if (kind === 'timeout') return done({ ok: false, status: 408, error: msg('srv.home.bannerTimeout', 'The picture upload timed out.') });
      if (kind) return done({ ok: false, status: 400, error: msg('srv.home.bannerImage', 'Choose a valid JPEG up to 3840 × 2160 pixels.') });
      var file = ownBannerFile(shape);
      var staging = file + '.part';
      try {
        fs.writeFileSync(staging, buf, { mode: parseInt('600', 8) });
        if (current) ownBannerFiles().forEach(function (f) { if (f !== file) fs.unlinkSync(f); });
        fs.renameSync(staging, file);
      } catch (e) {
        try { fs.unlinkSync(staging); } catch (e2) {}
        return done({ ok: false, status: 500, error: e.message });
      }
      if (!current) return done({ ok: true });
      var st = readState();
      st.banner = 'own';
      console.log('homescreen: banner picture uploaded (' + spec.label + ')');
      save(st, done);
    });
  }

  // LG's Home screen back: the overlay off, the choices forgotten.
  function restore(cb) {
    var had = mounted() || changed(readState());
    try { if (fs.existsSync(stateFile())) fs.unlinkSync(stateFile()); } catch (e) {}
    ownBannerFiles().forEach(function (f) { try { fs.unlinkSync(f); } catch (e) {} });
    if (!had) return cb({ ok: true, changed: false });
    console.log('homescreen: LG\'s layout put back (' + spec.label + ')');
    if (homeAppHidden()) return cb({ ok: true, changed: true });
    unmountLayout(function () {
      restartHome(function (err) { cb(err ? { ok: false, error: err } : { ok: true, changed: true }); });
    });
  }

  /*
   * At start: the overlay back where anything is changed and it is gone, as
   * after a restart of the TV. Nothing where it is still mounted, such as after
   * the server alone restarted.
   */
  function reapply(cb) {
    cb = cb || function () {};
    if (!supported() || !allowed() || mounted() || homeAppHidden()) return cb();
    var st = readState();
    if (!changed(st)) return cb();
    console.log('homescreen: putting the Home screen layout back (' + spec.label + ')');
    apply(st, function (err) {
      if (err) console.error('homescreen: could not put the layout back: ' + err);
      cb();
    });
  }

  /*
   * The home app reads its layout when it starts. Killed, the TV may restore it
   * from a CRIU checkpoint with the old layout, so those go first (harmless
   * where there are none).
   */
  function restartHome(cb) {
    var cmd = checkpointDirs.map(function (d) {
      return 'rm -rf ' + q(d + '/' + HOME_ID) + ' ' + q(d + '/hash_check_' + HOME_ID);
    }).join('; ');
    foreground(function (wasHome) {
      sh(cmd, function (err) {
        if (err) return cb(err);
        var failed = homePids().filter(function (pid) {
          // Checked again: the process may have gone and its id been reused.
          if (!isHome(pid)) return false;
          try { process.kill(pid, 'SIGTERM'); return false; } catch (e) { return e.code !== 'ESRCH'; }
        });
        if (failed.length) return cb(msg('srv.home.noRestart', 'Could not restart the Home screen'));
        if (!wasHome || !lunaFn) return cb(null);
        setTimeout(function () {
          lunaFn('com.webos.applicationManager/launch', { id: HOME_ID }, function () { cb(null); });
        }, 2000);
      });
    });
  }

  /*
   * The home app runs as "/usr/bin/flutter-client -i com.webos.app.home", so
   * pidof finds nothing (#612); other Flutter apps run as flutter-client too,
   * so only the -i pair marks it. Read from /proc rather than matched with
   * pkill -f, whose pattern would match this server's own shell.
   */
  function homePids() {
    var names;
    try { names = fs.readdirSync(procDir); } catch (e) { return []; }
    return names.filter(function (n) { return /^\d+$/.test(n); }).map(Number).filter(isHome);
  }

  function isHome(pid) {
    var args = (readText(path.join(procDir, String(pid), 'cmdline')) || '').split('\0');
    if (path.basename(args[0]) === HOME_ID) return true;
    for (var i = 1; i < args.length - 1; i++) if (args[i] === '-i' && args[i + 1] === HOME_ID) return true;
    return false;
  }

  function foreground(cb) {
    if (!lunaFn) return cb(false);
    lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (r) {
      cb(!!(r && r.appId === HOME_ID));
    });
  }

  return {
    id: spec.id,
    experimental: true,
    init: init,
    supported: supported,
    allowed: allowed,
    parts: parts,
    setPart: setPart,
    banner: banner,
    setBanner: setBanner,
    uploadBanner: uploadBanner,
    restore: restore,
    reapply: reapply,
    restartHome: restartHome,
    inputTiles: true,
    PARTS: PARTS,
    buildLayout: spec.buildLayout
  };
}

module.exports = {
  create: create,
  itemHeight: itemHeight,
  itemWidth: itemWidth
};
