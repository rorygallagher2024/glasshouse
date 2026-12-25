/*
 * lib/home-takeover.js - Glasshouse Home in LG's Home's place, under its id
 *
 * LG's Home app, com.webos.app.home, is what the TV opens for everything that
 * means Home: the Home button (surface-manager, mode hotKey), Back out of the
 * last app (sam's last_input_handler), waking from standby (bootManager) and
 * nothing left in front. A copy of Glasshouse Home's app with that id, bind
 * mounted over LG's app directory, is opened by all of them, with nothing to
 * correct afterwards. On a G3 (webOS 9.2.2) sam took the web app's manifest
 * under that id on a rescan (systemApp true), the Home button opened it 0.08 s
 * after the press and LG's Home never drew. Nothing on the TV calls LG's Home
 * as a luna service.
 *
 * sam reads an appinfo.json only when it scans, and tells a native app from
 * a web one by it. Switching while the old app runs leaves sam with the new
 * type and the old instance, which it can then neither close nor replace: a
 * native close sent to the web page answered "Message status unknown", and
 * the next launch hung with the screen black. So the files are changed and
 * sam rereads them first, and then the old instance is stopped: LG's process
 * killed, or the web page killed through WebAppMgr (closeByAppId leaves it in
 * the background). Where that instance was in front, sam's last_input_handler
 * opens Home again about a second later, as the new app.
 *
 * Mounted from the boot hook too (50-tvweb.sh), about 25 s into a cold start;
 * LG's Home has started by then, in the background, and is stopped the same
 * way. Until then the TV shows LG's Home for anything that opens it. Where the
 * owner chooses, LG's Home is given an empty layout to start with: it reads
 * /mnt/lg/cmn_data/manifest at its start, 5 s into boot, before anything of
 * Glasshouse's runs, and draws a black screen (a G3, webOS 9.2.2). That file
 * outlives Glasshouse: a TV where it no longer runs keeps a black LG Home until
 * the file is removed over SSH, so it is off unless chosen. The files there
 * before, LG's or the Home screen layout feature's (lib/homescreen-webos9.js),
 * are kept aside and put back, with LG's Home's checkpoints cleared so it
 * starts fresh and reads them, whenever LG's Home gets its place back or the
 * choice is undone.
 *
 * On webOS 11 a copy of the app also goes in LG's writable system-app folder
 * (startCopy), with a version above LG's. sam reads that folder when it
 * starts, before bootd opens Home 14 s into a cold start, and takes the copy
 * in place of LG's Home: the Glasshouse mark shows from then on, rather than
 * LG's Home until the boot hook, and LG's Home never starts (a G4, webOS
 * 11.2). sam then counts Home as no system app and refuses a block and
 * release of it, so while sam runs the copy nothing is mounted or reread.
 * sam goes on opening the copy's files until it next starts, so a copy no
 * longer wanted is not deleted but versioned below LG's Home, which sam then
 * starts again; the copy left over goes once sam no longer runs it.
 *
 * Some firmware refuses to open the copy: on a C6 (webOS 11.0.0, #2242) sam
 * ran it from the folder but every launch of Home stopped at prelaunch, with
 * "APP_LAUNCH_ERR ... handle_drm_status" ("Failed to identify a proper DRM
 * file") in the system log, so the Home key did nothing. That TV never
 * opened Home as it started, only at a press of Home, and its log rotates
 * within a minute, so the line is looked for both when take() finds sam
 * running the copy and, from then on, in each new line of the log, read every
 * 3 s (the file open before a rotation read to its end first). Where it is
 * found, the copy is retired, the webOS version is kept in refusedFile so no
 * copy is put there again on it, and onCopyRefused() is called, for the
 * caller to take() again: Glasshouse Home is then mounted over LG's app as on
 * webOS 10, which sam took within the same start on that C6. Where sam still
 * refuses the reread, the mount takes from the next start, which opens LG's
 * Home as before.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('./children').execFile;
var mkdirp = require('./util').mkdirp;
var toBuffer = require('./util').toBuffer;
var allocBuffer = require('./util').allocBuffer;
var say = require('./say');
var appsize = require('./appsize');
var msg = say.msg;
var clock = require('./clock');

var LG_HOME = 'com.webos.app.home';
var APP_DIR = '/usr/palm/applications/' + LG_HOME;
var LG_HOME_EXE = '/usr/bin/' + LG_HOME;
// Marks the empty layout; lib/homescreen-webos9.js leaves a file with it alone.
var BLANK_MARK = '<!-- glasshouse-home-starting -->';
var LAYOUT_FILES = ['home_layoutShelfView.xml', 'home_layout.xml'];
var BLANK_LAYOUT = '<?xml version="1.0" encoding="utf-8"?>\n' + BLANK_MARK + '\n' +
  '<home version="2.0">\n    <layout type="ShelfView" bgColor="#000000">\n        <firstPage>\n' +
  '        </firstPage>\n    </layout>\n</home>\n';

var lunaFn = null;
var samrescan = null;
var stageDir = '/var/lib/tvweb/home-takeover';
var sourceDir = path.join(__dirname, '..', 'assets', 'home-app');
// The dashboard's port, filled into the page when it is staged.
var serverPort = 8080;
var PORT_LINE = /(var PORT = )\d+(;\s*\/\/ tvweb:port)/;
var SLOW_LINE = /(var SLOW_TEXT = ).*(;\s*\/\/ tvweb:slow)/;
var appDir = APP_DIR;
// LG's writable system-app folder: sam takes an app there over a built-in one.
var sysAppDir = '/media/system/apps/usr/palm/applications/' + LG_HOME;
// In the copy there, so one of LG's in the same place is never taken for it.
var COPY_MARK = '.glasshouse-home';
// Above any version of LG's Home, which sam would otherwise keep (2.0.0 on a G4, webOS 11.2).
var COPY_VERSION = '99.0.0';
// Below it: sam starts LG's Home again, and the copy stays for the start under way.
var RETIRED_VERSION = '0.0.1';
var groupFile = '/etc/group';
var startCopyWanted = function () { return false; };
// The webOS version that refused the copy, and the log that says so.
var refusedFile = '/var/lib/tvweb/home-start-copy-refused';
var systemLog = '/var/log/messages';
var osVersion = function () { return ''; };
var onCopyRefused = function () {};
var REFUSAL_POLL_MS = 3000;
var refusalWatch = null;
var DRM_REFUSAL = /APP_LAUNCH_ERR[^\n]*"app_id":\s*"com\.webos\.app\.home"[^\n]*handle_drm_status/;
var procDir = '/proc';
var layoutDir = '/mnt/lg/cmn_data/manifest';
var keptDir = '/var/lib/tvweb/home-takeover-lg-layout';
var checkpointDirs = ['/tmp/checkpoint', '/mnt/lg/cmn_data/checkpoint'];
var execFn = execFile;
var killFn = function (pid) { process.kill(pid, 'SIGTERM'); };
var blankWanted = function () { return false; };
var blockFirst = function () { return false; };
// Whether sam may be restarted when it takes neither the nudge nor a block and release.
var restartAllowed = function () { return false; };

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  samrescan = opts.samrescan || null;
  if (opts.stageDir) stageDir = opts.stageDir;
  if (opts.sourceDir) sourceDir = opts.sourceDir;
  serverPort = opts.port ? Number(opts.port) : 8080;
  if (opts.appDir) appDir = opts.appDir;
  if (opts.procDir) procDir = opts.procDir;
  if (opts.layoutDir) layoutDir = opts.layoutDir;
  if (opts.keptDir) keptDir = opts.keptDir;
  if (opts.checkpointDirs) checkpointDirs = opts.checkpointDirs;
  if (opts.exec) execFn = opts.exec;
  if (opts.kill) killFn = opts.kill;
  if (opts.blankAtStart) blankWanted = opts.blankAtStart;
  if (opts.blockFirst) blockFirst = opts.blockFirst;
  if (opts.restartAllowed) restartAllowed = opts.restartAllowed;
  if (opts.sysAppDir) sysAppDir = opts.sysAppDir;
  if (opts.groupFile) groupFile = opts.groupFile;
  if (opts.startCopy) startCopyWanted = opts.startCopy;
  if (opts.refusedFile) refusedFile = opts.refusedFile;
  if (opts.systemLog) systemLog = opts.systemLog;
  if (opts.osVersion) osVersion = opts.osVersion;
  if (opts.onCopyRefused) onCopyRefused = opts.onCopyRefused;
  if (opts.refusalPollMs) REFUSAL_POLL_MS = opts.refusalPollMs;
}

function luna(uri, payload, cb) {
  if (!lunaFn) return cb(null);
  lunaFn(uri, payload, function (r) { cb(r || null); });
}

/*
 * The manifest sam reads for LG's Home while it is mounted. LG's own keeps
 * visible false, so neither LG's app list nor Glasshouse Home's lists it.
 * appCategory home as LG's has it: on webOS 10 the Home key opens the default
 * app of that category, and without it sam has none and the key does nothing
 * (a G5, webOS 10.3.1).
 */
function manifest() {
  return {
    id: LG_HOME,
    version: '1.0.0',
    vendor: 'tvweb',
    type: 'web',
    main: 'index.html',
    title: 'Home',
    icon: 'assets/icon80.png',
    largeIcon: 'assets/icon130.png',
    iconColor: '#000000',
    bgColor: '#000000',
    resolution: appsize.size(),
    visible: false,
    disableBackHistoryAPI: true,
    appCategory: ['home']
  };
}

function copyFile(from, to, transform) {
  var data = fs.readFileSync(from);
  if (transform) data = toBuffer(transform(data.toString('utf8')), 'utf8');
  var had = null;
  try { had = fs.readFileSync(to); } catch (e) {}
  if (had && had.toString('base64') === data.toString('base64')) return false;
  fs.writeFileSync(to, data);
  return true;
}

/*
 * The app's files as this release has them. Written in place: while mounted,
 * the next page load reads them, so a new release needs no remount.
 */
function stage() {
  try {
    mkdirp(path.join(stageDir, 'assets'));
    // The page cannot read config.json, so it carries the port the server is on,
    // and the line it shows while the server is silent, in the TV's menu language.
    // Started by sam from the copy (startCopy), the page stays Home until the TV restarts.
    var slow = say.forLocale(startCopyWanted()
      ? msg('srv.home.notAnsweringRestart', 'Glasshouse is not answering yet. If it stays silent, restart the TV.')
      : msg('srv.home.notAnswering', 'Glasshouse is not answering yet. LG\u2019s Home comes back if it stays silent.'), clock.qtLocale());
    var changed = copyFile(path.join(sourceDir, 'index.html'), path.join(stageDir, 'index.html'), function (html) {
      return html.replace(PORT_LINE, '$1' + serverPort + '$2').replace(SLOW_LINE, function (line, head, tail) {
        return head + JSON.stringify(slow).replace(/</g, '\\u003c') + tail;
      });
    });
    fs.readdirSync(path.join(sourceDir, 'assets')).forEach(function (f) {
      if (copyFile(path.join(sourceDir, 'assets', f), path.join(stageDir, 'assets', f))) changed = true;
    });
    var json = JSON.stringify(manifest(), null, 2) + '\n';
    var file = path.join(stageDir, 'appinfo.json');
    var had = '';
    try { had = fs.readFileSync(file, 'utf8'); } catch (e) {}
    if (had !== json) {
      fs.writeFileSync(file, json);
      changed = true;
    }
    return { ok: true, changed: changed };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; }
}

function blankInPlace() {
  return LAYOUT_FILES.some(function (f) {
    var t = readText(path.join(layoutDir, f));
    return t !== null && t.indexOf(BLANK_MARK) !== -1;
  });
}

/*
 * The empty layout in place, what was there kept aside first: a file each, or
 * a .none marker where there was none. Kept once, so a second take does not
 * keep the empty layout as LG's.
 */
function blankLayout() {
  try {
    if (!blankInPlace()) {
      mkdirp(keptDir);
      LAYOUT_FILES.forEach(function (f) {
        // A previous partial restore still owns this backup.
        if (fs.existsSync(path.join(keptDir, f)) || fs.existsSync(path.join(keptDir, f + '.none'))) return;
        var t = null;
        try { t = fs.readFileSync(path.join(layoutDir, f), 'utf8'); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
        if (t === null) fs.writeFileSync(path.join(keptDir, f + '.none'), '');
        else fs.writeFileSync(path.join(keptDir, f), t);
      });
    }
    mkdirp(layoutDir);
    LAYOUT_FILES.forEach(function (f) { fs.writeFileSync(path.join(layoutDir, f), BLANK_LAYOUT); });
    return true;
  } catch (e) {
    console.error('home: could not give LG\'s Home its starting layout: ' + e.message);
    return false;
  }
}

/*
 * LG's layout back, and its checkpoints gone: the copy made when it started at
 * boot holds the empty layout, and a restore from it would show that again.
 */
function restoreLayout() {
  if (!blankInPlace() && !fs.existsSync(keptDir)) return { ok: true };
  try {
    LAYOUT_FILES.forEach(function (f) {
      var target = path.join(layoutDir, f);
      var kept = path.join(keptDir, f);
      if (fs.existsSync(kept)) fs.writeFileSync(target, fs.readFileSync(kept));
      else if (fs.existsSync(kept + '.none')) {
        try { fs.unlinkSync(target); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      } else if ((readText(target) || '').indexOf(BLANK_MARK) !== -1) {
        throw new Error('no saved layout for ' + f);
      }
    });
    try { fs.rmdirSync(layoutDir); } catch (e) {} // only goes if empty
  } catch (e) {
    return { ok: false, error: msg('srv.home.layoutNotBack', 'LG\'s Home layout could not be put back: {error}', { error: e.message }) };
  }
  LAYOUT_FILES.forEach(function (f) {
    try { fs.unlinkSync(path.join(keptDir, f)); } catch (e) {}
    try { fs.unlinkSync(path.join(keptDir, f + '.none')); } catch (e) {}
  });
  try { fs.rmdirSync(keptDir); } catch (e) {}
  clearCheckpoints();
  return { ok: true };
}

/*
 * The layout LG's Home starts on while Glasshouse Home has its place: the
 * empty one where it is chosen, LG's own otherwise. LG's Home is not running
 * then, so either can be written under it. { ok, error, blank }.
 */
function startLayout() {
  if (!blankWanted()) {
    var r = restoreLayout();
    r.blank = false;
    return r;
  }
  if (blankLayout()) return { ok: true, blank: true };
  return { ok: false, blank: true, error: 'could not prepare LG\'s Home\'s starting layout' };
}

/*
 * Taking the place fails only where the empty layout was wanted and could not
 * be written. LG's that could not be put back stays kept aside, and is tried
 * again whenever LG's Home gets its place back.
 */
function layoutForTake() {
  var r = startLayout();
  if (!r.ok && !r.blank) {
    console.error('home: ' + r.error);
    return { ok: true };
  }
  return r;
}

// The empty layout, or LG's kept aside from it, is still on the TV.
function blankKept() {
  return blankInPlace() || fs.existsSync(keptDir);
}

function rmrf(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); });
    try { fs.rmdirSync(p); } catch (e) {}
  } else {
    try { fs.unlinkSync(p); } catch (e) {}
  }
}

/* ------------------------------------------------- the copy sam starts with */

// A copy of ours there, in use or retired.
function ownCopy() {
  try { return fs.statSync(path.join(sysAppDir, COPY_MARK)).isFile(); } catch (e) { return false; }
}

function copyVersion() {
  try { return String(JSON.parse(readText(path.join(sysAppDir, 'appinfo.json'))).version || ''); } catch (e) { return ''; }
}

// A copy sam takes over LG's Home at its next start.
function hasStartCopy() { return ownCopy() && copyVersion() === COPY_VERSION; }

// Whether this webOS version has refused to open the copy (#2242).
function copyRefused() {
  var v = String(osVersion() || '');
  return !!v && (readText(refusedFile) || '').trim() === v;
}

// Whether this start's system log has sam refusing to open Home (the last 1 MB).
function refusalLogged() {
  var text = '';
  try {
    var fd = fs.openSync(systemLog, 'r');
    try {
      var size = fs.fstatSync(fd).size, len = Math.min(size, 1024 * 1024);
      var buf = allocBuffer(len);
      fs.readSync(fd, buf, 0, len, size - len);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (e) { return false; }
  return DRM_REFUSAL.test(text);
}

// The copy given up on this webOS version: retired, and not put there again.
function refuseCopy() {
  console.error('home: the TV would not open Glasshouse Home from where sam starts it (handle_drm_status), so it is mounted over LG\'s Home instead, as it is before webOS 11');
  try { fs.writeFileSync(refusedFile, String(osVersion() || '') + '\n'); } catch (e) {}
  retireStartCopy();
}

/*
 * The system log followed while sam runs the copy, from its end: what was
 * there already, refusalLogged() has read. A rotation is noticed by the path
 * naming another file; the one open is read to its end, then the new one from
 * its start. A line split between two reads is kept until it is whole.
 */
function openLog(atEnd) {
  var w = refusalWatch;
  try {
    var fd = fs.openSync(systemLog, 'r');
    var st = fs.fstatSync(fd);
    w.fd = fd;
    w.ino = st.ino;
    w.pos = atEnd ? st.size : 0;
  } catch (e) {
    w.fd = null;
    w.ino = null;
  }
}

function readNew() {
  var w = refusalWatch, out = '';
  if (w.fd === null) return out;
  var size = fs.fstatSync(w.fd).size;
  if (size < w.pos) w.pos = 0;
  while (w.pos < size) {
    var len = Math.min(size - w.pos, 256 * 1024);
    var buf = allocBuffer(len);
    var n = fs.readSync(w.fd, buf, 0, len, w.pos);
    if (n <= 0) break;
    w.pos += n;
    out += buf.toString('utf8', 0, n);
  }
  return out;
}

function pollRefusal() {
  var w = refusalWatch;
  if (!w) return;
  var text = '';
  try {
    text = readNew();
    var ino = null;
    try { ino = fs.statSync(systemLog).ino; } catch (e) {}
    if (ino !== w.ino) {
      if (w.fd !== null) { try { fs.closeSync(w.fd); } catch (e) {} }
      w.fd = null;
      if (ino !== null) {
        openLog(false);
        text += readNew();
      }
    }
  } catch (e) {}
  var lines = w.carry + text;
  if (DRM_REFUSAL.test(lines)) {
    stopRefusalWatch();
    refuseCopy();
    onCopyRefused();
    return;
  }
  var nl = lines.lastIndexOf('\n');
  w.carry = (nl === -1 ? lines : lines.slice(nl + 1)).slice(-4096);
}

function startRefusalWatch() {
  if (refusalWatch || copyRefused()) return;
  refusalWatch = { fd: null, ino: null, pos: 0, carry: '', timer: null };
  openLog(true);
  var timer = setInterval(pollRefusal, REFUSAL_POLL_MS);
  if (timer && timer.unref) timer.unref();
  refusalWatch.timer = timer;
}

function stopRefusalWatch() {
  var w = refusalWatch;
  if (!w) return;
  refusalWatch = null;
  clearInterval(w.timer);
  if (w.fd !== null) { try { fs.closeSync(w.fd); } catch (e) {} }
}

// The jailer group the TV's web apps run under, or null where there is none.
function jailerGid() {
  var m = /^jailer:[^:]*:(\d+):/m.exec(readText(groupFile) || '');
  return m ? Number(m[1]) : null;
}

function copyTree(from, to, gid) {
  mkdirp(to);
  if (gid !== null) fs.chownSync(to, 0, gid);
  fs.readdirSync(from).forEach(function (f) {
    var src = path.join(from, f), dst = path.join(to, f);
    if (fs.statSync(src).isDirectory()) return copyTree(src, dst, gid);
    copyFile(src, dst);
    if (gid !== null) fs.chownSync(dst, 0, gid);
  });
}

/*
 * The staged app as the copy sam starts with, or that copy brought up to date.
 * Left alone where LG has put an update of its Home in the folder, and where
 * there is no such folder. { ok, placed, error }.
 */
function placeStartCopy() {
  // Not wanted, or no longer: one left from before is retired.
  if (!startCopyWanted()) { retireStartCopy(); return { ok: true, placed: false }; }
  if (copyRefused()) { retireStartCopy(); return { ok: true, placed: false, refused: true }; }
  var parent = path.dirname(sysAppDir);
  try {
    if (!fs.statSync(parent).isDirectory()) return { ok: true, placed: false };
  } catch (e) { return { ok: true, placed: false }; }
  var ours = ownCopy(), active = hasStartCopy();
  if (!ours && fs.existsSync(sysAppDir)) {
    console.log('home: LG has an update of its Home in ' + parent + ', so Glasshouse Home is not put there');
    return { ok: true, placed: false };
  }
  try {
    var gid = jailerGid();
    copyTree(stageDir, sysAppDir, gid);
    var info = manifest();
    info.version = COPY_VERSION;
    var json = JSON.stringify(info, null, 2) + '\n';
    var file = path.join(sysAppDir, 'appinfo.json');
    if (readText(file) !== json) fs.writeFileSync(file, json);
    var mark = path.join(sysAppDir, COPY_MARK);
    if (!ours) fs.writeFileSync(mark, '');
    if (gid !== null) {
      fs.chownSync(file, 0, gid);
      fs.chownSync(mark, 0, gid);
    }
    if (!active) console.log('home: Glasshouse Home put where sam starts it, from the next start');
    return { ok: true, placed: true };
  } catch (e) {
    // Never one half written: sam would start it.
    if (!ours) rmrf(sysAppDir);
    else retireStartCopy();
    return { ok: false, error: e.message };
  }
}

/*
 * The copy versioned below LG's Home, so sam starts LG's again at its next
 * start; true where it was in use. Its files stay, as sam may run them now.
 */
function retireStartCopy() {
  if (!hasStartCopy()) return false;
  var file = path.join(sysAppDir, 'appinfo.json');
  try {
    var info = JSON.parse(readText(file));
    info.version = RETIRED_VERSION;
    fs.writeFileSync(file, JSON.stringify(info, null, 2) + '\n');
  } catch (e) {
    // Unreadable or unwritable: gone is the other way sam starts LG's Home.
    rmrf(sysAppDir);
  }
  console.log('home: LG\'s Home is back in its place from the next start');
  return true;
}

// Whether sam started with a copy of ours: Home is ours, from the system-app folder.
function samRunsCopy(cb) {
  if (!ownCopy()) return cb(false);
  luna('com.webos.applicationManager/getAppInfo', { id: LG_HOME }, function (r) {
    var info = r && r.appInfo;
    cb(!!info && info.type === 'web' && String(info.folderPath || '') === sysAppDir);
  });
}

// A retired copy deleted, once sam runs something else; runs: what samRunsCopy said.
function clearRetiredCopy(runs) {
  if (runs || !ownCopy() || hasStartCopy()) return;
  rmrf(sysAppDir);
}

// Glasshouse Home off: no copy for sam's next start, and none left once sam runs LG's Home.
function dropStartCopy(cb) {
  samRunsCopy(function (runs) {
    retireStartCopy();
    clearRetiredCopy(runs);
    cb();
  });
}

function clearCheckpoints() {
  checkpointDirs.forEach(function (d) {
    rmrf(path.join(d, LG_HOME));
    rmrf(path.join(d, 'hash_check_' + LG_HOME));
  });
}

// Mounted when LG's app directory is the staged one.
function mounted() {
  try {
    var a = fs.statSync(appDir);
    var b = fs.statSync(stageDir);
    return a.dev === b.dev && a.ino === b.ino;
  } catch (e) {
    return false;
  }
}

// The type sam has for LG's Home: 'web' while it runs Glasshouse Home's.
function samType(cb) {
  luna('com.webos.applicationManager/getAppInfo', { id: LG_HOME }, function (r) {
    cb(r && r.appInfo && r.appInfo.type ? String(r.appInfo.type) : null);
  });
}

// Whether sam has this release's manifest, appCategory included.
function samHasManifest(cb) {
  luna('com.webos.applicationManager/getAppInfo', { id: LG_HOME }, function (r) {
    var info = r && r.appInfo;
    cb(!!info && info.type === 'web' &&
       JSON.stringify(info.appCategory || null) === JSON.stringify(manifest().appCategory));
  });
}

/*
 * sam reads the directory again and reports the type wanted. webOS 10 and 11
 * ignore the nudge, which costs its 8 s of polls before the block and release
 * there, so they go to the block and release first. Where neither works,
 * take() fails clean and restores LG's Home, except where restartAllowed()
 * says sam may be restarted: webOS 7, where an A2 (7.3.0) took Glasshouse Home
 * only that way, and lost it when 0.145.0 stopped restarting sam (#1412).
 */
function reread(wantWeb, cb, check) {
  if (!samrescan) return cb(false);
  check = check || function (done) {
    samType(function (type) { done(type !== null && (type === 'web') === wantWeb); });
  };
  var first = blockFirst() ? 'rereadApp' : 'refresh';
  var then = first === 'refresh' ? 'rereadApp' : 'refresh';
  function call(name, next) {
    if (name === 'refresh') samrescan.refresh(check, next);
    else samrescan.rereadApp(LG_HOME, check, next);
  }
  call(first, function (ok) {
    if (ok) return cb(true);
    call(then, function (ok2) {
      if (ok2 || !restartAllowed() || !samrescan.restart) return cb(ok2);
      console.log('home: sam took neither the nudge nor a block and release; restarting it (webOS 7)');
      samrescan.restart(check, cb);
    });
  });
}

/*
 * LG's Home: its own executable on webOS 9, and on webOS 10 and 11 the Flutter
 * runner given its id, "/usr/bin/flutter-client -i com.webos.app.home" on a C2
 * (webOS 10.3.1), as other Flutter apps run too (#612).
 */
function isLgHome(argv) {
  if (argv[0] === LG_HOME_EXE) return true;
  if (path.basename(argv[0] || '') !== 'flutter-client') return false;
  var i = argv.indexOf('-i');
  return i !== -1 && argv[i + 1] === LG_HOME;
}

function lgHomePids() {
  var pids = [];
  try {
    fs.readdirSync(procDir).forEach(function (d) {
      if (!/^\d+$/.test(d)) return;
      try {
        var argv = fs.readFileSync(path.join(procDir, d, 'cmdline'), 'utf8').split('\0');
        if (isLgHome(argv)) pids.push(Number(d));
      } catch (e) {}
    });
  } catch (e) {}
  return pids;
}

function stopLgHome() {
  var pids = lgHomePids();
  pids.forEach(function (pid) {
    try { killFn(pid); } catch (e) {}
  });
  return pids.length;
}

/*
 * Glasshouse Home in LG's Home's place. cb({ ok }); where sam does not take
 * it, LG's files are put back under sam, so the two agree.
 */
function take(cb) {
  var st = stage();
  if (!st.ok) return giveBack('could not stage the app: ' + st.error);
  function placed(r) {
    var copy = placeStartCopy();
    if (!copy.ok) console.error('home: could not put Glasshouse Home where sam starts it: ' + copy.error);
    cb(r);
  }
  function settle() {
    reread(true, function (ok) {
      if (ok) {
        var layout = layoutForTake();
        if (!layout.ok) return giveBack(layout.error);
        var stopped = stopLgHome();
        return placed({ ok: true, stoppedLg: stopped > 0 });
      }
      giveBack(msg('srv.home.samRefused', 'sam did not take Glasshouse Home as Home'));
    }, samHasManifest);
  }
  function giveBack(error) {
    release(function (r) { cb({ ok: false, error: r.ok ? error : error + '; ' + r.error }); });
  }
  // sam started with the copy: it is the Home already, and would refuse the reread.
  samRunsCopy(function (runs) {
    clearRetiredCopy(runs);
    if (runs && !copyRefused() && refusalLogged()) refuseCopy();
    // Refused now or earlier in this start: sam still runs the copy, until the reread.
    if (!runs || copyRefused()) {
      stopRefusalWatch();
      return mountAndSettle();
    }
    var layout = layoutForTake();
    if (!layout.ok) return giveBack(layout.error);
    stopLgHome();
    startRefusalWatch();
    placed({ ok: true, already: true, startCopy: true });
  });
  function mountAndSettle() {
  if (mounted()) {
    // The files can be current while sam still has an earlier manifest,
    // after a restart between staging and rereading, or a failed reread.
    return samHasManifest(function (ok) {
      if (!ok) return settle();
      var layout = layoutForTake();
      if (!layout.ok) return giveBack(layout.error);
      stopLgHome();
      placed({ ok: true, already: true });
    });
  }
  execFn('/bin/mount', ['--bind', stageDir, appDir], { timeout: 4000 }, function (err) {
    if (err || !mounted()) return giveBack('the mount did not take');
    settle();
  });
  }
}

function unmount(cb) {
  if (!mounted()) return cb();
  execFn('/bin/umount', [appDir], { timeout: 4000 }, function (err) {
    if (!err && !mounted()) return cb();
    execFn('/bin/umount', ['-l', appDir], { timeout: 4000 }, function () { cb(); });
  });
}

/*
 * LG's Home back in its own place. Glasshouse Home's page is closed last,
 * once sam has LG's manifest: where it was in front, the TV opens LG's Home.
 */
function release(cb) {
  stopRefusalWatch();
  var restored = restoreLayout();
  if (!restored.ok) return cb(restored);
  samRunsCopy(function (runsCopy) {
  retireStartCopy();
  clearRetiredCopy(runsCopy);
  unmount(function () {
    if (mounted()) return cb({ ok: false, error: msg('srv.home.mountHeld', 'LG\'s Home could not be put back: the mount is held') });
    // sam keeps the copy it started with, as no system app, until it next starts.
    if (runsCopy) return cb({ ok: true, afterRestart: true });
    samType(function (type) {
      function closePage() {
        luna('com.palm.webappmanager/killApp', { appId: LG_HOME }, function () { cb({ ok: true }); });
      }
      if (type !== 'web') return closePage();
      reread(false, function (ok) {
        if (!ok) return cb({ ok: false, error: msg('srv.home.samNoBack', 'sam did not take LG\'s Home back') });
        closePage();
      });
    });
  });
  });
}

// Called by tvwebctl --release (stop or watchdog crash-loop): also retires
// a webOS 11 start copy even when nothing is bind-mounted.
function releaseIfActive(cb) {
  if (!mounted() && !ownCopy()) return cb(restoreLayout());
  release(cb);
}

module.exports = {
  LG_HOME: LG_HOME,
  init: init,
  stage: stage,
  mounted: mounted,
  samType: samType,
  restartedSam: function () { return false; },
  take: take,
  release: release,
  releaseIfActive: releaseIfActive,
  hasStartCopy: hasStartCopy,
  placeStartCopy: placeStartCopy,
  retireStartCopy: retireStartCopy,
  dropStartCopy: dropStartCopy,
  runsStartCopy: samRunsCopy,
  startCopyRefused: copyRefused,
  stopRefusalWatch: stopRefusalWatch,
  stopLgHome: stopLgHome,
  startLayout: startLayout,
  blankKept: blankKept,
  BLANK_MARK: BLANK_MARK
};

/*
 * tvwebctl, with the server stopped or not coming back: LG's Home back in its
 * place, while home.json keeps Glasshouse Home switched on for the server's
 * next start to take the place again.
 */
if (require.main === module && process.argv[2] === '--release') {
  var lunaTransport = require('./luna');
  var rescan = require('./samrescan');
  var remoteKeys = require('./remotekeys');
  var releaseStateDir = path.join(__dirname, '..');
  rescan.init({ luna: lunaTransport.call });
  remoteKeys.init({ luna: lunaTransport.call, stateDir: releaseStateDir });
  init({ luna: lunaTransport.call, samrescan: rescan, stageDir: path.join(releaseStateDir, 'home-takeover') });
  remoteKeys.setStarting('', function (keys) {
    function finish(r) {
      // Only a notice left on the Home key; LG's Home is back all the same (#1498).
      if (!keys || !keys.ok) console.log('home: the Home key\'s starting notice could not be cleared');
      console.log(r.ok ? 'home: LG\'s Home is in its place' : 'home: ' + r.error);
      process.exit(r.ok ? 0 : 1);
    }
    releaseIfActive(finish);
  });
}
