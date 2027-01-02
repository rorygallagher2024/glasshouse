/*
 * LG's On Timer and Off Timer: the TV switches itself on or off at a set
 * time, once or on chosen days of the week. They are settings in the 'time'
 * category, as LG's Settings app (webOS 9.2) writes them.
 *
 * The repeat days are a bitmask, Sunday as bit 0 through Saturday as bit 6,
 * and 0 means once. LG's app reads and writes them so.
 *
 * Strict ES5 for node 0.12 on webOS 4.
 */
var msg = require('./say').msg;
var toInt = require('./util').toInt;

var LIVE_TV = 'com.webos.app.livetv';
var HOME = 'com.webos.app.home';
var SLEEP_VALUES = ['off', '10', '30', '60', '90', '120'];
var SLEEP_NUMS = [10, 30, 60, 90, 120];
var SLEEP_ADD = 'com.webos.service.tvReservationAgent/timer/sleep/add';
var SLEEP_REMAIN = 'com.webos.service.tvReservationAgent/timer/sleep/getRemainTime';

function pad2(v) { return (v < 10 ? '0' : '') + v; }

function daysFromMask(mask) {
  var n = toInt(mask, 0);
  var days = [];
  for (var d = 0; d < 7; d++) if (n & (1 << d)) days.push(d);
  return days;
}

function maskFromDays(days) {
  var n = 0;
  for (var i = 0; i < days.length; i++) n |= 1 << days[i];
  return n;
}

function timer(s, prefix) {
  if (s[prefix + 'Enable'] === undefined || s[prefix + 'Hour'] === undefined) return undefined;
  // LG's range for the hour runs to 24; its menu never sets more than 23.
  var h = toInt(s[prefix + 'Hour'], 0) % 24;
  var m = toInt(s[prefix + 'Minute'], 0);
  return { enabled: s[prefix + 'Enable'] === 'on', time: pad2(h) + ':' + pad2(m), days: daysFromMask(s[prefix + 'Weekday']) };
}

// The two timers from the TV's 'time' settings, each only where the TV has it.
function fromSettings(s) {
  if (!s) return undefined;
  var out = {};
  var on = timer(s, 'onTimer');
  var off = timer(s, 'offTimer');
  if (on) {
    // Switched on by the timer, LG switches the TV off again after two hours
    // without a button press, while this is on.
    out.on = on;
  }
  if (off) out.off = off;
  return (on || off) ? out : undefined;
}

/*
 * value: { timer: 'on' or 'off', enabled, time: 'HH:MM', days: [0-6] }, any of
 * the last three. Only those given are written.
 */
function set(luna, value, cb) {
  if (!value || (value.timer !== 'on' && value.timer !== 'off')) {
    return cb({ ok: false, error: 'timer must be on or off' });
  }
  var prefix = value.timer + 'Timer';
  var settings = {};
  if (value.time !== undefined) {
    var hm = /^(\d{1,2}):(\d{2})$/.exec(String(value.time));
    var h = hm ? parseInt(hm[1], 10) : -1;
    var m = hm ? parseInt(hm[2], 10) : -1;
    if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) {
      return cb({ ok: false, error: msg('srv.timers.badTime', 'the time must be HH:MM, from 00:00 to 23:59') });
    }
    settings[prefix + 'Hour'] = String(h);
    settings[prefix + 'Minute'] = String(m);
  }
  if (value.days !== undefined) {
    var ok = Object.prototype.toString.call(value.days) === '[object Array]';
    for (var i = 0; ok && i < value.days.length; i++) {
      ok = typeof value.days[i] === 'number' && value.days[i] % 1 === 0 && value.days[i] >= 0 && value.days[i] <= 6;
    }
    if (!ok) return cb({ ok: false, error: msg('srv.timers.badDays', 'days must be a list of 0 (Sunday) to 6 (Saturday)') });
    settings[prefix + 'Weekday'] = String(maskFromDays(value.days));
  }
  var enableKey = prefix + 'Enable';
  if (!Object.keys(settings).length && value.enabled === undefined) return cb({ ok: false, error: 'nothing to change' });

  function write(changes, next) {
    luna('com.webos.service.settings/setSystemSettings', { category: 'time', settings: changes }, function (r) {
      if (!(r && r.returnValue)) return cb({ ok: false });
      next();
    });
  }
  function done() { cb({ ok: true }); }

  luna('com.webos.service.settings/getSystemSettings', { category: 'time', keys: [enableKey, 'onTimerAppId', 'onTimerChannel'] }, function (cur) {
    var s = (cur && cur.settings) || {};
    if (value.enabled === false) {
      settings[enableKey] = 'off';
      return write(settings, done);
    }
    // Neither switched on nor on already: the time and days are only stored.
    if (value.enabled !== true && s[enableKey] !== 'on') return write(settings, done);

    /*
     * LG's scheduler takes a timer's time and days when the timer is switched
     * on, and not when they change while it is on: a C2 (webOS 9.2) kept
     * 12:54 for an Off Timer whose setting said 12:59. LG's own menu switches
     * the timer off while it is edited and back on after, so this does the
     * same: off, the changes, then on.
     */
    function rearm() {
      var off = {}, on = {};
      off[enableKey] = 'off';
      on[enableKey] = 'on';
      write(off, function () {
        if (!Object.keys(settings).length) return write(on, done);
        write(settings, function () { write(on, done); });
      });
    }
    if (value.timer !== 'on') return rearm();

    /*
     * LG's app on webOS 9.2 will not switch the On Timer on while it is set to
     * Live TV with no channel, as it is on a TV never tuned (a C2 came so); it
     * turns the TV on to Home instead where there is no tuner. So does this,
     * where the TV has a Home app. webOS 3-5 has none, and its own menu (a B8 on
     * 4.4) switches the timer on as it is set, so that is written unchanged.
     */
    if (s.onTimerAppId !== LIVE_TV || (s.onTimerChannel && s.onTimerChannel !== 'noChannel')) return rearm();
    luna('com.webos.applicationManager/getAppInfo', { id: HOME }, function (app) {
      if (app && app.returnValue) settings.onTimerAppId = HOME;
      rearm();
    });
  });
}

/*
 * Sleep timer: LG's Settings app (confirmed on a C2, webOS 9.2) arms and reads
 * the sleep timer through com.webos.service.tvReservationAgent/timer/sleep/
 * (add / getRemainTime), not time.sleepTimer in settingsservice (which accepts
 * writes without starting any countdown). Falls back to settingsservice where
 * tvReservationAgent is unavailable.
 */
function sleepFromRemain(r) {
  if (!r || r.returnValue !== true) return null;
  var hasMin = typeof r.sleepTimeMinute === 'number';
  var hasSec = typeof r.sleepTimeSecond === 'number';
  if (!hasMin && !hasSec) return null;
  var mins = hasMin ? r.sleepTimeMinute : 0;
  var secs = hasSec ? r.sleepTimeSecond : 0;
  if (mins <= 0 && secs <= 0) return 'off';
  for (var i = 0; i < SLEEP_NUMS.length; i++) {
    if (mins <= SLEEP_NUMS[i]) return String(SLEEP_NUMS[i]);
  }
  return String(SLEEP_NUMS[SLEEP_NUMS.length - 1]);
}

// Seconds until the sleep timer switches the TV off, or null: not running, or a TV that does not say.
function sleepLeft(r) {
  if (!r || r.returnValue !== true) return null;
  var left = toInt(r.sleepTimeMinute, 0) * 60 + toInt(r.sleepTimeSecond, 0);
  return left > 0 ? left : null;
}

function sleepFromSetting(s) {
  var v = s && s.sleepTimer;
  if (v === undefined || v === null) return 'off';
  var str = String(v).trim();
  return SLEEP_VALUES.indexOf(str) !== -1 ? str : 'off';
}

function getSleepTimer(luna, fallbackSettings, cb) {
  if (!luna) return cb(sleepFromSetting(fallbackSettings));
  luna(SLEEP_REMAIN, {}, function (r) {
    var live = sleepFromRemain(r);
    if (live !== null) return cb(live);
    if (fallbackSettings !== null && fallbackSettings !== undefined) return cb(sleepFromSetting(fallbackSettings));
    luna('com.webos.service.settings/getSystemSettings', { category: 'time', keys: ['sleepTimer'] }, function (sr) {
      cb(sleepFromSetting(sr && sr.settings));
    });
  });
}

function setSleepTimer(luna, value, cb) {
  var st = String(value == null ? 'off' : value).trim();
  if (SLEEP_VALUES.indexOf(st) === -1) {
    return cb({ ok: false, error: 'sleep timer must be one of ' + SLEEP_VALUES.join(', ') });
  }
  luna(SLEEP_ADD, { sleepTimeMinute: st === 'off' ? '0' : st }, function (r) {
    if (r && r.returnValue === true) return cb({ ok: true });
    luna('com.webos.service.settings/setSystemSettings',
      { category: 'time', settings: { sleepTimer: st } },
      function (sr) { cb({ ok: !!(sr && sr.returnValue) }); });
  });
}

module.exports = {
  fromSettings: fromSettings,
  set: set,
  SLEEP_VALUES: SLEEP_VALUES,
  SLEEP_ADD: SLEEP_ADD,
  SLEEP_REMAIN: SLEEP_REMAIN,
  sleepFromRemain: sleepFromRemain,
  sleepLeft: sleepLeft,
  getSleepTimer: getSleepTimer,
  setSleepTimer: setSleepTimer
};
