'use strict';
// LG's signal info overlay from the dashboard's one button (controls.js, signalInfo).
var assert = require('assert');
var controls = require('../server/lib/controls');
// LG signal info: one button, shown or hidden by what the TV's log last said.
(function testSignalInfoToggle() {
  var fs = require('fs'), os = require('os'), path = require('path');
  var dir = path.join(os.tmpdir(), 'gh-siginfo-' + process.pid);
  fs.mkdirSync(dir);
  var log = path.join(dir, 'messages');
  var launched = [];
  function vsc(visible, agoMs) {
    var at = new Date(Date.now() - agoMs).toISOString().replace('Z', '123Z');
    fs.appendFileSync(log, at + ' [1.0] user.info surface-manager [] LSM NL_VSC {"app_id":"com.webos.app.tvhotkey","visible":' + visible + ',"window_type":"_WEBOS_WINDOW_TYPE_POPUP"}\n');
  }
  fs.writeFileSync(log, 'unrelated line\n');
  controls.init({
    config: { allowControl: true },
    luna: function (uri, payload, cb) { launched.push(payload.params.activateType); cb({ returnValue: true }); },
    systemLog: log
  });
  function ask(value, want, shown, then) {
    controls.doControl('signalInfo', value, function (r) {
      assert.strictEqual(r.ok, true);
      assert.strictEqual(launched[launched.length - 1], want);
      assert.strictEqual(r.shown, shown);
      then();
    });
  }
  // No log line yet: what the server did last decides.
  ask(null, 'freesync-info', true, function () {
    ask(null, 'hide-force', false, function () {
      // The log says up (opened by a remote key, say): the press hides it.
      vsc('true', 5000);
      ask(null, 'hide-force', false, function () {
        // Closed with Back: the next press shows it.
        vsc('false', 1000);
        ask(null, 'freesync-info', true, function () {
          // Up over 2 minutes ago: LG has closed it since.
          vsc('true', 130000);
          ask(null, 'freesync-info', true, function () {
            ask('hide', 'hide-force', false, function () {
              fs.unlinkSync(log); fs.rmdirSync(dir);
              console.log('  \u2713 LG signal info: one press shows it, the next hides it, as the TV\'s log has it');
            });
          });
        });
      });
    });
  });
})();
