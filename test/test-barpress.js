/**
 * test/test-barpress.js - a bar press its page never took is launched again,
 * with the same number, a few times, and only that press
 *
 * Strict ES5: runs on node 0.10 and 0.12.
 */

require('./fake-clock').install();
var assert = require('assert');
var barPress = require('../server/lib/barpress');

console.log('Running test-barpress.js ...');
var logs = [];
console.log = (function (log) { return function (m) { if (/^bar: /.test(String(m))) logs.push(String(m)); else log.apply(console, arguments); }; })(console.log);

var launched = [];
var under = 'com.webos.app.hdmi2';
var asked = [];
// As a B8 (webOS 4.4.3) lists what is on screen.
var CARD = { appId: 'com.webos.app.hdmi2', windowType: '_WEBOS_WINDOW_TYPE_CARD', windowGroup: false };
var windows = [CARD];
function overlay(id) { return { appId: id, windowType: '_WEBOS_WINDOW_TYPE_OVERLAY', windowGroup: false }; }
barPress.init({
  foreground: function () { return under; },
  luna: function (uri, payload, cb) {
    if (/getForegroundAppInfo$/.test(uri)) { asked.push(payload); return cb({ returnValue: true, foregroundAppInfo: windows }); }
    launched.push({ uri: uri, payload: payload });
    cb({ returnValue: true });
  },
  retryAtMs: [100, 200, 300]
});

function after(ms, fn) { setTimeout(fn, ms); }

// 0. A bar the TV keeps closing unused is left longer each time before it is loaded again.
(function () {
  var home = 'com.tvweb.homebar', input = 'com.tvweb.inputbar';
  function dropped() { barPress.loaded(home); return barPress.reloadAfter(home, 1200); }
  assert.deepEqual([dropped(), dropped(), dropped(), dropped(), dropped(), dropped()], [1200, 5000, 10000, 20000, 30000, 30000]);
  assert.strictEqual(barPress.reloadAfter(input, 300), 30000, 'the input bar waits as long as the others');
  assert.strictEqual(barPress.reloadAfter('com.tvweb.habar', 1200), 1200, 'one that was not dropped does not wait');

  // Opened since it loaded: closing it is not the TV dropping it.
  barPress.loaded(home);
  barPress.seen(home, 1);
  barPress.closed(home, 1);
  assert.strictEqual(barPress.reloadAfter(home, 1200), 1200);
  assert.strictEqual(barPress.reloadAfter(input, 300), 300);
  assert.deepEqual([dropped(), dropped()], [1200, 5000], 'counted from the start again');

  // The TV switched on, or a key set to it: counted afresh.
  barPress.fresh(home);
  assert.deepEqual([dropped(), dropped()], [1200, 5000]);

  // A press on any bar ends the wait for all of them.
  barPress.pressed('com.tvweb.habar', 1);
  barPress.seen('com.tvweb.habar', 1);
  barPress.closed('com.tvweb.habar', 1);
  assert.strictEqual(barPress.reloadAfter(input, 300), 300);
  console.log('  ✓ a bar the TV keeps closing unused waits longer each time, until one is used');
})();

// 0b. Preloads wait while another bar is opening or settling on screen.
(function () {
  var home = 'com.tvweb.homebar', settings = 'com.tvweb.settingsbar', input = 'com.tvweb.inputbar';
  assert.strictEqual(barPress.preloadWait(settings), 0, 'idle: no preload wait');
  barPress.pressed(home, 90);
  assert.strictEqual(barPress.preloadWait(settings), 400, 'defers while another bar launch is pending');
  assert.strictEqual(barPress.preloadWait(input), 400, 'defers inputbar preload while a bar launch is pending');
  barPress.seen(home, 90);
  assert.ok(barPress.preloadWait(settings) >= 100, 'defers briefly while the newly opened bar settles');
  assert.strictEqual(barPress.preloadWait(home), 0, 'does not defer for the bar already shown');
  barPress.closed(home, 90);
  assert.strictEqual(barPress.preloadWait(settings), 0, 'clears once the opened bar closes');
  console.log('  ✓ preloads defer while another bar is opening or settling');
})();

// 9. A Home press beside Glasshouse Home names the Home a further press opens. Held, it closes the Bar.
(function () {
  var home = 'com.tvweb.homebar';
  function noop() {}
  barPress.dismiss(home, function () { launched.push('went on'); });
  assert.deepEqual(launched, ['went on'], 'nothing to close');
  launched = [];
  barPress.seen(home, 2);
  barPress.dismiss(home, function () { launched.push('went on'); });
  assert.deepEqual(launched[0].payload, { id: home, params: { glasshouse: 'bar', close: true } });
  assert.strictEqual(launched[1], 'went on', 'closed first');
  launched = [];
  barPress.pressed(home, 3, 'com.webos.app.home');
  barPress.dismiss(home, noop);
  assert.strictEqual(launched.length, 1, 'closed on its way to the screen too');
  assert.strictEqual(barPress.waiting(home), null, 'and not sent again');
  barPress.closed(home, 3);
  launched = [];
  console.log('  ✓ a held Home closes the Bar its press opened, before going on');
})();

function besideHome(cb) {
  launched = [];
  barPress.pressed('com.tvweb.homebar', 60, 'com.webos.app.home');
  after(120, function () {
    assert.deepEqual(launched[0].payload.params, { glasshouse: 'bar', press: 60, repeat: true, home: 'com.webos.app.home' });
    launched = [];
    barPress.pressed('com.tvweb.homebar', 61, 'netflix');
    after(120, function () {
      assert.strictEqual(launched[0].payload.params.home, undefined, 'no app but Glasshouse Home\'s');
      barPress.seen('com.tvweb.homebar', 61);
      console.log('  ✓ a Home press sent again still names Glasshouse Home');
      cb();
    });
  });
}

// 8. Another overlay took the bar's place, as the Input bar does: left closed.
function replacedByOverlay() {
  launched = [];
  asked = [];
  windows = [CARD, overlay('com.tvweb.inputbar')];
  barPress.seen('com.tvweb.homebar', 50);
  barPress.exited('com.tvweb.homebar');
  after(400, function () {
    assert.deepEqual(asked, [{ extraInfo: true }]);
    assert.deepEqual(launched, [], 'not over the Input bar');
    // Its own window still listed, or no answer worth reading: opened again as before.
    windows = [CARD, overlay('com.tvweb.homebar')];
    barPress.seen('com.tvweb.homebar', 51);
    barPress.exited('com.tvweb.homebar');
    after(400, function () {
      windows = undefined;
      barPress.seen('com.tvweb.homebar', 52);
      barPress.exited('com.tvweb.homebar');
      after(400, function () {
        assert.deepEqual(launched.map(function (l) { return l.payload.params.press; }), [51, 52]);
        console.log('  ✓ not where another overlay took its place');
        console.log('ALL test-barpress.js assertions passed!\n');
        process.exit(0);
      });
    });
  });
}

// 7. A bar the TV closed just as it showed is opened again, once, with its press.
function reopening() {
  launched = [];
  barPress.seen('com.tvweb.homebar', 20);
  barPress.exited('com.tvweb.homebar');
  after(400, function () {
    assert.deepEqual(launched.map(function (l) { return [l.payload.id, l.payload.params.press]; }), [['com.tvweb.homebar', 20]]);
    // Opened again and closed by the TV again: left closed.
    barPress.seen('com.tvweb.homebar', 20);
    barPress.exited('com.tvweb.homebar');
    after(400, function () {
      assert.strictEqual(launched.length, 1, 'only once for a press');
      console.log('  ✓ a bar the TV closed as it showed is opened again with its press, once');

      // Closed by its page: stays closed, the word coming before or just after the app goes.
      launched = [];
      barPress.seen('com.tvweb.homebar', 21);
      barPress.closed('com.tvweb.homebar', 21);
      barPress.exited('com.tvweb.homebar');
      barPress.seen('com.tvweb.homebar', 22);
      barPress.exited('com.tvweb.homebar');
      after(100, function () { barPress.closed('com.tvweb.homebar', 22); });
      // The press that closed it, told after the close: not on screen.
      barPress.closed('com.tvweb.habar', 5);
      barPress.seen('com.tvweb.habar', 5);
      barPress.exited('com.tvweb.habar');
      after(400, function () {
        assert.deepEqual(launched, []);
        console.log('  ✓ a bar its page closed stays closed');

        // Another app opened over it, or up for longer: left closed.
        barPress.seen('com.tvweb.homebar', 23);
        under = 'netflix';
        barPress.exited('com.tvweb.homebar');
        after(400, function () {
          under = 'com.webos.app.hdmi2';
          barPress.seen('com.tvweb.homebar', 24);
          after(3100, function () {
            barPress.exited('com.tvweb.homebar');
            after(400, function () {
              assert.deepEqual(launched, []);
              console.log('  ✓ not where another app took its place, nor after its first 3 s');

              // Switching from one bar directly to the other: the first bar's exit is expected, not reopened.
              barPress.seen('com.tvweb.habar', 30);
              barPress.pressed('com.tvweb.homebar', 31);
              barPress.exited('com.tvweb.habar');
              barPress.seen('com.tvweb.homebar', 31);
              // Also where the first bar exits just before the second bar's press arrives.
              barPress.seen('com.tvweb.homebar', 32);
              barPress.exited('com.tvweb.homebar');
              after(100, function () {
                barPress.pressed('com.tvweb.habar', 33);
                barPress.seen('com.tvweb.habar', 33);
              });
              after(450, function () {
                assert.deepEqual(launched, []);
                assert.strictEqual(barPress.anyShown(), true, 'bar currently open reports anyShown true');
                barPress.closed('com.tvweb.habar', 33);
                assert.strictEqual(barPress.anyShown(), false, 'closing the bar clears anyShown');
                barPress.seen('com.tvweb.settingsbar', 40);
                assert.strictEqual(barPress.anyShown(), true, 'settingsbar reports anyShown true');
                barPress.closed('com.tvweb.settingsbar', 40);
                assert.strictEqual(barPress.anyShown(), false, 'closing settingsbar clears anyShown');
                console.log('  ✓ switching directly from one bar to the other does not reopen the first');
                replacedByOverlay();
              });
            });
          });
        });
      });
    });
  });
}

// 1. Only the bars' apps, and a press number.
assert.strictEqual(barPress.pressed('com.webos.app.home', 1), false);
assert.strictEqual(barPress.pressed('com.tvweb.homebar', 0), false);
assert.strictEqual(barPress.pressed('com.tvweb.homebar', '3'), false);
console.log('  ✓ only a bar\'s press, with its number, is kept');

// 2. Taken by its page: nothing more.
assert.strictEqual(barPress.pressed('com.tvweb.homebar', 4), true);
assert.strictEqual(barPress.seen('com.tvweb.homebar', 3), false, 'another number is not this press');
assert.strictEqual(barPress.seen('com.tvweb.homebar', 4), true);
after(400, function () {
  assert.deepEqual(launched, []);
  console.log('  ✓ a press its page took is not sent again');

  // 3. Never taken: sent again with its number, three times, then let go.
  barPress.pressed('com.tvweb.homebar', 5);
  after(150, function () {
    assert.deepEqual(launched, [{ uri: 'com.webos.applicationManager/launch',
                                  payload: { id: 'com.tvweb.homebar', params: { glasshouse: 'bar', press: 5, repeat: true } } }]);
    after(250, function () {
      assert.strictEqual(launched.length, 3);
      assert.strictEqual(barPress.waiting('com.tvweb.homebar'), null, 'given up');
      assert.strictEqual(logs.length, 2, logs.join('; '));
      console.log('  ✓ a press its page never took is sent again three times, then let go');

      // 4. Taken after the first resend: no more.
      launched = [];
      barPress.pressed('com.tvweb.habar', 6);
      after(150, function () {
        assert.strictEqual(launched.length, 1);
        assert.strictEqual(launched[0].payload.id, 'com.tvweb.habar');
        barPress.seen('com.tvweb.habar', 6);
        after(300, function () {
          assert.strictEqual(launched.length, 1);
          console.log('  ✓ it stops once the page takes it');

          // 5. A later press takes the place of one not yet taken; each bar apart.
          launched = [];
          barPress.pressed('com.tvweb.homebar', 7);
          barPress.pressed('com.tvweb.habar', 2);
          after(50, function () {
            barPress.pressed('com.tvweb.homebar', 8);
            barPress.seen('com.tvweb.habar', 2);
            after(400, function () {
              assert.deepEqual(launched.map(function (l) { return l.payload.params.press; }), [8, 8, 8]);
              console.log('  ✓ only the latest press is sent again, and each bar is its own');

              // 6. The page can say it took a press before the key filter tells of it.
              launched = [];
              barPress.seen('com.tvweb.homebar', 9);
              barPress.pressed('com.tvweb.homebar', 9);
              after(400, function () {
                assert.deepEqual(launched, []);
                assert.strictEqual(barPress.waiting('com.tvweb.homebar'), null);
                console.log('  ✓ a press the page took before the filter told of it is not sent again');
                besideHome(reopening);
              });
              return;
              console.log('ALL test-barpress.js assertions passed!\n');
              process.exit(0);
            });
          });
        });
      });
    });
  });
});
