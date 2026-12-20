/*
 * lib/samrescan.js - make sam read its apps again without restarting it (#366)
 *
 * Hiding a Home tile and replacing the screen saver both bind-mount an
 * appinfo.json, which sam reads only when it scans. Restarting sam was the
 * only way found to make it scan, and that restart is the one thing every
 * black-picture report in #366 has in common.
 *
 * sam also scans when configd's profile.blockedAppList changes: LG uses it to
 * block apps by region, and sam watches it. Adding an id no app has and then
 * putting the list back exactly as it was blocks nothing, and sam rereads every
 * appinfo.json, overlays included, within seconds and without restarting: on a
 * C2 on webOS 9.2 a visible:false overlay took effect and sam kept its pid.
 * configd saves any setConfigs as a user-defined value that outlives reboots,
 * and has no call to drop one, so the list stays at LG's value as of the
 * nudge: should LG's own list change later, with a firmware update or a new
 * country, the saved copy still wins.
 *
 * webOS 4 has no such setting (a B8 reports it missing), and there callers
 * restart sam as before. They also do if sam has not caught up in time.
 * webOS 5 (a CX on 5.5.0-19) and webOS 6 (a C1 on 6.5.3) have neither the
 * setting nor the block and release, so restart() is the only way to make
 * sam read an appinfo.json again there; Glasshouse Home switches itself on
 * and off with it.
 *
 * On webOS 7 (a 65UQ801C0SB on 7.6.0) sam watches the list as well, its
 * binary naming profile.blockedAppList, but configd holds no value until one
 * is written. sam then blocks the list LG's server sent for the country, kept
 * in blockedAppList/<country>.json, so a nudge starts from that file: sam
 * rescanned within the second, kept its pid, and its app list was unchanged
 * after the list went back. Only where sam has no blockSystemApp, as there:
 * webOS 10 and 11 ignore the list and are reread app by app instead.
 *
 * sam ignores that list on webOS 10 (a C2 on 10.3.1 kept a blocked app on
 * Home), so there rereadApp() asks sam for one app instead:
 * applicationManager/blockSystemApp followed by releaseBlockSystemApp makes
 * sam drop and reread that app's appinfo.json, overlay included. The block is
 * written to /var/preferences/com.webos.applicationManager/
 * blockedSystemAppList/<country>.json and the release takes it out again; on
 * a C5 on 10.3.1 the file was byte-identical afterwards, a Flutter manifest
 * replaced by a QML one was reported within the second and sam kept its pid.
 * The two calls stay together, and the release is tried again if it fails,
 * since an app left blocked cannot launch. A running instance is not stopped:
 * the caller relaunches it.
 *
 * webOS 11 refuses the block with "invalid parameters" unless it also has
 * forceBlockSystemApp, which its schema requires (a G3 on 11.2.0, #768); with
 * false it blocks and releases as on webOS 10. It goes only where the TV's own
 * schema names it, since older firmware has not been tried with it.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var execFile = require('child_process').execFile;
var BLOCK_SCHEMA = '/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema';
var SAM_BIN = '/usr/sbin/sam';
var COUNTRY_LISTS = '/var/preferences/com.webos.applicationManager/blockedAppList';
var KEY = 'profile.blockedAppList';
// Not an app: blocking it blocks nothing.
var NUDGE_ID = 'io.github.rorygallagher2024.lg-webos-dashboard.rescan';
var NUDGE_MS = 1500;
var CHECK_POLL_MS = 500;
var CHECK_POLLS = 16;
var portStatusDir = '/proc/lg/hdmi20';
var realtekStatusDir = '/proc/lgtv-driver/hdmi_status';
var HDMI_BASE_MAP = { 1: 3, 2: 2, 3: 1, 4: 0 };

var lunaFn = null;
var execFn = execFile;
var supported = null;
var blockSchema = BLOCK_SCHEMA;
var samBin = SAM_BIN;
var countryLists = COUNTRY_LISTS;
var samReadsKey = null;   // whether sam's binary names KEY, read once
var forceParam = null;   // whether the block needs forceBlockSystemApp, read once
var running = false;
var waiting = [];

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  execFn = opts.exec || execFile;
  supported = null;
  releaseKnown = null;
  forceParam = null;
  if (opts.blockSchema) blockSchema = opts.blockSchema;
  if (opts.samBin) samBin = opts.samBin;
  if (opts.countryLists) countryLists = opts.countryLists;
  samReadsKey = null;
  if (opts.nudgeMs !== undefined) NUDGE_MS = opts.nudgeMs;
  if (opts.pollMs !== undefined) CHECK_POLL_MS = opts.pollMs;
  if (opts.portStatusDir) portStatusDir = opts.portStatusDir;
  if (opts.realtekStatusDir) realtekStatusDir = opts.realtekStatusDir;
}

function readList(cb) {
  lunaFn('com.webos.service.config/getConfigs', { configNames: [KEY] }, function (r) {
    var list = r && r.configs && r.configs[KEY];
    if (Array.isArray(list)) return cb(list);
    if (r && r.returnValue) return cb(countryList());
    cb(null);
  });
}

/*
 * The list sam blocks while configd has none: the country's, where sam reads
 * the key, has no blockSystemApp, and exactly one country's list is kept.
 * null otherwise.
 */
function countryList() {
  try {
    if (fs.existsSync(blockSchema)) return null;
    if (samReadsKey === null) samReadsKey = fs.readFileSync(samBin).toString('binary').indexOf(KEY) !== -1;
    if (!samReadsKey) return null;
    var files = fs.readdirSync(countryLists).filter(function (f) { return /\.json$/.test(f); });
    if (files.length !== 1) return null;
    var list = JSON.parse(fs.readFileSync(countryLists + '/' + files[0], 'utf8')).blocked_applist;
    if (!Array.isArray(list)) return null;
    for (var i = 0; i < list.length; i++) if (typeof list[i] !== 'string') return null;
    return list;
  } catch (e) {
    return null;
  }
}

function writeList(list, cb) {
  var configs = {};
  configs[KEY] = list;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    cb(!!(r && r.returnValue));
  });
}

/*
 * One nudge at a time: a second one reading the list mid-nudge would take the
 * nudge id for LG's own and put it back.
 */
function nudge(cb) {
  waiting.push(cb);
  if (running) return;
  running = true;
  (function run() {
    var batch = waiting.splice(0, waiting.length);
    nudgeOnce(function (ok) {
      batch.forEach(function (f) { f(ok); });
      if (waiting.length) return run();
      running = false;
    });
  })();
}

function nudgeOnce(cb) {
  if (!lunaFn || supported === false) return cb(false);
  readList(function (list) {
    if (!list) {
      supported = false;
      console.log('samrescan: no ' + KEY + ' on this TV, so sam cannot be nudged');
      return cb(false);
    }
    supported = true;
    // A run cut short could have left the id in; LG's list is the rest.
    var lg = list.filter(function (id) { return id !== NUDGE_ID; });
    writeList(lg.concat([NUDGE_ID]), function (ok) {
      if (!ok) return cb(false);
      setTimeout(function () { restore(lg, 3, cb); }, NUDGE_MS);
    });
  });
}

function restore(lg, tries, cb) {
  writeList(lg, function (ok) {
    if (ok) return cb(true);
    if (tries <= 1) {
      console.error('samrescan: could not put ' + KEY + ' back; it clears at the next reboot');
      return cb(false);
    }
    setTimeout(function () { restore(lg, tries - 1, cb); }, 1000);
  });
}

/*
 * cb(true) where the TV has the setting a nudge uses, cb(false) where it has
 * not, cb(null) where that is not known. Read once; a nudge also records it.
 */
function canNudge(cb) {
  if (supported !== null || !lunaFn) return cb(supported);
  readList(function (list) {
    if (supported === null) supported = !!list;
    cb(supported);
  });
}

/*
 * Nudges sam, then waits until check(done) says the change has taken, for up
 * to CHECK_POLLS polls. cb(true) once it has; cb(false) where the TV cannot be
 * nudged or sam did not catch up, so the caller restarts sam instead.
 */
function refresh(check, cb) {
  nudge(function (ok) {
    if (!ok) return cb(false);
    waitFor(check, 'the nudge', cb);
  });
}

// cb(true) once check(done) says the change has taken, cb(false) after
// CHECK_POLLS polls without it. No check: cb(true) at once.
function waitFor(check, what, cb) {
  if (!check) return cb(true);
  var polls = 0;
  (function poll() {
    polls++;
    check(function (done) {
      if (done) return cb(true);
      if (polls >= CHECK_POLLS) {
        console.log('samrescan: sam had not caught up after ' + what);
        return cb(false);
      }
      setTimeout(poll, CHECK_POLL_MS);
    });
  })();
}

function needsForce() {
  if (forceParam === null) {
    try { forceParam = fs.readFileSync(blockSchema, 'utf8').indexOf('"forceBlockSystemApp"') !== -1; }
    catch (e) { forceParam = false; }
  }
  return forceParam;
}

// The block, and only the block, carries forceBlockSystemApp where the TV
// asks for it. A refusal is logged as sam gave it.
function samCall(method, appId, cb) {
  var payload = { id: appId };
  if (method === 'blockSystemApp' && needsForce()) payload.forceBlockSystemApp = false;
  lunaFn('com.webos.applicationManager/' + method, payload, function (r) {
    var ok = !!(r && r.returnValue);
    if (!ok && r && (r.errorText || r.errorCode !== undefined)) {
      console.log('samrescan: ' + method + ' for ' + appId + ' refused: ' + (r.errorText || '') +
                  (r.errorCode !== undefined ? ' (' + r.errorCode + ')' : ''));
    }
    cb(ok);
  });
}

function release(appId, tries, cb, quiet) {
  samCall('releaseBlockSystemApp', appId, function (ok) {
    if (ok) return cb(true);
    if (quiet) return cb(false);
    if (tries <= 1) {
      console.error('samrescan: could not release ' + appId + '; it stays blocked in '
                    + '/var/preferences/com.webos.applicationManager/blockedSystemAppList until released');
      return cb(false);
    }
    setTimeout(function () { release(appId, tries - 1, cb); }, 1000);
  });
}

/*
 * Whether sam has releaseBlockSystemApp, asked once with a release of the app
 * about to be blocked, which changes nothing where it is not blocked. Some
 * TVs have the block and not the release: a G3 on webOS 8.4.0 blocked LG's
 * Home and could not release it, so Home would not launch until a reboot
 * (#1493), and a C2 on webOS 9.2.2 answers the release the same way, "Unknown
 * method". cb(true) only on an answer that is not that; no answer is not
 * kept, and nothing is blocked on it.
 */
var releaseKnown = null;
function hasRelease(appId, cb) {
  if (releaseKnown !== null) return cb(releaseKnown);
  lunaFn('com.webos.applicationManager/releaseBlockSystemApp', { id: appId }, function (r) {
    if (!r) return cb(false);
    releaseKnown = !/Unknown method/i.test(String(r.errorText || ''));
    if (!releaseKnown) console.log('samrescan: sam has no releaseBlockSystemApp, so no app is blocked to have it reread');
    cb(releaseKnown);
  });
}

/*
 * Makes sam reread one system app's appinfo.json with a block and a release,
 * then waits as refresh() does. cb(false) where sam has no such call (the
 * block is refused and nothing is released), where it could block and not
 * release (hasRelease), where the release failed, or where sam did not
 * report the change in time, so the caller tries the nudge or restarts sam.
 */
function rereadApp(appId, check, cb) {
  if (!lunaFn) return cb(false);
  hasRelease(appId, function (canRelease) {
    if (!canRelease) return cb(false);
    blockThenRelease(appId, check, cb);
  });
}

function blockThenRelease(appId, check, cb) {
  samCall('blockSystemApp', appId, function (blocked) {
    if (!blocked) {
      // An answer that timed out may still have been a block sam made, so it
      // is released all the same, as the boot hook does; once and quietly,
      // as on a TV without the call (webOS 4) it is refused too.
      console.log('samrescan: sam did not take blockSystemApp for ' + appId);
      return release(appId, 1, function () { cb(false); }, true);
    }
    release(appId, 3, function (released) {
      if (!released) return cb(false);
      waitFor(check, 'the block and release', cb);
    });
  });
}

function readRealtekPortStatus(hdmiNum) {
  var fallback = null;
  var sawHwPort = false;
  for (var p = 0; p < 4; p++) {
    var raw;
    try {
      raw = fs.readFileSync(path.join(realtekStatusDir, 'hdmi.p' + p), 'utf8');
    } catch (e) {
      continue;
    }
    var hw = raw.match(/^\s*hwport\s*:\s*(\d+)/m);
    if (hw) {
      sawHwPort = true;
      if (parseInt(hw[1], 10) === hdmiNum) return raw;
    } else if (p === hdmiNum - 1) {
      fallback = raw;
    }
  }
  return sawHwPort ? null : fallback;
}

/*
 * Whether the HDMI input has an active video signal from a connected source.
 * Non-HDMI apps return true. An HDMI input with no signal (e.g. asleep device)
 * returns false so restarting sam does not switch to an inactive input.
 */
function hasHdmiSignal(appId) {
  if (!appId || typeof appId !== 'string') return true;
  var m = appId.match(/hdmi([1-4])/i);
  if (!m) return true;
  var hdmiNum = parseInt(m[1], 10);
  var port = HDMI_BASE_MAP[hdmiNum];
  if (port === undefined) return true;
  var statusFile = path.join(portStatusDir, 'port' + port, 'status');
  var raw = null;
  try {
    raw = fs.readFileSync(statusFile, 'utf8');
  } catch (e) {
    raw = readRealtekPortStatus(hdmiNum);
  }
  if (!raw) return true;
  var rtlLock = raw.match(/^\s*phy_lock_status\s*:\s*(\d)/m);
  if (rtlLock) return rtlLock[1] === '1';
  var lock = raw.match(/PHY\s+Lock\[(\d)\]/i);
  if (lock) return lock[1] === '1';
  if (/connected:\s*off/i.test(raw)) return false;
  if (/connected:\s*on/i.test(raw)) return true;
  return true;
}

function canRereadApp() {
  return fs.existsSync(blockSchema);
}

/*
 * Whether sam's binary names profile.blockedAppList, so that it watches the
 * list and a nudge can make it scan: true on a 65UQ801C0SB (webOS 7.6.0), not
 * on an A2 (OLED55A26LA, webOS 7.3.0, #1698). null where the binary cannot be
 * read.
 */
function readsList() {
  if (samReadsKey === null) {
    try {
      samReadsKey = fs.readFileSync(samBin).toString('binary').indexOf(KEY) !== -1;
    } catch (e) {
      return null;
    }
  }
  return samReadsKey;
}

function rereadApps(ids, makeCheck, cb) {
  if (!Array.isArray(ids) || !ids.length) return cb(false);
  var i = 0;
  (function next() {
    if (i >= ids.length) return cb(true);
    var id = ids[i++];
    var check = makeCheck ? makeCheck(id) : null;
    rereadApp(id, check, function (ok) {
      if (!ok) return cb(false);
      next();
    });
  })();
}

/*
 * Restarts sam, and cb(true) once check(done) says sam has read the apps
 * again. Only for Glasshouse Home on webOS 7 where sam took neither the nudge
 * nor a block and release (#1412): an A2 (webOS 7.3.0) had Home only through
 * this until 0.145.0 stopped it. The start limit of sam and the units that
 * require it is cleared first, LunaExecutable is killed since it ignores
 * SIGTERM, and the unit is killed so systemd starts it again at once. A
 * foreground app that is neither Home nor the screen saver is opened again
 * afterwards, where it is an HDMI input only with a signal.
 */
function restart(check, cb) {
  if (!check) return cb(false);
  var saved = null;
  function run() {
    // sam and every unit that requires it, as lib/apps.js lists them: their
    // start limit is cleared too, or a run of restarts leaves the input
    // manager (eim) failed and the TV with no inputs.
    var units = 'sam.service $(systemctl list-dependencies --reverse --plain --no-legend sam.service 2>/dev/null | ' +
                'sed -n "s/^[^A-Za-z0-9]*\\([A-Za-z0-9@._-]*\\.service\\)$/\\1/p")';
    var cmd = 'if command -v systemctl >/dev/null 2>&1; then ' +
              'systemctl reset-failed ' + units + ' >/dev/null 2>&1 || true; ' +
              'killall -9 LunaExecutable >/dev/null 2>&1 || true; ' +
              'systemctl kill -s 9 sam.service >/dev/null 2>&1 || systemctl restart --no-block sam >/dev/null 2>&1 || true; ' +
              'elif command -v initctl >/dev/null 2>&1; then ' +
              'initctl restart sam >/dev/null 2>&1 || pkill -9 -x sam >/dev/null 2>&1 || true; ' +
              'else ' +
              'pkill -9 -x sam >/dev/null 2>&1 || true; ' +
              'fi';
    execFn('/bin/sh', ['-c', cmd], { timeout: 6000 }, function () {
      waitFor(check, 'the restart', function (ok) {
        startDependents(function () {
          if (!ok || !saved) return cb(ok);
          if (!hasHdmiSignal(saved)) return cb(ok);
          lunaFn('com.webos.applicationManager/launch', { id: saved }, function () { cb(ok); });
        });
      });
    });
  }
  if (!lunaFn) return run();
  lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (r) {
    var id = r && r.returnValue && typeof r.appId === 'string' ? r.appId : null;
    if (id && id !== 'com.webos.app.home' && id !== 'com.webos.app.screensaver') saved = id;
    run();
  });
}

/*
 * LG's HDMI input service subscribes to sam's foreground app once, when it
 * starts, and never again: after sam is restarted it sees no app in front for
 * the rest of the boot. Its EDID control then refuses every update for the
 * input on screen ("Invalid App type", app type 0x0d), so a source is left on
 * the basic EDID: on a 55UP77 (webOS 6.5.3) an Apple TV sent only PCM to an
 * eARC soundbar, and MAT once the service was restarted. Nothing requires the
 * unit, so it is restarted with sam already answering; a TV without it is
 * left alone. A shell command, for lib/apps.js and the boot hook's copy.
 */
var RESUBSCRIBE_HDMI_INPUTS = 'if systemctl cat extinput-integration.service >/dev/null 2>&1; then ' +
                              'systemctl restart --no-block extinput-integration.service && echo extinput-integration.service; fi';

/*
 * A unit that requires sam and hit its restart limit is started again, as
 * lib/apps.js does after a restart for tile hiding, and the HDMI input
 * service subscribes to sam again. On Upstart TVs, Upstart does not restart
 * dependent jobs, so eim is restarted here.
 */
function startDependents(cb) {
  var cmd = 'if command -v systemctl >/dev/null 2>&1; then ' +
            'for u in $(systemctl list-dependencies --reverse --plain --no-legend sam.service 2>/dev/null | ' +
            'sed -n "s/^[^A-Za-z0-9]*\\([A-Za-z0-9@._-]*\\.service\\)$/\\1/p"); do ' +
            'if systemctl is-failed --quiet "$u"; then systemctl reset-failed "$u"; systemctl start --no-block "$u"; fi; ' +
            'done; ' + RESUBSCRIBE_HDMI_INPUTS + '; ' +
            'elif command -v initctl >/dev/null 2>&1; then ' +
            'initctl restart eim >/dev/null 2>&1 || true; ' +
            'fi';
  execFn('/bin/sh', ['-c', cmd], { timeout: 6000 }, function () { cb(); });
}

module.exports = {
  init: init,
  refresh: refresh,
  canNudge: canNudge,
  canRereadApp: canRereadApp,
  readsList: readsList,
  rereadApp: rereadApp,
  rereadApps: rereadApps,
  restart: restart,
  hasHdmiSignal: hasHdmiSignal,
  RESUBSCRIBE_HDMI_INPUTS: RESUBSCRIBE_HDMI_INPUTS,
  KEY: KEY,
  NUDGE_ID: NUDGE_ID
};
