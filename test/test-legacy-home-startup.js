'use strict';
var assert = require('assert');
var decide = require('../scripts/legacy-home-startup/legacy-home-start').decide;
var baseline = {
  major: 3, optIn: true, homeEnabled: true, savedAutoLaunch: null, uptime: 50,
  attempted: false, ready: true, reason: 'remoteKey', bootApp: 'com.webos.app.hdmi2',
  historyChanged: false, front: 'com.webos.app.hdmi2', appReady: true
};
function check(changes, expected) {
  var state = {};
  Object.keys(baseline).forEach(function (key) { state[key] = baseline[key]; });
  Object.keys(changes).forEach(function (key) { state[key] = changes[key]; });
  assert.strictEqual(decide(state), expected);
}
check({}, 'launch');
check({ major: 4 }, 'unsupported webOS');
check({ optIn: false }, 'disabled');
check({ homeEnabled: false }, 'disabled');
check({ savedAutoLaunch: 'off' }, 'owner selected auto launch off');
check({ uptime: 181 }, 'outside startup window');
check({ uptime: NaN }, 'outside startup window');
check({ uptime: -1 }, 'outside startup window');
check({ attempted: true }, 'already attempted this boot');
check({ ready: false }, 'wait');
check({ reason: 'timer' }, 'noninteractive or unknown power-on reason');
check({ reason: '' }, 'noninteractive or unknown power-on reason');
check({ bootApp: '' }, 'unknown boot input');
check({ historyChanged: true }, 'foreground changed after boot');
check({ front: 'example.media.player' }, 'foreground no longer matches boot input');
check({ front: 'com.webos.app.hdmi1' }, 'foreground no longer matches boot input');
check({ appReady: false }, 'wait');
console.log('legacy Home startup: 17 decision cases passed');
