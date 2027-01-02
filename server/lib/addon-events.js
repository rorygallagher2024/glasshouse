/*
 * An add-on with sourceChanges can apply a preset when the viewer switches
 * apps or inputs. Use the two subscriptions Glasshouse already keeps open.
 * No polling, stored viewing history or fallback to a foreground launch.
 */
'use strict';

var fs = require('fs');
var util = require('./util');

var DEFAULT_STARTUP_FILE = '/var/lib/tvweb/addon-startup';

function watch(opts) {
  var groups = opts.liveState.groups;
  var delay = typeof opts.delay === 'number' ? opts.delay : 500;
  var bootIdFn = opts.bootId || util.tvStartId;
  var startupFile = opts.startupFile !== undefined ? opts.startupFile : DEFAULT_STARTUP_FILE;
  var timer = null;
  var active = false;
  var awake = null;
  var bootChecked = false;
  var current = '';
  var settled = '';

  function cancel() {
    clearTimeout(timer);
    timer = null;
  }

  function changed(event) {
    if (event.key !== 'app_id') return;
    var id = event.value;
    if (!event.snapshot && current === id) return;
    current = id;
    cancel();
    // A subscription's first reply, including after a reconnect, describes
    // the existing picture. Opening another add-on must not start a chain.
    if (event.snapshot || !active) {
      settled = id;
      return;
    }
    if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(id) ||
        id.indexOf(opts.addons.APP_PREFIX) === 0 || id === settled) return;
    timer = setTimeout(deliver, delay);
  }

  function deliver() {
    timer = null;
    if (!active || !opts.config.allowControl || !opts.liveState.isLive('power') ||
        !opts.liveState.isLive('application')) return;
    settled = current;
    var port = /^com\.webos\.app\.hdmi([1-4])$/.exec(current);
    opts.addons.sourceChanged(current, port ? Number(port[1]) : null);
  }

  function maybeNotifyStartup() {
    if (bootChecked) return;
    bootChecked = true;
    var bootId = bootIdFn();
    var kept = startupFile ? util.readTrimmed(startupFile) : null;
    if (kept && bootId && util.sameTvStart(kept, bootId)) return;
    if (startupFile && bootId) {
      try { fs.writeFileSync(startupFile, bootId + '\n', 'utf8'); } catch (e) {}
    }
    if (!active || !opts.config.allowControl || typeof opts.addons.powerStarted !== 'function') return;
    var send = function (cur) {
      if (!active || !opts.config.allowControl) return;
      opts.addons.powerStarted(cur && cur.onReason ? cur.onReason : null);
    };
    if (opts.power && typeof opts.power.whenReady === 'function') opts.power.whenReady(send);
    else send(null);
  }

  groups.power.onState(function (event) {
    if (event.key !== 'state') return;
    active = /^(active|on)$/i.test(event.value);
    if (!active || event.snapshot) cancel();

    // A fresh subscription establishes a baseline. Intermediate states such
    // as Prepared and Processing are not evidence of a power transition.
    if (event.snapshot) awake = null;
    var state = String(event.value).toLowerCase().replace(/[\s_-]/g, '');
    var before = awake;
    if (active) awake = true;
    else if (/^(activestandby|standby|preparesuspend|suspend|requestpoweroff|poweroff|off|alwaysready)$/.test(state)) awake = false;
    else {
      if (event.snapshot && /^(screenoff|screensaver)$/.test(state)) awake = true;
      return;
    }
    if (event.snapshot) maybeNotifyStartup();
    if (before !== null && before !== awake && opts.config.allowControl) {
      opts.addons.powerChanged(awake ? 'wake' : 'standby');
    }
  });
  groups.application.onState(changed);
}

module.exports = { watch: watch };
