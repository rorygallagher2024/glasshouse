/*
 * lib/levelbar.js - what the level bar of a Brightness key shows, and where it gets it
 *
 * A Brightness key (lib/remotekeys.js) opens the input bar's app
 * (assets/inputbar-app) with the level it has set, and the app's page asks the
 * server for the panel's level every 120 ms while the key is held. This module
 * answers those asks and holds what the bar's two styles need.
 *
 * The level: each luna call is a fork and exec of luna-send, so the answer
 * comes from a subscription to the settings service's backlight, one
 * long-lived luna-send started by the first ask and stopped idleMs after the
 * last. Until the subscription has answered, or after it has closed, the ask
 * is made of the settings service itself.
 *
 * The style, 'lg' (a vertical bar at the right edge, laid out like the TV's
 * own volume bar), 'horizontal' (a pill low on the screen), 'vertical' (the same
 * pill upright at the right edge) or 'none' (no bar: the keys change the
 * brightness and show nothing), is read through the function remotekeys.js
 * gives, at most every STYLE_CACHE_MS.
 *
 * It also gives the part of the key filter that opens the bar, which the
 * filter's own source (remotekeys.js's filterSource) places in itself. On
 * webOS 10 and below the filter runs inside the compositor, so every style is
 * drawn there as a QML item beside LG's own volume bar (COMPOSITOR_BAR_QML),
 * made once and then only shown and hidden as LG's is: no app is launched for a
 * press. The bar's app is the fallback where the item cannot be made.
 *
 * The same item can take the place of LG's own volume bar for the TV's own
 * volume (VOLUME_STYLES): 'dial', a ring at the right edge, 'slim', a thin
 * bar low on the screen, or 'glass', a glass pill at the top. It follows LG's audio service in the compositor, and
 * shows only while LG's bar would show a level: LG keeps its mute and "not
 * controllable" icons. Where the server sees HDR (watchHdr), Glasshouse's own
 * looks are drawn at HDR_DIM of their brightness, as white is far brighter
 * then.
 *
 * Strict ES5: runs on node 0.12.
 */
var STYLES = ['lg', 'horizontal', 'vertical', 'none'];
// The TV's own volume: LG's bar as it is, or one of Glasshouse's in its place.
var VOLUME_STYLES = ['lg', 'dial', 'slim', 'glass'];
// configd value the server writes true while the picture is HDR, for the filter to dim its looks.
var HDR_KEY = 'glasshouse.volumeHdr';
var HDR_POLL_MS = 1000;
var HDR_DIM = 0.6;
// The configd value the server writes an external speaker's level to, { level, at }, for the filter to draw.
var SPEAKER_KEY = 'glasshouse.speakerVolume';
// configd keeps the value across restarts: one written longer ago than this is kept as the speaker's level, not drawn.
var SPEAKER_FRESH_MS = 4000;
var BACKLIGHT_IDLE_MS = 30000;
var STYLE_CACHE_MS = 2000;

var lunaFn = null;
var SubscriptionCtor = null; // luna.Subscription
var readStyleFn = function () { return 'lg'; };
var idleMs = BACKLIGHT_IDLE_MS;

var sub = null;
var level = -1;              // -1: not known
var hdrTimer = null;
var hdrRead = null;          // reads the picture engine, or null while not watched
var hdrWanted = null;        // what configd should hold, null until first read
var hdrWritten = null;
var hdrWriting = false;
var idleTimer = null;
var styleCache = { value: 'lg', at: 0 };
/** @type {{level: number, at: number, muted?: boolean} | null} */
var speakerNext = null;      // the level waiting to be written, null: none
var speakerQuiet = false;    // that level is for the next key, not to be drawn now
var speakerWriting = null;
var speakerTurn = null; // at most one pending change of direction

/*
 * opts.luna: the function that calls a luna service, opts.subscription:
 * luna.Subscription, opts.readStyle: () => 'lg' | 'horizontal' | 'vertical' | 'none' as kept,
 * opts.idleMs: how long the subscription stays after the last ask.
 */
function init(opts) {
  opts = opts || {};
  stop();
  lunaFn = opts.luna || null;
  SubscriptionCtor = opts.subscription || null;
  readStyleFn = typeof opts.readStyle === 'function' ? opts.readStyle : function () { return 'lg'; };
  idleMs = typeof opts.idleMs === 'number' ? opts.idleMs : BACKLIGHT_IDLE_MS;
  styleCache.at = 0;
}

function isStyle(value) {
  return STYLES.indexOf(value) !== -1;
}

// The style changed: the next ask reads it again.
function forgetStyle() {
  styleCache.at = 0;
}

function styleForAsk() {
  var now = Date.now();
  if (now - styleCache.at > STYLE_CACHE_MS || now < styleCache.at) styleCache = { value: readStyleFn(), at: now };
  return styleCache.value;
}

function stop() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (sub) { sub.stop(); sub = null; }
  level = -1;
  watchHdr(null);
  hdrWanted = hdrWritten = null;
}

function isVolumeStyle(value) {
  return VOLUME_STYLES.indexOf(value) !== -1;
}

// Whether the picture engine's mode, as lib/telemetry reads it ('sdr', 'hdr10', 'hlg', 'dolby_vision' ...), is HDR.
function isHdr(picture) {
  var mode = picture && typeof picture.hdr_mode === 'string' ? picture.hdr_mode.toLowerCase() : '';
  return !!mode && !/^(sdr|none|off|unknown)$/.test(mode);
}

// One write at a time, and only of a change, so a poll costs a file read.
function writeHdr() {
  if (!lunaFn || hdrWriting || hdrWanted === null || hdrWanted === hdrWritten) return;
  var value = hdrWanted;
  var configs = {};
  configs[HDR_KEY] = value;
  hdrWriting = true;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    hdrWriting = false;
    if (r && r.returnValue) hdrWritten = value;
    else console.error('levelbar: could not write ' + HDR_KEY);
    if (hdrWritten === value) writeHdr();
  });
}

function sampleHdr() {
  var hdr = false;
  try { hdr = !!hdrRead && isHdr(hdrRead()); } catch (e) { hdr = false; }
  hdrWanted = hdr;
  writeHdr();
}

/*
 * Follows whether the picture is HDR while read is a function (lib/telemetry's
 * getPictureEngineInfo), every HDR_POLL_MS, and writes HDR_KEY when it
 * changes; null stops, leaving the value false so nothing stays dimmed.
 */
function watchHdr(read) {
  hdrRead = typeof read === 'function' ? read : null;
  if (!hdrRead) {
    if (hdrTimer) { clearInterval(hdrTimer); hdrTimer = null; }
    if (hdrWritten === true || hdrWanted === true) { hdrWanted = false; writeHdr(); }
    return;
  }
  sampleHdr();
  if (hdrTimer) return;
  hdrTimer = setInterval(sampleHdr, HDR_POLL_MS);
  if (hdrTimer.unref) hdrTimer.unref();
}

function backlightMessage(r) {
  var n = r && r.returnValue !== false && r.settings ? Math.round(parseFloat(r.settings.backlight)) : NaN;
  level = isNaN(n) ? -1 : n;
}

function watch() {
  if (!SubscriptionCtor) return;
  if (!sub) {
    sub = new SubscriptionCtor('com.webos.settingsservice/getSystemSettings',
      { category: 'picture', keys: ['backlight'], subscribe: true }, null,
      { message: backlightMessage, close: function () { level = -1; } });
    sub.start();
  }
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(stop, idleMs);
  if (idleTimer.unref) idleTimer.unref();
}

/*
 * An external speaker's level (a receiver or soundbar on ARC whose level the
 * TV does not follow), from lib/speakerbar.js, for the filter to draw on the
 * compositor's bar; -1 clears it, so the filter leaves LG's volume bar alone.
 * One luna-send runs at a time. Keep the latest level and one turning point so
 * a held key's levels cannot queue up. muted: true draws it as muted. cb({ ok }).
 */
// quiet: kept for the next key, and not drawn now.
function setSpeakerVolume(value, cb, muted, quiet) {
  cb = cb || function () {};
  var n = parseFloat(value);
  if (n % 1 !== 0.5) n = Math.round(n);
  if (!lunaFn || !isFinite(n)) return cb({ ok: false });
  /** @type {{level: number, at: number, muted?: boolean}} */
  var next = { level: n < 0 ? -1 : Math.min(100, n), at: 0 };
  if (muted === true && n >= 0) next.muted = true;
  // A quick Down, Down, Up can otherwise write 11, 11 and never show 10.
  var from = speakerTurn || speakerWriting;
  if (quiet || next.muted || next.level < 0) {
    speakerTurn = null;
  } else if (from && (speakerTurn || from.at) && !from.muted && from.level >= 0 &&
             speakerNext && !speakerQuiet && !speakerNext.muted && speakerNext.level >= 0 &&
             (speakerNext.level - from.level) * (next.level - speakerNext.level) < 0) {
    speakerTurn = speakerNext;
  }
  speakerQuiet = quiet === true;
  speakerNext = next;
  if (!speakerWriting) writeSpeaker();
  cb({ ok: true });
}

function writeSpeaker() {
  if (speakerNext === null) { speakerWriting = null; return; }
  var configs = {};
  // Time 0 is long ago, so the filter keeps the level without drawing it.
  speakerWriting = speakerTurn || speakerNext;
  speakerWriting.at = speakerQuiet ? 0 : Date.now();
  configs[SPEAKER_KEY] = speakerWriting;
  if (speakerTurn) speakerTurn = null;
  else speakerNext = null;
  lunaFn('com.webos.service.config/setConfigs', { configs: configs }, function (r) {
    if (!r || !r.returnValue) console.error('levelbar: could not write ' + SPEAKER_KEY);
    writeSpeaker();
  });
}

// The current picture mode's brightness and the bar's style, for the bar's page to follow while a key is held. cb({ ok, level, style }).
function getBrightness(cb) {
  if (!lunaFn) return cb({ ok: false });
  watch();
  if (level >= 0) return cb({ ok: true, level: level, style: styleForAsk() });
  lunaFn('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['backlight'] }, function (r) {
    var n = r && r.settings ? parseFloat(r.settings.backlight) : NaN;
    cb(isNaN(n) ? { ok: false } : { ok: true, level: Math.round(n), style: styleForAsk() });
  });
}

/*
 * The level bar as a QML item in the compositor, made once and then only shown
 * and hidden, as LG's own volume bar is: no app is launched for a press. It has
 * four looks, chosen by the style and by what this TV has:
 *
 *   lg       LG's volume bar (WebOSCompositor's views/volume/StarfishVolume.qml
 *            and the "volume" block of StarfishDefaultSettings.qml): sizes at
 *            1920x1080 scaled to the screen, LG's own track, fill and arrow
 *            pictures read from the TV at run time, the level in LG Smart UI 85
 *            at its normal weight (LG sets the family as its language-style.js
 *            gives it, and no weight) with a shadow, a 150 ms fade and 1.5 s on
 *            screen. Used where every one of the pictures loads and the
 *            compositor's volume view holds LG's volume bar.
 *   lgdrawn  The same layout drawn with shapes (a tube 18 x 552 with a 1 px
 *            outline, a fill, + and -), where LG's pictures are not there.
 *   h, v     The pill, low on the screen and upright at the right edge, as the
 *            bar's app draws them (assets/inputbar-app).
 *
 * The sun is drawn in all of them, as LG has no picture of one: about as big
 * as LG's speaker in ic_speaker.png, 38 across with 3 wide strokes.
 *
 * show(level, style) returns true once it has drawn the level, so the filter
 * opens the bar's app only where the item could not be made. Where the look is
 * at the right edge, showing it closes LG's volume bar early, and LG's volume
 * bar or mute icon opening keeps this one drawn until LG's has faded in under
 * it and then fades it out, so the track stays drawn throughout; LG's mute icon
 * is never closed, as it stays while the TV is muted and LG shows it again only
 * at the next volume change.
 */
var COMPOSITOR_BAR = 'glasshouseBrightnessBar';

// The values of LG's notices (style.toast of its toast view) that the Appearance tab's look replaces.
var NOTICE_VALUES = ['lightBackgroundColor', 'backgroundColor', 'lightOpacity', 'opacity', 'lightTextColor', 'textColor',
  'backgroundRadius', 'lightIconSize', 'lightIconLeftMargins'];
// Holds them as LG had them, and tries again for a minute where LG's view is not there yet.
var NOTICE_KEEP_QML = 'import QtQuick 2.0; Item { id: keep; objectName: "glasshouseNotices"; visible: false; property string lg: ""; ' +
  'property int tries: 0; property var noticeModel: null; property string originalOpacity: ""; signal again(); signal adjust(); ' +
  'function retry() { if (tries < 20) { tries++; wait.restart(); } } ' +
  'Connections { target: keep.noticeModel; ignoreUnknownSignals: true; onRowsInserted: keep.adjust(); onRowsRemoved: keep.adjust() } ' +
  'Timer { id: wait; interval: 3000; onTriggered: keep.again() } }';

// Draw the speaker in 38-unit coordinates. Clip the waves without rotating
// their clip items. Qt on the B8 exits when rendering rotated wave clips.
function drawnSpeaker(indent, width, color, visible) {
  function wave(radius) {
    var half = Math.round(radius * 0.68);
    return '    Item { visible: !bar.muted; x: ' + (21 + radius - half) + '; y: 19 - height / 2; ' +
      'width: ' + half + '; height: 2 * width; clip: true; ' +
      'Rectangle { x: parent.width - width; y: (parent.height - height) / 2; width: ' + (2 * radius) + '; height: width; ' +
      'radius: width / 2; color: "transparent"; border.width: 3; border.color: ' + color + '; antialiasing: true } }';
  }
  function cross(angle) {
    return '    Rectangle { visible: bar.muted; x: 23; y: 17.5; width: 14; height: 3; radius: 1.5; ' +
      'color: ' + color + '; rotation: ' + angle + '; antialiasing: true }';
  }
  return [
    'Item {',
    '    anchors.centerIn: parent',
    '    width: 38; height: 38; scale: (' + width + ') / 38',
    '    visible: ' + visible,
    '    Rectangle { x: 4; y: 14; width: 9; height: 10; color: ' + color + '; antialiasing: true }',
    '    Item {',
    '        x: 7; y: 6; width: 13; height: 26; clip: true',
    '        Rectangle { x: 4; y: 4; width: 18; height: 18; rotation: 45; color: ' + color + '; antialiasing: true }',
    '    }',
    wave(9),
    wave(15),
    cross(45),
    cross(-45),
    '}'
  ].map(function (line) { return indent + line; });
}

/*
 * The glass pill's backing: a clear tint of the Colour setting, a sheen over the
 * top half and a thin rim. LG draws video on a separate hardware plane
 * which a ShaderEffectSource in the compositor cannot read for blur.
 */
function glassBack(indent) {
  return [
    'Rectangle { id: glassFace; anchors.fill: parent; radius: height / 2; color: Qt.rgba(bar.face.r, bar.face.g, bar.face.b, 0.35); antialiasing: true }',
    'Rectangle {',
    '    anchors.fill: parent',
    '    radius: height / 2',
    '    antialiasing: true',
    '    gradient: Gradient {',
    '        GradientStop { position: 0; color: Qt.rgba(1, 1, 1, 0.16 * bar.tone) }',
    '        GradientStop { position: 0.5; color: Qt.rgba(1, 1, 1, 0) }',
    '    }',
    '}',
    'Rectangle {',
    '    anchors.fill: parent; radius: height / 2; color: "transparent"; antialiasing: true',
    '    border.width: Math.max(1, Math.round(1.5 * bar.s))',
    '    border.color: Qt.rgba(1, 1, 1, 0.32 * bar.tone)',
    '}'
  ].map(function (line) { return indent + line; });
}

// The glass pill: 500 x 72 at the top centre, 40 from the top, with the speaker, a track and the number.
function glassLook() {
  return [
    '    Item {',
    '        id: glass',
    '        objectName: "glasshouseVolumeGlass"',
    '        visible: bar.mode === "glass"',
    '        property real pad: 28 * bar.s',
    '        property real ico: 30 * bar.s',
    '        property real gap: 18 * bar.s',
    '        property real thick: 8 * bar.s',
    '        property real len: width - pad - ico - gap - gap - glassWidest.implicitWidth - pad',
    '        width: 500 * bar.s',
    '        height: 72 * bar.s',
    '        x: (bar.width - width) / 2',
    '        y: 40 * bar.s'
  ].concat(glassBack('        '), [
    '        Item {',
    '            width: glass.ico',
    '            height: width',
    '            x: glass.pad',
    '            y: (glass.height - height) / 2'
  ], drawnSpeaker('            ', 'parent.width', 'bar.ink', 'true'), [
    '        }',
    '        Rectangle {',
    '            width: glass.len',
    '            height: glass.thick',
    '            x: glass.pad + glass.ico + glass.gap',
    '            y: (glass.height - height) / 2',
    '            radius: height / 2',
    '            color: bar.faint',
    '            antialiasing: true',
    '            Rectangle {',
    '                visible: bar.level > 0',
    '                opacity: bar.mutedFade',
    '                width: Math.max(height, parent.width * bar.fill)',
    '                height: parent.height',
    '                radius: height / 2',
    '                color: bar.ink',
    '                antialiasing: true',
    '            }',
    '        }',
    '        Text { id: glassWidest; visible: false; text: "000"; font.family: bar.family; font.pixelSize: 28 * bar.s; font.weight: Font.DemiBold }',
    '        Text {',
    '            text: bar.digits',
    '            opacity: bar.mutedFade',
    '            width: glassWidest.implicitWidth',
    '            horizontalAlignment: Text.AlignRight',
    '            font.family: bar.family',
    '            font.pixelSize: (bar.digits.length > 3 ? 23 : 28) * bar.s',
    '            font.weight: Font.DemiBold',
    '            color: bar.ink',
    '            x: glass.width - glass.pad - width',
    '            y: (glass.height - implicitHeight) / 2',
    '        }',
    '    }',
    ''
  ]);
}

var COMPOSITOR_BAR_QML = [
  'import QtQuick 2.4',
  'import QtGraphicalEffects 1.0',
  'Item {',
  '    id: bar',
  '    objectName: "glasshouseBrightnessBar"',
  '    anchors.fill: parent',
  '    enabled: false',
  '    opacity: 0',
  '    visible: opacity > 0',
  '    // The screen in units of 1920 x 1080, as LG scales its own views.',
  '    property real s: width > 0 ? width / 1920 : 1',
  '    // LG\'s imagePath: its 4k and qhd pictures at exactly 2 and 4/3, the 1080p ones otherwise.',
  '    property string img: "file:///usr/lib/qml/WebOSCompositor/images/" + (Math.abs(s - 2) < 0.000001 ? "4k/" : Math.abs(s - 4 / 3) < 0.000001 ? "qhd/" : "")',
  '    property real level: 0',
  '    // lg: LG\'s own pictures; lgdrawn: the same layout drawn; h and v: the pill, low on the screen and upright at the right edge;',
  '    // dial: a ring at the right edge; slim: a thin bar low on the screen; glass: a glass pill at the top.',
  '    property string mode: "lg"',
  '    property string digits: String(level)',
  '    property var digitWidths: [51, 39, 48, 49, 50, 48, 51, 45, 51, 51]',
  '    property var iconMargins: [18, 81, 131, 171, 192]',
  '    property string family: "\\"LG Smart UI\\",\\"LG Smart UI Dingbat\\""',
  '    // LG\'s volume bar and mute icon (StarfishVolume, StarfishVolumeMute), set by the filter.',
  '    property Item volumeBar: null',
  '    property Item volumeMute: null',
  '    // brightness: a Brightness key\'s level, with the sun; volume: an external speaker\'s level, pushed from outside, with LG\'s speaker.',
  '    property string kind: "brightness"',
  '    // The external speaker\'s last level pushed (-1: none) and its style. LG\'s volume bar (not its',
  '    // view, which has no such property) is exterior while the sound goes out over ARC or optical.',
  '    property real speakerLevel: -1',
  '    property string speakerStyle: "lg"',
  '    property bool speakerMuted: false',
  '    // The volume shown is muted: the speaker is crossed, and the fill and number are fainter.',
  '    property bool muted: false',
  '    property real mutedFade: muted ? 0.4 : 1',
  '    property bool speakerOwns: speakerLevel >= 0 && volumeBar !== null && volumeBar.exterior === true',
  '    // The TV\'s own volume: "lg" leaves LG\'s bar alone, "dial", "slim" or "glass" take its place while it shows a level.',
  '    // audio is LG\'s audio service (LS.audioService), set by the filter where the compositor has it.',
  '    property string volumeStyle: "lg"',
  '    property var audio: null',
  '    // Use LG\'s live badge flag, which includes the output and region checks.',
  '    property bool showOrchestra: kind === "volume" && (mode === "dial" || mode === "slim" || mode === "glass") &&',
  '                                 volumeBar !== null && volumeBar.harmony === true && lgBarShowsLevel()',
  '    // Whether this item stands in for LG\'s bar now, showing the TV\'s own volume.',
  '    property bool tvOwns: false',
  '    // The level that fills the track: 100, or LG\'s maximum for the TV\'s own volume.',
  '    property real full: 100',
  '    property real fill: full > 0 ? Math.max(0, Math.min(1, level / full)) : 0',
  '    // HDR: written by the server while the picture is HDR; hdrDim: the setting. Glasshouse\'s',
  '    // own volume looks are then drawn darker, as white is far brighter in HDR.',
  '    property bool hdr: false',
  '    property bool hdrDim: true',
  '    property real tone: kind === "volume" && hdr && hdrDim ? ' + HDR_DIM + ' : 1',
  '    // The Colour setting of the Appearance tab: the pill, dial and slim bar are drawn on this. The',
  '    // blue-grey is the middle of the bars\' gradient (inputbar-app\'s #2a3540 to #0c121b), as the graphite is.',
  '    property bool blueGrey: false',
  '    property bool black: false',
  '    property color face: black ? "#000000" : blueGrey ? "#F01B242E" : "#F0222224"',
  '    property color ink: Qt.rgba(tone, tone, tone, 1)',
  '    property color faint: Qt.rgba(tone, tone, tone, 0.22)',
  '    // Whether every picture of LG\'s bar loaded from this TV.',
  '    property bool ready: trackImage.status === Image.Ready && fillImage.status === Image.Ready && capTop.status === Image.Ready &&',
  '                         capBottom.status === Image.Ready && arrowUp.status === Image.Ready && arrowDown.status === Image.Ready',
  '    // LG\'s pictures are used where they all loaded and the compositor\'s volume view is LG\'s: that is where this layout comes from.',
  '    property bool nativeLook: ready && volumeBar !== null',
  '    // The pill low on the screen and the looks at the top or bottom do not meet LG\'s volume bar; the others are at its place.',
  '    property bool rightEdge: mode !== "h" && mode !== "slim" && mode !== "glass"',
  '    function show(value, style, which, max, isMuted) {',
  '        mode = style === "horizontal" ? "h" : style === "vertical" ? "v" : style === "dial" ? "dial" : style === "slim" ? "slim" : style === "glass" ? "glass" : (nativeLook ? "lg" : "lgdrawn");',
  '        kind = which === "volume" || which === "tv" ? "volume" : "brightness";',
  '        muted = isMuted === true;',
  '        full = typeof max === "number" && max > 0 ? max : 100;',
  '        level = Math.max(0, Math.min(full, which === "volume" && value % 1 === 0.5 ? value : Math.round(value)));',
  '        if (which !== "tv") tvOwns = false;',
  '        fade.stop();',
  '        opacity = 1;',
  '        hold.restart();',
  '        // A speaker\'s first level comes with LG\'s bar already open for the key: hidden as it is on the next one.',
  '        if (which === "volume" && speakerOwns && lgOpen) hideLg(true);',
  '        if (rightEdge && volumeBar && volumeBar.isOpen && !lgHidden) volumeBar.closeView();',
  '        return true;',
  '    }',
  '    function hide() { hold.stop(); fade.start(); }',
  '    // Drawn over LG\'s volume view: fading both at once would leave the track at',
  '    // three quarters for a moment, so this one stays until LG\'s has faded in',
  '    // underneath (opened), then fades out over it. Restarting hold on opening',
  '    // keeps it from sticking on screen if opened never arrives.',
  '    function giveWay(done) {',
  '        if (tvOwns) { endTv(); return; }',
  '        if (!rightEdge || opacity <= 0) return;',
  '        if (done) { hold.stop(); fade.start(); }',
  '        else hold.restart();',
  '    }',
  '    // Over ARC LG\'s volume bar shows only the level the speaker first reported, so while a',
  '    // speaker level has been pushed this one takes its place. LG opens its bar again on every',
  '    // volume update, so closing it only races it: it is shrunk to nothing as it opens, and put',
  '    // back as it closes. Its open animation fades its content\'s opacity back to 1, so opacity',
  '    // would not hold; nothing of LG\'s sets its scale.',
  '    property bool lgHidden: false',
  '    property bool lgOpen: false',
  '    property real lgScale: 1',
  '    function hideLg(hide) {',
  '        if (!volumeBar || hide === lgHidden) return;',
  '        if (hide) { lgScale = volumeBar.scale; volumeBar.scale = 0; }',
  '        else volumeBar.scale = lgScale;',
  '        lgHidden = hide;',
  '    }',
  '    function lgVolume(done) {',
  '        if (speakerOwns) { if (!done) { hideLg(true); show(speakerLevel, speakerStyle, "volume", 100, speakerMuted); } return; }',
  '        if (tvLevelShown()) { if (!done) showTv(); return; }',
  '        giveWay(done);',
  '    }',
  '    // LG\'s bar shows a level: not muted, not "not controllable", not a speaker whose level the TV does not follow.',
  '    function tvLevelShown() {',
  '        return volumeStyle !== "lg" && audio !== null && volumeBar !== null && lgBarShowsLevel() &&',
  '            audio.muted !== true && audio.disabled !== true && typeof audio.volume === "number" && audio.volume >= 0;',
  '    }',
  '    // webOS 5 (a CX, 5.6.2) has volumeBarVisible on its inner indicator only, as not',
  '    // muted, not disabled, not exterior and not the partial view: the same test here.',
  '    function lgBarShowsLevel() {',
  '        if (volumeBar.volumeBarVisible !== undefined) return volumeBar.volumeBarVisible === true;',
  '        return volumeBar.exterior !== true && volumeBar.partialViewState !== true;',
  '    }',
  '    // In LG\'s bar\'s place while it is open: LG\'s view keeps its own timing, and this one follows its close.',
  '    function showTv() {',
  '        hideLg(true);',
  '        tvOwns = true;',
  '        show(audio.volume, volumeStyle, "tv", audio.volumeMax);',
  '    }',
  '    function tvChanged() {',
  '        if (!tvOwns) return;',
  '        if (!tvLevelShown()) { endTv(); return; }',
  '        full = audio.volumeMax > 0 ? audio.volumeMax : 100;',
  '        level = Math.max(0, Math.min(full, Math.round(audio.volume)));',
  '        hold.restart();',
  '    }',
  '    // LG\'s bar closed, or turned to its mute or "not controllable" icon: it is given back.',
  '    function endTv() {',
  '        if (!tvOwns) return;',
  '        tvOwns = false;',
  '        hideLg(false);',
  '        hold.stop();',
  '        fade.start();',
  '    }',
  '    Connections { target: bar.volumeBar; ignoreUnknownSignals: true; onOpening: { bar.lgOpen = true; bar.lgVolume(false); } onOpened: bar.lgVolume(true); onClosed: { bar.lgOpen = false; bar.hideLg(false); bar.endTv(); } }',
  '    Connections { target: bar.audio; ignoreUnknownSignals: true; onVolumeChanged: bar.tvChanged(); onMutedChanged: bar.tvChanged(); onDisabledChanged: bar.tvChanged(); onVolumeMaxChanged: bar.tvChanged() }',
  '    Connections { target: bar.volumeMute; ignoreUnknownSignals: true; onOpening: bar.giveWay(false); onOpened: bar.giveWay(true) }',
  '    // For the TV\'s own volume LG\'s bar closing ends it; the hold is only a backstop should closed not come.',
  '    Timer { id: hold; interval: bar.tvOwns ? 4000 : bar.mode === "h" || bar.mode === "v" ? 1600 : 1500; onTriggered: { if (bar.tvOwns) bar.endTv(); else fade.start(); } }',
  '    NumberAnimation { id: fade; target: bar; property: "opacity"; to: 0; duration: 150 }',
  '    Text { id: widest; visible: false; text: "000"; font.family: bar.family; font.pixelSize: 36 * bar.s; font.weight: Font.Medium }',
  '',
  '    // LG\'s layout: the track at the right edge with + above and - below, the sun and the number to its left.',
  '    Item {',
  '        id: indicator',
  '        anchors.fill: parent',
  '        visible: bar.mode === "lg" || bar.mode === "lgdrawn"',
  '        // The box of LG\'s track picture: 36 x 570, the tube 18 x 552 in the middle of it.',
  '        Item {',
  '            id: track',
  '            width: 36 * bar.s',
  '            height: 570 * bar.s',
  '            anchors.right: parent.right',
  '            anchors.rightMargin: 51 * bar.s',
  '            anchors.verticalCenter: parent.verticalCenter',
  '            Image { id: trackImage; anchors.fill: parent; source: bar.img + "vol_bar_bg.png"; visible: bar.mode === "lg" }',
  '            Image {',
  '                id: capTop',
  '                source: bar.img + "vol_gage_top.png"',
  '                anchors.top: parent.top',
  '                anchors.topMargin: 8 * bar.s',
  '                anchors.horizontalCenter: parent.horizontalCenter',
  '                visible: bar.mode === "lg" && bar.level >= 100',
  '                opacity: bar.mutedFade',
  '            }',
  '            Image {',
  '                id: fillImage',
  '                source: bar.img + "vol_gage.png"',
  '                fillMode: Image.Stretch',
  '                height: Math.max(0, Math.min(534 * bar.s, (bar.level - 1) * 534 * bar.s / 98))',
  '                anchors.bottom: capBottom.top',
  '                anchors.horizontalCenter: parent.horizontalCenter',
  '                visible: bar.mode === "lg" && bar.level > 1',
  '                opacity: bar.mutedFade',
  '            }',
  '            Image {',
  '                id: capBottom',
  '                source: bar.img + "vol_gage_bottom.png"',
  '                anchors.bottom: parent.bottom',
  '                anchors.bottomMargin: 10 * bar.s',
  '                anchors.horizontalCenter: parent.horizontalCenter',
  '                visible: bar.mode === "lg" && bar.level > 0',
  '                opacity: bar.mutedFade',
  '            }',
  '            Rectangle {',
  '                id: tube',
  '                visible: bar.mode === "lgdrawn"',
  '                anchors.centerIn: parent',
  '                width: 18 * bar.s',
  '                height: 552 * bar.s',
  '                radius: 9 * bar.s',
  '                color: Qt.rgba(55 / 255, 58 / 255, 65 / 255, 0.66)',
  '                border.width: Math.max(1, bar.s)',
  '                border.color: "#e5e9eb"',
  '                antialiasing: true',
  '            }',
  '            Rectangle {',
  '                visible: bar.mode === "lgdrawn" && bar.level > 0',
  '                opacity: bar.mutedFade',
  '                width: 18 * bar.s',
  '                height: Math.max(18 * bar.s, Math.round(bar.level * 547 / 100 * bar.s))',
  '                radius: 9 * bar.s',
  '                color: "#e4e7e6"',
  '                anchors.bottom: tube.bottom',
  '                anchors.bottomMargin: 3 * bar.s',
  '                anchors.horizontalCenter: tube.horizontalCenter',
  '                antialiasing: true',
  '            }',
  '        }',
  '        Image { id: arrowUp; source: bar.img + "vol_up.png"; visible: bar.mode === "lg"; anchors.horizontalCenter: track.horizontalCenter; anchors.bottom: track.top; anchors.bottomMargin: -3 * bar.s }',
  '        Image { id: arrowDown; source: bar.img + "vol_dn.png"; visible: bar.mode === "lg"; anchors.horizontalCenter: track.horizontalCenter; anchors.top: track.bottom; anchors.topMargin: -4 * bar.s }',
  '        // The + and - of the drawn look: 17 long and 3.8 thick in a 24 box, 10 above the tube and 9 below it.',
  '        Item {',
  '            visible: bar.mode === "lgdrawn"',
  '            width: 24 * bar.s',
  '            height: width',
  '            anchors.horizontalCenter: track.horizontalCenter',
  '            anchors.bottom: track.top',
  '            anchors.bottomMargin: 1 * bar.s',
  '            Rectangle { anchors.centerIn: parent; width: 17 * bar.s; height: 3.8 * bar.s; radius: height / 2; color: "#e5e9eb"; antialiasing: true }',
  '            Rectangle { anchors.centerIn: parent; width: 3.8 * bar.s; height: 17 * bar.s; radius: width / 2; color: "#e5e9eb"; antialiasing: true }',
  '        }',
  '        Item {',
  '            visible: bar.mode === "lgdrawn"',
  '            width: 24 * bar.s',
  '            height: width',
  '            anchors.horizontalCenter: track.horizontalCenter',
  '            anchors.top: track.bottom',
  '            Rectangle { anchors.centerIn: parent; width: 17 * bar.s; height: 3.8 * bar.s; radius: height / 2; color: "#e5e9eb"; antialiasing: true }',
  '        }',
  '        // A thin sun about as big as LG\'s speaker: 38 across, 3 wide strokes.',
  '        Item {',
  '            id: sun',
  '            width: 72 * bar.s',
  '            height: width',
  '            anchors.verticalCenter: parent.verticalCenter',
  '            anchors.right: track.left',
  '            anchors.rightMargin: bar.iconMargins[bar.digits.length] * bar.s',
  '            layer.enabled: true',
  '            layer.effect: DropShadow { transparentBorder: true; verticalOffset: Math.ceil(2.5 * bar.s); color: "#b3000000"; radius: 8; samples: 17 }',
  '            Image { id: speakerImage; anchors.centerIn: parent; source: bar.img + "ic_speaker.png"; visible: bar.kind === "volume" && !bar.muted && status === Image.Ready }',
  '            // Where this webOS has no ic_speaker.png, and while muted.',
].concat(drawnSpeaker('            ', '38 * bar.s', '"#E6E5E5"', 'bar.kind === "volume" && (bar.muted || speakerImage.status !== Image.Ready)'), [
  '            Rectangle {',
  '                visible: bar.kind === "brightness"',
  '                anchors.centerIn: parent',
  '                width: 17 * bar.s',
  '                height: width',
  '                radius: width / 2',
  '                color: "transparent"',
  '                border.width: 3 * bar.s',
  '                border.color: "#E6E5E5"',
  '                antialiasing: true',
  '            }',
  '            // Four bars through the middle, each a ray on either side of the ring.',
  '            Repeater {',
  '                model: bar.kind === "brightness" ? 4 : 0',
  '                Item {',
  '                    anchors.centerIn: parent',
  '                    width: 38 * bar.s',
  '                    height: 3 * bar.s',
  '                    rotation: index * 45',
  '                    Rectangle { x: 0; width: 7 * bar.s; height: parent.height; radius: height / 2; color: "#E6E5E5"; antialiasing: true }',
  '                    Rectangle { x: parent.width - width; width: 7 * bar.s; height: parent.height; radius: height / 2; color: "#E6E5E5"; antialiasing: true }',
  '                }',
  '            }',
  '        }',
  '        Row {',
  '            opacity: bar.mutedFade',
  '            anchors.left: sun.right',
  '            anchors.verticalCenter: parent.verticalCenter',
  '            Repeater {',
  '                model: bar.digits.length',
  '                Text {',
  '                    text: bar.digits.charAt(index)',
  '                    width: (text === "." ? 18 : bar.digitWidths[Number(text)]) * bar.s',
  '                    horizontalAlignment: Text.AlignHCenter',
  '                    font.family: bar.family',
  '                    font.pixelSize: 85 * bar.s',
  '                    color: "#E6E5E5"',
  '                    layer.enabled: true',
  '                    layer.effect: DropShadow { transparentBorder: true; verticalOffset: Math.ceil(2.5 * bar.s); color: "#b3000000"; radius: 8; samples: 17 }',
  '                }',
  '            }',
  '        }',
  '    }',
  '',
  '    // The pill: 80 across, padded 32, the sun, a track of 460 and the number in 3 digits\' room; low on the screen (h) or upright at the right edge (v).',
  '    Item {',
  '        id: pill',
  '        visible: bar.mode === "h" || bar.mode === "v"',
  '        property bool horizontal: bar.mode === "h"',
  '        property real pad: 32 * bar.s',
  '        property real ico: 38 * bar.s',
  '        property real gap: 24 * bar.s',
  '        property real len: 460 * bar.s',
  '        property real thick: 11 * bar.s',
  '        property real after: pad + ico + gap + len + gap',
  '        width: horizontal ? after + widest.implicitWidth + pad : 80 * bar.s',
  '        height: horizontal ? 80 * bar.s : after + widest.implicitHeight + pad',
  '        x: horizontal ? (bar.width - width) / 2 : bar.width - width - 60 * bar.s',
  '        y: horizontal ? bar.height - height - 80 * bar.s : (bar.height - height) / 2',
  '        Rectangle { anchors.fill: parent; radius: 40 * bar.s; color: bar.face }',
  '        Item {',
  '            width: pill.ico',
  '            height: width',
  '            x: pill.horizontal ? pill.pad : (pill.width - width) / 2',
  '            y: pill.horizontal ? (pill.height - height) / 2 : pill.pad',
  '            property real u: width / 48',
].concat(drawnSpeaker('            ', 'parent.width', 'bar.ink', 'bar.kind === "volume"'), [
  '            Rectangle { visible: bar.kind === "brightness"; anchors.centerIn: parent; width: 16 * parent.u; height: width; radius: width / 2; color: "white"; antialiasing: true }',
  '            Repeater {',
  '                model: bar.kind === "brightness" ? 4 : 0',
  '                Item {',
  '                    anchors.centerIn: parent',
  '                    width: 38 * parent.u',
  '                    height: 3 * parent.u',
  '                    rotation: index * 45',
  '                    Rectangle { x: 0; width: 6 * parent.parent.u; height: parent.height; radius: height / 2; color: "white"; antialiasing: true }',
  '                    Rectangle { x: parent.width - width; width: 6 * parent.parent.u; height: parent.height; radius: height / 2; color: "white"; antialiasing: true }',
  '                }',
  '            }',
  '        }',
  '        Rectangle {',
  '            id: pillTrack',
  '            width: pill.horizontal ? pill.len : pill.thick',
  '            height: pill.horizontal ? pill.thick : pill.len',
  '            x: pill.horizontal ? pill.pad + pill.ico + pill.gap : (pill.width - width) / 2',
  '            y: pill.horizontal ? (pill.height - height) / 2 : pill.pad + pill.ico + pill.gap',
  '            radius: pill.thick / 2',
  '            color: bar.faint',
  '            antialiasing: true',
  '            Rectangle {',
  '                visible: bar.level > 0',
  '                opacity: bar.mutedFade',
  '                width: pill.horizontal ? parent.width * bar.fill : parent.width',
  '                height: pill.horizontal ? parent.height : parent.height * bar.fill',
  '                y: pill.horizontal ? 0 : parent.height - height',
  '                radius: pill.thick / 2',
  '                color: bar.ink',
  '                antialiasing: true',
  '            }',
  '        }',
  '        Text {',
  '            text: bar.digits',
  '            opacity: bar.mutedFade',
  '            width: widest.implicitWidth',
  '            horizontalAlignment: pill.horizontal ? Text.AlignRight : Text.AlignHCenter',
  '            font.family: bar.family',
  '            font.pixelSize: (bar.digits.length > 3 ? 29 : 36) * bar.s',
  '            font.weight: Font.Medium',
  '            color: bar.ink',
  '            x: pill.horizontal ? pill.after : (pill.width - width) / 2',
  '            y: pill.horizontal ? (pill.height - implicitHeight) / 2 : pill.after',
  '        }',
  '    }',
  '',
  '    // The dial: the pill\'s grey as a disc at the right edge, where LG\'s bar is, the track as a ring',
  '    // filled clockwise from the top, and the number in the middle.',
  '    Item {',
  '        id: dial',
  '        objectName: "glasshouseVolumeDial"',
  '        visible: bar.mode === "dial"',
  '        width: 148 * bar.s',
  '        height: width',
  '        x: bar.width - width - 60 * bar.s',
  '        y: (bar.height - height) / 2',
  '        Rectangle { id: dialFace; anchors.fill: parent; radius: width / 2; color: bar.face; antialiasing: true }',
  '        Item {',
  '            id: ring',
  '            anchors.centerIn: parent',
  '            width: 2 * Math.round(58 * bar.s); height: width',
  '            property real progress: bar.fill',
  '            property int line: Math.max(1, Math.round(9 * bar.s))',
  // Blend once so the round ends overlap the arc without bright spots on mute.
  '            property color baseColor: Qt.tint(Qt.rgba(bar.face.r, bar.face.g, bar.face.b, 1), track)',
  '            property color ink: bar.muted ? Qt.tint(baseColor, Qt.rgba(bar.tone, bar.tone, bar.tone, bar.mutedFade)) : bar.ink',
  '            property color track: bar.faint',
  require('./overlayring'),
  '        }',
  '        Text {',
  '            visible: !bar.muted',
  '            anchors.centerIn: parent',
  '            text: bar.digits',
  '            font.family: bar.family',
  '            font.pixelSize: (bar.digits.length > 3 ? 34 : 40) * bar.s',
  '            font.weight: Font.Medium',
  '            color: bar.ink',
  '        }',
  '        // Muted, the crossed speaker is in the number\'s place.',
].concat(drawnSpeaker('        ', '46 * bar.s', 'bar.ink', 'bar.muted'), [
  '    }',
  '',
  '    // The slim bar: a low, narrow pill at the bottom of the screen with the speaker, a thin track and the number.',
  '    Item {',
  '        id: slim',
  '        objectName: "glasshouseVolumeSlim"',
  '        visible: bar.mode === "slim"',
  '        property real pad: 22 * bar.s',
  '        property real ico: 26 * bar.s',
  '        property real gap: 16 * bar.s',
  '        property real len: 320 * bar.s',
  '        property real thick: 6 * bar.s',
  '        width: pad + ico + gap + len + gap + slimWidest.implicitWidth + pad',
  '        height: 52 * bar.s',
  '        x: (bar.width - width) / 2',
  '        y: bar.height - height - 64 * bar.s',
  '        Rectangle { id: slimFace; anchors.fill: parent; radius: height / 2; color: Qt.rgba(bar.face.r, bar.face.g, bar.face.b, 0.88); antialiasing: true }',
  '        Item {',
  '            width: slim.ico',
  '            height: width',
  '            x: slim.pad',
  '            y: (slim.height - height) / 2',
].concat(drawnSpeaker('            ', 'parent.width', 'bar.ink', 'true'), [
  '        }',
  '        Rectangle {',
  '            width: slim.len',
  '            height: slim.thick',
  '            x: slim.pad + slim.ico + slim.gap',
  '            y: (slim.height - height) / 2',
  '            radius: height / 2',
  '            color: bar.faint',
  '            antialiasing: true',
  '            Rectangle {',
  '                visible: bar.level > 0',
  '                opacity: bar.mutedFade',
  '                width: Math.max(height, parent.width * bar.fill)',
  '                height: parent.height',
  '                radius: height / 2',
  '                color: bar.ink',
  '                antialiasing: true',
  '            }',
  '        }',
  '        Text { id: slimWidest; visible: false; text: "000"; font.family: bar.family; font.pixelSize: 26 * bar.s; font.weight: Font.Medium }',
  '        Text {',
  '            text: bar.digits',
  '            opacity: bar.mutedFade',
  '            width: slimWidest.implicitWidth',
  '            horizontalAlignment: Text.AlignRight',
  '            font.family: bar.family',
  '            font.pixelSize: (bar.digits.length > 3 ? 21 : 26) * bar.s',
  '            font.weight: Font.Medium',
  '            color: bar.ink',
  '            x: slim.pad + slim.ico + slim.gap + slim.len + slim.gap',
  '            y: (slim.height - implicitHeight) / 2',
  '        }',
  '    }',
  ''
], glassLook(), [
  '    Rectangle {',
  '        id: orchestraBadge',
  '        property Item volumeLook: bar.mode === "dial" ? dial : bar.mode === "glass" ? glass : slim',
  '        visible: bar.showOrchestra',
  '        width: orchestraLabel.implicitWidth + 22 * bar.s',
  '        height: 28 * bar.s',
  '        radius: height / 2',
  '        color: bar.mode === "dial" ? dialFace.color : bar.mode === "glass" ? glassFace.color : slimFace.color',
  '        antialiasing: true',
  '        x: volumeLook.x + (volumeLook.width - width) / 2',
  '        y: bar.mode === "slim" ? slim.y - height - 8 * bar.s : volumeLook.y + volumeLook.height + 8 * bar.s',
  '        Text {',
  '            id: orchestraLabel',
  '            anchors.centerIn: parent',
  '            text: "WOW Orchestra"',
  '            font.family: bar.family',
  '            font.pixelSize: 16 * bar.s',
  '            font.weight: Font.Medium',
  '            color: bar.ink',
  '        }',
  '    }',
  '}'
])))).join('\n');

/*
 * The filter's part. filterConfig() reads the two values of the configd
 * value glasshouse.remoteKeys that the bar needs: osd, whether a Brightness
 * key is set where the bar can be shown, and osdStyle. It makes the
 * compositor's bar ahead of the first press, only while a Brightness key is
 * set, and takes it off the compositor again when none is (the keys cleared,
 * Glasshouse restored). filterShow(app) draws each level a press sets on the
 * compositor's bar in the chosen style, or else, where the compositor could not
 * hold it (no volume view to place it beside, or a QML error), opens the bar's
 * app once for each press, with the level and the style; its page follows the
 * level itself while the key is held. Only webOS 10.3.0 has been seen to look
 * right.
 */
function filterConfig() {
  return [
    '        glasshouseOsd = value.osd === true;',
    '        glasshouseOsdStyle = value.osdStyle === "horizontal" || value.osdStyle === "vertical" ? value.osdStyle : "lg";',
    '        glasshouseSpeaker = value.speakerBar === true;',
    '        glasshouseVolumeStyle = value.volumeStyle === "dial" || value.volumeStyle === "slim" || value.volumeStyle === "glass" ? value.volumeStyle : "lg";',
    '        glasshouseVolumeDim = value.volumeHdrDim !== false;',
    '        glasshouseBlueGrey = value.blueGrey === true;',
    '        glasshouseBlack = value.black === true;',
    '        glasshouseNoticesTransparent = value.noticesTransparent === true;',
    '        glasshouseNoticesOn = value.notices === true;',
    '        try { glasshouseNotices(); } catch (e) { console.warn("glasshouse notices: " + e); }',
    '        if (!glasshouseSpeaker) glasshouseSpeakerClear();',
    '        else if (glasshouseSpeakerLast) glasshouseSpeakerApply(glasshouseSpeakerLast);',
    '        if (glasshouseOsd || glasshouseSpeakerLevel >= 0 || glasshouseVolumeStyle !== "lg") glasshouseVolumeSync(glasshouseCompositorBar());',
    '        else glasshouseDropBar();'
  ].join('\n');
}

// The filter's init() part: its subscription to the speaker's level.
function filterInit() {
  return [
    '    try {',
    '        lunaCall.subscribe("com.webos.service.config", "/getConfigs",',
    '            JSON.stringify({ "configNames": [' + JSON.stringify(SPEAKER_KEY) + '], "subscribe": true }), glasshouseSpeakerChanged, true);',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; no speaker level");',
    '    }',
    '    try {',
    '        lunaCall.subscribe("com.webos.service.config", "/getConfigs",',
    '            JSON.stringify({ "configNames": [' + JSON.stringify(HDR_KEY) + '], "subscribe": true }), glasshouseHdrChanged, true);',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; volume not dimmed in HDR");',
    '    }'
  ].join('\n');
}

function filterShow(inputBarId) {
  return [
    'function glasshouseFind(item, name, depth) {',
    '    if (!item || depth > 14) return null;',
    '    if (item.objectName === name) return item;',
    '    var kids = item.children || [];',
    '    for (var i = 0; i < kids.length; i++) { var f = glasshouseFind(kids[i], name, depth + 1); if (f) return f; }',
    '    return null;',
    '}',
    // LG's own values are kept on an item of the compositor's, as this copy of the filter is dropped whenever configd hands it a new chain.
    'var glasshouseNoticesOn = false;',
    'var glasshouseNoticeKeep = null;',
    'function glasshouseNotices() {',
    '    var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;',
    '    if (!host || typeof Qt === "undefined" || typeof Qt.createQmlObject !== "function") return;',
    '    if (!glasshouseNoticeKeep) {',
    '        var kids = host.children || [], was = "", wasOpacity = "";',
    '        for (var i = kids.length - 1; i >= 0; i--) {',
    '            if (kids[i] && kids[i].objectName === "glasshouseNotices") { was = kids[i].lg; wasOpacity = kids[i].originalOpacity || ""; kids[i].destroy(); }',
    '        }',
    '        if (!glasshouseNoticesOn && !was) return;',
    '        glasshouseNoticeKeep = Qt.createQmlObject(' + JSON.stringify(NOTICE_KEEP_QML) + ', host, "glasshouseNotices");',
    '        glasshouseNoticeKeep.lg = was;',
    '        glasshouseNoticeKeep.originalOpacity = wasOpacity;',
    '        glasshouseNoticeKeep.again.connect(glasshouseNotices);',
    '        glasshouseNoticeKeep.adjust.connect(glasshouseNoticeOpacity);',
    '    }',
    '    var keep = glasshouseNoticeKeep, top = host;',
    '    while (top.parent) top = top.parent;',
    '    var view = glasshouseFind(top, "toastView", 0), look = view && view.style && view.style.toast;',
    // As the TV starts, LG's view may come after the filter.
    '    if (!look) { if (glasshouseNoticesOn) keep.retry(); return; }',
    '    keep.noticeModel = view.model || null;',
    '    glasshouseNoticeOpacity();',
    '    var names = ' + JSON.stringify(NOTICE_VALUES) + ', lg = keep.lg ? JSON.parse(keep.lg) : null;',
    '    if (!lg) {',
    '        if (!glasshouseNoticesOn) return;',
    '        lg = {};',
    // A colour is kept as its text: the value itself would go on following the property.
    '        names.forEach(function (n) { lg[n] = typeof look[n] === "number" ? look[n] : String(look[n]); });',
    '        keep.lg = JSON.stringify(lg);',
    '    }',
    '    var image = view.style.image, shadows = ["lightToastShadowLeft", "lightToastShadowMiddle", "lightToastShadowRight"];',
    '    if (image && shadows.every(function (n) { return typeof image[n] === "string"; })) {',
    '        if (!lg.shadows && glasshouseNoticesOn) { lg.shadows = {}; shadows.forEach(function (n) { lg.shadows[n] = image[n]; }); keep.lg = JSON.stringify(lg); }',
    '        if (lg.shadows) {',
    '            var replacement = {}; Object.keys(image).forEach(function (n) { replacement[n] = image[n]; });',
    '            shadows.forEach(function (n) { replacement[n] = glasshouseNoticesOn ? "" : lg.shadows[n]; });',
    '            view.style.image = replacement;',
    '        }',
    '    }',
    '    if (!glasshouseNoticesOn) {',
    '        names.forEach(function (n) { look[n] = lg[n]; });',
    '        keep.noticeModel = null; keep.destroy(); glasshouseNoticeKeep = null;',
    '        return;',
    '    }',
    '    var s = view.width / 1920;',
    '    look.lightBackgroundColor = look.backgroundColor = glasshouseBlack ? "#000000" : glasshouseBlueGrey ? (glasshouseNoticesTransparent ? "#B81B242E" : "#1B242E") : (glasshouseNoticesTransparent ? "#B8222224" : "#222224");',
    '    look.lightOpacity = look.opacity = 1;',
    '    look.lightTextColor = look.textColor = "#ffffff";',
    '    look.backgroundRadius = 26 * s;',
    '    look.lightIconSize = 44 * s;',
    '    look.lightIconLeftMargins = 22 * s;',
    '}',
    // Dolby Vision can supply opacity for the whole toast, above the background.
    'function glasshouseNoticeOpacity() {',
    '    var keep = glasshouseNoticeKeep, model = keep && keep.noticeModel;',
    '    if (!model || typeof model.get !== "function" || typeof model.setProperty !== "function") return;',
    '    var saved = keep.originalOpacity ? JSON.parse(keep.originalOpacity) : null, item = model.count ? model.get(0) : null;',
    '    if (!item) { keep.originalOpacity = ""; return; }',
    '    if (saved && (saved.message !== item.message || saved.sourceId !== item.sourceId)) { saved = null; keep.originalOpacity = ""; }',
    '    if (glasshouseNoticesOn && typeof item.opacity === "number") {',
    '        if (!saved) { saved = { message: item.message, sourceId: item.sourceId, opacity: item.opacity }; keep.originalOpacity = JSON.stringify(saved); }',
    '        if (item.opacity !== 1) model.setProperty(0, "opacity", 1);',
    '    } else if (!glasshouseNoticesOn && saved) {',
    '        model.setProperty(0, "opacity", saved.opacity); keep.originalOpacity = "";',
    '    }',
    '}',
    'var glasshouseOsd = false;',
    'var glasshouseOsdStyle = "lg";',
    'var glasshouseOsdPress = 0;',
    // The compositor's bar: null until tried, false where it cannot be made.
    'var glasshouseOsdBar = null;',
    // An external speaker's last level from configd (-1: none, or cleared), used only while switched on.
    'var glasshouseSpeakerLevel = -1;',
    'var glasshouseSpeaker = false;',
    // The value last read, kept for the switch, whose answer may come after it.
    'var glasshouseSpeakerLast = null;',
    // The TV\'s own volume: LG\'s bar ("lg"), or Glasshouse\'s dial, slim bar or glass pill in its place; and HDR dimming.
    'var glasshouseVolumeStyle = "lg";',
    'var glasshouseVolumeDim = true;',
    'var glasshouseBlueGrey = false;',
    'var glasshouseBlack = false;',
    'var glasshouseNoticesTransparent = false;',
    'var glasshouseHdr = false;',
    // views is the compositor's key-filter item's own property, reached by
    // name from the filter's scope; its volume view's parent is the layer
    // LG's system UI views share. The compositor keeps an item made here when
    // configd hands it a new chain and this copy of the filter is dropped, so
    // one left by an earlier copy is taken off first.
    'function glasshouseCompositorBar() {',
    '    if (glasshouseOsdBar !== null) return glasshouseOsdBar;',
    '    glasshouseOsdBar = false;',
    '    try {',
    '        var host = typeof views !== "undefined" && views && views.starfishVolume ? views.starfishVolume.parent : null;',
    '        if (!host || typeof Qt === "undefined" || typeof Qt.createQmlObject !== "function") return false;',
    '        var kids = host.children || [];',
    '        for (var i = kids.length - 1; i >= 0; i--) {',
    '            if (kids[i] && kids[i].objectName === ' + JSON.stringify(COMPOSITOR_BAR) + ') kids[i].destroy();',
    '        }',
    '        glasshouseOsdBar = Qt.createQmlObject(' + JSON.stringify(COMPOSITOR_BAR_QML) + ', host, ' + JSON.stringify(COMPOSITOR_BAR) + ') || false;',
    '        if (glasshouseOsdBar) {',
    '            glasshouseVolumeViews(glasshouseOsdBar, views.starfishVolume);',
    '            glasshouseOsdBar.speakerLevel = glasshouseSpeakerLevel;',
    '            glasshouseVolumeSync(glasshouseOsdBar);',
    '        }',
    '    } catch (e) {',
    '        glasshouseOsdBar = false;',
    '        console.warn("glasshouse keyfilter: " + e + "; the brightness bar opens as an app");',
    '    }',
    '    return glasshouseOsdBar;',
    '}',
    // LG's volume bar and mute icon, found by what they have, under the volume
    // view or its positioner for rolling screens. Without them the bar is still
    // drawn, but not in LG's pictures.
    'function glasshouseVolumeViews(bar, view) {',
    '    var list = [view];',
    '    for (var i = 0; i < list.length && i < 50; i++) {',
    '        var kids = list[i].children || [];',
    '        for (var j = 0; j < kids.length; j++) {',
    '            var kid = kids[j];',
    '            if (!kid || kid === bar) continue;',
    '            if (typeof kid.restartClosingTimer === "function" && typeof kid.closeView === "function") bar.volumeBar = kid;',
    '            else if (kid.moveDirection !== undefined && typeof kid.closeView === "function") bar.volumeMute = kid;',
    '            list.push(kid);',
    '        }',
    '    }',
    '}',
    // The volume settings and HDR on the bar, and LG\'s audio service, which LG\'s own volume view
    // reads as LS.audioService: reached through a small object made where WebOSCompositorBase is.
    // Without it the bar leaves the TV\'s own volume to LG.
    'function glasshouseVolumeSync(bar) {',
    '    if (!bar) return;',
    '    try {',
    '        bar.volumeStyle = glasshouseVolumeStyle;',
    '        bar.hdrDim = glasshouseVolumeDim;',
    '        bar.hdr = glasshouseHdr;',
    '        bar.blueGrey = glasshouseBlueGrey;',
    '        bar.black = glasshouseBlack;',
    '        if (glasshouseVolumeStyle === "lg" || bar.audio) return;',
    '        var reader = Qt.createQmlObject(' + JSON.stringify('import QtQuick 2.4\nimport WebOSCompositorBase 1.0\nQtObject { property var service: LS.audioService }') + ', bar, "glasshouseAudio");',
    '        if (reader && reader.service) bar.audio = reader.service;',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; the TV\'s volume stays LG\'s");',
    '    }',
    '}',
    'function glasshouseHdrChanged(payload) {',
    '    try {',
    '        var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '        if (!r || !r.configs || !r.configs.hasOwnProperty(' + JSON.stringify(HDR_KEY) + ')) return;',
    '        glasshouseHdr = r.configs[' + JSON.stringify(HDR_KEY) + '] === true;',
    '        if (glasshouseOsdBar) glasshouseOsdBar.hdr = glasshouseHdr;',
    '    } catch (e) {}',
    '}',
    // Taken off the compositor again when no Brightness key needs it (keys cleared, Glasshouse restored).
    'function glasshouseDropBar() {',
    // LG's volume bar is given its size back first, should it be hidden under this one.
    '    try { if (glasshouseOsdBar && typeof glasshouseOsdBar.hideLg === "function") glasshouseOsdBar.hideLg(false); } catch (e) {}',
    '    try { if (glasshouseOsdBar) glasshouseOsdBar.destroy(); } catch (e) {}',
    '    glasshouseOsdBar = null;',
    '}',
    // The level the server wrote to glasshouse.speakerVolume: kept for LG's volume bar
    // to give way to, and drawn now if it was written just now.
    'function glasshouseSpeakerClear() {',
    '    glasshouseSpeakerLevel = -1;',
    '    try { if (glasshouseOsdBar) { glasshouseOsdBar.speakerLevel = -1; glasshouseOsdBar.speakerMuted = false; } } catch (e) {}',
    '}',
    'function glasshouseSpeakerChanged(payload) {',
    '    try {',
    '        var r = typeof payload === "string" ? JSON.parse(payload) : payload;',
    '        var v = r && r.configs && r.configs[' + JSON.stringify(SPEAKER_KEY) + '];',
    '        if (!v || typeof v.level !== "number") return;',
    '        glasshouseSpeakerLast = v;',
    '        glasshouseSpeakerApply(v);',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; speaker level not drawn");',
    '    }',
    '}',
    'function glasshouseSpeakerApply(v) {',
    '    try {',
    '        if (!glasshouseSpeaker || v.level < 0) return glasshouseSpeakerClear();',
    '        glasshouseSpeakerLevel = Math.min(100, v.level % 1 === 0.5 ? v.level : Math.round(v.level));',
    '        var bar = glasshouseCompositorBar();',
    '        if (!bar) return;',
    '        bar.speakerLevel = glasshouseSpeakerLevel;',
    // A receiver\'s level is drawn as the TV\'s own would be: in Glasshouse\'s volume look where one is chosen, else as the Brightness bar.
    '        var style = glasshouseVolumeStyle !== "lg" ? glasshouseVolumeStyle : glasshouseOsdStyle;',
    '        bar.speakerStyle = style;',
    '        bar.speakerMuted = v.muted === true;',
    '        var age = Date.now() - (typeof v.at === "number" ? v.at : 0);',
    '        if (age >= 0 && age < ' + SPEAKER_FRESH_MS + ') bar.show(glasshouseSpeakerLevel, style, "volume", 100, v.muted === true);',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; speaker level not drawn");',
    '    }',
    '}',
    'function glasshouseBrightnessShow(level, press) {',
    '    if (!glasshouseOsd) return;',
    '    var bar = glasshouseCompositorBar();',
    '    try { if (bar && bar.show(level, glasshouseOsdStyle) === true) return; } catch (e) {}',
    '    if (press === glasshouseOsdPress) return;',
    '    glasshouseOsdPress = press;',
    '    try { applicationManager.launch(' + JSON.stringify(inputBarId) + ', JSON.stringify({ "glasshouse": "osd", "kind": "brightness", "level": level, "style": glasshouseOsdStyle, "blueGrey": glasshouseBlueGrey ? true : undefined, "black": glasshouseBlack ? true : undefined })); } catch (e) {}',
    '}'
  ].join('\n');
}

module.exports = {
  init: init,
  stop: stop,
  getBrightness: getBrightness,
  setSpeakerVolume: setSpeakerVolume,
  filterInit: filterInit,
  SPEAKER_KEY: SPEAKER_KEY,
  SPEAKER_FRESH_MS: SPEAKER_FRESH_MS,
  forgetStyle: forgetStyle,
  isStyle: isStyle,
  isVolumeStyle: isVolumeStyle,
  isHdr: isHdr,
  watchHdr: watchHdr,
  HDR_KEY: HDR_KEY,
  HDR_DIM: HDR_DIM,
  VOLUME_STYLES: VOLUME_STYLES,
  filterConfig: filterConfig,
  filterShow: filterShow,
  COMPOSITOR_BAR: COMPOSITOR_BAR,
  COMPOSITOR_BAR_QML: COMPOSITOR_BAR_QML,
  STYLES: STYLES,
  BACKLIGHT_IDLE_MS: BACKLIGHT_IDLE_MS
};
