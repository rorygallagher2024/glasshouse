/**
 * test/test-homeinput.js - Glasshouse Home as one of the TV's inputs
 * (lib/homeinput.js): added with its app and made the last input, kept the
 * last input, and taken away with the last physical input put back.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var homeInput = require('../server/lib/homeinput');

console.log('Running test-homeinput.js ...');

// No mkdtempSync on node 0.10.
var dir = path.join(os.tmpdir(), 'homeinput-' + process.pid);
fs.mkdirSync(dir);
var marker = path.join(dir, 'home-input-on');

// eim and the app installer as a C2 (webOS 9.2.2) answered them.
var tv;
function freshTv() {
  tv = {
    devices: [{ id: 'HDMI_1' }, { id: 'HDMI_2' }],
    last: { lastSourceId: 'HDMI_2', lastSourceAppId: 'com.webos.app.hdmi2', physicalLastSourceId: 'HDMI_2', physicalLastSourceAppId: 'com.webos.app.hdmi2' },
    installed: false,
    calls: [],
    appCalls: [],
    refuseAdd: false,
    // How many more list reads go by before eim lists an added input; -1 for never.
    listAfter: 0
  };
}
function luna(uri, params, cb) {
  tv.calls.push(uri.replace('com.webos.service.eim/', ''));
  var r = { returnValue: true };
  if (uri === 'com.webos.service.eim/getAllInputStatus') {
    r.devices = tv.devices.filter(function (d) { return !d.appId || tv.listAfter === 0; });
    if (tv.listAfter > 0) tv.listAfter--;
    // Dropped after it was listed once.
    if (tv.dropOnce && r.devices.some(function (d) { return d.appId; })) {
      tv.dropOnce = false;
      tv.devices = tv.devices.filter(function (d) { return !d.appId; });
    }
  }
  else if (uri === 'com.webos.service.eim/getLastInput') {
    Object.keys(tv.last).forEach(function (k) { r[k] = tv.last[k]; });
  } else if (uri === 'com.webos.service.eim/addDevice') {
    assert.strictEqual(params.appId, 'com.tvweb.homeinput');
    assert.strictEqual(params.pigImage, '', 'eim crashes without pigImage');
    assert.strictEqual(params.type, 'MVPD_IP');
    if (tv.refuseAdd) r = { returnValue: false };
    // As eim does: listed under the app's title, whatever label it is given.
    else tv.devices.push({ id: 'MVPD_IP-' + params.appId, appId: params.appId, label: 'Glasshouse Home' });
  } else if (uri === 'com.webos.service.eim/setDeviceInfo') {
    if (tv.refuseNames > 0) { tv.refuseNames--; r = { returnValue: false, errorCode: 'EIM.102' }; }
    else tv.devices.forEach(function (d) { if (d.id === params.id) d.label = params.label; });
  } else if (uri === 'com.webos.service.eim/deleteDevice') {
    tv.devices = tv.devices.filter(function (d) { return d.appId !== params.appId; });
  } else if (uri === 'com.webos.service.eim/setLastInput') {
    assert.ok(params.type && params.appId, 'type and appId, as eim needs them');
    tv.last.lastSourceId = params.type;
    tv.last.lastSourceAppId = params.appId;
  }
  process.nextTick(function () { cb(r); });
}
function app(action, cb) {
  tv.appCalls.push(action);
  process.nextTick(function () {
    if (action === 'status') return cb({ ok: true, supported: true, installed: tv.installed });
    if (action === 'install' || action === 'refresh') tv.installed = true;
    if (action === 'remove') tv.installed = false;
    cb({ ok: true });
  });
}

var steps = [];
function step(fn) { steps.push(fn); }
function run() {
  var fn = steps.shift();
  if (!fn) {
    if (fs.existsSync(marker)) fs.unlinkSync(marker);
    fs.rmdirSync(dir);
    return console.log('ALL test-homeinput.js assertions passed!');
  }
  freshTv();
  if (fs.existsSync(marker)) fs.unlinkSync(marker);
  tv.launcher = null;
  homeInput.init({ luna: luna, app: app, stateDir: dir, listWaitMs: 5, freshWaitMs: 5, label: function () { return tv.launcher || 'Glasshouse Home'; } });
  fn(run);
}

step(function (next) {
  homeInput.sync(true, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(tv.installed, true, 'the input\'s app is put on the TV');
    assert.ok(tv.devices.some(function (d) { return d.id === homeInput.DEVICE; }), 'and added as an input');
    assert.strictEqual(tv.last.lastSourceAppId, 'com.tvweb.homeinput', 'the last input, without switching to it');
    assert.strictEqual(tv.calls.indexOf('com.webos.applicationManager/launch'), -1, 'nothing launched');
    assert.ok(homeInput.added() && fs.existsSync(marker), 'the marker for the watchdog');
    tv.calls = [];
    homeInput.sync(true, function (again) {
      assert.ok(again.ok);
      assert.strictEqual(tv.calls.indexOf('addDevice'), -1, 'added once');
      console.log('  \u2713 switched on, the app is installed, added as an input and made the last input, once');
      next();
    });
  });
});

step(function (next) {
  homeInput.sync(true, function () {
    // An HDMI input used, then the screen goes off.
    tv.last.lastSourceId = 'HDMI_1';
    tv.last.lastSourceAppId = 'com.webos.app.hdmi1';
    tv.last.physicalLastSourceId = 'HDMI_1';
    tv.last.physicalLastSourceAppId = 'com.webos.app.hdmi1';
    homeInput.keepLast(function (ok) {
      assert.ok(ok);
      assert.strictEqual(tv.last.lastSourceAppId, 'com.tvweb.homeinput', 'Home\'s input is the last one again');
      homeInput.sync(false, function (r) {
        assert.ok(r.ok);
        assert.deepEqual([tv.last.lastSourceId, tv.last.lastSourceAppId], ['HDMI_1', 'com.webos.app.hdmi1'], 'the last physical input put back');
        assert.ok(!tv.devices.some(function (d) { return d.id === homeInput.DEVICE; }), 'the input taken away');
        assert.strictEqual(tv.installed, true, 'its app left on the TV, as removing it empties the pages\' storage');
        assert.ok(!homeInput.added() && !fs.existsSync(marker), 'the marker too');
        console.log('  \u2713 kept the last input at standby, and taken away with the last physical input put back');
        next();
      });
    });
  });
});

step(function (next) {
  tv.refuseAdd = true;
  homeInput.sync(true, function (r) {
    assert.strictEqual(r.ok, false, 'an input eim refuses is reported');
    assert.ok(!homeInput.added(), 'with no marker');
    assert.strictEqual(tv.last.lastSourceAppId, 'com.webos.app.hdmi2', 'and the last input left alone');
    console.log('  \u2713 an input the TV will not take leaves the last input as it was');
    next();
  });
});

step(function (next) {
  // Switched on and off at once: the second waits, and only the last counts.
  var done = [];
  homeInput.sync(true, function (r) { done.push(['on', r.ok]); });
  homeInput.sync(true, function (r) { done.push(['on again', r.superseded === true]); });
  homeInput.sync(false, function (r) {
    done.push(['off', r.ok]);
    assert.deepEqual(done, [['on again', true], ['on', true], ['off', true]]);
    assert.ok(!tv.devices.some(function (d) { return d.id === homeInput.DEVICE; }), 'off in the end');
    console.log('  \u2713 changes made while one runs wait for it, and only the last runs');
    next();
  });
});

step(function (next) {
  homeInput.sync(true, function () {
    var listed = function () { return tv.devices.filter(function (d) { return d.id === homeInput.DEVICE; }); };
    assert.strictEqual(listed()[0].label, 'Glasshouse Home');
    assert.ok(tv.calls.indexOf('setDeviceInfo') !== -1, 'named once added');
    // Glasshouse Minimal chosen in Glasshouse Home's place, then an HDMI input used.
    tv.launcher = 'Glasshouse Minimal';
    tv.last.lastSourceId = 'HDMI_1';
    tv.last.lastSourceAppId = 'com.webos.app.hdmi1';
    tv.calls = [];
    homeInput.sync(true, function (r) {
      assert.ok(r.ok, r.error);
      assert.strictEqual(listed().length, 1, 'one input');
      assert.strictEqual(listed()[0].label, 'Glasshouse Minimal', 'named after the launcher');
      assert.deepEqual(tv.calls.filter(function (c) { return /Device/.test(c); }), ['setDeviceInfo'], 'renamed in place');
      assert.strictEqual(tv.last.lastSourceAppId, 'com.tvweb.homeinput', 'and still the last input');
      tv.calls = [];
      homeInput.sync(true, function () {
        assert.strictEqual(tv.calls.indexOf('addDevice'), -1, 'left alone while the name is right');
        console.log('  \u2713 the input is named after the launcher in Glasshouse Home\'s place, and renamed when it changes');
        next();
      });
    });
  });
});

step(function (next) {
  // Listed only on the third read after it is added, as eim may.
  tv.listAfter = 3;
  homeInput.sync(true, function (r) {
    assert.ok(r.ok, r.error);
    assert.ok(homeInput.added(), 'added once it is listed');
    assert.strictEqual(tv.last.lastSourceAppId, 'com.tvweb.homeinput');
    console.log('  \u2713 an input eim lists a moment late is waited for');
    next();
  });
});

step(function (next) {
  // As a C1 (webOS 6.5.3): dropped as its app's install ended, and its name refused at first.
  tv.dropOnce = true;
  tv.refuseNames = 2;
  homeInput.sync(true, function (r) {
    assert.ok(r.ok, r.error);
    var listed = tv.devices.filter(function (d) { return d.id === homeInput.DEVICE; });
    assert.strictEqual(listed.length, 1, 'added again');
    assert.strictEqual(listed[0].label, 'Glasshouse Home');
    assert.strictEqual(tv.refuseNames, 0, 'named in the end');
    console.log('  \u2713 an input the TV drops after its app is installed is added again, and named once the TV takes the name');
    next();
  });
});

step(function (next) {
  homeInput.init({ luna: luna, app: app, stateDir: dir, listWaitMs: 5, freshWaitMs: 5, removeApp: function () { return true; } });
  // Switched off some time ago: only the app is left.
  tv.installed = true;
  homeInput.sync(false, function (r) {
    assert.ok(r.ok);
    assert.strictEqual(tv.installed, false);
    console.log('  \u2713 an uninstall removes the app too, also with the input long gone');
    next();
  });
});

step(function (next) {
  // Taken but never listed, as a B8 did with the app copied in by hand.
  tv.listAfter = -1;
  homeInput.sync(true, function (r) {
    assert.strictEqual(r.ok, false, 'refused');
    assert.ok(!homeInput.added() && !fs.existsSync(marker), 'with no marker');
    assert.strictEqual(tv.last.lastSourceAppId, 'com.webos.app.hdmi2', 'the TV still starts on its last input');
    assert.ok(tv.calls.indexOf('setLastInput') === -1, 'never made the last input');
    assert.ok(!tv.devices.some(function (d) { return d.appId; }), 'and taken away again');
    console.log('  \u2713 an input the TV takes but never lists is refused, and the TV still starts on its last input');
    next();
  });
});

step(function (next) {
  // HDMI 1 seen while on; then a cold start on the Home input, after which
  // eim reports no physical input (as on an OLED65B8SLC, webOS 4.4.3).
  tv.last = { lastSourceId: 'HDMI_1', lastSourceAppId: 'com.webos.app.hdmi1', physicalLastSourceId: 'HDMI_1', physicalLastSourceAppId: 'com.webos.app.hdmi1' };
  homeInput.sync(true, function (r) {
    assert.ok(r.ok, r.error);
    assert.strictEqual(fs.readFileSync(marker, 'utf8').split('\n')[1], 'HDMI_1 com.webos.app.hdmi1', 'the physical input on the marker, for tvwebctl');
    tv.last = { lastSourceId: 'MVPD_IP', lastSourceAppId: 'com.tvweb.homeinput', physicalLastSourceId: '', physicalLastSourceAppId: '' };
    // A new server, as after the restart.
    homeInput.init({ luna: luna, app: app, stateDir: dir, listWaitMs: 5, freshWaitMs: 5 });
    homeInput.sync(false, function (off) {
      assert.ok(off.ok);
      assert.deepEqual([tv.last.lastSourceId, tv.last.lastSourceAppId], ['HDMI_1', 'com.webos.app.hdmi1'], 'the one seen before the restart put back');
      console.log('  \u2713 with no physical input reported after a cold start, the one seen before is put back');
      next();
    });
  });
});

step(function (next) {
  // None ever seen: taken away, eim chooses, and that is not an error.
  tv.last = { lastSourceId: 'HDMI_2', lastSourceAppId: 'com.webos.app.hdmi2', physicalLastSourceId: '', physicalLastSourceAppId: '' };
  homeInput.sync(true, function () {
    assert.ok(fs.readFileSync(marker, 'utf8').split('\n')[1] === '', 'nothing to save');
    tv.calls = [];
    homeInput.sync(false, function (off) {
      assert.ok(off.ok);
      assert.strictEqual(tv.calls.filter(function (c) { return c === 'setLastInput'; }).length, 0, 'nothing invented to put back');
      assert.ok(!tv.devices.some(function (d) { return d.appId; }), 'taken away all the same');
      console.log('  \u2713 with no physical input ever reported, the input is taken away and eim left to choose');
      next();
    });
  });
});

step(function (next) {
  // Whether closing Home opens it again, for Back (home.js, backLeaves).
  tv.calls = [];
  tv.last = { lastSourceId: 'MVPD_IP', lastSourceAppId: 'com.tvweb.homeinput' };
  homeInput.isLast(function (off) {
    assert.strictEqual(off, false, 'the input is not there');
    assert.deepEqual(tv.calls, [], 'so the TV is not asked');
    homeInput.sync(true, function () {
      tv.last.lastSourceAppId = 'com.tvweb.homeinput';
      homeInput.isLast(function (own) {
        assert.strictEqual(own, true);
        tv.last.lastSourceAppId = 'com.webos.app.hdmi2';
        homeInput.isLast(function (hdmi) {
          assert.strictEqual(hdmi, false, 'an HDMI input used since');
          console.log('  \u2713 whether the last input is Home\'s own');
          homeInput.sync(false, next);
        });
      });
    });
  });
});

// The input's app with a server that answers or not: what it launches, over ms of its own clock.
function runPage(answers, ms) {
  var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home-input-app', 'index.html'), 'utf8');
  var now = 0, timers = [], ids = 0, launched = [];
  function later(fn, wait) { timers.push({ id: ++ids, at: now + wait, fn: fn }); return ids; }
  function cancel(id) { timers = timers.filter(function (t) { return t.id !== id; }); }
  function Xhr() {}
  Xhr.prototype = {
    open: function () {}, setRequestHeader: function () {},
    send: function () {
      var x = this;
      later(function () {
        if (!answers) return x.onerror();
        x.responseText = '{"ok":true,"wait":true}';
        x.onload();
      }, 50);
    }
  };
  function Bridge() {}
  Bridge.prototype.call = function (uri, params) {
    launched.push(JSON.parse(params).id);
    this.onservicecallback('{"returnValue":true}');
  };
  var document = { hidden: false, addEventListener: function () {} };
  new Function('window', 'document', 'XMLHttpRequest', 'setTimeout', 'clearTimeout', /<script>([\s\S]*)<\/script>/.exec(html)[1])(
    { PalmServiceBridge: Bridge }, document, Xhr, later, cancel);
  while (timers.length) {
    timers.sort(function (a, b) { return a.at - b.at; });
    if (timers[0].at > ms) break;
    var next = timers.shift();
    now = next.at;
    next.fn();
  }
  return launched;
}

step(function (next) {
  assert.deepEqual(runPage(false, 110000), [], 'a slow start is waited out');
  assert.deepEqual(runPage(false, 130000), ['com.webos.app.home'], 'no answer for two minutes opens the TV\'s Home');
  assert.deepEqual(runPage(true, 300000), [], 'never while the server answers, though Home has not its place yet');
  console.log('  \u2713 the input\'s app opens the TV\'s Home where the server stays silent for two minutes');
  next();
});

run();
