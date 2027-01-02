/*
 * System notification subscriptions used by TV controls.
 * Strict ES5 for Node 0.12.2 on webOS 4.
 */

var luna = require('./luna');

function matchesEnergySaving(alert) {
  var info = alert && (alert.alertInfo || alert);
  var action = info && (info.onCloseAction || info.onFailAction || info.action);
  var params = info && (info.launchParams || info.launchParameters || info.params ||
                        (action && (action.launchParams || action.launchParameters || action.params)));
  var text;
  if (!info || info.sourceId !== 'com.webos.service.tvservice.noti') return false;
  if (alert.alertAction !== 'open' || (info.modal !== true && info.modal !== 'true')) return false;
  if (typeof params === 'string') {
    text = params;
  } else {
    try { text = JSON.stringify(params || {}); } catch (e) { return false; }
  }
  return /category\s*["']?\s*[:=]\s*["']?picture/i.test(text) &&
         /(?:key|settingKey|keys)\s*["']?\s*[:=]\s*(?:\[\s*)?["']?energySaving/i.test(text);
}

var ENERGY_SAVING_WINDOW_MS = 15000;

function init(opts) {
  opts = opts || {};
  var nowFn = typeof opts.now === 'function' ? opts.now : Date.now;
  var windowMs = typeof opts.energySavingWindowMs === 'number' ? opts.energySavingWindowMs : ENERGY_SAVING_WINDOW_MS;
  var expectEnergyUntil = 0;
  var subscription = new luna.Subscription(
    'com.webos.notification/getAlertNotification',
    { subscribe: true },
    'com.webos.surfacemanager',
    {}
  );

  // STB Menu can open the same wizard. Require both the physical Power
  // button and the matching alert, which can arrive in either order.
  var watching = false, started = false, press = null, wizard = null;
  function matchStb() {
    if (!press || !wizard) return;
    var now = nowFn();
    if (Math.abs(press.time - wizard.time) > 350 || Math.abs(now - wizard.time) > 350) return;
    var id = press.id, alertId = wizard.id;
    press = wizard = null;
    if (opts.stbAction() !== id) return;
    opts.luna('com.webos.notification/closeAlert', { alertId: alertId }, function (r) {
      if (watching && r && r.returnValue) opts.runStbAction(id);
    });
  }
  function stbPress() {
    if (!watching) return;
    var id = opts.stbAction();
    if (id === undefined) return;
    press = { time: nowFn(), id: id };
    matchStb();
  }
  function stbAlert(alert) {
    var info = alert && alert.alertInfo;
    if (!info || alert.alertAction !== 'open' || info.sourceId !== 'com.webos.service.mrcu' ||
        info.modal !== true || !/^com\.webos\.service\.mrcu-\d+$/.test(info.alertId) ||
        !Array.isArray(info.buttons) || info.buttons.length !== 2) return;
    var action = info.buttons[1] && info.buttons[1].action;
    var params = action && action.launchParams;
    if (!params || params.id !== 'com.webos.app.connectionwizard' || !params.params ||
        params.params.type !== 'urcu' || !isFinite(Number(alert.timestamp))) return;
    wizard = { time: Number(alert.timestamp), id: info.alertId };
    matchStb();
  }
  subscription.handlers.message = function (alert) {
    if (watching) stbAlert(alert);
    if (!matchesEnergySaving(alert)) return;
    if (nowFn() > expectEnergyUntil) return;
    expectEnergyUntil = 0;
    console.log('notification: approving energy-saving confirmation popup');
    opts.luna('com.webos.service.networkinput/test/sendKeyCode', { keyCode: 28 }, function (response) {
      if (!response || !response.returnValue) {
        console.error('notification: could not approve energy-saving popup');
      }
    });
  };

  return {
    stbPress: stbPress,
    watchStb: function (on) {
      if (watching === on) return;
      watching = on;
      press = wizard = null;
      if (!started) {
        if (on) subscription.start();
        else subscription.stop();
      }
    },
    start: function () { started = true; subscription.start(); },
    stop: function () { started = false; if (!watching) subscription.stop(); },
    expectEnergySaving: function () { expectEnergyUntil = nowFn() + windowMs; },
    matchesEnergySaving: matchesEnergySaving
  };
}

module.exports = {
  init: init,
  matchesEnergySaving: matchesEnergySaving
};
