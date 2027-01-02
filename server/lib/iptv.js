/*
 * lib/iptv.js - IPTV on Glasshouse Home: the owner's IPTV playlists,
 * the channels added from them, and the worker jobs that read them
 *
 * The owner gives Glasshouse the M3U link or Xtream login they gave IPTV
 * Smarters or TiviMate, or the address of an Enigma2 satellite tuner, whose
 * OpenWebif gives the bouquets, logos and guide. Everything that reads the provider's data runs in a
 * worker process (lib/iptv-worker.js), never here: this server is one node
 * thread that also answers the remote, the dashboards and MQTT, and a
 * provider's playlist runs to tens of MB, its guide to hundreds. Here are only
 * the owner's own files (config.json, selection.json), the queue of jobs, and
 * the small files a finished job publishes, each under a byte limit the
 * worker enforced.
 *
 * Under /var/lib/tvweb/iptv/, 0700, every file 0600:
 *   config.json        playlists, their logins, refresh state, whether
 *                      live TV may pause (timeshift)                (here)
 *   selection.json     the lineup, the row's favourites, renames, the owner's lists (here, lib/iptv-lineup)
 *   reminders.json     programmes to come the TV asks about          (lib/iptv-reminders)
 *   recordings.json    programmes recorded, or to be, to a USB stick  (lib/iptv-recordings)
 *   <pl>/current.json  which candidate of each kind is published     (here)
 *   <pl>/snap-*        a playlist read: meta.json, groups.json, index.tsv, ... (worker)
 *   <pl>/sel-*         the lineup's channels: added.json, streams/, logos/
 *   <pl>/guide-*       nownext.json and schedule/<key>/<day>.json
 *   <pl>/nn-*          nownext.json made again from the schedule
 *   <pl>/q/            browse and search results, kept for a minute
 * The server alone writes current.json, after checking that a candidate is
 * for the playlist and generation still configured, so a failed refresh
 * leaves the last good one published, and an edit's old one stays until the
 * new one is accepted.
 *
 * The logins never leave the TV: replies carry allowlisted fields, never a
 * URL, user name or password; errors are codes; the play URL goes only to a
 * request from the TV itself (routes.js, fromTV).
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var lineupLib = require('./iptv-lineup');
var memory = require('./iptv-memory');
var iptvPack = require('./iptv-pack');
var timeshift = require('./iptv-timeshift');
var iptvReminders = require('./iptv-reminders');
var iptvRecordings = require('./iptv-recordings');
var radioSound = require('./iptv-radiosound');
var stationsLib = require('./iptv-stations');
/** @type {typeof import('./iptv-hls') | null} */
var secureHlsMod = null;
var secureHlsInitOpts = null;
function getSecureHls() {
  if (!secureHlsMod) {
    secureHlsMod = require('./iptv-hls');
    if (secureHlsInitOpts) secureHlsMod.init(secureHlsInitOpts);
  }
  return secureHlsMod;
}
/** @type {typeof import('./iptv-icy') | null} */
var iptvIcyMod = null;
function getIptvIcy() {
  if (!iptvIcyMod) iptvIcyMod = require('./iptv-icy');
  return iptvIcyMod;
}
/** @type {typeof import('./iptv-splice') | null} */
var iptvSpliceMod = null;
function getSplice() {
  if (!iptvSpliceMod) iptvSpliceMod = require('./iptv-splice');
  return iptvSpliceMod;
}
/** @type {typeof import('./iptv-timeshift-sound') | null} */
var timeshiftSoundMod = null;
function getTimeshiftSound() {
  if (!timeshiftSoundMod) timeshiftSoundMod = require('./iptv-timeshift-sound');
  return timeshiftSoundMod;
}
/** @type {typeof import('./iptv-timeshift-text') | null} */
var timeshiftTextMod = null;
function getTimeshiftText() {
  if (!timeshiftTextMod) timeshiftTextMod = require('./iptv-timeshift-text');
  return timeshiftTextMod;
}
/** @type {typeof import('./iptv-tsaudio') | null} */
var tsAudioMod = null;
function getTsAudio() {
  if (!tsAudioMod) tsAudioMod = require('./iptv-tsaudio');
  return tsAudioMod;
}
var tuner = require('./iptv-tuner');
var iptvLogos = require('./iptv-logos');
/*
 * A radio station's relay sends null packets whenever it has sent nothing for
 * RADIO_IDLE_MS: the receiver sends a station in bursts of 64 KB some 3 s
 * apart, the first after 3.5 s, and the TV's player hung up on a stream
 * silent for 3 s and asked again, never getting a burst in time.
 */
var RADIO_IDLE_MS = 100;
/** @type {typeof import('./iptv-teletext') | null} */
var teletextMod = null;
function getTeletext() {
  if (!teletextMod) teletextMod = require('./iptv-teletext');
  return teletextMod;
}
/** @type {typeof import('./iptv-dvbsub') | null} */
var dvbSubMod = null;
function getDvbSub() {
  if (!dvbSubMod) dvbSubMod = require('./iptv-dvbsub');
  return dvbSubMod;
}
var iptvParse = require('./iptv-parse');
var guidesLib = require('./iptv-guides');
/** @type {typeof import('./iptv-drm') | null} */
var iptvDrmMod = null;
function getIptvDrm() {
  if (!iptvDrmMod) iptvDrmMod = require('./iptv-drm');
  return iptvDrmMod;
}
/** @type {typeof import('./iptv-catchup') | null} */
var iptvCatchupMod = null;
function getIptvCatchup() {
  if (!iptvCatchupMod) iptvCatchupMod = require('./iptv-catchup');
  return iptvCatchupMod;
}
var xtreamArchiveUrl = iptvParse.xtreamArchiveUrl;
var http = require('http');
var EventEmitter = require('events').EventEmitter;
var https = require('https');
var dns = require('dns');
var net = require('net');
var urlLib = require('url');
var toBuffer = require('./util').toBuffer;
var spawn = require('child_process').spawn;
var execFile = require('./children').execFile;

var KB = 1024;
var MB = 1024 * 1024;
var MINUTE = 60000;
var HOUR = 60 * MINUTE;
var MAX_PLAYLISTS = 8;
// Published files the server reads, as the worker limits them.
var ADDED_MAX = 3 * MB;
var NOWNEXT_MAX = 2 * MB;
var GROUPS_MAX = 384 * 1024;
/*
 * Each lane's share of memory, measured by the server over the worker's whole
 * process group (curl and wget included). Node 16 on a G3 (webOS 9.2.2) starts
 * at about 40 MB before the job does anything.
 */
var BUDGET = { background: 160 * MB, interactive: 90 * MB, total: 220 * MB };
var HEAP_MB = { background: 64, interactive: 24 };
// How long the queue waits after a job was set aside for memory.
var MEMORY_BACKOFF_MS = 60000;
/*
 * A job's output is not known before it runs (an M3U writes its entries
 * once, then the index and links from them), so rather than guess it, each
 * job may write until only this much is left free, which the worker counts
 * on every write and stops at; one does not start with less than
 * MIN_JOB_DISK above it.
 */
var DISK_SPARE = 50 * MB;
var MIN_JOB_DISK = 20 * MB;
// Files left on the storage, which LG's services share, for a job to start: a B8's holds 32,768, however small.
var FILES_SPARE = 3000;
var WALL_MS = { playlist: 10 * MINUTE, guide: 20 * MINUTE, epg: 5 * MINUTE, select: 10 * MINUTE, nownext: 2 * MINUTE,
  browse: 30000, search: 30000, guidelist: 30000 };
var GUIDE_EVERY_MS = 6 * HOUR;
// New logos a select job the owner is waiting on fetches; the worker's own batch otherwise.
var USER_SELECT_LOGOS = 12;
var EPG_EVERY_MS = 30 * MINUTE;
// How often a panel that answered no short EPG is asked again.
var EPG_DOWN_EVERY_MS = 6 * HOUR;
// An Enigma2 receiver's whole guide in one read, rather than a request a channel.
var ENIGMA2_EPG_EVERY_MS = 6 * HOUR;
var BACKOFF_MS = [15 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR];
// Home renews its lease while it plays; background jobs wait while it lasts,
// but none more than this past due.
var LEASE_MS = 2 * MINUTE;
var LEASE_HOLD_MAX_MS = 2 * HOUR;
// After the server starts or the TV wakes, overdue jobs wait this long, at random.
var CATCHUP_MIN_MS = 3 * MINUTE;
var CATCHUP_MAX_MS = 8 * MINUTE;
var GC_AGE_MS = MINUTE;
var STDOUT_LINE_MAX = 4096;
var STDOUT_LINES_PER_S = 20;

var dir = '/var/lib/tvweb/iptv';
var workerPath = path.join(__dirname, 'iptv-worker.js');
var nodePath = process.execPath;
var niceBin = null;
var launchFn = function (fn) { fn(); };
var clientsFn = function () { return []; };
/** @type {((url: string, cb: (err: Error | null, doc?: any) => void) => void) | null} */
var getJsonFn = null;
var version = '';
var nowMs = Date.now;
var catchupMs = null;
// The worker's own pause between requests, unless a test asks for a shorter one.
var requestGapMs = null;
var allowLoopback = false;
var procDir = '/proc';
/** @type {function(): void} */
var changedFn = function () {};
var frontFn = null;

var config = { playlists: [] };
var selection = lineupLib.empty();
var current = {};
// Published files, read once each and kept: meta, added, nownext per playlist;
// groups when first asked for.
var cache = { meta: {}, added: {}, nownext: {}, groups: {} };
// The lineup worked out from the selection and the published files, until either changes.
var lineupCache = null;
// When each playlist's select job last started: one fetching more logos waits a while.
var selectStarted = {};
var revision = 0;
var started = false;
var ready = false;
var catchupTimer = null;
var tickTimer = null;
var TUNER_FIRST_MS = 45000;
var tunerTimer = null;
var gcTimer = null;
var monitorTimer = null;
var nownextTimer = null;
var leaseUntil = 0;
// The lease of a stream played full screen, rather than previewed.
var fullUntil = 0;
// The channel's player is up, playing or paused, which keeps it as the one shown.
var shownUntil = 0;
var shownSince = 0;   // when the player last came up
// Home has IPTV in front, its guide or a channel, as its heartbeat says.
var FRONT_MS = 15000;
var frontUntil = 0;
var playedAt = 0;     // when a channel last played full screen
var playing = null;   // 'playlist:key' of the channel Home plays full screen
// Only the last title the player asked for. Allow two 15 s polls and a slow reply.
var radioTrack = null;
var RADIO_TRACK_MS = 35000;
var stopped = null;   // { id, since, at } of the last one, once it stopped
var lastTv = '';      // the TV's own channel last watched here, kept in last-tv.json
var lastTvAt = 0;     // and when, since the server started
// Background jobs waiting, and the one running, and the interactive one.
var queue = [];
var running = { background: null, interactive: null };
var waitingReason = null;
var lastDiskCheck = { at: 0, ok: true };
// Measures in a row under the memory floor; no job starts before memoryWaitUntil.
var lowCount = 0;
var memoryWaitUntil = 0;
// The TV's memory as last read, and how the last job was planned to run.
var memoryRead = { available: null, total: null };
var lastPlan = null;

// ---------------------------------------------------------------- files

function file(name) { return path.join(dir, name); }
function plDir(id) { return path.join(dir, id); }

function mkdirs(d) {
  if (fs.existsSync(d)) return;
  mkdirs(path.dirname(d));
  try { fs.mkdirSync(d, 448); } catch (e) { if (!fs.existsSync(d)) throw e; }
}

// 0600 from the moment it exists, then renamed into place.
function writeSecret(f, obj) {
  var tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj), { encoding: 'utf8', mode: 384 });
  fs.renameSync(tmp, f);
}

// A published file the worker held under limit; read with a limit all the same.
function readSmall(f, limit) {
  try {
    var st = fs.statSync(f);
    if (!st.isFile() || st.size > limit) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) { return null; }
}

function rmTree(p, cb) {
  cb = cb || function () {};
  fs.lstat(p, function (err, st) {
    if (err) return cb();
    if (!st.isDirectory()) return fs.unlink(p, function () { cb(); });
    fs.readdir(p, function (e2, names) {
      var left = (names || []).length;
      if (!left) return fs.rmdir(p, function () { cb(); });
      names.forEach(function (n) {
        rmTree(path.join(p, n), function () { if (--left === 0) fs.rmdir(p, function () { cb(); }); });
      });
    });
  });
}

function loadState(tunerReady) {
  mkdirs(dir);
  try { fs.chmodSync(dir, 448); } catch (e) {}
  // The path as the worker, another process, must see it: the emulator maps
  // the server's own file calls into its fake root (test/mocks/boot-server.js).
  try { dir = fs.realpathSync(dir); } catch (e) {}
  var c = readSmall(file('config.json'), MB);
  config = { playlists: c && isArray(c.playlists) ? c.playlists.filter(validStored) : [] };
  /*
   * A tuner once had hlsFirst, every channel as HLS with flip listing those
   * switched to MPEG-TS. Gone, as HLS is found by itself and chosen per
   * channel: its channels play as MPEG-TS until switched again.
   */
  streamAuth = {};
  config.playlists.forEach(function (p) {
    if (p.hlsFirst !== undefined) {
      if (p.hlsFirst === true) delete p.flip;
      delete p.hlsFirst;
    }
    // Once a switch for a stream port that asks for the login: now found by itself (relayStream).
    if (p.streamLogin !== undefined) {
      if (p.streamLogin === true) streamAuth[p.id] = true;
      delete p.streamLogin;
    }
  });
  if (c) config.timeshiftMode = validTimeshiftMode(c.timeshiftMode) ? c.timeshiftMode : c.timeshift === true ? 'always' : 'off';
  if (c && c.tsFirst === true) config.tsFirst = true;
  if (c && c.tuner === false) config.tuner = false;
  if (c && c.tunerHere === true) config.tunerHere = true;
  if (c && c.tunerLogos === true) config.tunerLogos = true;
  if (c && typeof c.recordLead === 'number' && c.recordLead >= 0 && c.recordLead <= 15) config.recordLead = Math.floor(c.recordLead);
  if (c && typeof c.recordTail === 'number' && c.recordTail >= 0 && c.recordTail <= 60) config.recordTail = Math.floor(c.recordTail);
  if (c && typeof c.eventZone === 'number' && c.eventZone >= -720 && c.eventZone <= 840 && c.eventZone % 15 === 0) config.eventZone = c.eventZone;
  eventsRead = null;
  if (c && c.pin && typeof c.pin.salt === 'string' && /^[0-9a-f]{64}$/.test(String(c.pin.hash))) config.pin = { salt: c.pin.salt, hash: c.pin.hash };
  selection = lineupLib.normalise(readSmall(file('selection.json'), 4 * MB));
  var last = readSmall(file('last-tv.json'), 4096);
  lastTv = last && typeof last.id === 'string' ? last.id : '';
  lastTvAt = 0;
  current = {};
  cache = { meta: {}, added: {}, nownext: {}, groups: {} };
  lineupCache = null;
  iptvLogos.load(config.tunerLogos === true);
  if (!tunerReady) tuner.load(config.tuner !== false);
  placeTuner();
  config.playlists.forEach(function (p) { loadCurrent(p.id); });
  /*
   * The published selection's rematches, again: one whose save failed, or
   * was cut short by a restart, after its pointer was written. Moving a key
   * already moved changes nothing.
   */
  config.playlists.forEach(function (p) {
    var added = cache.added[p.id];
    if (added && added.rematch) applyRematch(p.id, added);
  });
  // The margins saved in config, which init() could not read yet.
  applyRecordMargins();
}

function loadCurrent(id) {
  var c = readSmall(path.join(plDir(id), 'current.json'), 4096) || {};
  current[id] = { snap: safeName(c.snap), sel: safeName(c.sel), guide: safeName(c.guide), nownext: safeName(c.nownext),
    selGeneration: typeof c.selGeneration === 'number' ? c.selGeneration : -1 };
  refreshCache(id);
}

function safeName(n) { return typeof n === 'string' && /^[a-z]+-[0-9a-z\-]+$/.test(n) ? n : null; }

function refreshCache(id) {
  var cur = current[id] || {};
  cache.meta[id] = cur.snap ? readSmall(path.join(plDir(id), cur.snap, 'meta.json'), 16 * 1024) : null;
  cache.added[id] = cur.sel ? readSmall(path.join(plDir(id), cur.sel, 'added.json'), ADDED_MAX) : null;
  if (cur.guide && cache.added[id]) {
    var logos = readSmall(path.join(plDir(id), cur.guide, 'logos.json'), MB) || {};
    var channels = cache.added[id].channels;
    Object.keys(logos).forEach(function (key) {
      var a = channels[key];
      if (a && !a.logo) { a.logo = logos[key]; a.guideLogo = true; }
    });
  }
  // Placeholders saved before the worker knew them: the channel shows its name.
  var chans = cache.added[id] && cache.added[id].channels;
  if (chans) {
    Object.keys(chans).forEach(function (key) {
      if (chans[key] && chans[key].logo && !logoPath(id, chans[key].logo)) delete chans[key].logo;
    });
  }
  markProtected(id);
  var nn = cur.nownext ? path.join(plDir(id), cur.nownext, 'nownext.json') : cur.guide ? path.join(plDir(id), cur.guide, 'nownext.json') : null;
  cache.nownext[id] = nn ? readSmall(nn, NOWNEXT_MAX) : null;
  if (cache.groups[id] && cache.groups[id].snap !== cur.snap) delete cache.groups[id];
  lineupChanged();
}

// The selection or a published lineup file changed: Home reads the lineup again.
var lineupRevision = 0;
function lineupChanged() {
  lineupCache = null;
  lineupRevision++;
}

/*
 * The selection as it was before each of the last edits, newest last, for
 * the dashboards' Undo. Kept in memory only: a restart forgets them.
 */
var undoStack = [];
var UNDO_MAX = 20;

var lineupCtx = {
  added: function (pl) { return pl === tuner.ID ? tuner.added(selection.sections, selection.tunerSplit) : cache.added[pl] || null; },
  hasPlaylist: function (pl) { return pl === tuner.ID ? tuner.active() : !!playlist(pl); },
  isOff: function (pl) { return pl === tuner.ID && !tuner.active(); },
  // Its channels were read for a selection: one it did not find is missing, not waiting.
  selCurrent: function (pl) { if (pl === tuner.ID) return true; var c = current[pl]; return !!(c && c.sel && c.selGeneration >= 0); },
  lineup: function () { return getLineup(); }
};

function getLineup() {
  if (!lineupCache) lineupCache = lineupLib.compute(selection, lineupCtx);
  return lineupCache;
}

/*
 * The TV's own channels, last in the lineup: a section for each source made
 * the first time there are any, which the owner can then move, name or thin
 * out as any other. Taken out whole, it comes back when the switch is turned
 * on again.
 */
function placeTuner(again) {
  if (!tuner.active()) return;
  if (!tuner.place(selection, lineupLib.addSection, again)) return;
  lineupChanged();
  try { saveSelection(); } catch (e) { console.error('iptv: could not save the lineup: ' + e.message); }
}

function tunerChanged() {
  iptvLogos.want(tuner.withoutLogo());
  placeTuner();
  lineupChanged();
  changed();
}

function tunerStatus() {
  var out = tuner.status();
  out.playsHere = config.tunerHere === true;
  out.logos = iptvLogos.status();
  // How many the TV has no logo for, and how many of those have none still.
  var bare = tuner.withoutLogo();
  out.logos.wanted = bare.length;
  out.logos.found = bare.filter(function (n) { return !!iptvLogos.find(n); }).length;
  return out;
}

// Whether logos the TV lacks are fetched (lib/iptv-logos): { logos }.
function setTunerLogos(on, cb) {
  var was = config.tunerLogos;
  if (on) config.tunerLogos = true; else delete config.tunerLogos;
  try { saveConfig(); } catch (e) {
    if (was) config.tunerLogos = true; else delete config.tunerLogos;
    return cb({ ok: false, error: 'save' });
  }
  iptvLogos.load(on);
  if (on) iptvLogos.want(tuner.withoutLogo(), true);
  logosChanged();
  cb({ ok: true, tuner: tunerStatus() });
}
function logosChanged() {
  lineupChanged();
  changed();
}

// Where they open: { playsHere }, true for the page's own player, false for LG's Live TV.
function setTunerHere(here, cb) {
  var was = config.tunerHere;
  if (here) config.tunerHere = true; else delete config.tunerHere;
  try { saveConfig(); } catch (e) {
    if (was) config.tunerHere = true; else delete config.tunerHere;
    return cb({ ok: false, error: 'save' });
  }
  changed();
  cb({ ok: true, tuner: tunerStatus() });
}

// The switch on the IPTV tab: { on }.
function setTuner(body, cb) {
  if (body && typeof body.playsHere === 'boolean') return setTunerHere(body.playsHere, cb);
  if (body && typeof body.logos === 'boolean') return setTunerLogos(body.logos, cb);
  if (!body || typeof body.on !== 'boolean') return cb({ ok: false, error: 'on' });
  var was = config.tuner;
  if (body.on) delete config.tuner; else config.tuner = false;
  try { saveConfig(); } catch (e) {
    if (was === false) config.tuner = false; else delete config.tuner;
    return cb({ ok: false, error: 'save' });
  }
  tuner.setOn(body.on);
  delete cache.nownext[tuner.ID];
  placeTuner(true);
  lineupChanged();
  changed();
  if (!body.on) return cb({ ok: true, tuner: tunerStatus() });
  tuner.refresh(function () { cb({ ok: true, tuner: tunerStatus() }); });
}

// The lineup's id of a channel as LG calls it, or null where the lineup has it not.
function tunerItem(channelId) {
  var key = tuner.keyFor(channelId), id = tuner.ID + ':' + key;
  return key && getLineup().byId[id] ? id : null;
}

function tunerNowNext() {
  if (!tuner.active()) return;
  var keys = favouritesOf(tuner.ID).map(function (c) { return c.key; });
  if (!keys.length) { delete cache.nownext[tuner.ID]; return; }
  tuner.nowNext(keys, function (ch) {
    cache.nownext[tuner.ID] = { ch: ch };
    changed();
  });
}

// Why a tuner channel may not be shown, or null. One the owner locked needs the PIN given just now.
function tunerRefusal(key, token) {
  var c = getLineup().byId[tuner.ID + ':' + key];
  if (!c) return 'channel';
  return c.locked && config.pin && !pinTokenValid(token) ? 'pin' : null;
}

// A tuner channel in LG's Live TV.
function openTuner(key, token, cb) {
  var no = tunerRefusal(key, token);
  if (no) return cb({ ok: false, error: no });
  tuner.open(key, cb);
}

// A tuner channel for the page's own player: see tuner.tune.
function tuneHere(body, cb) {
  var key = String((body && body.key) || ''), no = tunerRefusal(key, body && body.token);
  if (no) return cb({ ok: false, error: no });
  if (body.full === true) playing = tuner.ID + ':' + key;
  tuner.tune(key, String(body.media || ''), cb);
}

// Whether a tuner channel opens in Glasshouse's own player rather than in LG's Live TV.
// Whether the TV's own channels are on and open in Glasshouse, as chosen.
function tunerHere() { return tuner.active() && config.tunerHere === true; }

// The guide's id of a channel of the TV's, by the TV's own id, where it opens in Glasshouse; else null.
function tunerHereItem(channelId) {
  var id = tunerItem(channelId);
  return id && tunerHere() && tunerPlaysHere(id.slice(tuner.ID.length + 1)) ? id : null;
}
// Whether that id's channel asks for the PIN.
function tunerLocked(id) { return tunerRefusal(id.slice(tuner.ID.length + 1), null) === 'pin'; }
// The TV's own id of a channel, by the guide's.
function tunerChannelId(id) {
  var c = String(id).indexOf(tuner.ID + ':') === 0 ? tuner.channel(id.slice(tuner.ID.length + 1)) : null;
  return c ? c.id : null;
}

/*
 * The TV's own channel being watched here, for the TV's tile to open again.
 * One found on a playlist too counts, whichever of its sources plays. False
 * for any other channel. Kept over a restart, and written only as it changes.
 */
function watchedTv(id) {
  var found = '';
  getLineup().channels.forEach(function (c) {
    var from = c.sources || [c];
    if (c.id !== id && !from.some(function (s) { return s.id === id; })) return;
    from.forEach(function (s) { if (!found && s.pl === tuner.ID) found = s.id; });
  });
  if (!found) return false;
  lastTvAt = nowMs();
  if (found === lastTv) return true;
  lastTv = found;
  try { writeSecret(file('last-tv.json'), { id: found }); } catch (e) { console.error('iptv: could not keep the last TV channel: ' + e.message); }
  return true;
}

function tunerPlaysHere(key) {
  var c = getLineup().byId[tuner.ID + ':' + key];
  return config.tunerHere === true && !!c && !c.lg;
}

// A playlist's channels in the lineup, those shown as another source's channel (iptv-lineup combineSame) with them.
function lineupOf(pl) {
  var lu = getLineup(), out = [];
  lu.channels.forEach(function (c) {
    if (!c.sources) { if (c.pl === pl) out.push(c); return; }
    c.sources.forEach(function (s) { if (s.pl === pl && lu.byId[s.id]) out.push(lu.byId[s.id]); });
  });
  return out;
}
// Its favourites: of one starred and on several sources, the one shown, or else its first there.
function favouritesOf(pl) {
  var out = [];
  getLineup().favourites.forEach(function (c) {
    var one = c.pl === pl ? c : (c.sources || []).filter(function (s) { return s.pl === pl; })[0];
    if (one) out.push(one);
  });
  return out;
}

/*
 * Where a channel's programmes are read from when it is on several sources
 * and the one shown has none: another of them whose guide lists it, or the
 * TV's own channel, which the TV has listings for. null when it has its own.
 */
function listingsFrom(c) {
  if (!c.sources || c.tuner || guideHidden(c)) return null;
  // Something on now or to come: a guide that has run out lists only what is over.
  function listed(s) {
    var list = programmesOf(s);
    return !!(list && nowAndNext(list, nowMs()));
  }
  if (listed(c)) return null;
  var others = c.sources.filter(function (s) { return s.id !== c.id; });
  return others.filter(function (s) { return !s.tuner && listed(s); })[0] || others.filter(function (s) { return s.tuner; })[0] || null;
}

// The guide entry the owner chose for a channel of a source ({ pl, key }), or null where it matches by itself (lib/iptv-guides).
function guideEntry(c) {
  var choice = selection.guides[c.pl + ':' + c.key];
  return choice && choice.id ? choice : null;
}

// Whether the owner hides its programmes: its guide is read all the same, and what it has is not shown.
function guideHidden(c) { return (selection.guides[c.pl + ':' + c.key] || {}).off === true; }

// A channel's programmes around now as its source's guide has them, or null.
function programmesOf(c) {
  var nn = cache.nownext[c.pl];
  return nn && nn.ch && !guideHidden(c) && nn.ch[c.key] || null;
}

function saveConfig() { writeSecret(file('config.json'), config); }
function saveSelection() { writeSecret(file('selection.json'), selection); }

function changed() {
  revision++;
  scheduleNowNextTimer();
  try { changedFn(); } catch (e) {}
}

// ---------------------------------------------------------------- validation

function isArray(v) { return Object.prototype.toString.call(v) === '[object Array]'; }

function str(v, max) {
  if (typeof v !== 'string') return '';
  v = v.replace(/^\s+|\s+$/g, '');
  return v.length <= max && !/[\u0000-\u001f\u007f]/.test(v) ? v : '';
}

function httpUrl(v) {
  var u = str(v, 2048);
  return /^https?:\/\/[^\s\/?#]+/i.test(u) && !/\s/.test(u) ? u : '';
}

// An Enigma2 receiver's address as its OpenWebif answers: scheme, host and port, no path and no login.
function enigma2Server(v) {
  var u = str(v, 2048).replace(/\s+/g, '');
  if (u && !/^[a-z][a-z0-9+.\-]*:\/\//i.test(u)) u = 'http://' + u;
  var m = /^https?:\/\/[^\/?#]*/i.exec(u);
  return m && m[0].indexOf('@') === -1 ? m[0] : '';
}

// A TCP port from a dashboard field, or 0 for none chosen.
function portNumber(v) {
  var s = typeof v === 'number' ? String(v) : str(v, 5);
  var n = /^[0-9]{1,5}$/.test(s) ? Number(s) : 0;
  return n >= 1 && n <= 65535 ? n : 0;
}

function validStored(p) {
  return p && typeof p.id === 'string' && /^p[0-9a-f]{6,12}$/.test(p.id) && (p.kind === 'm3u' || p.kind === 'xtream' || p.kind === 'enigma2' || p.kind === 'hdhomerun' || p.kind === 'radiobrowser');
}

function hostOf(u) {
  var m = /^https?:\/\/(?:[^\/@]*@)?([^\/:?#]+)/i.exec(String(u || ''));
  return m ? m[1].toLowerCase() : '';
}

function playlist(id) {
  for (var i = 0; i < config.playlists.length; i++) if (config.playlists[i].id === id) return config.playlists[i];
  return null;
}

// ---------------------------------------------------------------- workers

function findNice() {
  var list = ['/bin/nice', '/usr/bin/nice'];
  for (var i = 0; i < list.length; i++) if (fs.existsSync(list[i])) return list[i];
  return null;
}

/*
 * Starts a worker for job on a lane, through children.launch like every
 * child process. cb(err, result) once, err a code object. Returns a handle
 * whose cancel() kills the whole process group.
 */
function runWorker(job, lane, cb) {
  var w = { job: job, lane: lane, proc: null, pids: [], startedAt: nowMs(), done: false, cancelled: false, timer: null,
    lines: 0, linesAt: 0, dropped: 0, rss: 0 };
  function end(err, result) {
    if (w.done) return;
    w.done = true;
    job.peak = w.rss;
    clearTimeout(w.timer);
    killGroup(w);
    if (running[lane] === w) running[lane] = null;
    stopMonitorIfIdle();
    cb(err, result);
  }
  w.end = end;
  w.cancel = function (code) { w.cancelled = true; end({ code: code || 'cancelled' }); };
  running[lane] = w;
  launchFn(function () {
    if (w.done) return;
    var args = ['--max_old_space_size=' + (job.heapMb || HEAP_MB[lane]), workerPath];
    var bin = nodePath;
    if (niceBin) { args = ['-n', '19', nodePath].concat(args); bin = niceBin; }
    var child;
    try {
      var run = require('./children').withoutInherited(bin, args);
      child = spawn(run.cmd, run.args, { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { return end({ code: 'spawn' }); }
    w.proc = child;
    w.pids = [child.pid];
    var rest = '';
    child.stdout.on('data', function (d) {
      rest += d;
      if (rest.length > STDOUT_LINE_MAX * 4) { rest = ''; w.dropped++; }
      var i;
      while ((i = rest.indexOf('\n')) !== -1) {
        var line = rest.slice(0, i);
        rest = rest.slice(i + 1);
        onLine(line);
      }
    });
    // The worker's own log lines carry codes and file names only; kept short.
    child.stderr.on('data', function (d) { console.error('iptv: worker: ' + String(d).slice(0, 300).replace(/\s+$/, '')); });
    child.on('error', function () { end({ code: 'spawn' }); });
    child.on('exit', function (code, signal) {
      if (!w.done) end({ code: signal ? 'killed' : 'exited' });
    });
    child.stdin.on('error', function () {});
    if (requestGapMs !== null) job.requestGapMs = requestGapMs;
    if (allowLoopback) job.allowLoopback = true;
    // Kept open: the worker exits when it closes, as when the server dies.
    child.stdin.write(JSON.stringify(job) + '\n');
    w.timer = setTimeout(function () { end({ code: 'timeout' }); }, WALL_MS[job.type] || 10 * MINUTE);
    startMonitor();
  });
  function onLine(line) {
    var t = nowMs();
    if (t - w.linesAt > 1000) { w.linesAt = t; w.lines = 0; }
    if (line.length > STDOUT_LINE_MAX || ++w.lines > STDOUT_LINES_PER_S) { w.dropped++; return; }
    var msg;
    try { msg = JSON.parse(line); } catch (e) { w.dropped++; return; }
    if (!msg || typeof msg !== 'object') return;
    if (typeof msg.child === 'number' && msg.child > 1 && w.pids.length < 16) w.pids.push(msg.child);
    else if (msg.progress) w.progress = msg.progress;
    else if (msg.done) end(null, msg);
    else if (msg.error) end(sanitiseError(msg.error));
  }
  return w;
}

function sanitiseError(e) {
  var out = { code: typeof e.code === 'string' && /^[a-z\-]{1,30}$/.test(e.code) ? e.code : 'failed' };
  if (typeof e.status === 'number' && e.status >= 100 && e.status < 600) out.status = e.status;
  if (typeof e.retryAfter === 'number' && e.retryAfter > 0) out.retryAfter = Math.min(86400, e.retryAfter);
  if (typeof e.detail === 'string' && /^[a-zA-Z0-9 .\-_]{1,40}$/.test(e.detail)) out.detail = e.detail;
  return out;
}

function killGroup(w) {
  if (!w.proc) return;
  try { process.kill(-w.proc.pid, 'SIGKILL'); } catch (e) {
    try { w.proc.kill('SIGKILL'); } catch (e2) {}
  }
  // Closing stdin tells a worker that missed the signal to go.
  try { w.proc.stdin.end(); } catch (e) {}
}

// ---------------------------------------------------------------- memory

function startMonitor() {
  if (monitorTimer) return;
  monitorTimer = setInterval(measure, 1000);
}

function stopMonitorIfIdle() {
  if (running.background || running.interactive || !monitorTimer) return;
  clearInterval(monitorTimer);
  monitorTimer = null;
}

// RSS in bytes of each pid, summed; a pid gone counts nothing.
function groupRss(pids, cb) {
  var left = pids.length, total = 0;
  if (!left) return cb(0);
  pids.forEach(function (pid) {
    fs.readFile(path.join(procDir, String(pid), 'statm'), 'utf8', function (err, text) {
      if (!err) total += (parseInt(String(text).split(' ')[1], 10) || 0) * 4096;
      if (--left === 0) cb(total);
    });
  });
}

function memAvailable(cb) {
  fs.readFile(path.join(procDir, 'meminfo'), 'utf8', function (err, text) {
    if (err) return cb(null);
    var m = /MemAvailable:\s+(\d+)\s*kB/.exec(text);
    var t = /MemTotal:\s+(\d+)\s*kB/.exec(text);
    memoryRead.available = m ? +m[1] * KB : null;
    if (t) memoryRead.total = +t[1] * KB;
    cb(memoryRead.available, memoryRead.total);
  });
}

/*
 * Once a second while a worker runs. A lane over its share, the two over the
 * total, or the TV short of memory: the background job goes first, cancelled
 * and queued again, since it can run later; a search over its own share
 * fails with memory.
 */
function measure() {
  var bg = running.background, ia = running.interactive;
  if (!bg && !ia) return stopMonitorIfIdle();
  groupRss(bg ? bg.pids : [], function (bgRss) {
    groupRss(ia ? ia.pids : [], function (iaRss) {
      memAvailable(function (avail, total) {
        if (bg && !bg.done) bg.rss = Math.max(bg.rss, bgRss);
        if (ia && !ia.done) ia.rss = Math.max(ia.rss, iaRss);
        var mode = bg && !bg.done ? bg.job.memoryMode : memory.ECONOMY;
        var state = avail !== null ? memory.pressure(avail, total, lowCount, mode) : { count: 0, stop: false };
        var low = state.stop;
        lowCount = low ? 0 : state.count;
        if (low) memoryWaitUntil = nowMs() + MEMORY_BACKOFF_MS;
        if (ia && !ia.done && iaRss > BUDGET.interactive) {
          console.error('iptv: search used ' + Math.round(iaRss / MB) + ' MB; stopped');
          ia.end({ code: 'memory' });
          ia = null;
        }
        if (bg && !bg.done && bgRss > BUDGET.background) {
          console.error('iptv: ' + bg.job.type + ' job used ' + Math.round(bgRss / MB) + ' MB; stopped');
          bg.end({ code: 'memory' });
        } else if (bg && !bg.done && (low || (ia && bgRss + iaRss > BUDGET.total))) {
          console.error('iptv: ' + bg.job.type + ' job set aside: ' + (low ? 'the TV is short of memory' : 'a search needs the room'));
          bg.requeue = true;
          bg.end({ code: 'requeue' });
        } else if (ia && !ia.done && low) {
          ia.end({ code: 'memory' });
        }
      });
    });
  });
}

// ---------------------------------------------------------------- disk

// What df says is free where the snapshots live: node 0.12 has no statfs. '-k': KB; '-i': files.
function dfFree(what, cb) {
  launchFn(function () {
    execFile('df', [what, dir], { timeout: 5000 }, function (err, out) {
      if (err) return cb(null);
      var lines = String(out).replace(/\s+$/, '').split('\n');
      var cols = lines[lines.length - 1].split(/\s+/);
      var avail = parseInt(cols[cols.length - 3], 10);
      cb(avail >= 0 ? avail : null);
    });
  });
}

function freeBytes(cb) { dfFree('-k', function (kb) { cb(kb === null ? null : kb * 1024); }); }

/*
 * Before a job writes a candidate: room for it, the snapshots kept, and a
 * margin. Downloads are parsed as they arrive rather than saved, so a
 * candidate is the job's only output: a playlist's is guessed from the last
 * one (or 40 MB), a guide's 20 MB.
 */
function hasRoom(job, cb) {
  var need = DISK_SPARE + MIN_JOB_DISK;
  freeBytes(function (free) {
    // Unknown free space is no space: every job runs with a finite allowance.
    lastDiskCheck = { at: nowMs(), ok: free !== null && free >= need, free: free, need: need };
    // The worker stops with 'disk' once it has written all but the margin.
    if (free !== null) job.diskLimit = Math.max(0, free - DISK_SPARE);
    if (!lastDiskCheck.ok) return cb(false);
    // A df with no count of files says nothing against it.
    dfFree('-i', function (files) {
      if (files !== null && files < FILES_SPARE) lastDiskCheck.ok = false;
      cb(lastDiskCheck.ok);
    });
  });
}

// ---------------------------------------------------------------- jobs

function stamp() { return nowMs().toString(36) + crypto.randomBytes(2).toString('hex'); }

function sourceOf(p) {
  if (p.kind === 'hdhomerun') return { kind: p.kind, server: p.server };
  if (p.kind === 'enigma2') return { kind: 'enigma2', server: p.server, user: p.user || '', pass: p.pass || '' };
  if (p.kind === 'radiobrowser') return { kind: 'radiobrowser', url: p.url };
  return p.kind === 'xtream' ? { kind: 'xtream', server: p.server, user: p.user, pass: p.pass } : { kind: 'm3u', url: p.url };
}

// Empty fields keep saved links on edit. An explicit empty string removes
// a slot. Only the presence of each link goes back to the dashboard.
function extraGuideLinks(body, p) {
  var links = p && p.extraGuides ? p.extraGuides.slice() : [];
  if (body.extraGuides === undefined) return links;
  if (!Array.isArray(body.extraGuides) || body.extraGuides.length > 3) return null;
  for (var i = 0; i < body.extraGuides.length; i++) {
    var value = body.extraGuides[i];
    if (value === null) continue;
    if (typeof value !== 'string' || value.length > 2048 || (value && !httpUrl(value))) return null;
    links[i] = value;
  }
  return links;
}

/*
 * Where the guide comes from: the owner's link, else the playlist's own. An
 * Xtream login has its whole guide as XMLTV too, read every six hours once
 * the lineup has more than favourites, whose short EPG (a request a channel)
 * is read every half hour, or one of them has an entry chosen from it, or
 * while the panel answers none of those requests (epgDown): one gave a 500 to
 * each, with its XMLTV guide in order. whole: with it in any case, for the
 * owner to choose from.
 */
function guideUrls(p, whole) {
  var out = [], extra = (p.extraGuides || []).filter(function (url) { return !!url; }), feeds = extra.map(guidesLib.feedOf);
  function needsWhole(c) {
    var entry = guideEntry(c);
    return !c.fav || !!entry && feeds.indexOf(entry.feed) === -1;
  }
  if (p.guide) out.push(p.guide);
  if (!p.guide && p.kind === 'xtream' && p.server && (whole || epgDown(p) || lineupOf(p.id).some(needsWhole))) {
    out.push(p.server + '/xmltv.php?username=' + encodeURIComponent(p.user) + '&password=' + encodeURIComponent(p.pass));
  }
  var cur = current[p.id] || {};
  if (!p.guide && cur.snap) {
    try {
      String(fs.readFileSync(path.join(plDir(p.id), cur.snap, 'guides.txt'), 'utf8')).split('\n').slice(0, 4).forEach(function (u) {
        if (/^https?:\/\/[^\s@]+$/i.test(u)) out.push(u);
      });
    } catch (e) {}
  }
  return out.slice(0, 4 - extra.length).concat(extra).filter(function (url, i, list) { return list.indexOf(url) === i; });
}

// Whether an Xtream channel has the panel's short EPG: a favourite with no entry chosen for it.
function shortEpg(c) { return !!c.fav && !guideEntry(c); }

function epgDown(p) { return p.kind === 'xtream' && !p.guide && !!(p.state && p.state.epgDown); }

function hasEpg(p) {
  // An Enigma2 receiver has its own guide, for every channel of the lineup.
  if (p.kind === 'enigma2') return !p.guide && guideChannels(p.id).length > 0;
  return p.kind === 'xtream' && !p.guide && guideChannels(p.id).some(shortEpg);
}

// The job a type needs for a playlist, with its candidate's directory.
function makeJob(type, p) {
  var cur = current[p.id] || {};
  var job = { type: type, pl: p.id, generation: p.generation, ua: 'Glasshouse/' + version, clients: clientsFn(),
    rssLimit: BUDGET.background };
  var prefix = { playlist: 'snap', select: 'sel', guide: 'guide', epg: 'guide', nownext: 'nn' }[type];
  job.name = prefix + '-' + p.generation + '-' + stamp();
  job.tmp = path.join(plDir(p.id), job.name);
  if (type === 'playlist') {
    job.source = sourceOf(p);
    if (p.kind === 'm3u') job.source.name = p.label;
    // A country's most played stations change daily: those in the lineup are read with them in any case.
    if (p.kind === 'radiobrowser' && !p.stations) {
      job.keep = lineupLib.trackedKeys(selection, p.id).map(function (k) { return { key: k.key, name: k.name }; });
    }
    job.prev = cur.snap ? path.join(plDir(p.id), cur.snap) : null;
  } else if (type === 'select') {
    if (!cur.snap) return null;
    job.snap = path.join(plDir(p.id), cur.snap);
    job.snapName = cur.snap;
    job.prevSel = cur.sel ? path.join(plDir(p.id), cur.sel) : null;
    job.selGeneration = selection.generation;
    job.keys = lineupLib.trackedKeys(selection, p.id);
    job.groups = lineupLib.groupSectionsOf(selection, p.id);
    job.favs = favouritesOf(p.id).map(function (c) { return c.key; });
    // Its picons are behind its login.
    if (p.kind === 'enigma2') job.source = sourceOf(p);
    if (!job.keys.length && !job.groups.length && !cur.sel) return null;
  } else if (type === 'guide' || type === 'epg') {
    var added = cache.added[p.id];
    if (!added) return null;
    job.selGuides = JSON.stringify(selection.guides);
    var inLineup = guideChannels(p.id);
    var asJob = function (c) {
      var a = added.channels[c.key];
      return { key: c.key, logo: !!a.logo && !a.guideLogo, epgId: a.epgId || '', name: a.name || '', group: a.group || '', shift: a.shift || 0, fav: !!c.fav,
        choice: guideEntry(c) };
    };
    job.prevGuide = cur.guide ? path.join(plDir(p.id), cur.guide) : null;
    // Days of archive by channel: their guide keeps the past programmes that can still be played.
    job.archive = {};
    inLineup.forEach(function (c) { if (added.channels[c.key].archive > 0) job.archive[c.key] = added.channels[c.key].archive; });
    if (type === 'guide') {
      job.channels = inLineup.map(asJob);
      job.urls = guideUrls(p, !guideUrls(p).length);
      if (!job.urls.length) return null;
    } else {
      if (p.kind !== 'xtream' && p.kind !== 'enigma2') return null;
      if (p.kind === 'enigma2') {
        job.channels = inLineup.map(asJob);
        job.carry = [];
      } else {
        // One with an entry chosen for it keeps the programmes the guide gave it.
        job.channels = inLineup.filter(shortEpg).map(asJob);
        job.carry = inLineup.filter(function (c) { return !shortEpg(c); }).map(function (c) { return c.key; });
      }
      job.source = sourceOf(p);
    }
    if (!job.channels.length) return null;
  } else if (type === 'nownext') {
    if (!cur.guide) return null;
    job.guide = path.join(plDir(p.id), cur.guide);
  }
  return job;
}

/*
 * Background: one at a time, in order, a job of a kind for a playlist only
 * once in the queue. user: asked for by the owner, so it runs before the
 * schedule's and is not held for the catch-up.
 */
function enqueue(type, id, user) {
  for (var i = 0; i < queue.length; i++) {
    if (queue[i].type === type && queue[i].pl === id) {
      if (user) queue[i].user = true;
      return pump();
    }
  }
  var bg = running.background;
  if (bg && bg.job.type === type && bg.job.pl === id && type !== 'select') return;
  // A batch of logos gives way to an edit the owner is waiting to see; tick fetches them later.
  if (user && type === 'select' && bg && bg.job.type === 'select' && bg.job.pl === id && !bg.job.user) bg.cancel('superseded');
  var item = { type: type, pl: id, user: !!user, at: nowMs() };
  if (user) {
    var j = 0;
    while (j < queue.length && queue[j].user) j++;
    queue.splice(j, 0, item);
  } else queue.push(item);
  pump();
}

function leaseLive() { return nowMs() < leaseUntil; }

// Due since when, for the lease's limit: a job of the schedule's.
function overdueBy(item) {
  var p = playlist(item.pl);
  if (!p || !p.due) return 0;
  var due = item.type === 'playlist' ? p.due.playlist : item.type === 'guide' ? p.due.guide : item.type === 'epg' ? p.due.epg : 0;
  return due ? nowMs() - due : 0;
}

var pumpTimer = null;
function pump() {
  if (pumpTimer || running.background || !queue.length || !started) return;
  // Starting is checked on the next turn, so a burst of enqueues makes one start.
  pumpTimer = setTimeout(function () {
    pumpTimer = null;
    startNext();
  }, 0);
}

function startNext() {
  if (running.background || !queue.length) return;
  var item = queue[0];
  var p = playlist(item.pl);
  if (!p) { queue.shift(); return pump(); }
  if (p.loginRefused && item.type !== 'select' && item.type !== 'nownext') { queue.shift(); return pump(); }
  if (leaseLive() && !item.user && overdueBy(item) < LEASE_HOLD_MAX_MS) {
    waitingReason = 'playing';
    return retryLater(30000);
  }
  var job = makeJob(item.type, p);
  if (!job) { queue.shift(); return pump(); }
  memAvailable(function (avail, total) {
    if (running.background || queue[0] !== item) return pump();
    var waited = memoryWaitUntil - nowMs();
    var how = lastPlan = planFor(item, p, avail, total);
    if (waited > 0 || !how.start) {
      waitingReason = 'memory';
      return retryLater(waited > 0 ? waited : MEMORY_BACKOFF_MS);
    }
    job.memoryMode = how.mode;
    job.heapMb = how.heapMb;
    if (how.fallback) console.log('iptv: ' + job.type + ' for ' + p.id + ' runs in economy: ' + Math.round(avail / MB) + ' MB available');
    hasRoom(job, function (ok) {
      if (running.background || queue[0] !== item) return pump();
      if (!ok) {
        waitingReason = 'disk';
        changed();
        return retryLater(5 * MINUTE);
      }
      waitingReason = null;
      queue.shift();
      if (job.type === 'select') {
        selectStarted[p.id] = nowMs();
        // An owner's edit is shown at once: a few new logos now, the rest by the jobs after (tick).
        job.logoBudget = item.user ? USER_SELECT_LOGOS : how.logos;
        job.user = !!item.user;
      }
      console.log('iptv: ' + job.type + ' for ' + p.id + ' started');
      changed();
      runWorker(job, 'background', function (err, result) {
        finished(job, err, result, item);
        pump();
      });
    });
  });
}

var retryTimer = null;
function retryLater(ms) {
  if (retryTimer) return;
  retryTimer = setTimeout(function () { retryTimer = null; pump(); }, ms);
}

// Chosen from the TV's memory, not by the owner: Normal still runs a job as Economy when memory is short.
function memoryMode() {
  return memory.defaultMode(memoryRead.total);
}

// How a queued job should run, from the mode, its last peak and the list's size.
function planFor(item, p, avail, total) {
  var meta = cache.meta[p.id];
  var sized = item.type === 'playlist' || item.type === 'select';
  return memory.plan({ mode: memoryMode(), total: total, available: avail, user: item.user,
    peak: p.peak && p.peak[item.type] || 0,
    channels: sized && meta && meta.channels || 0 });
}

// A background job's end: published, or the last good one kept.
function finished(job, err, result, item) {
  var p = playlist(job.pl);
  var dropCandidate = function () { rmTree(job.tmp); };
  if (err && err.code === 'requeue') {
    dropCandidate();
    queue.unshift(item);
    return changed();
  }
  // Stopped with the server, or with its playlist: nothing went wrong with the provider.
  if (err && (err.code === 'cancelled' || err.code === 'superseded')) return dropCandidate();
  if (!p || p.generation !== job.generation) {
    // Removed or edited while it ran: not this playlist's any more.
    dropCandidate();
    if (p) enqueue(job.type, p.id, item.user);
    return changed();
  }
  var cur = current[p.id] = current[p.id] || {};
  var t = nowMs();
  p.state = p.state || {};
  p.due = p.due || {};
  if (err) {
    dropCandidate();
    console.error('iptv: ' + job.type + ' for ' + p.id + ' failed: ' + err.code + (err.status ? ' ' + err.status : ''));
    // A worker that died on the smaller heap has the full one next time.
    if (job.memoryMode === memory.ECONOMY && (err.code === 'exited' || err.code === 'killed')) {
      p.peak = p.peak || {};
      p.peak[job.type] = memory.DIED_PEAK;
    }
    var kind = job.type === 'playlist' ? 'playlist' : job.type === 'guide' || job.type === 'epg' ? 'guide' : null;
    if (job.type === 'epg' && err.code === 'epg' && p.kind === 'xtream' && !p.guide) {
      // Every channel's request failed: the XMLTV guide stands in, and has the error if it fails too.
      var known = epgDown(p);
      p.state.epgDown = t;
      p.due.epg = t + EPG_DOWN_EVERY_MS;
      if (!known) enqueue('guide', p.id);
    } else if (kind) {
      var st = p.state[kind] = p.state[kind] || {};
      st.error = { code: err.code, at: t };
      if (err.status) st.error.status = err.status;
      st.step = Math.min((st.step || 0) + 1, BACKOFF_MS.length);
      var wait = BACKOFF_MS[st.step - 1];
      if (err.retryAfter) wait = Math.max(wait, err.retryAfter * 1000);
      p.due[job.type === 'playlist' ? 'playlist' : job.type] = t + wait;
      // A refused login stops every job for it until the owner edits or
      // refreshes: panels block an address after repeated failures. Not for
      // a guide read only to choose from: the panel gives the rest.
      if (err.code === 'login' && (job.type !== 'guide' || guideUrls(p).length)) p.loginRefused = true;
    }
    // The storage may be what failed the job: that is no reason to stop.
    try { saveConfig(); } catch (e) { console.error('iptv: could not save its settings: ' + (e.code || e.message)); }
    return changed();
  }
  if (job.type === 'select' && cur.snap !== job.snapName) { dropCandidate(); enqueue('select', p.id); return changed(); }
  /*
   * The pointer on disk is written first, and only then is the candidate
   * published here: a pointer that could not be written leaves the last
   * accepted files in use, and kept from collection, here and after a restart.
   */
  var next = { snap: cur.snap || null, sel: cur.sel || null, guide: cur.guide || null, nownext: cur.nownext || null,
    selGeneration: typeof cur.selGeneration === 'number' ? cur.selGeneration : -1 };
  if (job.type === 'playlist') next.snap = job.name;
  else if (job.type === 'select') { next.sel = job.name; next.selGeneration = job.selGeneration; }
  else if (job.type === 'guide' || job.type === 'epg') { next.guide = job.name; next.nownext = null; }
  else if (job.type === 'nownext') next.nownext = job.name;
  try {
    mkdirs(plDir(p.id));
    writeSecret(path.join(plDir(p.id), 'current.json'), next);
  } catch (e) {
    dropCandidate();
    console.error('iptv: ' + job.type + ' for ' + p.id + ' not published: ' + (e.code || 'write failed'));
    var failKind = job.type === 'playlist' ? 'playlist' : job.type === 'guide' || job.type === 'epg' ? 'guide' : null;
    if (failKind) p.state[failKind] = { ok: p.state[failKind] && p.state[failKind].ok || null, step: 1, error: { code: 'disk', at: t } };
    p.due[job.type === 'playlist' ? 'playlist' : job.type] = t + BACKOFF_MS[0];
    try { saveConfig(); } catch (e2) {}
    return changed();
  }
  var addedBefore = cache.added[p.id];
  current[p.id] = next;
  if (job.peak) {
    p.peak = p.peak || {};
    p.peak[job.type] = job.peak;
  }
  if (job.type === 'playlist') {
    p.state.playlist = { ok: t, step: 0, error: null };
    p.due.playlist = nextRead(p, t);
    // A refreshed list: clear transient health flags (new URLs may work) and re-read added channels.
    clearTransientHealth(p.id);
    // Read again for a channel that would not play: its new address is wanted now.
    enqueue('select', p.id, !!item.fresh);
  } else if (job.type === 'select') {
    var added = readSmall(path.join(job.tmp, 'added.json'), ADDED_MAX);
    if (added) applyRematch(p.id, added);
    refreshCache(p.id);
    /*
     * Guide data for channels new to the lineup. A job that only fetched
     * more logos, or a daily refresh that changed nothing, leaves the guide
     * to its schedule: an XMLTV guide can take twenty minutes to read.
     */
    var newChannels = !p.due.guide || !addedBefore || Object.keys(added && added.channels || {}).some(function (k) { return !addedBefore.channels[k]; }) ||
      // One back in the lineup, whose entry had it looked up all along.
      item.user && guideUnread(p).length > 0;
    if (newChannels || !cur.guide) {
      if (hasEpg(p) && !epgDown(p)) enqueue('epg', p.id);
      if (guideUrls(p).length) enqueue('guide', p.id);
    }
  } else if (job.type === 'guide' || job.type === 'epg') {
    p.state.guide = { ok: t, step: 0, error: null, source: job.type };
    if (job.type === 'epg') delete p.state.epgDown;
    // Refreshing XMLTV must not postpone the retry of a failed short EPG.
    if (!epgDown(p)) p.due.epg = t + (p.kind === 'enigma2' ? ENIGMA2_EPG_EVERY_MS : EPG_EVERY_MS);
    if (job.type === 'guide' || !guideUrls(p).length) p.due.guide = t + GUIDE_EVERY_MS;
  }
  try { saveConfig(); } catch (e) { console.error('iptv: could not save its settings: ' + (e.code || e.message)); }
  refreshCache(p.id);
  // The selection changed while it ran: once more.
  if (job.type === 'select' && job.selGeneration !== selection.generation) enqueue('select', p.id, item.user);
  if (job.selGuides && job.selGuides !== JSON.stringify(selection.guides) && guideUnread(p).length) readGuides(p);
  console.log('iptv: ' + job.type + ' for ' + p.id + ' published' + (job.peak ? ', peak ' + Math.round(job.peak / MB) + ' MB' : ''));
  changed();
}

/*
 * How often the owner had an M3U link read again, in hours; without a choice,
 * each night. Some providers put an address in each channel's link that stops
 * working after a few hours.
 */
var READ_HOURS = [1, 3, 6, 12];
function nextRead(p, t) {
  return p.kind === 'm3u' && READ_HOURS.indexOf(p.readHours) !== -1 ? t + p.readHours * HOUR : nextDaily(t);
}

/*
 * A channel that would not play: its playlist is read again, for an address
 * that works, as it may have changed since. Once an hour at most, and not for
 * one read in the last ten minutes: a channel can be off the air.
 */
var FRESH_EVERY_MS = HOUR, FRESH_AGE_MS = 10 * MINUTE;
var freshAt = {};
function readAfterFailure(p) {
  var t = nowMs(), ok = p.state && p.state.playlist && p.state.playlist.ok || 0;
  if (p.kind !== 'm3u' || t - ok < FRESH_AGE_MS || t - (freshAt[p.id] || -FRESH_EVERY_MS) < FRESH_EVERY_MS) return;
  freshAt[p.id] = t;
  console.log('iptv: ' + p.id + ' is read again, as a channel would not play');
  enqueue('playlist', p.id, true);
  queue.forEach(function (q) { if (q.pl === p.id && q.type === 'playlist') q.fresh = true; });
}

// Daily, between 03:00 and 05:00 local time, at a minute of its own.
function nextDaily(t) {
  var d = new Date(t);
  d.setHours(3, Math.floor(Math.random() * 120), 0, 0);
  if (d.getTime() <= t + HOUR) d.setDate(d.getDate() + 1);
  return d.getTime();
}

// Keys a refresh moved (an entry's token rotated) follow, in the lineup's place.
function applyRematch(id, added) {
  if (!lineupLib.applyRematch(selection, id, added.rematch || {})) return;
  lineupChanged();
  // Not saved now, it is applied again when the state is next read (loadState).
  try { saveSelection(); } catch (e) { console.error('iptv: could not save the moved channels: ' + (e.code || e.message)); }
}

// ---------------------------------------------------------------- interactive

// One page boundary, never the results. Keep the same country order while
// paging, even when a channel from a new country was just added.
var nextSearch = null;
function prepareSearch(job, q) {
  job.q = q;
  var key = JSON.stringify([job.snap, q, job.region, job.group, job.quality, job.size, job.hidden]);
  if (nextSearch && job.page === nextSearch.page && key === nextSearch.key) {
    job.after = nextSearch.after;
    job.near = nextSearch.near;
  } else job.near = ownRegions(job.pl);
  return key;
}

/*
 * Browse and search for the dashboard and Home's add panel: one at a time,
 * the newest replacing a running one. cb(err, doc).
 */
function interactive(type, id, opts, cb) {
  var p = playlist(id);
  if (!p) return cb({ code: 'no-playlist' });
  var cur = current[id] || {};
  if (!cur.snap) return cb({ code: p.state && p.state.playlist && p.state.playlist.error ? 'no-snapshot' : 'not-ready' });
  if (running.interactive) running.interactive.cancel('replaced');
  var qdir = path.join(plDir(id), 'q');
  try { mkdirs(qdir); } catch (e) { return cb({ code: 'disk' }); }
  var out = path.join(qdir, type + '-' + stamp() + '.json');
  var job = { type: type, pl: id, snap: path.join(plDir(id), cur.snap), out: out, rssLimit: BUDGET.interactive };
  if (type === 'browse' || type === 'search') {
    job.group = opts.group;
    job.page = opts.page;
    job.size = opts.size;
    job.quality = opts.quality;
    job.region = opts.region;
    job.hidden = selection.hidden[id] || [];
  }
  var searchKey = type === 'search' ? prepareSearch(job, opts.q) : null;
  if (type === 'find' || type === 'guidelist') {
    if (!cur.guide) return cb({ code: 'no-guide' });
    job.q = opts.q;
    job.guide = path.join(plDir(id), cur.guide);
    job.keys = opts.keys;
    job.channel = opts.channel;
    job.from = opts.from;
  }
  /*
   * The lane is taken now, before the memory check answers: a request
   * arriving meanwhile replaces this one rather than starting beside it, and
   * removing the playlist or stopping cancels it.
   */
  var slot = { job: job, lane: 'interactive', pids: [], done: false, rss: 0 };
  slot.end = function (err) {
    if (slot.done) return;
    slot.done = true;
    if (running.interactive === slot) running.interactive = null;
    cb(err);
  };
  slot.cancel = function (code) { slot.end({ code: code || 'cancelled' }); };
  running.interactive = slot;
  memAvailable(function (avail, total) {
    if (slot.done) return;
    // Handed to the worker, which takes the lane over.
    slot.done = true;
    if (avail !== null && avail < memory.floor(total, memory.ECONOMY)) {
      // The search goes ahead of the background job, which waits its turn again.
      var bg = running.background;
      if (bg) { bg.requeue = true; bg.end({ code: 'requeue' }); }
    }
    runWorker(job, 'interactive', function (err, result) {
      if (err) { fs.unlink(out, function () {}); return cb(err); }
      var doc = readSmall(out, 96 * 1024);
      fs.unlink(out, function () {});
      if (!doc) return cb({ code: 'failed' });
      if (searchKey && result.after) nextSearch = { key: searchKey, page: job.page + 1, after: result.after, near: job.near };
      cb(null, doc);
    });
  });
}

// ---------------------------------------------------------------- schedule

function tick() {
  if (!ready) return;
  if (iptvLogos.due()) iptvLogos.want(tuner.withoutLogo());
  var t = nowMs();
  config.playlists.forEach(function (p) {
    if (p.loginRefused) return;
    var cur = current[p.id] || {};
    var due = p.due || {};
    // Never read, or due: a failure's backoff holds a first read back too.
    if (!due.playlist || t >= due.playlist) return enqueue('playlist', p.id);
    if (!cur.snap) return;
    var used = lineupLib.usesPlaylist(selection, p.id);
    if ((used || cur.sel) && cur.selGeneration !== selection.generation) enqueue('select', p.id);
    var added = cache.added[p.id];
    if (!added) return;
    // Logos left for the next job: fetched a batch at a time.
    var selecting = (running.background && running.background.job.type === 'select' && running.background.job.pl === p.id) ||
      queue.some(function (q) { return q.type === 'select' && q.pl === p.id; });
    if (added.logosLeft > 0 && !selecting && cur.selGeneration === selection.generation && t - (selectStarted[p.id] || 0) > MINUTE) enqueue('select', p.id);
    if (guideUrls(p).length && (!due.guide || t >= due.guide)) enqueue('guide', p.id);
    if (hasEpg(p) && (!due.epg || t >= due.epg)) enqueue('epg', p.id);
    var nn = cache.nownext[p.id];
    if (cur.guide && (!nn || t >= (nn.refreshAt || nn.to - HOUR))) enqueue('nownext', p.id);
  });
}

// The short now and next window can expire while the TV is off. Rebuild it
// from the saved schedule while provider requests wait for the catch-up.
function resumeGuide() {
  var t = nowMs();
  config.playlists.forEach(function (p) {
    var cur = current[p.id] || {}, nn = cache.nownext[p.id];
    if (!cur.guide || p.loginRefused || !lineupLib.usesPlaylist(selection, p.id)) return;
    if (!nn || !nn.ch || !(nn.from <= t && t < nn.to)) enqueue('nownext', p.id);
  });
}

// Overdue provider jobs run once, a few minutes after the start or a wake.
function catchUp(ms) {
  ready = false;
  clearTimeout(catchupTimer);
  var wait = typeof ms === 'number' ? ms : catchupMs !== null ? catchupMs : CATCHUP_MIN_MS + Math.random() * (CATCHUP_MAX_MS - CATCHUP_MIN_MS);
  catchupTimer = setTimeout(function () { ready = true; tick(); }, wait);
}

/*
 * Unreferenced candidates go after a minute (a reader may still have one
 * open), as do browse and search results left behind.
 */
function gc() {
  config.playlists.forEach(function (p) {
    var d = plDir(p.id), cur = current[p.id] || {};
    var keep = {};
    ['snap', 'sel', 'guide', 'nownext'].forEach(function (k) { if (cur[k]) keep[cur[k]] = true; });
    ['background', 'interactive'].forEach(function (lane) {
      var w = running[lane];
      if (w && w.job.pl === p.id && w.job.name) keep[w.job.name] = true;
    });
    fs.readdir(d, function (err, names) {
      (names || []).forEach(function (n) {
        if (n === 'current.json' || keep[n]) return;
        var full = path.join(d, n);
        fs.stat(full, function (e, st) {
          if (e || nowMs() - st.mtime.getTime() < GC_AGE_MS) return;
          if (n === 'q') {
            fs.readdir(full, function (e2, files) {
              (files || []).forEach(function (f) {
                fs.stat(path.join(full, f), function (e3, s3) {
                  if (!e3 && nowMs() - s3.mtime.getTime() > GC_AGE_MS) fs.unlink(path.join(full, f), function () {});
                });
              });
            });
            return;
          }
          if (/^(snap|sel|guide|nn)-/.test(n) || /\.tmp$/.test(n)) rmTree(full);
        });
      });
    });
  });
  // Directories of playlists that are gone.
  fs.readdir(dir, function (err, names) {
    (names || []).forEach(function (n) {
      if (/^p[0-9a-f]{6,12}$/.test(n) && !playlist(n)) rmTree(path.join(dir, n));
    });
  });
}

// ---------------------------------------------------------------- now and next

/*
 * Now and next for each added channel, worked out at each request from the
 * published window, with a timer at the next programme boundary so Home is
 * told to redraw on time.
 */
// [now or null, next] of a channel's programmes, or null where neither is known.
function nowAndNext(list, t, withDescription) {
  var now = null, next = null;
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    if (p[1] <= t) continue;
    if (p[0] <= t) { now = p; continue; }
    if (!next) { next = p; }
  }
  if (!now && !next) return null;
  var entry = [];
  entry.push(!now ? null : withDescription ? { start: now[0], end: now[1], title: now[2], desc: now[3] || '' }
    : { start: now[0], end: now[1], title: now[2] });
  if (next) entry.push({ start: next[0], end: next[1], title: next[2] });
  return entry;
}

// The same for the TV's own channels on the dashboard's cards, by key: read from the TV when asked for.
function tunerGuide(keys, cb) {
  tuner.nowNextOf(keys, function (ch) {
    var t = nowMs(), out = {};
    Object.keys(ch).forEach(function (key) {
      var entry = nowAndNext(ch[key], t);
      if (entry) out[tuner.ID + ':' + key] = entry;
    });
    cb({ ok: true, guide: out });
  });
}

function nowNext() {
  var t = nowMs(), out = {}, nextChange = null;
  var lu = getLineup();
  lu.channels.concat(lu.favourites.filter(function (c) { return !lu.byId[c.id]; })).forEach(function (c) {
    var list = programmesOf(listingsFrom(c) || c);
    var entry = list && nowAndNext(list, t);
    if (!entry) return;
    out[c.pl + ':' + c.key] = entry;
    var boundary = entry[0] ? entry[0].end : entry[1].start;
    if (boundary && (!nextChange || boundary < nextChange)) nextChange = boundary;
  });
  return { guide: out, nextChange: nextChange };
}

function scheduleNowNextTimer() {
  clearTimeout(nownextTimer);
  var nc = nowNext().nextChange;
  if (!nc) return;
  var wait = Math.max(1000, Math.min(nc - nowMs() + 500, 6 * HOUR));
  nownextTimer = setTimeout(function () {
    revision++;
    try { changedFn(); } catch (e) {}
    scheduleNowNextTimer();
  }, wait);
}

// ---------------------------------------------------------------- the row

// The source of a channel that has a stream to play elsewhere, record or search the guide of; the tuner's has none.
function onlineSource(c) {
  return !c.tuner ? c : (c.sources || []).filter(function (s) { return !s.tuner && !s.off; })[0] || null;
}

// A lineup channel as Home and the dashboards show it.
function itemOf(c) {
  var item = { id: c.id, pl: c.pl, key: c.key, name: c.name, group: c.group || '', number: c.number ? String(c.number) : '' };
  if (c.tuner) {
    item.tuner = c.tuner;
    // Never in the page: LG's Live TV alone can show it.
    if (c.lg) item.lg = true;
    if (c.logo) item.logo = tuner.logoUrl(c.logo);
  }
  var added = cache.added[c.pl];
  var a = added && added.channels && added.channels[c.key];
  if (a && a.logo) {
    item.logo = '/api/iptv/logo?pl=' + encodeURIComponent(c.pl) + '&id=' + encodeURIComponent(a.logo);
    // A receiver's picons are full-colour pictures on a transparent box, which Home would draw as white shapes.
    var owner = playlist(c.pl);
    if (a.guideLogo || (owner && owner.kind === 'enigma2')) item.logo += '&look=plate';
  }
  if (c.sources) {
    // On several sources: each by where it comes from, for the owner to choose between.
    item.sources = c.sources.map(function (s) {
      var o = { id: s.id, name: s.name }, p = playlist(s.pl);
      if (s.tuner) o.tuner = s.tuner; else o.label = p ? p.label : '';
      if (s.off) o.off = true;
      return o;
    });
    var epg = listingsFrom(c);
    if (epg) item.epg = epg.tuner ? { pl: epg.pl, key: epg.key, tuner: true } : { pl: epg.pl, key: epg.key };
    var online = c.tuner && onlineSource(c);
    if (online) item.rec = online.id;
    for (var i = 0; !item.logo && i < c.sources.length; i++) {
      if (c.sources[i].id !== c.id && getLineup().byId[c.sources[i].id]) item.logo = itemOf(getLineup().byId[c.sources[i].id]).logo;
    }
    if (!item.logo) delete item.logo;
  }
  if (c.sid) item.sid = c.sid;
  if (c.fav) item.fav = true;
  if (c.renamed) { item.renamed = true; item.provName = c.provName; }
  if (c.missing) item.missing = true;
  if (c.pending) item.pending = true;
  if (c.unplayable) item.unplayable = c.unplayable;
  if (c.dupe) item.dupe = c.dupe;
  // Glasshouse Home asks the PIN for it, while one is set.
  if (c.locked && config.pin) item.locked = true;
  // Days of past programmes the provider keeps, which the guide plays.
  if (c.archive) item.archive = c.archive;
  if (c.catchup) item.catchup = true;
  if (c.radio) item.radio = true;
  // A station's sound format and bitrate, where its source lists them.
  if (c.codec) item.codec = c.codec;
  if (c.bitrate) item.bitrate = c.bitrate;
  return item;
}

// The IPTV row's tiles: the favourites, in their order.
function rowItems() {
  return getLineup().favourites.map(itemOf);
}

/*
 * The whole lineup, for the player, its channel list and the guide on Home,
 * and the dashboards' editors: sections in order and every channel, numbered.
 */
function lineupDoc() {
  var lu = getLineup();
  return {
    ok: true, revision: lineupRevision, cut: lu.cut, max: lineupLib.LIMITS.lineup, maxGroup: lineupLib.LIMITS.group, maxFavourites: lineupLib.LIMITS.favourites, undo: undoStack.length,
    sections: lu.sections.map(function (s) {
      var p = s.pl ? playlist(s.pl) : null;
      var out = { id: s.id, kind: s.kind, name: s.name, from: s.from, start: s.start, end: s.end, count: s.count, state: s.state };
      if (s.kind === 'group') { out.pl = s.pl; out.group = s.group; out.except = s.except; out.playlist = p ? p.label : ''; }
      if (s.clash) out.clash = true;
      if (s.tuner) out.tuner = s.tuner;
      if (s.cut) out.cut = s.cut;
      return out;
    }),
    channels: lu.channels.map(itemOf),
    favourites: lu.favourites.map(function (c) { return c.id; }),
    lists: lu.lists
  };
}

// One line for the row's heading: refreshing, failed or refused.
function rowStatus() {
  var lu = getLineup();
  var out = { count: lu.favourites.length, lineup: lu.channels.length, lineupRevision: lineupRevision, playlists: config.playlists.length,
    tuner: lu.channels.some(function (c) { return !!c.tuner; }), tunerHere: config.tunerHere === true, tunerLogos: config.tunerLogos === true,
    label: null, state: null, since: null, timeshift: timeshiftMode() !== 'off', timeshiftMode: timeshiftMode(), tsFirst: config.tsFirst === true };
  var used = {};
  lu.channels.forEach(function (c) { used[c.pl] = true; });
  var ids = Object.keys(used);
  if (ids.length === 1 && playlist(ids[0])) out.label = playlist(ids[0]).label;
  config.playlists.forEach(function (p) {
    if (!used[p.id] && ids.length) return;
    var bg = running.background;
    if (bg && bg.job.pl === p.id && bg.job.type === 'playlist') { out.state = out.state || 'updating'; out.label = p.label; }
    if (p.loginRefused) { out.state = 'login'; out.label = p.label; return; }
    var st = p.state && p.state.playlist;
    if (st && st.error && out.state !== 'login') {
      out.state = 'failed';
      out.label = p.label;
      out.since = st.ok || null;
    }
  });
  return out;
}

// ---------------------------------------------------------------- api

// The country a Radio Browser source was added for, read back from its link
// for the dashboard's form: '' for the worldwide list, null for any other link.
function radioCountryOf(url) {
  var code = /\/bycountrycodeexact\/([A-Za-z]{2})(?:[?\/]|$)/.exec(url || '');
  if (code) return code[1].toUpperCase();
  return /\/stations\/topclick\//.test(url || '') ? '' : null;
}

function publicPlaylist(p) {
  var meta = cache.meta[p.id] || null, st = p.state || {}, cur = current[p.id] || {};
  var bg = running.background;
  var out = {
    id: p.id, label: p.label, kind: p.kind,
    takeOver: p.kind === 'enigma2' && p.takeOver === true,
    // Whether a tuner's login is saved (never the login itself).
    login: p.kind === 'enigma2' && !!p.user,
    streamPort: p.kind === 'enigma2' ? p.streamPort || 0 : 0,
    transcodePort: p.kind === 'enigma2' ? p.transcodePort || 0 : 0,
    hls: p.kind === 'enigma2' && !!hlsOf(p.id),
    transcoding: p.kind === 'enigma2' && transcodes(p.id),
    host: hostOf(p.kind === 'm3u' ? p.url : p.server),
    readHours: p.kind === 'm3u' ? p.readHours || 0 : 0,
    country: p.kind === 'radiobrowser' ? radioCountryOf(p.url) : null,
    // How many stations were picked one by one (lib/iptv-stations), null for a country's list.
    stations: p.kind === 'radiobrowser' && p.stations ? p.stations.length : null,
    hasGuideLink: !!p.guide,
    extraGuides: (p.extraGuides || []).map(function (url) { return !!url; }),
    channels: meta ? meta.channels : null,
    groups: meta ? meta.groupsTotal : null,
    headers: meta ? meta.headers : 0,
    drm: meta ? meta.drm : 0,
    guideInPlaylist: !!(meta && meta.guideInPlaylist),
    added: lineupOf(p.id).length,
    refreshedAt: st.playlist && st.playlist.ok || null,
    guideAt: st.guide && st.guide.ok || null,
    guideSource: st.guide && st.guide.source || null,
    error: st.playlist && st.playlist.error ? st.playlist.error : null,
    guideError: st.guide && st.guide.error ? st.guide.error : null,
    loginRefused: !!p.loginRefused,
    refreshing: !!(bg && bg.job.pl === p.id && bg.job.type === 'playlist'),
    queued: queue.some(function (q) { return q.pl === p.id && q.type === 'playlist'; }),
    nextRefresh: p.due && p.due.playlist || null,
    ready: !!cur.snap
  };
  if (bg && bg.job.pl === p.id && bg.progress && typeof bg.progress.entries === 'number') out.progress = bg.progress.entries;
  if (meta && meta.account) out.account = meta.account;
  return out;
}

// The TV's two-letter country code as privacy.js records it, or '' when absent or invalid.
var stateRoot = '';
function tvCountry() {
  if (!stateRoot) return '';
  try {
    var cc = fs.readFileSync(path.join(stateRoot, 'country'), 'utf8').trim().toLowerCase();
    return /^[a-z]{2}$/.test(cc) ? cc : '';
  } catch (e) {
    return '';
  }
}

function status() {
  if (memoryRead.total === null) {
    try {
      var total = /MemTotal:\s+(\d+)\s*kB/.exec(fs.readFileSync(path.join(procDir, 'meminfo'), 'utf8'));
      if (total) memoryRead.total = +total[1] * KB;
    } catch (e) {}
  }
  return {
    ok: true,
    country: tvCountry(),
    playlists: config.playlists.map(publicPlaylist),
    selected: selection.favourites.length,
    maxSelected: lineupLib.LIMITS.favourites,
    lineup: getLineup().channels.length,
    maxLineup: lineupLib.LIMITS.lineup,
    lineupRevision: lineupRevision,
    waiting: waitingReason,
    disk: lastDiskCheck.ok ? null : { free: lastDiskCheck.free, need: lastDiskCheck.need },
    memory: { mode: memoryMode(), fallback: !!(lastPlan && lastPlan.fallback),
      available: memoryRead.available, needed: lastPlan ? lastPlan.needed : null },
    tuner: tunerStatus(),
    timeshift: { mode: timeshiftMode(), on: timeshiftMode() !== 'off', stick: timeshift.stickNow() },
    tsFirst: config.tsFirst === true,
    eventZone: typeof config.eventZone === 'number' ? config.eventZone : null,
    health: healthStatus(),
    revision: revision
  };
}

function newId() { return 'p' + crypto.randomBytes(4).toString('hex'); }

// Whether an edit would send the saved login to another server than the one it was saved for.
function keepsLoginElsewhere(body, p, next) {
  if (!p || p.kind !== next.kind || !(p.user || p.pass)) return false;
  var was = urlLib.parse(p.server || ''), now = urlLib.parse(next.server || '');
  if (was.protocol === now.protocol && was.host === now.host) return false;
  return !body.user || (!!p.pass && !body.pass);
}

/*
 * A station picked for a source is wanted in the lineup, so it goes there with
 * no second choosing, and one taken out of the source leaves it. was: those
 * picked before. False where the lineup had no room.
 */
function stationsToLineup(p, was) {
  function idSet(list) { var out = {}; list.forEach(function (s) { out[s.id] = true; }); return out; }
  var before = idSet(was), after = idSet(p.stations), room = true;
  var gone = was.filter(function (s) { return !after[s.id] && getLineup().byId[p.id + ':' + stationsLib.key(s.id)]; });
  var fresh = p.stations.filter(function (s) { return !before[s.id]; });
  if (gone.length) setLineup({ action: 'remove', ids: gone.map(function (s) { return p.id + ':' + stationsLib.key(s.id); }) }, function () {});
  if (fresh.length) {
    setLineup({ action: 'add', channels: fresh.map(function (s) { return { pl: p.id, key: stationsLib.key(s.id), name: s.name }; }) },
      function (r) { room = r.ok; });
  }
  return room;
}

// Stations to pick from by name (q, cc), or those a source has (pl).
function radioStations(query, cb) {
  if (!query.pl) return stationsLib.search(query.q, query.cc, getJsonFn, cb);
  var p = playlist(query.pl);
  cb(p && p.stations ? { ok: true, stations: p.stations } : { ok: false, error: 'no-playlist' });
}

/*
 * add, edit, remove, refresh, refresh-guide. A password is write-only: an edit without one
 * keeps the one stored, but for one that moves the source to another server.
 */
function playlistsAction(body, cb) {
  var action = body && body.action;
  if (action === 'add' || action === 'edit') {
    var p = action === 'edit' ? playlist(body.id) : null;
    if (action === 'edit' && !p) return cb({ ok: false, error: 'no-playlist' });
    if (action === 'add' && config.playlists.length >= MAX_PLAYLISTS) return cb({ ok: false, error: 'too-many' });
    var kind = body.kind === 'xtream' ? 'xtream' : body.kind === 'enigma2' ? 'enigma2' : body.kind === 'm3u' ? 'm3u' : body.kind === 'hdhomerun' ? 'hdhomerun' : body.kind === 'radiobrowser' ? 'radiobrowser' : (p && p.kind);
    if (!kind) return cb({ ok: false, error: 'kind' });
    var label = str(body.label, 40) || (p && p.label) || '';
    var next = { id: p ? p.id : newId(), kind: kind, label: label, generation: p ? (p.generation || 0) + 1 : 1,
      due: {}, state: p ? p.state || {} : {}, loginRefused: false };
    // Radio stations picked one by one, or kept from before where an edit sends neither them nor a link.
    var picked = kind === 'radiobrowser' && (body.stations !== undefined || (!body.url && p && p.stations));
    if (picked) {
      next.stations = body.stations === undefined ? p.stations : stationsLib.chosen(body.stations);
      if (!next.stations) return cb({ ok: false, error: 'stations' });
      next.url = stationsLib.url(next.stations);
      if (!label) next.label = 'Internet Radio';
    } else if (kind === 'm3u' || kind === 'radiobrowser') {
      next.url = body.url !== undefined && body.url !== '' ? httpUrl(body.url) : p && p.kind === kind ? p.url : '';
      if (!next.url) return cb({ ok: false, error: 'url' });
      var every = body.readHours !== undefined ? +body.readHours : p && p.readHours || 0;
      if (every && READ_HOURS.indexOf(every) === -1) return cb({ ok: false, error: 'readHours' });
      if (kind === 'm3u' && every) next.readHours = every;
      if (!label) next.label = kind === 'radiobrowser' ? 'Internet Radio' : hostOf(next.url);
    } else if (kind === 'hdhomerun') {
      next.server = body.server ? enigma2Server(body.server) : p && p.kind === kind ? p.server : '';
      var tunerUrl = urlLib.parse(next.server || '');
      if (tunerUrl.protocol !== 'http:' || !tunerUrl.hostname) return cb({ ok: false, error: 'server' });
      if (!label) next.label = 'HDHomeRun';
    } else if (kind === 'enigma2') {
      /*
       * A receiver's OpenWebif asks for a login only when its owner has set
       * one, so none is not an error. A login is cleared with noLogin (the
       * dashboard's switch turned off); an empty field keeps the one there
       * is, as for an Xtream login. The stream port is asked with the same
       * login once it refuses a channel without one (relayStream).
       */
      next.server = body.server !== undefined && body.server !== '' ? enigma2Server(body.server) : p && p.kind === 'enigma2' ? p.server : '';
      if (!next.server) return cb({ ok: false, error: 'server' });
      next.user = body.user !== undefined && body.user !== '' ? str(body.user, 200) : p && p.kind === 'enigma2' ? p.user || '' : '';
      next.pass = body.pass !== undefined && body.pass !== '' ? str(body.pass, 200) : p && p.kind === 'enigma2' ? p.pass || '' : '';
      if (body.noLogin !== true && keepsLoginElsewhere(body, p, next)) return cb({ ok: false, error: 'login' });
      if (body.noLogin === true) { next.user = ''; next.pass = ''; }
      if (body.login === true && !next.user) return cb({ ok: false, error: 'login' });
      // Whether a channel may take over the tuner showing live TV when none is free (enigma2Free).
      if (body.takeOver === true || (body.takeOver === undefined && p && p.takeOver === true)) next.takeOver = true;
      if (next.pass && !next.user) return cb({ ok: false, error: 'login' });
      /*
       * The bouquets' M3U carries the receiver's main streaming port. Set, it
       * replaces the port in every channel's stream URL (streamUrl).
       */
      if (body.streamPort !== undefined) {
        var sp = body.streamPort === '' || body.streamPort === null ? 0 : portNumber(body.streamPort);
        if (body.streamPort !== '' && body.streamPort !== null && !sp) return cb({ ok: false, error: 'streamPort' });
        next.streamPort = sp;
      } else next.streamPort = p && p.kind === 'enigma2' ? p.streamPort || 0 : 0;
      // The encoder's port where it is not TRANSCODE_PORT (transcodePortOf); emptied, that one again.
      if (body.transcodePort !== undefined) {
        var tp = body.transcodePort === '' || body.transcodePort === null ? 0 : portNumber(body.transcodePort);
        if (body.transcodePort !== '' && body.transcodePort !== null && !tp) return cb({ ok: false, error: 'transcodePort' });
        next.transcodePort = tp;
      } else next.transcodePort = p && p.kind === 'enigma2' ? p.transcodePort || 0 : 0;
      if (p && p.kind === 'enigma2' && p.flip) next.flip = p.flip;
      if (p && p.kind === 'enigma2' && p.transcode) next.transcode = p.transcode;
      if (!label) next.label = hostOf(next.server);
    } else {
      next.server = body.server !== undefined && body.server !== '' ? httpUrl(body.server) : p && p.kind === 'xtream' ? p.server : '';
      if (next.server) next.server = next.server.replace(/\/+(player_api\.php.*|get\.php.*)?$/i, '');
      next.user = body.user !== undefined && body.user !== '' ? str(body.user, 200) : p && p.kind === 'xtream' ? p.user : '';
      next.pass = body.pass !== undefined && body.pass !== '' ? str(body.pass, 200) : p && p.kind === 'xtream' ? p.pass : '';
      if (!next.server) return cb({ ok: false, error: 'server' });
      if (!next.user || !next.pass || keepsLoginElsewhere(body, p, next)) return cb({ ok: false, error: 'login' });
      if (!label) next.label = hostOf(next.server);
      if (p && p.ts) next.ts = p.ts;
      if (p && p.hls) next.hls = p.hls;
    }
    if (body.guide !== undefined) {
      next.guide = body.guide === '' || body.guide === null ? '' : httpUrl(body.guide);
      if (body.guide && !next.guide) return cb({ ok: false, error: 'guide' });
    } else next.guide = p ? p.guide || '' : '';
    var links = extraGuideLinks(body, p);
    if (!links) return cb({ ok: false, error: 'guide' });
    if (links.some(Boolean)) next.extraGuides = links;
    if (p) {
      config.playlists[config.playlists.indexOf(p)] = next;
      queue = queue.filter(function (q) { return q.pl !== next.id; });
      ['background', 'interactive'].forEach(function (lane) {
        if (running[lane] && running[lane].job.pl === next.id) running[lane].cancel();
      });
    } else config.playlists.push(next);
    try { saveConfig(); } catch (e) { return cb({ ok: false, error: 'save' }); }
    if (!current[next.id]) current[next.id] = { snap: null, sel: null, guide: null, nownext: null, selGeneration: -1 };
    // The edited source is read now; the last good snapshot stays until then.
    enqueue('playlist', next.id, true);
    changed();
    var placed = !next.stations || stationsToLineup(next, p && p.stations || []);
    return cb({ ok: true, id: next.id, playlist: publicPlaylist(next), lineupFull: !placed });
  }
  if (action === 'remove') {
    var gone = playlist(body.id);
    if (!gone) return cb({ ok: false, error: 'no-playlist' });
    config.playlists.splice(config.playlists.indexOf(gone), 1);
    queue = queue.filter(function (q) { return q.pl !== gone.id; });
    ['background', 'interactive'].forEach(function (lane) {
      if (running[lane] && running[lane].job.pl === gone.id) running[lane].cancel();
    });
    lineupLib.dropPlaylist(selection, gone.id);
    selection.generation++;
    // An undo would bring back sections of a playlist that is gone.
    undoStack = [];
    delete current[gone.id];
    delete cache.meta[gone.id]; delete cache.added[gone.id]; delete cache.nownext[gone.id]; delete cache.groups[gone.id];
    lineupChanged();
    var saved = false;
    try { saveConfig(); saveSelection(); saved = true; } catch (e) {}
    // Its files go at once: the login is not kept a minute longer. They may be what filled the storage, so a save that failed is tried again after.
    rmTree(plDir(gone.id), saved ? null : function () {
      try { saveConfig(); saveSelection(); } catch (e2) { return cb({ ok: false, error: 'save' }); }
      changed();
      cb({ ok: true });
    });
    if (!saved) return;
    changed();
    return cb({ ok: true });
  }
  if (action === 'refresh') {
    var r = playlist(body.id);
    if (!r) return cb({ ok: false, error: 'no-playlist' });
    r.loginRefused = false;
    if (r.state && r.state.playlist) r.state.playlist.step = 0;
    try { saveConfig(); } catch (e) {}
    enqueue('playlist', r.id, true);
    changed();
    return cb({ ok: true });
  }
  if (action === 'refresh-guide') {
    // The listings alone: refresh reads the channels, and leaves the guide to its schedule unless there are new ones.
    var g = playlist(body.id);
    if (!g) return cb({ ok: false, error: 'no-playlist' });
    if (g.loginRefused) return cb({ ok: false, error: 'login' });
    if (!lineupOf(g.id).length) return cb({ ok: false, error: 'no-guide' });
    return cb(readGuides(g) ? { ok: true } : { ok: false, error: 'no-guide' });
  }
  cb({ ok: false, error: 'action' });
}

/*
 * Every group of a playlist with its count, whether the owner hid it, and
 * what of it the lineup carries: the group section that carries it whole,
 * and how many of its channels are in the lineup. A snapshot read before
 * groups.json was written has only meta.json's first 200.
 */
function groups(id, cb) {
  var p = playlist(id);
  if (!p) return cb({ ok: false, error: 'no-playlist' });
  var meta = cache.meta[id], cur = current[id] || {};
  if (!meta) return cb({ ok: false, error: 'not-ready' });
  var g = cache.groups[id];
  if (!g || g.snap !== cur.snap) {
    var doc = readSmall(path.join(plDir(id), cur.snap, 'groups.json'), GROUPS_MAX);
    g = cache.groups[id] = { snap: cur.snap, list: doc && isArray(doc.groups) ? doc.groups : (meta.groups || []).map(function (x) { return [x.name, x.count]; }),
      cut: !doc || !!doc.cut };
  }
  var hidden = {}, sections = {}, carried = {};
  (selection.hidden[id] || []).forEach(function (name) { hidden[name] = true; });
  selection.sections.forEach(function (s) { if (s.kind === 'group' && s.pl === id) sections[s.group] = s.id; });
  lineupOf(id).forEach(function (c) { carried[c.group] = (carried[c.group] || 0) + 1; });
  // A tuner's bouquets, and a playlist's groups of radio stations only, are TV or radio (band), which the dashboard lists apart.
  var radio = null;
  if (p.kind === 'enigma2' || (isArray(meta.radioGroups) && meta.radioGroups.length)) {
    radio = {};
    (isArray(meta.radioGroups) ? meta.radioGroups : []).forEach(function (name) { radio[name] = true; });
  }
  cb({ ok: true, total: meta.groupsTotal, channels: meta.channels, cut: g.cut,
    groups: g.list.map(function (x) {
      var out = { name: String(x[0]), count: x[1] };
      if (radio) out.band = radio[out.name] ? 'radio' : 'tv';
      if (hidden[out.name]) out.hidden = true;
      if (sections[out.name]) out.section = sections[out.name];
      if (carried[out.name]) out.inLineup = carried[out.name];
      return out;
    }) });
}

// One of the quality marks a channel can have, or null for every channel.
function wantedQuality(v) { return iptvParse.MARKS.indexOf(v) === -1 ? null : v; }

// The countries and tiers the owner has channels from, which a search puts first.
function ownRegions(id) {
  var out = [];
  function note(group) {
    var region = iptvParse.regionOf(group);
    if (region && out.indexOf(region) === -1) out.push(region);
  }
  selection.sections.forEach(function (s) {
    if (s.kind === 'group') { if (s.pl === id) note(s.group); } else s.channels.forEach(function (c) { if (c.pl === id) note(c.group); });
  });
  return out;
}

// A country or tier to look in ("UK"), as iptv-parse regionOf reads it from a group's name.
function wantedRegion(v) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').slice(0, 14).toUpperCase() : ''; }

function browse(id, group, page, cb, size, quality, region) {
  interactive('browse', id, { group: typeof group === 'string' ? group.slice(0, 200) : null, page: Math.max(0, Math.min(10000, page | 0)),
    size: Math.max(1, Math.min(200, size | 0 || 50)), quality: wantedQuality(quality), region: wantedRegion(region) }, function (err, doc) {
    if (err) return cb({ ok: false, error: err.code });
    doc.ok = true;
    markAdded(id, doc.channels);
    cb(doc);
  });
}

// at: { page, size, region }, each optional.
function search(id, q, group, cb, quality, at) {
  at = at || {};
  q = typeof q === 'string' ? q.replace(/[\u0000-\u001f]/g, ' ').slice(0, 80) : '';
  if (q.replace(/\s+/g, '').length < 2) return cb({ ok: true, q: q, total: 0, channels: [] });
  interactive('search', id, { q: q, group: typeof group === 'string' && group ? group.slice(0, 200) : null, quality: wantedQuality(quality),
    page: Math.max(0, Math.min(500000, at.page | 0)), size: Math.max(0, Math.min(100, at.size | 0)), region: wantedRegion(at.region) }, function (err, doc) {
    if (err) return cb({ ok: false, error: err.code });
    doc.ok = true;
    markAdded(id, doc.channels);
    cb(doc);
  });
}

/*
 * Home's search of IPTV: the lineup's channels whose name has every
 * word, and the guide's programmes on them whose title or description does
 * (the worker's find job, a playlist at a time): on now, to come, and gone
 * by where the channel's archive still has them. Never a link.
 */
var FIND_CHANNELS = 12;
function find(q, cb) {
  q = typeof q === 'string' ? q.replace(/[\u0000-\u001f]/g, ' ').slice(0, 80) : '';
  var words = iptvParse.fold(q).split(/\s+/).filter(Boolean);
  if (q.replace(/\s+/g, '').length < 2) return cb({ ok: true, q: q, channels: [], programmes: [] });
  var lu = getLineup(), channels = [], byPl = {}, order = [], shownAs = {};
  lu.channels.forEach(function (c) {
    if (c.missing || c.pending || c.unplayable) return;
    // One of the TV's own that is on the internet too: that one's guide is searched for it.
    var from = onlineSource(c) || c;
    if (from !== c) shownAs[from.id] = c.id;
    if (!byPl[from.pl]) { byPl[from.pl] = []; order.push(from.pl); }
    if (!guideHidden(from)) byPl[from.pl].push({ key: from.key, archive: c.archive || 0 });
    if (channels.length >= FIND_CHANNELS) return;
    var name = iptvParse.fold(c.name);
    for (var i = 0; i < words.length; i++) if (name.indexOf(words[i]) === -1) return;
    channels.push(c.id);
  });
  var programmes = [];
  (function next(i) {
    if (i >= order.length) return cb({ ok: true, q: q, channels: channels, programmes: programmes });
    var id = order[i];
    if (!(current[id] || {}).guide) return next(i + 1);
    interactive('find', id, { q: q, keys: byPl[id] }, function (err, doc) {
      if (err && err.code === 'replaced') return cb({ ok: false, error: 'replaced' });
      (doc && isArray(doc.channels) ? doc.channels : []).forEach(function (h) {
        programmes.push({ id: shownAs[id + ':' + h.key] || id + ':' + h.key, start: h.start, end: h.stop, title: h.title });
      });
      next(i + 1);
    });
  })(0);
}


/*
 * Home's Sport row: the lineup's event channels (iptvParse.eventOf, a channel
 * named after the one event it carries) whose event is on or starts before
 * the next 06:00. An event ends with the guide's programme on its channel at
 * its start, where the guide has one; a name tells no end, so otherwise it
 * counts as on for three hours. The same event on several channels is
 * listed once, on the first of them in the lineup. Never a link.
 *
 * The names are read once for each lineup, and again each hour, as a date
 * with no year is placed by the day it is read; a request between only
 * picks by the clock.
 */
var EVENT_LENGTH_MS = 3 * HOUR, EVENT_LENGTH_MAX_MS = 8 * HOUR, EVENTS_MAX = 40, EVENTS_READ_MS = HOUR;
// A guide's programme is the event's where it has begun within this of the start in the name.
var EVENT_GUIDE_SLACK_MS = 20 * 60000;
var eventsRead = null;

// The zone of a time in a channel's name that names none: minutes east of UTC, or undefined for the TV's own.
function eventZone() { return typeof config.eventZone === 'number' ? config.eventZone : undefined; }

function namedEvents(now) {
  if (eventsRead && eventsRead.revision === lineupRevision && eventsRead.zone === eventZone() &&
      now - eventsRead.at < EVENTS_READ_MS && now >= eventsRead.at) return eventsRead.list;
  var list = [];
  getLineup().channels.forEach(function (c) {
    if (c.missing || c.pending || c.unplayable) return;
    var e = iptvParse.eventOf(c.renamed ? c.provName : c.name, now, eventZone());
    if (e) list.push({ id: c.id, pl: c.pl, key: c.key, title: e.title, start: e.start });
  });
  list.sort(function (a, b) { return a.start - b.start; });
  eventsRead = { revision: lineupRevision, zone: eventZone(), at: now, list: list };
  return list;
}

// When an event ends: with the guide's programme on its channel that is on at its start, else after three hours.
function eventEnd(e) {
  var progs = programmesOf(e);
  if (progs) {
    for (var i = 0; i < progs.length; i++) {
      var p = progs[i];
      if (p[0] <= e.start + EVENT_GUIDE_SLACK_MS && p[1] > e.start + EVENT_GUIDE_SLACK_MS && p[1] - e.start <= EVENT_LENGTH_MAX_MS) return p[1];
    }
  }
  return e.start + EVENT_LENGTH_MS;
}

function sportEvents() {
  var now = nowMs(), until = new Date(now);
  until.setHours(6, 0, 0, 0);
  if (until.getTime() <= now) until.setDate(until.getDate() + 1);
  var seen = {}, out = [];
  namedEvents(now).forEach(function (e) {
    if (out.length >= EVENTS_MAX || e.start >= until.getTime()) return;
    var end = eventEnd(e);
    if (end <= now) return;
    // What follows the event in a name ("Nashville - Ottawa · NHL") is set aside, as lists differ in it.
    var same = iptvParse.fold(e.title.split('·')[0]).replace(/\b(vs?|at)\b/g, '').replace(/[^a-z0-9]+/g, '') + '@' + e.start;
    if (seen[same]) return;
    seen[same] = true;
    out.push({ id: e.id, title: e.title, start: e.start, end: end });
  });
  return { ok: true, events: out, zone: eventZone() === undefined ? null : eventZone() };
}

/*
 * { zone }: the zone of the times in channel names that name none, in
 * minutes east of UTC by the quarter hour, or 'tv' for the TV's own, as it
 * is until set.
 */
function setEvents(body) {
  var zone = body && body.zone, before = config.eventZone;
  if (zone === 'tv') delete config.eventZone;
  else if (typeof zone === 'number' && zone >= -720 && zone <= 840 && zone % 15 === 0) config.eventZone = zone;
  else return { ok: false, error: 'zone' };
  try { saveConfig(); } catch (e) {
    if (before === undefined) delete config.eventZone; else config.eventZone = before;
    return { ok: false, error: 'save' };
  }
  console.log('iptv: times in channel names are ' + (zone === 'tv' ? 'the TV\'s own' : 'UTC' + (zone < 0 ? '-' : '+') + Math.abs(zone) / 60));
  changed();
  return { ok: true, zone: zone === 'tv' ? null : zone };
}

// The lineup's channels that look to be one on several sources (iptv-lineup suggestSame), each with where it is.
function sameSuggestions() {
  var lu = getLineup();
  return { ok: true, revision: lineupRevision, same: lineupLib.suggestSame(lu).map(function (s) {
    return { name: s.name, channels: s.ids.map(function (id) { return itemOf(lu.byId[id]); }) };
  }) };
}

// Each result marked with its place in the lineup, if it has one.
function markAdded(id, list) {
  var lu = getLineup();
  (list || []).forEach(function (c) {
    c.pl = id;
    var l = lu.byId[id + ':' + c.key];
    c.added = !!l;
    if (l && l.under) l = lineupLib.entryOf(lu.byId, l.id);
    if (l) { c.number = String(l.number); c.sid = l.sid; if (l.fav) c.fav = true; if (l.renamed) c.lineupName = l.name; }
  });
}

// ---- the guide entry a channel's programmes come from

// What the last guide job made of a playlist's guides (lib/iptv-worker guide.json), or null where it has read none.
function guideInfo(id) {
  var cur = current[id] || {};
  return cur.guide ? readSmall(path.join(plDir(id), cur.guide, 'guide.json'), ADDED_MAX) : null;
}

// A playlist's guides and its own EPG read now, for the owner; false where it has neither.
function readGuides(p) {
  var whole = guideUrls(p).length > 0, short = hasEpg(p) && !(whole && epgDown(p));
  if (whole) enqueue('guide', p.id, true);
  if (short) enqueue('epg', p.id, true);
  return whole || short;
}

// The channels a playlist's guides are read for: those of the lineup its source still has.
function guideChannels(id) {
  var added = cache.added[id];
  return added ? lineupOf(id).filter(function (c) { return added.channels[c.key]; }) : [];
}

// Those of them that were added, or given another entry, since its guides were read.
function guideUnread(p, info) {
  info = info || guideInfo(p.id);
  return info ? guideChannels(p.id).filter(function (c) { return !guideHidden(c) && info.choices[c.key] !== guidesLib.tagOf(guideEntry(c)); }) : [];
}

// Whether a playlist's programmes are being read, or about to be.
function guideReading(id) {
  function reads(job) { return job.pl === id && (job.type === 'guide' || job.type === 'epg'); }
  return !!(running.background && reads(running.background.job)) || queue.some(reads);
}

// The guides read for the entries to choose from, where no schedule does: an
// older version listed none, or an Xtream login has only its short EPG. Its
// provider's channels change, so they are read again after a day.
function readEntries(p, info) {
  if (info && (guideUrls(p).length || nowMs() - info.at < 24 * HOUR)) return;
  var failed = p.loginRefused || (p.state && p.state.guide || {}).error;
  if (!failed && guideChannels(p.id).length && !guideReading(p.id)) enqueue('guide', p.id, true);
}

/*
 * Where one channel's programmes come from:
 *   choice            the owner's (lib/iptv-guides), or null
 *   used, listings    the entry the last guide job gave it, and whether it has anything on now or next
 *   reading, failed   its guides are being read, or could not be
 *   hasEntries, cut   whether there are entries to choose from, and more in the guides than are kept
 * A guide is named by the hash a choice is kept with, never by its link,
 * which can hold a login.
 */
function guideState(id) {
  var c = getLineup().byId[id], p = c && playlist(c.pl);
  if (!p) return { ok: false, error: 'not-in-lineup' };
  var info = guideInfo(p.id), guided = guideUrls(p, true).length > 0;
  if (guided) readEntries(p, info);
  // Whether the last guide job had the channel as it is now: not a new one, or one with another entry since.
  var read = !!info && !c.pending && guideUnread(p, info).indexOf(c) === -1, used = read ? info.matched[c.key] : undefined;
  // Its own: another source's, shown where it has none, do not come from its entry.
  var listings = !!nowAndNext(programmesOf(c) || [], nowMs());
  var reading = !(read && (used || listings)) && (c.pending ? guided && !p.loginRefused : guideReading(p.id));
  return { ok: true, choice: selection.guides[id] || null, used: used, listings: listings, reading: reading,
    // Read, but no entry found: a guide that could not be read may have it.
    failed: !reading && (read ? !used && !!info.failed : guided), hasEntries: !!info, cut: !!(info && info.cut) };
}

// A page of the entries of a channel's guides (lib/iptv-guides finder). extra: which extra guide an entry is in, 1 to 3, or 0 for the source's own.
function guideList(id, q, from, cb) {
  var c = getLineup().byId[id], p = c && playlist(c.pl);
  if (!p) return cb({ ok: false, error: 'not-in-lineup' });
  var extras = (p.extraGuides || []).map(function (url) { return url && guidesLib.feedOf(url); });
  interactive('guidelist', p.id, { q: q.slice(0, 80), channel: c.provName || c.name, from: Math.max(0, from | 0) }, function (err, doc) {
    if (err) return cb({ ok: false, error: err.code });
    doc.close.concat(doc.channels).forEach(function (e) { e.extra = extras.indexOf(e.feed) + 1; });
    doc.ok = true;
    cb(doc);
  });
}

// The channels with no programmes though their source has a guide, for the owner to choose their entry, and whether the TV is reading any source's guides.
function guideGaps() {
  var listed = nowNext().guide, guided = {}, reading = false, waiting = {};
  config.playlists.forEach(function (p) {
    guided[p.id] = (cache.nownext[p.id] || {}).to > nowMs() && guideUrls(p, true).length > 0;
    if (!guideReading(p.id)) return;
    reading = true;
    guideUnread(p).forEach(function (c) { waiting[c.id] = true; });
  });
  return { ok: true, reading: reading, ids: getLineup().channels.filter(function (c) {
    if (c.radio || c.missing || c.pending || c.unplayable || guideHidden(c)) return false;
    return guided[c.pl] && !listed[c.id] && !waiting[c.id];
  }).map(function (c) { return c.id; }) };
}

/*
 * Lineup edits from the dashboards and Home (lib/iptv-lineup apply): each
 * saved, then the select job reads the channels it needs.
 */
function setLineup(body, cb) {
  // A lock changes only with the PIN given just now.
  if (body && body.action === 'lock' && !pinTokenValid(body.token)) return cb({ ok: false, error: 'pin' });
  // Put back can restore the original position only while this removal
  // is still the last edit across all dashboards. Otherwise add it normally.
  var last = undoStack[undoStack.length - 1], removal = null;
  if (body && body.action === 'add' && last && last.removal && body.undoRemoval === last.removal) body = { action: 'undo' };
  var before = JSON.stringify(selection);
  var r = body && body.action === 'undo' ? undoLineup() : lineupLib.apply(selection, body, lineupCtx);
  if (!r.ok) return cb(r);
  if (r.changed) {
    try { saveSelection(); } catch (e) {
      lineupLib.restore(selection, before);
      return cb({ ok: false, error: 'save' });
    }
    if (body.action === 'undo') undoStack.pop();
    // A lock is not an edit Undo takes back.
    else if (body.action !== 'lock') {
      if (body.action === 'remove') removal = stamp();
      undoStack.push({ before: before, removal: removal });
      if (undoStack.length > UNDO_MAX) undoStack.shift();
    }
    lineupChanged();
    var old = JSON.parse(before);
    if (r.composition) {
      config.playlists.forEach(function (p) {
        if (lineupLib.usesPlaylist(selection, p.id) || (current[p.id] && current[p.id].sel)) enqueue('select', p.id, true);
      });
    } else {
      // A new favourite has its short EPG read now rather than in half an hour.
      var was = {};
      old.favourites.forEach(function (c) { was[c.pl + ':' + c.key] = true; });
      var pls = {};
      selection.favourites.forEach(function (c) { if (!was[c.pl + ':' + c.key]) pls[c.pl] = true; });
      if (body.action === 'combine' || body.action === 'source') selection.favourites.forEach(function (c) { if (getLineup().byId[c.pl + ':' + c.key] && getLineup().byId[c.pl + ':' + c.key].under) pls[c.pl] = true; });
      Object.keys(pls).forEach(function (id) { var sp = playlist(id); if (sp && hasEpg(sp) && !epgDown(sp)) enqueue('epg', sp.id, true); });
    }
    // Another entry, chosen or by Undo.
    if (JSON.stringify(old.guides) !== JSON.stringify(selection.guides)) config.playlists.forEach(function (p) { if (guideUnread(p).length) readGuides(p); });
    changed();
  }
  var lu = getLineup();
  cb({ ok: true, section: r.section || null, list: r.list || null, full: !!r.full, starred: r.starred, lineup: lu.channels.length, favourites: lu.favourites.length,
    revision: lineupRevision, undo: undoStack.length, removal: removal || null });
}

// The last edit taken back. Its generation moves on, never back, when what is carried changes.
function undoLineup() {
  if (!undoStack.length) return { ok: false, error: 'undo' };
  var carriedNow = lineupLib.carried(selection), generation = selection.generation;
  // The locks stay as they are: Undo is no way round the PIN.
  var locked = selection.locked;
  lineupLib.restore(selection, undoStack[undoStack.length - 1].before);
  selection.locked = locked;
  var composition = lineupLib.carried(selection) !== carriedNow;
  selection.generation = composition ? generation + 1 : generation;
  return { ok: true, changed: true, composition: composition };
}

/*
 * Home's add panel and earlier dashboards: add (a channel joins the lineup
 * and the row), remove (out of the lineup) and order (the row as arranged,
 * one left out unstarred).
 */
function setSelection(body, cb) {
  var action = body && body.action;
  var mapped = action === 'add' ? { action: 'add', channels: body.channels, favourite: true }
    : action === 'remove' ? { action: 'remove', ids: (isArray(body.channels) ? body.channels : []).map(function (c) { return c && c.pl + ':' + c.key; }) }
    : action === 'order' ? { action: 'favourites', ids: body.ids } : null;
  if (!mapped) return cb({ ok: false, error: 'action' });
  setLineup(mapped, function (r) {
    if (!r.ok) return cb(r);
    if (action === 'add' && r.full) return cb({ ok: false, error: 'full', max: lineupLib.LIMITS.favourites });
    cb({ ok: true, selected: selection.favourites.length, items: rowItems() });
  });
}

/*
 * Whether a saved logo is an image host's "not available" picture
 * (iptv-parse PLACEHOLDER_LOGOS). The worker drops them as it fetches, but a
 * selection made before it did keeps them until the playlist is read again,
 * so they are also left out here. Read once a file: a selection's files never
 * change.
 */
var placeholderSeen = {};
function isPlaceholderLogo(f) {
  if (Object.prototype.hasOwnProperty.call(placeholderSeen, f)) return placeholderSeen[f];
  var known = iptvParse.PLACEHOLDER_LOGOS, size = -1, out = false;
  try { size = fs.statSync(f).size; } catch (e) { return false; }
  for (var i = 0; i < known.length && !out; i++) {
    if (known[i].bytes !== size) continue;
    try { out = crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex') === known[i].sha1; } catch (e) { return false; }
  }
  placeholderSeen[f] = out;
  return out;
}

// A logo the worker checked by its bytes; null where there is none.
function logoPath(id, logoId) {
  if (id === tuner.ID) return tuner.logoPath(String(logoId));
  if (!playlist(id) || typeof logoId !== 'string' || !/^[0-9a-f]{16}$/.test(logoId)) return null;
  var cur = current[id] || {};
  if (!cur.sel) return null;
  var f = path.join(plDir(id), cur.sel, 'logos', logoId);
  if (!fs.existsSync(f) && cur.guide) f = path.join(plDir(id), cur.guide, 'logos', logoId);
  return fs.existsSync(f) && !isPlaceholderLogo(f) ? f : null;
}

// Tvheadend's pass profile serves MPEG-TS at extensionless channel URLs.
function tvheadendLogin(p, link) {
  if (!p || p.kind !== 'm3u' || !p.url) return null;
  var source = urlLib.parse(p.url), target = urlLib.parse(link, true);
  if (!source.auth || target.auth || !source.hostname || source.protocol !== target.protocol ||
      source.hostname !== target.hostname || (source.port || '') !== (target.port || '')) return null;
  if (!RELAY_HTTPS && target.protocol === 'https:') return null;
  if (!/^\/stream\/channel(?:id|number|name)?\/[^/]+$/.test(target.pathname || '') ||
      target.query.profile !== 'pass' || target.query.auth || target.query.ticket) return null;
  return source.auth;
}

// Bitrate in kbps for a radio station: from the source metadata (Radio Browser),
// or from common URL hints (e.g. bitrate=320000 or audio=320000 in Free-TV BBC Radio).
function radioBitrate(a, url) {
  if (a && a.bitrate >= 8 && a.bitrate <= 2048) return a.bitrate;
  if (!a || !a.radio || typeof url !== 'string') return 0;
  var m = /(?:bitrate|audio)=([0-9]{4,7})(?:\b|[^0-9])/i.exec(url);
  if (m) {
    var n = Math.round(parseInt(m[1], 10) / 1000);
    if (n >= 8 && n <= 2048) return n;
  }
  var m2 = /(?:[^0-9]|^)([0-9]{2,3})k(?:bps)?(?:\.|_|\/|\?|$)/i.exec(url);
  if (m2) {
    var k = parseInt(m2[1], 10);
    if (k >= 24 && k <= 512) return k;
  }
  return 0;
}

/*
 * The play URL, for the TV's own page only (routes.js checks). Read fresh
 * each time: Xtream's live URLs redirect to a token that expires. as: 'hls'
 * or 'ts', the other kind of stream for this play only, where the channel can
 * be either (Home's player trying the one that holds up).
 */
function streamUrl(id, key, as) {
  var p = playlist(id), cur = current[id] || {};
  if (!p || !cur.sel || typeof key !== 'string' || !/^[a-z][0-9a-z]{1,24}$/.test(key)) return null;
  var added = cache.added[id];
  var a = added && added.channels && added.channels[key];
  if (!a || a.drm || a.headers || a.unsupported) return null;
  try {
    var url = String(iptvPack.read(path.join(plDir(id), cur.sel, 'streams'), key, '') || '').replace(/\s+$/, '');
    if (!/^https?:\/\//i.test(url)) return null;
    if (p.kind === 'enigma2' && p.streamPort) url = url.replace(/^(https?:\/\/[^\/:]+)(?::\d+)?/i, '$1:' + p.streamPort);
    /*
     * A tuner plays a channel as MPEG-TS from its stream port, as HLS from its
     * encoder where it serves it (found in its OpenWebif when the playlist is
     * read: meta.hls), or transcoded by its encoder on the transcoding port
     * (tunerOutputs). Each channel plays as saved for it (tunerOutput); as
     * asks for another for this play only. tsUrl names the channel for a
     * takeover (enigma2Free) whichever is played.
     */
    // A radio station: its sound as it comes, through the relay (relayStream), with nothing to transcode.
    if (p.kind === 'enigma2' && enigma2Radio(url)) {
      return { url: url, tsUrl: url, format: 'ts', output: 'ts', outputs: ['ts'], radio: true, account: false, maxConnections: null, switchable: false };
    }
    if (p.kind === 'enigma2') {
      var outs = tunerOutputs(p), out = as && outs.indexOf(as) !== -1 ? as : tunerOutput(p, key, outs);
      var target = out === 'hls' ? enigma2HlsUrl(url, hlsOf(id)) : out === 'transcode' ? url.replace(/^(https?:\/\/[^\/:]+)(?::\d+)?/i, '$1:' + transcodePortOf(p)) : url;
      return { url: target, tsUrl: url, format: out === 'hls' ? 'hls' : 'ts', output: out, outputs: outs,
        account: false, maxConnections: null, switchable: outs.length > 1 };
    }
    var account = cache.meta[id] && cache.meta[id].account;
    // An Xtream panel serves a live channel as HLS or as MPEG-TS, by the URL's
    // extension; the owner can choose either for a channel (setOutput).
    var switchable = p.kind === 'xtream' && /\.(m3u8|ts)(\?|$)/i.test(url) &&
      !(account && isArray(account.formats) && (account.formats.indexOf('m3u8') === -1 || account.formats.indexOf('ts') === -1));
    /*
     * As saved for the channel: with tsFirst every channel starts as MPEG-TS and
     * hls lists those switched to HLS; without it, ts lists those switched to MPEG-TS.
     */
    var savedTs = config.tsFirst === true ? !(isArray(p.hls) && p.hls.indexOf(key) !== -1) : isArray(p.ts) && p.ts.indexOf(key) !== -1;
    if (switchable && savedTs) url = url.replace(/\.m3u8(\?|$)/i, '.ts$1');
    else if (switchable && config.tsFirst === true) url = url.replace(/\.ts(\?|$)/i, '.m3u8$1');
    if (switchable && as === 'ts') url = url.replace(/\.m3u8(\?|$)/i, '.ts$1');
    else if (switchable && as === 'hls') url = url.replace(/\.ts(\?|$)/i, '.m3u8$1');
    var dash = p.kind === 'hdhomerun' || tvheadendLogin(p, url) ? null : dashOf(id, cur.sel, key, url);
    return { url: url, mpeg2: a.mpeg2, radio: a.radio === true, bitrate: radioBitrate(a, url), codec: a.radio && a.codec || '', format: p.kind === 'hdhomerun' || tvheadendLogin(p, url) ? 'ts' : dash ? 'dash' : /\.m3u8(\?|$)/i.test(url) ? 'hls' : /\.ts(\?|$)/i.test(url) ? 'ts' : 'unknown',
      dash: dash || undefined, account: !!account, maxConnections: account ? account.maxConnections : null, switchable: switchable };
  } catch (e) { return null; }
}

/*
 * A DASH channel's DRM as its playlist set it (lib/iptv-drm, kept beside its
 * link), {} for a DASH channel with none, or null for a channel that is not DASH.
 */
function dashOf(id, sel, key, url) {
  var kept = '';
  try { kept = iptvPack.read(path.join(plDir(id), sel, 'streams'), key, 'dash') || ''; } catch (e) {}
  /** @type {any} */
  var conf = null;
  try { conf = kept ? JSON.parse(kept) : null; } catch (e) { conf = null; }
  if (!conf && !getIptvDrm().isDash(url)) return null;
  conf = conf || {};
  delete conf.mpd;
  return conf;
}

/*
 * What a DASH channel's MPD says of its protection, where the playlist set
 * none, or set a ClearKey licence server whose keys the player asks for by
 * the MPD's key IDs: read here rather than on the TV's page, where another
 * site's MPD needs CORS that the TV's own player does without. An MPD that
 * cannot be read leaves the channel as its playlist has it.
 */
var MPD_BYTES = 512 * 1024;
function dashProtection(s, cb) {
  var d = s.dash;
  if (!d || (d.drm && !(d.drm === 'clearkey' && d.license && !d.keys))) return cb();
  // Not the TV itself, as for a playlist's other addresses (allowLoopback).
  if (!allowLoopback && isLoopbackHost(urlLib.parse(s.url).hostname)) return cb();
  (probeFn || defaultProbeUrl)(s.url, function (res) {
    if (!res || res.status < 200 || res.status >= 300 || !getIptvDrm().looksLikeMpd(res.body)) return cb();
    var found = getIptvDrm().mpdProtection(res.body);
    if (!d.drm) d.drm = found.drm;
    if (found.keyIds.length) d.keyIds = found.keyIds;
    if (found.clearKey) d.clearKey = true;
    cb();
  }, { maxBytes: MPD_BYTES });
}

/*
 * Stream health probing: DRM a playlist does not declare, dead hosts, 401/403
 * blocks, 404/410/5xx errors, and HTML webpage links.
 *
 * A failing channel's reason ('drm' | 'offline' | 'blocked' | 'gone' | 'format')
 * is kept in health.json beside the playlist's snapshots (and DRM keys also in
 * protected.json for backwards compatibility). Re-probing clears entries that
 * come back online.
 */
var CHECK_BYTES = 36 * 1024;
var CHECK_MS = 6000;
var CHECK_AGAIN_MS = HOUR;
var HEALTH_CONCURRENCY = 3;
var HEALTH_TRANSIENT_MS = 24 * HOUR;
var HEALTH_REASONS = { drm: true, offline: true, blocked: true, gone: true, format: true };
var HEALTH_PERMANENT = { drm: true, format: true };
var checkedAt = {};
/** @type {null | function(string, function({ status: number, contentType: string, url: string, body: string }): void, { sameOriginOnly?: boolean, maxBytes?: number }=): void} */
var probeFn = null;
var healthJob = { running: false, checked: 0, total: 0, issues: 0, checkedAt: 0, cancel: false };

function protectedFile(id) { return path.join(plDir(id), 'protected.json'); }
function healthFile(id) { return path.join(plDir(id), 'health.json'); }

function protectedKeys(id) {
  var list = readSmall(protectedFile(id), 64 * 1024);
  return isArray(list) ? list.filter(function (k) { return typeof k === 'string'; }) : [];
}

function healthMap(id) {
  var doc = readSmall(healthFile(id), 128 * 1024);
  var out = {};
  if (!doc || typeof doc !== 'object' || isArray(doc)) return out;
  var now = nowMs();
  Object.keys(doc).forEach(function (k) {
    var v = doc[k];
    if (!v || typeof v !== 'object' || !HEALTH_REASONS[v.reason]) return;
    var at = +v.at || 0;
    // Transient failures expire after 24 h so temporary outages do not hide channels forever.
    if (!HEALTH_PERMANENT[v.reason] && at > 0 && now - at >= HEALTH_TRANSIENT_MS) return;
    out[k] = { reason: v.reason, at: at };
  });
  return out;
}

function clearTransientHealth(id) {
  var doc = readSmall(healthFile(id), 128 * 1024);
  if (!doc || typeof doc !== 'object' || isArray(doc)) return;
  var kept = {}, removed = false;
  Object.keys(doc).forEach(function (k) {
    var v = doc[k];
    if (v && typeof v === 'object' && HEALTH_PERMANENT[v.reason]) kept[k] = { reason: v.reason, at: +v.at || 0 };
    else removed = true;
  });
  if (removed) saveHealthMap(id, kept);
}

function saveHealthMap(id, map) {
  try { writeSecret(healthFile(id), map); } catch (e) {}
}

function markProtected(id) {
  var added = cache.added[id];
  if (!added || !added.channels) return;
  var hmap = healthMap(id);
  Object.keys(added.channels).forEach(function (k) {
    var ch = added.channels[k];
    if (ch && ch.health) delete ch.health;
    if (ch && ch._probeDrm) { delete ch.drm; delete ch._probeDrm; }
  });
  protectedKeys(id).forEach(function (k) {
    if (added.channels[k] && !added.channels[k].drm) {
      added.channels[k].drm = true;
      added.channels[k]._probeDrm = true;
    }
  });
  Object.keys(hmap).forEach(function (k) {
    if (!added.channels[k]) return;
    if (hmap[k].reason === 'drm') {
      if (!added.channels[k].drm) {
        added.channels[k].drm = true;
        added.channels[k]._probeDrm = true;
      }
    } else {
      added.channels[k].health = hmap[k].reason;
    }
  });
}

function setChannelHealth(id, key, reason, hmap, pkeys) {
  var changedAny = false;
  var ownMap = !hmap;
  var map = hmap || healthMap(id);
  var plist = pkeys || protectedKeys(id);
  var pidx = plist.indexOf(key);
  if (!reason || reason === 'ok') {
    if (map[key]) { delete map[key]; changedAny = true; }
    if (pidx !== -1) { plist.splice(pidx, 1); changedAny = true; }
  } else if (HEALTH_REASONS[reason]) {
    if (!map[key] || map[key].reason !== reason) {
      map[key] = { reason: reason, at: nowMs() };
      changedAny = true;
    } else {
      map[key].at = nowMs();
    }
    if (reason === 'drm' && pidx === -1) {
      plist.push(key);
      changedAny = true;
    } else if (reason !== 'drm' && pidx !== -1) {
      plist.splice(pidx, 1);
      changedAny = true;
    }
  }
  if (ownMap && changedAny) {
    saveHealthMap(id, map);
    try { writeSecret(protectedFile(id), plist); } catch (e) {}
    markProtected(id);
  }
  return changedAny;
}

// Strip a leading UTF-8 BOM so line-start checks match BOM-prefixed manifests.
function stripBom(text) {
  var s = String(text || '');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

// An #EXT-X-KEY or #EXT-X-SESSION-KEY that the TV's player cannot use: any
// method but AES-128, or a key system other than plain identity.
function hlsProtected(text) {
  var lines = stripBom(text).split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    var m = /^#EXT-X-(?:SESSION-)?KEY:(.*)$/.exec(lines[i]);
    if (!m) continue;
    var method = (/(?:^|,)METHOD=([^,]*)/.exec(m[1]) || [])[1] || '';
    var format = ((/(?:^|,)KEYFORMAT="([^"]*)"/.exec(m[1]) || [])[1] || 'identity').toLowerCase();
    if (method === 'NONE') continue;
    if (method === 'AES-128' && format === 'identity') continue;
    return true;
  }
  return false;
}

// The first variant of a master playlist, resolved against the master's URL.
function firstVariant(text, base) {
  var lines = stripBom(text).split(/\r?\n/), inf = false;
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i].replace(/^\s+|\s+$/g, '');
    if (/^#EXT-X-STREAM-INF:/.test(l)) { inf = true; continue; }
    if (inf && l && l.charAt(0) !== '#') {
      if (/^https?:\/\//i.test(l)) return l;
      try { return urlLib.resolve(base, l); } catch (e) { return null; }
    }
  }
  return null;
}

// Parse curl -i output (possibly multiple redirect header blocks + body) into
// the final HTTP status, content-type, effective URL and body text.
function parseHttpProbe(raw, origUrl) {
  var text = String(raw || '');
  var effUrl = origUrl || '';
  var status = 0;
  var contentType = '';
  var pos = 0;
  while (pos < text.length) {
    var headMatch = /^HTTP\/[0-9.]+\s+(\d{3})[^\r\n]*\r?\n/.exec(text.slice(pos));
    if (!headMatch) break;
    var sep = text.indexOf('\r\n\r\n', pos);
    var sepLen = 4;
    var lfSep = text.indexOf('\n\n', pos);
    if (lfSep !== -1 && (sep === -1 || lfSep < sep)) { sep = lfSep; sepLen = 2; }
    var end = sep === -1 ? text.length : sep;
    var block = text.slice(pos, end);
    status = parseInt(headMatch[1], 10) || 0;
    contentType = '';
    var loc = '';
    block.split(/\r?\n/).forEach(function (line) {
      var ct = /^content-type:\s*([^;\r\n]+)/i.exec(line);
      if (ct) contentType = ct[1].replace(/^\s+|\s+$/g, '').toLowerCase();
      var lm = /^location:\s*(.+)$/i.exec(line);
      if (lm) loc = lm[1].replace(/^\s+|\s+$/g, '');
    });
    if (loc && status >= 300 && status < 400) {
      try { effUrl = urlLib.resolve(effUrl, loc); } catch (e) {}
    }
    pos = sep === -1 ? text.length : sep + sepLen;
    if (status < 300 || status >= 400) break;
  }
  return { status: status, contentType: contentType, url: effUrl, body: text.slice(pos) };
}

function urlOrigin(u) {
  try {
    var p = urlLib.parse(String(u || ''));
    var proto = String(p.protocol || '').toLowerCase();
    if (proto !== 'http:' && proto !== 'https:') return '';
    var host = String(p.hostname || '').toLowerCase();
    if (!host) return '';
    var port = p.port ? String(p.port) : (proto === 'https:' ? '443' : '80');
    return proto + '//' + host + ':' + port;
  } catch (e) {
    return '';
  }
}

function sameOrigin(a, b) {
  var oa = urlOrigin(a), ob = urlOrigin(b);
  return !!(oa && ob && oa === ob);
}

// Fetch headers + up to CHECK_BYTES of a stream URL via curl/wget, stopping
// early so infinite live streams finish quickly.
// opts.sameOriginOnly: follow redirects manually and only within targetUrl's origin.
function defaultProbeUrl(targetUrl, cb, opts) {
  var sameOriginOnly = !!(opts && opts.sameOriginOnly);
  // opts.maxBytes: more than CHECK_BYTES, for a manifest read whole.
  var maxBytes = opts && opts.maxBytes > 0 ? opts.maxBytes : CHECK_BYTES;
  var origOrigin = sameOriginOnly ? urlOrigin(targetUrl) : '';
  var maxRedirects = 5;
  function fetchOnce(currentUrl, hops) {
    var bins = clientsFn().filter(function (b) { try { return fs.statSync(b).isFile(); } catch (e) { return false; } });
    if (!bins.length || !/^https?:\/\//i.test(currentUrl)) {
      return cb({ status: 0, contentType: '', url: currentUrl, body: '' });
    }
    // Match the player's User-Agent (VLC) rather than Glasshouse/<ver>, which
    // Cloudflare and many IPTV panels reject with 403/461 (#2383).
    var bin = bins[0], ua = timeshift.UA;
    var isWget = /wget$/.test(bin);
    var timeoutS = String(Math.ceil(CHECK_MS / 1000));
    var args = isWget
      ? (sameOriginOnly
        ? ['-q', '-S', '--max-redirect=0', '-T', timeoutS, '-U', ua, '-O', '-', '--', currentUrl]
        : ['-q', '-S', '-T', timeoutS, '-U', ua, '-O', '-', '--', currentUrl])
      : (sameOriginOnly
        ? ['-sS', '-i', '--proto', '=http,https', '--max-time', timeoutS, '-A', ua, '--', currentUrl]
        : ['-sS', '-L', '-i', '--proto', '=http,https', '--proto-redir', '=http,https',
          '--max-time', timeoutS, '-A', ua, '--', currentUrl]);
    var done = false;
    var chunks = [];
    var total = 0;
    var errBuf = '';
    var child;
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      var out = Buffer.concat(chunks).toString('utf8');
      var parsed;
      if (isWget) {
        parsed = parseHttpProbe(errBuf.replace(/^\s+/gm, '') + '\r\n\r\n', currentUrl);
        parsed.body = out;
      } else {
        parsed = parseHttpProbe(out, currentUrl);
      }
      if (sameOriginOnly && parsed.status >= 300 && parsed.status < 400 && parsed.url && parsed.url !== currentUrl) {
        if (hops < maxRedirects && origOrigin && urlOrigin(parsed.url) === origOrigin) {
          return fetchOnce(parsed.url, hops + 1);
        }
        // Refuse to follow a redirect across origins when carrying inherited query parameters.
        return cb({ status: 403, contentType: '', url: currentUrl, body: '' });
      }
      cb(parsed);
    }
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return cb({ status: 0, contentType: '', url: currentUrl, body: '' });
    }
    var timer = setTimeout(function () {
      try { child.kill('SIGTERM'); } catch (e) {}
      finish();
    }, CHECK_MS + 1500);
    child.stdout.on('data', function (d) {
      if (done) return;
      chunks.push(d);
      total += d.length;
      if (total >= maxBytes) {
        try { child.kill('SIGTERM'); } catch (e) {}
        finish();
      }
    });
    child.stderr.on('data', function (d) {
      if (isWget && errBuf.length < 16384) errBuf += d.toString('utf8');
    });
    child.on('error', finish);
    child.on('close', finish);
  }
  fetchOnce(targetUrl, 0);
}

function classifyHttp(res) {
  if (!res || !res.status) return 'offline';
  // Rate limits are transient and must not mark a working channel unavailable (#2383).
  if (res.status === 429) return 'ratelimited';
  // A busy provider or gateway can send an HTML error for every channel at once.
  // Keep the last verdict until the server can answer for the stream itself.
  if (res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) return 'temporary';
  if (res.status === 401 || res.status === 403) return 'blocked';
  if (res.status >= 400) return 'gone';
  var ct = res.contentType || '';
  var body = stripBom(res.body);
  if (/^text\/html\b/i.test(ct) || /^\s*(?:<!doctype\s+html|<html\b)/i.test(body)) return 'format';
  return 'ok';
}

// Append the master URL's query string only when the variant has no query of
// its own and shares the exact origin (scheme, host and port) of both the
// original playlist URL and its resolved base URL.
function variantWithBaseQuery(variantUrl, baseUrl, origUrl) {
  if (!variantUrl || variantUrl.indexOf('?') !== -1 || variantUrl.indexOf('#') !== -1) return null;
  if (!sameOrigin(variantUrl, origUrl) || !sameOrigin(variantUrl, baseUrl)) return null;
  var qIdx = String(baseUrl || '').indexOf('?');
  if (qIdx === -1) return null;
  var query = String(baseUrl).slice(qIdx).split('#')[0];
  return query.length > 1 ? variantUrl + query : null;
}

/* Probe a stream URL (master + first HLS variant when applicable); cb({ reason, status }). */
function probeStream(targetUrl, cb) {
  var run = probeFn || defaultProbeUrl;
  run(targetUrl, function (res) {
    var kind = classifyHttp(res);
    if (kind !== 'ok') return cb({ reason: kind, status: res ? res.status : 0 });
    var body = stripBom(res.body);
    // An MPD protected by a system the TV cannot play; PlayReady, Widevine and ClearKey play (lib/iptv-drm).
    if (getIptvDrm().looksLikeMpd(body)) return cb({ reason: getIptvDrm().mpdProtection(body).drm === 'unsupported' ? 'drm' : 'ok', status: res.status });
    if (body.indexOf('#EXTM3U') === -1) return cb({ reason: 'ok', status: res.status });
    if (hlsProtected(body)) return cb({ reason: 'drm', status: res.status });
    var base = res.url || targetUrl;
    var v = firstVariant(body, base);
    if (!v) return cb({ reason: 'ok', status: res.status });
    function finishVariant(vres, allowRetry) {
      var vkind = classifyHttp(vres);
      if (allowRetry && vkind === 'blocked') {
        var withQ = variantWithBaseQuery(v, base, targetUrl);
        if (withQ) return run(withQ, function (r2) { finishVariant(r2, false); }, { sameOriginOnly: true });
      }
      if (vkind !== 'ok') return cb({ reason: vkind, status: vres ? vres.status : 0 });
      if (hlsProtected(vres.body)) return cb({ reason: 'drm', status: vres.status });
      cb({ reason: 'ok', status: vres.status });
    }
    run(v, function (vres) { finishVariant(vres, true); });
  });
}

// Raw stream URL for health re-probing, even when previously flagged unplayable.
function rawStreamUrl(id, key) {
  var p = playlist(id), cur = current[id] || {};
  if (!p || !cur.sel || typeof key !== 'string' || !/^[a-z][0-9a-z]{1,24}$/.test(key)) return null;
  if (p.kind === 'enigma2' || p.kind === 'hdhomerun') return null;
  var added = cache.added[id];
  var a = added && added.channels && added.channels[key];
  if (!a || a.headers || a.unsupported) return null;
  try {
    var url = String(iptvPack.read(path.join(plDir(id), cur.sel, 'streams'), key, '') || '').replace(/\s+$/, '');
    return /^https?:\/\//i.test(url) ? url : null;
  } catch (e) { return null; }
}

/* Whether a channel that would not play is permanently unplayable; cb({ ok, protected, reason }). */
function checkStream(id, key, cb) {
  var url = rawStreamUrl(id, key);
  if (!url) return cb({ ok: true, protected: false, reason: 'ok' });
  var at = id + ':' + key;
  if (checkedAt[at] && nowMs() - checkedAt[at] < CHECK_AGAIN_MS) {
    var existing = healthMap(id)[key];
    var r = existing ? existing.reason : 'ok';
    return cb({ ok: true, protected: r === 'drm', reason: r });
  }
  checkedAt[at] = nowMs();
  probeStream(url, function (res) {
    var reason = res && res.reason ? res.reason : 'ok';
    // Only persist permanent failures (DRM / non-stream HTML) on a single playback error
    // so a temporary stream hiccup never hides a working channel automatically.
    if (HEALTH_PERMANENT[reason]) {
      var dirty = setChannelHealth(id, key, reason);
      console.log('iptv: ' + key + ' on ' + id + ' failed probe (' + reason + '), marked');
      if (dirty) {
        lineupChanged();
        changed();
      }
    }
    cb({ ok: true, protected: reason === 'drm', reason: reason });
  });
}

function healthStatus() {
  var lu = getLineup();
  var unplayable = 0;
  lu.channels.forEach(function (c) { if (c.unplayable) unplayable++; });
  return {
    running: healthJob.running,
    checked: healthJob.checked,
    total: healthJob.total,
    issues: healthJob.running ? healthJob.issues : unplayable,
    checkedAt: healthJob.checkedAt || null
  };
}

/* Probe every HTTP(S) channel currently in the lineup, updating health.json. */
function checkLineup(cb) {
  if (healthJob.running) return cb({ ok: true, health: healthStatus() });
  var lu = getLineup();
  var queue = [], seen = {};
  lu.channels.forEach(function (c) {
    if (c.missing || c.pending || seen[c.id]) return;
    var url = rawStreamUrl(c.pl, c.key);
    if (!url) return;
    seen[c.id] = true;
    queue.push({ pl: c.pl, key: c.key, url: url });
  });
  if (!queue.length) {
    healthJob.checkedAt = nowMs();
    return cb({ ok: true, health: healthStatus() });
  }
  healthJob = { running: true, checked: 0, total: queue.length, issues: 0, checkedAt: healthJob.checkedAt, cancel: false };
  var maps = {}, plists = {}, dirtyPl = {};
  var okCount = 0, offlineCount = 0, networkDown = false;
  function mapFor(pl) { if (!maps[pl]) maps[pl] = healthMap(pl); return maps[pl]; }
  function plistFor(pl) { if (!plists[pl]) plists[pl] = protectedKeys(pl); return plists[pl]; }
  function flushDirty() {
    if (networkDown) return;
    var pls = Object.keys(dirtyPl);
    if (!pls.length) return;
    pls.forEach(function (pl) {
      saveHealthMap(pl, mapFor(pl));
      try { writeSecret(protectedFile(pl), plistFor(pl)); } catch (e) {}
      markProtected(pl);
    });
    dirtyPl = {};
    lineupChanged();
    changed();
  }
  var active = 0;
  var activeHosts = {};
  var pending = queue.slice();
  function hostOf(u) {
    try { return (urlLib.parse(u).host || '').toLowerCase(); } catch (e) { return ''; }
  }
  function takeNext() {
    for (var i = 0; i < pending.length; i++) {
      var h = hostOf(pending[i].url);
      if (!h || !activeHosts[h]) return pending.splice(i, 1)[0];
    }
    return null;
  }
  changed();
  cb({ ok: true, health: healthStatus() });
  function next() {
    if (healthJob.cancel) {
      if (active === 0) { healthJob.running = false; flushDirty(); changed(); }
      return;
    }
    while (active < HEALTH_CONCURRENCY && pending.length && !healthJob.cancel) {
      var item = takeNext();
      if (!item) break;
      (function (item, host) {
        active++;
        if (host) activeHosts[host] = true;
        probeStream(item.url, function (res) {
          active--;
          if (host) delete activeHosts[host];
          var reason = res && res.reason ? res.reason : 'ok';
          var inconclusive = reason === 'ratelimited' || reason === 'temporary';
          if (reason === 'ok' || inconclusive) okCount++;
          else {
            healthJob.issues++;
            if (reason === 'offline') offlineCount++;
          }
          healthJob.checked++;
          // If every channel checked so far is unreachable with zero successes,
          // the TV's own internet is likely down: abort without wiping the lineup.
          if (healthJob.checked >= 5 && okCount === 0 && offlineCount === healthJob.checked) {
            networkDown = true;
            healthJob.cancel = true;
            console.log('iptv: health check aborted (all ' + offlineCount + ' streams unreachable; network may be offline)');
          } else {
            checkedAt[item.pl + ':' + item.key] = nowMs();
            if (!inconclusive && setChannelHealth(item.pl, item.key, reason, mapFor(item.pl), plistFor(item.pl))) {
              dirtyPl[item.pl] = true;
            }
            if (okCount > 0 && healthJob.checked % 8 === 0) {
              flushDirty();
              changed();
            }
          }
          if (healthJob.checked >= queue.length || healthJob.cancel) {
            if (active === 0) {
              healthJob.running = false;
              if (!networkDown) {
                healthJob.checkedAt = nowMs();
                flushDirty();
              }
              changed();
            }
          } else {
            next();
          }
        });
      })(item, hostOf(item.url));
    }
  }
  next();
}

// A channel's programmes on a UTC day, for the guide grid, as the JSON text the worker wrote; or null.
function schedule(id, key, day) {
  var folder = !guideHidden({ pl: id, key: String(key) }) && scheduleOf(id, String(key));
  return folder && /^\d{8}$/.test(String(day)) ? iptvPack.read(folder, String(key), String(day)) : null;
}

// The folder a channel's days are read from, or null without a guide.
function scheduleOf(pl, key) {
  var cur = current[pl] || {};
  return cur.guide && /^[a-z][0-9a-z]{1,24}$/.test(key) ? path.join(plDir(pl), cur.guide, 'schedule') : null;
}

// Read the stored description for one channel, leaving the lineup's now/next compact.
function currentProgramme(id, key, cb) {
  var t = nowMs();
  function find(list) {
    var entry = isArray(list) && nowAndNext(list, t, true);
    return entry ? entry[0] : null;
  }
  function day(ms) { return new Date(ms).toISOString().slice(0, 10).replace(/-/g, ''); }
  if (id === tuner.ID) {
    return tuner.schedule(key, day(t) + '-' + Math.floor(new Date(t).getUTCHours() / 6), function (list) { cb(find(list)); });
  }
  if (!playlist(id)) return cb(null);

  function read(date) {
    var body = schedule(id, key, day(date));
    if (!body) return null;
    try { return find(JSON.parse(body)); } catch (e) { return null; }
  }
  var known = find(programmesOf({ pl: id, key: key }));
  // The grid files a programme under the UTC day it started.
  if (known) return cb(read(known.start));
  cb(read(t) || read(t - 24 * HOUR));
}

/*
 * A request to a receiver's OpenWebif from here, for the one thing that
 * cannot wait for a job: making a tuner free as a channel starts. The login
 * goes to curl on its stdin, as in the worker, never in a command line.
 * cb(parsed JSON or null).
 */
function enigma2Get(p, pathQuery, cb) {
  var bins = clientsFn().filter(function (b) { try { return fs.statSync(b).isFile(); } catch (e) { return false; } });
  if (!bins.length || !p.server) return cb(null);
  var bin = bins[0], url = p.server + pathQuery, args, config = null, wgetRc = null, spawnEnv = null;
  if (/wget$/.test(bin)) {
    args = ['-q', '-T', '8', '-U', 'Glasshouse/' + version, '-O', '-'];
    if (p.user) {
      wgetRc = path.join(dir, 'w-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2));
      var wu = String(p.user).replace(/[\r\n]/g, ''), wp = String(p.pass || '').replace(/[\r\n]/g, '');
      try {
        fs.writeFileSync(wgetRc, 'http_user = ' + wu + '\nhttp_password = ' + wp + '\nauth_no_challenge = on\n', { mode: 384 });
      } catch (e) { return cb(null); }
      /** @type {Object<string, string | undefined>} */
      var env = {};
      for (var ek in process.env) env[ek] = process.env[ek];
      env.WGETRC = wgetRc;
      spawnEnv = env;
    }
    args.push('--', url);
  } else {
    args = ['-fsS', '--max-time', '8', '-A', 'Glasshouse/' + version];
    if (p.user) {
      args.push('--basic', '-K', '-');
      config = 'user = "' + String(p.user + ':' + (p.pass || '')).replace(/[\\"]/g, '\\$&') + '"\n';
    }
    args.push('--', url);
  }
  var out = '', done = false;
  function finish(v) {
    if (wgetRc) { try { fs.unlinkSync(wgetRc); } catch (e) {} wgetRc = null; }
    if (!done) { done = true; cb(v); }
  }
  var child;
  try { child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'ignore'], env: spawnEnv || process.env }); } catch (e) { return finish(null); }
  child.on('error', function () { finish(null); });
  child.stdout.on('data', function (d) { if (out.length < 262144) out += d; });
  child.on('close', function (code) {
    if (code !== 0) return finish(null);
    try { finish(JSON.parse(out)); } catch (e) { finish(null); }
  });
  try { child.stdin.on('error', function () {}); child.stdin.end(config || ''); } catch (e) {}
}

/*
 * Before a channel from a receiver starts, with the owner's takeOver on: when
 * every tuner is busy and one of them only shows live TV, that tuner is moved
 * to the channel (zap), and the stream, from the same transponder, shares it.
 * A free tuner is used as it is, and a tuner recording, or one streaming for
 * another viewer, is never touched. Anything unexpected from the receiver
 * leaves things as they are. cb() when the stream may be asked for.
 */
var ZAP_SETTLE_MS = 1500;
function enigma2Free(p, streamUrlText, cb) {
  var m = /^https?:\/\/[^\/]+\/(.+)$/.exec(streamUrlText);
  var ref = m ? m[1] : '';
  try { ref = decodeURIComponent(ref); } catch (e) { ref = ''; }
  if (!/^1:0:[0-9A-Fa-f]+:[0-9A-Fa-f:]+$/.test(ref)) return cb();
  enigma2Get(p, '/api/about', function (about) {
    var tuners = about && about.info && isArray(about.info.tuners) ? about.info.tuners : null;
    if (!tuners || !tuners.length) return cb();
    var busy = function (t) { return !!(t.rec || t.live || t.stream); };
    if (tuners.some(function (t) { return !busy(t); })) return cb();
    if (!tuners.some(function (t) { return t.live && !t.rec; })) return cb();
    console.log('iptv: ' + p.id + ' has no free tuner, moving the one showing live TV');
    enigma2Get(p, '/api/zap?sRef=' + encodeURIComponent(ref), function () { setTimeout(cb, ZAP_SETTLE_MS); });
  });
}

/*
 * A channel's MPEG-TS stream passed on to Home as it arrives, nothing kept.
 * Two users:
 * - a tuner's channel: its stream port may ask for a login, which a <video>
 *   cannot send (and one in its URL is dropped by the browser), and the sound
 *   track chosen is kept (lib/iptv-tsaudio). Only the tuner's own host is
 *   asked, so the login cannot go elsewhere through a channel's address;
 * - Home's own player (mpegts.js), which reads the stream with fetch, and a
 *   provider sends no CORS headers. Xtream's live links redirect to a token
 *   on another host, followed here, a few hops at most.
 */
// A provider seen taking 7.5 to 11 s to accept a connection, on each of its two hops.
var RELAY_CONNECT_MS = 20000;
var RELAY_IDLE_MS = 20000;
var RELAY_HOPS = 4;
/*
 * Node 0.12's https has no CA bundle worth trusting (docs/IMPLEMENTATION.md), so on
 * such a TV an https link goes to the TV's player rather than through the relay.
 */
var RELAY_HTTPS = +String(process.versions.node).split('.')[0] >= 12;
/*
 * A provider's host can name several servers of which only some answer: one
 * seen with five, four never accepting a connection. Node connects to the first
 * and waits on it; curl and the TV's player go on to the next, after seconds
 * each. All are tried at once here and the first to connect is used, and kept
 * for the host's next request until it fails one.
 */
var RELAY_PROBE_MS = 4000;
var RELAY_ADDRESS_MS = 10 * 60 * 1000;
var relayAddresses = {};
function reachableAddress(host, port, cb) {
  if (net.isIP(host)) return cb(host);
  var key = host + ':' + port, known = relayAddresses[key];
  if (known && nowMs() - known.at < RELAY_ADDRESS_MS) return cb(known.address);
  dns.resolve4(host, function (err, addresses) {
    if (err || !addresses || !addresses.length) return cb(null);
    if (addresses.length === 1) return cb(addresses[0]);
    var done = false, left = addresses.length, sockets = [];
    var finish = function (address) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sockets.forEach(function (sock) { sock.destroy(); });
      if (address) relayAddresses[key] = { address: address, at: nowMs() };
      cb(address);
    };
    var timer = setTimeout(function () { finish(null); }, RELAY_PROBE_MS);
    addresses.forEach(function (address) {
      var sock = net.connect({ host: address, port: port });
      sockets.push(sock);
      sock.on('connect', function () { finish(address); });
      sock.on('error', function () { if (--left === 0) finish(null); });
    });
  });
}
function forgetAddress(host, port) { delete relayAddresses[host + ':' + port]; }

function isLoopbackHost(host) {
  return iptvParse.isLoopbackHost(host);
}

/*
 * A provider's stream that stops (closed after a burst, an error, 15 s with
 * nothing) is asked for again in the same response, waiting this long before
 * each try, and lib/iptv-splice joins it up: Home's player plays on from its
 * buffer and never sees the join. The tries start again after a minute of
 * steady stream. A satellite tuner's stream is passed on as it comes.
 */
var RELAY_RETRY_MS = [300, 1000, 2000, 3000, 4000, 5000, 5000];
/*
 * The tuners whose stream port refused a channel without the login (its
 * "authentication for HTTP stream" on): asked with it from then on, until
 * the server restarts.
 */
var streamAuth = {};
var relayRetryMs = RELAY_RETRY_MS;
var RELAY_STEADY_MS = 60000;
var RELAY_REJOIN_LOGS = 20;
/*
 * A tuner channel's sound tracks and teletext subtitle pages, as the relay
 * last read them from its PMT (lib/iptv-tsaudio): { audio: [{ pid, lang,
 * codec, ad }], chosen: PID or -1, text: [{ page, lang, hoh }] }.
 */
// The native player hides HTTP errors. Keep only the last tuner refusal for
// Home's automatic retry. A fresh OK press always tries the stream again.
var tunerBusy = null;
var soundTracks = {};
function tracksOf(id, key) {
  var at = id + ':' + key, t = soundTracks[at];
  if (!t && timeshift.recording() === at) mirrorAsked(at, false, null);
  return getTimeshiftSound().tracksFor(timeshift.sound(at), t ? { audio: t.audio, chosen: t.chosen, text: t.text } : null);
}

/*
 * The subtitles the relay reads from a tuner channel's teletext
 * (lib/iptv-teletext), with its clock for Home to show them in step: base,
 * the first video PTS the relay sent in this response, and latest, the last.
 * Home's player counts its time from the first or along the PTS, which it
 * tells apart by how near its time is to latest. Kept for every relay of a
 * channel open now, oldest first: the TV's player can open a second while
 * the first plays, and one that closes before its PMT must not hide the one
 * playing.
 */
var subtitleReaders = {};
var subtitleRuns = 0;
function relayTracks(at, sound) {
  // run: this relay's own, as its cues are counted from 1 again.
  var reader = { tele: null, dvb: null, base: -1, latest: -1, ready: false, run: ++subtitleRuns };
  (subtitleReaders[at] = subtitleReaders[at] || []).push(reader);
  sound.onTracks = function (tracks, chosen, subs) {
    reader.ready = true;
    soundTracks[at] = { run: reader.run, audio: tracks, chosen: chosen, text: getTimeshiftText().listed(subs).map(function (x) {
      return x.dvb ? { page: x.id, lang: x.lang, hoh: x.hoh, dvb: true } : { page: x.id, lang: x.lang, hoh: x.hoh };
    }) };
    var pages = subs.filter(function (x) { return !x.dvb; }), pictures = subs.filter(function (x) { return x.dvb; });
    if (pages.length && !reader.tele) reader.tele = new (getTeletext().Teletext)(pages);
    // Its pictures are drawn only once Home asks for them (subtitlesOf).
    if (JSON.stringify(pictures) !== JSON.stringify(reader.pictures || [])) { reader.pictures = pictures; reader.dvb = null; }
  };
  sound.wants = function (pid, start) {
    return pid === sound.videoPid ? start : !!((reader.tele && reader.tele.wanted(pid)) || (reader.dvb && reader.dvb.byPid[pid]));
  };
  sound.onPacket = function (p, pid) {
    if (reader.tele) reader.tele.packet(p, pid);
    if (reader.dvb) reader.dvb.packet(p, pid);
    if (pid !== sound.videoPid || !(p[1] & 0x40)) return;
    var pts = pesPts(p);
    if (pts < 0) return;
    if (reader.base < 0) reader.base = pts;
    reader.latest = pts;
  };
  return reader;
}

// A relay ended: its cues go, and its tracks unless another relay of the channel read them since.
function releaseTracks(at, reader) {
  var open = subtitleReaders[at], n = open ? open.indexOf(reader) : -1;
  if (n !== -1) open.splice(n, 1);
  if (open && !open.length) delete subtitleReaders[at];
  if (soundTracks[at] && soundTracks[at].run === reader.run) delete soundTracks[at];
}

/*
 * The recording of a channel (lib/iptv-timeshift) taps the tables of what it
 * pumps to the player and sends them here: the tracks when read, the
 * teletext cues and DVB packets while a page is asked for, and the video PTS. The
 * mirror below stands in subtitleReaders exactly as a relay's reader does, so
 * Home's polls and drawings are the relay's path unchanged. The tap is asked
 * for by those polls and left to fall asleep when they stop.
 */
var mirrorPages = Object.create(null);
var mirrorTimers = {};
var SUBS_IDLE_MS = 6000;

// Home is asking what this channel's subtitles are, or for a page's cues.
function mirrorAsked(at, using, page) {
  if (timeshift.recording() !== at) return false;
  if (using) mirrorPages[at] = page;
  // Only a page in use reads the packets: the list alone wakes the tables,
  // and says nothing more, so turning subtitles off never restarts them.
  timeshift.subs(at, true, !!using);
  if (!using) {
    // A list nobody reads still costs the recorder: PMT after PMT for no
    // one. The tables' wake is bound by time as a page's is, and stops.
    clearTimeout(mirrorTimers[at + ':off']);
    mirrorTimers[at + ':off'] = setTimeout(function () {
      delete mirrorTimers[at + ':off'];
      if (timeshift.recording() === at) timeshift.subs(at, false, false);
    }, SUBS_IDLE_MS * 3);
    return true;
  }
  // In use: every ask retimes the falling back, and the timer of the first
  // request is cancelled - a caption must not lose its reading mid-page.
  clearTimeout(mirrorTimers[at]);
  clearTimeout(mirrorTimers[at + ':off']);
  mirrorTimers[at] = setTimeout(function () { mirrorFall(at); }, SUBS_IDLE_MS);
  return true;
}

// The asking gave over: the reading falls to the tables alone, and after a
// while longer it stops, the channel's recording cost nothing till asked.
function mirrorFall(at) {
  delete mirrorTimers[at];
  (subtitleReaders[at] || []).forEach(function (r) { if (r.mirror) r.fwd = false; });
  timeshift.subs(at, true, false);
  clearTimeout(mirrorTimers[at + ':off']);
  mirrorTimers[at + ':off'] = setTimeout(function () {
    delete mirrorTimers[at + ':off'];
    if (timeshift.recording() === at) timeshift.subs(at, false, false);
  }, SUBS_IDLE_MS * 2);
}


// What the worker of the recording of at sent (lib/iptv-timeshift-worker).
function timeshiftSubs(at, m) {
  if (!m) {
    delete mirrorPages[at];
    clearTimeout(mirrorTimers[at]); clearTimeout(mirrorTimers[at + ':asked']); clearTimeout(mirrorTimers[at + ':off']);
    var open = subtitleReaders[at] || [];
    open.forEach(function (r) { if (r.mirror) r.mirror = 'gone'; });
    subtitleReaders[at] = open.filter(function (r) { return !r.mirror; });
    if (!subtitleReaders[at].length) delete subtitleReaders[at];
    if (soundTracks[at] && soundTracks[at].mirror) delete soundTracks[at];
    return;
  }
  var reader = null, open = subtitleReaders[at] || [];
  for (var i = 0; i < open.length; i++) if (open[i].mirror && open[i].mirror !== 'gone') reader = open[i];
  if (!reader) {
    reader = { mirror: true, playing: false, fwd: false, dvb: null, tele: null, pictures: [], pages: [],
      base: -1, latest: -1, run: ++subtitleRuns };
    open.push(reader);
    subtitleReaders[at] = open;
  }
  if (m.c) getTimeshiftText().restart(reader, ++subtitleRuns);
  if (m.t) {
    getTimeshiftText().setTracks(reader, m.t, mirrorPages[at]);
    soundTracks[at] = { mirror: true, run: reader.run, audio: [], chosen: -1,
      text: m.t.map(function (x) { return { page: x.id, lang: x.lang, hoh: x.hoh, dvb: !!x.dvb }; }) };
  }
  if (m.p) m.p.forEach(function (x) {
    var buf = toBuffer(x[1], 'base64');
    if (buf.length !== 188) return;
    if (reader.dvb) reader.dvb.packet(buf, x[0]);
  });
  if (m.x && reader.tele) reader.tele.add(m.x);
  if (m.v) {
    reader.playing = true;
    reader.base = m.v[0];
    reader.latest = m.v[1];
  }
  // The stream's own place where the player's connection began: the player
  // counts its time from there, so it, and not the tap's starting PTS, is
  // what a cue must be lined up against. (lib/iptv-timeshift-worker connPos.)
  if (m.a >= 0) reader.base = m.a;
}

// A packet's PES PTS, where it starts one with a PTS; else -1.
function pesPts(p) {
  var at = 4;
  if (p[3] & 0x20) at += 1 + p[4];
  if (at + 14 > 188 || p[at] !== 0 || p[at + 1] !== 0 || p[at + 2] !== 1 || !(p[at + 7] & 0x80)) return -1;
  return ((p[at + 9] & 0x0e) * 536870912) + (p[at + 10] << 22) + ((p[at + 11] & 0xfe) << 14) + (p[at + 12] << 7) + (p[at + 13] >> 1);
}

// A page's subtitles after seq, with the relay's clock: { cues: [{ seq, pts, lines }], base, latest, run }, or null.
function subtitlesOf(id, key, page, since) {
  var at = id + ':' + key;
  mirrorAsked(at, true, page);
  var dvb = /^D\d{1,4}-\d{1,5}$/.test(page);
  function matchingPictures(reader) {
    return (reader.pictures || []).filter(function (x) { return getDvbSub().idOf(x) === page; });
  }
  var reader = getTimeshiftText().readerFor(subtitleReaders[at] || [], function (candidate) {
    if (dvb) return matchingPictures(candidate).length > 0;
    if (!candidate.tele) return false;
    var pages = candidate.mirror ? candidate.pages : candidate.tele.pages;
    return Object.keys(pages).some(function (key) { return pages[key].id === page; });
  });
  if (reader && dvb) {
    var asked = matchingPictures(reader);
    if (!reader.dvb || !reader.dvb.tracks[page]) reader.dvb = new (getDvbSub().DvbSub)(asked);
    return { cues: reader.dvb.cues(page, since > 0 ? since : 0), base: reader.base, latest: reader.latest, run: reader.run };
  }
  if (!reader || !/^[1-8][0-9A-F]{2}$/.test(page)) return null;
  return { cues: reader.tele.cues(page, since > 0 ? since : 0), base: reader.base, latest: reader.latest, run: reader.run };
}

// A sound track asked for: { pid }, { lang } (ISO 639) or both, or null.
function soundPick(q) {
  if (!q) return null;
  var pid = parseInt(q.audio, 10), lang = String(q.lang || '').toLowerCase(), pick = {};
  if (pid > 0 && pid < 8191) pick.pid = pid;
  if (/^[a-z]{3}$/.test(lang)) pick.lang = lang;
  return pick.pid || pick.lang ? pick : null;
}
function soundQuery(pick) {
  if (!pick) return '';
  return (pick.pid ? '&audio=' + pick.pid : '') + (pick.lang ? '&lang=' + pick.lang : '');
}

/*
 * A tuner channel's HLS address: openATV's HLS server (enigma2-live555), on
 * the port and path its OpenWebif named (8090 and stream), the channel named
 * by its reference in ref, as OpenWebif names it. It transcodes one channel
 * at a time.
 */
function enigma2HlsUrl(tsUrl, hls) {
  var u = urlLib.parse(tsUrl), ref = '';
  try { ref = decodeURIComponent((u.pathname || '').replace(/^\//, '')); } catch (e) { ref = ''; }
  return 'http://' + u.hostname + ':' + hls.port + '/' + hls.path + '.m3u8?ref=' + encodeURIComponent(ref);
}

/*
 * A tuner whose OpenWebif says it transcodes (meta.transcoding, read with
 * its playlist) serves a channel transcoded on a port of its own, 8002 by
 * default: MPEG-TS with H.264 at the size set in its transcoding settings
 * and one AAC track, the stream's only program (numbered 1 on the receiver
 * tried). The playlist's transcodePort replaces 8002 where set.
 */
var TRANSCODE_PORT = 8002;
function transcodePortOf(p) { return p.transcodePort || TRANSCODE_PORT; }
function transcodes(id) { return !!(cache.meta[id] && cache.meta[id].transcoding === true); }

// The ways a tuner can play its channels: MPEG-TS, and HLS and transcoded where it serves them.
function tunerOutputs(p) {
  var outs = ['ts'];
  if (hlsOf(p.id)) outs.push('hls');
  if (transcodes(p.id)) outs.push('transcode');
  return outs;
}

// A channel's way as saved: transcoded (transcode) or as HLS (flip) where the tuner serves it, else MPEG-TS.
function tunerOutput(p, key, outs) {
  if (outs.indexOf('transcode') !== -1 && isArray(p.transcode) && p.transcode.indexOf(key) !== -1) return 'transcode';
  return outs.indexOf('hls') !== -1 && isArray(p.flip) && p.flip.indexOf(key) !== -1 ? 'hls' : 'ts';
}

// The HLS a tuner's OpenWebif named when its playlist was last read: { port, path }, or null.
function hlsOf(id) {
  var h = cache.meta[id] && cache.meta[id].hls;
  return h && h.port > 0 && h.port < 65536 && /^[A-Za-z0-9._-]{1,64}$/.test(String(h.path)) ? h : null;
}

// An Enigma2 stream's program number: the service ID, the reference's fourth field (hex).
// Whether an Enigma2 stream is a radio service: its reference's third field, the service type, 2 or 0xA (radio with AAC).
function enigma2Radio(url) {
  var path = '';
  try { path = decodeURIComponent(urlLib.parse(url).pathname || ''); } catch (e) { return false; }
  var type = parseInt(path.replace(/^\//, '').split(':')[2], 16);
  return type === 2 || type === 10;
}

function enigma2Program(url) {
  var path = '';
  try { path = decodeURIComponent(urlLib.parse(url).pathname || ''); } catch (e) { return 0; }
  var n = parseInt(path.replace(/^\//, '').split(':')[3], 16);
  return n > 0 && n < 65536 ? n : 0;
}

/*
 * Silence that long is a stream stopped. A provider seen sending a channel in
 * bursts about 10 s apart, and going quiet for good without closing.
 */
var RELAY_STALL_MS = 15000;
var relayStallMs = RELAY_STALL_MS;

/*
 * A receiver's encoder serves one transcoded stream at a time: a second
 * request takes it, and the first is answered 502 (seen on the receiver
 * tried, with the second asked a second after the first). A provider's
 * account may allow one connection, and drops every stream of it about
 * every 20 s while more are open. The TV's player opens a channel a second
 * time while the first plays (relayTracks; three at a time seen on a C4),
 * and Home's preview and player can overlap, so a channel's relays share
 * one request: each gets its own view of the response, the stream from the
 * moment it joined, and the request ends when the last of them goes. The
 * feed is keyed by the channel, not the link, so a relay joining after a
 * panel's redirect joins the stream behind it rather than asking for a new
 * token. lib.request's part the relay uses: on('error'), end(), abort(), and
 * of the response statusCode, headers, data, end, error and close, pause()
 * and resume().
 */
var sharedFeeds = {};
// Only the full-screen On demand feed keeps recent provider bytes.
var PAUSE_TAIL_BYTES = 4 * MB, PAUSE_TAIL_MS = 8000, PAUSE_TAIL_CHUNKS = 1024;
var pauseTail = null;
// The channels, as delivered to a player, that record from Pause rather than all the time.
var onDemand = {};

function rememberPauseBytes(feed, channel, bytes) {
  var now = nowMs();
  if (!onDemand[channel] || playing !== channel || now >= shownUntil) return;
  if (!pauseTail || pauseTail.feed !== feed) {
    if (now >= fullUntil || timeshift.recording()) return;
    pauseTail = { feed: feed, channel: channel, chunks: [], bytes: 0 };
  }
  var chunks = pauseTail.chunks;
  chunks.push({ at: now, bytes: bytes });
  pauseTail.bytes += bytes.length;
  while (pauseTail.bytes > PAUSE_TAIL_BYTES || chunks.length > PAUSE_TAIL_CHUNKS || chunks[0].at < now - PAUSE_TAIL_MS) {
    pauseTail.bytes -= chunks.shift().bytes.length;
    if (!chunks.length) break;
  }
}

function pauseBacklog(feed, ahead, program) {
  if (!pauseTail || pauseTail.feed !== feed) return [];
  var now = nowMs(), chunks = pauseTail.chunks.filter(function (c) { return c.at >= now - PAUSE_TAIL_MS; });
  if (!chunks.length) return [];
  var ms = typeof ahead === 'number' && isFinite(ahead) ? Math.max(0, ahead * 1000) : 0;
  var target = chunks[chunks.length - 1].at - ms, start = 0, pat = -1, tables = -1, access = -1, from;
  var parser = new (getTsAudio().TsAudio)(null, program);
  parser.wants = function (pid, begins) { return begins && (pid === 0 || pid === parser.videoPid); };
  parser.onPacket = function (packet, pid) {
    if (pid === 0 && (packet[1] & 0x40)) pat = from;
    if (pid === parser.pmtPid && (packet[1] & 0x40)) tables = pat;
    if (tables >= 0 && pid === parser.videoPid && (packet[3] & 0x20) &&
        packet[4] > 0 && packet[4] <= 183 && (packet[5] & 0x40)) access = tables;
  };
  for (var i = 0; i < chunks.length && chunks[i].at <= target; i++) {
    // Allow time for tables and a keyframe on streams without random access flags.
    if (chunks[i].at <= target - 1000) start = i;
    from = parser.carry ? Math.max(0, i - 1) : i;
    parser.feed(chunks[i].bytes);
  }
  return chunks.slice(access < 0 ? start : access).map(function (c) { return c.bytes; });
}
/*
 * A relay that holds the shared stream back that long while another reads
 * is closed: a connection the TV's player stopped reading but kept open
 * would otherwise stall the one it plays.
 */
var SHARE_STUCK_MS = 10000;
var shareStuckMs = SHARE_STUCK_MS;
function sharedRequest(feedKey, lib, onStuck, channel, options, onResponse) {
  var feed = sharedFeeds[feedKey];
  if (!feed) {
    feed = sharedFeeds[feedKey] = { subs: [], up: null, stuckTimer: null };
    var forget = function () {
      if (sharedFeeds[feedKey] === feed) delete sharedFeeds[feedKey];
      if (pauseTail && pauseTail.feed === feed) pauseTail = null;
    };
    var each = function (ev, arg) {
      feed.subs.slice().forEach(function (x) {
        var to = x.up || (ev === 'error' ? x.req : null);
        if (to && (ev !== 'error' || to.listeners('error').length)) to.emit(ev, arg);
      });
    };
    feed.real = lib.request(options, function (up) {
      // Not streaming (a redirect, a refusal): the next relay asks afresh.
      if (up.statusCode !== 200) forget();
      feed.up = up;
      up.socket.setTimeout(RELAY_IDLE_MS, function () { feed.real.abort(); });
      feed.subs.slice().forEach(function (x) { answerFeed(feed, x); });
      up.on('data', function (chunk) {
        feed.flowing = true;
        if (up.statusCode === 200) rememberPauseBytes(feed, channel, chunk);
        each('data', chunk);
      });
      up.on('end', function () { forget(); each('end'); });
      up.on('error', function (e) { forget(); each('error', e); });
      up.on('close', function () { forget(); clearTimeout(feed.stuckTimer); each('close'); });
    });
    feed.real.on('error', function (e) { forget(); each('error', e); });
    feed.real.end();
  }
  return subscribeFeed(feedKey, feed, onStuck, onResponse);
}

function subscribeFeed(feedKey, feed, onStuck, onResponse) {
  var req = /** @type {any} */ (new EventEmitter());
  var sub = { req: req, up: null, onResponse: onResponse, onStuck: onStuck, paused: false };
  feed.subs.push(sub);
  pauseFeed(feed);
  if (feed.up) process.nextTick(function () { if (feed.subs.indexOf(sub) !== -1) answerFeed(feed, sub); });
  req.end = function () {};
  req.abort = function () {
    var at = feed.subs.indexOf(sub);
    if (at === -1) return;
    feed.subs.splice(at, 1);
    if (!feed.subs.length) {
      if (sharedFeeds[feedKey] === feed) delete sharedFeeds[feedKey];
      if (pauseTail && pauseTail.feed === feed) pauseTail = null;
      clearTimeout(feed.stuckTimer);
      feed.real.abort();
    } else pauseFeed(feed);
  };
  return req;
}

// One relay's view of the shared response.
function answerFeed(feed, sub) {
  if (sub.up) return;
  var up = sub.up = /** @type {any} */ (new EventEmitter());
  up.statusCode = feed.up.statusCode;
  up.headers = feed.up.headers;
  up.socket = { setTimeout: function () {} };
  up.pause = function () { if (!sub.paused) { sub.paused = true; sub.pausedAt = nowMs(); } pauseFeed(feed); };
  up.resume = function () { sub.paused = false; pauseFeed(feed); };
  sub.onResponse(up);
}

// Held while any relay of it waits for its player to drain; one that holds it while another reads is closed in time.
function pauseFeed(feed) {
  if (!feed.up) return;
  var held = feed.subs.filter(function (x) { return x.paused; });
  clearTimeout(feed.stuckTimer);
  feed.stuckTimer = null;
  if (!held.length) return feed.up.resume();
  feed.up.pause();
  if (held.length === feed.subs.length) return;
  var since = Math.min.apply(null, held.map(function (x) { return x.pausedAt; }));
  feed.stuckTimer = setTimeout(function () {
    feed.stuckTimer = null;
    feed.subs.filter(function (x) { return x.paused && nowMs() - x.pausedAt >= shareStuckMs; }).forEach(function (x) {
      if (x.onStuck) x.onStuck(); else x.req.abort();
    });
    pauseFeed(feed);
  }, Math.max(0, since + shareStuckMs - nowMs()));
}

/*
 * A provider's relays open now, per playlist: { chan, since, stop }. An
 * account that allows N connections has at most N channels relayed: a new
 * channel closes the oldest other before it connects, so the panel never
 * sees one more than it allows.
 */
var accountRelays = {};
function makeRoomFor(id, chan, limit) {
  var open = accountRelays[id] || [];
  var others = [];
  open.forEach(function (r) { if (r.chan !== chan && others.indexOf(r.chan) === -1) others.push(r.chan); });
  // The recording for Pause reads its channel on a connection of its own, which counts as the oldest.
  var rec = timeshift.recording(), recChan = rec && rec.indexOf(id + ':') === 0 ? rec.slice(id.length + 1) : null;
  if (recChan !== null && recChan !== chan && others.indexOf(recChan) === -1) others.unshift(recChan);
  while (others.length >= limit) {
    var oldest = others.shift();
    if (oldest === recChan) {
      console.log('iptv: relay for ' + id + ' ended the recording of an older channel: the account allows ' + limit);
      timeshift.release(id + ':' + chan);
      continue;
    }
    open.filter(function (r) { return r.chan === oldest; }).forEach(function (r) {
      console.log('iptv: relay for ' + id + ' closed an older channel: the account allows ' + limit);
      r.stop();
    });
  }
}

function relayFeedKey(p, key, s) {
  if (s.output === 'transcode') return s.url;
  if (!onDemand[p.id + ':' + key] && (p.kind === 'enigma2' || p.kind === 'hdhomerun')) return null;
  return p.id + ':' + key;
}

function relayProgram(p, s) {
  return p.kind !== 'enigma2' || s.output === 'transcode' ? 0 : enigma2Program(s.url);
}

function recordedService(p, s) {
  return { program: relayProgram(p, s), radio: !!(s.radio && (p.kind === 'enigma2' || p.kind === 'hdhomerun')) };
}

/** @param {{ahead: number}} [joinLive] */
function relayStream(id, key, req, res, as, pick, joinLive) {
  var upstream = null, closed = false, tries = 0, retryTimer = null, flowingSince = 0, lostAt = 0, rejoins = 0;
  function refuse(code, why) {
    if (res.headersSent) return res.end();
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: false, error: why }));
  }
  // A tuner's channel is relayed as MPEG-TS or transcoded, whatever it plays as on its own (its HLS goes straight to the player).
  var p = playlist(id), s = streamUrl(id, key, p && p.kind === 'enigma2' ? (as === 'transcode' ? 'transcode' : 'ts') : as);
  // Transcoding no longer offered (the tuner says it cannot): the channel's MPEG-TS, never its HLS.
  if (s && s.output === 'hls') s = streamUrl(id, key, 'ts');
  if (!p || !s) return refuse(404, 'no-stream');
  var tuner = p.kind === 'enigma2' || p.kind === 'hdhomerun';
  if (tuner) {
    var target = urlLib.parse(s.url), own = urlLib.parse(p.server || '');
    if (!target.hostname || target.protocol !== 'http:' || target.hostname.toLowerCase() !== String(own.hostname || '').toLowerCase()) return refuse(403, 'forbidden');
  } else if (s.format !== 'ts') return refuse(404, 'no-stream');
  var originLoopback = isLoopbackHost(urlLib.parse(s.url).hostname);
  // Tvheadend pass streams can trip the restart detector mid-broadcast.
  // Forward the original packets and let the native player handle the timestamps.
  var login = tvheadendLogin(p, s.url);
  // native=1: the TV's own player reads it (deliverStream), the stream as it comes; it reconnects itself.
  var forNative = /[?&]native=1(&|$)/.test(String(req && req.url || ''));
  var splice = tuner || login || forNative ? null : new (getSplice().Splice)();
  // Its sound tracks read, and the one chosen kept (lib/iptv-tsaudio). A satellite tuner sends every
  // channel of the transponder in the list of programs, where its encoder, and any other source, has one.
  var program = relayProgram(p, s);
  var sound = login ? null : new (getTsAudio().TsAudio)(pick, program);
  // The **On demand** feed writes the recording ahead of the picture.
  var reader = sound && !joinLive ? relayTracks(id + ':' + key, sound) : null;
  // One bounded log entry per tune. Separate waiting for HTTP, transport
  // bytes and the first packets ready for the TV's player.
  var tune = p.kind === 'hdhomerun' ? { event: 'tuner-start', pl: id, key: key } : null;
  var requestedAt = tune ? nowMs() : 0;
  function reportTune(reason, code) {
    if (!tune) return;
    tune.why = reason;
    tune.after = nowMs() - requestedAt;
    if (code) tune.code = code;
    streamEvent(tune);
    tune = null;
  }
  // A radio station goes out with a black picture, which the TV's player takes where it refuses one with no video.
  var radio = !joinLive && tuner && s.radio ? new (getTsAudio().RadioMux)(sound) : null;
  var sentAt = 0, keepAlive = null;
  function stopKeepAlive() { clearInterval(keepAlive); keepAlive = null; }
  var feedKey = relayFeedKey(p, key, s);
  // Closed from here: an older channel of an account that allows no more, or a connection holding the shared stream back.
  function stopOwn() {
    if (closed) return;
    hangUp();
    if (res.headersSent) res.end(); else refuse(409, 'replaced');
  }
  var account = !tuner && cache.meta[id] && cache.meta[id].account;
  var mark = { chan: key, since: nowMs(), stop: stopOwn };
  if (!tuner) {
    if (account && account.maxConnections > 0) makeRoomFor(id, key, account.maxConnections);
    (accountRelays[id] = accountRelays[id] || []).push(mark);
  }
  function unmark() {
    var open = accountRelays[id], at = open ? open.indexOf(mark) : -1;
    if (at !== -1) open.splice(at, 1);
    if (open && !open.length) delete accountRelays[id];
  }

  // Before the stream has started, Home hears why; after, the stream is asked for again.
  function fail(code, why) {
    if (closed) return;
    reportTune(why, code);
    if (!res.headersSent) { stopKeepAlive(); return refuse(code, why); }
    if (!splice) { stopKeepAlive(); return res.end(); }
    if (flowingSince && nowMs() - flowingSince > RELAY_STEADY_MS) tries = 0;
    if (tries >= relayRetryMs.length) {
      console.log('iptv: relay for ' + id + ' gave up rejoining after ' + tries + ' tries');
      stopKeepAlive();
      return res.end();
    }
    if (!lostAt) lostAt = nowMs();
    flowingSince = 0;
    splice.restart();
    clearTimeout(retryTimer);
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (!closed) ask(s.url, 0);
    }, relayRetryMs[tries++]);
  }

  function ask(link, hops) {
    var u = urlLib.parse(link), lib = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
    if (!lib || !u.hostname) return fail(502, 'network');
    var headers = { 'User-Agent': tuner ? 'Glasshouse/' + version : timeshift.UA, Connection: 'close' };
    if (login && hops === 0) headers.Authorization = 'Basic ' + toBuffer(login, 'utf8').toString('base64');
    if (tuner && streamAuth[id] && p.user) headers.Authorization = 'Basic ' + toBuffer(p.user + ':' + (p.pass || ''), 'utf8').toString('base64');
    var port = +(u.port || (lib === https ? 443 : 80));
    reachableAddress(u.hostname, port, function (address) {
      if (closed) return;
      if (!originLoopback && address && isLoopbackHost(address)) {
        console.log('iptv: relay for ' + id + ' refused host resolving to loopback');
        return fail(502, 'forbidden');
      }
      // The host's name still goes in Host and, over https, in SNI and the certificate check.
      if (address) headers.Host = u.host;
      askAt(lib, u, port, address || u.hostname, headers, link, hops, null);
    });
  }

  function askAt(lib, u, port, address, headers, link, hops, feed) {
    var options = { host: address, port: port, path: u.path, method: 'GET', agent: false, headers: headers };
    if (lib === https) options.servername = u.hostname;
    var settled = false;
    // Once per request: on node 0.12 an abort also raises 'error', and a response closes with 'end' and 'close'.
    function done(code, why, forget) {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      if (forget) forgetAddress(u.hostname, port);
      if (upstream === mine) fail(code, why);
    }
    // Each hop its own request: a late timeout or error on one that redirected must not touch the next.
    // A transcoded channel's relays share the one request its encoder serves, a provider's the one its account allows (sharedRequest).
    var request = feed ? function (unused, answer) { return subscribeFeed(feedKey, feed, stopOwn, answer); } :
      feedKey ? sharedRequest.bind(null, feedKey, lib, stopOwn, id + ':' + key) : lib.request.bind(lib);
    var mine = request(options, function (up) {
      clearTimeout(connectTimer);
      if (tune) { tune.headersMs = nowMs() - requestedAt; tune.code = up.statusCode; }
      var to = up.headers.location;
      if (!tuner && up.statusCode >= 300 && up.statusCode < 400 && to && hops < RELAY_HOPS) {
        var nextUrl = urlLib.resolve(link, String(to));
        if (!originLoopback && isLoopbackHost(urlLib.parse(nextUrl).hostname)) {
          up.resume();
          console.log('iptv: relay for ' + id + ' refused redirect to loopback');
          return done(502, 'forbidden');
        }
        settled = true;
        up.resume();
        return ask(nextUrl, hops + 1);
      }
      // A tuner's stream port that wants the login: asked again with the one saved for its OpenWebif.
      if (tuner && (up.statusCode === 401 || up.statusCode === 403) && p.user && !headers.Authorization) {
        up.resume();
        settled = true;
        streamAuth[id] = true;
        console.log('iptv: relay for ' + id + ' asked for the login, sent from now on');
        return ask(link, hops);
      }
      if (up.statusCode !== 200) {
        up.resume();
        if (p.kind === 'hdhomerun' && up.statusCode === 503 && /^805\b/.test(up.headers['x-hdhomerun-error'] || '')) {
          if (!closed) tunerBusy = { channel: id + ':' + key, until: nowMs() + 5000 };
          return done(503, 'tuner-busy');
        }
        console.log('iptv: relay for ' + id + ' answered ' + up.statusCode);
        return done(502, up.statusCode === 401 || up.statusCode === 403 ? 'login' : 'http');
      }
      if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'video/MP2T', 'Cache-Control': 'no-store' });
      else if (rejoins++ < RELAY_REJOIN_LOGS) console.log('iptv: relay for ' + id + ' rejoined the stream after ' + (nowMs() - lostAt) + ' ms');
      if (radio && !keepAlive) {
        keepAlive = setInterval(function () {
          if (closed || res.finished) return stopKeepAlive();
          if (nowMs() - sentAt < RADIO_IDLE_MS) return;
          sentAt = nowMs();
          res.write(getTsAudio().NULLS);
        }, RADIO_IDLE_MS);
      }
      lostAt = 0;
      flowingSince = nowMs();
      var quiet = function () {
        if (closed || settled) return;
        console.log('iptv: relay for ' + id + ' heard nothing for ' + relayStallMs + ' ms');
        done(502, 'stalled');
        mine.abort();
      };
      // Timed only while reading: held back for a player that has enough is no silence.
      var stallTimer = null;
      var listen = function () {
        clearTimeout(stallTimer);
        stallTimer = splice && !settled && !closed ? setTimeout(quiet, relayStallMs) : null;
      };
      listen();
      if (!splice) up.socket.setTimeout(RELAY_IDLE_MS, function () { mine.abort(); });
      // False when the response is full.
      function forwardChunk(chunk) {
        if (upstream !== mine || closed) return true;
        if (tune && tune.firstMs === undefined) tune.firstMs = nowMs() - requestedAt;
        var out = splice ? splice.feed(chunk) : chunk;
        if (sound && out && out.length) {
          var parsed = sound.feed(out);
          if (!joinLive) out = parsed;
        }
        if (radio) out = out && out.length ? radio.feed(out) : null;
        if (out && out.length) {
          sentAt = nowMs();
          if (tune) reportTune('packets');
        }
        /*
         * The channel started again from new timestamps (a provider seen doing so,
         * refusing and repeating meanwhile): ended here, Home opens it again at once
         * with a player that takes them, where its last discarded all it was sent.
         */
        if (splice && splice.restarted) {
          console.log('iptv: relay for ' + id + ' ended at the channel starting again');
          closed = true;
          upstream.abort();
          res.end();
          return true;
        }
        return !out || res.write(out);
      }
      function waitForDrain() {
        clearTimeout(stallTimer);
        up.pause();
        res.once('drain', function () { up.resume(); listen(); });
      }
      up.on('data', function (chunk) {
        // Late bytes of a hop given up on must not set its stall timer again.
        if (upstream !== mine || closed) return clearTimeout(stallTimer);
        if (forwardChunk(chunk)) listen(); else waitForDrain();
      });
      if (feed && joinLive) {
        // Feed both sides of the join through the same parser, including split packets.
        // Flush the bounded prefix synchronously before the provider can deliver new data.
        var prefix = pauseBacklog(feed, joinLive.ahead, program);
        if (pauseTail && pauseTail.feed === feed) pauseTail = null;
        var ready = true;
        prefix.forEach(function (chunk) { if (!forwardChunk(chunk)) ready = false; });
        if (!ready) waitForDrain();
      }
      // Node 16 ends an aborted response with 'close' alone, no 'end' or 'error'.
      var stopped = function () { clearTimeout(stallTimer); done(502, 'ended'); };
      up.on('end', stopped);
      up.on('error', stopped);
      up.on('close', stopped);
    });
    upstream = mine;
    /*
     * From the request, not the socket: a request's own timeout starts only once
     * connected, so a server that never accepts was waited on for good. Answered
     * here: an abort raises no 'error' on node 16.
     */
    var connectTimer = setTimeout(function () {
      done(504, 'timeout', true);
      mine.abort();
    }, RELAY_CONNECT_MS);
    mine.on('error', function () { done(502, 'network', true); });
    mine.end();
  }
  // A channel change hangs up at once: an account may allow one connection.
  function hangUp() {
    reportTune('closed');
    stopKeepAlive();
    unmark();
    if (reader) releaseTracks(id + ':' + key, reader);
    if (closed) return;
    closed = true;
    clearTimeout(retryTimer);
    if (upstream) upstream.abort();
  }
  req.on('close', hangUp);
  res.on('close', hangUp);
  // Ended from this side (the tuner's stream over): no 'close' follows on every node.
  res.on('finish', hangUp);
  if (!joinLive) return ask(s.url, 0);
  var feed = sharedFeeds[feedKey];
  if (!feed || !feed.flowing) return refuse(409, 'no-live-relay');
  // The live feed already resolved redirects and authenticated the source.
  var target = urlLib.parse(s.url);
  askAt(null, target, 0, target.hostname, {}, s.url, 0, feed);
}

function recordRelay(id, key, input, as, pick, ahead) {
  var req = /** @type {any} */ (new EventEmitter()), res = /** @type {any} */ (new EventEmitter());
  req.url = '?native=1';
  var accepted = false;
  res.writeHead = function (status) { res.headersSent = true; accepted = status === 200; };
  res.write = function (chunk) { return accepted ? input.write(chunk) : true; };
  res.end = function () { res.finished = true; input.end(); res.emit('finish'); };
  input.on('drain', function () { res.emit('drain'); });
  relayStream(id, key, req, res, as, pick, { ahead: ahead });
  return function () { req.emit('close'); if (input.destroy) input.destroy(); else input.end(); };
}

// On webOS 2, whose player speaks no TLS newer than 1.0, an HLS channel of a server that refuses it comes through the TV (lib/iptv-hls).
var throughTv = false;
function forPlayer(cb) {
  if (!throughTv) return cb;
  return function (s) {
    if (!s || s.format !== 'hls') return cb(s);
    getSecureHls().open(s.url, function (url) {
      s.url = url;
      if (!s.fallback) return cb(s);
      getSecureHls().open(s.fallback, function (backup) { s.fallback = backup; cb(s); });
    });
  };
}

/*
 * An HLS channel in the sound track chosen for it (lib/iptv-hls pickSound):
 * its address becomes ours, with sounds, the tracks its playlist lists, and
 * sound, the place of that one. Where the playlist does not list the tracks
 * (sounds empty) the channel stays as it is, and Home switches in the player.
 */
function inSound(q, cb) {
  if (!q || !q.sounds || !(q.lang || q.name)) return cb;
  var want = { lang: str(q.lang, 60), name: str(q.name, 60), at: parseInt(q.at, 10), of: parseInt(q.of, 10) };
  return function (s) {
    if (!s || s.error || s.format !== 'hls') return cb(s);
    getSecureHls().pickSound(s.url, want, throughTv, function (r) {
      if (r) { s.url = r.url; s.sounds = r.sounds; s.sound = r.chosen; }
      cb(s);
    });
  };
}

/*
 * The URL Home plays a channel from: the provider's, or, for a channel played
 * full screen while live TV may pause, the recording's on the TV
 * (lib/iptv-timeshift). MPEG-TS only: an HLS channel's player fetches its
 * own segments. A preview of the channel being recorded plays the recording
 * too; any other channel's play ends it. cb(stream or null).
 */
/** @param {{page: number, n: number}} [turn] */
function playUrl(id, key, full, cb, as, pick, retry, turn) {
  if (full && !acceptPlayerTurn(turn)) return cb({ error: 'no-stream' });
  cb = inSound(pick, forPlayer(cb));
  var s = streamUrl(id, key, as);
  if (!s) return cb(null);
  if (s.format === 'dash') return dashProtection(s, function () { deliverStream(id, key, full, s, cb); });
  if (as) s.as = as;
  s.pick = soundPick(pick);
  var owner = playlist(id);
  // Only the TV's full-screen live player needs the alternate. Keep recording and probing on the primary.
  if (full && owner && owner.kind === 'm3u' && !owner.login && !s.radio && s.format === 'hls') {
    var backup = iptvPack.read(path.join(plDir(id), current[id].sel, 'streams'), key, 'fallback');
    if (backup) s.fallback = backup;
  }
  if (owner && owner.kind === 'hdhomerun' && tunerBusy && tunerBusy.channel === id + ':' + key) {
    var busy = retry && nowMs() < tunerBusy.until;
    tunerBusy = null;
    if (busy) return cb({ error: 'tuner-busy' });
  }
  if (owner && owner.kind === 'enigma2' && owner.takeOver === true) {
    return enigma2Free(owner, s.tsUrl || s.url, function () {
      if (olderPlayerTurn(turn)) return cb({ error: 'no-stream' });
      deliverStream(id, key, full, s, cb);
    });
  }
  deliverStream(id, key, full, s, cb);
}

/*
 * A programme from a channel's archive (catch-up), from start (ms) to end:
 * on Xtream, for a channel the provider keeps an archive of (an M3U's own
 * catch-up is m3uCatchupUrl's), a programme
 * started within those days. As HLS where the account allows it, which the
 * TV's player can seek in. cb(stream or null), as playUrl's.
 */
var ARCHIVE_MAX_MIN = 6 * 60;
var ARCHIVE_TAIL_MIN = 5;
function catchupUrl(id, key, start, end, cb) {
  cb = forPlayer(cb);
  var p = playlist(id), cur = current[id] || {};
  if (p && p.kind === 'm3u') return m3uCatchupUrl(id, key, start, end, cb);
  if (!p || p.kind !== 'xtream' || !cur.sel || typeof key !== 'string' || !/^x\d{1,12}$/.test(key)) return cb(null);
  var added = cache.added[id];
  var a = added && added.channels && added.channels[key];
  var t = nowMs();
  if (!a || !(a.archive > 0) || a.drm || a.headers || a.unsupported) return cb(null);
  if (!(start > 0) || !(end > start) || start > t || start < t - a.archive * 24 * HOUR) return cb(null);
  // A few minutes past the guide's end, as programmes run late; one still on, the panel serves what it has so far.
  var minutes = Math.min(ARCHIVE_MAX_MIN, Math.ceil((end - start) / 60000) + ARCHIVE_TAIL_MIN);
  var stream = xtreamArchive(p, key, start, minutes);
  if (!stream) return cb(null);
  var at = id + ':' + key;
  playing = at;
  timeshift.release(null);
  cb(stream);
}

function xtreamArchive(p, key, start, minutes) {
  var account = cache.meta[p.id] && cache.meta[p.id].account;
  var ext = account && account.format === 'ts' ? 'ts' : 'm3u8';
  return { url: xtreamArchiveUrl(p.server, p.user, p.pass, key.slice(1), start, minutes, account ? account.utcOffset : null, ext),
    format: ext === 'ts' ? 'ts' : 'hls', account: !!account, maxConnections: account ? account.maxConnections : null, switchable: false };
}

/*
 * The same from an M3U playlist's own catch-up (lib/iptv-catchup): its
 * template, kept beside the channel's link, filled in for the programme.
 * One still on ends at now. open marks an archive that plays on into live
 * from its start, which Home ends itself where the programme does.
 */
var catchupOffsetFn = function (ms) { return -new Date(ms).getTimezoneOffset(); };
function m3uCatchupUrl(id, key, start, end, cb) {
  var cur = current[id] || {}, added = cache.added[id];
  var a = added && added.channels && typeof key === 'string' && /^[a-z][0-9a-z]{1,24}$/.test(key) ? added.channels[key] : null;
  if (!cur.sel || !a || !a.catchup || a.drm || a.headers || a.unsupported) return cb(null);
  var conf = null, live = '';
  try {
    conf = JSON.parse(String(iptvPack.read(path.join(plDir(id), cur.sel, 'streams'), key, 'catchup') || 'null'));
    live = String(iptvPack.read(path.join(plDir(id), cur.sel, 'streams'), key, '') || '').replace(/\s+$/, '');
  } catch (e) { conf = null; }
  var t = nowMs();
  if (!conf || !(conf.seconds > 0) || !/^https?:\/\//i.test(live)) return cb(null);
  if (!(start > 0) || !(end > start) || start > t || start < t - conf.seconds * 1000) return cb(null);
  // As on Xtream, a few minutes past the guide's end and no more than ARCHIVE_MAX_MIN; one still on, up to now.
  var until = Math.min(t, end + ARCHIVE_TAIL_MIN * 60000, start + ARCHIVE_MAX_MIN * 60000);
  var built = getIptvCatchup().archiveUrl(conf, live, start, until, t, { offsetMin: catchupOffsetFn(start), channel: a.epgId || a.name, allowLoopback: allowLoopback });
  if (!built) return cb(null);
  var at = id + ':' + key;
  playing = at;
  timeshift.release(null);
  var format = getIptvCatchup().formatOf(built.url);
  var dash = format === 'dash' ? dashOf(id, cur.sel, key, built.url) || {} : null;
  cb({ url: built.url, format: format, dash: dash || undefined, open: built.open, account: false, maxConnections: null, switchable: false });
}

function deliverStream(id, key, full, s, cb) {
  var at = id + ':' + key;
  if (full && pauseTail && pauseTail.channel !== at) pauseTail = null;
  if (full) playing = at;
  timeshift.release(at);
  /*
   * A tuner's channel plays through the TV's relay: it sends the stream port's
   * login, which a player cannot, and keeps the sound track chosen, where the
   * TV's player would play the first one (lib/iptv-tsaudio).
   */
  var owner = playlist(id);
  var local = s.format === 'ts' && timeshift.current(at);
  if (local) { s.url = local; s.timeshift = true; s.tracks = 'relay'; return cb(s); }
  // Always does not record a tuner or a Tvheadend pass stream as it plays, so those record from Pause.
  var relayedOnly = !!((owner && owner.kind === 'enigma2') || tvheadendLogin(owner, s.url));
  // Not a channel with its playlist's own catch-up, which Home pauses through the provider's archive.
  var ownCatchup = cache.added[id] && cache.added[id].channels && cache.added[id].channels[key];
  s.pauseOnDemand = s.format === 'ts' && (RELAY_HTTPS || !/^https:/i.test(s.url)) && !(ownCatchup && ownCatchup.catchup && ownCatchup.archive > 0) &&
    (timeshiftMode() === 'demand' || (timeshiftMode() === 'always' && relayedOnly));
  onDemand[at] = s.pauseOnDemand;
  if (owner && owner.kind === 'enigma2' && s.format !== 'hls') {
    s.url = '/api/iptv/relay?pl=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key) + (s.output === 'transcode' ? '&as=transcode' : '') + soundQuery(s.pick);
    s.format = 'ts';
    s.tracks = 'relay';
    return cb(s);
  }
  if (tvheadendLogin(owner, s.url)) {
    // The pass profile can carry MPEG-2 video, which Home's MSE player cannot decode.
    s.url = '/api/iptv/relay?pl=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key);
    return cb(s);
  }
  // Home's own player reads MPEG-TS through the relay (relayStream), and so does the TV's (native=1):
  // the relays of a channel share one connection, and an account's limit is kept (makeRoomFor).
  var direct = s.url;
  if (s.format === 'ts' && !(owner && owner.kind === 'enigma2') && (RELAY_HTTPS || !/^https:/i.test(s.url))) {
    s.relay = '/api/iptv/relay?pl=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key) + (s.as ? '&as=' + s.as : '');
    if (!(owner && owner.kind === 'hdhomerun')) {
      s.relay += soundQuery(s.pick);
      s.url = s.relay + '&native=1';
      s.tracks = 'relay';
    }
  }
  function live() {
    if (owner && owner.kind === 'hdhomerun') {
      s.hdhomerun = true;
      // Use one relay for either player. MPEG-2 needs the native decoder from the start.
      s.url = s.relay + soundQuery(s.pick);
      s.tracks = 'relay';
      if (s.mpeg2) delete s.relay;
      else s.relay = s.url;
    }
    cb(s);
  }
  // A channel with its playlist's own catch-up pauses through the provider's archive instead (Home).
  var ownArchive = cache.added[id] && cache.added[id].channels && cache.added[id].channels[key];
  if (!full || timeshiftMode() !== 'always' || s.format !== 'ts' || (ownArchive && ownArchive.catchup && ownArchive.archive > 0)) return live();
  // The recording reads the provider itself: room made for it as for a relay.
  var account = cache.meta[id] && cache.meta[id].account;
  if (account && account.maxConnections > 0) makeRoomFor(id, key, account.maxConnections);
  timeshift.open(at, direct, function (r) {
    if (!r) return live();
    s.url = r.url; s.timeshift = true; delete s.relay; s.tracks = 'relay';
    cb(s);
  }, null, undefined, recordedService(owner, s));
}

/*
 * The channel Home is playing full screen, or null when none is: its name as
 * the lineup gives it, the id of its logo and the guide's programme on now,
 * when it has them. Home
 * Assistant shows them as the media player's title and picture.
 */
function nowPlaying() {
  if (!playing || nowMs() >= shownUntil) return null;
  var cut = playing.indexOf(':');
  var pl = playing.slice(0, cut);
  var added = cache.added[pl];
  var a = added && added.channels && added.channels[playing.slice(cut + 1)];
  var l = getLineup().byId[playing];
  var name = (l && l.name) || (a && a.name) || null;
  if (!name) return null;
  // The guide's programme on now, when the playlist has a guide: times in ms.
  var list = programmesOf((l && l.id === playing && listingsFrom(l)) || { pl: pl, key: playing.slice(cut + 1) });
  var t = nowMs(), prog = null;
  for (var i = 0; list && i < list.length; i++) {
    if (list[i][0] <= t && list[i][1] > t) prog = { title: list[i][2], start: list[i][0], end: list[i][1] };
  }
  var live = { id: playing, name: name, pl: pl, logo: (a && a.logo) || null, programme: prog, at: t, pausable: timeshiftMode() !== 'off' };
  if (radioTrack && radioTrack.id === playing && t < radioTrack.until && l && !l.locked && !l.unplayable) {
    live.track = { artist: radioTrack.artist, title: radioTrack.title };
  }
  return live;
}

/*
 * The radio station playing, for the line under the web dashboard's header, or
 * null: { id, name, artist, title }, the last two where the station sends its
 * track. Read with every /api/stats, so no guide is looked at. A station behind
 * the PIN is not named, as on the TV & Radio tab.
 */
function radioPlaying() {
  if (!playing || nowMs() >= shownUntil) return null;
  var l = getLineup().byId[playing];
  if (!l || !l.radio || l.locked || l.unplayable) return null;
  var track = radioTrack && radioTrack.id === playing && nowMs() < radioTrack.until && radioTrack.title !== l.name ? radioTrack : null;
  return { id: playing, name: l.name, artist: (track && track.artist) || '', title: (track && track.title) || '' };
}

/*
 * The lineup's playable channels for Home Assistant's media browser: the id to
 * play them by ('playlist:key'), the name, and the id of the logo.
 */
function haChannels() {
  var out = [];
  getLineup().channels.forEach(function (c) {
    // The TV's own channels have no stream for Home's player, which these are played in.
    var from = onlineSource(c);
    if (!from || c.missing || c.unplayable || c.pending || out.length >= 500) return;
    var added = cache.added[from.pl];
    var a = added && added.channels && added.channels[from.key];
    out.push({ id: from.pl + ':' + from.key, name: c.name, pl: from.pl, logo: (a && a.logo) || null });
  });
  return out;
}

// How far behind live the recording of a channel plays, and the room left; null without one.
function timeshiftStats(id, key) { return timeshift.stats(id + ':' + key); }

/*
 * Every channel of an Xtream account that offers both starts as MPEG-TS
 * rather than HLS; Yellow still switches one, kept in the playlist's hls.
 */
function setTsFirst(body) {
  if (!body || typeof body.on !== 'boolean') return { ok: false, error: 'on' };
  var before = config.tsFirst;
  if (body.on) config.tsFirst = true;
  else delete config.tsFirst;
  try { saveConfig(); } catch (e) { config.tsFirst = before; return { ok: false, error: 'save' }; }
  console.log('iptv: Xtream channels start as ' + (body.on ? 'MPEG-TS' : 'HLS'));
  changed();
  return { ok: true, on: body.on };
}

/*
 * Whether live IPTV may pause, recorded to a USB stick. Off ends a
 * recording at once and takes its files.
 */
function validTimeshiftMode(mode) { return mode === 'off' || mode === 'demand' || mode === 'always'; }
function timeshiftMode() { return config.timeshiftMode || 'off'; }

function setTimeshift(body) {
  var mode = body && body.mode;
  if (mode === undefined && body && typeof body.on === 'boolean') mode = body.on ? 'always' : 'off';
  if (!validTimeshiftMode(mode)) return { ok: false, error: 'mode' };
  var before = timeshiftMode();
  config.timeshiftMode = mode;
  try { saveConfig(); } catch (e) { config.timeshiftMode = before; return { ok: false, error: 'save' }; }
  if (before !== mode) {
    onDemand = {};
    pauseTail = null;
    timeshift.stop();
  }
  console.log('iptv: live TV pause ' + mode);
  changed();
  return { ok: true, mode: mode, on: mode !== 'off' };
}

function pauseLive(body, cb) {
  var attempt = body && body.attempt;
  if (typeof attempt !== 'string' || !/^[a-z0-9]{1,48}$/.test(attempt)) return cb({ ok: false, error: 'attempt' });
  if (body.action === 'stop') {
    timeshift.cancel(attempt);
    return cb({ ok: true });
  }
  var id = body.pl, key = body.key;
  if (typeof id !== 'string' || typeof key !== 'string') return cb({ ok: false, error: 'no-live-relay' });
  var at = id + ':' + key, as = body.as === 'transcode' ? 'transcode' : 'ts';
  var owner = playlist(id), s = body.action === 'start' && streamUrl(id, key, as);
  if (!onDemand[at] || playing !== at || nowMs() >= shownUntil ||
      !owner || !s || s.format !== 'ts') return cb({ ok: false, error: 'no-live-relay' });
  var feed = sharedFeeds[relayFeedKey(owner, key, s)];
  if (!feed || !feed.flowing) return cb({ ok: false, error: 'no-live-relay' });
  // Keep every sound track in the recording so the choice can be made at playback.
  timeshift.open(at, null, function (r) {
    cb(r ? { ok: true, url: r.url } : { ok: false, error: 'no-recording' });
  }, function (input) { return recordRelay(id, key, input, as, null, body.ahead); }, attempt, recordedService(owner, s));
  timeshift.leased(leaseUntil);
}

/*
 * The PIN for locked channels, four digits, kept as a salted hash. Glasshouse
 * Home asks it before playing a locked channel and before a lock changes:
 * 'check' answers with a token for this visit, five wrong tries a minute at
 * most. Only the dashboards may clear it, which unlocks every channel. A lock
 * on Home, not a wall: the server's play links are not withheld.
 */
var PIN_TOKEN_MS = 4 * HOUR;
var PIN_TRIES = 5;
var pinTokens = {}, pinTries = { minute: 0, count: 0 };
function pinHash(salt, pin) { return crypto.createHash('sha256').update(salt + ':' + pin).digest('hex'); }
function newPinToken() {
  var tok = crypto.randomBytes(16).toString('hex');
  pinTokens[tok] = nowMs() + PIN_TOKEN_MS;
  return tok;
}
function pinTokenValid(tok) {
  if (typeof tok !== 'string' || !pinTokens.hasOwnProperty(tok)) return false;
  if (pinTokens[tok] > nowMs()) return true;
  delete pinTokens[tok];
  return false;
}
function pinAction(body, fromDashboard) {
  var action = body && body.action, pin = body && typeof body.pin === 'string' ? body.pin : '';
  if (action === 'status') return { ok: true, set: !!config.pin, locked: selection.locked.length };
  if (action === 'set') {
    if (config.pin) return { ok: false, error: 'set' };
    if (!/^\d{4}$/.test(pin)) return { ok: false, error: 'pin' };
    var salt = crypto.randomBytes(16).toString('hex');
    config.pin = { salt: salt, hash: pinHash(salt, pin) };
    try { saveConfig(); } catch (e) { delete config.pin; return { ok: false, error: 'save' }; }
    console.log('iptv: PIN set');
    lineupChanged();
    changed();
    return { ok: true, token: newPinToken() };
  }
  if (action === 'check') {
    if (!config.pin) return { ok: false, error: 'none' };
    var minute = Math.floor(nowMs() / MINUTE);
    if (minute !== pinTries.minute) { pinTries.minute = minute; pinTries.count = 0; }
    if (pinTries.count >= PIN_TRIES) return { ok: false, error: 'wait' };
    if (!/^\d{4}$/.test(pin) || pinHash(config.pin.salt, pin) !== config.pin.hash) {
      pinTries.count++;
      return { ok: false, error: 'wrong' };
    }
    return { ok: true, token: newPinToken() };
  }
  if (action === 'clear') {
    if (!fromDashboard) return { ok: false, error: 'forbidden' };
    var had = config.pin;
    delete config.pin;
    try { saveConfig(); } catch (e) { config.pin = had; return { ok: false, error: 'save' }; }
    selection.locked = [];
    try { saveSelection(); } catch (e) {}
    pinTokens = {};
    console.log('iptv: PIN cleared, every channel unlocked');
    lineupChanged();
    changed();
    return { ok: true };
  }
  return { ok: false, error: 'action' };
}

// The stick for the dashboard, looked for again: cb({ ok, on, stick }).
function timeshiftStatus(cb) {
  timeshift.stick(function (stick) { cb({ ok: true, mode: timeshiftMode(), on: timeshiftMode() !== 'off', stick: stick }); });
}

/*
 * open: Home's player is up on a channel, as it is while that is paused and
 * the lease no longer says full screen. A view that does not send it has the
 * player up only while it is full screen.
 */
/*
 * Home says, with each heartbeat, whether IPTV is in front: its guide
 * or a channel's player. Changes are told to onFront, which Home Assistant's
 * media player follows.
 */
function front(on) {
  var was = nowMs() < frontUntil;
  frontUntil = on ? nowMs() + FRONT_MS : 0;
  if (on !== was && frontFn) { try { frontFn(); } catch (e) {} }
}

function isChannelId(id) {
  var m = typeof id === 'string' && /^([0-9a-z]+):[a-z][0-9a-z]{1,24}$/.exec(id);
  return !!m && (m[1] === tuner.ID || !!playlist(m[1]));
}

// What the app switcher shows of a channel; null where it cannot play now.
function channelCard(id) {
  var byId = getLineup().byId, c = byId[id];
  if (c && c.under) c = byId[c.under];
  if (!c || c.missing || c.unplayable || c.pending) return null;
  var item = itemOf(c);
  return { id: c.id, name: item.name, logo: item.logo || namesakeLogo(byId, item.name) };
}

// The same station on another source, "ZDF" and "ZDF HD", may bring the logo this one lacks.
function namesakeLogo(byId, name) {
  function station(n) { return String(n).toLowerCase().replace(/\s+(uhd|fhd|hd|sd)$/, ''); }
  var wanted = station(name), ids = Object.keys(byId);
  for (var i = 0; i < ids.length; i++) {
    var other = byId[ids[i]];
    if (station(other.name) !== wanted) continue;
    var logo = itemOf(other).logo;
    if (logo) return logo;
  }
  return '';
}

// The channel on full screen, or the last one: its 'playlist:key', how long ago the player came up, and how long
// ago it stopped, 0 while it is on.
function lastOnScreen() {
  var t = nowMs();
  // A recording is up: no channel, nor the one before it.
  if (!playing && t < shownUntil) return null;
  if (playing && shownUntil) return { id: playing, shownAgo: t - shownSince, stoppedAgo: Math.max(0, t - shownUntil) };
  return stopped ? { id: stopped.id, shownAgo: t - stopped.since, stoppedAgo: t - stopped.at } : null;
}

/*
 * Audio-only IPTV radio streams have no video plane, so webOS tvpower treats
 * the TV as idle and fires the screen saver. It is held back while radio is
 * playing full screen, and released by itself if the lease expires, unless
 * the owner lets the screen saver come over radio.
 */
var radioSaver = require('./saverhold').create('glasshouse-radio');
/*
 * The same for the TV's own channels in Glasshouse's player: tvpower took a C1
 * (webOS 6.3.3) for idle about two minutes into one, where LG's Live TV held
 * the screen saver back (#3071).
 */
var tunerSaver = require('./saverhold').create('glasshouse-tv');
/** @type {null | function(string, Object, function(*): void): void} */
var lunaFn = null;
var radioUntil = 0;
/** @type {function(): boolean} */
var radioSaverFn = function () { return false; };

// channel: the 'playlist:key' in the player. One that takes over its preview's stream asks for no link of its own.
// turn: { page, n }, the page and how many it had sent. Two sent at once can arrive the other way round, and
// the older would take the channel away again (2 to 13 ms apart on a C1, webOS 6.5.3).
var lastTurn = { page: 0, n: 0 };
function olderPlayerTurn(turn) {
  return turn && turn.page > 0 && turn.n > 0 && turn.page === lastTurn.page && turn.n < lastTurn.n;
}

function acceptPlayerTurn(turn) {
  if (olderPlayerTurn(turn)) return false;
  if (turn && turn.page > 0 && turn.n > 0) lastTurn = { page: turn.page, n: turn.n };
  return true;
}

function lease(on, full, open, radio, channel, turn) {
  // Another page may still be closing after the new player's stream was requested.
  var otherPlayer = !on && turn && turn.page > 0 && lastTurn.page > 0 && turn.page !== lastTurn.page && timeshift.recording();
  if (otherPlayer || !acceptPlayerTurn(turn)) return { ok: true, until: leaseUntil, lineupRevision: lineupRevision };
  var shown = on && (full || open === true);
  // A preview with sound asks for its stream as the player does, and was never up as one.
  if (!shown && playing && shownUntil) stopped = { id: playing, since: shownSince, at: Math.min(nowMs(), shownUntil || nowMs()) };
  if (!shown) playing = null;
  else if (isChannelId(channel)) playing = channel;
  if (radioTrack && (!shown || radioTrack.id !== playing || nowMs() >= shownUntil)) radioTrack = null;
  if (!shown || (pauseTail && pauseTail.channel !== playing)) pauseTail = null;
  if (shown && nowMs() >= shownUntil) shownSince = nowMs();
  if (on && full) playedAt = nowMs();
  leaseUntil = on ? nowMs() + LEASE_MS : 0;
  fullUntil = on && full ? leaseUntil : 0;
  shownUntil = shown ? leaseUntil : 0;
  var holdRadio = !!(on && full && radio);
  radioUntil = holdRadio ? leaseUntil : 0;
  if (holdRadio && !radioSaverFn()) radioSaver.hold(LEASE_MS); else radioSaver.release();
  if (on && full && !radio && isChannelId(channel) && channel.indexOf(tuner.ID + ':') === 0) tunerSaver.hold(LEASE_MS); else tunerSaver.release();
  if (holdRadio) radioSound.start(); else radioSound.stop();
  // Always plays on into the row's preview from its recording; On demand ends with the player.
  timeshift.leased(shown || timeshiftMode() === 'always' ? leaseUntil : 0);
  if (!on) pump();
  // The player reads the lineup again when its revision has moved.
  return { ok: true, until: leaseUntil, lineupRevision: lineupRevision };
}

/*
 * A channel of an Xtream playlist played as MPEG-TS rather than HLS, or back:
 * one long download with no playlist to go stale, for a channel whose HLS
 * keeps stopping. Kept with the playlist, so it lasts across refreshes.
 */
var TS_MAX = 2000;
function setOutput(body) {
  var p = playlist(body && body.pl), key = body && body.key;
  if (!p || (p.kind !== 'xtream' && !(p.kind === 'enigma2' && tunerOutputs(p).length > 1))) return { ok: false, error: 'no-playlist' };
  if (typeof key !== 'string' || !/^[a-z][0-9a-z]{1,24}$/.test(key)) return { ok: false, error: 'key' };
  if (p.kind === 'enigma2') return setTunerOutput(p, key, body.output);
  // With tsFirst the exceptions are the channels switched to HLS (hls), else those switched to MPEG-TS (ts).
  var field = config.tsFirst === true ? 'hls' : 'ts';
  var list = isArray(p[field]) ? p[field].filter(function (k) { return k !== key; }) : [];
  if (body.output === field) {
    if (list.length >= TS_MAX) return { ok: false, error: 'too-many' };
    list.push(key);
  }
  var before = p[field];
  p[field] = list;
  try { saveConfig(); } catch (e) { p[field] = before; return { ok: false, error: 'save' }; }
  console.log('iptv: ' + p.id + ':' + key + ' plays as ' + (body.output === 'ts' ? 'MPEG-TS' : 'HLS'));
  return { ok: true, output: body.output === 'ts' ? 'ts' : 'hls' };
}

/*
 * A tuner's channel transcoded (transcode), or as HLS (flip), or back to
 * MPEG-TS. A transcoded channel keeps its place in flip, for when it is
 * played untranscoded again.
 */
var OUTPUT_NAMES = { ts: 'MPEG-TS', hls: 'HLS', transcode: 'transcoded' };
function setTunerOutput(p, key, output) {
  if (tunerOutputs(p).indexOf(output) === -1) return { ok: false, error: 'output' };
  var transcode = isArray(p.transcode) ? p.transcode.filter(function (k) { return k !== key; }) : [];
  var flip = isArray(p.flip) ? p.flip.slice() : [];
  if (output === 'transcode') {
    if (transcode.length >= TS_MAX) return { ok: false, error: 'too-many' };
    transcode.push(key);
  } else {
    flip = flip.filter(function (k) { return k !== key; });
    if (output === 'hls') {
      if (flip.length >= TS_MAX) return { ok: false, error: 'too-many' };
      flip.push(key);
    }
  }
  var before = { flip: p.flip, transcode: p.transcode };
  p.flip = flip;
  p.transcode = transcode;
  try { saveConfig(); } catch (e) { p.flip = before.flip; p.transcode = before.transcode; return { ok: false, error: 'save' }; }
  console.log('iptv: ' + p.id + ':' + key + ' plays as ' + OUTPUT_NAMES[output]);
  return { ok: true, output: output };
}

/*
 * What Home saw of a stream, a line each in the log: how long it took to
 * start, each stall or error, each reconnect and whether it came back. At
 * most 120 an hour, so a stream failing in a loop cannot fill the log.
 */
var EVENTS_PER_HOUR = 120;
var EVENT_FIELDS = ['why', 'after', 'headersMs', 'firstMs', 'lostFor', 'still', 'ahead', 'gap', 'wait', 'tries', 'code', 'state', 'net', 'size', 'dropped', 'format', 'engine', 'drm', 'held', 'to', 'detail', 'audio', 'text', 'listed', 'at', 'ts'];
var events = { hour: 0, count: 0 };
function streamEvent(body) {
  var name = body && str(body.event, 20);
  if (!name || !/^[a-z-]+$/.test(name)) return { ok: false, error: 'event' };
  // Playing, or again after a reconnect: a new pipeline, whose sound may need connecting.
  if ((name === 'started' || name === 'recovered') && nowMs() < radioUntil) radioSound.start();
  var hour = Math.floor(nowMs() / HOUR);
  if (hour !== events.hour) { events.hour = hour; events.count = 0; }
  if (++events.count > EVENTS_PER_HOUR) return { ok: true };
  var key = str(body.key, 25), p = playlist(str(body.pl, 20));
  var parts = ['iptv: stream ' + name + ' ' + (p ? p.id : '-') + ':' + (/^[a-z][0-9a-z]{1,24}$/.test(key) ? key : '-') + (name === 'tuner-start' ? ' relay' : body.full ? ' full' : ' preview')];
  EVENT_FIELDS.forEach(function (k) {
    var v = body[k];
    if (typeof v === 'number' && isFinite(v)) parts.push(k + '=' + Math.round(v * 10) / 10);
    else if (typeof v === 'string' && /^[0-9A-Za-z._-]{1,20}$/.test(v)) parts.push(k + '=' + v);
  });
  console.log(parts.join(' '));
  if (name === 'gave-up' && p) readAfterFailure(p);
  return { ok: true };
}

// ---------------------------------------------------------------- lifecycle

/*
 * A channel's stream as a recording needs it (lib/iptv-recordings): MPEG-TS,
 * which curl can write to a file as it comes. id is 'pl:key'.
 */
var recordingsRevision = 0;
function recordUrl(id) {
  var cut = String(id).indexOf(':');
  var s = cut === -1 ? null : streamUrl(id.slice(0, cut), id.slice(cut + 1), 'ts');
  return s ? { url: s.url, format: s.format } : null;
}

// Whether a channel has the MPEG-TS stream a recording writes (lib/iptv-recordings refuses the rest).
function canRecord(id) {
  var s = recordUrl(id);
  return !!(s && s.format === 'ts');
}

// A programme to record, with its channel's name from the lineup.
function addRecording(body, cb) {
  var c = body && getLineup().byId[body.id];
  if (!c) return cb({ ok: false, error: 'channel' });
  iptvRecordings.add({ id: body.id, start: body.start, end: body.end, title: body.title, channel: c.name }, cb);
}

/*
 * A series to record (lib/iptv-recordings setSeries): every episode of a
 * title on a lineup channel. Its episodes are looked for in the channel's
 * schedule, the files Home's guide reads, as it is set, and again every
 * half hour while there is a series, as the guide is read anew each night:
 * those starting within a week are added as recordings, a few at a time,
 * and no more than SERIES_KEEP of one series waiting at once.
 */
var SERIES_AHEAD_MS = 7 * 24 * HOUR, SERIES_PLAN_MS = 30 * 60000, SERIES_ADD_MAX = 10;
// Episodes of one series set to record at a time: a title such as "News" matches
// every programme of it, which would otherwise fill the list and the stick.
var SERIES_KEEP = 3;
var seriesTimer = null, seriesBusy = false;

function setSeries(body, cb) {
  var on = !(body && body.on === false), c = body && getLineup().byId[body.id];
  if (on && !c) return cb({ ok: false, error: 'channel' });
  var res = iptvRecordings.setSeries(on ? { id: body.id, title: body.title, channel: c.name } : { id: body.id, title: body.title, sid: body.sid, on: false });
  armSeries();
  if (!res.ok || !on) return cb(res);
  planSeries(function () {
    cb({ ok: true, sid: res.sid, series: iptvRecordings.allSeries(), recordings: iptvRecordings.all() });
  });
}

// A series' episodes to come in its channel's schedule: [{ start, end, title }], soonest first.
function seriesEpisodes(rule) {
  var at = rule.id.indexOf(':'), pl = rule.id.slice(0, at), key = rule.id.slice(at + 1), folder = scheduleOf(pl, key);
  if (!folder) return [];
  var now = nowMs(), found = [], seen = {};
  var days = iptvPack.readAll(folder, key) || {};
  Object.keys(days).forEach(function (d) {
    var progs;
    try { progs = JSON.parse(days[d]); } catch (e2) { return; }
    if (Object.prototype.toString.call(progs) !== '[object Array]') return;
    progs.forEach(function (p) {
      if (!p || typeof p[0] !== 'number' || typeof p[1] !== 'number' || !(p[1] > p[0])) return;
      if (p[0] <= now || p[0] > now + SERIES_AHEAD_MS || seen[p[0]] || !iptvRecordings.sameTitle(p[2], rule.title)) return;
      seen[p[0]] = true;
      found.push({ start: p[0], end: p[1], title: String(p[2]) });
    });
  });
  found.sort(function (a, b) { return a.start - b.start; });
  return found;
}

// Each series' episodes not yet on the list are added, one after another; cb when done.
function planSeries(cb) {
  cb = cb || function () {};
  if (seriesBusy) return cb();
  var wanted = [], lineup = getLineup().byId;
  var pending = {};
  iptvRecordings.all().forEach(function (x) {
    if (x.sid && (x.state === 'scheduled' || x.state === 'recording')) pending[x.sid] = (pending[x.sid] || 0) + 1;
  });
  iptvRecordings.seriesRules().forEach(function (rule) {
    if (!lineup[rule.id]) return;
    var room = SERIES_KEEP - (pending[rule.sid] || 0);
    seriesEpisodes(rule).forEach(function (p) {
      if (room <= 0 || rule.skip.indexOf(p.start) !== -1 || iptvRecordings.has(rule.id, p.start)) return;
      room--;
      wanted.push({ id: rule.id, sid: rule.sid, start: p.start, end: p.end, title: p.title, channel: lineup[rule.id].name });
    });
  });
  wanted.sort(function (a, b) { return a.start - b.start; });
  wanted = wanted.slice(0, SERIES_ADD_MAX);
  if (!wanted.length) return cb();
  seriesBusy = true;
  var added = 0;
  (function next() {
    var w = wanted.shift();
    if (!w) {
      seriesBusy = false;
      if (added) console.log('iptv: ' + added + ' episode(s) of a series set to record');
      return cb();
    }
    iptvRecordings.add(w, function (res) {
      if (res && res.ok) added++;
      // No stick, or a full list: the rest would be refused as well.
      if (res && (res.error === 'no-stick' || res.error === 'full')) wanted = [];
      next();
    });
  })();
}

// The half-hourly look runs only while there is a series to look for.
function armSeries() {
  var any = iptvRecordings.allSeries().length > 0;
  if (any && !seriesTimer) {
    seriesTimer = setInterval(function () { planSeries(); }, SERIES_PLAN_MS);
    if (seriesTimer.unref) seriesTimer.unref();
  } else if (!any && seriesTimer) {
    clearInterval(seriesTimer);
    seriesTimer = null;
  }
}

/*
 * { lead, tail }: minutes a recording starts before its programme (0 to 15;
 * 0 is the half minute a stream takes to come) and runs on past its end (0
 * to 60, 5 until set).
 */
function setRecordMargins(body) {
  var lead = body && body.lead, tail = body && body.tail;
  var ok = function (v, max) { return typeof v === 'number' && v >= 0 && v <= max && Math.floor(v) === v; };
  if (!ok(lead, iptvRecordings.LEAD_MAX_MIN) || !ok(tail, iptvRecordings.TAIL_MAX_MIN)) return { ok: false, error: 'margins' };
  var before = { lead: config.recordLead, tail: config.recordTail };
  config.recordLead = lead;
  config.recordTail = tail;
  try { saveConfig(); } catch (e) {
    config.recordLead = before.lead;
    config.recordTail = before.tail;
    return { ok: false, error: 'save' };
  }
  applyRecordMargins();
  changed();
  return { ok: true, lead: lead, tail: tail };
}

function recordMargins() {
  return { lead: typeof config.recordLead === 'number' ? config.recordLead : 0,
    tail: typeof config.recordTail === 'number' ? config.recordTail : iptvRecordings.TAIL_MS / 60000 };
}

// Whether a programme is being recorded, or is to be within ms.
function recordingWithin(ms) {
  var lead = recordMargins().lead * 60000;
  return iptvRecordings.all().some(function (r) {
    return r.state === 'recording' || (r.state === 'scheduled' && r.end > nowMs() && r.start - lead <= nowMs() + ms);
  });
}

function applyRecordMargins() {
  var m = recordMargins();
  iptvRecordings.setMargins(m.lead, m.tail);
}

/*
 * A programme the owner asked to be reminded of is about to start: handed on
 * (tvweb asks on the TV, with Watch) with its channel's name in the lineup.
 */
/** @type {function(Object): void} */
var reminderFn = function () {};
function fireReminder(r) {
  var c = getLineup().byId[r.id];
  console.log('iptv: reminder for ' + r.id + ' at ' + new Date(r.start).toISOString());
  reminderFn({ id: r.id, pl: r.id.slice(0, r.id.indexOf(':')), key: r.id.slice(r.id.indexOf(':') + 1), start: r.start, end: r.end,
    title: r.title, channel: c ? c.name : '', recordable: canRecord(r.id) });
}

/**
 * @param {{ stateDir?: string, launch?: function(function(): void): void, clients?: function(): string[],
 *   version?: string, luna?: any, Subscription?: any, busSubscribe?: any, nowMs?: function(): number, onChange?: function(): void, tunerSupported?: function(): boolean, getJson?: any, fetchFile?: any, radioSaver?: function(): boolean, onFront?: function(): void, onReminder?: function(Object): void, catchupMs?: number, requestGapMs?: number, recordPartBytes?: number, recordStatusMs?: number,
 *   procDir?: string, nodePath?: string, usbRoot?: string, mountsFile?: string, timeshiftChunkBytes?: number,
 *   timeshiftMaxBytes?: number, timeshiftSpareBytes?: number, timeshiftMinBytes?: number, relayRetryMs?: number[], relayStallMs?: number, shareStuckMs?: number, oldPlayer?: boolean, allowLoopback?: boolean,
 *   probeFn?: function(string, function({ status: number, contentType: string, url: string, body: string }): void, { sameOriginOnly?: boolean, maxBytes?: number }=): void,
 *   catchupOffset?: function(number): number }} opts
 */
function init(opts) {
  opts = opts || {};
  if (opts.stateDir) { stateRoot = opts.stateDir; dir = path.join(opts.stateDir, 'iptv'); }
  if (opts.launch) launchFn = opts.launch;
  if (opts.clients) clientsFn = opts.clients;
  if (opts.version) version = opts.version;
  if (opts.getJson !== undefined) getJsonFn = opts.getJson;
  throughTv = opts.oldPlayer === true;
  secureHlsInitOpts = { clients: function () { return clientsFn(); }, ua: timeshift.UA };
  if (secureHlsMod) secureHlsMod.init(secureHlsInitOpts);
  if (opts.radioSaver) radioSaverFn = opts.radioSaver;
  if (opts.luna !== undefined) { lunaFn = opts.luna; radioSound.init({ luna: lunaFn }); }
  radioSaver.init(opts);
  tunerSaver.init(opts);
  if (opts.nowMs) nowMs = opts.nowMs;
  if (opts.allowLoopback !== undefined) allowLoopback = opts.allowLoopback === true;
  if (opts.probeFn !== undefined) probeFn = opts.probeFn;
  if (opts.catchupOffset) catchupOffsetFn = opts.catchupOffset;
  relayRetryMs = opts.relayRetryMs || RELAY_RETRY_MS;
  relayStallMs = opts.relayStallMs || RELAY_STALL_MS;
  shareStuckMs = opts.shareStuckMs || SHARE_STUCK_MS;
  if (opts.onChange) changedFn = opts.onChange;
  if (opts.onFront) frontFn = opts.onFront;
  if (opts.onReminder) reminderFn = opts.onReminder;
  iptvLogos.init({ dir: path.join(dir, 'tv-logos'), luna: lunaFn, getJson: opts.getJson, fetchFile: opts.fetchFile, nowMs: nowMs, onChange: logosChanged });
  tuner.init({ logoFor: iptvLogos.find, file: path.join(dir, 'tv-channels.json'), luna: lunaFn, nowMs: nowMs, supported: opts.tunerSupported, onChange: tunerChanged,
    used: function () { return lineupLib.keysUsed(selection, tuner.ID); },
    onMoved: function (moves) {
      // An undo from before would bring the old ids back.
      undoStack = [];
      applyRematch(tuner.ID, { rematch: moves });
    } });
  iptvReminders.init({ file: path.join(dir, 'reminders.json'), nowMs: nowMs, fire: fireReminder });
  iptvRecordings.init({ file: path.join(dir, 'recordings.json'), nowMs: nowMs, launch: launchFn, nodePath: nodePath, ua: timeshift.UA,
    client: timeshift.client, stick: timeshift.stickRoot, url: recordUrl, onChange: function () { recordingsRevision++; changed(); },
    partBytes: opts.recordPartBytes, statusMs: opts.recordStatusMs, seriesFile: path.join(dir, 'record-series.json') });
  applyRecordMargins();
  if (typeof opts.catchupMs === 'number') catchupMs = opts.catchupMs;
  if (typeof opts.requestGapMs === 'number') requestGapMs = opts.requestGapMs;
  if (opts.procDir) procDir = opts.procDir;
  if (opts.nodePath) nodePath = opts.nodePath;
  niceBin = findNice();
  timeshift.init({ launch: launchFn, clients: clientsFn, nodePath: nodePath, nowMs: nowMs, usbRoot: opts.usbRoot,
    mountsFile: opts.mountsFile, chunkBytes: opts.timeshiftChunkBytes, maxBytes: opts.timeshiftMaxBytes,
    spareBytes: opts.timeshiftSpareBytes, minBytes: opts.timeshiftMinBytes, onSubs: timeshiftSubs });
}

/*
 * What the owner asked for and a restart cut short runs at once, not after
 * the catch-up's minutes: a playlist added or edited and not yet read,
 * channels added since the play links were last read, and guide entries
 * chosen since the guides were. Without it, channels added just before a
 * restart had no picture for up to eight minutes.
 */
function resumeOwnerWork() {
  var t = nowMs();
  config.playlists.forEach(function (p) {
    if (p.loginRefused) return;
    var cur = current[p.id] || {}, due = p.due || {};
    if (!due.playlist || (!cur.snap && t >= due.playlist)) return enqueue('playlist', p.id, true);
    if (cur.snap && lineupLib.usesPlaylist(selection, p.id) && cur.selGeneration !== selection.generation) enqueue('select', p.id, true);
    if (guideUnread(p).length) readGuides(p);
  });
}

function start(tunerRevision) {
  if (started) return;
  started = true;
  try { loadState(tunerRevision !== undefined); } catch (e) { console.error('iptv: could not read its state: ' + e.message); }
  if (timeshiftMode() !== 'off') timeshift.clean();
  catchUp();
  // Keep the tuner cache and Home revision from before the guide opened.
  if (tunerRevision !== undefined) revision = tunerRevision;
  resumeOwnerWork();
  resumeGuide();
  iptvLogos.want(tuner.withoutLogo());
  // The TV's channels were never read: once, when the start is over. After that the guide asks (freshen).
  if (tuner.status().on && !tuner.status().channels) tunerTimer = setTimeout(tuner.freshen, TUNER_FIRST_MS);
  tickTimer = setInterval(tick, MINUTE);
  gcTimer = setInterval(gc, MINUTE);
  scheduleNowNextTimer();
  iptvReminders.start();
  iptvRecordings.start();
  armSeries();
  if (iptvRecordings.allSeries().length) planSeries();
  pump();
}

function stop() {
  started = false;
  pauseTail = null;
  clearTimeout(catchupTimer);
  clearTimeout(tunerTimer);
  clearInterval(tickTimer);
  clearInterval(gcTimer);
  clearTimeout(nownextTimer);
  clearTimeout(retryTimer);
  retryTimer = null;
  ['background', 'interactive'].forEach(function (lane) { if (running[lane]) running[lane].cancel(); });
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  timeshift.stop();
  iptvReminders.stop();
  iptvRecordings.stop();
  clearInterval(seriesTimer);
  seriesTimer = null;
  healthJob.cancel = true;
  healthJob.running = false;
  radioUntil = 0;
  tunerSaver.release();
  radioTrack = null;
  radioSaver.release();
}

// The TV woke: the schedule may have slept through its times.
function woke() {
  if (!started) return;
  catchUp();
  resumeGuide();
}

function radioMeta(id, key, cb) {
  var s = streamUrl(id, key);
  if (!s || !s.radio || !s.url) return cb({ ok: true, supported: false, raw: '', artist: '', title: '', bitrate: 0 });
  var station = id + ':' + key;
  getIptvIcy().probe(s.url, function (meta) {
    // A slow reply from the last station must not replace the current song.
    // An ICY block can be empty between updates. Keep the last song until
    // its original deadline without extending it for blank replies.
    if (playing === station && meta && meta.supported && meta.title) {
      radioTrack = {
        id: station, until: nowMs() + RADIO_TRACK_MS,
        artist: (meta.artist || '').slice(0, 256), title: meta.title.slice(0, 512)
      };
    }
    cb(meta);
  }, (playlist(id) || {}).kind === 'radiobrowser');
}

module.exports = {
  checkStream: checkStream,
  checkLineup: checkLineup,
  healthStatus: healthStatus,
  clearTransientHealth: clearTransientHealth,
  probeStream: probeStream,
  parseHttpProbe: parseHttpProbe,
  hlsProtected: hlsProtected,
  firstVariant: firstVariant,
  init: init,
  start: start,
  stop: stop,
  woke: woke,
  status: status,
  playlistsAction: playlistsAction,
  groups: groups,
  browse: browse,
  search: search,
  setSelection: setSelection,
  setLineup: setLineup,
  lineup: lineupDoc,
  // The row as Home's arrange mode left it: a favourite left out is unstarred.
  setOrder: function (ids) { setLineup({ action: 'favourites', ids: ids }, function () {}); },
  rowItems: rowItems,
  rowStatus: rowStatus,
  // Asked for by Home and the dashboards: the tuner's are read behind the answer when due.
  nowNext: function () { tunerNowNext(); return nowNext(); },
  currentProgramme: currentProgramme,
  logoPath: logoPath,
  _forgetPlaceholderChecks: function () { placeholderSeen = {}; },
  streamUrl: streamUrl,
  playUrl: playUrl,
  catchupUrl: catchupUrl,
  find: find,
  events: sportEvents,
  setEvents: setEvents,
  reminders: iptvReminders.all,
  setReminder: iptvReminders.set,
  pinAction: pinAction,
  canRecord: canRecord,
  sameSuggestions: sameSuggestions,
  guideState: guideState,
  guideList: guideList,
  guideGaps: guideGaps,
  recordings: function () { return { ok: true, revision: recordingsRevision, recordings: iptvRecordings.all(), series: iptvRecordings.allSeries(), margins: recordMargins() }; },
  setSeries: setSeries,
  planSeries: planSeries,
  setRecordMargins: setRecordMargins,
  addRecording: addRecording,
  recordingWithin: recordingWithin,
  removeRecording: iptvRecordings.remove,
  stopRecording: iptvRecordings.stopNow,
  recordingFile: iptvRecordings.filePath,
  relay: relayStream,
  secureHls: function () { var m = getSecureHls(); return m.serve.apply(m, arguments); },
  tracks: tracksOf,
  subtitles: subtitlesOf,
  radioMeta: radioMeta,
  radioStations: radioStations,
  soundPick: soundPick,
  timeshiftStats: timeshiftStats,
  setTimeshift: setTimeshift,
  timeshiftMode: timeshiftMode,
  validTimeshiftMode: validTimeshiftMode,
  pauseLive: pauseLive,
  setTsFirst: setTsFirst,
  timeshiftStatus: timeshiftStatus,
  schedule: schedule,
  lease: lease,
  front: front,
  inFront: function () { return nowMs() < frontUntil; },
  streamEvent: streamEvent,
  setOutput: setOutput,
  // Home is showing a stream full screen: lib/idlesaver leaves the screen saver held off.
  watching: function () { return nowMs() < fullUntil; },
  // Radio plays full screen and the screen saver may come over it.
  radioUnderSaver: function () { return nowMs() < radioUntil && radioSaverFn(); },
  nowPlaying: nowPlaying,
  radioPlaying: radioPlaying,
  lastOnScreen: lastOnScreen,
  channelCard: channelCard,
  haChannels: haChannels,
  revision: function () { return revision; },
  // Whether the guide has anything to show: a playlist, or the TV's own channels.
  hasPlaylists: function () { return config.playlists.length > 0 || tuner.active(); },
  // Whether Home has its IPTV row: with a playlist, or once a channel was put on it. The TV's own
  // channels alone add no row and load nothing there: the guide is opened by the remote or its app.
  onHome: function () { return config.playlists.length > 0 || getLineup().favourites.length > 0; },
  tunerId: tuner.ID,
  tunerItem: tunerItem,
  tunerHereItem: tunerHereItem,
  tunerLogo: tuner.channelLogo,
  tunerChannelId: tunerChannelId,
  tunerLocked: tunerLocked,
  watchedTv: watchedTv,
  // The TV's own id of the channel of its last watched here, or null, and when that was (0 before a restart).
  lastTv: function () { return { id: lastTv ? tunerChannelId(lastTv) : null, at: lastTvAt }; },
  tunerOn: function () { return tuner.active(); },
  playedAt: function () { return playedAt; },
  setTuner: setTuner,
  openTuner: openTuner,
  tuneHere: tuneHere,
  tunerPicture: tuner.picture,
  tunerPlaysHere: tunerPlaysHere,
  tunerHere: tunerHere,
  freshenTuner: tuner.freshen,
  tunerSchedule: tuner.schedule,
  tunerGuide: tunerGuide,
  _state: function () { return { config: config, selection: selection, current: current, queue: queue, running: running, cache: cache }; },
  _tick: tick,
  _catchUp: catchUp,
  _gc: gc,
  _isLoopbackHost: isLoopbackHost,
  _sharedRequest: sharedRequest,
  _makeRoomFor: makeRoomFor,
  _accountRelays: function () { return accountRelays; },
  BUDGET: BUDGET
};
