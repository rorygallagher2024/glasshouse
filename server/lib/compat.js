'use strict';
/*
 * lib/compat.js - which webOS versions each feature has been tried on
 *
 * One table for the features whose support depends on the TV's webOS
 * version, read by the modules that offer them and by the docs' compatibility
 * table (test-compat.js keeps the two the same). Each version is one of:
 *
 *   tried        reported working: offered with no warning
 *   untried     no report either way: offered, with a warning and links to
 *               report that it works or that it does not
 *   unsupported known not to work, for the reason given: not offered
 *
 * A test report moves a version into `tried` here; docs/features-by-version.md says
 * why each `from` and `upTo` is where it is, with what was found on the TV. Features whose failure can
 * need the TV unplugged (custom screen savers on webOS 12 and later, tile
 * hiding) are not in this table: they keep their own confirmation.
 *
 * Strict ES5: runs on node 0.12 (0.10 on webOS 2).
 */
var msg = require('./say').msg;

var REPO = 'https://github.com/rorygallagher2024/glasshouse';

var FEATURES = {
  // Glasshouse Home, and the launchers that take its place: Glasshouse
  // Minimal and a custom launcher. No version is known not to run it.
  home: {
    title: 'Glasshouse Home',
    tried: [2, 3, 4, 5, 6, 7, 9, 10, 11]
  },
  // The input bar and Glasshouse Settings: overlay apps opened by the remote key
  // filter, which webOS 2 and 3 do not have and which, from webOS 11, cannot hand
  // a key to an app of Glasshouse's own. One entry, as both open the same way;
  // a report names the one it came from.
  inputBar: {
    title: 'The input bar and Glasshouse Settings',
    parts: ['The input bar', 'Glasshouse Settings'],
    tried: [4, 5, 6, 7, 9, 10],
    from: 4,
    upTo: 10,
    tooOld: function () {
      return msg('srv.compat.bar.old', 'webOS 2 and 3 have no remote key filters, which open the input bar.');
    },
    tooNew: function () {
      return msg('srv.compat.bar.new', 'From webOS 11 the remote\'s keys are LG\'s own, and cannot open an app of Glasshouse\'s.');
    }
  },
  // Glasshouse Bar opens as the input bar does, and on webOS 2 from the Magic
  // Remote's Home button, taken before LG's ribbon (lib/homerelay).
  homeBar: {
    title: 'Glasshouse Bar',
    tried: [2, 4, 5, 6, 7, 9, 10],
    from: 2,
    upTo: 10,
    not: [3],
    tooOld: function () { return FEATURES.inputBar.tooOld(); },
    tooNew: function () { return FEATURES.inputBar.tooNew(); }
  },
  // One-shot luna calls through LG's palmbus binding (lib/palmbus.js): on by
  // default where tried, offered with a switch elsewhere. Never refused: where
  // the binding is not there, calls stay with luna-send.
  palmbus: {
    title: 'Faster communication with the TV (palmbus)',
    tried: [2, 4, 5, 6, 7, 9, 10, 11]
  },
  // LG's HDMI and Live TV apps closed while not on screen (lib/inputapps.js).
  // The module itself asks the TV whether closing them lasts; a C2 (webOS 9) loads them again.
  inputApps: {
    title: 'Closing LG\'s input apps when not in use',
    tried: [4]
  }
};

/*
 * Whether a bar's page can be loaded ahead of its first press. webOS 2 (a
 * 55EG910V, 2.2.3) puts an overlay app that is only being loaded in front, so
 * it took Live TV's number buttons, and closed another bar in use.
 */
function loadsAhead(version) { return major(version) !== 2; }

/*
 * Whether the Appearance tab offers Animations. An overlay moves in while its
 * window is still coming up. Smooth on an OLED48C31LA (webOS 11.2.0) and an
 * OLED48CX8LC (5.6.2), with a few dropped frames on webOS 4, and choppy and
 * slower to use on a C2 (9.2.2). Only versions where it was seen to run well.
 */
function animates(version) { var m = major(version); return m === 4 || m === 5 || m >= 11; }

/*
 * Whether LG's notices can take the bars' look (lib/levelbar.js). webOS 4 has
 * no such style in its toast view, and webOS 11's key filters run outside the
 * compositor. Tried on a C2 (9.2.2).
 */
function stylesNotices(version) { var m = major(version); return m >= 5 && m <= 10; }

function major(version) {
  var m = parseInt(String(version || ''), 10);
  return isNaN(m) ? null : m;
}

// 'tried', 'untried' or 'unsupported'. A version not known yet is untried.
function standing(id, version) {
  var f = FEATURES[id];
  var m = major(version);
  if (!f || m === null) return 'untried';
  if (m < f.from || (f.upTo !== undefined && m > f.upTo) || (f.not && f.not.indexOf(m) !== -1)) return 'unsupported';
  return f.tried.indexOf(m) !== -1 ? 'tried' : 'untried';
}

/*
 * A new GitHub issue with what the person sees filled in: the feature, the
 * webOS version, the model and firmware, and Glasshouse's version. Nothing is
 * sent unless they submit it. `part` names which of a feature's parts the
 * report is about (one of its `parts`), where it has several.
 */
function issueUrl(id, works, tv, part) {
  var f = FEATURES[id];
  tv = tv || {};
  var name = part || f.title;
  var where = 'webOS ' + (tv.webos || '?') + (tv.model ? ' (' + tv.model + ')' : '');
  // A report about one part names it alone; the whole of a feature with parts is plural.
  var plural = !part && !!f.parts;
  var title = name + (works ? (plural ? ' work on ' : ' works on ') : (plural ? ' do not work on ' : ' does not work on ')) + where;
  var body = details(id, tv, part) + '\n\n' + (works ? 'What I tried, and it worked:' : 'What happened:') + '\n';
  return REPO + '/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
}

// What a report says about the TV, as the issue's body opens with it and as
// the dashboard copies it for someone without a GitHub account.
function details(id, tv, part) {
  tv = tv || {};
  var lines = [
    'Feature: ' + (part || FEATURES[id].title),
    'webOS: ' + (tv.webos || '?'),
    'Model: ' + (tv.model || '?'),
    'Firmware: ' + (tv.firmware || '?'),
    'Glasshouse: ' + (tv.glasshouse || '?')
  ];
  // What the feature itself found on the TV, where it has something to add.
  if (tv.extra) lines.push(String(tv.extra));
  return lines.join('\n');
}

/*
 * What a dashboard needs to offer a feature on this TV: its standing, the
 * reason where it is not offered, and the links to report it where it is
 * untried. tv: { webos, model, firmware, glasshouse }; part as for issueUrl.
 */
function info(id, tv, part) {
  tv = tv || {};
  var f = FEATURES[id];
  var s = standing(id, tv.webos);
  var out = { standing: s, webos: tv.webos || null };
  if (s === 'unsupported') {
    var m = major(tv.webos);
    out.reason = f.upTo !== undefined && m > f.upTo ? f.tooNew() : f.tooOld();
  }
  if (s === 'untried') out.report = { problem: issueUrl(id, false, tv, part), works: issueUrl(id, true, tv, part), details: details(id, tv, part) };
  return out;
}

module.exports = { FEATURES: FEATURES, standing: standing, info: info, issueUrl: issueUrl, details: details, loadsAhead: loadsAhead, animates: animates, stylesNotices: stylesNotices, REPO: REPO };
