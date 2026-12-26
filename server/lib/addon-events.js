/*
 * An add-on with sourceChanges can apply a preset when the viewer switches
 * apps or inputs. Use the two subscriptions Glasshouse already keeps open.
 * No polling, stored viewing history or fallback to a foreground launch.
 */
'use strict';

function watch(opts) {
  var groups = opts.liveState.groups;
  var delay = typeof opts.delay === 'number' ? opts.delay : 500;
  var timer = null;
  var active = false;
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

  groups.power.onState(function (event) {
    if (event.key !== 'state') return;
    active = /^(active|on)$/i.test(event.value);
    if (!active || event.snapshot) cancel();
  });
  groups.application.onState(changed);
}

module.exports = { watch: watch };
