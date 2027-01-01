/**
 * test/test-tuner-subtitles.js - the TV's own subtitles for a channel in the
 * page's player (lib/tuner-subtitles), with an OLED55C8's answers (webOS 4.4.3)
 */
var assert = require('assert');
var subtitles = require('../server/lib/tuner-subtitles');

console.log('Running test-tuner-subtitles.js ...');

var media = '9cc795aF1e8def66ad8899574Eb2BAd', calls = [], answers = {}, said = [], settings = {};
subtitles.init({ luna: function (uri, params, cb) {
  var name = uri.split('/')[1];
  assert.strictEqual(uri.split('/')[0], name === 'getSystemSettings' ? 'com.webos.service.settings' : 'com.webos.service.utp.subtitle');
  calls.push([name, params]);
  if (name === 'getSystemSettings') return cb({ returnValue: true, settings: settings[params.category] });
  cb(answers.hasOwnProperty(name) ? answers[name] : { returnValue: true });
} });
function say(r) { said.push(r); }

answers.getSubtitleList = { returnValue: true, subtitleCount: 1, currentSubtitleId: 1, broadcastId: media, subtitle: [
  { subtitleIndex: 0, subtitleRatio: '', subtitleLanguage: 'Finnish', isHearingImpaired: false, isTeletext: false, translatedSubtitleLanguage: 'suomi', subtitleId: 1 },
  { subtitleLanguage: 'Klingon', isHearingImpaired: true, isTeletext: true, subtitleId: 2 }, { subtitleLanguage: 'No id' }] };
subtitles.list(media, say);
assert.deepEqual(calls.pop(), ['getSubtitleList', { broadcastId: media }]);
assert.deepEqual(said.pop(), { ok: true, text: [{ id: 1, lang: 'fin', label: 'Suomi', hoh: false, txt: false },
  { id: 2, lang: 'klingon', label: 'Klingon', hoh: true, txt: true }] });

function own(caption, option) {
  settings = { caption: caption, option: option };
  subtitles.listWithOwn(media, say);
  return said.pop().own;
}
function sub(id, lang, hoh) { return { subtitleId: id, subtitleLanguage: lang, isHearingImpaired: hoh }; }
answers.getSubtitleList = { returnValue: true, subtitle: [sub(1, 'Swedish', false), sub(2, 'Finnish', true), sub(3, 'Finnish', false), sub(4, 'German', true)] };
var finnish = { subtitleLanguageFirst: 'fin', subtitleLanguageSecond: 'swe' };
assert.strictEqual(own({ captionEnable: 'on', hardOfHearing: 'off' }, finnish), 3);
assert.strictEqual(own({ captionEnable: 'on', hardOfHearing: 'on' }, finnish), 2);
assert.strictEqual(own({ captionEnable: 'on', hardOfHearing: 'off' }, { subtitleLanguageFirst: 'eng', subtitleLanguageSecond: 'swe' }), 1, 'the second language');
assert.strictEqual(own({ captionEnable: 'on', hardOfHearing: 'off' }, { subtitleLanguageFirst: 'deu' }), 4, 'by either code');
assert.strictEqual(own({ captionEnable: 'off' }, finnish), null, 'subtitles off on the TV');
assert.strictEqual(own(undefined, undefined), null, 'a TV without the settings');
console.log('  \u2713 the one the TV\u2019s own settings pick');

answers.getSubtitleList = { returnValue: false };
subtitles.list(media, say);
assert.deepEqual(said.pop(), { ok: false, text: [] }, 'a TV without the service');
console.log('  \u2713 the list, by the codes internet channels use');

calls = [];
subtitles.show(media, 1, '', say);
subtitles.show(media, null, '', say);
assert.deepEqual(calls, [['setSubtitle', { broadcastId: media, subtitleId: 1 }], ['enableSubtitle', { pipelineId: media }], ['disableSubtitle', { pipelineId: media }]]);
assert.deepEqual(said, [{ ok: true }, { ok: true }]);
calls = [];
said = [];
answers.setSubtitle = { returnValue: false };
subtitles.show(media, 7, '', say);
assert.strictEqual(calls.length, 1, 'one the channel does not have is not switched on');
subtitles.show('not an id', 1, '', say);
subtitles.show(media, '1', '', say);
subtitles.show(media, undefined, '', say);
assert.strictEqual(calls.length, 1);
assert.deepEqual(said, [{ ok: false }, { ok: false }, { ok: false }, { ok: false }]);
console.log('  \u2713 one shown, and none');

// From webOS 5 the remote is kept with the app first, or they stay off.
var kept = [], agrees = true;
subtitles.init({ webosVersion: '9.2.2', luna: function (uri, params, cb) { calls.push([uri.split('/')[1], params]); cb({ returnValue: true }); },
  keepWithOwner: function (app, cb) { kept.push([app, calls.length]); cb(agrees); } });
calls = [];
said = [];
subtitles.show(media, 1, 'com.tvweb.iptv', say);
assert.deepEqual(kept, [['com.tvweb.iptv', 1]], 'before they are switched on');
assert.strictEqual(calls[1][0], 'enableSubtitle');
agrees = false;
subtitles.show(media, 1, 'com.webos.app.home', say);
subtitles.show(media, 1, 'com.example', say);
subtitles.show(media, null, 'com.tvweb.iptv', say);
assert.deepEqual(calls.slice(2).map(function (c) { return c[0]; }), ['setSubtitle', 'setSubtitle', 'disableSubtitle']);
assert.strictEqual(kept.length, 2, 'asked for an app with the layers only');
assert.deepEqual(said, [{ ok: true }, { ok: false }, { ok: false }, { ok: true }]);
console.log('  \u2713 the remote stays with the player');

console.log('test-tuner-subtitles.js passed');
