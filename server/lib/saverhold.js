/*
 * Holds the TV's screen saver back while a page of Glasshouse's own is being
 * watched: tvpower asks its subscribers before starting one, and a subscriber
 * answering ack: false vetoes it, as Netflix and the browser do.
 *
 * tvpower matches responseScreenSaverRequest against the subscriber's own Luna
 * bus connection (clientID): a luna-send -i subscription paired with a separate
 * luna-send response is silently ignored even though it returns returnValue: true.
 * Prefer palmbus.subscribe so both register and response share one LSHandle.
 *
 * Strict ES5 for Node 0.10 and 0.12.
 */
'use strict';

var REGISTER = 'com.webos.service.tvpower/power/registerScreenSaverRequest';
var RESPOND = 'com.webos.service.tvpower/power/responseScreenSaverRequest';

/**
 * One hold, under its own client name.
 * @param {string} clientName
 */
function create(clientName) {
  /** @type {null | function(string, Object, function(*): void): void} */
  var lunaFn = null;
  /** @type {null | (new (uri: string, payload: Object, appId: ?string, handlers: Object) => { start: function(): void, stop: function(): void })} */
  var SubscriptionCtor = null;
  var busSubscribeFn = null;
  var nowMs = Date.now;
  var until = 0;
  var sub = null;
  var timer = null;

  function init(opts) {
    if (opts.luna !== undefined) lunaFn = opts.luna;
    if (opts.Subscription !== undefined) SubscriptionCtor = opts.Subscription;
    if (opts.busSubscribe !== undefined) busSubscribeFn = opts.busSubscribe;
    if (opts.nowMs) nowMs = opts.nowMs;
  }

  function release() {
    until = 0;
    clearTimeout(timer);
    timer = null;
    if (sub) {
      try { sub.stop(); } catch (e) {}
      sub = null;
    }
  }

  function onRequest(msg, reply) {
    if (!msg || msg.subscribed || (msg.timestamp === undefined && !msg.state) || nowMs() >= until) return;
    var payload = { clientName: clientName, ack: false };
    if (msg.timestamp !== undefined) payload.timestamp = msg.timestamp;
    reply(RESPOND, payload);
  }

  function subscribe() {
    var payload = { clientName: clientName, subscribe: true };
    if (busSubscribeFn) {
      sub = busSubscribeFn(REGISTER, payload, onRequest, function () {
        sub = null;
        if (nowMs() < until) subscribe();
      });
      if (sub) return;
    }
    if (!lunaFn || !SubscriptionCtor) return;
    sub = new SubscriptionCtor(REGISTER, payload, null, {
      message: function (msg) {
        onRequest(msg, function (uri, answer) {
          if (lunaFn) lunaFn(uri, answer, function () {});
        });
      }
    });
    sub.start();
  }

  // Holds for ms from now, longer if asked again; released by itself after.
  function hold(ms) {
    if (!busSubscribeFn && (!lunaFn || !SubscriptionCtor)) return release();
    until = nowMs() + ms;
    clearTimeout(timer);
    timer = setTimeout(release, ms);
    if (timer.unref) timer.unref();
    if (!sub) subscribe();
  }

  return { init: init, hold: hold, release: release };
}

module.exports = { create: create };
