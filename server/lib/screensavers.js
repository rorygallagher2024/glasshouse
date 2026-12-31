/**
 * screensavers.js - Screensaver subsystem for webOS
 *
 * Manages custom QML screensavers, directory staging, appinfo.json patching,
 * runner compatibility between Flutter and QML on newer webOS versions,
 * and bind mounting over /usr/palm/applications/com.webos.app.screensaver.
 *
 * Strict ES5 for Node 0.12.2 on webOS 4.
 */

var samrescan = require('./samrescan');
var say = require('./say');
var msg = say.msg;
var fs = require('fs');
var crypto = require('crypto');
var mkdirp = require('./util').mkdirp;
var readTrimmed = require('./util').readTrimmed;
var unlinkQuiet = require('./util').unlinkQuiet;
var writeJsonAtomic = require('./util').writeJsonAtomic;
var path = require('path');
var execFile = require('./children').execFile;
var spawn = require('child_process').spawn;
var power = require('./power');
var idlesaver = require('./idlesaver');
var bootHook = require('./boothook');
var names = require('./names');
var saverPowerOff = require('./saverpoweroff');
var qmlcheck = require('./qmlcheck');
var fastscreen = require('./fastscreen');
var homeWallpapers = require('./home-wallpapers');
var art = require('./art');
var saversettings = require('./saversettings');

var SCREENSAVER_APP_ID = 'com.webos.app.screensaver';
var SCREENSAVER_APP_DIR = '/usr/palm/applications/' + SCREENSAVER_APP_ID;
var SCREENSAVER_DIR = '/var/lib/tvweb/screensaver';
var PREVIEW_APPS = { qml: 'com.tvweb.saverpreview', web: 'com.tvweb.saverpreview.web' };
var PREVIEW_APP_ROOT = '/media/developer/apps/usr/palm/applications';
var QML_RUNNER_BIN = '/usr/bin/qml-runner';
var PREVIEW_MS = 30000;
var FALLBACK_APP_ID = 'com.tvweb.saverfallback';
var FALLBACK_DIR = path.join(path.dirname(SCREENSAVER_DIR), 'screensaver-fallback');
var VIDEO_FALLBACK_FILE = path.join(path.dirname(SCREENSAVER_DIR), 'screensaver-video-fallback.json');
var FALLBACK_PID_FILE = '/var/run/tvweb-screensaver-fallback.pid';
var VIDEO_FALLBACK_POLL_MS = 15000;
var FALLBACK_CONFIRM_MS = 800;
var installPreviewAppFn = null;
var previewAppRoot = PREVIEW_APP_ROOT;
var qmlRunnerBin = QML_RUNNER_BIN;
var fallbackDir = FALLBACK_DIR;
var videoFallbackFile = VIDEO_FALLBACK_FILE;
var fallbackPidFile = FALLBACK_PID_FILE;
var videoFallbackPollMs = VIDEO_FALLBACK_POLL_MS;
var fallbackConfirmMs = FALLBACK_CONFIRM_MS;
/** @type {null|function(string, NodeJS.ProcessEnv): any} */
var spawnFallbackFn = null;
var fallbackSession = null;
var fallbackGeneration = 0;
var fallbackFailedId = null;
var previewSession = null;
var previewCleanupPending = 0;
var SCREENSAVER_MARKER = '.tvweb-screensaver';
var SCREENSAVER_LEVEL_MARKER = '.tvweb-brightness';
var SCREENSAVER_ENTITIES_FILE = '/var/lib/tvweb/screensaver-entities.json';
var SCREENSAVER_COLORS_FILE = '/var/lib/tvweb/screensaver-colors.json';
/** @type {null|function(): Array<{url: string, name: string}>} */
var newsFeedsFn = null;
/** @type {typeof import('./haentity') | null} */
var haEntityModule = null;
/*
 * Brightness is a percentage. Glasshouse's own are drawn at two levels, each
 * tuned by hand, their dim one about two thirds as bright as their bright
 * one: 100% is the bright level and TUNED_DIM% the dim one, each as it always
 * was, and a black layer over the nearer level above makes every step between
 * and below. The old Dim and Bright are these two.
 */
var TUNED_DIM = 65;
var MIN_BRIGHTNESS = 5;
// The option picked from a screen saver's choices, staged beside the level.
var SCREENSAVER_CHOICE_MARKER = '.tvweb-choice';
/*
 * Screen savers folded into another's options, by their old id: what a TV that
 * had one in use stored, and what an automation may still send. Clock with date
 * was its own folder until options could be given to a QML screen saver.
 */
var RENAMED = { 'clock-date': { mode: 'clock', choice: 'date', label: 'Clock with date' } };
// Survives a server restart, but not a TV reboot. sam also retains native
// screen savers after dismissal, so its running list alone cannot prove ours.
var LAUNCHED_MARKER = '/var/run/tvweb-screensaver-launched';
// Outside the staged directory, which is bind-mounted over the app and so hides
// the stock manifest whenever one of ours is in use.
var STOCK_TYPE_FILE = '/var/lib/tvweb/screensaver-stock-type';

// Once set while sam restarted for a switch; sam is no longer restarted, so it
// stays clear, and the dashboards' notice for it does not show.
var SWITCH_TIMEOUT_MS = 150000;
// Half-second looks for a screen saver closed before a switch to be gone.
var CLOSE_LOOKS = 16;
// After a switch, before the new one is asked for in place of one closed for it.
var SHOW_AGAIN_MS = 3000;
var showAgainTimer = null;
// Those waiting on a start already asked of the TV, and since when. A start
// takes about 4 s at most; past this, its answer is not coming.
var STARTING_MS = 15000;
var starting = null;
var lastSaverStep = '';
var startingSince = 0;
// screenmanager may not be up yet when the server starts at boot.
var VIDEO_MODE_TRIES = 6;
var videoModeRetryMs = 10000;
var VIDEO_IMPORT = /^\s*import\s+QtMultimedia\b/m;
// How long tvpower may sit at "Screen Saver Ready" before it counts as stuck.
var STUCK_CHECK_MS = 3000;
var SWITCHING_ERROR = msg('srv.saver.switching', 'The TV is still switching screen savers. Try again in a minute.');
var HELD_ERROR = msg('srv.saver.held', 'Custom screen savers are turned off on this TV for now, as they have not been tried on its webOS version. Before 0.98.1, on webOS 10, they could leave the picture, the sound and HDMI control off until the TV was unplugged. One already in use stays until the TV is next fully restarted.');
// The switch is undone rather than sam restarted, the step behind #366.
var LOST_ERROR = msg('srv.saver.lost', 'The TV has lost track of its screen saver app and did not find it again. Restarting the TV brings it back.');
var STUCK_ERROR = msg('srv.saver.stuck', 'The TV is stuck starting a screen saver and refuses to start another until it is restarted. Restart the TV to clear it.');
var NOT_TAKEN_ERROR = msg('srv.saver.notTaken', 'The TV did not take the new screen saver without restarting its app manager, which has left the picture or sound off on some TVs, so LG\'s screen saver is kept.');
var STOCK_LATER_ERROR = msg('srv.saver.stockLater', 'LG\'s screen saver is set, and the TV uses it from its next restart: it did not take the change without restarting its app manager, which has left the picture or sound off on some TVs.');

// LG's own, always first. The others are folders, each with a saver.json.
var STOCK = {
  id: 'stock',
  label: msg('srv.saver.stock', 'LG default'),
  description: msg('srv.saver.stock.desc', 'The screen saver the TV shipped with.'),
  builtin: true
};

var RANDOM = {
  id: 'random',
  label: msg('srv.saver.random', 'Random'),
  description: msg('srv.saver.random.desc', 'Picks a different screen saver each time the screen saver appears.'),
  builtin: true
};

var RANDOM_CONFIG_FILE = '/var/lib/tvweb/screensaver-random.json';
var randomConfigFile = RANDOM_CONFIG_FILE;
var wasInScreenSaver = false;
/*
 * LG's own screen saver ends itself when the Magic Remote's pointer appears,
 * by asking tvpower to turnOnScreen; tvpower ends it on a key by itself, and
 * on a C2 (webOS 9.2.2) on a click, but not on the pointer moving, nor on a
 * click on a C3 (webOS 11.2.0, #1364). So while one of these screen savers
 * shows, the remote's input devices are watched and the pointer ends it.
 */
var BTN_LEFT = 272;
var POINTER_END_GAP_MS = 2000;
/** @type {function(boolean): void} */
var watchPointerFn = function () {};
// LG's idle screen saver timer on webOS 10+ (option.screenSaverTimer, in minutes).
// screenmanager only accepts these four values; anything else disables the screen saver.
var IDLE_TIMER_CHOICES = [3, 10, 20, 30];
var IDLE_TIMER_TTL_MS = 60000;
var idleTimerVal = null;
var idleTimerType = 'string';
var idleTimerUserFlag = false;
var idleTimerReadAt = 0;
var idleTimerUnsupported = false;
var lastPointerEnd = 0;

/*
 * Screen savers are folders: one per saver, holding a saver.json, its QML and
 * anything else it uses, all of it staged together. Glasshouse's own are in
 * assets/screensavers; ones added on the TV are in /var/lib/tvweb/screensavers,
 * which an update leaves alone. Both are read the same way. A folder's name is
 * its id, so two in one place cannot clash; an added one's id starts "user-",
 * so it cannot clash with one of Glasshouse's either. The format is described
 * in docs/development/SCREENSAVER-DESIGN.md.
 */
var USER_SAVERS_DIR = '/var/lib/tvweb/screensavers';
var MANIFEST = 'saver.json';
var MANIFEST_FORMAT = 1;
var USER_PREFIX = 'user-';
// The id comes from it, so it has to be safe in a setting, a URL and Home
// Assistant. One named otherwise is listed with the reason.
var FOLDER_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
var MAX_SAVER_BYTES = 5 * 1024 * 1024;
var MAX_SAVER_FILES = 200;
// What a saver may ask Glasshouse to fill in, and the placeholder for each.
// "ha" has one placeholder per entity it declares, so it carries no value here.
// "video-busy" is the address of videoBusy's answer, for a saver that plays video.
// "audio" is the address of the sound output's levels and beat (audiolevels.js).
var USES = { level: '__TVWEB_LEVEL__', stats: '__TVWEB_URL__', audio: '__TVWEB_AUDIO__', choice: '__TVWEB_CHOICE__', videos: '__TVWEB_VIDEOS__', 'home-weather': '__TVWEB_HOME_WEATHER__', 'video-busy': '__TVWEB_VIDEO_BUSY__', ha: '', 'ha-list': '__TVWEB_HA_LIST__', 'ha-all': '__TVWEB_HA_ALL__', color: '__TVWEB_COLOR__', art: '__TVWEB_ART__', news: '__TVWEB_NEWS__' };
var DEFAULT_SAVER_COLOR = 'white';
var COLOR_PRESETS = [
  { id: 'white', label: msg('srv.saver.color.white', 'White'), bright: '#ffffff', dim: '#a8aeb6' },
  { id: 'blue', label: msg('srv.saver.color.blue', 'Blue'), bright: '#7ecaff', dim: '#4a8cb8' },
  { id: 'green', label: msg('srv.saver.color.green', 'Green'), bright: '#8ce99a', dim: '#4e9960' },
  { id: 'amber', label: msg('srv.saver.color.amber', 'Amber'), bright: '#ffd479', dim: '#b88635' },
  { id: 'red', label: msg('srv.saver.color.red', 'Red'), bright: '#ff8a8a', dim: '#b35252' },
  { id: 'purple', label: msg('srv.saver.color.purple', 'Purple'), bright: '#c5a3ff', dim: '#8265b8' }
];
// A choice's value goes into the QML as text: kept to what a name needs.
var CHOICE_VALUE = /^[\w.=&-]{0,100}$/;
var CHOICE_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
var MAX_CHOICES = 500;
// A screen saver's own reads: a short name it puts in __TVWEB_HA_<name>__, and
// the Home Assistant entity it is given. Both are checked before anything is
// staged, because a placeholder left in a QML file draws as nothing.
var HA_NAME = /^[a-z][a-z0-9_]{0,31}$/;
var HA_ENTITY = /^[a-z0-9_]+\.[a-z0-9_]+$/;
var MAX_HA_ENTITIES = 24;
var MAX_HA_LIST_ENTITIES = 100;
var NEEDS_HA_ERROR = msg('srv.saver.needsHaConnect', 'Connect to Home Assistant on the Home Assistant tab first.');
/*
 * Homebrew Channel apps that ship a screen saver as one QML file, which they
 * bind-mount over LG's qml/main.qml themselves: Custom Screensaver, the two
 * Aerial ones and Idlegif. That only works where LG's is QML (up to webOS 9),
 * and choosing anything here takes it off again (#1067). Listed here, one is
 * staged like Glasshouse's own. Each loads what else it needs by its full
 * path into its own folder or state, so only the QML is staged.
 */
var APPS_DIR = '/media/developer/apps/usr/palm/applications';
var APP_PREFIX = 'app-';
var APP_SAVER_FILES = ['assets/screensaver-main.qml', 'assets/screensaver.qml'];
var MAX_APP_QML_BYTES = 512 * 1024;
// An app's folder is the app's to fill, so the look through it for QML that
// plays video stops after this many entries. Aerial's has 552, with its
// node_modules, and a G5 lists those in 13 ms.
var MAX_APP_ENTRIES_SEARCHED = 1000;
var maxAppEntriesSearched = MAX_APP_ENTRIES_SEARCHED;
var DEFAULT_ROOTS = [
  { dir: path.join(__dirname, '..', 'assets', 'screensavers'), builtin: true },
  { dir: USER_SAVERS_DIR, builtin: false },
  { dir: APPS_DIR, builtin: false, apps: true }
];
var saverRoots = DEFAULT_ROOTS;
var catalogCache = null;  // { list: [entries, stock first], byId: {} }
// The entities the screen saver on the TV declared, or null. /api/entity serves
// these and no others, so a saver reads its own readings and nothing else.
var stagedEntities = null;
var stagedEntityLabels = null;
// What qmlcheck found in each QML file, kept while the file is unchanged, as
// the list is read each time the tab asks: path -> { stamp, wrong } (plus
// cautions for single-file app savers). Source text is never retained so
// large unused savers do not stay pinned in Node's heap.
var qmlChecked = {};
// Folder-level caution results for non-builtin savers: dir -> { stamp, cautions }.
var cautionsChecked = {};

// A name or description: a string, or { en: ..., es: ... } with en.
function manifestText(v) {
  if (typeof v === 'string' && v) return { en: v };
  if (v && typeof v === 'object' && typeof v.en === 'string' && v.en) return v;
  return null;
}

// Every file in a folder, below it too, by path relative to it. Links are
// left out, so a folder cannot reach outside itself.
function saverFiles(dir) {
  var out = [];
  (function walk(rel) {
    var entries = fs.readdirSync(path.join(dir, rel));
    for (var i = 0; i < entries.length; i++) {
      var r = rel ? rel + '/' + entries[i] : entries[i];
      var st = fs.lstatSync(path.join(dir, r));
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) out.push({ rel: r, size: st.size, mtime: st.mtime.getTime() });
    }
  })('');
  return out;
}

// One saver's folder as an entry for the list. Something wrong with it is
// kept as its problem: the saver is listed but cannot be picked.
function readSaver(root, name) {
  var dir = path.join(root.dir, name);
  var id = (root.builtin ? '' : USER_PREFIX) + name;
  var e = { id: id, dir: dir, builtin: root.builtin, label: name, description: '', order: 1e9, uses: [] };
  function problem(text) { e.problem = text; return e; }
  if (!FOLDER_NAME.test(name)) {
    return problem(msg('srv.saver.badFolder', 'Its folder name, "{name}", can only have lowercase letters, digits and -, starting with a letter or digit, up to 32 characters.', { name: name }));
  }
  var m;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8')); }
  catch (err) {
    return problem(msg('srv.saver.badManifest', '{file} could not be read: {error}', { file: MANIFEST, error: err.message }));
  }
  if (!m || typeof m !== 'object') return problem(msg('srv.saver.notObject', '{file} is not a JSON object.', { file: MANIFEST }));
  var name_ = manifestText(m.name), desc = manifestText(m.description);
  if (name_) e.label = say.define('saver.' + id + '.name', name_.en, name_);
  if (desc) e.description = say.define('saver.' + id + '.desc', desc.en, desc);
  e.version = typeof m.version === 'string' ? m.version : '';
  e.runtime = m.runtime === undefined ? 'qml' : m.runtime;
  if (e.runtime !== 'qml' && e.runtime !== 'web') return problem(msg('srv.saver.badRuntime', '{file}: runtime must be "qml" or "web".', { file: MANIFEST }));
  e.author = typeof m.author === 'string' ? m.author : '';
  e.license = typeof m.license === 'string' ? m.license : '';
  e.homepage = typeof m.homepage === 'string' ? m.homepage : '';
  if (typeof m.order === 'number' && root.builtin) e.order = m.order;
  if (m.manifest !== MANIFEST_FORMAT) {
    return problem(msg('srv.saver.format', '{file} is in format {format}, and this Glasshouse reads format {known}.',
                       { file: MANIFEST, format: String(m.manifest), known: String(MANIFEST_FORMAT) }));
  }
  if (!name_ || !desc || !e.version) {
    return problem(msg('srv.saver.missing', '{file} needs a name, a description and a version.', { file: MANIFEST }));
  }
  e.main = m.main === undefined ? (e.runtime === 'web' ? 'web/index.html' : 'main.qml') : m.main;
  if (typeof e.main !== 'string' || (e.runtime === 'qml' ? !/^[\w.-]+\.qml$/.test(e.main) : e.main !== 'web/index.html')) {
    return problem(msg('srv.saver.badMain', '{file}: main must name a .qml file, or web/index.html for a web saver.', { file: MANIFEST }));
  }
  var uses = m.uses === undefined ? [] : m.uses;
  if (!Array.isArray(uses)) return problem(msg('srv.saver.badUses', '{file}: uses must be a list.', { file: MANIFEST }));
  for (var i = 0; i < uses.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(USES, uses[i])) {
      return problem(msg('srv.saver.unknownUse', '{file}: uses has "{value}", which Glasshouse does not know.', { file: MANIFEST, value: String(uses[i]) }));
    }
  }
  e.uses = uses;
  // The stats address carries the dashboard's access token.
  if (!root.builtin && uses.indexOf('stats') !== -1) {
    return problem(msg('srv.saver.noStats', 'It asks for the TV\'s readings, which only Glasshouse\'s own screen savers are given.'));
  }
  // So does the address of Art's pictures.
  if (!root.builtin && uses.indexOf('art') !== -1) {
    return problem(msg('srv.saver.noArt', 'It asks for the picture frame\'s pictures, which only Glasshouse\'s own screen savers are given.'));
  }
  // And the addresses of the day's matches and of the headlines.
  if (!root.builtin && uses.indexOf('news') !== -1) {
    return problem(msg('srv.saver.noNews', 'It asks for the news headlines, which only Glasshouse\'s own screen savers are given.'));
  }
  if (m.choices !== undefined) {
    var choices = readChoices(m.choices, id);
    if (typeof choices === 'string') return problem(choices);
    e.choices = choices;
  }
  if ((uses.indexOf('choice') !== -1) !== !!e.choices) {
    return problem(msg('srv.saver.choiceUses', '{file}: choices and "choice" in uses go together.', { file: MANIFEST }));
  }
  if (m.settings !== undefined) {
    var badSettings = readSettings(m, e);
    if (badSettings) return problem(badSettings);
  }
  // A saver's own Home Assistant readings. It is given the address of each, and
  // the server serves those addresses and no others while it is showing.
  if (m.entities !== undefined) {
    var ents = readEntities(m.entities);
    if (typeof ents === 'string') return problem(ents);
    e.entities = ents;
  }
  if ((uses.indexOf('ha') !== -1 || uses.indexOf('ha-all') !== -1) !== !!e.entities) {
    return problem(msg('srv.saver.haUses', '{file}: entities and "ha" or "ha-all" in uses go together.', { file: MANIFEST }));
  }
  if (m.entityList !== undefined) {
    var el = readEntityList(m.entityList);
    if (typeof el === 'string') return problem(el);
    e.entityList = el;
  }
  if ((uses.indexOf('ha-list') !== -1) !== !!e.entityList) {
    return problem(msg('srv.saver.haListUses', '{file}: entityList and "ha-list" in uses go together.', { file: MANIFEST }));
  }
  if (Array.isArray(m.panels) && m.panels.length === 1 && (m.panels[0] === 'oled' || m.panels[0] === 'lcd')) e.panels = m.panels[0];
  var need = m.requires && typeof m.requires.webos === 'number' ? m.requires.webos : 0;
  var have = parseInt(String(webosVersion || ''), 10);
  if (need && have && have < need) {
    return problem(msg('srv.saver.needsWebos', 'It needs webOS {need} or later.', { need: String(need) }));
  }
  var files;
  try { files = saverFiles(dir); }
  catch (err2) { return problem(msg('srv.saver.unreadable', 'Its folder could not be read: {error}', { error: err2.message })); }
  var bytes = 0, hasMain = false;
  for (var j = 0; j < files.length; j++) {
    bytes += files[j].size;
    if (files[j].rel === e.main) hasMain = true;
  }
  if (typeof m.previewPage === 'string' && PREVIEW_PAGE.test(m.previewPage) &&
      files.some(function (f) { return f.rel === m.previewPage; })) e.previewPage = m.previewPage;
  if (!hasMain) return problem(msg('srv.saver.noMain', '{main} is missing from its folder.', { main: e.main }));
  if (e.uses.indexOf('videos') !== -1 && !homeWallpapers.videoSources().urls.length) {
    return problem(msg('srv.saver.videoSources', 'Add video URLs in Home background settings before choosing this screen saver.'));
  }
  if (files.length > MAX_SAVER_FILES || bytes > MAX_SAVER_BYTES) {
    return problem(msg('srv.saver.tooBig', 'Its folder is over the limit of {files} files and {mb} MB.',
                       { files: String(MAX_SAVER_FILES), mb: String(MAX_SAVER_BYTES / 1048576) }));
  }
  // A placeholder it did not ask for would be left in the staged page.
  var mainSource;
  try { mainSource = fs.readFileSync(path.join(dir, e.main), 'utf8'); }
  catch (err3) { return problem(msg('srv.saver.unreadable', 'Its folder could not be read: {error}', { error: err3.message })); }
  for (var u in USES) {
    if (USES[u] && mainSource.indexOf(USES[u]) !== -1 && uses.indexOf(u) === -1) {
      return problem(msg('srv.saver.undeclared', '{main} uses {placeholder} without "{use}" in uses.',
                         { main: e.main, placeholder: USES[u], use: u }));
    }
  }
  // Its own reads: __TVWEB_HA_<name>__ for each entity it declares, and none
  // other, since a name it did not declare would be left in and draw nothing.
  var haPlaceholder = /__TVWEB_HA_([a-z0-9_]*)__/g;
  var found;
  while ((found = haPlaceholder.exec(mainSource)) !== null) {
    if (!e.entities || !Object.prototype.hasOwnProperty.call(e.entities, found[1])) {
      return problem(msg('srv.saver.undeclaredHa', '{main} uses {placeholder}, and saver.json does not name that entity under entities.', { main: e.main, placeholder: found[0] }));
    }
  }
  // A mistake that would leave it black, in any of its QML files. What one
  // added on the TV does past the screen is noted under it, not refused.
  var codeFiles = [];
  var stampParts = [];
  for (var k = 0; k < files.length; k++) {
    var rel = files[k].rel;
    var isQml = /\.qml$/i.test(rel);
    var isWebCode = !root.builtin && /\.(?:js|html?)$/i.test(rel);
    if (!isQml && !isWebCode) continue;
    var full = path.join(dir, rel);
    var stamp = files[k].size + ':' + files[k].mtime + ':' + (have || 0);
    codeFiles.push({ rel: rel, full: full, isQml: isQml, stamp: stamp });
    if (!root.builtin) stampParts.push(rel + '=' + stamp);
  }
  var folderStamp = '';
  if (!root.builtin) {
    stampParts.sort();
    folderStamp = stampParts.join('|');
  }
  var cachedCautions = !root.builtin ? cautionsChecked[dir] : null;
  var needCautions = !root.builtin && (!cachedCautions || cachedCautions.stamp !== folderStamp);
  var sources = needCautions ? [] : null;
  for (var ci = 0; ci < codeFiles.length; ci++) {
    var cf = codeFiles[ci];
    var seen = cf.isQml ? qmlChecked[cf.full] : null;
    var needProblem = cf.isQml && (!seen || seen.stamp !== cf.stamp);
    if (needProblem || needCautions) {
      var src;
      try { src = fs.readFileSync(cf.full, 'utf8'); }
      catch (err4) { return problem(msg('srv.saver.unreadable', 'Its folder could not be read: {error}', { error: err4.message })); }
      if (needProblem) {
        seen = qmlChecked[cf.full] = { stamp: cf.stamp, wrong: qmlcheck.problem(src, cf.rel, have || 0) };
      }
      if (seen && seen.wrong) return problem(seen.wrong);
      if (needCautions) sources.push(src);
    } else if (seen && seen.wrong) {
      return problem(seen.wrong);
    }
  }
  if (!root.builtin) {
    if (needCautions) {
      cachedCautions = cautionsChecked[dir] = { stamp: folderStamp, cautions: qmlcheck.reachesFiles(sources) };
    }
    e.cautions = cachedCautions.cautions.slice();
    if (e.kind === 'web') {
      var netNote = msg('srv.saver.reachNetwork', 'It reaches the network.');
      if (e.cautions.indexOf(netNote) === -1) e.cautions.unshift(netNote);
    }
  }
  return e;
}

function isArray(v) { return Object.prototype.toString.call(v) === '[object Array]'; }

/*
 * saver.json's choices: { label, default, options: [{ id, name, value, group }] },
 * a list the dashboard offers as a dropdown, under the group's heading where
 * an option has one, the picked option's value put in for __TVWEB_CHOICE__.
 * The options or the reason they cannot be read.
 */
function readChoices(c, saverId) {
  var bad = msg('srv.saver.badChoices', '{file}: choices needs options, each with an id, a name and a short value without spaces or quotes, and a default naming one of them.', { file: MANIFEST });
  if (!c || typeof c !== 'object' || !isArray(c.options) || !c.options.length || c.options.length > MAX_CHOICES) return bad;
  var out = { options: [], def: c['default'] }, seen = {};
  if (c.label !== undefined) {
    var label = manifestText(c.label);
    if (!label) return bad;
    out.label = say.define('saver.' + saverId + '.choices', label.en, label);
  }
  for (var i = 0; i < c.options.length; i++) {
    var o = c.options[i], name = o && manifestText(o.name), group = o && o.group !== undefined ? manifestText(o.group) : null;
    if (!o || typeof o.id !== 'string' || !CHOICE_ID.test(o.id) || !name ||
        typeof o.value !== 'string' || !CHOICE_VALUE.test(o.value) || (o.group !== undefined && !group)) return bad;
    if (seen[o.id]) return bad;
    seen[o.id] = true;
    var opt = { id: o.id, value: o.value, label: say.define('saver.' + saverId + '.choice.' + o.id, name.en, name) };
    if (group) opt.group = say.define('saver.' + saverId + '.group.' + group.en.toLowerCase().replace(/[^a-z0-9]+/g, '-'), group.en, group);
    out.options.push(opt);
  }
  if (!out.options.some(function (x) { return x.id === out.def; })) return bad;
  return out;
}

/*
 * saver.json's settings, and the values each option starts them at, put on the
 * entry. They reach the QML with the option's value, so they need choices.
 * What is wrong with them, or ''. One that cannot be shown is left out, as a
 * launcher's is.
 */
function readSettings(m, e) {
  if (!e.choices) return msg('srv.saver.settingsChoices', '{file}: settings needs choices, as their values follow the picked option\'s.', { file: MANIFEST });
  var fields = saversettings.read(m.settings);
  if (!fields) return '';
  e.settings = fields;
  e.choices.options.forEach(function (o, i) {
    o.start = saversettings.allowed(fields, m.choices.options[i].settings);
  });
  return '';
}

/*
 * saver.json's entities: { daylight: 'sensor.sun_daylight', ... }, the
 * Home Assistant readings a screen saver draws, each put in for
 * __TVWEB_HA_<name>__ as the address to read it from. The map or the reason it
 * cannot be read.
 */
function readEntities(list) {
  var bad = msg('srv.saver.badEntities', '{file}: entities needs short names, each with a Home Assistant entity id such as sensor.outdoor_temperature, up to {max} of them.', { file: MANIFEST, max: String(MAX_HA_ENTITIES) });
  if (!list || typeof list !== 'object' || isArray(list)) return bad;
  var out = {}, count = 0;
  for (var name in list) {
    if (!Object.prototype.hasOwnProperty.call(list, name)) continue;
    var id = list[name];
    // A blank id is a slot the owner fills in on the Screensaver tab: no
    // default is better than one most Home Assistant installs do not have.
    if (!HA_NAME.test(name) || typeof id !== 'string' || (id !== '' && !HA_ENTITY.test(id))) return bad;
    out[name] = id;
    if (++count > MAX_HA_ENTITIES) return bad;
  }
  return count ? out : bad;
}

function isIntIn(v, lo, hi) {
  return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi;
}

/*
 * saver.json's entityList: { min: 2, max: 100 }, for a screen saver that steps
 * through a configured list of Home Assistant entities via __TVWEB_HA_LIST__.
 */
function readEntityList(obj) {
  var bad = msg('srv.saver.badEntityList', '{file}: entityList needs integer min (1 to {max}) and max (min to {max}).', { file: MANIFEST, max: String(MAX_HA_LIST_ENTITIES) });
  if (!obj || typeof obj !== 'object' || isArray(obj)) return bad;
  var min = obj.min === undefined ? 1 : obj.min;
  var max = obj.max === undefined ? MAX_HA_LIST_ENTITIES : obj.max;
  if (!isIntIn(min, 1, MAX_HA_LIST_ENTITIES) || !isIntIn(max, min, MAX_HA_LIST_ENTITIES)) return bad;
  return { min: min, max: max };
}

function readStoredEntities() {
  try {
    if (fs.existsSync(SCREENSAVER_ENTITIES_FILE)) {
      return JSON.parse(fs.readFileSync(SCREENSAVER_ENTITIES_FILE, 'utf8')) || {};
    }
  } catch (e) {}
  return {};
}

function writeStoredEntities(all) {
  try {
    writeJsonAtomic(SCREENSAVER_ENTITIES_FILE, all);
  } catch (e) {
    console.warn('screensaver: could not save entity overrides: ' + e.message);
  }
}

function parseStoredSlot(raw, defEntity) {
  if (raw === undefined || raw === null) return { entity: defEntity, customLabel: '' };
  if (typeof raw === 'string') {
    var ent = (raw === '' || HA_ENTITY.test(raw)) ? raw : defEntity;
    return { entity: ent, customLabel: '' };
  }
  if (typeof raw === 'object') {
    var hasEnt = typeof raw.entity === 'string' && (raw.entity === '' || HA_ENTITY.test(raw.entity));
    var lbl = typeof raw.label === 'string' ? raw.label.trim().slice(0, 64) : '';
    return { entity: hasEnt ? raw.entity : defEntity, customLabel: lbl };
  }
  return { entity: defEntity, customLabel: '' };
}

function effectiveSaverEntitySpecs(e) {
  if (!e || !e.entities) return null;
  var stored = readStoredEntities();
  var overrides = (stored && stored[e.id]) || {};
  var out = {};
  for (var k in e.entities) {
    if (!Object.prototype.hasOwnProperty.call(e.entities, k)) continue;
    out[k] = parseStoredSlot(Object.prototype.hasOwnProperty.call(overrides, k) ? overrides[k] : undefined, e.entities[k]);
  }
  return out;
}

function effectiveSaverEntities(e) {
  return effectiveFromSpecs(effectiveSaverEntitySpecs(e));
}

function effectiveSaverEntityList(e) {
  if (!e || !e.entityList) return null;
  var stored = readStoredEntities();
  var raw = stored && stored[e.id];
  var arr = isArray(raw) ? raw : (raw && isArray(raw.items) ? raw.items : []);
  var out = [];
  for (var i = 0; i < arr.length && out.length < e.entityList.max; i++) {
    var item = arr[i];
    var ent = '', lbl = '';
    if (typeof item === 'string') {
      ent = item.trim();
    } else if (item && typeof item === 'object') {
      ent = typeof item.entity === 'string' ? item.entity.trim() : '';
      lbl = typeof item.label === 'string' ? item.label.trim().slice(0, 64) : '';
    }
    if (!ent || !HA_ENTITY.test(ent)) continue;
    out.push({ entity: ent, customLabel: lbl });
  }
  return out;
}

function saverUsesHa(e) {
  return !!(e && e.uses && (e.uses.indexOf('ha') !== -1 || e.uses.indexOf('ha-list') !== -1 || e.uses.indexOf('ha-all') !== -1));
}

function saverMissingHa(e) {
  return !!(haEntityModule && saverUsesHa(e) && !haEntityModule.configured());
}

function saverMinEntitiesError(e) {
  if (!e || !e.entityList) return '';
  var list = effectiveSaverEntityList(e) || [];
  if (list.length < e.entityList.min) {
    return msg('srv.saver.tooFewEntities',
      'Add at least {min} Home Assistant entities to "{saver}" before starting it (OLED burn-in protection).',
      { min: String(e.entityList.min), saver: e.label });
  }
  return '';
}

function setSaverEntities(saverId, newEntities, cb) {
  cb = cb || function () {};
  var saver = saverById(saverId);
  if (!saver) return cb({ ok: false, error: 'unknown screen saver: ' + saverId });
  if (!saver.entities && !saver.entityList) return cb({ ok: false, error: saverId + ' does not declare entities' });
  if (!newEntities || typeof newEntities !== 'object') return cb({ ok: false, error: 'entities must be an object' });

  if (saver.entityList) {
    var listIn = isArray(newEntities) ? newEntities : (isArray(newEntities.items) ? newEntities.items : null);
    if (!listIn) return cb({ ok: false, error: saverId + ' expects an entity list' });
    if (listIn.length > saver.entityList.max) {
      return cb({ ok: false, error: 'up to ' + saver.entityList.max + ' Home Assistant entities allowed' });
    }
    var nextList = [];
    for (var li = 0; li < listIn.length; li++) {
      var rawItem = listIn[li];
      var iEnt = '', iLbl = '';
      if (typeof rawItem === 'string') {
        iEnt = rawItem.trim();
      } else if (rawItem && typeof rawItem === 'object') {
        iEnt = String(rawItem.entity || '').trim();
        if (rawItem.label !== undefined) iLbl = String(rawItem.label || '').trim().slice(0, 64);
      } else {
        return cb({ ok: false, error: 'each entity entry must be a string or object' });
      }
      if (!iEnt || !HA_ENTITY.test(iEnt)) {
        return cb({ ok: false, error: 'not a valid Home Assistant entity id: ' + iEnt });
      }
      nextList.push(iLbl ? { entity: iEnt, label: iLbl } : iEnt);
    }
    var storedList = readStoredEntities();
    if (nextList.length) storedList[saverId] = nextList;
    else delete storedList[saverId];
    writeStoredEntities(storedList);
    if (stagedScreensaver() === saverId) {
      restageScreensaver();
      restartScreensaverApp(function () {});
    }
    return cb({ ok: true });
  }

  var stored = readStoredEntities();
  stored[saverId] = stored[saverId] || {};

  // A slot the screen saver declares, whatever its default: Ambient's are blank,
  // for the owner to fill in (#1446). One it does not declare is refused, rather
  // than answered as saved.
  for (var named in newEntities) {
    if (Object.prototype.hasOwnProperty.call(newEntities, named) && !Object.prototype.hasOwnProperty.call(saver.entities, named)) {
      return cb({ ok: false, error: saverId + ' has no entity slot named ' + named });
    }
  }

  for (var k in newEntities) {
    if (!Object.prototype.hasOwnProperty.call(newEntities, k)) continue;
    var val = newEntities[k];
    if (val === null) {
      delete stored[saverId][k];
      continue;
    }
    var def = saver.entities[k];
    var cur = parseStoredSlot(stored[saverId][k], def);
    var nextEnt = cur.entity;
    var nextLbl = cur.customLabel;
    var entExplicit = Object.prototype.hasOwnProperty.call(stored[saverId], k) && (
      typeof stored[saverId][k] === 'string' ||
      (stored[saverId][k] && typeof stored[saverId][k] === 'object' && stored[saverId][k].entity !== undefined)
    );

    if (typeof val === 'string') {
      var trimmed = val.trim();
      if (trimmed !== '' && !HA_ENTITY.test(trimmed)) {
        return cb({ ok: false, error: 'not a valid Home Assistant entity id: ' + trimmed });
      }
      nextEnt = trimmed;
      entExplicit = true;
      if (trimmed === '') nextLbl = '';
    } else if (val && typeof val === 'object') {
      if (val.entity !== undefined) {
        if (val.entity === null) {
          nextEnt = def;
          entExplicit = false;
        } else {
          var oe = String(val.entity || '').trim();
          if (oe !== '' && !HA_ENTITY.test(oe)) {
            return cb({ ok: false, error: 'not a valid Home Assistant entity id: ' + oe });
          }
          nextEnt = oe;
          entExplicit = true;
          if (oe === '') nextLbl = '';
        }
      }
      if (val.label !== undefined) {
        nextLbl = String(val.label || '').trim().slice(0, 64);
      }
    } else {
      continue;
    }

    if (!entExplicit && !nextLbl) {
      delete stored[saverId][k];
    } else if (!nextLbl) {
      stored[saverId][k] = nextEnt;
    } else {
      var rec = { label: nextLbl };
      if (entExplicit) rec.entity = nextEnt;
      stored[saverId][k] = rec;
    }
  }
  if (Object.keys(stored[saverId]).length === 0) delete stored[saverId];
  writeStoredEntities(stored);

  if (stagedScreensaver() === saverId) {
    restageScreensaver();
    restartScreensaverApp(function () {});
  }
  cb({ ok: true });
}

// An installed app's screen saver as an entry, or null where the app has none.
function readAppSaver(root, appId) {
  var dir = path.join(root.dir, appId);
  var main = null;
  for (var i = 0; i < APP_SAVER_FILES.length && !main; i++) {
    try { if (fs.lstatSync(path.join(dir, APP_SAVER_FILES[i])).isFile()) main = APP_SAVER_FILES[i]; } catch (e) {}
  }
  if (!main) return null;
  var info = {};
  try { info = JSON.parse(fs.readFileSync(path.join(dir, 'appinfo.json'), 'utf8')) || {}; } catch (e2) {}
  var title = typeof info.title === 'string' && info.title ? info.title : appId;
  var e = { id: APP_PREFIX + appId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48),
            dir: dir, main: main, builtin: false, fromApp: appId, appTitle: title, label: title, order: 1e9, uses: [],
            description: msg('srv.saver.fromApp', 'The screen saver from the {app} app. Any settings it has are in that app.', { app: title }),
            version: typeof info.version === 'string' ? info.version : '',
            author: typeof info.vendor === 'string' ? info.vendor : '', license: '' };
  var have = parseInt(String(webosVersion || ''), 10);
  var full = path.join(dir, main), st, src;
  try {
    st = fs.statSync(full);
    if (st.size > MAX_APP_QML_BYTES) {
      e.problem = msg('srv.saver.appTooBig', 'Its screen saver file is over {kb} KB.', { kb: String(MAX_APP_QML_BYTES / 1024) });
      return e;
    }
    var stamp = st.size + ':' + st.mtime.getTime() + ':' + (have || 0);
    var seen = qmlChecked[full];
    if (!seen || seen.stamp !== stamp) {
      src = fs.readFileSync(full, 'utf8');
      var wrong = qmlcheck.problem(src, path.basename(main), have || 0);
      seen = qmlChecked[full] = { stamp: stamp, wrong: wrong, cautions: wrong ? [] : qmlcheck.reaches(src) };
    }
    if (seen.wrong) e.problem = seen.wrong;
    else e.cautions = seen.cautions.slice();
  } catch (err) {
    e.problem = msg('srv.saver.unreadable', 'Its folder could not be read: {error}', { error: err.message });
  }
  return e;
}

// Every screen saver, read from the folders again: LG's first, then
// Glasshouse's in their order, then the TV's own by name, then the apps'.
function scanSavers() {
  var list = [], byId = { stock: STOCK };
  for (var r = 0; r < saverRoots.length; r++) {
    var entries;
    try { entries = fs.readdirSync(saverRoots[r].dir); } catch (e) { continue; }
    entries.sort();
    var found = [];
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].charAt(0) === '.') continue;   // hidden
      // An update adds files but removes none, so one folded into another's
      // options is still there after it.
      if (saverRoots[r].builtin && RENAMED[entries[i]]) continue;
      try { if (!fs.statSync(path.join(saverRoots[r].dir, entries[i])).isDirectory()) continue; }
      catch (e2) { continue; }
      var entry = saverRoots[r].apps ? readAppSaver(saverRoots[r], entries[i]) : readSaver(saverRoots[r], entries[i]);
      if (!entry || byId[entry.id]) continue;
      byId[entry.id] = entry;
      found.push(entry);
    }
    // Two apps of the same name, as both Aerial ones are, are told apart by who made each.
    if (saverRoots[r].apps) {
      found.forEach(function (e) {
        var same = found.filter(function (o) { return o.appTitle === e.appTitle; }).length > 1;
        if (same) e.label = e.appTitle + ' (' + (e.author || e.fromApp) + ')';
      });
    }
    found.sort(function (a, b) {
      return a.order - b.order || (a.label.toLowerCase() < b.label.toLowerCase() ? -1 : a.label.toLowerCase() > b.label.toLowerCase() ? 1 : 0);
    });
    list = list.concat(found);
  }
  catalogCache = { list: [STOCK].concat(list), byId: byId, hasVideos: hasHomeVideos() };
  return catalogCache;
}

function hasHomeVideos() { return homeWallpapers.videoSources().urls.length > 0; }

function savers() { return catalogCache || scanSavers(); }

function invalidateCatalog() {
  catalogCache = null;
  qmlChecked = {};
  cautionsChecked = {};
}

// Validate a candidate folder outside saverRoots without mutating catalogCache.
function validateFolder(dir, name) {
  var savedCache = qmlChecked;
  var savedCautions = cautionsChecked;
  qmlChecked = {};
  cautionsChecked = {};
  var e = readSaver({ dir: path.dirname(dir), builtin: false }, name);
  qmlChecked = savedCache;
  cautionsChecked = savedCautions;
  return { ok: !e.problem, saver: e, error: e.problem || null };
}

// The screen savers, LG's first, each { id, label, description, builtin, ... }.
// Reads the folders again, so one just added on the TV is there.
function catalog() { return scanSavers().list; }

/*
 * The page an added screen saver draws itself with beside its settings, named
 * in saver.json's previewPage, and the files that page loads. It is somebody
 * else's code in the owner's browser, so routes.js serves it sandboxed, and
 * only these kinds of file, never the QML or anything outside the folder.
 */
var PREVIEW_PAGE = /^[\w-][\w.-]*\.html$/;
var PREVIEW_PAGE_FILE = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:html|js|css|png|jpg|jpeg|webp|svg|ttf|woff2)$/;

function previewPage(e) {
  if (!e.settings || !e.previewPage) return undefined;
  return { url: '/saver-preview/' + e.id + '/' + e.previewPage, locale: qtLocaleFn(), clock12: !!hour12Fn() };
}

// The file on disk for a preview page's request, or null.
function previewPageFile(id, rel) {
  var e = saverById(id);
  if (!e || e.problem || !e.previewPage || !PREVIEW_PAGE_FILE.test(rel)) return null;
  // saverFiles leaves links out, so a folder cannot reach outside itself.
  return saverFiles(e.dir).some(function (f) { return f.rel === rel; }) ? path.join(e.dir, rel) : null;
}

var BUILTIN_PREVIEW_DIR = path.join(__dirname, '..', 'assets', 'screensaver-previews');
// Built-in previews are WebP: the web dashboard shows them, never the TV's QML.
var BUILTIN_PREVIEW_EXT = '.webp';
var PREVIEW_EXTS = [
  { name: 'preview.jpg', mime: 'image/jpeg' },
  { name: 'preview.jpeg', mime: 'image/jpeg' },
  { name: 'preview.png', mime: 'image/png' },
  { name: 'preview.webp', mime: 'image/webp' }
];

function findLocalPreview(dir) {
  if (!dir) return null;
  for (var i = 0; i < PREVIEW_EXTS.length; i++) {
    var candidate = path.join(dir, PREVIEW_EXTS[i].name);
    try {
      var st = fs.lstatSync(candidate);
      if (!st.isSymbolicLink() && st.isFile()) {
        return { file: candidate, mime: PREVIEW_EXTS[i].mime };
      }
    } catch (e) {}
  }
  return null;
}

function previewFile(id) {
  if (typeof id !== 'string' || !id) return null;
  if (id === 'random' || id === 'stock') {
    var special = path.join(BUILTIN_PREVIEW_DIR, id + BUILTIN_PREVIEW_EXT);
    return fs.existsSync(special) ? { file: special, mime: 'image/webp' } : null;
  }
  var e = saverById(id);
  if (!e) return null;
  if (e.builtin) {
    var builtinPath = path.join(BUILTIN_PREVIEW_DIR, e.id + BUILTIN_PREVIEW_EXT);
    return fs.existsSync(builtinPath) ? { file: builtinPath, mime: 'image/webp' } : null;
  }
  return findLocalPreview(e.dir);
}

function previewUrlForEntry(e) {
  if (!e || !e.id) return undefined;
  if (e.builtin || e.id === 'stock' || e.id === 'random') {
    return fs.existsSync(path.join(BUILTIN_PREVIEW_DIR, e.id + BUILTIN_PREVIEW_EXT))
      ? '/assets/screensaver-previews/' + e.id + BUILTIN_PREVIEW_EXT
      : undefined;
  }
  if (findLocalPreview(e.dir)) {
    return '/api/screensaver/preview?id=' + encodeURIComponent(e.id);
  }
  return undefined;
}

function saverById(id) {
  // The Video saver is available, or not, with Home's playlist.
  var cached = savers();
  var byId = (cached.hasVideos === hasHomeVideos() ? cached : scanSavers()).byId;
  return Object.prototype.hasOwnProperty.call(byId, id) ? byId[id] : null;
}

var webosVersion = null;  // as the TV reports it
var lunaFn = null;
var configObj = null;
var hour12Fn = function () { return false; };
/** @type {function(): string} */
var qtLocaleFn = function () { return ''; };
var injectKeyFn = null;
var keyBackVal = null;
// An app id's short id, an HDMI input's port key (hdmi3) under any app id.
var inputKeyFn = names.shortAppId;
var switchingSince = 0;
// True while a screen saver started by launching its app may be showing:
// tvpower stays Active under one started that way, so it cannot tell.
var launchedDirectly = false;
var directHold = require('./saverhold').create('glasshouse-direct-saver');
// Bound the hold if the app disappears without a close event. Renew only
// after sam has confirmed the same launch is still running.
var DIRECT_HOLD_MS = 5 * 60 * 1000;
var checkHoldAt = 0;
var launchGeneration = 0;
var closeCallbacks = [];
/** @type {function(boolean): void} */
var watchKeysFn = function () {};
/** @type {function(function(?{state: string, fullScreen: boolean}): void, boolean=): void} */
var mediaStateFn = function (cb) { cb(null); };
var homeVideoBackgroundFn = function () { return false; };
// Whether a radio station plays that the screen saver may come over.
var radioFn = function () { return false; };

/*
 * Where LG's screen saver is Flutter (webOS 10 and later), screenmanager ends
 * the screen saver when it sees full-screen video, on a G5 (webOS 11.2)
 * within a second of the video starting, unless the app is in its "manual"
 * mode. An Aerial screen saver's QML plays video and does not ask for it, as
 * its own web page for these TVs does, at every start: its source has
 * screenmanager keep the mode in memory until it restarts. So it is sent at
 * every staging, which includes the server's start. webOS 9 does the same with
 * LG's screen saver still QML: a C3 (webOS 9.2.2) ended Aerial 0.5 to 0.9 s
 * after it started, and kept it up in manual mode (#3068).
 */
function endsVideoSavers() {
  return slowSwitch() || /^9\./.test(String(webosVersion || ''));
}
var videoModeHeld = null;
var videoModeGeneration = 0;
// Whether the staged screen saver plays video, whatever screenmanager made of it.
var stagedPlaysVideo = false;
function setVideoMode(playsVideo) {
  var mine = ++videoModeGeneration;
  stagedPlaysVideo = !!playsVideo;
  if (!lunaFn || !endsVideoSavers()) return;
  var mode = playsVideo ? 'manual' : 'auto';
  var tries = 0;
  (function send() {
    lunaFn('com.webos.service.screenmanager/setScreenSaverMode', { appId: SCREENSAVER_APP_ID, mode: mode }, function (r) {
      if (mine !== videoModeGeneration) return;
      if (r && r.returnValue) {
        if (playsVideo && videoModeHeld !== mode) console.log('screensaver: plays video, so screenmanager is told not to end it for that');
        videoModeHeld = mode;
        return;
      }
      // "auto" is what screenmanager starts with, so only "manual" is worth trying again.
      if (!playsVideo) return;
      if (++tries < VIDEO_MODE_TRIES) return setTimeout(send, videoModeRetryMs);
      console.log('screensaver: screenmanager did not take the manual mode (' + ((r && r.errorText) || 'no answer') +
                  '), so it may end this screen saver when its video starts');
    });
  })();
}

// An app's QML files other than its main one, as paths in its folder. Not
// node_modules, which holds a web page's or a service's libraries.
function appQmlFiles(e) {
  var out = [];
  var seen = 0;
  (function walk(rel) {
    var entries;
    try { entries = fs.readdirSync(path.join(e.dir, rel)); } catch (err) { return; }
    for (var i = 0; i < entries.length && seen < maxAppEntriesSearched; i++) {
      if (entries[i] === 'node_modules') continue;
      var r = rel ? rel + '/' + entries[i] : entries[i];
      var st;
      try { st = fs.lstatSync(path.join(e.dir, r)); } catch (err2) { continue; }
      seen++;
      if (st.isDirectory()) walk(r);
      else if (st.isFile() && /\.qml$/.test(r) && r !== e.main && st.size <= MAX_APP_QML_BYTES) out.push(r);
    }
  })('');
  return out;
}

// Whether a screen saver's main QML, or another QML file in its folder,
// imports QtMultimedia. An app's other files are read for this though they
// are not staged: its QML loads them from the app's own folder. `files` is
// the folder's listing for one that is not an app's.
function saverPlaysVideo(e, mainSource, files) {
  if (VIDEO_IMPORT.test(mainSource)) return true;
  var others = e.fromApp ? appQmlFiles(e) : files.map(function (f) { return f.rel; }).filter(function (rel) {
    return rel !== e.main && /\.qml$/.test(rel);
  });
  for (var i = 0; i < others.length; i++) {
    try {
      if (VIDEO_IMPORT.test(fs.readFileSync(path.join(e.dir, others[i]), 'utf8'))) return true;
    } catch (err) {}
  }
  return false;
}

function clearStagedScreensaver() {
  stagedEntities = null;
  stagedEntityLabels = null;
  unlinkQuiet(path.join(SCREENSAVER_DIR, SCREENSAVER_MARKER));
  unlinkQuiet(path.join(SCREENSAVER_DIR, SCREENSAVER_LEVEL_MARKER));
  unlinkQuiet(path.join(SCREENSAVER_DIR, SCREENSAVER_CHOICE_MARKER));
  unlinkQuiet(path.join(SCREENSAVER_DIR, 'appinfo.json'));
  removeTree(path.join(SCREENSAVER_DIR, 'qml'));
}

function copyTree(src, dst) {
  mkdirp(dst);
  var entries = fs.readdirSync(src);
  for (var i = 0; i < entries.length; i++) {
    var s = path.join(src, entries[i]);
    var d = path.join(dst, entries[i]);
    var st = fs.lstatSync(s);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) copyTree(s, d);
    else if (st.isFile()) fs.writeFileSync(d, fs.readFileSync(s));
  }
}

/*
 * Retired built-in savers (such as music-highway, now in the community
 * catalog): an updater tarball or package install leaves the old folder behind
 * under builtinDir and may still have it active on the TV or listed in Random.
 * Preserve it in USER_SAVERS_DIR as user-music-highway when in use or in the
 * Random pool, rewrite markers/pool, and remove the stale built-in copy.
 */
var RETIRED_BUILTINS = ['music-highway'];
function migrateRetiredBuiltins() {
  var builtinRoot = null, userRoot = null;
  for (var r = 0; r < saverRoots.length; r++) {
    if (saverRoots[r].builtin && !builtinRoot) builtinRoot = saverRoots[r].dir;
    else if (!saverRoots[r].builtin && !saverRoots[r].apps && !userRoot) userRoot = saverRoots[r].dir;
  }
  if (!builtinRoot) return;
  var curApp = readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER));
  var curDir = readTrimmed(path.join(SCREENSAVER_DIR, SCREENSAVER_MARKER));
  var rndCfg = readRandomConfig();
  var rndPool = Array.isArray(rndCfg.pool) ? rndCfg.pool : [];
  for (var i = 0; i < RETIRED_BUILTINS.length; i++) {
    var name = RETIRED_BUILTINS[i];
    var userId = USER_PREFIX + name;
    var legacy = path.join(builtinRoot, name);
    var hasLegacy = false;
    try { hasLegacy = fs.existsSync(legacy); } catch (e) {}
    var inPool = rndPool.indexOf(name) !== -1;
    var inUse = curApp === name || curDir === name || inPool;
    if (inUse && userRoot) {
      var dst = path.join(userRoot, name);
      if (hasLegacy && !fs.existsSync(dst)) {
        try {
          copyTree(legacy, dst);
          console.log('screensaver: moved "' + name + '" to "' + dst + '" (' + userId + ')');
        } catch (eCopy) {
          console.error('screensaver: could not move ' + name + ': ' + eCopy.message);
        }
      }
      if (fs.existsSync(dst)) {
        if (curDir === name) {
          try { fs.writeFileSync(path.join(SCREENSAVER_DIR, SCREENSAVER_MARKER), userId); } catch (e1) {}
        }
        if (curApp === name) {
          try { fs.writeFileSync(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER), userId); } catch (e2) {}
        }
        if (inPool) {
          rndCfg.pool = rndPool.map(function (p) { return p === name ? userId : p; });
          try { fs.writeFileSync(randomConfigFile, JSON.stringify(rndCfg, null, 2)); } catch (e3) {}
        }
      }
    }
    if (hasLegacy) removeTree(legacy);
  }
  catalogCache = null;
}

// A folder and everything in it, quietly: the staged copy of a saver.
function removeTree(dir) {
  var entries;
  try { entries = fs.readdirSync(dir); } catch (e) { return; }
  for (var i = 0; i < entries.length; i++) {
    var p = path.join(dir, entries[i]);
    var isDir = false;
    try { isDir = fs.lstatSync(p).isDirectory(); } catch (e2) {}
    if (isDir) removeTree(p);
    else unlinkQuiet(p);
  }
  try { fs.rmdirSync(dir); } catch (e3) {}
}

// Whether the staged copy is bind-mounted over the app. The root in
// mountinfo is the path inside its filesystem, the tail of SCREENSAVER_DIR
// where /var or /var/lib is a mount of its own.
function stagedCopyMounted() {
  var lines;
  try { lines = fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n'); } catch (e) { return false; }
  for (var i = 0; i < lines.length; i++) {
    var parts = lines[i].split(' ');
    if (parts.length < 5 || parts[4] !== SCREENSAVER_APP_DIR) continue;
    var root = parts[3];
    if (root.length > 1 && SCREENSAVER_DIR.slice(-root.length) === root) return true;
  }
  return false;
}

function unmountScreensaver(cb) {
  cb = cb || function () {};
  var qmlFile = path.join(SCREENSAVER_APP_DIR, 'qml', 'main.qml');
  execFile('/bin/umount', ['-l', qmlFile], { timeout: 4000 }, function () {
    execFile('/bin/umount', [SCREENSAVER_APP_DIR], { timeout: 4000 }, function (err) {
      if (err) {
        return execFile('/bin/umount', ['-l', SCREENSAVER_APP_DIR], { timeout: 4000 }, function () {
          cb();
        });
      }
      cb();
    });
  });
}

function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna;
  configObj = opts.config;
  haEntityModule = opts.haEntity || null;
  installPreviewAppFn = opts.installPreviewApp || null;
  previewAppRoot = opts.previewAppRoot || PREVIEW_APP_ROOT;
  qmlRunnerBin = opts.qmlRunner !== undefined ? opts.qmlRunner : QML_RUNNER_BIN;
  fallbackDir = opts.fallbackDir || FALLBACK_DIR;
  videoFallbackFile = opts.videoFallbackFile || VIDEO_FALLBACK_FILE;
  fallbackPidFile = opts.fallbackPidFile || FALLBACK_PID_FILE;
  videoFallbackPollMs = opts.videoFallbackPollMs !== undefined ? opts.videoFallbackPollMs : VIDEO_FALLBACK_POLL_MS;
  fallbackConfirmMs = opts.fallbackConfirmMs !== undefined ? opts.fallbackConfirmMs : FALLBACK_CONFIRM_MS;
  spawnFallbackFn = opts.spawnFallback || null;
  if (fallbackSession && fallbackSession.timer) clearTimeout(fallbackSession.timer);
  fallbackSession = null;
  fallbackGeneration++;
  fallbackFailedId = null;
  hour12Fn = opts.hour12 || function () { return false; };
  qtLocaleFn = opts.qtLocale || function () { return ''; };
  newsFeedsFn = opts.newsFeeds || null;
  nowPlayingModule = opts.nowPlaying || null;
  webosVersion = opts.webosVersion || null;
  saverRoots = opts.saverRoots || DEFAULT_ROOTS;
  catalogCache = null;
  injectKeyFn = opts.injectKey;
  keyBackVal = opts.KEY_BACK;
  if (opts.inputKey) inputKeyFn = opts.inputKey;
  watchKeysFn = opts.watchKeys || function () {};
  watchPointerFn = opts.watchPointer || function () {};
  idleTimerVal = null;
  idleTimerType = 'string';
  idleTimerUserFlag = false;
  idleTimerReadAt = 0;
  idleTimerUnsupported = false;
  lastPointerEnd = 0;
  mediaStateFn = opts.mediaState || function (cb) { cb(null); };
  homeVideoBackgroundFn = opts.homeVideoBackground || function () { return false; };
  radioFn = opts.radio || function () { return false; };
  directHold.release();
  directHold.init({ busSubscribe: opts.busSubscribe || null });
  launchedDirectly = false;
  launchGeneration++;
  closeCallbacks = [];
  stopFrontWatch();
  frontPollMs = opts.frontPollMs !== undefined ? opts.frontPollMs : FRONT_POLL_MS;
  launchSettleMs = opts.launchSettleMs !== undefined ? opts.launchSettleMs : LAUNCH_SETTLE_MS;
  randomConfigFile = (opts && opts.randomConfigFile) ? opts.randomConfigFile : RANDOM_CONFIG_FILE;
  wasInScreenSaver = false;
  lastSaverStep = '';
  saverStartedAt = 0;
  saverInputAt = 0;
  stagedPlaysVideo = false;
  watchingVideoSaver = false;
  if (opts.videoModeRetryMs !== undefined) videoModeRetryMs = opts.videoModeRetryMs;
  maxAppEntriesSearched = opts.maxAppEntriesSearched !== undefined ? opts.maxAppEntriesSearched : MAX_APP_ENTRIES_SEARCHED;
  videoModeHeld = null;
  videoModeGeneration++;

  // Not while the boot hook is still at work: with Glasshouse Home on, the
  // server starts before the hook has mounted the chosen screen saver, and
  // forgetting it then left LG's in use after the restart (#2614).
  bootHook.after(forgetUnused);
}

/*
 * If the screensaver is currently stock (no active bind-mount on SCREENSAVER_APP_DIR),
 * but an orphaned marker remains in SCREENSAVER_DIR, remove it so the boot hook does not
 * re-mount a stale screensaver on the next cold reboot. Never while the staged copy is
 * mounted: clearing it would empty the app, and an app's saver can read as gone only
 * because the staged copy is mounted over its folder too, by propagation (#1378).
 */
function forgetUnused() {
  if (stagedCopyMounted() || screensaverMode() !== 'stock') return;
  clearStagedScreensaver();
  rememberStockType();
}

function manifestType(json) {
  try { return JSON.parse(json).type || null; } catch (e) { return null; }
}

// Only valid while the stock app is showing, i.e. nothing is mounted over it.
function rememberStockType(json) {
  try {
    if (json === undefined) json = fs.readFileSync(path.join(SCREENSAVER_APP_DIR, 'appinfo.json'), 'utf8');
    var type = manifestType(json);
    if (type) fs.writeFileSync(STOCK_TYPE_FILE, type);
  } catch (e) {}
}

// True where LG's screen saver runs on another runner than ours (Flutter on
// webOS 10), so going to or from it restarts sam. Unknown until the stock
// manifest has been seen once.
function slowSwitch() {
  var t = readTrimmed(STOCK_TYPE_FILE);
  return !!t && t !== 'qml';
}

// Where the stock screen saver is not QML (Flutter on webOS 10 and 11), custom
// screen savers were followed by the picture muted, HDMI-CEC and ARC dead and
// sound on the TV speakers only, until a power cut (#366), when switching to
// one restarted sam. Since 0.98.1 the switch asks sam to reread the one app
// instead (ensureScreensaverRunner), which has held on a C5 (webOS 10.3.1), a
// C2 (webOS 10.3) and a G3 (webOS 11.2, with forceBlockSystemApp), so they are
// on there by default (#768). Later versions are untried and stay held back:
// the boot hook does not apply them and nothing here restarts sam. "allowExperimentalScreensavers": true in config.json turns them on
// anywhere; it does not let sam be restarted.
function heldBack() {
  return slowSwitch() && !onByDefault() && !allowedAnyway();
}

function onByDefault() {
  return slowSwitch() && (webos2() || /^1[01]\./.test(String(webosVersion || '')));
}

/*
 * webOS 2 (a 49UF850V on 2.2.3): LG's screen saver is a native program
 * ("native_builtin"), not Flutter, and sam can neither block and release one
 * app nor be nudged, so it is restarted to take a change of runner, also at
 * boot. It has taken that there without the trouble #366 saw on webOS 10, so
 * custom screen savers are on by default there too. Its Qt is 5.2: QtQuick
 * 2.2 at most, so newer imports are put down to that (oldQt).
 */
function webos2() {
  return parseInt(String(webosVersion || ''), 10) === 2;
}

// The Now playing card (lib/nowplaying), put into the staged screen saver while it is on.
var nowPlayingModule = null;
var NOW_PLAYING_DIR = path.join(__dirname, '..', 'assets', 'nowplaying');
var NOW_PLAYING_QML = 'GlasshouseNowPlaying.qml';

function nowPlayingUrl() {
  var port = (configObj && configObj.port) || 8080;
  // Without the token: the card is put into added savers too, and loopback is enough.
  return 'http://127.0.0.1:' + port + '/api/nowplaying';
}

/*
 * The card as the last child of a QML screen saver's root, above its own
 * layers and Glasshouse's brightness layer, with its component beside it.
 */
function withNowPlaying(qml, qmlDir) {
  var end = qml.lastIndexOf('}');
  if (end === -1) return qml;
  fs.writeFileSync(path.join(qmlDir, NOW_PLAYING_QML), oldQt(fs.readFileSync(path.join(NOW_PLAYING_DIR, NOW_PLAYING_QML), 'utf8')));
  return qml.slice(0, end) +
    '\n    // Glasshouse\'s Now playing card.\n' +
    '    GlasshouseNowPlaying { anchors.fill: parent; z: 1000001; feed: ' + JSON.stringify(nowPlayingUrl()) + ' }\n' +
    qml.slice(end);
}

function withNowPlayingWeb(html) {
  var at = html.lastIndexOf('</body>');
  var script = fs.readFileSync(path.join(NOW_PLAYING_DIR, 'nowplaying-web.js'), 'utf8')
    .replace(/__TVWEB_NOW_PLAYING__/g, function () { return nowPlayingUrl().replace(/'/g, '%27'); });
  var tag = '<script>\n' + script.replace(/<\//g, '<\\/') + '</script>\n';
  return at === -1 ? html + tag : html.slice(0, at) + tag + html.slice(at);
}

// On webOS 2 the saver is staged under this name, and main.qml is a wrapper
// that loads it and shows a plain clock where it fails to load.
var WRAPPED_SAVER_FILE = 'glasshouse-saver.qml';
var SAVER_FALLBACK_FILE = path.join(__dirname, '..', 'assets', 'screensaver-fallback-webos2.qml');

var NEWER_QTQUICK = /^([ \t]*import[ \t]+QtQuick)[ \t]+2\.(?:[3-9]|[1-9][0-9])\b/mg;

function oldQt(qml) {
  return webos2() ? String(qml).replace(NEWER_QTQUICK, '$1 2.2') : qml;
}

// Where custom screen savers are experimental: held back, or turned on anyway.
function experimental() {
  return slowSwitch() && !onByDefault();
}

function allowedAnyway() {
  // The old name, until migrateConfigFile() has renamed it.
  return !!(configObj && (configObj.allowExperimentalScreensavers === true || configObj.allowOnWebos10 === true));
}

// Held back but turned back on, so the dashboards can say so.
function heldOverridden() {
  return experimental() && allowedAnyway();
}

function switching() {
  if (switchingSince && Date.now() - switchingSince > SWITCH_TIMEOUT_MS) switchingSince = 0;
  return !!switchingSince;
}

// A percentage from one, or from "dim" and "bright" as they were stored and sent before.
function brightnessOf(v) {
  if (v === 'bright') return 100;
  var n = typeof v === 'number' ? v : (/^\d{1,3}$/.test(String(v)) ? parseInt(v, 10) : NaN);
  if (isNaN(n)) return TUNED_DIM;
  return Math.max(MIN_BRIGHTNESS, Math.min(100, Math.round(n)));
}

function screensaverBrightness() {
  return brightnessOf(readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_LEVEL_MARKER)));
}

// Dim or Bright, for what still reads one of the two: Bright only at 100%.
function screensaverLevel() {
  return screensaverBrightness() >= 100 ? 'bright' : 'dim';
}

// The level a saver taking one is drawn at, and the black layer over it.
function tunedLevel(brightness) { return brightness > TUNED_DIM ? 1 : 0; }
function layerOpacity(e, brightness) {
  var top = e.uses.indexOf('level') !== -1 && !tunedLevel(brightness) ? TUNED_DIM : 100;
  return Math.round((1 - brightness / top) * 1000) / 1000;
}

// The option in use from the screen saver's choices, or its default.
function screensaverChoice(e) {
  if (!e || !e.choices) return undefined;
  var stored = readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER));
  var picked = RENAMED[stored] ? RENAMED[stored].choice : readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_CHOICE_MARKER));
  return pickChoice(e, picked);
}
function pickChoice(e, id) {
  return e.choices.options.some(function (o) { return o.id === id; }) ? id : e.choices.def;
}

function stagedScreensaver() {
  var m = readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER));
  if (RENAMED[m]) m = RENAMED[m].mode;
  var e = m && m !== 'stock' ? saverById(m) : null;
  return e && !e.problem ? m : 'stock';
}

function screensaverMode() {
  var staged = stagedScreensaver();
  if (staged !== 'stock' && isRandomEnabled()) return 'random';
  return staged;
}

function defaultRandomPool() {
  return catalog().filter(function (e) {
    return e.id !== 'stock' && e.id !== 'random' && !e.problem && !saverMissingHa(e) && !saverMinEntitiesError(e) && (!heldBack() || e.builtin);
  }).map(function (e) {
    return e.id;
  });
}

function readRandomConfig() {
  try {
    var raw = fs.readFileSync(randomConfigFile, 'utf8');
    var data = JSON.parse(raw);
    if (data && typeof data === 'object') return data;
  } catch (e) {}
  return { enabled: false, pool: null };
}

function isRandomEnabled() {
  return !!readRandomConfig().enabled;
}

function getRandomPool() {
  var cfg = readRandomConfig();
  var allValid = defaultRandomPool();
  if (!Array.isArray(cfg.pool)) return allValid;
  var filtered = cfg.pool.filter(function (id) {
    return allValid.indexOf(id) !== -1;
  });
  return filtered.length > 0 ? filtered : allValid;
}

function saveRandomConfig(patch) {
  var cur = readRandomConfig();
  if (patch.enabled !== undefined) cur.enabled = !!patch.enabled;
  if (patch.pool !== undefined) {
    if (Array.isArray(patch.pool)) {
      var allValid = defaultRandomPool();
      cur.pool = patch.pool.filter(function (id) {
        return allValid.indexOf(id) !== -1;
      });
    } else {
      cur.pool = null;
    }
  }
  try {
    fs.writeFileSync(randomConfigFile, JSON.stringify(cur, null, 2));
  } catch (e) {
    console.error('screensaver: could not save random config: ' + e.message);
  }
}

function setRandomPool(pool) {
  if (!Array.isArray(pool)) return;
  var allValid = defaultRandomPool();
  var validPool = pool.filter(function (id) {
    return allValid.indexOf(id) !== -1;
  });
  saveRandomConfig({ pool: validPool });
  if (isRandomEnabled()) {
    var cur = stagedScreensaver();
    if (validPool.length > 0 && validPool.indexOf(cur) === -1) {
      advanceRandomSaver();
    }
  }
}

function pickNextRandomSaver(currentId) {
  var pool = getRandomPool();
  if (!pool || pool.length === 0) pool = defaultRandomPool();
  if (pool.length === 0) return null;
  var candidates = pool;
  if (pool.length > 1 && currentId) {
    candidates = pool.filter(function (id) { return id !== currentId; });
    if (candidates.length === 0) candidates = pool;
  }
  var pickedId = candidates[Math.floor(Math.random() * candidates.length)];
  return saverById(pickedId);
}

function advanceRandomSaver() {
  if (!isRandomEnabled()) return;
  var curStaged = stagedScreensaver();
  var nextSaver = pickNextRandomSaver(curStaged);
  if (!nextSaver || nextSaver.problem) return;
  // Runtime changes must go through switchTo(), which closes a saver that
  // might still be on screen before changing the system app manifest.
  if (stagedRunner() !== (nextSaver.runtime === 'web' ? 'web' : 'qml')) {
    return switchTo(nextSaver, 'random', screensaverBrightness(), screensaverChoice(nextSaver), function (r) {
      if (!r.ok) console.error('screensaver: could not switch random saver: ' + (r.error || 'unknown error'));
    });
  }
  try {
    stageScreensaverAppinfo(nextSaver);
    stageSaverFiles(nextSaver, screensaverBrightness(), screensaverChoice(nextSaver));
    fs.writeFileSync(path.join(SCREENSAVER_DIR, SCREENSAVER_MARKER), nextSaver.id);
    try { fs.writeFileSync(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER), nextSaver.id); } catch (errApp) {}
    console.log('screensaver: random mode queued "' + nextSaver.id + '" for next screen saver');
  } catch (e) {
    console.error('screensaver: could not stage random screen saver: ' + e.message);
  }
}

function stagedRunner() {
  try {
    return JSON.parse(fs.readFileSync(path.join(SCREENSAVER_APP_DIR, 'appinfo.json'), 'utf8')).type;
  } catch (e) {
    return null;
  }
}

/*
 * A G3 (webOS 10.3) ended a screen saver that tvpower started as soon as its
 * video began, "manual" mode or not: tvpower went from Screen Saver back to
 * Active 2.4 to 2.6 s after the start, at the moment the Video screen saver's
 * first clip reached the decoder, from Home and from the Homebrew Channel
 * alike. One launched directly, with tvpower left Active, plays on. So a
 * screen saver that plays video and ends this soon, with no key or pointer
 * since it started, is launched again that way. The remote's keys are watched
 * while it shows, to tell the two apart.
 */
var VIDEO_SAVER_CUT_MS = 6000;
var saverStartedAt = 0;
var saverInputAt = 0;
// Whether the screen saver showing is one of these, decided as it starts.
var watchingVideoSaver = false;
/*
 * Read from the files in place rather than kept from staging: at the
 * server's start the Video screen saver is staged before Home's playlist is
 * read, and is passed over then as having no videos.
 */
function stagedSaverPlaysVideo() {
  if (stagedPlaysVideo) return true;
  var m = readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER));
  var e = m && m !== 'stock' ? saverById(m) : null;
  return !!(e && e.runtime === 'web');
}
function videoSaverCut(now) {
  return watchingVideoSaver && !launchedDirectly && saverStartedAt > 0 &&
    now - saverStartedAt < VIDEO_SAVER_CUT_MS && saverInputAt < saverStartedAt;
}

function onPowerChange(rawState) {
  var raw = (rawState && typeof rawState === 'object') ? (rawState.raw || rawState.state || rawState) : rawState;
  var state = power.mapState(raw);
  var isSS = power.isScreenSaver(state);
  var changed = isSS !== wasInScreenSaver;
  var enteredSS = isSS && changed;
  wasInScreenSaver = isSS;
  if (previewSession && (isSS ? previewSession.shown : !state.screenOn)) {
    closePreview(function () {});
  }
  var now = Date.now();
  if (changed && !isSS) {
    // Closing a fallback overlay is not a video cut by screenmanager.
    var hadFallback = !!fallbackSession;
    closeFallback();
    fallbackFailedId = null;
    // Dismissing an idle saver for a preview must not restart its video or
    // pick a different saver for Random.
    var cut = !previewSession && !hadFallback && videoSaverCut(now);
    saverStartedAt = 0;
    if (watchingVideoSaver && !launchedDirectly) watchKeysFn(false);
    watchingVideoSaver = false;
    if (cut) {
      console.log('screensaver: the TV ended it as its video started, with no key pressed; launching it again directly');
      launchScreensaverApp(function () {});
    } else if (!previewSession && isRandomEnabled()) {
      advanceRandomSaver();
    }
  }
  if (enteredSS) {
    // tvpower now owns the same app. Closing it directly can strand LG
    // in Screen Saver Ready. Keep the current video fallback and random pick.
    if (launchedDirectly) {
      console.log('screensaver: tvpower took over the directly launched screen saver');
      setLaunched(false, true);
    }
    saverStartedAt = now;
    watchingVideoSaver = slowSwitch() && !launchedDirectly && stagedSaverPlaysVideo();
    if (watchingVideoSaver) watchKeysFn(true);
  }
  if (changed) watchPointerFn(isSS && stagedScreensaver() !== 'stock');
  // Cover a race where video/web/index.html polled before tvpower reported Screen Saver,
  // and handle video-playing app savers (such as WebOS Aerial) that do not poll Glasshouse.
  if (enteredSS && !previewSession && stagedSupportsVideoFallback() && resolveVideoFallback()) {
    videoBusyForSaver(function () {});
  }
}

// The pointer moved or clicked: one of these screen savers showing ends.
function pointerUsed() {
  saverInputAt = Date.now();
  if (!lunaFn) return;
  if (previewSession && previewSession.shown) return closePreview(function () {});
  if (launchedDirectly) return keyPressed();
  if (!wasInScreenSaver || (stagedScreensaver() === 'stock' && !fallbackSession)) return;
  endFromPowerState('the pointer');
}

function endFromPowerState(by) {
  var now = Date.now();
  if (now - lastPointerEnd < POINTER_END_GAP_MS) return;
  lastPointerEnd = now;
  closeFallback();
  console.log('screensaver: ' + by + ' ends the screen saver');
  lunaFn('com.webos.service.tvpower/power/turnOnScreen', {}, function () {});
}

/*
 * A volume key lib/homerelay took, which the TV never sees: its screen saver, LG's own
 * too, is ended here. Returns whether that was all the key did, as it is for the TV's own
 * (a C3 on webOS 11.2.0). With the screen off the TV ignores the key, so nothing is done then.
 */
function volumeKeyTaken() {
  if (!lunaFn || !wasInScreenSaver) return false;
  endFromPowerState('a volume key');
  return true;
}

function detectExternal() {
  var active = false;
  var hook = false;
  try {
    var info = fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n');
    for (var i = 0; i < info.length; i++) {
      var parts = info[i].split(' ');
      if (parts.length >= 5) {
        var root = parts[3];
        var target = parts[4];
        if (target.indexOf(SCREENSAVER_APP_DIR) === 0 && root.indexOf('/var/lib/tvweb/screensaver') === -1) {
          active = true;
          break;
        }
      }
    }
  } catch (e) {}
  if (!active) {
    try {
      var mounts = fs.readFileSync('/proc/mounts', 'utf8').split('\n');
      for (var m = 0; m < mounts.length; m++) {
        var mparts = mounts[m].split(' ');
        if (mparts.length >= 2 && mparts[1].indexOf(SCREENSAVER_APP_DIR) === 0) {
          if (mparts[0].indexOf('/var/lib/tvweb/screensaver') === -1 && mparts[1] !== SCREENSAVER_APP_DIR) {
            active = true;
            break;
          }
        }
      }
    } catch (e2) {}
  }
  try {
    var initFiles = fs.readdirSync('/var/lib/webosbrew/init.d');
    for (var j = 0; j < initFiles.length; j++) {
      if (/screensaver/i.test(initFiles[j])) {
        hook = true;
        break;
      }
    }
  } catch (e3) {}
  return { active: active, hook: hook };
}

function screensaverColorOptions() {
  return COLOR_PRESETS.map(function (c) { return { id: c.id, label: c.label, hex: c.bright }; });
}

function findColorPreset(id) {
  for (var i = 0; i < COLOR_PRESETS.length; i++) {
    if (COLOR_PRESETS[i].id === id) return COLOR_PRESETS[i];
  }
  return COLOR_PRESETS[0];
}

function readStoredColors() {
  try {
    if (fs.existsSync(SCREENSAVER_COLORS_FILE)) {
      return JSON.parse(fs.readFileSync(SCREENSAVER_COLORS_FILE, 'utf8')) || {};
    }
  } catch (e) {}
  return {};
}

function writeStoredColors(all) {
  try {
    writeJsonAtomic(SCREENSAVER_COLORS_FILE, all);
  } catch (e) {
    console.warn('screensaver: could not save color preference: ' + e.message);
  }
}

function screensaverColor(e) {
  if (!e || !e.uses || e.uses.indexOf('color') === -1) return undefined;
  var stored = readStoredColors();
  var raw = stored && stored[e.id];
  return findColorPreset(raw).id;
}

function setSaverColor(saverId, colorId, cb) {
  cb = cb || function () {};
  var saver = saverById(saverId);
  if (!saver) return cb({ ok: false, error: 'unknown screen saver: ' + saverId });
  if (!saver.uses || saver.uses.indexOf('color') === -1) {
    return cb({ ok: false, error: saverId + ' does not support color customization' });
  }
  var preset = null;
  for (var i = 0; i < COLOR_PRESETS.length; i++) {
    if (COLOR_PRESETS[i].id === colorId) { preset = COLOR_PRESETS[i]; break; }
  }
  if (!preset) return cb({ ok: false, error: 'unknown color: ' + colorId });
  var stored = readStoredColors();
  if (preset.id === DEFAULT_SAVER_COLOR) delete stored[saverId];
  else stored[saverId] = preset.id;
  writeStoredColors(stored);
  if (stagedScreensaver() === saverId) {
    restageScreensaver();
    restartScreensaverApp(function () {});
  }
  cb({ ok: true, color: preset.id });
}

// values: { key: value } for the option in use, null for the option's own value.
function setSaverSettings(saverId, values, cb) {
  var saver = saverById(saverId);
  if (!saver) return cb({ ok: false, error: 'unknown screen saver: ' + saverId });
  if (saver.problem || !saver.settings) return cb({ ok: false, error: saverId + ' has no settings' });
  var staged = stagedScreensaver() === saverId;
  var wrong = saversettings.save(saver, staged ? screensaverChoice(saver) : saver.choices.def, values);
  if (wrong) return cb({ ok: false, error: wrong });
  if (staged) {
    restageSaverSettings(saver);
    restartScreensaverApp(function () {});
  }
  cb({ ok: true });
}

/*
 * Only the main file holds the settings. The rest is left alone where it is
 * what was staged: a slider would otherwise write megabytes for each step, and
 * take the pictures from under a saver on screen that is loading one.
 */
function restageSaverSettings(saver) {
  try {
    if (!stagedFilesCurrent(saver)) return restageScreensaver();
    stageSaverQml(saver, path.join(SCREENSAVER_DIR, 'qml'), fs.readFileSync(path.join(saver.dir, saver.main), 'utf8'),
      screensaverBrightness(), screensaverChoice(saver), effectiveFromSpecs(effectiveSaverEntitySpecs(saver)),
      effectiveSaverEntityList(saver), null);
  } catch (e) {
    console.error('screensaver: could not put in the settings of ' + saver.id + ': ' + e.message);
  }
}

// By the change time, as an unpacked file keeps the date it was packed with.
function stagedFilesCurrent(saver) {
  if (saver.fromApp) return false;
  var qmlDir = path.join(SCREENSAVER_DIR, 'qml');
  try {
    return saverFiles(saver.dir).every(function (f) {
      if (f.rel === MANIFEST) return true;
      var staged = path.join(qmlDir, f.rel === saver.main ? 'main.qml' : f.rel);
      return fs.statSync(path.join(saver.dir, f.rel)).ctime.getTime() <= fs.statSync(staged).mtime.getTime();
    });
  } catch (e) { return false; }
}

/*
 * What __TVWEB_CHOICE__ would be now, for a saver on screen that asks again as
 * its settings change; null for one without settings. A preview on the TV of a
 * saver not in use shows its default option, as preview() does.
 */
function currentChoiceValue(id) {
  var e = saverById(id);
  if (!e || e.problem || !e.settings) return null;
  return saversettings.choiceValue(e, stagedScreensaver() === e.id ? screensaverChoice(e) : e.choices.def);
}

function screensaverList() {
  var cur = screensaverMode();
  var staged = isRandomEnabled() ? stagedScreensaver() : undefined;
  var out = [];
  var all = catalog();
  for (var i = 0; i < all.length; i++) {
    var e = all[i];
    var specs = e.entities ? effectiveSaverEntitySpecs(e) : null;
    var listItems = e.entityList ? effectiveSaverEntityList(e) : null;
    var needsHa = saverMissingHa(e);
    var hasColor = e.uses && e.uses.indexOf('color') !== -1;
    var prev = previewUrlForEntry(e);
    out.push({
      id: e.id,
      label: e.label,
      description: e.description,
      preview: prev,
      livePreview: canPreview(e),
      active: e.id === cur,
      available: e.id === 'stock' || (!heldBack() && !e.problem && !needsHa),
      needsHa: needsHa || undefined,
      builtin: e.builtin,
      author: e.author || undefined,
      license: e.license || undefined,
      version: e.version || undefined,
      panels: e.panels,
      // Why it cannot be picked, where something is wrong with its folder or HA API.
      note: e.problem || (needsHa ? NEEDS_HA_ERROR : undefined),
      // What one added on the TV does past the screen: the network, sound.
      cautions: e.cautions && e.cautions.length ? e.cautions : undefined,
      // The app it comes from, where it is an installed app's.
      fromApp: e.fromApp ? e.appTitle : undefined,
      // Options to pick from, and the one in use (or its default). groupLabel is
      // the heading in the page's language; group stays as saver.json has it.
      choices: e.choices ? e.choices.options.map(function (o) { return { id: o.id, label: o.label, group: o.group, groupLabel: o.group }; }) : undefined,
      choice: e.choices ? (e.id === cur ? screensaverChoice(e) : e.choices.def) : undefined,
      // What the dropdown is called, where the screen saver names it.
      choicesLabel: e.choices ? e.choices.label : undefined,
      // What its saver.json lets the owner set, with the values in use.
      settings: e.settings ? saversettings.describe(e, e.id === cur ? screensaverChoice(e) : e.choices.def) : undefined,
      previewPage: previewPage(e),
      // Optional value color selection for savers declaring "color" in uses.
      color: hasColor ? screensaverColor(e) : undefined,
      colors: hasColor ? screensaverColorOptions() : undefined,
      // The feeds a saver showing the news reads, shared with Home's strip.
      newsFeeds: e.uses && e.uses.indexOf('news') !== -1 ? (newsFeedsFn ? newsFeedsFn() : []) : undefined,
      // The Video saver's clock, weather and captions, kept with Home's playlist.
      videoStyle: e.id === 'video' ? homeWallpapers.videoSources().style : undefined,
      art: e.id === 'art' ? art.status() : undefined,
      // Home Assistant entities declared by the saver, with effective overrides.
      entities: e.entities ? Object.keys(e.entities).map(function (k) {
        var lbl = k.replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
        var spec = specs && specs[k];
        return {
          id: k,
          label: lbl,
          entity: spec ? spec.entity : e.entities[k],
          customLabel: spec ? spec.customLabel : '',
          def: e.entities[k]
        };
      }) : undefined,
      // Ordered list of Home Assistant entities configured for a cycling saver.
      entityList: e.entityList ? {
        min: e.entityList.min,
        max: e.entityList.max,
        items: (listItems || []).map(function (it) {
          return { entity: it.entity, label: it.customLabel };
        })
      } : undefined
    });
    if (e.id === 'stock') {
      out.push({
        id: 'random',
        label: msg('srv.saver.random', 'Random'),
        description: msg('srv.saver.random.desc', 'Picks a different screen saver each time the screen saver appears.'),
        preview: previewUrlForEntry(RANDOM),
        active: cur === 'random',
        available: !heldBack(),
        builtin: true
      });
    }
  }
  var res = {
    ok: true,
    current: cur,
    previewing: previewSession && previewSession.shown ? previewSession.saverId : null,
    staged: staged,
    random: {
      enabled: isRandomEnabled(),
      pool: getRandomPool()
    },
    level: screensaverLevel(), brightness: screensaverBrightness(),
    choice: screensaverChoice(saverById(cur === 'random' ? staged : cur)),
    haConfigured: haEntityModule ? haEntityModule.configured() : false,
    modes: out,
    writable: !!(configObj && configObj.allowControl),
    slowSwitch: slowSwitch(),
    // Always: held back, the tab offers the switch that turns custom screen
    // savers on, with its warning. A hidden tab read as broken (#630, #665).
    available: true,
    held: heldBack(),
    heldOverridden: heldOverridden(),
    switching: switching(),
    external: detectExternal(),
    // Poweroff after, in minutes (0 for off); it needs power actions allowed.
    powerOffMinutes: saverPowerOff.minutes(),
    allowPower: !!(configObj && configObj.allowPower),
    videoFallback: (function () { var fb = resolveVideoFallback(all); return fb ? fb.id : ''; })(),
    videoFallbackOptions: videoFallbackOptions(all),
    videoFallbackSupported: (function () {
      if (cur === 'stock') return externalSaverPlaysVideo();
      if (cur === 'random') return false;
      return saverSupportsVideoFallback(saverById(cur));
    })()
  };
  res.filter = function (fn) { return out.filter(fn); };
  res.map = function (fn) { return out.map(fn); };
  return res;
}

function readIdleTimer(cb) {
  if (!lunaFn || idleTimerUnsupported) return cb(null);
  if (idleTimerReadAt && Date.now() - idleTimerReadAt < IDLE_TIMER_TTL_MS) return cb(idleTimerVal);
  lunaFn('com.webos.service.settings/getSystemSettings', {
    category: 'option',
    keys: ['screenSaverTimer', 'checkChangedScreenSaverTimerByUser']
  }, function (r) {
    if (r && r.returnValue !== false && r.settings && r.settings.screenSaverTimer !== undefined) {
      var raw = r.settings.screenSaverTimer;
      var n = parseInt(String(raw), 10);
      idleTimerType = typeof raw === 'number' ? 'number' : 'string';
      idleTimerUserFlag = r.settings.checkChangedScreenSaverTimerByUser !== undefined;
      idleTimerVal = isFinite(n) && n > 0 ? n : null;
      idleTimerReadAt = Date.now();
      return cb(idleTimerVal);
    }
    if (r && (r.returnValue !== false || /no matched result|not exist|unknown method|does not exist/i.test(String(r.errorText || '')))) {
      idleTimerUnsupported = true;
      idleTimerVal = null;
      idleTimerReadAt = Date.now();
      return cb(null);
    }
    cb(idleTimerVal);
  });
}

function setIdleTimer(value, cb) {
  var s = String(value === undefined || value === null ? '' : value).trim();
  var n = /^\d+$/.test(s) ? parseInt(s, 10) : NaN;
  if (IDLE_TIMER_CHOICES.indexOf(n) === -1) {
    return cb({ ok: false, error: msg('srv.saver.idleTimer.bad', 'Start after takes 3, 10, 20 or 30 minutes') });
  }
  if (!lunaFn) return cb({ ok: false, error: 'no luna handler configured' });
  var formatted = idleTimerType === 'number' ? n : String(n);
  var settings = { screenSaverTimer: formatted };
  if (idleTimerUserFlag) settings.checkChangedScreenSaverTimerByUser = 'user';
  function finish(r) {
    if (r && r.returnValue !== false) {
      idleTimerVal = n;
      idleTimerUnsupported = false;
      idleTimerReadAt = Date.now();
      return cb({ ok: true, minutes: n });
    }
    cb({ ok: false, error: msg('srv.lgs.refused', 'The TV did not take the change.') });
  }
  lunaFn('com.webos.service.settings/setSystemSettings', { category: 'option', settings: settings }, function (r) {
    if (r && r.returnValue !== false) return finish(r);
    if (!idleTimerUserFlag) return finish(r);
    lunaFn('com.webos.service.settings/setSystemSettings', { category: 'option', settings: { screenSaverTimer: formatted } }, finish);
  });
}

function stageScreensaverAppinfo(e) {
  var stock = fs.readFileSync(path.join(SCREENSAVER_APP_DIR, 'appinfo.json'), 'utf8');
  // With a saver mounted, the app's manifest is the staged copy, not LG's,
  // whose type must not be overwritten with ours.
  if (!stagedCopyMounted()) rememberStockType(stock);
  var out = stock;
  try {
    var info = JSON.parse(stock);
    info.type = e && e.runtime === 'web' ? 'web' : 'qml';
    info.main = e && e.runtime === 'web' ? 'web/index.html' : 'qml/main.qml';
    out = JSON.stringify(info, null, 2);
  } catch (e) {
    console.error('screensaver: stock appinfo.json did not parse, staging it unchanged: ' + e.message);
  }
  fs.writeFileSync(path.join(SCREENSAVER_DIR, 'appinfo.json'), out);
}

// cb(samRestarted, notTaken): notTaken where sam still holds the other type.
// sam is not restarted for a screen saver, that restart being the step behind
// #366, so a switch it does not take is undone instead; webOS 2 aside (webos2).
function ensureScreensaverRunner(cb) {
  var staged;
  try {
    staged = JSON.parse(fs.readFileSync(
      path.join(SCREENSAVER_APP_DIR, 'appinfo.json'), 'utf8')).type;
  } catch (e) {
    return cb(false);
  }
  if (!lunaFn) return cb(false);
  lunaFn('com.webos.applicationManager/getAppInfo', { id: 'com.webos.app.screensaver' }, function (r) {
    var cached = r && r.appInfo && r.appInfo.type;
    // No answer means the bus is not up yet. Leave the service alone.
    if (!cached || cached === staged) return cb(false);
    console.log('screensaver: sam holds the app as "' + cached + '" and it is now "'
                + staged + '" - making sam read the manifest again');
    // A block and release of this one app first (webOS 10 and later), then
    // the nudge where the TV has one, then the restart (lib/samrescan, #366).
    // Neither of the first two stops a running screen saver, so cb(false) has
    // the caller restart the app.
    function samHasIt(done) {
      lunaFn('com.webos.applicationManager/getAppInfo', { id: 'com.webos.app.screensaver' }, function (a) {
        done(!!(a && a.appInfo && a.appInfo.type === staged));
      });
    }
    samrescan.rereadApp('com.webos.app.screensaver', samHasIt, function (reread) {
      if (reread) {
        console.log('screensaver: sam read the manifest again after a block and release, without a restart');
        return cb(false);
      }
      samrescan.refresh(samHasIt, function (nudged) {
        if (nudged) {
          console.log('screensaver: sam read the manifest again, without a restart');
          return cb(false);
        }
        if (webos2()) {
          return samrescan.restart(samHasIt, function (ok) {
            console.log(ok ? 'screensaver: sam restarted to read the manifest again (webOS 2)'
                           : 'screensaver: sam restarted but still holds the other type');
            cb(ok, !ok);
          });
        }
        console.log('screensaver: sam did not read the manifest again, and is not restarted (#366)');
        cb(false, true);
      });
    });
  });
}

// cb(notTaken), as ensureScreensaverRunner gives it.
function settleScreensaverApp(cb) {
  ensureScreensaverRunner(function (samRestarted, notTaken) {
    if (samRestarted || notTaken) return cb(!!notTaken);
    restartScreensaverApp(function () { cb(false); });
  });
}

// The saver's main file, filled in, as the staged folder's main.qml.
function stageSaverQml(e, qmlDir, mainSource, level, choice, effEnts, entityList, previewId, aliveUrl) {
  var qml = oldQt(fillSaverQml(e, mainSource, level, choice, effEnts, entityList));
  if (!previewId && nowPlayingModule && nowPlayingModule.active()) qml = withNowPlaying(qml, qmlDir);
  if (previewId) {
    // Fallback runs above com.webos.app.screensaver, which sits higher than
    // _WEBOS_WINDOW_TYPE_OVERLAY on webOS 11, so keep the screensaver layer.
    var wt = previewId === FALLBACK_APP_ID ? '_WEBOS_WINDOW_TYPE_SCREENSAVER' : '_WEBOS_WINDOW_TYPE_OVERLAY';
    qml = rewriteOverlayQml(qml, previewId, wt);
  }
  if (previewId === FALLBACK_APP_ID) {
    fs.writeFileSync(path.join(qmlDir, WRAPPED_SAVER_FILE), qml);
    fs.writeFileSync(path.join(qmlDir, 'main.qml'), buildFallbackWrapperQml(aliveUrl || ''));
  } else if (webos2() && !previewId) {
    fs.writeFileSync(path.join(qmlDir, WRAPPED_SAVER_FILE), qml);
    fs.writeFileSync(path.join(qmlDir, 'main.qml'), fs.readFileSync(SAVER_FALLBACK_FILE));
  } else fs.writeFileSync(path.join(qmlDir, 'main.qml'), qml);
}

// A saver's whole folder into the staged app's qml folder, its main file as
// main.qml, with what it asked for in uses filled in.
function stageSaverContent(e, dir, level, choice, effEnts, entityList, previewId, aliveUrl) {
  var qmlDir = path.join(dir, 'qml');
  removeTree(qmlDir);
  removeTree(path.join(dir, 'web'));
  var targetDir = e.runtime === 'web' ? dir : qmlDir;
  mkdirp(targetDir);
  // An app's screen saver loads the rest from its own folder.
  var files = e.fromApp ? [] : saverFiles(e.dir);
  var mainSource = fs.readFileSync(path.join(e.dir, e.main), 'utf8');
  for (var i = 0; i < files.length; i++) {
    var rel = files[i].rel;
    if (rel === MANIFEST || rel === e.main) continue;
    // A Web saver is staged at the app's root, beside its manifest and marker:
    // only its web folder goes there.
    if (e.runtime === 'web' && rel.indexOf('web/') !== 0) continue;
    mkdirp(path.dirname(path.join(targetDir, rel)));
    if (webos2() && /\.qml$/.test(rel)) fs.writeFileSync(path.join(targetDir, rel), oldQt(fs.readFileSync(path.join(e.dir, rel), 'utf8')));
    else fs.writeFileSync(path.join(targetDir, rel), fs.readFileSync(path.join(e.dir, rel)));
  }
  // The Video saver uses the same faces and playlist order as Home. Stage
  // them inside its Web app: webOS may refuse file:// loads from outside the
  // mounted app.
  if (e.id === 'video' && e.runtime === 'web') {
    mkdirp(path.join(dir, 'web'));
    fs.writeFileSync(path.join(dir, 'web', 'video-order.js'), fs.readFileSync(path.join(__dirname, '..', 'assets', 'video-order.js')));
    var fontNames = ['Outfit-Light.ttf', 'Outfit-Regular.ttf', 'Manrope-Regular.ttf', 'Manrope-SemiBold.ttf'];
    var sourceFonts = path.join(__dirname, '..', 'assets', 'fonts');
    var stagedFonts = path.join(dir, 'web', 'fonts');
    mkdirp(stagedFonts);
    for (var f = 0; f < fontNames.length; f++) {
      fs.writeFileSync(path.join(stagedFonts, fontNames[f]), fs.readFileSync(path.join(sourceFonts, fontNames[f])));
    }
  }
  if (e.runtime === 'web') {
    var webMain = path.join(dir, e.main);
    mkdirp(path.dirname(webMain));
    var page = fillSaverWeb(e, mainSource, level);
    if (!previewId && nowPlayingModule && nowPlayingModule.active()) page = withNowPlayingWeb(page);
    fs.writeFileSync(webMain, page);
    if (previewId) {
      fs.writeFileSync(path.join(dir, 'entry.js'), 'window.__glasshousePreviewSrc=' + JSON.stringify('preview/' + e.main) + ';\n');
    }
  }
  else {
    stageSaverQml(e, qmlDir, mainSource, level, choice, effEnts, entityList, previewId, aliveUrl);
  }
  return !previewId && (e.runtime === 'web' || saverPlaysVideo(e, mainSource, files));
}

function stageSaverFiles(e, level, choice) {
  if (e.choices) choice = pickChoice(e, choice);
  var specs = effectiveSaverEntitySpecs(e);
  var effEnts = effectiveFromSpecs(specs);
  var entityList = effectiveSaverEntityList(e);
  setVideoMode(stageSaverContent(e, SCREENSAVER_DIR, level, choice, effEnts, entityList, null));
  fs.writeFileSync(path.join(SCREENSAVER_DIR, SCREENSAVER_LEVEL_MARKER), String(level));
  stagedEntities = mergeActiveEntities(activeSaverEntities(effEnts), entityList);
  stagedEntityLabels = mergeActiveLabels(activeSaverLabels(specs), entityList);
  if (e.choices) fs.writeFileSync(path.join(SCREENSAVER_DIR, SCREENSAVER_CHOICE_MARKER), choice);
  else unlinkQuiet(path.join(SCREENSAVER_DIR, SCREENSAVER_CHOICE_MARKER));
}

function mergeActiveEntities(base, entityList) {
  var out = base;
  if (entityList && entityList.length) {
    if (!out) out = {};
    for (var i = 0; i < entityList.length; i++) {
      if (entityList[i].entity) out['list_' + i] = entityList[i].entity;
    }
  }
  return out;
}

function mergeActiveLabels(base, entityList) {
  var out = base;
  if (entityList && entityList.length) {
    for (var i = 0; i < entityList.length; i++) {
      if (entityList[i].entity && entityList[i].customLabel) {
        if (!out) out = {};
        out[entityList[i].entity] = entityList[i].customLabel;
      }
    }
  }
  return out;
}

function effectiveFromSpecs(specs) {
  if (!specs) return null;
  var out = {};
  for (var k in specs) {
    if (Object.prototype.hasOwnProperty.call(specs, k)) out[k] = specs[k].entity;
  }
  return out;
}

function activeSaverEntities(effEnts) {
  if (!effEnts) return null;
  var out = null;
  for (var k in effEnts) {
    if (Object.prototype.hasOwnProperty.call(effEnts, k) && effEnts[k]) {
      if (!out) out = {};
      out[k] = effEnts[k];
    }
  }
  return out;
}

function activeSaverLabels(specs) {
  if (!specs) return null;
  var out = null;
  for (var k in specs) {
    if (!Object.prototype.hasOwnProperty.call(specs, k)) continue;
    var s = specs[k];
    if (s.entity && s.customLabel) {
      if (!out) out = {};
      out[s.entity] = s.customLabel;
    }
  }
  return out;
}

/*
 * A QML screen saver with a black layer over it, as the last child of its
 * window: drawn above everything else in it, and over nothing outside it.
 */
function withLayer(qml, opacity) {
  var end = qml.lastIndexOf('}');
  if (!(opacity > 0) || end === -1) return qml;
  return qml.slice(0, end) +
    '\n    // Glasshouse\'s brightness: a black layer over the screen saver.\n' +
    '    Rectangle { anchors.fill: parent; color: "black"; opacity: ' + opacity + '; z: 1000000 }\n' +
    qml.slice(end);
}

function fillSaverWeb(e, html, level) {
  var port = (configObj && configObj.port) || 8080;
  // Only a built-in saver is given the token. An added one asks from the TV, which is enough.
  var token = e.builtin && configObj && configObj.token;
  var videos = JSON.stringify(homeWallpapers.videoSources()).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  var weather = 'http://127.0.0.1:' + port + '/api/home/weather' + (token ? '?k=' + encodeURIComponent(token) : '');
  var busy = 'http://127.0.0.1:' + port + '/api/screensaver/video-busy' + (token ? '?k=' + encodeURIComponent(token) : '');
  html = html.replace(/__TVWEB_VIDEOS__/g, function () { return videos; });
  html = html.replace(/__TVWEB_HOME_WEATHER__/g, function () { return weather; });
  html = html.replace(/__TVWEB_VIDEO_BUSY__/g, function () { return busy; });
  html = html.replace(/__TVWEB_LAYER_OPACITY__/g, String(layerOpacity(e, level)));
  // The saver has no page to translate it, so its messages go in the TV's menu language.
  var locale = qtLocaleFn();
  var text = JSON.stringify({
    noVideos: say.forLocale(msg('srv.saver.video.none', 'No videos are configured.'), locale),
    playFailed: say.forLocale(msg('srv.saver.video.playFailed', 'Video playback failed: {error}'), locale),
    loadFailed: say.forLocale(msg('srv.saver.video.loadFailed', 'The browser could not load this video (media error {code}).'), locale)
  }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  html = html.replace(/__TVWEB_TEXT__/g, function () { return text; });
  return html;
}

function fillSaverQml(e, qml, level, choice, effEnts, entityList) {
  var port = (configObj && configObj.port) || 8080;
  // Only a built-in saver is given the token. An added one asks from the TV, which is enough.
  var token = e.builtin && configObj && configObj.token;
  if (e.uses.indexOf('stats') !== -1) {
    qml = qml.replace(/__TVWEB_URL__/g,
      'http://127.0.0.1:' + port + '/api/stats' + (token ? '?k=' + encodeURIComponent(token) : ''));
  }
  if (e.uses.indexOf('audio') !== -1) {
    qml = qml.replace(/__TVWEB_AUDIO__/g,
      'http://127.0.0.1:' + port + '/api/audio/levels' + (token ? '?k=' + encodeURIComponent(token) : ''));
  }
  effEnts = effEnts || effectiveSaverEntities(e);
  // One address per declared entity.
  if (effEnts) {
    for (var name in effEnts) {
      if (!Object.prototype.hasOwnProperty.call(effEnts, name)) continue;
      var replacement = effEnts[name]
        ? 'http://127.0.0.1:' + port + '/api/entity/' + effEnts[name] + (token ? '?k=' + encodeURIComponent(token) : '')
        : '';
      qml = qml.replace(new RegExp('__TVWEB_HA_' + name + '__', 'g'), function () { return replacement; });
    }
  }
  if (e.uses.indexOf('ha-all') !== -1) {
    qml = qml.replace(/__TVWEB_HA_ALL__/g, function () {
      return 'http://127.0.0.1:' + port + '/api/homeassistant' +
        (token ? '?k=' + encodeURIComponent(token) : '');
    });
  }
  if (e.uses.indexOf('ha-list') !== -1) {
    entityList = entityList || effectiveSaverEntityList(e) || [];
    var payload = [];
    for (var li = 0; li < entityList.length; li++) {
      var item = entityList[li];
      payload.push({
        entity: item.entity,
        label: item.customLabel || '',
        url: 'http://127.0.0.1:' + port + '/api/entity/' + item.entity + (token ? '?k=' + encodeURIComponent(token) : '')
      });
    }
    var listJson = JSON.stringify(payload).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    qml = qml.replace(/__TVWEB_HA_LIST__/g, function () { return listJson; });
  }
  if (e.uses.indexOf('level') !== -1) qml = qml.replace(/__TVWEB_LEVEL__/g, String(tunedLevel(level)));
  // The headlines from the feeds on the Home tab.
  if (e.uses.indexOf('news') !== -1) {
    var newsUrl = 'http://127.0.0.1:' + port + '/api/news' + (token ? '?k=' + encodeURIComponent(token) : '');
    qml = qml.replace(/__TVWEB_NEWS__/g, function () { return newsUrl; });
  }
  // Art's next picture, asked for each time; the address carries the token.
  if (e.uses.indexOf('art') !== -1) {
    var artUrl = 'http://127.0.0.1:' + port + '/api/art/next' + (token ? '?k=' + encodeURIComponent(token) : '');
    qml = qml.replace(/__TVWEB_ART__/g, function () { return artUrl; });
  }
  if (e.uses.indexOf('videos') !== -1) {
    var videoJson = JSON.stringify(homeWallpapers.videoSources()).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    qml = qml.replace(/__TVWEB_VIDEOS__/g, function () { return videoJson; });
  }
  if (e.uses.indexOf('home-weather') !== -1) {
    var weatherUrl = 'http://127.0.0.1:' + port + '/api/home/weather' + (token ? '?k=' + encodeURIComponent(token) : '');
    qml = qml.replace(/__TVWEB_HOME_WEATHER__/g, function () { return weatherUrl; });
  }
  if (e.uses.indexOf('color') !== -1) {
    var preset = findColorPreset(screensaverColor(e));
    var hex = tunedLevel(level) ? preset.bright : preset.dim;
    qml = qml.replace(/__TVWEB_COLOR__/g, function () { return hex; });
  }
  if (e.choices) {
    var filled = saversettings.choiceValue(e, choice);
    qml = qml.replace(/__TVWEB_CHOICE__/g, function () { return filled; });
  }
  // Without the token, which an added saver is not given: loopback is enough.
  if (e.settings) {
    qml = qml.replace(/__TVWEB_CHOICE_URL__/g, 'http://127.0.0.1:' + port + '/api/screensaver/choice?saver=' + e.id);
  }
  // The hour cycle the clock screen savers draw: the TV's own (lib/clock).
  qml = qml.replace(/__TVWEB_CLOCK12__/g, hour12Fn() ? 'true' : 'false');
  // The TV's menu language, for dates: the saver app's own locale is en_US (lib/clock).
  qml = qml.replace(/__TVWEB_LOCALE__/g, qtLocaleFn());
  if (e.builtin) qml = fastscreen.saver(qml);
  if (!e.fromApp) qml = withLayer(qml, layerOpacity(e, level));
  return qml;
}

// choice: one of the saver's options, where it has them; its default otherwise.
function setScreensaver(mode, level, cb, choice) {
  if (RENAMED[mode]) {
    if (choice === undefined) choice = RENAMED[mode].choice;
    mode = RENAMED[mode].mode;
  }
  if (mode === 'random') {
    if (switching()) return cb({ ok: false, error: SWITCHING_ERROR });
    if (heldBack()) return cb({ ok: false, error: HELD_ERROR });
    level = brightnessOf(level);
    saveRandomConfig({ enabled: true });
    var staged = stagedScreensaver();
    var pool = getRandomPool();
    var nextSaver = (staged && staged !== 'stock' && pool.indexOf(staged) !== -1)
      ? saverById(staged)
      : pickNextRandomSaver();
    if (!nextSaver || nextSaver.problem) {
      nextSaver = pickNextRandomSaver() || saverById('starfield') || catalog()[1];
    }
    if (stagedScreensaver() !== 'stock' &&
        stagedRunner() !== (nextSaver.runtime === 'web' ? 'web' : 'qml')) {
      return switchTo(nextSaver, 'random', level, choice, cb);
    }
    if (stagedScreensaver() !== 'stock') {
      try {
        stageScreensaverAppinfo(nextSaver);
        stageSaverFiles(nextSaver, level, screensaverChoice(nextSaver));
        fs.writeFileSync(path.join(SCREENSAVER_DIR, SCREENSAVER_MARKER), nextSaver.id);
        try { fs.writeFileSync(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER), nextSaver.id); } catch (errApp) {}
      } catch (err) {
        return cb({ ok: false, error: msg('srv.saver.stageFailed', 'could not stage the screen saver: {error}', { error: err.message }) });
      }
      return cb({
        ok: true,
        current: 'random',
        staged: nextSaver.id,
        level: screensaverLevel(),
        brightness: screensaverBrightness(),
        switching: false
      });
    }
    return switchTo(nextSaver, 'random', level, choice, cb);
  }
  saveRandomConfig({ enabled: false });
  // Read again, so a saver just added on the TV can be picked.
  if (mode !== 'stock') scanSavers();
  if (RETIRED_BUILTINS.indexOf(mode) !== -1 && !saverById(mode) && saverById(USER_PREFIX + mode)) {
    mode = USER_PREFIX + mode;
  }
  var saver = mode === 'stock' ? STOCK : saverById(mode);
  if (!saver) return cb({ ok: false, error: 'unknown screen saver: ' + mode });
  if (saver.problem) return cb({ ok: false, error: saver.problem });
  if (saverMissingHa(saver) && mode !== screensaverMode()) return cb({ ok: false, error: NEEDS_HA_ERROR });
  if (switching()) return cb({ ok: false, error: SWITCHING_ERROR });
  if (mode !== 'stock' && heldBack()) return cb({ ok: false, error: HELD_ERROR });
  level = brightnessOf(level);
  switchTo(saver, mode, level, choice, cb);
}

/*
 * The switch itself, with nothing on screen while it happens. sam rereading
 * the app under a screen saver that is showing kills it, and asking tvpower
 * for one again straight after left tvpower at "Screen Saver Ready", refusing
 * every request until a reboot, or rebooted the TV (a C5, webOS 10.3.1). One
 * closed with Back first, and started again once the switch is done, does
 * neither.
 */
function switchTo(saver, mode, level, choice, cb) {
  switchingSince = Date.now();
  closeShowing(function (wasShowing, error) {
    if (error) {
      switchingSince = 0;
      return cb({ ok: false, error: error, current: screensaverMode(), level: screensaverLevel(), brightness: screensaverBrightness(), switching: false });
    }
    swapScreensaver(saver, mode, level, choice, function (r) {
      switchingSince = 0;
      r.switching = switching();
      cb(r);
      if (r.ok && wasShowing && mode !== 'stock') {
        clearTimeout(showAgainTimer);
        showAgainTimer = setTimeout(function () {
          showAgainTimer = null;
          if (previewSession) return;
          trigger(function (t) {
            if (!t.ok) console.log('screensaver: could not show the new one again: ' + (t.error || 'refused'));
          }, true);
        }, SHOW_AGAIN_MS);
      }
    });
  });
}

/*
 * cb(wasShowing) once no screen saver is on screen: one tvpower shows is
 * closed with Back, as the remote would, and one Glasshouse opened itself is
 * closed. cb(wasShowing, error) where it would not close.
 */
function closeShowing(cb) {
  closeFallback();
  if (!lunaFn) return cb(false);
  if (launchedDirectly) {
    return closeLaunched(function (r) {
      if (r && r.returnValue) return cb(true);
      screensaverRunning(function (running) {
        if (running !== false) return cb(true, msg('srv.saver.noClose', 'the TV would not close the screen saver: {error}', { error: (r && r.errorText) || 'no answer' }));
        setLaunched(false);
        cb(true);
      });
    });
  }
  lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
    if (!power.isScreenSaver(power.mapState(pw && pw.state))) return cb(false);
    if (!injectKeyFn || !keyBackVal) return cb(true, msg('srv.saver.noRemote', 'could not reach the remote input device'));
    injectKeyFn(keyBackVal, function (ok) {
      if (!ok) return cb(true, msg('srv.saver.noRemote', 'could not reach the remote input device'));
      var looks = 0;
      (function look() {
        setTimeout(function () {
          lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (now) {
            var closed = now && now.state && !power.isScreenSaver(power.mapState(now.state)) &&
              (!now.processing || now.processing === 'Screen On');
            if (closed) return cb(true);
            if (++looks < CLOSE_LOOKS) return look();
            cb(true, msg('srv.saver.notClosed', 'the screen saver on the TV did not close, so the switch was left undone'));
          });
        }, 500);
      })();
    });
  });
}

function swapScreensaver(saver, mode, level, choice, cb) {
  unmountScreensaver(function () {
    if (mode === 'stock') {
      clearStagedScreensaver();
      setVideoMode(false);
      return settleScreensaverApp(function (notTaken) {
        cb({ ok: !notTaken && screensaverMode() === 'stock', current: screensaverMode(), level: screensaverLevel(), brightness: screensaverBrightness(),
             switching: switching(), error: notTaken ? STOCK_LATER_ERROR : undefined });
      });
    }

    try {
      mkdirp(path.join(SCREENSAVER_DIR, 'qml'));
      stageScreensaverAppinfo(saver);
      stageSaverFiles(saver, level, choice);
      fs.writeFileSync(path.join(SCREENSAVER_DIR, SCREENSAVER_MARKER), saver.id);
    } catch (e) {
      return cb({ ok: false, error: msg('srv.saver.stageFailed', 'could not stage the screen saver: {error}', { error: e.message }) });
    }

    execFile('/bin/mount', ['--bind', SCREENSAVER_DIR, SCREENSAVER_APP_DIR], { timeout: 4000 }, function (err) {
      settleScreensaverApp(function (notTaken) {
        if (notTaken) {
          // sam still runs LG's: put LG's files back under it, so they agree.
          return unmountScreensaver(function () {
            clearStagedScreensaver();
            setVideoMode(false);
            cb({ ok: false, current: screensaverMode(), level: screensaverLevel(), brightness: screensaverBrightness(), switching: switching(), error: NOT_TAKEN_ERROR });
          });
        }
        var now = screensaverMode();
        cb({
          ok: !err && (now === mode || (mode === 'random' && now === 'random')),
          current: now,
          level: screensaverLevel(), brightness: screensaverBrightness(),
          error: (!err && (now === mode || (mode === 'random' && now === 'random'))) ? undefined : 'the mount did not take'
        });
      });
    });
  });
}

/*
 * An installed app's screen saver in use whose app has gone, or no longer has
 * it: LG's back, as the staged copy may need files that went with the app.
 * The same for the Video saver once Home's playlist is emptied, whose staged
 * page would go on playing the old one (in random mode, the next saver).
 */
function appSaverGone(playlistChanged) {
  var m = readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER));
  var e = m ? saverById(m) : null;
  // Only on a change saved from Home: at start, the playlist may not be read yet.
  var emptied = !!(playlistChanged && e && e.problem && e.uses.indexOf('videos') !== -1);
  if (emptied && isRandomEnabled()) return advanceRandomSaver();
  if (!emptied && (!m || m.indexOf(APP_PREFIX) !== 0 || e)) return;
  console.log('screensaver: "' + m + '" ' + (emptied ? 'has no videos' : 'is no longer installed') + '; putting LG\'s back');
  setScreensaver('stock', 'dim', function (r) {
    if (!r.ok) console.error('screensaver: could not put LG\'s back: ' + (r.error || 'unknown error'));
  });
}

// At start, when the clock's format changes, and after an app is removed.
// playlistChanged: Home's video playlist was just saved.
function restageScreensaver(playlistChanged) {
  migrateRetiredBuiltins();
  // Read again, as an app with a screen saver may have been removed.
  scanSavers();
  var mode = screensaverMode();
  if (mode === 'stock') { stagedEntities = null; stagedEntityLabels = null; return appSaverGone(playlistChanged === true); }
  var stagedId = stagedScreensaver();
  var saver = saverById(stagedId);
  if (!saver || saver.problem) {
    if (isRandomEnabled()) return advanceRandomSaver();
    return;
  }
  if (isRandomEnabled() && (saverMissingHa(saver) || saverMinEntitiesError(saver))) {
    return advanceRandomSaver();
  }
  // A webOS update may add a web-runtime saver while LG's app manager still
  // has the old QML runner cached. Do not remove its working QML files or
  // change the app manifest during startup: the saver could still be showing.
  // Re-selecting the saver goes through switchTo(), which closes it before
  // changing runners and staging the new files.
  try {
    var appInfo = JSON.parse(fs.readFileSync(path.join(SCREENSAVER_APP_DIR, 'appinfo.json'), 'utf8'));
    if ((appInfo.type === 'web') !== (saver.runtime === 'web')) {
      console.log('screensaver: "' + saver.id + '" needs to be re-selected to change its runner safely');
      return;
    }
  } catch (eInfo) {}
  try {
    var staged = saver.runtime === 'web'
      ? path.join(SCREENSAVER_DIR, saver.main)
      : path.join(SCREENSAVER_DIR, 'qml', webos2() ? WRAPPED_SAVER_FILE : 'main.qml');
    var before = fs.existsSync(staged) ? fs.readFileSync(staged, 'utf8') : '';
    stageSaverFiles(saver, screensaverBrightness(), screensaverChoice(saver));
    // An old id stored is written again as the one it now is.
    if (RENAMED[readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER))]) {
      fs.writeFileSync(path.join(SCREENSAVER_DIR, SCREENSAVER_MARKER), saver.id);
    }
    if (fs.readFileSync(staged, 'utf8') !== before) {
      console.log('screensaver: restaged "' + saver.id + '" from a newer copy');
    }
  } catch (e) {
    console.error('screensaver: could not restage ' + saver.id + ': ' + e.message);
  }
}

// One a switch leaves running is closed, so it opens from the new files next
// time. One on screen is left alone: switchTo closes it before a switch, and
// one tvpower started in the moment since is not ours to restart.
function restartScreensaverApp(cb) {
  if (!lunaFn) return cb();
  lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
    if (power.isScreenSaver(power.mapState(pw && pw.state))) return cb();
    lunaFn('com.webos.applicationManager/closeByAppId', { id: SCREENSAVER_APP_ID }, function () { cb(); });
  });
}

/*
 * cb(true) once sam knows the screen saver app, rereading its apps first if
 * it has lost it. A C2 (webOS 9.2.2) once answered getAppInfo for it with
 * "Invalid appId specified" while the app's files were in place, and the
 * screen saver then did not start, with no error, until a nudge brought it
 * back. cb(true) also where getAppInfo gave no answer at all, so a slow bus
 * does not stop a start that may well work.
 */
function ensureScreensaverKnown(cb) {
  var id = 'com.webos.app.screensaver';
  function known(done) {
    lunaFn('com.webos.applicationManager/getAppInfo', { id: id }, function (r) {
      done(!!(r && r.appInfo), r);
    });
  }
  known(function (ok, r) {
    if (ok || !r || r.returnValue !== false) return cb(true);
    console.log('screensaver: sam does not know the screen saver app (' + (r.errorText || 'no info') + ') - making it read its apps again');
    samrescan.refresh(known, function (nudged) {
      if (nudged) {
        console.log('screensaver: sam knows the screen saver app again');
        return cb(true);
      }
      samrescan.rereadApp(id, known, function (reread) {
        if (reread) console.log('screensaver: sam knows the screen saver app again, after a block and release');
        else console.log('screensaver: sam still does not know the screen saver app');
        cb(reread);
      });
    });
  });
}

function screensaverRunning(cb) {
  lunaFn('com.webos.applicationManager/running', {}, function (r) {
    if (!r || !r.running) return cb(null);
    for (var i = 0; i < r.running.length; i++) {
      if (r.running[i].id === SCREENSAVER_APP_ID) return cb(true);
    }
    cb(false);
  });
}

/*
 * sam answers a launch before it lists the app as running: on a G3 (webOS
 * 10.3) a look at its list 14 ms after the Video screen saver was launched
 * again directly did not have it, so it was taken as closed, and the remote
 * then no longer closed it (and the next start was asked of tvpower over it,
 * which left tvpower in "Screen Saver Ready" until a restart). For this long
 * after a launch, an answer that it is not running is not believed.
 */
var LAUNCH_SETTLE_MS = 5000;
var launchSettleMs = LAUNCH_SETTLE_MS;
var launchedAt = 0;

// The screen saver launched directly has closed: not running, and launched long enough ago to be listed.
function launchedGone(running) {
  return running === false && Date.now() - launchedAt >= launchSettleMs;
}

/*
 * Whether a screen saver started by launching its app is showing, as last
 * seen. Answers at once, for the stats, and checks sam behind it so it clears
 * a poll after the screen saver closes, whether by the remote or the dashboard.
 */
function launchedShowing() {
  if (launchedDirectly && lunaFn) {
    var generation = launchGeneration;
    screensaverRunning(function (running) {
      if (launchedGone(running) && generation === launchGeneration) setLaunched(false);
    });
  }
  return launchedDirectly;
}

/*
 * LG's screen saver answers a key by asking tvpower to turnOnScreen, and
 * leaves closing it to tvpower. Under one tvpower did not start, tvpower is
 * Active and refuses ("The current sub state must be 'screen off'"), so the
 * remote cannot close it (G3, webOS 9.2.2). The remote's keys are watched
 * while it shows, and any of them closes it.
 */
// Told when a screen saver launched directly opens or closes (lib/saverpoweroff).
var launchedListeners = [];
function onLaunchedChange(fn) { launchedListeners.push(fn); }

/*
 * Whether the screen saver launched directly is still running, asked of sam:
 * launchedShowing answers from what was last seen.
 */
function launchedRunning(cb) {
  if (!launchedDirectly || !lunaFn) return cb(false);
  screensaverRunning(function (running) { cb(running !== false); });
}

/*
 * The app in front, watched while a screen saver launched directly shows. A
 * G3 (webOS 10.3) put HDMI 2 in front as a PS5 woke it over HDMI-CEC, with
 * the screen saver still drawn over it and holding the video decoder: no key
 * was pressed, so nothing closed it, and the input showed only after the
 * screen saver closed. Any other app or input coming to the front closes it.
 * sam's front stays what was there before (Home) while it shows.
 */
var FRONT_POLL_MS = 1000;
var frontPollMs = FRONT_POLL_MS;
var frontTimer = null;
var frontUnder = null;

function stopFrontWatch() {
  if (frontTimer) clearTimeout(frontTimer);
  frontTimer = null;
  frontUnder = null;
}

function holdDuplicateStart() {
  directHold.hold(DIRECT_HOLD_MS);
  checkHoldAt = Date.now() + DIRECT_HOLD_MS / 2;
}

function startFrontWatch() {
  stopFrontWatch();
  var generation = launchGeneration;
  // The first look, at once, is what is under it.
  (function look(delay) {
    frontTimer = setTimeout(function () {
      if (!launchedDirectly || generation !== launchGeneration || !lunaFn) return;
      lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
        if (!launchedDirectly || generation !== launchGeneration) return;
        var id = fg && fg.returnValue !== false && fg.appId;
        if (id && id !== SCREENSAVER_APP_ID) {
          if (frontUnder === null) frontUnder = id;
          else if (id !== frontUnder) {
            console.log('screensaver: ' + inputKeyFn(id) + ' came to the front; closing the screen saver');
            frontUnder = null;
            return closeLaunched(function () {});
          }
        }
        if (Date.now() >= checkHoldAt) {
          checkHoldAt = Date.now() + DIRECT_HOLD_MS / 2;
          screensaverRunning(function (running) {
            if (!launchedDirectly || generation !== launchGeneration) return;
            if (running) holdDuplicateStart();
            else if (running === false) setLaunched(false);
          });
        }
        if (generation === launchGeneration) look(frontPollMs);
      });
    }, delay);
    // Not what keeps the server, or a test, running.
    if (frontTimer.unref) frontTimer.unref();
  })(0);
}

function setLaunched(on, handedToTv) {
  var was = launchedDirectly;
  if (on) {
    try { fs.writeFileSync(LAUNCHED_MARKER, '1\n', 'utf8'); }
    catch (e) { console.error('screensaver: could not record the launched screen saver: ' + e.message); }
  } else {
    unlinkQuiet(LAUNCHED_MARKER);
    if (!handedToTv) {
      closeFallback();
      fallbackFailedId = null;
      if (was && !previewSession && isRandomEnabled()) advanceRandomSaver();
    }
  }
  if (launchedDirectly === on) return;
  launchedDirectly = on;
  if (on) launchedAt = Date.now();
  launchGeneration++;
  watchKeysFn(on || !!(previewSession && previewSession.shown));
  if (on) {
    // On a C1 the idle request can stall before LG reports Screen Saver
    // when the same app is already showing after a manual start.
    holdDuplicateStart();
    startFrontWatch();
  } else {
    directHold.release();
    stopFrontWatch();
  }
  for (var i = 0; i < launchedListeners.length; i++) launchedListeners[i](on);
}

function closeLaunched(cb) {
  closeCallbacks.push(cb);
  if (closeCallbacks.length > 1) return;
  var generation = launchGeneration;
  lunaFn('com.webos.applicationManager/closeByAppId', { id: SCREENSAVER_APP_ID }, function (r) {
    if (!r || !r.returnValue) console.log('screensaver: direct close ' + (r ? 'refused' : 'unanswered'));
    if (r && r.returnValue && generation === launchGeneration) setLaunched(false);
    var callbacks = closeCallbacks;
    closeCallbacks = [];
    for (var i = 0; i < callbacks.length; i++) callbacks[i](r);
  });
}

function keyPressed(code) {
  saverInputAt = Date.now();
  if (code === BTN_LEFT && !launchedDirectly) return pointerUsed();
  if (previewSession && previewSession.shown) return closePreview(function () {});
  if (fallbackSession) {
    closeFallback();
    if (!launchedDirectly) {
      if (lunaFn) lunaFn('com.webos.service.tvpower/power/turnOnScreen', {}, function () {});
      return;
    }
  }
  if (!launchedDirectly || !lunaFn) return;
  console.log('screensaver: a remote key closes the screen saver');
  closeLaunched(function () {});
}

// At start: one an earlier run launched may still be showing, which only
// this server can close.
function adoptLaunched() {
  if (!lunaFn || !fs.existsSync(LAUNCHED_MARKER)) return;
  var generation = launchGeneration;
  lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
    if (!pw || pw.returnValue === false || generation !== launchGeneration) return;
    if (power.isScreenSaver(power.mapState(pw.state))) return setLaunched(false);
    screensaverRunning(function (running) {
      if (running !== null && generation === launchGeneration) setLaunched(running);
    });
  });
}

/*
 * Whether an app holds the video decoder, as a screen saver that plays video
 * starts (#1599). Kodi paused keeps its video, and LG's screen saver comes
 * over a paused video: the Video screen saver's own video then took the TV's
 * one decoder, failed, and left Kodi unable to resume. A pipeline holding a
 * video decoder (VDEC) is one an app has: the TV's own inputs, HDMI and Live
 * TV (type "tv"), are left out, as the TV takes those back as it likes, and
 * Glasshouse Home lets its video go before the TV's screen saver can come.
 * cb({ ok, busy, apps }): busy null where the TV would not say.
 */
function videoBusy(cb) {
  if (!lunaFn) return cb({ ok: true, busy: null, apps: [] });
  lunaFn('com.webos.media/getActivePipelines', {}, function (r) {
    var list = Array.isArray(r) ? r : (r && Array.isArray(r.pipelines) ? r.pipelines : null);
    if (!list) return cb({ ok: true, busy: null, apps: [] });
    var apps = [];
    var busy = list.some(function (p) {
      if (!p || p.type === 'tv' || !Array.isArray(p.resource)) return false;
      var holds = p.resource.some(function (x) { return x && /^VDEC/.test(String(x.resource || '')); });
      if (holds) apps.push(String(p.currentAppId || p.appId || p.type || ''));
      return holds;
    });
    cb({ ok: true, busy: busy, apps: apps });
  });
}

function rewriteOverlayQml(qml, appId, windowType) {
  return qml.replace(/(['"])com\.webos\.app\.screensaver\1/g, JSON.stringify(appId))
    .replace(/(['"])_WEBOS_WINDOW_TYPE_SCREENSAVER\1/g, JSON.stringify(windowType || '_WEBOS_WINDOW_TYPE_OVERLAY'));
}

function qmlRunnerEnv() {
  /** @type {NodeJS.ProcessEnv} */
  var env = {};
  for (var k in process.env) env[k] = process.env[k];
  env.XDG_RUNTIME_DIR = env.XDG_RUNTIME_DIR || '/tmp/xdg';
  env.QT_QPA_PLATFORM = 'wayland';
  env.QT_WAYLAND_SHELL_INTEGRATION = 'webos';
  env.QT_WAYLAND_HARDWARE_INTEGRATION = 'wayland-egl';
  env.QT_WAYLAND_DISABLE_WINDOWDECORATION = '1';
  env.WEBOS_GL_DISABLE_THREADED_RENDERING = '1';
  env.QML2_IMPORT_PATH = env.QML2_IMPORT_PATH || '/usr/lib/qt5/qml';
  return env;
}

function readVideoFallbackId() {
  try {
    if (!fs.existsSync(videoFallbackFile)) return '';
    var raw = JSON.parse(fs.readFileSync(videoFallbackFile, 'utf8'));
    return raw && typeof raw.id === 'string' ? raw.id.trim() : '';
  } catch (e) {
    return '';
  }
}

function writeVideoFallbackId(id) {
  if (!id) {
    unlinkQuiet(videoFallbackFile);
    return;
  }
  writeJsonAtomic(videoFallbackFile, { id: id });
}

var WEB_VIDEO_TAG = /<video[\s>]/i;
var WEB_VIDEO_CREATE = /createElement\s*\(\s*['"]video['"]\s*\)/i;

function stripHtmlComments(src) {
  return String(src).replace(/<!--[\s\S]*?-->/g, '');
}

function fallbackAliveUrl(token) {
  if (configObj && configObj.web && configObj.web.enabled === false) return '';
  var port = (configObj && configObj.port) || 8080;
  return 'http://127.0.0.1:' + port + '/api/screensaver/fallback-alive?id=' + encodeURIComponent(token);
}

function fallbackAlive(id) {
  var wanted = typeof id === 'string' ? id : '';
  var active = !!(wanted && fallbackSession && !fallbackSession.closing && fallbackSession.token === wanted);
  return { ok: true, active: active };
}

function buildFallbackWrapperQml(aliveUrl) {
  return [
    'import QtQuick 2.0',
    'import Eos.Window 0.1',
    '',
    'WebOSWindow {',
    '    id: guard',
    '    width: 1',
    '    height: 1',
    '    visible: false',
    '    color: "transparent"',
    '    appId: ' + JSON.stringify(FALLBACK_APP_ID),
    '    windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"',
    '',
    '    property var saver: null',
    '    property var component: null',
    '    property string aliveUrl: ' + JSON.stringify(aliveUrl),
    '    property int misses: 0',
    '    property var activeXhr: null',
    '',
    '    Timer {',
    '        id: quitTimer',
    '        interval: 0',
    '        repeat: false',
    '        onTriggered: Qt.quit()',
    '    }',
    '',
    '    function quitNow() {',
    '        Qt.quit();',
    '        quitTimer.start();',
    '    }',
    '',
    '    function finishLoad() {',
    '        if (!component || component.status === Component.Loading) return;',
    '        if (component.status === Component.Ready) saver = component.createObject(null);',
    '        if (!saver) quitNow();',
    '    }',
    '',
    '    function recordMiss() {',
    '        misses++;',
    '        if (misses >= 4) quitNow();',
    '    }',
    '',
    '    Timer {',
    '        id: reqTimeout',
    '        interval: 3000',
    '        repeat: false',
    '        onTriggered: {',
    '            if (!guard.activeXhr) return;',
    '            var stale = guard.activeXhr;',
    '            guard.activeXhr = null;',
    '            try { stale.abort(); } catch (e) {}',
    '            guard.recordMiss();',
    '        }',
    '    }',
    '',
    '    Timer {',
    '        interval: 10000',
    '        repeat: true',
    '        running: guard.aliveUrl.length > 0',
    '        onTriggered: {',
    '            if (guard.activeXhr) return;',
    '            var x = new XMLHttpRequest();',
    '            guard.activeXhr = x;',
    '            x.onreadystatechange = function () {',
    '                if (x.readyState !== XMLHttpRequest.DONE || guard.activeXhr !== x) return;',
    '                reqTimeout.stop();',
    '                guard.activeXhr = null;',
    '                if (x.status === 200) {',
    '                    var d = null;',
    '                    try { d = JSON.parse(x.responseText); } catch (e) {}',
    '                    if (d && d.active === false) guard.quitNow();',
    '                    else if (d && d.active === true) guard.misses = 0;',
    '                    else guard.recordMiss();',
    '                } else {',
    '                    guard.recordMiss();',
    '                }',
    '            };',
    '            try {',
    '                x.open("GET", guard.aliveUrl, true);',
    '                reqTimeout.restart();',
    '                x.send();',
    '            } catch (e) {',
    '                reqTimeout.stop();',
    '                guard.activeXhr = null;',
    '                guard.recordMiss();',
    '            }',
    '        }',
    '    }',
    '',
    '    Component.onCompleted: {',
    '        component = Qt.createComponent(' + JSON.stringify(WRAPPED_SAVER_FILE) + ');',
    '        if (component.status === Component.Loading) component.statusChanged.connect(finishLoad);',
    '        else finishLoad();',
    '    }',
    '}',
    ''
  ].join('\n');
}

function saverEntryPlaysVideo(e, fallbackOnErr) {
  if (!e) return false;
  if (e.runtime === 'web') {
    if (e.uses && (e.uses.indexOf('videos') !== -1 || e.uses.indexOf('video-busy') !== -1)) return true;
    try {
      var webFiles = saverFiles(e.dir);
      for (var w = 0; w < webFiles.length; w++) {
        var rel = webFiles[w].rel;
        if (rel !== e.main && rel.indexOf('web/') !== 0) continue;
        if (!/\.(html?|js)$/i.test(rel)) continue;
        var wsrc = fs.readFileSync(path.join(e.dir, rel), 'utf8');
        if (/\.html?$/i.test(rel)) wsrc = stripHtmlComments(wsrc);
        else wsrc = wsrc.replace(/\/\*[\s\S]*?\*\//g, '');
        if (WEB_VIDEO_TAG.test(wsrc) || WEB_VIDEO_CREATE.test(wsrc)) return true;
      }
      return false;
    } catch (werr) {
      return fallbackOnErr !== false;
    }
  }
  try {
    var mainSource = fs.readFileSync(path.join(e.dir, e.main), 'utf8');
    var files = e.fromApp ? [] : saverFiles(e.dir);
    return saverPlaysVideo(e, mainSource, files);
  } catch (err) {
    return fallbackOnErr !== false;
  }
}

function saverSupportsVideoFallback(e) {
  if (!e || !e.id || e.id === 'stock' || e.id === 'random') return false;
  if (e.runtime === 'web' && e.uses && e.uses.indexOf('video-busy') !== -1) return true;
  return saverEntryPlaysVideo(e, false);
}

function externalSaverPlaysVideo() {
  if (!detectExternal().active) return false;
  var paths = [
    path.join(SCREENSAVER_APP_DIR, 'qml', 'main.qml'),
    path.join(SCREENSAVER_APP_DIR, 'assets', 'screensaver-main.qml'),
    path.join(SCREENSAVER_APP_DIR, 'web', 'index.html')
  ];
  for (var i = 0; i < paths.length; i++) {
    try {
      var src = fs.readFileSync(paths[i], 'utf8').slice(0, 65536);
      var cleaned = /\.html?$/i.test(paths[i]) ? stripHtmlComments(src) : src;
      if (VIDEO_IMPORT.test(src) || src.indexOf('web-screensaver.html') !== -1 ||
          src.indexOf('__TVWEB_VIDEO_BUSY__') !== -1 || src.indexOf('/api/screensaver/video-busy') !== -1 ||
          WEB_VIDEO_TAG.test(cleaned) || WEB_VIDEO_CREATE.test(cleaned)) {
        return true;
      }
    } catch (e) {}
  }
  return false;
}

function isVideoFallbackEligible(e) {
  if (!e || !e.id) return false;
  if (e.id === 'stock' || e.id === 'random' || e.id === 'video' || e.id === 'clock') return false;
  if ((e.runtime || 'qml') !== 'qml') return false;
  if (heldBack() || e.problem || saverMissingHa(e) || saverMinEntitiesError(e)) return false;
  return !saverEntryPlaysVideo(e, true);
}

function videoFallbackOptions(list) {
  var all = list || catalog();
  var out = [];
  for (var i = 0; i < all.length; i++) {
    if (isVideoFallbackEligible(all[i])) out.push({ id: all[i].id, label: all[i].label });
  }
  return out;
}

function resolveVideoFallback(list) {
  var raw = readVideoFallbackId();
  if (!raw || raw === 'clock') return null;
  var e = null;
  if (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === raw) { e = list[i]; break; }
    }
  } else {
    e = saverById(raw);
  }
  return isVideoFallbackEligible(e) ? e : null;
}

function stagedSupportsVideoFallback() {
  var m = readTrimmed(path.join(SCREENSAVER_APP_DIR, SCREENSAVER_MARKER));
  if (!m || m === 'stock') return externalSaverPlaysVideo();
  return saverSupportsVideoFallback(saverById(m));
}

function writeFallbackPid(pid) {
  if (typeof pid !== 'number' || !(pid > 1)) return;
  try { fs.writeFileSync(fallbackPidFile, String(pid) + '\n', 'utf8'); } catch (e) {}
}

function clearOldFallback() {
  if (fallbackSession) return;
  var raw = readTrimmed(fallbackPidFile);
  if (/^\d+$/.test(raw)) {
    var pid = parseInt(raw, 10);
    if (pid > 1) {
      try {
        var cmdline = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8');
        if (cmdline.indexOf('qml-runner') !== -1 && cmdline.indexOf(fallbackDir) !== -1) {
          process.kill(pid, 'SIGTERM');
        }
      } catch (e) {}
    }
  }
  unlinkQuiet(fallbackPidFile);
  if (!fallbackSession) removeTree(fallbackDir);
}

function restoreSaverWatches() {
  watchKeysFn(launchedDirectly || watchingVideoSaver || !!(previewSession && previewSession.shown));
  watchPointerFn((wasInScreenSaver && stagedScreensaver() !== 'stock') || !!(previewSession && previewSession.shown));
}

function flushConfirmWaiters(session, ok) {
  if (session.confirmTimer) {
    clearTimeout(session.confirmTimer);
    session.confirmTimer = null;
  }
  var waiters = session.confirmWaiters || [];
  session.confirmWaiters = [];
  for (var i = 0; i < waiters.length; i++) waiters[i](!!ok);
}

function closeFallback() {
  fallbackGeneration++;
  var session = fallbackSession;
  if (!session) return;
  fallbackSession = null;
  session.closing = true;
  if (session.timer) clearTimeout(session.timer);
  flushConfirmWaiters(session, false);
  unlinkQuiet(fallbackPidFile);
  if (session.child && typeof session.child.kill === 'function') {
    try { session.child.kill('SIGTERM'); } catch (e) {}
  }
  removeTree(session.content);
  restoreSaverWatches();
}

function scheduleFallbackPoll(session) {
  if (session.timer) clearTimeout(session.timer);
  session.timer = setTimeout(function () {
    session.timer = null;
    if (fallbackSession !== session || session.closing) return;
    if (!wasInScreenSaver && !launchedDirectly) return closeFallback();
    videoBusy(function (r) {
      if (fallbackSession !== session || session.closing) return;
      if (r && r.busy === false) {
        fallbackFailedId = null;
        return closeFallback();
      }
      scheduleFallbackPoll(session);
    });
  }, videoFallbackPollMs);
  if (session.timer.unref) session.timer.unref();
}

function startFallback(entry) {
  if (fallbackSession && !fallbackSession.closing && fallbackSession.saverId === entry.id) return fallbackSession;
  if (fallbackSession) closeFallback();
  try {
    var specs = effectiveSaverEntitySpecs(entry);
    var entities = effectiveFromSpecs(specs);
    var list = effectiveSaverEntityList(entry);
    // Do not read SCREENSAVER_CHOICE_MARKER: it belongs to the staged saver, not the fallback.
    var choice = entry.choices ? entry.choices.def : undefined;
    if (fs.existsSync(fallbackDir) && !fs.lstatSync(fallbackDir).isDirectory()) {
      throw new Error('unexpected fallback path');
    }
    var token = crypto.randomBytes(12).toString('hex');
    var aliveUrl = fallbackAliveUrl(token);
    stageSaverContent(entry, fallbackDir, screensaverBrightness(), choice, entities, list, FALLBACK_APP_ID, aliveUrl);
    var mainQml = path.join(fallbackDir, 'qml', 'main.qml');
    var env = qmlRunnerEnv();
    var proc;
    if (spawnFallbackFn) {
      proc = spawnFallbackFn(mainQml, env);
    } else {
      if (!qmlRunnerBin || !fs.existsSync(qmlRunnerBin) || !fs.existsSync(mainQml)) {
        fallbackFailedId = entry.id;
        removeTree(fallbackDir);
        return null;
      }
      var run = require('./children').withoutInherited(qmlRunnerBin, ['--main', mainQml]);
      proc = spawn(run.cmd, run.args, { stdio: 'ignore', env: env });
    }
    if (!proc) {
      fallbackFailedId = entry.id;
      removeTree(fallbackDir);
      return null;
    }
    var session = fallbackSession = {
      saverId: entry.id,
      token: token,
      child: proc,
      pid: proc.pid,
      timer: null,
      confirmTimer: null,
      confirmWaiters: [],
      closing: false,
      content: fallbackDir,
      entities: mergeActiveEntities(activeSaverEntities(entities), list),
      labels: mergeActiveLabels(activeSaverLabels(specs), list)
    };
    writeFallbackPid(proc.pid);
    if (fallbackConfirmMs > 0) {
      session.confirmTimer = setTimeout(function () {
        session.confirmTimer = null;
        flushConfirmWaiters(session, fallbackSession === session && !session.closing);
      }, fallbackConfirmMs);
      if (session.confirmTimer.unref) session.confirmTimer.unref();
    }
    if (typeof proc.on === 'function') {
      var onGone = function () {
        if (fallbackSession === session && !session.closing) {
          console.log('screensaver: fallback "' + session.saverId + '" exited unexpectedly; reverting to Video clock');
          fallbackFailedId = session.saverId;
          if (session.timer) clearTimeout(session.timer);
          unlinkQuiet(fallbackPidFile);
          removeTree(session.content);
          fallbackSession = null;
          restoreSaverWatches();
          flushConfirmWaiters(session, false);
        }
      };
      proc.on('error', onGone);
      proc.on('exit', onGone);
    }
    watchKeysFn(true);
    watchPointerFn(true);
    scheduleFallbackPoll(session);
    return session;
  } catch (e) {
    console.error('screensaver: could not start fallback "' + entry.id + '": ' + e.message);
    fallbackFailedId = entry.id;
    removeTree(fallbackDir);
    return null;
  }
}

/*
 * Check videoBusy for a running web saver that declared "video-busy": when
 * busy is true and a non-video QML fallback is configured, run it in an
 * overlay window without touching sam or the bind-mount. When busy is false,
 * close any active fallback before answering so Video never overlaps it.
 */
function videoBusyForSaver(cb) {
  var gen = fallbackGeneration;
  videoBusy(function (r) {
    var apps = (r && r.apps) || [];
    var busy = r ? r.busy : null;
    if (busy === false) {
      if (gen !== fallbackGeneration) {
        return cb({ ok: true, busy: false, apps: apps, fallback: !!(fallbackSession && !fallbackSession.closing) });
      }
      fallbackFailedId = null;
      if (fallbackSession) closeFallback();
      return cb({ ok: true, busy: false, apps: apps, fallback: false });
    }
    if (busy === null) {
      return cb({ ok: true, busy: null, apps: apps, fallback: !!(fallbackSession && !fallbackSession.closing) });
    }
    if (gen !== fallbackGeneration || previewSession || !stagedSupportsVideoFallback() || (!wasInScreenSaver && !launchedDirectly)) {
      return cb({ ok: true, busy: true, apps: apps, fallback: !!(fallbackSession && !fallbackSession.closing) });
    }
    if (fallbackSession && !fallbackSession.closing) {
      if (fallbackSession.confirmTimer) {
        return fallbackSession.confirmWaiters.push(function (ok) {
          cb({ ok: true, busy: true, apps: apps, fallback: !!ok });
        });
      }
      return cb({ ok: true, busy: true, apps: apps, fallback: true });
    }
    var entry = resolveVideoFallback();
    if (!entry || entry.id === fallbackFailedId) return cb({ ok: true, busy: true, apps: apps, fallback: false });
    var session = startFallback(entry);
    if (!session) return cb({ ok: true, busy: true, apps: apps, fallback: false });
    if (session.confirmTimer && fallbackSession === session && !session.closing) {
      return session.confirmWaiters.push(function (ok) {
        cb({ ok: true, busy: true, apps: apps, fallback: !!ok });
      });
    }
    cb({ ok: true, busy: true, apps: apps, fallback: !!(fallbackSession === session && !session.closing) });
  });
}

function setVideoFallback(id, cb) {
  cb = cb || function () {};
  if (typeof id !== 'string') return cb({ ok: false, error: 'video fallback must be a string' });
  var next = id.trim();
  if (next === 'clock') next = '';
  if (next !== '') {
    scanSavers();
    var entry = saverById(next);
    if (!entry) return cb({ ok: false, error: 'unknown screen saver: ' + next });
    if (entry.id === 'stock' || entry.id === 'random' || entry.id === 'video') {
      return cb({ ok: false, error: 'that screen saver cannot be used as the Video fallback' });
    }
    if ((entry.runtime || 'qml') !== 'qml') {
      return cb({ ok: false, error: 'only QML screen savers can be used as the Video fallback' });
    }
    if (heldBack()) return cb({ ok: false, error: HELD_ERROR });
    if (entry.problem) return cb({ ok: false, error: entry.problem });
    if (saverMissingHa(entry)) return cb({ ok: false, error: NEEDS_HA_ERROR });
    var minErr = saverMinEntitiesError(entry);
    if (minErr) return cb({ ok: false, error: minErr });
    if (saverEntryPlaysVideo(entry)) {
      return cb({ ok: false, error: 'a screen saver that plays video cannot be used as the Video fallback' });
    }
  }
  try {
    writeVideoFallbackId(next);
  } catch (e) {
    return cb({ ok: false, error: 'could not save Video fallback: ' + e.message });
  }
  closeFallback();
  fallbackFailedId = null;
  if ((wasInScreenSaver || launchedDirectly) && !previewSession && stagedSupportsVideoFallback()) {
    videoBusyForSaver(function () {});
  }
  var resolved = resolveVideoFallback();
  cb({ ok: true, videoFallback: resolved ? resolved.id : '' });
}

function launchScreensaverApp(cb) {
  // tvpower's refusal also protects playback. An unavailable media service
  // is not evidence that nothing is playing, including on older firmware.
  mediaStateFn(function (media) {
    var homeVideo = homeVideoBackgroundFn();
    if (!media && !homeVideo) return cb(false, msg('srv.saver.unknownPlayback', 'the TV could not check whether anything is playing'));
    if (media && media.state === 'playing' && media.fullScreen && !homeVideo && !radioFn()) {
      return cb(false, msg('srv.saver.playing', 'the TV does not start a screen saver while something is playing'));
    }
    // The request and media checks can take seconds. Do not cover an input
    // or undo Screen Off if the source or power changed in the meantime.
    lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
      var currentPower = power.mapState(pw && pw.state);
      if (power.isScreenSaver(currentPower)) return cb(true);
      if (!pw || pw.returnValue === false || !currentPower.screenOn ||
          (pw.processing && pw.processing !== 'Screen On')) return cb(false);
      lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
        var fgId = fg && fg.returnValue !== false && fg.appId ? inputKeyFn(fg.appId) : '';
        if (!fgId || names.isHdmiKey(fgId) || fgId === 'livetv') return cb(false);
        console.log('screensaver: launching the screen saver app after a refused request');
        lunaFn('com.webos.applicationManager/launch', { id: SCREENSAVER_APP_ID }, function (r) {
          var ok = !!(r && r.returnValue);
          if (ok) {
            if (!wasInScreenSaver) setLaunched(true);
            if (!previewSession && stagedSupportsVideoFallback() && resolveVideoFallback()) {
              videoBusyForSaver(function () {});
            }
          }
          cb(ok);
        });
      });
    });
  }, true);
}

/*
 * cb(true) where the screen saver tvpower agreed to start was then refused.
 * On a G3 (webOS 9.2.2) turnOnScreenSaver returned true, tvpower showed
 * "Request Screen Saver" and then "Screen On" 30 ms later, and went back to
 * Active with nothing started, from Home and from an app alike: one of the
 * services registered to answer screen saver requests said no, and none of
 * them logs why. Launching the app itself still brought the screen saver up.
 * cb(false) once it is showing, or while tvpower is still working on it after
 * the last look, so a slow start is not given a second one.
 */
function refusedAfterRequest(cb) {
  var looks = 0;
  (function look() {
    setTimeout(function () {
      lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
        if (!pw || power.isScreenSaver(power.mapState(pw.state))) return cb(false);
        var settled = power.mapState(pw.state).screenOn &&
          (!pw.processing || pw.processing === 'Screen On');
        if (settled) return cb(true);
        if (++looks < 6) return look();
        cb(false);
      });
    }, 500);
  })();
}

// A refused request can pass through several steps without changing the
// power state. Limit the trace to the manual start and direct fallback.
function saverStep(pw) {
  if (!pw || pw.returnValue === false) return 'no reply';
  if (power.isScreenSaver(power.mapState(pw.state))) return 'Screen Saver';
  if (pw.processing === 'Screen Saver Ready' || pw.processing === 'Request Screen Saver' ||
      pw.processing === 'Screen On') return pw.processing;
  if (pw.processing) return 'other transition';
  return pw.state === 'Active' ? 'Active' : 'other state';
}

function powerReply(pw) {
  if (!starting && !launchedDirectly) return;
  var step = saverStep(pw);
  if (step === lastSaverStep) return;
  lastSaverStep = step;
  console.log('screensaver: tvpower ' + step + (launchedDirectly ? ' during direct launch' : ' during start'));
}

// tvpower at "Screen Saver Ready" with no screen saver showing: where it stays,
// it refuses every request until the TV restarts.
function readyLingers(pw) {
  return !!(pw && pw.processing === 'Screen Saver Ready' && !power.isScreenSaver(power.mapState(pw.state)));
}

/*
 * Starts the screen saver, or closes the one showing. With startOnly, one
 * showing is left alone: a switch shows its new one a few seconds later, and
 * a start pressed in between was closed by it, or closed it.
 */
function trigger(cb, startOnly) {
  if (!lunaFn) return cb({ ok: false, error: 'luna bus not available' });
  // Asking tvpower for a screen saver while sam is down can park it at
  // "Screen Saver Ready" until a reboot.
  if (switching()) return cb({ ok: false, error: SWITCHING_ERROR });
  if (previewSession) return closePreview(cb);
  // Asked for now, so not again when the switch's own start is due.
  clearTimeout(showAgainTimer);
  showAgainTimer = null;
  if (starting && Date.now() - startingSince < STARTING_MS) return starting.push(cb);
  lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (first) {
    lastSaverStep = saverStep(first);
    console.log('screensaver: ' + (startOnly ? 'start' : 'toggle') + ', tvpower ' + lastSaverStep +
                ', direct=' + launchedDirectly);
    if (!readyLingers(first)) return withPower(first);
    // tvpower passes through it for a moment on the way to a screen saver.
    setTimeout(function () {
      lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (again) {
        console.log('screensaver: tvpower after ready check: ' + saverStep(again) +
                    ', direct=' + launchedDirectly);
        if (readyLingers(again)) return cb({ ok: false, error: STUCK_ERROR });
        withPower(again);
      });
    }, STUCK_CHECK_MS);
  });

  function withPower(pw) {
    var isSS = power.isScreenSaver(power.mapState(pw && pw.state));
    if (isSS) {
      if (startOnly) return cb({ ok: true });
      closeFallback();
      if (!injectKeyFn || !keyBackVal) {
        return cb({ ok: false, error: 'key injection not available' });
      }
      return injectKeyFn(keyBackVal, function (ok) {
        cb(ok ? { ok: true } : { ok: false, error: msg('srv.saver.noRemote', 'could not reach the remote input device') });
      });
    }
    if (launchedDirectly) {
      return screensaverRunning(function (running) {
        // Closed already: start one. No answer is not closed.
        if (launchedGone(running)) {
          setLaunched(false);
          return trigger(cb, startOnly);
        }
        if (startOnly) return cb({ ok: true });
        closeFallback();
        closeLaunched(function (r) {
          cb(r && r.returnValue ? { ok: true } : {
            ok: false,
            error: msg('srv.saver.noClose', 'the TV would not close the screen saver: {error}', { error: (r && r.errorText) || 'no answer' })
          });
        });
      });
    }

    var activeSaver = saverById(stagedScreensaver());
    var minErr = saverMinEntitiesError(activeSaver);
    if (minErr) return cb({ ok: false, error: minErr });
    if (saverMissingHa(activeSaver)) return cb({ ok: false, error: NEEDS_HA_ERROR });

    // Another start may have come in while tvpower answered this one.
    if (starting && Date.now() - startingSince < STARTING_MS) return starting.push(cb);
    var waiting = starting = [cb];
    startingSince = Date.now();
    start(function (r) {
      if (starting === waiting) starting = null;
      waiting.forEach(function (fn) { fn(r); });
    });
  }

  function start(cb) {
    lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
      var fgId = (fg && fg.appId) ? inputKeyFn(fg.appId) : '';
      if (names.isHdmiKey(fgId) || fgId === 'livetv') {
        return cb({ ok: false, error: msg('srv.saver.onlyInApps', 'the screen saver is only available from an app, not from {source}', { source: fgId }) });
      }
      ensureScreensaverKnown(function (known) {
        if (!known) return cb({ ok: false, error: LOST_ERROR });
        // Where panel care holds the screen saver back, the app in front is
        // handed to it without the hold first (lib/idlesaver.js).
        idlesaver.lift(function () {
          lunaFn('com.webos.service.tvpower/power/turnOnScreenSaver', {}, function (r) {
            if (r && r.returnValue) {
              return refusedAfterRequest(function (refused) {
                if (!refused) return cb({ ok: true });
                console.log('screensaver: tvpower accepted the request but returned to Screen On');
                idlesaver.restore();
                launchScreensaverApp(function (ok, error) {
                  cb(ok ? { ok: true } : {
                    ok: false,
                    error: error || (fgId ? msg('srv.saver.refusedFrom', 'the TV would not start a screen saver from {source}', { source: fgId })
                      : msg('srv.saver.refusedHere', 'the TV would not start a screen saver from this source'))
                  });
                });
              });
            }
            idlesaver.restore();
            console.log('screensaver: tvpower start ' + (!r ? 'unanswered' :
              /busy/i.test(r.errorText || '') ? 'busy' :
              r.errorText === 'Invalid State change Request' ? 'invalid state' : 'refused'));
            if (r && (r.errorText === 'Invalid State change Request' ||
                      (r.errorText && r.errorText.indexOf('screenSaverEnabled') !== -1))) {
              return launchScreensaverApp(function (launched, error) {
                if (launched) return cb({ ok: true });
                cb({
                  ok: false,
                  error: error || msg('srv.saver.refused', 'the TV would not start a screen saver here: {error}', { error: r.errorText })
                });
              });
            }
            cb({
              ok: false,
              error: (r && r.errorText)
                ? msg('srv.saver.refused', 'the TV would not start a screen saver here: {error}', { error: r.errorText })
                : fgId ? msg('srv.saver.refusedFrom', 'the TV would not start a screen saver from {source}', { source: fgId })
                : msg('srv.saver.refusedHere', 'the TV would not start a screen saver from this source')
            });
          });
        });
      });
    });
  }
}

function previewAppDir(id) {
  return path.join(previewAppRoot, id);
}

function previewContentDir(id) {
  return path.join(previewAppDir(id), 'preview');
}

function canPreview(e) {
  return !!(installPreviewAppFn && !heldBack() && e && !e.problem && !e.fromApp &&
    (e.runtime === 'qml' || e.runtime === 'web') && !saverMissingHa(e));
}

function preview(saverId, cb) {
  var saver = saverById(saverId);
  if (!lunaFn || !canPreview(saver)) {
    return cb({ ok: false, error: msg('srv.saver.previewUnavailable', 'This screen saver cannot be previewed on the TV.') });
  }
  var entityError = saverMinEntitiesError(saver);
  if (entityError) return cb({ ok: false, error: entityError });
  if (previewSession || previewCleanupPending || switching()) {
    return cb({ ok: false, error: msg('srv.saver.previewBusy', 'Close the current preview or wait for the TV to finish switching screen savers.') });
  }
  var appId = PREVIEW_APPS[saver.runtime];
  var session = previewSession = { appId: appId, saverId: saver.id, shown: false, cancelled: false,
    closing: false, timer: null, child: null, entities: null, labels: null, content: null };

  function fail(error) {
    if (session.content) removeTree(session.content);
    previewSession = null;
    cb({ ok: false, error: error });
  }
  function checkScreen(allowSaver, done) {
    lunaFn('com.webos.service.tvpower/power/getPowerState', {}, function (pw) {
      if (session.cancelled) return fail(msg('srv.saver.previewCancelled', 'The preview was cancelled.'));
      var state = power.mapState(pw && pw.state);
      var isSS = power.isScreenSaver(state);
      var showing = isSS || launchedDirectly;
      if (!pw || !pw.returnValue || (!state.screenOn && !isSS) ||
          (showing && !allowSaver) || (!showing && pw.processing && pw.processing !== 'Screen On')) {
        return fail(msg('srv.saver.previewScreenOff', 'Turn on the TV and dismiss the screen saver to preview another one.'));
      }
      done();
    });
  }
  function show() {
    checkScreen(true, function () {
      try {
        var specs = effectiveSaverEntitySpecs(saver);
        var entities = effectiveFromSpecs(specs);
        var list = effectiveSaverEntityList(saver);
        var choice = saver.id === stagedScreensaver() ? screensaverChoice(saver) : saver.choices && saver.choices.def;
        var dir = previewContentDir(appId);
        if (fs.existsSync(dir) && !fs.lstatSync(dir).isDirectory()) throw new Error('unexpected preview path');
        session.content = dir;
        stageSaverContent(saver, dir, screensaverBrightness(), choice, entities, list, appId);
        session.entities = mergeActiveEntities(activeSaverEntities(entities), list);
        session.labels = mergeActiveLabels(activeSaverLabels(specs), list);
      } catch (e) {
        console.error('screensaver: could not stage preview: ' + e.message);
        return fail(msg('srv.saver.previewStageFailed', 'Could not prepare the screen saver preview.'));
      }
      closeShowing(function (wasShowing, error) {
        if (error) return fail(error);
        checkScreen(false, launch);
      });
    });
  }
  function markShown() {
    session.shown = true;
    watchKeysFn(true);
    watchPointerFn(true);
    session.timer = setTimeout(function () { closePreview(function () {}); }, PREVIEW_MS);
    if (session.timer.unref) session.timer.unref();
    if (session.cancelled) {
      return closePreview(function () { cb({ ok: true, previewing: null }); });
    }
    cb({ ok: true, previewing: saver.id });
  }
  function launchQmlDirect() {
    var mainQml = path.join(previewAppDir(appId), 'main.qml');
    if (saver.runtime !== 'qml' || !qmlRunnerBin || !fs.existsSync(qmlRunnerBin) || !fs.existsSync(mainQml)) {
      return fail(msg('srv.saver.previewLaunchFailed', 'The TV could not open the screen saver preview.'));
    }
    var env = qmlRunnerEnv();
    var proc;
    try {
      var run = require('./children').withoutInherited(qmlRunnerBin, ['--main', mainQml]);
      proc = spawn(run.cmd, run.args, { stdio: 'ignore', env: env });
    } catch (e) {
      return fail(msg('srv.saver.previewLaunchFailed', 'The TV could not open the screen saver preview.'));
    }
    session.child = proc;
    proc.on('error', function () {
      if (previewSession === session) closePreview(function () {});
    });
    proc.on('exit', function () {
      if (previewSession === session && !session.closing) {
        clearTimeout(session.timer);
        removeTree(session.content);
        previewSession = null;
        restoreSaverWatches();
      }
    });
    markShown();
  }
  function launch() {
    lunaFn('com.webos.applicationManager/launch', { id: appId }, function (r) {
      if (!r || !r.returnValue) return launchQmlDirect();
      markShown();
    });
  }
  checkScreen(true, function () {
    if (fs.existsSync(path.join(previewAppDir(appId), 'appinfo.json'))) return show();
    installPreviewAppFn(saver.runtime, function (r) {
      if (r && r.ok && fs.existsSync(path.join(previewAppDir(appId), 'appinfo.json'))) return show();
      fail(msg('srv.saver.previewInstallFailed', 'The TV could not install the screen saver preview app.'));
    });
  });
}

function closePreview(cb) {
  var session = previewSession;
  if (!session) return cb({ ok: true, previewing: null });
  if (!session.shown) {
    session.cancelled = true;
    return cb({ ok: true, previewing: null });
  }
  if (session.closing) return cb({ ok: true, previewing: session.saverId });
  session.closing = true;
  clearTimeout(session.timer);
  if (session.child) {
    try { session.child.kill('SIGTERM'); } catch (e) {}
    return closed();
  }
  lunaFn('com.webos.applicationManager/closeByAppId', { id: session.appId }, function (r) {
    if (r && r.returnValue) return closed();
    // A Back press or the runner's timer may have already ended it.
    lunaFn('com.webos.applicationManager/running', {}, function (running) {
      if (running && isArray(running.running) && !running.running.some(function (app) { return app.id === session.appId; })) {
        return closed();
      }
      session.closing = false;
      session.timer = setTimeout(function () { closePreview(function () {}); }, 2000);
      if (session.timer.unref) session.timer.unref();
      cb({ ok: false, error: msg('srv.saver.previewCloseFailed', 'The TV could not close the preview yet.') });
    });
  });

  function closed() {
    removeTree(session.content);
    previewSession = null;
    restoreSaverWatches();
    cb({ ok: true, previewing: null });
  }
}

// The preview apps close themselves if the server is stopped. A restart also
// clears the staged payload as soon as it can reach the app manager again.
function clearOldPreviews() {
  clearOldFallback();
  if (!lunaFn || previewSession) return;
  Object.keys(PREVIEW_APPS).forEach(function (runtime) {
    var id = PREVIEW_APPS[runtime];
    var dir = previewContentDir(id);
    try { if (!fs.lstatSync(dir).isDirectory()) return; } catch (e) { return; }
    previewCleanupPending++;
    lunaFn('com.webos.applicationManager/closeByAppId', { id: id }, function () {
      removeTree(dir);
      previewCleanupPending--;
    });
  });
}

// The screen saver on TV declares which entities /api/entity may serve.
function screensaverEntities() {
  if (previewSession && previewSession.shown) return previewSession.entities;
  if (fallbackSession && !fallbackSession.closing) return fallbackSession.entities;
  return stagedEntities;
}

// Optional custom label set for an active screen saver entity.
function screensaverEntityLabel(entityId) {
  var labels = (previewSession && previewSession.shown) ? previewSession.labels
    : (fallbackSession && !fallbackSession.closing) ? fallbackSession.labels
    : stagedEntityLabels;
  return (labels && labels[entityId]) || '';
}

module.exports = {
  videoBusy: videoBusy,
  videoBusyForSaver: videoBusyForSaver,
  fallbackAlive: fallbackAlive,
  closeFallback: closeFallback,
  setVideoFallback: setVideoFallback,
  isVideoFallbackEligible: isVideoFallbackEligible,
  videoFallbackOptions: videoFallbackOptions,
  resolveVideoFallback: resolveVideoFallback,
  SCREENSAVER_APP_DIR: SCREENSAVER_APP_DIR,
  SCREENSAVER_DIR: SCREENSAVER_DIR,
  USER_SAVERS_DIR: USER_SAVERS_DIR,
  catalog: catalog,
  invalidateCatalog: invalidateCatalog,
  validateFolder: validateFolder,
  migrateRetiredBuiltins: migrateRetiredBuiltins,
  init: init,
  clearStagedScreensaver: clearStagedScreensaver,
  stagedCopyMounted: stagedCopyMounted,
  unmountScreensaver: unmountScreensaver,
  screensaverLevel: screensaverLevel,
  tunedLevel: tunedLevel,
  screensaverBrightness: screensaverBrightness,
  screensaverMode: screensaverMode,
  screensaverList: screensaverList,
  previewFile: previewFile,
  previewPageFile: previewPageFile,
  currentChoiceValue: currentChoiceValue,
  preview: preview,
  closePreview: closePreview,
  clearOldPreviews: clearOldPreviews,
  switching: switching,
  detectExternal: detectExternal,
  heldBack: heldBack,
  heldOverridden: heldOverridden,
  experimental: experimental,
  onByDefault: onByDefault,
  slowSwitch: slowSwitch,
  allowedAnyway: allowedAnyway,
  setScreensaver: setScreensaver,
  setSaverEntities: setSaverEntities,
  setSaverColor: setSaverColor,
  setSaverSettings: setSaverSettings,
  screensaverColor: function () {
    var mode = screensaverMode();
    if (mode === 'random') mode = stagedScreensaver();
    return screensaverColor(saverById(mode));
  },
  screensaverChoice: function () {
    var mode = screensaverMode();
    if (mode === 'random') mode = stagedScreensaver();
    return screensaverChoice(saverById(mode));
  },
  RENAMED: RENAMED,
  RETIRED_BUILTINS: RETIRED_BUILTINS,
  RANDOM: RANDOM,
  isRandomEnabled: isRandomEnabled,
  getRandomPool: getRandomPool,
  setRandomPool: setRandomPool,
  saveRandomConfig: saveRandomConfig,
  defaultRandomPool: defaultRandomPool,
  pickNextRandomSaver: pickNextRandomSaver,
  advanceRandomSaver: advanceRandomSaver,
  powerReply: powerReply,
  onPowerChange: onPowerChange,
  stagedScreensaver: stagedScreensaver,
  restageScreensaver: restageScreensaver,
  screensaverEntities: screensaverEntities,
  screensaverEntityLabel: screensaverEntityLabel,
  directActive: function () { return launchedDirectly; },
  launchedShowing: launchedShowing,
  launchedRunning: launchedRunning,
  onLaunchedChange: onLaunchedChange,
  keyPressed: keyPressed,
  pointerUsed: pointerUsed,
  volumeKeyTaken: volumeKeyTaken,
  adoptLaunched: adoptLaunched,
  IDLE_TIMER_CHOICES: IDLE_TIMER_CHOICES,
  readIdleTimer: readIdleTimer,
  setIdleTimer: setIdleTimer,
  trigger: trigger
};
