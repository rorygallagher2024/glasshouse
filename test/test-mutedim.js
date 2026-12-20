/**
 * test/test-mutedim.js - the picture darkened while muted: the shade's own
 * follow(), run with stand-ins for its timer and animation, and the part of
 * the key filter that puts the shade in LG's full-screen view and takes it off
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var vm = require('vm');
var muteDim = require('../server/lib/mutedim');
var qmlcheck = require('../server/lib/qmlcheck');

console.log('Running test-mutedim.js ...');

(function shadeFollowsMute() {
  var body = /function follow\(\) \{[\s\S]*?\n {4}\}/.exec(muteDim.SHADE_QML);
  assert.ok(body, 'the shade has its follow()');
  var log = [];
  var sandbox = vm.createContext({
    muted: true,
    shade: { opacity: 0 },
    wait: { start: function () { log.push('wait'); }, stop: function () { log.push('no wait'); } },
    fade: { stop: function () { log.push('no fade'); } }
  });
  vm.runInContext(body[0], sandbox);
  vm.runInContext('follow()', sandbox);
  assert.strictEqual(log.pop(), 'wait', 'muted: waits before darkening');
  assert.strictEqual(sandbox.shade.opacity, 0, 'and is not dark yet');
  log.length = 0;
  sandbox.muted = false;
  sandbox.shade.opacity = 0.7;
  vm.runInContext('follow()', sandbox);
  assert.strictEqual(sandbox.shade.opacity, 0, 'unmuted: bright at once');
  assert.deepEqual(log.sort(), ['no fade', 'no wait'], 'with the wait and a fade under way stopped, and none started');
  console.log('  ✓ the shade waits after muting and clears at once on unmuting');
})();

(function shadeIsSafeToDraw() {
  var qml = muteDim.SHADE_QML;
  assert.strictEqual(qmlcheck.problem(qml, 5), null, 'nothing newer than webOS 5\'s QtQuick');
  assert.ok(/\n {4}enabled: false\n/.test(qml), 'it takes no pointer events');
  assert.ok(/onMutedChanged: follow\(\)/.test(qml) && /Component\.onCompleted: follow\(\)/.test(qml), 'followed from the start, also when made while muted');
  var to = Number(/property: "opacity"; to: ([\d.]+)/.exec(qml)[1]);
  assert.ok(to > 0 && to < 1, 'never fully black');
  console.log('  ✓ the shade never goes fully black and takes no input');
})();

(function filterPutsItInAndTakesItOff() {
  var made = [];
  var full = { children: [] };
  function item(name) {
    var it = { objectName: name, destroyed: 0 };
    it.destroy = function () {
      it.destroyed++;
      full.children = full.children.filter(function (k) { return k !== it; });
    };
    return it;
  }
  var container = item('baseContainer');
  var left = item(muteDim.SHADE);
  full.children = [container, left];
  var warned = [];
  var sandbox = vm.createContext({
    console: { warn: function (m) { warned.push(m); } },
    views: { fullscreen: full },
    Qt: { createQmlObject: function (qml, parent, name) {
      assert.strictEqual(qml, muteDim.SHADE_QML);
      assert.strictEqual(parent, full, 'in the view of apps and inputs, under LG\'s menus and mute icon');
      var it = item(name);
      made.push(it);
      full.children.push(it);
      return it;
    } }
  });
  vm.runInContext(muteDim.filterSource(), sandbox);
  vm.runInContext('function cfg(value) {\n' + muteDim.filterConfig() + '\n}', sandbox);
  vm.runInContext('cfg({})', sandbox);
  assert.strictEqual(left.destroyed, 1, 'one left by an earlier filter is taken off, though the setting is off');
  assert.strictEqual(made.length, 0, 'and none is made');
  vm.runInContext('cfg({ muteDim: true })', sandbox);
  vm.runInContext('cfg({ muteDim: true })', sandbox);
  assert.strictEqual(made.length, 1, 'made once, and kept as other keys change');
  vm.runInContext('cfg({})', sandbox);
  assert.strictEqual(made[0].destroyed, 1, 'taken off when switched off');
  assert.deepEqual(full.children, [container], 'LG\'s own containers are left alone');
  assert.strictEqual(container.destroyed, 0);
  vm.runInContext('cfg({ muteDim: true })', sandbox);
  assert.strictEqual(made.length, 2, 'and made again');
  assert.deepEqual(warned, []);
  console.log('  ✓ the filter makes one shade in LG\'s full-screen view, and takes it off again');
})();

(function filterSurvivesAnotherCompositor() {
  var warned = 0;
  var sandbox = vm.createContext({ console: { warn: function () { warned++; } } });
  vm.runInContext(muteDim.filterSource(), sandbox);
  vm.runInContext('glasshouseMuteDimSet(true)', sandbox);
  assert.strictEqual(warned, 0, 'no views (webOS 4): nothing drawn, nothing said');
  sandbox.views = { fullscreen: { children: [] } };
  sandbox.Qt = { createQmlObject: function () { throw new Error('module "WebOSCompositorBase" is not installed'); } };
  vm.runInContext('glasshouseMuteDimSet(true)', sandbox);
  assert.strictEqual(warned, 1, 'a shade that cannot be made is logged, and the keys still work');
  console.log('  ✓ a compositor that cannot hold the shade is left as it is');
})();

console.log('test-mutedim.js passed');
