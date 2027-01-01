'use strict';
/**
 * test/test-keyboard-backspace.js - Backspace in the empty dashboard keyboard
 * box forwards a single-character deletion via sendText instead of triggering
 * the page's Back navigation shortcut.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-keyboard-backspace.js ...');

var src = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ui', 'controls.js'), 'utf8');
var match = src.match(/function kbIgnoreBackspaceInEmptyBox\([\s\S]*?\n\}/);
assert.ok(match, 'kbIgnoreBackspaceInEmptyBox found in server/assets/ui/controls.js');

var sent = [];
var routes = [];
var reply = { ok: true, method: 'ime' };

var ctx = {
  kbSend: function (action, value) {
    sent.push({ action: action, value: value });
    var current = reply;
    return {
      then: function (fn) {
        if (fn) { fn(current); }
        return { catch: function () {} };
      }
    };
  },
  renderKeyboardRoute: function (method) {
    routes.push(method);
  }
};
vm.runInNewContext(match[0], ctx);

function makeEvent(overrides) {
  var ev = {
    key: 'Backspace',
    isComposing: false,
    target: { value: '' },
    prevented: false,
    stopped: false,
    preventDefault: function () { ev.prevented = true; },
    stopPropagation: function () { ev.stopped = true; }
  };
  if (overrides) {
    Object.keys(overrides).forEach(function (k) { ev[k] = overrides[k]; });
  }
  return ev;
}

// 1. Non-Backspace key is ignored
var evKey = makeEvent({ key: 'a' });
ctx.kbIgnoreBackspaceInEmptyBox(evKey);
assert.strictEqual(evKey.prevented, false);
assert.strictEqual(sent.length, 0);

// 2. Backspace during composition is ignored
var evComp = makeEvent({ isComposing: true });
ctx.kbIgnoreBackspaceInEmptyBox(evComp);
assert.strictEqual(evComp.prevented, false);
assert.strictEqual(sent.length, 0);

// 3. Backspace in non-empty box is left to input handler
var evText = makeEvent({ target: { value: 'hi' } });
ctx.kbIgnoreBackspaceInEmptyBox(evText);
assert.strictEqual(evText.prevented, false);
assert.strictEqual(sent.length, 0);

// 4. Backspace in empty box suppresses Back shortcut and sends replace: 1
var evEmpty = makeEvent();
ctx.kbIgnoreBackspaceInEmptyBox(evEmpty);
assert.strictEqual(evEmpty.prevented, true, 'prevents default Back navigation');
assert.strictEqual(evEmpty.stopped, true, 'stops propagation to page shortcut');
assert.deepEqual(sent, [{ action: 'sendText', value: { text: '', replace: 1, full: '' } }]);

setTimeout(function () {
  assert.deepEqual(routes, ['ime'], 'updates keyboard route hint');
  // 5. method === 'none' still updates route hint
  reply = { ok: false, method: 'none' };
  ctx.kbIgnoreBackspaceInEmptyBox(makeEvent());
  setTimeout(function () {
    assert.deepEqual(routes, ['ime', 'none']);
    console.log('  \u2713 empty-box Backspace forwards delete without sending Back');
    console.log('ALL test-keyboard-backspace.js assertions passed!');
  }, 10);
}, 10);
