/*
 * test/test-bose-wake.js - which screen changes renew the Bose sign-in
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var source = fs.readFileSync(path.join(__dirname, '..', 'server', 'tvweb.js'), 'utf8');
var from = source.indexOf('var pictureOn = false;');
var to = source.indexOf('\n}\n', source.indexOf('function pictureOnChanged(raw) {', from));
assert(from !== -1 && to > from, 'pictureOnChanged is in tvweb.js');

// How many renewals each state brought, from the server's start.
function renewals(states) {
  var count = 0;
  function nothing() {}
  var changed = vm.runInNewContext(source.slice(from, to + 2) + '\npictureOnChanged', {
    power: require('../server/lib/power'),
    updateAsk: {onWake: nothing},
    autoUpdate: {onWake: nothing, onOff: nothing},
    os: {uptime: function () { return 9999; }},
    boseNotice: {onWake: nothing},
    boseSetup: {target: function () { return {onWake: function () { count++; }}; }},
    networkVolume: {woke: nothing},
    speakerBar: {checkNetwork: nothing}
  });
  return states.map(function (state) {
    count = 0;
    changed(state);
    return count;
  });
}

assert.deepEqual(renewals(['Active', 'Active Standby', 'Active']), [0, 0, 1], 'the start renews by itself');
assert.deepEqual(renewals(['Active Standby', 'Active', 'Active']), [0, 1, 0], 'started in Active Standby');
assert.deepEqual(renewals(['Active', 'Screen Saver', 'Active']), [0, 0, 0], 'a screen saver ending is no wake');
console.log('test-bose-wake.js passed');
