'use strict';

var assert = require('assert');
var vm = require('vm');
var barSpinner = require('../server/lib/barspinner');

function runHarness(opts) {
  opts = opts || {};
  var created = 0;
  var armed = [];
  var destroyed = 0;
  var existing = opts.existing ? [{ objectName: barSpinner.SPINNER, destroy: function () { destroyed++; } }] : [];
  var host = { children: existing };
  var sandbox = {
    global: {
      isForegroundApp: function (id) { return id === opts.front; }
    },
    views: opts.noViews ? undefined : { starfishVolume: { parent: host } },
    Qt: {
      createQmlObject: function (qml, parent, name) {
        assert.ok(qml.indexOf('import QtQuick 2.4') === 0, 'valid QtQuick header');
        assert.strictEqual(parent, host, 'attached to volume view parent');
        assert.strictEqual(name, barSpinner.SPINNER);
        created++;
        return {
          checkFront: null,
          arm: function (id, place) { armed.push({ id: id, place: place }); }
        };
      }
    }
  };
  vm.runInNewContext(barSpinner.filterSource('com.tvweb.settingsbar'), sandbox);
  return {
    show: sandbox.glasshouseBarSpinnerShow,
    front: sandbox.glasshouseBarSpinnerFront,
    created: function () { return created; },
    destroyed: function () { return destroyed; },
    armed: armed
  };
}

// Arms right-middle for Settings bar and bottom-centre for other bars, reusing one QML item.
var h = runHarness({ existing: true });
h.show('com.tvweb.settingsbar');
h.show('com.tvweb.homebar');
h.show('com.tvweb.inputbar');
assert.strictEqual(h.destroyed(), 1, 'cleans up stale spinner item on first create');
assert.strictEqual(h.created(), 1, 'reuses the QML item across launches');
assert.deepEqual(h.armed, [
  { id: 'com.tvweb.settingsbar', place: 'right' },
  { id: 'com.tvweb.homebar', place: 'bottom' },
  { id: 'com.tvweb.inputbar', place: 'bottom' }
]);
console.log('  ✓ arms right for Settings bar and bottom for other bars, reusing one QML item');

// Skips when the target bar is already in front (closing toggle).
var f = runHarness({ front: 'com.tvweb.settingsbar' });
assert.strictEqual(f.front('com.tvweb.settingsbar'), true);
f.show('com.tvweb.settingsbar');
assert.strictEqual(f.created(), 0, 'does not create QML when bar is already in front');
assert.deepEqual(f.armed, []);
console.log('  ✓ skips when the target bar is already in front');

// No-ops cleanly when the compositor has no starfishVolume view (webOS 4).
var n = runHarness({ noViews: true });
n.show('com.tvweb.homebar');
assert.strictEqual(n.created(), 0);
assert.deepEqual(n.armed, []);
console.log('  ✓ no-ops safely when views.starfishVolume is absent');

// Canvas repaints on size/visibility changes and preserves compositor scale transform.
assert.ok(barSpinner.SPINNER_QML.indexOf('onWidthChanged: requestPaint()') !== -1, 'repaints ring on width change');
assert.ok(barSpinner.SPINNER_QML.indexOf('onVisibleChanged: if (visible) requestPaint()') !== -1, 'repaints ring on show');
assert.ok(barSpinner.SPINNER_QML.indexOf('interval: 400') !== -1, 'waits 400 ms so warm opens do not flash the spinner');
assert.strictEqual(barSpinner.SPINNER_QML.indexOf('.reset()'), -1, 'does not reset Canvas transform');
console.log('  ✓ ring Canvas repaints on size/visibility changes without resetting transform');

console.log('test-barspinner.js passed');
