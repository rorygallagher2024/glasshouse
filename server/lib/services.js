'use strict';

var msg = require('./say').msg;
var fs = require('fs');
var path = require('path');
var util = require('./util');
var readJson = util.readJson;
var spawn = require('child_process').spawn;
var children = require('./children');
var execFile = children.execFile;

var CATALOG = [
  {
    id: 'mycar',
    bin: 'com.webos.service.mycar',
    title: msg('srv.service.mycar', 'Car-to-Home Telematics'),
    unit: 'com.webos.service.mycar.service',
    upstart: null,
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '2.1' }),
    desc: msg('srv.service.mycar.desc', 'Hyundai/Kia Bluelink vehicle status listener in Home Dashboard. Unnecessary unless linking a connected vehicle.')
  },
  {
    id: 'camera',
    bin: 'com.webos.service.camera2',
    title: msg('srv.service.camera', 'USB Camera Listener'),
    unit: 'com.webos.service.camera.service',
    upstart: null,
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '2.5' }),
    desc: msg('srv.service.camera.desc', 'Background USB webcam detection daemon. Unnecessary unless a USB webcam is physically attached.')
  },
  {
    id: 'uploadd',
    bin: 'uploadd',
    title: msg('srv.service.uploadd', 'Telemetry & Diagnostics Uploader'),
    unit: 'uploadd.service',
    /*
     * On webOS 10 and 11, com.palm.uploadd.service is Type=dynamic, so ls-hubd
     * spawns uploadd on demand even with uploadd.service masked. Where
     * run-service reads LG's block list it is held down on it.
     */
    blockedHelpers: ['com.palm.uploadd'],
    upstart: 'uploadd',
    badge: msg('srv.service.badge.telemetry', 'Telemetry'),
    desc: msg('srv.service.uploadd.desc', 'Uploads crash logs, diagnostic traces, and usage telemetry to LG servers.')
  },
  {
    id: 'rdxd',
    bin: 'rdxd',
    title: msg('srv.service.rdxd', 'Remote Diagnostics Daemon'),
    unit: 'rdxd.service',
    upstart: 'rdxd',
    badge: msg('srv.service.badge.flashWrites', 'Flash writes'),
    desc: msg('srv.service.rdxd.desc', 'Continuously logs diagnostic traces, core dumps, and event data to internal flash memory.')
  },
  {
    id: 'crashreportd',
    bin: 'crashreportd',
    title: msg('srv.service.crashreportd', 'Jira Crash Reporter'),
    unit: null,
    upstart: 'crashreportd',
    badge: msg('srv.service.badge.telemetry', 'Telemetry'),
    desc: msg('srv.service.crashreportd.desc', 'Background daemon on older webOS versions that generates automated crash reports.')
  },
  {
    id: 'contentminer',
    bin: 'contentminer',
    title: msg('srv.service.contentminer', 'ACR Content Miner'),
    unit: 'contentminer.service',
    upstart: null,
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '4.2' }),
    desc: msg('srv.service.contentminer.desc', 'Scans and indexes on-screen audio/video content for advertising and viewing habit telemetry.')
  },
  {
    id: 'nudge',
    bin: 'nudge',
    title: msg('srv.service.nudge', 'LG Promotions & Tips Popups'),
    unit: 'nudge.service',
    upstart: null,
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '3.1' }),
    desc: msg('srv.service.nudge.desc', 'Pushes marketing notifications, promotional popups, and feature tips to the TV interface.')
  },
  /*
   * Both are started by the service hub at an activity's call (Type=dynamic),
   * with no unit, so the stub holds them down (see iconnectivity below). Held
   * down on an OLED42C24LA (webOS 9.2.2), nothing called them again. That call
   * is not repeated until the TV restarts, so startCall makes it once they are
   * back. admanager starts the same way, but a call to it waited 20 s while
   * held down (an OLED65B8SLC, webOS 4.4.3), so it is not offered (#2604).
   */
  {
    id: 'livepick',
    bins: ['livepick', 'livepick-plus'],
    title: msg('srv.service.livepick', 'Live Pick'),
    unit: null,
    upstart: null,
    // webOS 11 ships /usr/sbin/livepick-plus (com.webos.service.livepickplus) in place of /usr/sbin/livepick.
    stubs: ['/usr/sbin/livepick', '/usr/sbin/livepick-plus'],
    startCalls: { '/usr/sbin/livepick': 'com.webos.service.livepick/wakeup' },
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '6.8' }),
    desc: msg('srv.service.livepick.desc', 'Finds the people, places and products on screen for LG\'s Who.Where.What? Off, that stops working.')
  },
  {
    id: 'sportsalarm',
    bin: 'sportsalarm',
    title: msg('srv.service.sportsalarm', 'Sports Alerts'),
    unit: null,
    upstart: null,
    stub: '/usr/sbin/sportsalarm',
    startCall: 'com.webos.service.sportsalarm/start',
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '2.1' }),
    desc: msg('srv.service.sportsalarm.desc', 'Shows alerts for the teams chosen in LG\'s Sports app. Off, no alerts are shown.')
  },
  {
    id: 'remotelogger',
    bin: 'remotelogger',
    title: msg('srv.service.remotelogger', 'Remote Logging Daemon'),
    unit: 'remotelogger.service',
    upstart: 'remotelogger',
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '1.7' }),
    desc: msg('srv.service.remotelogger.desc', 'Ships system log messages to remote servers.')
  },
  /*
   * LG's usage logger (com.webos.service.logger). Its rule.json in
   * /etc/palm/service-logger/rules runs scripts that write the apps opened,
   * game consoles on HDMI, first-use and screen details into the system log
   * with PmLogCtl. It opens no network socket, and only its own rules call it:
   * stopped on a B4 (webOS 10.3.2), apps, inputs and the Game Dashboard
   * opened as before (#1977).
   */
  {
    id: 'servicelogger',
    bin: 'service-logger',
    title: msg('srv.service.servicelogger', 'LG Usage Logger'),
    unit: 'service-logger.service',
    upstart: null,
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '2.9' }),
    desc: msg('srv.service.servicelogger.desc', 'Writes the apps you open, game consoles on HDMI and the TV\'s first-use details into its system log, which LG\'s uploaders can send on. Nothing else on the TV needs it.')
  },
  /*
   * LG's voice input, assistant and microphone daemons. All three units are
   * Type=static Luna services with no reverse dependencies beyond the boot
   * targets (verified on a C2, webOS 9.2.2: 1.2 + 3.6 + 0.5 MB). Stopping them
   * mid-session also stops the Type=dynamic voice helpers they spawn under
   * ls-hubd (voiceinput_sound, voiceinput_preprocessor, voiceinput_hidraw,
   * voiceinput_network, voiceclick - another ~24.5 MB RSS on C2, including the
   * open /dev/hidraw0 handle). Masks and stops whichever of the three units
   * exist on the TV; shares voiceconductor.service safely with Remote keys'
   * hidden voiceconductor entry on webOS 11 (#1797).
   */
  {
    id: 'voice',
    bins: [
      'voiceinput', 'voiceconductor', 'com.webos.service.microphone',
      'voiceinput_sound', 'voiceinput_preprocessor', 'voiceinput_hidraw', 'voiceinput_network', 'voiceclick',
      'trigger_alexa', 'trigger_thinq'
    ],
    title: msg('srv.service.voice', 'Voice Control & Microphone'),
    units: ['voiceinput.service', 'voiceconductor.service', 'com.webos.service.microphone.service'],
    /*
     * LG's Alexa and ThinQ wake-word listeners, which the hub starts on demand
     * and which call voiceinput.sound, so with the units masked voiceinput_sound
     * came back within seconds of each stop (an OLED77C46LA, webOS 10.3.1).
     * Where run-service reads LG's block list they are held down on it.
     */
    blockedHelpers: ['com.webos.service.trigger.alexa', 'com.webos.service.trigger.thinq'],
    // Home Assistant voice (lib/havoice) needs the remote's microphone alone:
    // voiceinput and the helpers it starts stay while a key is set to it.
    keepBins: { 'voiceinput.service': ['voiceinput', 'voiceinput_sound', 'voiceinput_preprocessor', 'voiceinput_hidraw', 'voiceinput_network', 'trigger_alexa', 'trigger_thinq'] },
    // voiceinput started with voiceconductor masked crashed (SIGSEGV) at each
    // press of the remote's microphone button, and answered no stream; started
    // while voiceconductor ran, it kept working once that was stopped again (a
    // C2, webOS 9.2.2). So a kept voiceinput is started beside it for a moment.
    keepStartWith: { 'voiceinput.service': 'voiceconductor.service' },
    /*
     * voiceinput's audio helpers, which the hub starts on demand. Started again
     * mid-session, voiceinput did not call them, and each press of the
     * microphone button showed "Audio processing is unstable" until a reboot;
     * once they were called, voice worked (an OLED77C46LA, webOS 10.3.1).
     */
    wakeAfterStart: ['com.webos.service.voiceinput.sound', 'com.webos.service.voiceinput.preprocessor', 'com.webos.service.voiceinput.hidraw'],
    upstart: null,
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '5.3' }),
    desc: msg('srv.service.voice.desc', 'LG\'s voice assistant, voice input and microphone daemons. Off, voice search, hands-free wake words and the microphone button stop working, and holding the Settings button can pause before opening on webOS 10.')
  },
  /*
   * LG's account client. Settings waits for its getLoginUserData before it
   * shows, which took 6.8 to over 30 s with LG's servers blocked and an
   * account signed in (an OLED77B46LA, webOS 10.3.2): off, Settings showed
   * after 1.6 s rather than 8.1 s (#1456). It is held down by LG's own block
   * list, which run-service reads at each start on webOS 10, so a call to it
   * fails at once. A stub over its program instead left the call waiting
   * past 90 s on a C2 (webOS 9.2.2), which has no such list, so it is not
   * offered there. Held down, signing in to an LG account fails with LG's
   * L/AM.007/999/AM.007.-1, "Please try again later", which names nothing on
   * the TV: AM.007 is the sign-in page's getLoginUserData, and -1 the hub's
   * "not running" (an OLED65C64LA, webOS 11.2.0), so the description says it.
   */
  {
    id: 'accountmanager',
    bin: 'accountmanager',
    title: msg('srv.service.accountmanager', 'LG Account'),
    unit: null,
    upstart: null,
    blocked: 'com.webos.service.accountmanager',
    badge: msg('srv.service.badge.ram', '{mb} MB RAM', { mb: '2.3' }),
    desc: msg('srv.service.accountmanager.desc', 'Keeps the TV signed in to an LG account. Settings waits for it before it opens, for up to 30 s where LG\'s servers are blocked. Off, anything that needs the LG account, such as signing in, ThinQ and the LG Content Store, stops working, and signing in shows LG\'s error AM.007.')
  },
  /*
   * Started by the service hub whenever something calls it (Type=dynamic in
   * /usr/share/dbus-1/system-services), with no unit to stop or mask, so it is
   * held down by mounting a program that exits at once over its own: the hub
   * then starts that instead. A reboot or an unmount puts it back.
   * iconnectivity (com.webos.service.ics, UEI QuickSet) is what reverse-looks
   * up every address on the TV's network (#244). It is switched from the
   * Devices section, as Network device scans, beside LG's Auto device
   * detection, which on webOS 11 does not stop it (#1260), so it is not listed
   * with the others.
   */
  // QuickSet is also universal control's IR blaster (com.webos.service.ics/blaster):
  // held down, a set-top box set up for it stops answering the Magic Remote a few
  // seconds after start, and LG's set-up hangs (#1266).
  {
    id: 'iconnectivity',
    bin: 'iconnectivity',
    title: msg('srv.service.iconnectivity', 'Network Device Scans'),
    unit: null,
    upstart: null,
    stub: '/usr/sbin/iconnectivity',
    badge: msg('srv.service.badge.network', 'Network'),
    desc: msg('srv.service.iconnectivity.desc', 'Looks up every address on the home network to find devices for the Home Hub and LG\'s device setup. Off, they find no new devices.'),
    hidden: true
  },
  /*
   * iotframework asks iconnectivity for a scan every 300 s on webOS 11 (an
   * OLED65C2PUA, firmware 43.21.74). Held down, an hourly sweep was left (an
   * OLED65C34LA), and it serves the Home Hub's smart home devices, so it is no
   * longer offered: held down by an earlier release, it is put back at start.
   */
  {
    id: 'iotframework',
    bin: 'com.webos.iotframework',
    unit: null,
    upstart: null,
    stub: '/usr/palm/services/com.webos.iotframework/com.webos.iotframework',
    hidden: true,
    retired: true
  },
  /*
   * LG's voice assistant: the AI button, voice search and the microphone. Not
   * listed with the others: Remote keys switches it off while the AI button is
   * set, as with it running LG's voice screen opens over the app chosen (a C5,
   * webOS 11.2.0), and back on once the button is LG's again.
   */
  {
    id: 'voiceconductor',
    bin: 'voiceconductor',
    title: msg('srv.service.voiceconductor', 'LG Voice Assistant'),
    unit: 'voiceconductor.service',
    upstart: null,
    badge: '',
    desc: msg('srv.service.voiceconductor.desc', 'LG\'s voice assistant: the AI button, voice search and the microphone.'),
    hidden: true
  },
  /*
   * LG's software updater, stopped from the Advanced tab under Block TV
   * software updates (#2506). It runs from before the update hosts are blocked
   * at a start, and has fixed addresses no hosts table covers. The hub starts
   * it at any call, so it is held down by the stub; its unit only calls it once
   * at boot, and is masked so that call is not left waiting for an answer.
   */
  {
    id: 'lgupdater',
    bins: ['update'],
    unit: 'update.service',
    upstart: 'update',
    stub: '/usr/sbin/update',
    // LG's Settings and Home Assistant wait for what it says of itself, so its stub answers that much (#2982).
    standin: true,
    hidden: true
  }
];

/*
 * Once on the list, now never to be switched off; init() switches them back on
 * for anyone who had. tvdataexchanger left the video plane muted after power
 * on (docs/IMPLEMENTATION.md). Without alwaysready, Plex showed video stretched
 * vertically on an OLED65C4PUA (webOS 10.3.1, firmware 33.31.68) until the
 * service was back and the TV rebooted; Always Ready itself is switched off
 * under Advanced.
 */
var RETIRED = ['tvdataexchanger', 'alwaysready'];

var stateDir = '/var/lib/tvweb';
var disabledFilePath = null;
// run-parts skips any name containing a character outside a-zA-Z0-9-_, so the
// hook must not end in .sh. It once did, and never ran.
var initScriptPath = '/var/lib/webosbrew/init.d/20-tvweb-services';
var oldInitScriptPath = '/var/lib/webosbrew/init.d/20-services.sh';
var transientDir = '/run/systemd/transient';
// Prefixed to a stub's path, and the mount table read, for the tests.
var stubRoot = '';
var mountsPath = '/proc/mounts';
var mountInfoPath = '/proc/self/mountinfo';
var run = execFile;
/*
 * LG's lsm-ready.service (a C2 on webOS 9.2.2, a 55QNED82B on webOS 11)
 * restarts WebAppMgr, which closes every web app. lsm-ready.path starts it
 * again at each daemon-reload while /tmp/lsm-ready exists, and it runs once
 * /tmp/boot-done does unless it already ran this boot: it is a oneshot that
 * stays active. On a remote power-on of the 55QNED82B it had been skipped at
 * boot, so every reload after boot-done closed the dashboard (#2080). A
 * runtime drop-in skips it while the flag below exists, and the flag is held
 * from just before each reload Glasshouse makes to some seconds after it: on
 * the C2 the start ran 20 ms after daemon-reload returned. Its other use, after
 * the compositor restarts, finds no flag.
 */
var lsmUnitPaths = ['/etc/systemd/system/lsm-ready.service', '/lib/systemd/system/lsm-ready.service'];
var lsmDropInDir = '/run/systemd/system/lsm-ready.service.d';
var reloadFlag = '/run/tvweb-daemon-reload';
var reloadHoldMs = 15000;
var reloadHoldTimer = null;
var systemctlOverride = undefined;
var runningFn = null;
var killFn = null;
var stopWaitMs = 500;

// LG's list of services run-service refuses to start (webOS 10).
var BLOCK_FILE = '/var/preferences/servicemanager/blocked-services.json';
var RUN_SERVICE = '/usr/bin/run-service';
var SERVICE_FILES = '/usr/share/luna-service2/services.d/';

function blockFile() { return stubRoot + BLOCK_FILE; }

function readBlockList() {
  var data = null;
  try { data = JSON.parse(fs.readFileSync(blockFile(), 'utf8')); } catch (e) { data = null; }
  if (!data || typeof data !== 'object') data = {};
  if (!Array.isArray(data.blockedServices)) data.blockedServices = [];
  return data;
}

// Adds or removes a name, keeping LG's own entries and anything else in the file.
function setBlocked(names, on) {
  var data = readBlockList();
  var list = data.blockedServices.filter(function (n) { return names.indexOf(n) === -1; });
  if (on) list = list.concat(names);
  // Nothing to take off: the file is left as LG wrote it.
  if (!on && list.length === data.blockedServices.length) return true;
  data.blockedServices = list;
  try {
    var dir = path.dirname(blockFile());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, 493);
    fs.writeFileSync(blockFile(), JSON.stringify(data), 'utf8');
    return true;
  } catch (e) {
    console.error('services: could not write LG\'s service block list: ' + e.message);
    return false;
  }
}

function isBlocked(item) { return readBlockList().blockedServices.indexOf(item.blocked) !== -1; }

// For the uninstall: every name this server may have put on LG's block list taken off it.
function releaseBlocked() {
  var names = CATALOG.filter(function (item) { return item.blocked; }).map(function (item) { return item.blocked; });
  if (fs.existsSync(blockFile())) setBlocked(names.concat(readOwnHelpers()), false);
  util.unlinkQuiet(ownHelpersFile());
}

/*
 * The helpers this server put on LG's block list, so that only those come off
 * it: one LG lists itself stays where LG put it.
 */
function ownHelpersFile() { return path.join(stateDir, 'blocked-helpers.json'); }

function readOwnHelpers() {
  var list = readJson(ownHelpersFile(), []);
  return Array.isArray(list) ? list : [];
}

// The helpers of an entry to hold on LG's block list: those on this TV, where
// run-service reads the list, unless a unit the helpers serve is kept running.
function helpersToBlock(item) {
  if (!item.blockedHelpers || !fs.existsSync(stubRoot + RUN_SERVICE)) return [];
  if (item.keepBins && keptUnits().some(function (unit) { return item.keepBins[unit]; })) return [];
  return item.blockedHelpers.filter(function (name) { return fs.existsSync(stubRoot + SERVICE_FILES + name + '.service'); });
}

// Puts an entry's helpers on LG's block list while it is off, and otherwise takes off those it put there.
function syncBlockedHelpers(item, off) {
  if (!item.blockedHelpers) return true;
  var hold = off ? helpersToBlock(item) : [];
  var own = readOwnHelpers(), listed = readBlockList().blockedServices;
  var add = hold.filter(function (name) { return listed.indexOf(name) === -1; });
  var release = own.filter(function (name) { return item.blockedHelpers.indexOf(name) !== -1 && hold.indexOf(name) === -1; });
  if (!add.length && !release.length) return true;
  var ok = true;
  if (add.length) {
    ok = setBlocked(add, true);
    if (ok) own = own.concat(add.filter(function (name) { return own.indexOf(name) === -1; }));
  }
  if (release.length) {
    if (setBlocked(release, false)) own = own.filter(function (name) { return release.indexOf(name) === -1; });
    else ok = false;
  }
  try {
    util.writeJsonAtomic(ownHelpersFile(), own);
  } catch (e) {
    console.error('services: could not note the helpers put on LG\'s block list: ' + e.message);
  }
  return ok;
}

function stubFile() { return path.join(stateDir, 'service-stub'); }
function hasStub(item) { return !!(item && (item.stub || (Array.isArray(item.stubs) && item.stubs.length))); }
function stubPaths(item) {
  if (!item) return [];
  if (Array.isArray(item.stubs)) return item.stubs;
  return item.stub ? [item.stub] : [];
}
// The program path present on this TV, or the first declared when none exists.
function stubPath(item) {
  var paths = stubPaths(item);
  for (var i = 0; i < paths.length; i++) {
    if (fs.existsSync(stubRoot + paths[i])) return paths[i];
  }
  return paths[0] || '';
}
function stubTarget(item) { return stubRoot + stubPath(item); }

/*
 * The program held in an entry's place where a stub that only exits would
 * leave its callers waiting: bin/standin (native/standin), which the hub
 * starts for a call and which answers from standinAnswers()'s file. Mounted
 * from a copy, as an update cannot write over a program that is running.
 */
var procRoot = '/proc';
var standinBin = path.join(__dirname, '..', 'bin', 'standin');
function standinFile() { return path.join(stateDir, 'service-standin'); }
function answersFile() { return path.join(stateDir, 'standin-update.conf'); }

function sameFile(a, b) {
  try {
    var x = fs.statSync(a), y = fs.statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch (e) { return false; }
}

function writeIfChanged(file, data, mode) {
  try { if (fs.readFileSync(file).toString('base64') === data.toString('base64')) return; } catch (e) {}
  fs.writeFileSync(file + '.new', data);
  fs.chmodSync(file + '.new', mode);
  fs.renameSync(file + '.new', file);
}

/*
 * What LG's updater says of itself, one method a line. A firmware of 05.50.70
 * is major_ver 05, minor_ver 50.70 and version 0x05507001 to it. Without the
 * firmware, only what needs none: the hub refuses the others at once.
 */
function standinAnswers(firmware) {
  var lines = ['getExpertMode ' + JSON.stringify({ returnValue: true, expertMode: false })];
  var v = /^(\d\d)\.(\d\d)\.(\d\d)$/.exec(String(firmware || ''));
  if (v) {
    lines.push('getVersion ' + JSON.stringify({ returnValue: true, version: parseInt(v[1] + v[2] + v[3] + '01', 16) }));
    lines.push('getCurrentSWInformation ' + JSON.stringify({ returnValue: true, sw_type: 'FIRMWARE', major_ver: v[1], minor_ver: v[2] + '.' + v[3] }));
  }
  return lines.join('\n') + '\n';
}

// The copy to mount, or '' where this install has no stand-in or it could not be written.
function readyStandin() {
  try {
    if (!fs.existsSync(stateDir)) fs.mkdirSync(stateDir, 493);
    writeIfChanged(standinFile(), fs.readFileSync(standinBin), 493);
    if (!fs.existsSync(answersFile())) fs.writeFileSync(answersFile(), standinAnswers());
    return standinFile();
  } catch (e) {
    console.error('services: no stand-in for LG\'s updater, so calls to it get no answer: ' + e.message);
    return '';
  }
}

// The TV's firmware, into the answers: it changes with an update, and is read when the stand-in next starts.
function fillAnswers() {
  if (!lunaFn) return;
  lunaFn('com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['firmwareVersion'] }, function (r) {
    if (!r || typeof r.firmwareVersion !== 'string') return;
    try { writeIfChanged(answersFile(), util.toBuffer(standinAnswers(r.firmwareVersion)), 420); } catch (e) {}
  });
}

// Whether a process is the stand-in, which is left to run, and not LG's program.
function isStandin(pid) { return sameFile(procRoot + '/' + pid + '/exe', standinFile()); }

// By file: with its mount gone the TV no longer calls it by the name of LG's program, and it would go on answering.
function stopStandins() {
  var pids = [];
  try { pids = fs.readdirSync(procRoot); } catch (e) { return; }
  pids.forEach(function (pid) {
    if (!/^\d+$/.test(pid) || !isStandin(pid)) return;
    try { sendSignal(parseInt(pid, 10), 'SIGTERM'); } catch (e2) {}
  });
}

/*
 * LG's voice services, answered for while their units are held down. Opened
 * again as its Network page is left, LG's Settings asks the assistant for the
 * voice languages and reads voiceEngines from the answer. With none it failed,
 * and stayed in front as an overlay nobody could see that took every key of the
 * remote. It also waits up to 10 s for voiceinput to say whether voice is on,
 * which a refusal ends at once (an OLED48C31LA, webOS 11.2.0). The hub does not
 * start these for a call, so the stand-ins are started here, and stay. Each has
 * its own copy of the program, so that it can be told from the others.
 */
var ANSWERED = [
  {
    unit: 'voiceconductor.service', bin: 'voiceconductor', program: '/usr/sbin/voiceconductor',
    service: 'com.webos.service.voiceconductor',
    answers: 'getSupportedLanguages ' + JSON.stringify({ returnValue: true, voiceLanguages: {}, voiceEngines: {} }) + '\n'
  },
  // Nothing to say: every call is refused.
  { unit: 'voiceinput.service', bin: 'voiceinput', program: '/usr/sbin/voiceinput', service: 'com.webos.service.voiceinput', answers: '' }
];
var spawnFn = null;
var lentUnits = []; // LG's own are needed for a moment (applyKept)
var answerQueue = [], answerBusy = false;
function copyFor(held) { return path.join(stateDir, held.bin + '-standin'); }
function answersFor(held) { return path.join(stateDir, 'standin-' + held.bin + '.conf'); }
function programFor(held) { return stubRoot + held.program; }

function standinsFor(held) {
  var pids = [];
  try { pids = fs.readdirSync(procRoot); } catch (e) { return []; }
  return pids.filter(function (pid) {
    return /^\d+$/.test(pid) && sameFile(procRoot + '/' + pid + '/exe', copyFor(held));
  }).map(Number);
}

function isMounted(target) {
  try {
    return fs.readFileSync(mountsPath, 'utf8').split('\n').some(function (line) { return line.split(' ')[1] === target; });
  } catch (e) { return false; }
}

/*
 * Whether the mount seen at target shows one of these files of Glasshouse's.
 * Other tools hold the same programs down with mounts of their own, and only
 * Glasshouse's are its to take off. By name, as the file may have been
 * replaced or deleted since. Without a table to read, yes.
 */
function isOwnMount(target, files) {
  var text, top = null;
  try { text = fs.readFileSync(mountInfoPath, 'utf8'); } catch (e) { return true; }
  // The fourth field is the file mounted, the fifth where; of a stack, the last is on top.
  text.split('\n').forEach(function (line) {
    var fields = line.split(' ');
    if (fields[4] === target) top = fields[3].replace(/\/\/deleted$/, '');
  });
  return top !== null && files.some(function (file) {
    var end = '/' + path.basename(stateDir) + '/' + path.basename(file);
    return top === file || top.slice(-end.length) === end;
  });
}
function isOwnStub(item) { return isOwnMount(stubTarget(item), [stubFile(), standinFile()]); }
function isAnswered(held) { return isMounted(programFor(held)) && isOwnMount(programFor(held), [copyFor(held)]); }

// Calls back once done() holds, or after a few seconds without it.
function waitFor(done, cb) {
  var tries = 0;
  (function look() {
    if (done() || ++tries > 10) return cb();
    setTimeout(look, stopWaitMs);
  })();
}

function endStandins(held) {
  standinsFor(held).forEach(function (pid) { try { sendSignal(pid, 'SIGTERM'); } catch (e) {} });
}

// For the uninstall, which unmounts them with the other stubs.
function endAnswering() { ANSWERED.forEach(endStandins); }

function stopAnswering(held, cb) {
  endStandins(held);
  waitFor(function () { return !standinsFor(held).length; }, function () {
    if (!isAnswered(held)) return cb();
    run('umount', ['-l', programFor(held)], function (err) {
      if (err) console.error('services: could not put LG\'s ' + held.bin + ' back: ' + err.message);
      cb();
    });
  });
}

function startAnswering(held, cb) {
  var program, current = false;
  try { program = fs.readFileSync(standinBin); } catch (e) { return cb(); }
  try { current = fs.readFileSync(copyFor(held)).toString('base64') === program.toString('base64'); } catch (e2) {}
  // An update brought another: the one running is ended before its file is replaced.
  if (!current && isMounted(programFor(held))) return stopAnswering(held, write);
  write();
  function write() {
    try {
      if (!fs.existsSync(stateDir)) fs.mkdirSync(stateDir, 493);
      writeIfChanged(copyFor(held), program, 493);
      writeIfChanged(answersFor(held), util.toBuffer(held.answers), 420);
    } catch (e) {
      console.error('services: no stand-in for LG\'s ' + held.bin + ': ' + e.message);
      return cb();
    }
    if (isMounted(programFor(held))) return start();
    run('mount', ['--bind', copyFor(held), programFor(held)], function (err) {
      if (!err) return start();
      console.error('services: could not answer for LG\'s ' + held.bin + ': ' + err.message);
      cb();
    });
  }
  function start() {
    if (standinsFor(held).length) return cb();
    // LG's own has the name on the hub until it has gone.
    var gone = function () { return !(listRunning()[held.bin] || []).length; };
    waitFor(gone, function () {
      // Still there: enforce() tries again.
      if (gone()) (spawnFn || spawnQuiet)(programFor(held), [answersFor(held), held.service]);
      cb();
    });
  }
}

function spawnQuiet(program, args) {
  children.launch(function () {
    var guarded = children.withoutInherited(program, args);
    var child = spawn(guarded.cmd, guarded.args, { detached: true, stdio: 'ignore' });
    child.on('error', function (e) { console.error('services: ' + program + ' did not start: ' + e.message); });
    child.unref();
  });
}

// Each answered for while its unit is held, and otherwise LG's own put back. One at a time, in order.
function syncAnswered(cb) {
  answerQueue.push(cb || function () {});
  if (answerBusy) return;
  answerBusy = true;
  (function next() {
    var done = answerQueue.shift();
    if (!done) { answerBusy = false; return; }
    var left = ANSWERED.slice();
    (function one() {
      var held = left.shift();
      if (!held) { done(); return next(); }
      var wanted = !!getSystemctl() && unitExists(held.unit) && fs.existsSync(programFor(held)) &&
        lentUnits.concat(keptUnits()).indexOf(held.unit) === -1 && unitHeldByOther(held.unit, null, readDisabledList());
      // Held down by another tool, which looks after it: left as it is.
      if (isMounted(programFor(held)) && !isAnswered(held)) {
        if (!wanted) endStandins(held);
        return one();
      }
      if (wanted) return startAnswering(held, one);
      if (isMounted(programFor(held))) return stopAnswering(held, one);
      one();
    })();
  })();
}

function startCallFor(item) {
  if (!item) return null;
  if (item.startCalls) return item.startCalls[stubPath(item)] || null;
  return item.startCall || null;
}

function isStubbed(item) {
  var text = '';
  try { text = fs.readFileSync(mountsPath, 'utf8'); } catch (e) { return false; }
  var target = stubTarget(item);
  return text.split('\n').some(function (line) { return line.split(' ')[1] === target; });
}

function writeStubFile() {
  try {
    if (!fs.existsSync(stateDir)) fs.mkdirSync(stateDir, 493);
    fs.writeFileSync(stubFile(), '#!/bin/sh\nexit 0\n', { mode: 493 });
    fs.chmodSync(stubFile(), 493);
    return true;
  } catch (e) { return false; }
}

function listRunning() {
  return runningFn ? runningFn() : runningPrograms();
}

function sendSignal(pid, sig) {
  if (killFn) return killFn(pid, sig);
  process.kill(pid, sig);
}

function unitList(item) {
  if (!item) return [];
  if (Array.isArray(item.units)) return item.units;
  return item.unit ? [item.unit] : [];
}

// The programs to stop, less those kept for what needs them (keptFn).
function binList(item) {
  if (!item) return [];
  var bins = Array.isArray(item.bins) ? item.bins : item.bin ? [item.bin] : [];
  if (!item.keepBins) return bins;
  var keep = [];
  keptUnits().forEach(function (unit) { keep = keep.concat(item.keepBins[unit] || []); });
  return bins.filter(function (b) { return keep.indexOf(b) === -1; });
}

/*
 * Units left running though their entry is switched off, because something
 * Glasshouse does needs them: voiceinput.service while a remote key is set to
 * Home Assistant voice. From init's kept option.
 */
var keptFn = null;
var lunaFn = null;
var keepSettleMs = 3000;
function keptUnits() {
  if (!keptFn) return [];
  try {
    var list = keptFn();
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function unitExists(unit) {
  return fs.existsSync(stubRoot + '/etc/systemd/system/' + unit) ||
    fs.existsSync(stubRoot + '/lib/systemd/system/' + unit) ||
    fs.existsSync(stubRoot + '/usr/lib/systemd/system/' + unit);
}

// For a multi-unit entry, act only on the units present on this TV (falling
// back to all declared units where none exist on disk, as in unit tests).
function presentUnits(item) {
  var all = unitList(item);
  if (all.length <= 1) return all;
  var found = all.filter(unitExists);
  return found.length ? found : all.slice();
}

// Those, less the units kept running for what needs them.
function targetUnits(item) {
  var kept = keptUnits();
  return presentUnits(item).filter(function (u) { return kept.indexOf(u) === -1; });
}

function unitHeldByOther(unit, excludeId, disabledList) {
  for (var i = 0; i < CATALOG.length; i++) {
    var other = CATALOG[i];
    if (other.id === excludeId || disabledList.indexOf(other.id) === -1) continue;
    if (unitList(other).indexOf(unit) !== -1) return true;
  }
  return false;
}

// Any call starts a service the hub runs on demand. getDevices, which only
// reads, is one all three have (a C2, webOS 9.2.2): lib/luna.js answers a
// method a service lacks from memory for 10 minutes without calling, so a
// second switch-on in that time would start nothing.
function wakeServices(names, cb) {
  if (!lunaFn || !names.length) return cb();
  var left = names.length;
  names.forEach(function (name) {
    lunaFn(name + '/getDevices', {}, function () { if (--left === 0) cb(); });
  });
}

// Answers once they have gone, so the list read straight after the switch shows it stopped.
function stopPrograms(item, cb) {
  var bins = binList(item);
  if (!bins.length) return cb();
  var tries = 0;
  (function signal() {
    var procs = listRunning(), pids = [];
    for (var i = 0; i < bins.length; i++) {
      var list = procs[bins[i]];
      if (list && list.length) pids = pids.concat(list);
    }
    if (item.standin) pids = pids.filter(function (pid) { return !isStandin(pid); });
    if (!pids.length || tries > 6) return cb();
    pids.forEach(function (pid) {
      try { sendSignal(pid, tries === 6 ? 'SIGKILL' : 'SIGTERM'); } catch (e) {}
    });
    tries++;
    setTimeout(signal, stopWaitMs);
  })();
}

// The program found running is stopped after the mount, so the hub's next start is the stub.
function stub(item, cb) {
  var from = item.standin ? readyStandin() : '';
  if (from) fillAnswers();
  // Held by an earlier version's stub, or an earlier stand-in: this one takes its place.
  if (isStubbed(item) && from && isOwnStub(item) && !sameFile(from, stubTarget(item))) {
    return unstub(item, function (ok) { if (!ok) return cb(true); stub(item, cb); });
  }
  if (isStubbed(item)) return stopPrograms(item, function () { cb(true); });
  if (!from && !writeStubFile()) return cb(false);
  run('mount', ['--bind', from || stubFile(), stubTarget(item)], function (err) {
    if (err) console.error('services: could not hold ' + item.id + ' down: ' + err.message);
    stopPrograms(item, function () { cb(!err); });
  });
}

// Each mount is undone; the hub starts the real program at the next call. Another tool's is left.
function unstub(item, cb) {
  if (!isStubbed(item) || !isOwnStub(item)) return cb(true);
  // A stand-in may be running, which keeps its mount busy: it is let go and then ended.
  run('umount', (item.standin ? ['-l'] : []).concat(stubTarget(item)), function (err) {
    if (err) console.error('services: could not put ' + item.id + ' back: ' + err.message);
    if (!err && item.standin) stopStandins();
    cb(!err);
  });
}

/*
 * The unit or job of a stubbed program: masked and stopped, or unmasked and
 * started again, which starts the program as the TV's own boot does.
 */
function switchStubUnits(item, disabled, cb) {
  var systemctl = getSystemctl(), initctl = getInitctl(), units = targetUnits(item).filter(unitExists);
  if (systemctl && units.length) {
    try {
      if (!fs.existsSync(transientDir)) fs.mkdirSync(transientDir, 493);
      units.forEach(function (u) {
        var mask = path.join(transientDir, u);
        if (disabled && !fs.existsSync(mask)) fs.symlinkSync('/dev/null', mask);
        if (!disabled && fs.existsSync(mask)) fs.unlinkSync(mask);
      });
    } catch (e) {}
    return daemonReload(systemctl, function () {
      run(systemctl, [disabled ? 'stop' : 'start', '--no-block'].concat(units), function () { cb(); });
    });
  }
  if (initctl && item.upstart) return run(initctl, [disabled ? 'stop' : 'start', item.upstart], function () { cb(); });
  cb();
}

// For the uninstall: the paths a stub may be mounted on, less those another tool holds.
function stubTargets() {
  var out = [], files = [stubFile(), standinFile()];
  CATALOG.forEach(function (item) {
    stubPaths(item).forEach(function (p) { out.push(stubRoot + p); });
  });
  ANSWERED.forEach(function (held) { out.push(programFor(held)); files.push(copyFor(held)); });
  return out.filter(function (target) { return !isMounted(target) || isOwnMount(target, files); });
}

// The processes running, by program name, from each one's executable.
function runningPrograms() {
  var out = {}, pids = [];
  try { pids = fs.readdirSync('/proc'); } catch (e) { return out; }
  // Without those that answer in place of LG's.
  var answeredPids = [];
  ANSWERED.forEach(function (held) { answeredPids = answeredPids.concat(standinsFor(held).map(String)); });
  for (var i = 0; i < pids.length; i++) {
    if (!/^\d+$/.test(pids[i]) || answeredPids.indexOf(pids[i]) !== -1) continue;
    try {
      var name = path.basename(fs.readlinkSync('/proc/' + pids[i] + '/exe'));
      (out[name] = out[name] || []).push(parseInt(pids[i], 10));
    } catch (e2) {}
  }
  return out;
}

/*
 * Stops any switched-off service found running. The boot hook stops them
 * once, but on webOS 9 the service hub launches some on demand whenever
 * something asks for them, outside the unit: uploadd was seen running 22s into
 * a C2's boot, before the hook got to it. The unit or job is stopped first, so
 * nothing supervising it starts it again; anything left is then signalled
 * directly, which is how one the hub launched ends.
 */
function enforce() {
  if (!reloadHoldTimer) clearStaleReloadFlag();
  var disabled = readDisabledList();
  if (!disabled.length) return;
  // The boot hook ends what runs by these names, the stand-ins too.
  syncAnswered();
  var procs = runningPrograms(), systemctl = getSystemctl(), initctl = getInitctl();
  CATALOG.forEach(function (item) {
    if (hasStub(item) && disabled.indexOf(item.id) !== -1 && fs.existsSync(stubTarget(item)) && !isStubbed(item)) {
      console.log('services: ' + item.id + ' was not held down while switched off, holding it');
      return stub(item, function () {});
    }
    var bins = binList(item), pids = [];
    for (var b = 0; b < bins.length; b++) {
      if (procs[bins[b]] && procs[bins[b]].length) pids = pids.concat(procs[bins[b]]);
    }
    if (item.standin) pids = pids.filter(function (pid) { return !isStandin(pid); });
    if (!pids.length || disabled.indexOf(item.id) === -1) return;
    console.log('services: ' + item.id + ' was running while switched off, stopping it');
    var units = targetUnits(item);
    if (systemctl && units.length) execFile(systemctl, ['stop', '--no-block'].concat(units), function () {});
    if (initctl && item.upstart) execFile(initctl, ['stop', item.upstart], function () {});
    setTimeout(function () {
      var cur = runningPrograms();
      bins.forEach(function (bin) {
        (cur[bin] || []).forEach(function (pid) { try { process.kill(pid, 'SIGTERM'); } catch (e) {} });
      });
    }, 3000);
  });
}

function startEnforcing() {
  setTimeout(enforce, 30000);
  setInterval(enforce, 5 * 60000);
}

function getSystemctl() {
  if (systemctlOverride !== undefined) return systemctlOverride;
  if (fs.existsSync('/bin/systemctl')) return '/bin/systemctl';
  if (fs.existsSync('/usr/bin/systemctl')) return '/usr/bin/systemctl';
  return null;
}

function getInitctl() {
  if (fs.existsSync('/sbin/initctl')) return '/sbin/initctl';
  if (fs.existsSync('/usr/sbin/initctl')) return '/usr/sbin/initctl';
  return null;
}

function getDisabledFile() {
  if (!disabledFilePath) {
    disabledFilePath = path.join(stateDir, 'disabled_services.json');
  }
  return disabledFilePath;
}

function readDisabledList() {
  var list = readJson(getDisabledFile(), null);
  return Array.isArray(list) ? list : [];
}

function writeDisabledList(list) {
  try {
    if (!fs.existsSync(stateDir)) {
      fs.mkdirSync(stateDir, 493); // 0755
    }
    fs.writeFileSync(getDisabledFile(), JSON.stringify(list, null, 2), 'utf8');
  } catch (e) {}

  syncBootScript(list);
}

function lsmDropInText() {
  return '[Unit]\n# Glasshouse: not while its own daemon-reload settles (#2080)\nConditionPathExists=!' + reloadFlag + '\n';
}

function hasLsmReady() {
  return lsmUnitPaths.some(function (p) { return fs.existsSync(p); });
}

/*
 * Before a daemon-reload: the drop-in in place and the flag up. Both live in
 * /run, so a restart takes them away.
 */
function holdLsmReady() {
  if (!hasLsmReady()) return;
  try {
    // Node 0.12 has no recursive mkdir. /run/systemd/system may not exist yet.
    var missing = [];
    for (var d = lsmDropInDir; !fs.existsSync(d) && path.dirname(d) !== d; d = path.dirname(d)) missing.unshift(d);
    missing.forEach(function (m) { fs.mkdirSync(m, 493); });
    var file = path.join(lsmDropInDir, 'tvweb.conf');
    var text = lsmDropInText();
    var old = null;
    try { old = fs.readFileSync(file, 'utf8'); } catch (e) {}
    if (old !== text) fs.writeFileSync(file, text, 'utf8');
    fs.writeFileSync(reloadFlag, '');
  } catch (e) {}
  if (reloadHoldTimer) { clearTimeout(reloadHoldTimer); reloadHoldTimer = null; }
}

// After it: the flag down once the start the reload queued has been decided.
function releaseLsmReady() {
  if (reloadHoldTimer) clearTimeout(reloadHoldTimer);
  reloadHoldTimer = setTimeout(function () {
    reloadHoldTimer = null;
    try { fs.unlinkSync(reloadFlag); } catch (e) {}
  }, reloadHoldMs);
  if (reloadHoldTimer.unref) reloadHoldTimer.unref();
}

/*
 * A flag left by a server stopped while it was held, or by a boot hook whose
 * shell was killed, would leave lsm-ready skipped after a compositor restart.
 * One older than a minute is no reload's.
 */
function clearStaleReloadFlag() {
  try {
    if (Date.now() - fs.statSync(reloadFlag).mtime.getTime() > 60000) fs.unlinkSync(reloadFlag);
  } catch (e) {}
}

function daemonReload(systemctl, cb) {
  holdLsmReady();
  run(systemctl, ['daemon-reload'], function () {
    releaseLsmReady();
    if (cb) cb.apply(null, arguments);
  });
}

function syncBootScript(disabledList) {
  var initDir = path.dirname(initScriptPath);
  if (!fs.existsSync(initDir)) return;

  if (!disabledList || !disabledList.length) {
    try {
      if (fs.existsSync(initScriptPath)) fs.unlinkSync(initScriptPath);
    } catch (e) {}
    return;
  }

  /*
   * In the background: run-parts runs the hooks one at a time, and
   * daemon-reload alone took 7 s on a 50QNED87T6B (webOS 10.2.2), all of it
   * before 50-tvweb could put Glasshouse Home in place.
   */
  var lines = [
    '#!/bin/sh',
    '# tvweb managed disabled services',
    '('
  ];
  CATALOG.forEach(function (item) {
    if (!hasStub(item) || disabledList.indexOf(item.id) === -1) return;
    stubPaths(item).forEach(function (p) {
      var target = stubRoot + p;
      // The stand-in first, where there is one; the plain stub then finds the mount made.
      (item.standin ? [standinFile(), stubFile()] : [stubFile()]).forEach(function (file) {
        lines.push('[ -e "' + target + '" ] && [ -x "' + file + '" ] && ! grep -q " ' + target + ' " /proc/mounts && mount --bind "' + file + '" "' + target + '"');
      });
    });
    // One already running is ended at once, before the slow reload below.
    if (Array.isArray(item.bins)) lines.push('killall -q ' + item.bins.map(function (b) { return '"' + b + '"'; }).join(' ') + ' 2>/dev/null');
  });
  lines.push('if which systemctl >/dev/null 2>&1; then');
  lines.push('  mkdir -p /run/systemd/transient');

  /*
   * Masked, then reloaded, then stopped, so a unit the boot starts after the
   * stop finds its mask in force. One that ignores SIGTERM is killed 3 s
   * later: on a C2 (webOS 9.2.2) LG's usage logger, up 16 s into a boot and
   * stopped by the hook at 28 s, sat in deactivating until systemd's 90 s
   * stop timeout. The helpers the hub starts for a service are no units,
   * and are ended by name.
   */
  var upstartJobs = [];
  var seenUnits = {};
  var stops = [];
  var helpers = [];
  for (var i = 0; i < CATALOG.length; i++) {
    var item = CATALOG[i];
    if (disabledList.indexOf(item.id) !== -1) {
      var units = targetUnits(item);
      for (var u = 0; u < units.length; u++) {
        if (seenUnits[units[u]]) continue;
        seenUnits[units[u]] = true;
        lines.push('  ln -sf /dev/null "/run/systemd/transient/' + units[u] + '"');
        // Not waited for: one that ignores SIGTERM held the rest back for systemd's 90 s.
        stops.push('  systemctl stop --no-block "' + units[u] + '" 2>/dev/null');
      }
      binList(item).forEach(function (bin) { if (helpers.indexOf(bin) === -1) helpers.push(bin); });
      if (item.upstart) {
        upstartJobs.push(item.upstart);
      }
    }
  }
  // As daemonReload: LG's lsm-ready skipped while this reload settles (#2080).
  var lsmTest = lsmUnitPaths.map(function (p) { return '[ -e "' + p + '" ]'; }).join(' || ');
  lines.push('  if ' + lsmTest + '; then');
  lines.push('    mkdir -p "' + lsmDropInDir + '"');
  lines.push('    printf \'%s\\n\' ' + lsmDropInText().replace(/\n$/, '').split('\n').map(function (l) { return "'" + l + "'"; }).join(' ') + ' > "' + lsmDropInDir + '/tvweb.conf"');
  lines.push('    touch "' + reloadFlag + '"');
  lines.push('  fi');
  lines.push('  systemctl daemon-reload 2>/dev/null');
  lines.push('  ( sleep ' + Math.ceil(reloadHoldMs / 1000) + '; rm -f "' + reloadFlag + '" ) &');
  lines = lines.concat(stops);
  if (stops.length) {
    lines.push('  sleep 3');
    Object.keys(seenUnits).forEach(function (unit) {
      lines.push('  systemctl kill -s KILL "' + unit + '" 2>/dev/null');
    });
  }
  if (helpers.length) {
    lines.push('  killall -q ' + helpers.map(function (b) { return '"' + b + '"'; }).join(' ') + ' 2>/dev/null');
  }

  if (upstartJobs.length) {
    lines.push('elif which initctl >/dev/null 2>&1; then');
    for (var j = 0; j < upstartJobs.length; j++) {
      lines.push('  initctl stop "' + upstartJobs[j] + '" 2>/dev/null');
    }
  }
  lines.push('fi');
  lines.push(') </dev/null >/dev/null 2>&1 &');
  lines.push('');

  var text = lines.join('\n');
  try {
    // Written only where it differs: this runs at every server start.
    if (fs.existsSync(initScriptPath) && fs.readFileSync(initScriptPath, 'utf8') === text) return;
    fs.writeFileSync(initScriptPath, text, { mode: 493 }); // 0755
  } catch (e) {}
}

function serviceExists(item, systemctl, initctl) {
  if (hasStub(item)) return fs.existsSync(stubTarget(item));
  if (item.blocked) {
    return fs.existsSync(stubRoot + RUN_SERVICE) && fs.existsSync(stubRoot + SERVICE_FILES + item.blocked + '.service');
  }
  if (systemctl && unitList(item).length) {
    if (unitList(item).some(unitExists)) return true;
  }
  if (initctl && item.upstart) {
    if (fs.existsSync('/etc/init/' + item.upstart + '.conf')) {
      return true;
    }
  }
  return false;
}

function init(options) {
  if (options && options.stateDir) {
    stateDir = options.stateDir;
    disabledFilePath = path.join(stateDir, 'disabled_services.json');
  }
  if (options && options.stubRoot !== undefined) stubRoot = options.stubRoot;
  if (options && options.mounts) mountsPath = options.mounts;
  mountInfoPath = options && options.mountInfo || '/proc/self/mountinfo';
  if (options && options.run) run = options.run;
  systemctlOverride = options && options.systemctl !== undefined ? options.systemctl : undefined;
  if (options && options.transientDir) transientDir = options.transientDir;
  runningFn = options && typeof options.running === 'function' ? options.running : null;
  killFn = options && typeof options.kill === 'function' ? options.kill : null;
  stopWaitMs = options && typeof options.stopWaitMs === 'number' ? options.stopWaitMs : 500;
  keptFn = options && typeof options.kept === 'function' ? options.kept : null;
  lunaFn = options && options.luna ? options.luna : null;
  keepSettleMs = options && typeof options.keepSettleMs === 'number' ? options.keepSettleMs : 3000;
  if (options && options.standinBin) standinBin = options.standinBin;
  procRoot = options && options.procRoot || '/proc';
  spawnFn = options && typeof options.spawn === 'function' ? options.spawn : null;
  if (options && options.lsmUnitPaths) lsmUnitPaths = options.lsmUnitPaths;
  if (options && options.lsmDropInDir) lsmDropInDir = options.lsmDropInDir;
  if (options && options.reloadFlag) reloadFlag = options.reloadFlag;
  if (options && typeof options.reloadHoldMs === 'number') reloadHoldMs = options.reloadHoldMs;
  if (options && options.initDir) {
    initScriptPath = path.join(options.initDir, path.basename(initScriptPath));
    oldInitScriptPath = path.join(options.initDir, path.basename(oldInitScriptPath));
  }

  var disabled = readDisabledList();
  // A stubbed entry no longer offered is put back, as a retired unit is unmasked below.
  CATALOG.forEach(function (item) {
    if (item.retired && hasStub(item) && (disabled.indexOf(item.id) !== -1 || isStubbed(item))) {
      unstub(item, function (ok) { if (ok) console.log('services: ' + item.id + ' put back, as it is no longer offered'); });
    }
  });
  var kept = disabled.filter(function (id) {
    return RETIRED.indexOf(id) === -1 && !CATALOG.some(function (item) { return item.id === id && item.retired; });
  });
  if (kept.length !== disabled.length) {
    disabled = kept;
    writeDisabledList(disabled);
  }
  try {
    if (fs.existsSync(oldInitScriptPath)) fs.unlinkSync(oldInitScriptPath);
  } catch (e) {}
  // Written again at each start, so a hook from an earlier release takes this one's form.
  syncBootScript(disabled);
  CATALOG.forEach(function (item) {
    if (hasStub(item) && disabled.indexOf(item.id) !== -1 && fs.existsSync(stubTarget(item))) stub(item, function () {});
    // Kept on LG's list, should anything have taken it off.
    if (item.blocked && disabled.indexOf(item.id) !== -1 && serviceExists(item) && !isBlocked(item)) {
      if (setBlocked([item.blocked], true)) stopPrograms(item, function () {});
    }
    syncBlockedHelpers(item, disabled.indexOf(item.id) !== -1);
  });

  var systemctl = getSystemctl();

  if (systemctl) {
    try {
      if (!fs.existsSync(transientDir)) {
        fs.mkdirSync(transientDir, 493);
      }
      var reloaded = false, unmasked = [];

      // Unmask the retired units, which an earlier version may have masked
      for (var d = 0; d < RETIRED.length; d++) {
        var depMask = path.join(transientDir, RETIRED[d] + '.service');
        if (fs.existsSync(depMask)) {
          try {
            fs.unlinkSync(depMask);
            unmasked.push(RETIRED[d] + '.service');
            reloaded = true;
          } catch (e) {}
        }
      }

      for (var i = 0; i < CATALOG.length; i++) {
        var item = CATALOG[i];
        if (disabled.indexOf(item.id) !== -1) {
          var units = targetUnits(item);
          for (var u = 0; u < units.length; u++) {
            var maskFile = path.join(transientDir, units[u]);
            if (!fs.existsSync(maskFile)) {
              try {
                fs.symlinkSync('/dev/null', maskFile);
                reloaded = true;
              } catch (e) {}
            }
          }
        }
      }
      if (reloaded) {
        daemonReload(systemctl, function () {
          if (unmasked.length) execFile(systemctl, ['start'].concat(unmasked), function () {});
        });
      }
    } catch (e) {}
    syncAnswered();
  }
}

function getServices(cb) {
  var systemctl = getSystemctl();
  var initctl = getInitctl();

  var stubbable = CATALOG.some(function (item) { return (hasStub(item) || item.blocked) && !item.hidden && serviceExists(item); });
  if (!systemctl && !initctl && !stubbable) {
    return cb({ ok: true, supported: false, services: [] });
  }

  var disabledList = readDisabledList();
  var available = [];

  for (var i = 0; i < CATALOG.length; i++) {
    var item = CATALOG[i];
    if (!item.hidden && serviceExists(item, systemctl, initctl)) {
      available.push({
        id: item.id,
        title: item.title,
        badge: item.badge,
        desc: item.desc,
        unit: targetUnits(item).join(', ') || item.upstart || (hasStub(item) ? path.basename(stubPath(item)) : binList(item)[0]) || '',
        disabled: disabledList.indexOf(item.id) !== -1,
        running: false
      });
    }
  }

  if (!available.length) {
    return cb({ ok: true, supported: true, services: [] });
  }

  // Probe running state for available services
  var procs = runningPrograms();
  var pending = available.length;
  function doneOne() {
    pending--;
    if (pending <= 0) {
      cb({ ok: true, supported: true, services: available });
    }
  }

  for (var j = 0; j < available.length; j++) {
    (function (svc) {
      // Probed even when switched off: the setting says what was asked for,
      // not what the TV did, and the two differed while the boot hook was
      // never run.
      var catItem = null;
      for (var k = 0; k < CATALOG.length; k++) {
        if (CATALOG[k].id === svc.id) { catItem = CATALOG[k]; break; }
      }
      // The program itself counts as well as the unit or job: on webOS 9 the
      // service hub launches some of these on demand, outside the unit that
      // systemd reports on (uploadd, observed 22s into a boot on a C2).
      var seen = binList(catItem).some(function (b) { return !!(procs[b] && procs[b].length); });
      var units = targetUnits(catItem);
      if (systemctl && units.length) {
        execFile(systemctl, ['is-active'].concat(units), function (err, stdout) {
          var active = String(stdout || '').split('\n').some(function (line) { return line.trim() === 'active'; });
          svc.running = seen || active;
          doneOne();
        });
      } else if (initctl && catItem && catItem.upstart) {
        execFile(initctl, ['status', catItem.upstart], function (err, stdout) {
          svc.running = seen || (!err && String(stdout).indexOf('start/running') !== -1);
          doneOne();
        });
      } else {
        svc.running = seen;
        doneOne();
      }
    })(available[j]);
  }
}

function toggleService(id, disabled, cb) {
  switchService(id, disabled, cb, false);
}

// For what owns a hidden entry: Remote keys and the voice assistant, and the Devices section's network scans.
function switchHidden(id, disabled, cb) {
  switchService(id, disabled, cb, true);
}

function switchService(id, disabled, cb, hiddenToo) {
  var catItem = null;
  for (var i = 0; i < CATALOG.length; i++) {
    if (CATALOG[i].id === id) { catItem = CATALOG[i]; break; }
  }
  if (!catItem || catItem.retired || (catItem.hidden && !hiddenToo)) {
    return cb({ ok: false, error: 'Unknown service ID: ' + id });
  }

  var systemctl = getSystemctl();
  var initctl = getInitctl();
  if (!systemctl && !initctl && !hasStub(catItem) && !catItem.blocked) {
    return cb({ ok: false, error: msg('srv.service.unsupported', 'Service management is not supported on this platform') });
  }

  var list = readDisabledList();
  var idx = list.indexOf(id);

  if (disabled) {
    if (idx === -1) list.push(id);
  } else {
    if (idx !== -1) list.splice(idx, 1);
  }
  writeDisabledList(list);

  if (catItem.blocked) {
    if (!setBlocked([catItem.blocked], !!disabled)) {
      return cb({ ok: false, error: msg('srv.service.stubFailed', 'The TV did not allow the change') });
    }
    // Back on, the next call starts it.
    if (!disabled) return cb({ ok: true, id: id, disabled: false, running: false });
    return stopPrograms(catItem, function () { cb({ ok: true, id: id, disabled: true, running: false }); });
  }
  if (hasStub(catItem)) {
    return (disabled ? stub : unstub)(catItem, function (ok) {
      if (!ok) return cb({ ok: false, error: msg('srv.service.stubFailed', 'The TV did not allow the change') });
      switchStubUnits(catItem, !!disabled, function () {
        var call = startCallFor(catItem);
        if (disabled || !call || !lunaFn) return cb({ ok: true, id: id, disabled: !!disabled, running: false });
        lunaFn(call, {}, function () { cb({ ok: true, id: id, disabled: false, running: false }); });
      });
    });
  } else if (systemctl && unitList(catItem).length) {
    var units = targetUnits(catItem);
    var bins = binList(catItem);
    // Before the stop, so a helper ended with the rest is not started again.
    syncBlockedHelpers(catItem, !!disabled);
    if (disabled) {
      try {
        if (!fs.existsSync(transientDir)) fs.mkdirSync(transientDir, 493);
        for (var m = 0; m < units.length; m++) {
          var maskFile = path.join(transientDir, units[m]);
          if (!fs.existsSync(maskFile)) fs.symlinkSync('/dev/null', maskFile);
        }
      } catch (e) {}
      /*
       * Not waited for where the program is known: service-logger ignores
       * SIGTERM, so systemd held the stop for its 90 s timeout before killing
       * it, and the switch showed Updating all that time (a C2, webOS 9.2.2).
       * stopPrograms ends it with SIGKILL after a few seconds instead.
       */
      daemonReload(systemctl, function () {
        run(systemctl, (bins.length ? ['stop', '--no-block'] : ['stop']).concat(units), function () {
          stopPrograms(catItem, function () {
            syncAnswered(function () { cb({ ok: true, id: id, disabled: true, running: false }); });
          });
        });
      });
    } else {
      var toStart = units.filter(function (u) { return !unitHeldByOther(u, id, list); });
      if (!toStart.length) {
        return cb({ ok: true, id: id, disabled: false, running: false });
      }
      try {
        for (var s = 0; s < toStart.length; s++) {
          var unmaskFile = path.join(transientDir, toStart[s]);
          if (fs.existsSync(unmaskFile)) fs.unlinkSync(unmaskFile);
        }
      } catch (e) {}
      // Put back first, so that the unit starts LG's own program.
      syncAnswered(function () {
        daemonReload(systemctl, function () {
          run(systemctl, ['start'].concat(toStart), function () {
            wakeServices(catItem.wakeAfterStart || [], function () {
              cb({ ok: true, id: id, disabled: false, running: true });
            });
          });
        });
      });
    }
  } else if (initctl && catItem.upstart) {
    var cmd = disabled ? 'stop' : 'start';
    execFile(initctl, [cmd, catItem.upstart], function () {
      cb({ ok: true, id: id, disabled: !!disabled, running: !disabled });
    });
  } else {
    cb({ ok: true, id: id, disabled: !!disabled });
  }
}

/*
 * Brings the switched-off entries in line with what is kept running: a kept
 * unit is unmasked and started, and one no longer kept is masked and stopped
 * again, with the boot hook rewritten to match. For a change to keptFn's
 * answer, such as a key set to Home Assistant voice. restart: a kept unit
 * already running is started again too, beside what it needs at its start,
 * as at the server's start, when the boot may have started it alone. cb().
 */
function applyKept(cb, restart) {
  cb = cb || function () {};
  var systemctl = getSystemctl();
  var list = readDisabledList();
  syncBootScript(list);
  CATALOG.forEach(function (item) { syncBlockedHelpers(item, list.indexOf(item.id) !== -1); });
  if (!systemctl) return cb();
  var kept = keptUnits(), start = [], stop = [], stopItems = [];
  CATALOG.forEach(function (item) {
    if (list.indexOf(item.id) === -1 || hasStub(item) || item.blocked || !unitList(item).length) return;
    presentUnits(item).forEach(function (unit) {
      var mask = path.join(transientDir, unit);
      var masked = false;
      try { masked = fs.lstatSync(mask) !== null; } catch (e) {}
      if (kept.indexOf(unit) !== -1) {
        if (!masked && !restart) return;
        if (masked) { try { fs.unlinkSync(mask); } catch (e2) {} }
        start.push(unit);
      } else if (!masked && item.keepBins && item.keepBins[unit]) {
        try {
          if (!fs.existsSync(transientDir)) fs.mkdirSync(transientDir, 493);
          fs.symlinkSync('/dev/null', mask);
        } catch (e3) {}
        stop.push(unit);
        if (stopItems.indexOf(item) === -1) stopItems.push(item);
      }
    });
  });
  if (!start.length && !stop.length) return cb();
  // A unit another needs running as it starts (keepStartWith), started first and stopped again after.
  var helpers = [];
  var wakeNames = [];
  CATALOG.forEach(function (item) {
    var units = unitList(item);
    if (item.wakeAfterStart && start.some(function (u) { return units.indexOf(u) !== -1; })) {
      item.wakeAfterStart.forEach(function (name) {
        if (wakeNames.indexOf(name) === -1) wakeNames.push(name);
      });
    }
    if (!item.keepStartWith) return;
    start.forEach(function (unit) {
      var helper = item.keepStartWith[unit];
      if (helper && helpers.indexOf(helper) === -1 && start.indexOf(helper) === -1) helpers.push(helper);
    });
  });
  var helperMasks = helpers.filter(function (unit) {
    try { fs.lstatSync(path.join(transientDir, unit)); return true; } catch (e) { return false; }
  });
  helperMasks.forEach(function (unit) { try { fs.unlinkSync(path.join(transientDir, unit)); } catch (e) {} });
  lentUnits = helpers;
  syncAnswered(function () { daemonReload(systemctl, function () {
    var steps = [];
    if (helpers.length) steps.push(function (next) { run(systemctl, ['start'].concat(helpers), function () { next(); }); });
    if (start.length) steps.push(function (next) { run(systemctl, ['restart'].concat(start), function () { next(); }); });
    if (helpers.length) {
      steps.push(function (next) { var t = setTimeout(next, keepSettleMs); if (t.unref) t.unref(); });
      steps.push(function (next) {
        helperMasks.forEach(function (unit) { try { fs.symlinkSync('/dev/null', path.join(transientDir, unit)); } catch (e) {} });
        daemonReload(systemctl, function () {
          run(systemctl, ['stop', '--no-block'].concat(helperMasks), function () { next(); });
        });
      });
    }
    if (wakeNames.length) steps.push(function (next) { wakeServices(wakeNames, next); });
    if (stop.length) {
      steps.push(function (next) { run(systemctl, ['stop', '--no-block'].concat(stop), function () { next(); }); });
      stopItems.forEach(function (item) { steps.push(function (next) { stopPrograms(item, next); }); });
    }
    steps.push(function (next) { lentUnits = []; syncAnswered(next); });
    (function step(i) {
      if (i >= steps.length) {
        if (start.length) console.log('services: ' + start.join(', ') + ' kept running for what needs it');
        if (stop.length) console.log('services: ' + stop.join(', ') + ' switched off again, as nothing needs it now');
        return cb();
      }
      steps[i](function () { step(i + 1); });
    })(0);
  }); });
}

// Whether the TV has this catalog service, so that it can be switched off.
function available(id) {
  var systemctl = getSystemctl(), initctl = getInitctl();
  for (var i = 0; i < CATALOG.length; i++) {
    if (CATALOG[i].id === id) return serviceExists(CATALOG[i], systemctl, initctl);
  }
  return false;
}

function isDisabled(id) {
  return readDisabledList().indexOf(id) !== -1;
}

module.exports = {
  init: init,
  CATALOG: CATALOG,
  getServices: getServices,
  toggleService: toggleService,
  switchHidden: switchHidden,
  applyKept: applyKept,
  isDisabled: isDisabled,
  available: available,
  stubTargets: stubTargets,
  standinAnswers: standinAnswers,
  releaseBlocked: releaseBlocked,
  endAnswering: endAnswering,
  startEnforcing: startEnforcing
};
