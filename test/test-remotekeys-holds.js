/**
 * test/test-remotekeys-holds.js - What holding a button does: kept beside its
 * press, acted on by the key filter once the button has been down long
 * enough, with a short press then done on the way up, LG's own included; and
 * a button with no hold set still acts as soon as it goes down
 *
 * Strict ES5: runs on node 0.12.
 */
require('./fake-clock').install();
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var rk = require('../server/lib/remotekeys');

console.log('Running test-remotekeys-holds.js ...');

var dir = path.join(os.tmpdir(), 'tvweb-remotekeys-holds-' + process.pid);
var stateDir = path.join(dir, 'state'), filtersDir = path.join(dir, 'KeyFilters');
[dir, stateDir, filtersDir].forEach(function (d) { fs.mkdirSync(d); });
fs.writeFileSync(path.join(filtersDir, 'all.js'), 'case Qt.Key_1: case WebOS.Key_webOS_Netflix: case WebOS.Key_webOS_Voice: case WebOS.Key_webOS_Red: case WebOS.Key_webOS_Settings: case WebOS.Key_webOS_Search: case WebOS.Key_webOS_TVGuide: case WebOS.Key_webOS_ProgramList: case WebOS.Key_webOS_InputSource: case Qt.Key_Video:');
var TABLE = path.join(dir, 'lg');
fs.writeFileSync(TABLE, [
  '<IR_KEY_NETFLIX> = 1045; // Qt::Key_webOS_Netflix=0x01200028',
  '<RF_KEY_VOICE>   =  436; // Qt::Key_webOS_Voice=0x01200034',
  '<IR_KEY_RED>     =  406; // Qt::Key_webOS_Red=0x01200011',
  '<IR_KEY_MENU>    =  147; // Qt::Key_webOS_Settings=0x01200004',
  '<IR_KEY_GUIDE>   =  370; // Qt::Key_webOS_TVGuide=0x01200039',
  '<IR_KEY_TV_VIDEO> = 249; // Qt::Key_webOS_InputSource=0x01200042',
  '<IR_KEY_INPUT_HUB> = 1031; // Qt::Key_Video=0x010000f3',
  '<IR_KEY_PRLIST>  =  795; // Qt::Key_webOS_ProgramList=0x01200056'
].join('\n'));
var MAP = path.join(stateDir, 'remotekeys.json');
var APPS = [{ id: 'netflix', title: 'Netflix', visible: true }, { id: 'youtube', title: 'YouTube', visible: true }];

var tv = { chain: [{ file: '/lg.js', handler: 'handleHotkeys' }], keys: undefined };
function luna(uri, params, cb) {
  var r = { returnValue: true };
  if (uri === 'com.webos.service.config/getConfigs') {
    r.configs = {};
    r.configs[rk.CONFIG_KEY] = tv.chain.slice();
  } else if (uri === 'com.webos.service.config/setConfigs') {
    if (params.configs[rk.CONFIG_KEY]) tv.chain = params.configs[rk.CONFIG_KEY];
    if (params.configs[rk.MAP_KEY]) {
      tv.keys = params.configs[rk.MAP_KEY];
      if (keysWritten) process.nextTick(keysWritten);
    }
  } else if (uri === 'com.webos.applicationManager/listApps') r.apps = APPS;
  else if (uri === 'com.webos.applicationManager/getAppInfo') r.returnValue = false;
  process.nextTick(function () { cb(r); });
}
var keysWritten = null;
var injected = [];
var barOn = [];
var paired = null, guideOn = false;
var options = { luna: luna, inputNames: { hdmi1: 'HDMI 1' }, stateDir: stateDir, filtersDir: filtersDir, keyTablePath: TABLE,
  homeGuide: function () { return guideOn; }, homeIsGlasshouse: function () { return true; },
  pairedRemote: function () { return paired; },
  detectRemotes: function (cb) { cb({ auto: paired ? [paired] : [], detected: [] }); },
  injectKey: function (code, cb) { injected.push(code); cb(true); }, haVoiceAvailable: function () { return true; },
  settingsBarAllowed: function () { return true; }, settingsBarApp: function (action, cb) { barOn.push(action); cb({ ok: true }); } };
rk.init(options);

// The filter as the compositor runs it, its timers fired by hand.
function loadFilter() {
  var out = { launched: [], params: [], sent: [], posts: [], timers: {} }, subscribed, powerCb, n = 0;
  var ctx = {
    genericTimer: {
      set: function (ms, fn) { out.timers[++n] = { ms: ms, fn: fn }; return n; },
      cancel: function (id) { delete out.timers[id]; }
    },
    WebOS: { Key_webOS_Netflix: 1, Key_webOS_Voice: 2, Key_webOS_Red: 3, Key_webOS_Settings: 4, Key_webOS_TVGuide: 5, Key_webOS_ProgramList: 6, Key_webOS_InputSource: 8 },
    Qt: { Key_Super_L: 100, Key_1: 11, Key_0: 10, Key_Option: 7, Key_Video: 9 },
    KeyPolicy: { NextPolicy: 'next', Accepted: 'accepted' },
    lunaCall: {
      subscribe: function (service, method, payload, cb) {
        if (method === '/power/getPowerState') powerCb = cb;
        else if (JSON.parse(payload).configNames[0] === rk.MAP_KEY) subscribed = cb;
      },
      send: function (service, method, payload) { out.sent.push(service + method + ' ' + payload); }
    },
    XMLHttpRequest: function () {
      this.open = function (m, url) { this.url = url; };
      this.setRequestHeader = function () {};
      this.send = function (body) { out.posts.push(this.url.replace(/^.*\/api/, '/api') + ' ' + body); };
    },
    global: { isForegroundApp: function (id) { return out.front === id; } },
    applicationManager: { launch: function (id, params) { out.launched.push(id); out.params.push(JSON.parse(params)); } },
    console: { info: function () {}, warn: function (s) { throw new Error(s); } }
  };
  vm.runInNewContext(rk.filterSource() + '\nthis.handler = ' + rk.HANDLER + '; this.init = init;', ctx);
  ctx.init();
  out.timers = {};
  out.tell = function (value) {
    var configs = {};
    configs[rk.MAP_KEY] = value;
    subscribed(JSON.stringify({ returnValue: true, configs: configs }));
  };
  out.tell(tv.keys);
  powerCb(JSON.stringify({ state: 'Active' }));
  out.down = function (key, repeat) { return ctx.handler(key, true, !!repeat); };
  out.up = function (key) { return ctx.handler(key, false, false); };
  out.held = function () { Object.keys(out.timers).forEach(function (id) { var t = out.timers[id]; delete out.timers[id]; t.fn(); }); };
  return out;
}

var steps = [];
function step(name, fn) { steps.push([name, fn]); }
function run(i) {
  if (i >= steps.length) return console.log('test-remotekeys-holds.js passed');
  steps[i][1](function () { console.log('  ✓ ' + steps[i][0]); run(i + 1); });
}
function set(key, action, id, hold, then) {
  rk.setRemoteKey(key, action, id, function (r) { then(r); }, hold);
}
function ok(r) { assert.strictEqual(r.ok, true, r.error); }

step('a button can be given a hold, but not the microphone or numbers 1 to 9 while LG has them, nor one whose code is unknown', function (next) {
  rk.getRemoteKeys(function (r) {
    var by = {};
    r.keys.forEach(function (k) { by[k.key] = k.hold; });
    assert.deepEqual(by.netflix, { id: '', opens: '' });
    assert.ok(by.red && by.settings && by.num0);
    assert.ok(!by.voice && !by.num1);
    assert.deepEqual(r.choices.filter(function (c) { return c.pressOnly; }).map(function (c) { return c.id; }).sort(),
      ['action:brightnessDown', 'action:brightnessUp', 'action:haVoice', 'media:down', 'media:left', 'media:right', 'media:up', 'media:volumeDown', 'media:volumeUp']);
    set('voice', 'open', 'youtube', true, function (r2) {
      assert.strictEqual(r2.ok, false);
      set('netflix', 'open', 'action:brightnessUp', true, function (r3) { assert.strictEqual(r3.ok, false); next(); });
    });
  });
});

step('with only a hold set, a short press is handed back to LG and a long one does what was chosen', function (next) {
  set('netflix', 'open', 'youtube', true, function (r) {
    ok(r);
    assert.deepEqual(JSON.parse(fs.readFileSync(MAP, 'utf8')).holds, { netflix: 'youtube' });
    assert.deepEqual(tv.keys, { keys: {}, holds: { netflix: 'youtube' }, holdCodes: { netflix: 1037 } });
    var f = loadFilter();
    // Held: once, however long, and nothing more on the way up.
    assert.strictEqual(f.down(1), 'accepted');
    assert.deepEqual(f.launched, []);
    assert.strictEqual(f.timers[Object.keys(f.timers)[0]].ms, 600);
    assert.strictEqual(f.down(1, true), 'accepted');
    f.held();
    assert.deepEqual(f.launched, ['youtube']);
    assert.strictEqual(f.up(1), 'accepted');
    assert.deepEqual([f.launched.length, f.posts.length], [1, 0]);
    // Let go sooner: the server presses it again, and the filter lets that press and release through.
    f.down(1); f.up(1); f.held();
    assert.deepEqual(f.launched, ['youtube']);
    assert.deepEqual(f.posts, ['/api/remotekeys/handback {"code":1037}']);
    assert.deepEqual([f.down(1), f.up(1)], ['next', 'next']);
    assert.strictEqual(f.down(1), 'accepted', 'the next press of the remote is kept again');
    next();
  });
});

step('the server presses again only a button with a hold, and the remote\'s listener skips that press once', function (next) {
  rk.handBackFromFilter(1038, function (r) {
    assert.strictEqual(r.ok, false);
    rk.handBackFromFilter(1037, function (r2) {
      ok(r2);
      assert.deepEqual(injected, [1037]);
      assert.deepEqual([rk.wasHandedBack(1038), rk.wasHandedBack(1037), rk.wasHandedBack(1037)], [false, true, false]);
      next();
    });
  });
});

step('with both set, each does its own, and a button with no hold still acts as it goes down', function (next) {
  set('netflix', 'open', 'com.webos.app.hdmi1', false, function (r) {
    ok(r);
    set('red', 'open', 'youtube', false, function (r2) {
      ok(r2);
      var f = loadFilter();
      f.down(1);
      assert.deepEqual(f.launched, []);
      f.up(1);
      assert.deepEqual(f.launched, ['com.webos.app.hdmi1']);
      f.down(1); f.held(); f.up(1);
      assert.deepEqual(f.launched, ['com.webos.app.hdmi1', 'youtube']);
      assert.strictEqual(f.posts.length, 0);
      f.down(3);
      assert.strictEqual(f.launched.length, 3, 'Red has no hold: its press does not wait');
      assert.deepEqual(Object.keys(f.timers), []);
      next();
    });
  });
});

step('a low code goes through the TV\'s own service, and Screen off waits for the button to be let go', function (next) {
  set('settings', 'open', 'action:screenOff', true, function (r) {
    ok(r);
    var f = loadFilter();
    f.down(4); f.up(4);
    assert.deepEqual(f.sent, ['com.webos.service.networkinput/test/sendKeyCode {"keyCode":139}']);
    assert.deepEqual([f.down(4), f.up(4)], ['next', 'next']);
    f.down(4); f.held();
    assert.strictEqual(f.sent.length, 1);
    f.up(4);
    assert.ok(/turnOffScreen/.test(f.sent[1]));
    next();
  });
});

step('a hold changed while its button is down does not leave the release behind', function (next) {
  var f = loadFilter();
  f.down(4);
  f.tell({ keys: {} });
  assert.strictEqual(f.up(4), 'accepted');
  f.down(4);
  f.tell(tv.keys);
  assert.strictEqual(f.up(4), 'next', 'a press LG had goes to LG to the end');
  next();
});

step('a press that needs the whole hold takes the hold away', function (next) {
  set('netflix', 'open', 'action:brightnessUp', false, function (r) {
    ok(r);
    assert.deepEqual(tv.keys.holds, { settings: 'action:screenOff' });
    rk.getRemoteKeys(function (all) {
      assert.ok(!all.keys.filter(function (k) { return k.key === 'netflix'; })[0].hold);
      next();
    });
  });
});

step('a number has a hold of its own once its press is set, gone again with it', function (next) {
  set('num1', 'open', 'youtube', false, function (r) {
    ok(r);
    set('num1', 'open', 'netflix', true, function (r2) {
      ok(r2);
      assert.deepEqual([tv.keys.holds.num1, tv.keys.holdCodes.num1], ['netflix', 2]);
      set('num1', 'lg', '', false, function (r3) {
        ok(r3);
        assert.strictEqual(tv.keys.holds.num1, undefined);
        next();
      });
    });
  });
});

step('a bar opened only by a hold has its app, until the hold goes; Reset all buttons clears holds too', function (next) {
  set('red', 'open', 'com.tvweb.settingsbar', true, function (r) {
    ok(r);
    assert.strictEqual(rk.opensSettingsBar(), true);
    assert.deepEqual(barOn, ['install']);
    rk.resetKeys(function (r2) {
      ok(r2);
      assert.deepEqual(barOn, ['install', 'remove']);
      assert.strictEqual(fs.existsSync(MAP), false);
      assert.deepEqual(tv.keys, { keys: {} });
      next();
    });
  });
});

step('a remote that sends another key for a button held does that button\'s hold, unless the key has a use of its own', function (next) {
  set('guide', 'open', 'com.webos.app.hdmi1', true, function (r) {
    ok(r);
    var f = loadFilter();
    assert.strictEqual(f.down(6), 'accepted', 'List, sent for Guide held');
    assert.deepEqual(f.launched, ['com.webos.app.hdmi1'], 'at once: the remote has timed it');
    f.down(6, true);
    assert.strictEqual(f.up(6), 'accepted');
    assert.deepEqual(f.launched, ['com.webos.app.hdmi1'], 'once');
    assert.strictEqual(f.down(7), 'next', 'Settings has no hold: its long key stays LG\'s');
    assert.strictEqual(f.up(7), 'next');
    f.down(5);
    f.held();
    f.up(5);
    assert.strictEqual(f.launched.length, 2, 'a remote that keeps Guide down still works');
    set('settings', 'open', 'action:screenOff', true, function (r2) {
      ok(r2);
      f.tell(tv.keys);
      f.sent.length = 0;
      f.down(7);
      assert.strictEqual(f.sent.length, 0, 'Screen off waits for the button to be let go');
      f.up(7);
      assert.strictEqual(f.sent.length, 1);
      assert.ok(f.sent[0].indexOf('turnOffScreen') !== -1, f.sent[0]);
      set('programlist', 'open', 'youtube', false, function (r3) {
        ok(r3);
        f.tell(tv.keys);
        f.launched.length = 0;
        f.down(6);
        f.up(6);
        assert.deepEqual(f.launched, ['youtube'], 'List set to something of its own keeps it');
        rk.resetKeys(function (r4) {
          ok(r4);
          f.tell(tv.keys);
          assert.strictEqual(f.down(6), 'next', 'no hold set: LG\'s guide');
          assert.strictEqual(f.up(6), 'next');
          next();
        });
      });
    });
  });
});

step('a remote that sends List pressed and Guide held has Guide\'s press and hold the right way round', function (next) {
  paired = require('../server/lib/remotes').find('LGE MR21N');
  set('guide', 'open', 'com.webos.app.hdmi1', true, function (r) {
    ok(r);
    assert.deepEqual(tv.keys.swapped, ['guide']);
    var f = loadFilter();
    assert.deepEqual([f.down(6), f.up(6)], ['next', 'next'], 'no press set: List is LG\'s');
    assert.strictEqual(f.down(5), 'accepted');
    assert.deepEqual(f.launched, ['com.webos.app.hdmi1'], 'at once: the remote has timed it');
    assert.deepEqual(Object.keys(f.timers), []);
    f.up(5);
    set('guide', 'open', 'youtube', false, function (r2) {
      ok(r2);
      f.tell(tv.keys);
      f.launched.length = 0;
      f.down(6); f.up(6);
      f.down(5); f.up(5);
      assert.deepEqual(f.launched, ['youtube', 'com.webos.app.hdmi1']);
      set('guide', 'lg', '', true, function (r3) {
        ok(r3);
        f.tell(tv.keys);
        f.launched.length = 0;
        f.down(6); f.up(6);
        assert.deepEqual([f.down(5), f.up(5)], ['accepted', 'accepted'], 'the hold is None: LG does not get Guide');
        assert.deepEqual(f.launched, ['youtube']);
        set('programlist', 'open', 'netflix', false, function (r4) {
          ok(r4);
          assert.strictEqual(tv.keys.swapped, undefined, 'List set to something of its own');
          f.tell(tv.keys);
          f.launched.length = 0;
          f.down(6); f.up(6);
          f.down(5); f.up(5);
          assert.deepEqual(f.launched, ['netflix', 'youtube']);
          rk.resetKeys(function (r5) {
            ok(r5);
            set('guide', 'nothing', '', false, function (r6) {
              ok(r6);
              f.tell(tv.keys);
              assert.deepEqual([f.down(6), f.up(6)], ['accepted', 'accepted'], 'set to nothing, a press does nothing');
              f.launched.length = f.sent.length = 0;
              assert.deepEqual([f.down(5), f.up(5)], ['accepted', 'accepted']);
              assert.deepEqual([f.launched, f.sent, f.posts], [[], [], []]);
              rk.resetKeys(function (r7) { ok(r7); paired = null; next(); });
            });
          });
        });
      });
    });
  });
});

step('that remote has one box for the button, under its printed name, unless List was already set', function (next) {
  function titles(then) {
    rk.getRemoteKeys(function (r) {
      var by = {};
      r.keys.forEach(function (k) { by[k.key] = k.title; });
      then(by);
    });
  }
  titles(function (other) {
    assert.deepEqual([other.guide, other.programlist], ['Guide', 'List / Guide']);
    paired = require('../server/lib/remotes').find('LGE MR21N');
    titles(function (one) {
      assert.deepEqual([one.guide, one.programlist], ['List / Guide', undefined]);
      set('programlist', 'open', 'youtube', false, function (r) {
        ok(r);
        titles(function (both) {
          assert.deepEqual([both.guide, both.programlist], ['Guide', 'List / Guide']);
          rk.resetKeys(function (r2) { ok(r2); paired = null; next(); });
        });
      });
    });
  });
});

step('pairing another remote writes the keys again for it', function (next) {
  set('guide', 'open', 'youtube', false, function (r) {
    ok(r);
    rk.availabilityChanged();
    assert.strictEqual(tv.keys.swapped, undefined);
    paired = require('../server/lib/remotes').find('LGE MR21N');
    keysWritten = function () {
      keysWritten = null;
      assert.deepEqual(tv.keys.swapped, ['guide']);
      paired = null;
      rk.resetKeys(function (r2) { ok(r2); next(); });
    };
    rk.availabilityChanged();
  });
});

step('a press that cannot have a hold beside it is not swapped, and List keeps its row', function (next) {
  paired = require('../server/lib/remotes').find('LGE MR21N');
  set('guide', 'open', 'media:volumeUp', false, function (r) {
    ok(r);
    assert.strictEqual(tv.keys.swapped, undefined);
    assert.strictEqual(rk.pressSwapped('guide'), false);
    rk.getRemoteKeys(function (all) {
      assert.ok(all.keys.some(function (k) { return k.key === 'programlist'; }));
      set('guide', 'open', 'youtube', false, function (r2) {
        ok(r2);
        assert.strictEqual(rk.pressSwapped('guide'), true);
        paired = require('../server/lib/remotes').find('LGE MR22N');
        assert.strictEqual(rk.pressSwapped('guide'), false);
        rk.resetKeys(function (r3) { ok(r3); paired = null; next(); });
      });
    });
  });
});

step('Programme info is offered with the guide and passes through outside Glasshouse', function (next) {
  var info = 'action:programmeInfo';
  rk.getRemoteKeys(function (withoutGuide) {
    assert.ok(!withoutGuide.choices.some(function (c) { return c.id === info; }));
    guideOn = true;
    rk.getRemoteKeys(function (withGuide) {
      assert.ok(withGuide.choices.some(function (c) { return c.id === info && c.title === 'Programme info'; }));
      set('guide', 'open', info, false, function (press) {
        ok(press);
        var f = loadFilter();
        f.front = 'com.webos.app.hdmi1';
        assert.strictEqual(f.down(5), 'next');
        assert.strictEqual(f.up(5), 'next');
        assert.deepEqual(f.launched, []);

        f.front = 'com.tvweb.iptv';
        f.down(5); f.down(5, true); f.up(5);
        f.down(5); f.up(5);
        assert.deepEqual(f.launched, ['com.tvweb.iptv', 'com.tvweb.iptv']);
        assert.strictEqual(f.params[0].glasshouse, 'info');
        assert.ok(f.params[1].press > f.params[0].press, 'two presses get distinct launch parameters');

        f.front = 'com.webos.app.home';
        f.down(5); f.up(5);
        assert.strictEqual(f.launched[2], 'com.webos.app.home');
        f.tell({ keys: { guide: info } });
        assert.strictEqual(f.down(5), 'next', 'LG Home alone does not get the action');
        f.front = 'com.tvweb.home';
        f.down(5); f.up(5);
        assert.strictEqual(f.launched[3], 'com.tvweb.home', 'also works in the standalone Home app');

        set('guide', 'open', 'action:homeGuide', true, function (hold) {
          ok(hold);
          var withHold = loadFilter();
          withHold.front = 'com.tvweb.iptv';
          withHold.down(5); withHold.up(5);
          assert.strictEqual(withHold.params[0].glasshouse, 'info', 'a short press still opens Programme info');
          withHold.front = 'com.webos.app.hdmi1';
          withHold.down(5); withHold.held(); withHold.up(5);
          assert.strictEqual(withHold.params[1].glasshouse, 'guide');
          guideOn = false;
          rk.resetKeys(function (r) { ok(r); next(); });
        });
      });
    });
  });
});

run(0);
