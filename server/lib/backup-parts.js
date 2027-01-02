/*
 * lib/backup-parts.js - the settings a backup carries beyond lgsettings.js's
 * rows and config.json: LG's settings that have a control of their own,
 * privacy, and what Glasshouse keeps for the TV's apps, keys and screen saver.
 *
 * Each is read as its switch on the dashboard shows it and restored through
 * the same control, so a restore does only what the switch would, and only
 * where this TV has it. NOT_CARRIED names every other control with the reason
 * it is left out; test-backup-scope.js fails on a control in neither, so a new
 * setting cannot go unnoticed.
 *
 * Strict ES5: runs on node 0.12.
 */

/** @type {function(string, Object, function(any): void): void} */
var luna = null;
/** @type {function(string, any, function(any): void): void} */
var control = null;
/** @type {any} */
var config = null;
/** @type {typeof import('./privacy')} */
var privacy = null;
/** @type {typeof import('./services')} */
var services = null;
/** @type {typeof import('./remotekeys')} */
var remoteKeys = null;
/** @type {typeof import('./quickaccess')} */
var quickAccess = null;
/** @type {typeof import('./screensavers')} */
var screensavers = null;
/** @type {typeof import('./apps')} */
var apps = null;
/** @type {typeof import('./home')} */
var home = null;
/** @type {typeof import('./iptv')} */
var iptv = null;
/** @type {typeof import('./resettime')} */
var resettime = null;
/** @type {typeof import('./habar') | null} */
var haBar = null;
/** @type {typeof import('./settingsbar') | null} */
var settingsBar = null;
/** @type {typeof import('./addons') | null} */
var addons = null;
/** @type {function(function(boolean): void): void} */
var alwaysOnSupported = function (cb) { cb(false); };

var browsers = require('./browsers');
var switchOff = require('./switchoff');

function isBool(v) { return typeof v === 'boolean'; }
function isOn(v) { return v === true || v === 'on' || v === 'ON' || v === 'true'; }
function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

// One of LG's system settings, or undefined where this TV has none.
function lgValue(category, key, cb) {
  luna('com.webos.service.settings/getSystemSettings', { category: category, keys: [key] }, function (r) {
    var v = r && r.returnValue !== false && r.settings ? r.settings[key] : undefined;
    cb(v === undefined || v === null || v === '' ? undefined : v);
  });
}

// An LG switch with a control of its own.
function lgSwitch(id, category, key, action, onTest) {
  return {
    id: id,
    action: action,
    valid: isBool,
    read: function (cb) {
      lgValue(category, key, function (v) { cb(v === undefined ? undefined : (onTest || isOn)(v)); });
    },
    write: function (v, cb) { control(action, v, cb); }
  };
}

// As alwaysOnSupported decides: a B8 keeps an alwaysOn value without the feature.
function whereAlwaysOn(part) {
  var read = part.read;
  part.read = function (cb) {
    alwaysOnSupported(function (yes) { if (!yes) return cb(undefined); read(cb); });
  };
  return part;
}

function hourValid(v) { return typeof v === 'number' && v % 1 === 0 && v >= 0 && v <= 23; }

/*
 * Each part: id, the control it restores through (action, where it has one),
 * valid(value), read(cb(value or undefined where this TV has none)),
 * write(value, cb({ ok, error })), and refuse(value, current), a reason a
 * value is not restored even though the TV offers it.
 */
var PARTS = [
  {
    id: 'iptvTimeshift',
    valid: function (v) { return !!iptv && (isBool(v) || iptv.validTimeshiftMode(v)); },
    read: function (cb) { cb(iptv ? iptv.timeshiftMode() : undefined); },
    write: function (v, cb) { cb(iptv.setTimeshift(isBool(v) ? { on: v } : { mode: v })); }
  },
  lgSwitch('lgLogo', 'other', 'lgLogoDisplay', 'lgLogo'),
  {
    id: 'switchOffPicture',
    action: 'switchOffPicture',
    valid: function (v) { return ['crt', 'logo', 'off'].indexOf(v) !== -1; },
    read: function (cb) {
      lgValue('other', 'lgLogoDisplay', function (v) { cb(switchOff.state(v === undefined ? undefined : isOn(v))); });
    },
    write: function (v, cb) { control('switchOffPicture', v, cb); }
  },
  lgSwitch('quickBoot', 'option', 'quickStartMode', 'quickBoot'),
  lgSwitch('wakeOnLan', 'network', 'wolwowlOnOff', 'wakeOnLan'),
  lgSwitch('deviceDetection', 'other', 'ueiEnable', 'deviceDetection'),
  lgSwitch('standbyLight', 'option', 'standByLight', 'standbyLight'),
  whereAlwaysOn(lgSwitch('alwaysOn', 'general', 'alwaysOn', 'alwaysReady')),
  whereAlwaysOn({
    id: 'alwaysOnOffStart',
    action: 'alwaysReadyOffStart',
    valid: hourValid,
    read: function (cb) {
      lgValue('general', 'alwaysOnDisableStartHour', function (v) {
        var h = v === undefined ? NaN : parseInt(String(v), 10);
        cb(hourValid(h) ? h : undefined);
      });
    },
    write: function (v, cb) { control('alwaysReadyOffStart', String(v), cb); }
  }),
  whereAlwaysOn({
    id: 'nightlyRefresh',
    action: 'nightlyRefresh',
    valid: isBool,
    read: function (cb) {
      if (!resettime || !resettime.supported()) return cb(undefined);
      cb(resettime.enabled());
    },
    write: function (v, cb) { control('nightlyRefresh', v, cb); }
  }),
  // 'allEnabled' (with the wallpaper) or 'alwaysReady' (dark): only the first is offered.
  lgSwitch('alwaysReadyScreen', 'general', 'lifeOnScreenMode', 'alwaysReadyScreen', function (v) { return v !== 'off'; }),
  {
    id: 'homeAutoLaunch',
    action: 'homeAutoLaunch',
    valid: isBool,
    // While Glasshouse Home holds it off, the owner's choice is what the switch shows.
    read: function (cb) {
      lgValue('general', 'homeAutoLaunch', function (v) {
        if (v === undefined) return cb(undefined);
        cb(!!(home && home.autoLaunchHeld()) || isOn(v));
      });
    },
    write: function (v, cb) { control('homeAutoLaunch', v, cb); }
  },
  {
    // The language of what Glasshouse shows on the TV.
    id: 'tvLanguage',
    action: 'tvLanguage',
    valid: function (v) { return typeof v === 'string' && /^([a-z]{2}(-[a-z]{2})?)?$/.test(v); },
    read: function (cb) { cb(config && typeof config.tvLanguage === 'string' ? config.tvLanguage : undefined); },
    write: function (v, cb) { control('tvLanguage', v, cb); }
  },
  {
    id: 'clockHour12',
    action: 'clockHour12',
    valid: isBool,
    read: function (cb) {
      luna('com.webos.service.systemservice/getPreferences', { keys: ['timeFormat'] }, function (r) {
        var v = r && r.timeFormat;
        cb(v === 'HH12' ? true : v === 'HH24' ? false : undefined);
      });
    },
    write: function (v, cb) { control('clockHour12', v, cb); }
  },
  {
    id: 'limitAdTracking',
    action: 'limitAdTracking',
    valid: isBool,
    read: function (cb) {
      luna('com.webos.settingsservice/getSystemSettings', { category: 'general', keys: ['lmt'] }, function (r) {
        var v = r && r.settings && r.settings.lmt;
        cb(v === undefined || v === null ? undefined : String(v).toLowerCase() === 'on');
      });
    },
    write: function (v, cb) { control('limitAdTracking', v, cb); }
  },
  {
    /*
     * Live content recognition is LG's agreements as well as a setting, and
     * switching it on agrees to them: a file only switches it off.
     */
    id: 'acr',
    action: 'acr',
    valid: isBool,
    read: function (cb) {
      privacy.collectPrivacy(function (p) {
        cb(p && p.acr && typeof p.acr.consentOn === 'boolean' ? p.acr.consentOn : undefined);
      });
    },
    refuse: function (v, current) { return v && !current ? 'consent' : null; },
    write: function (v, cb) { control('acr', v, cb); }
  },
  {
    id: 'adBlock',
    action: 'setAdBlock',
    valid: function (v) { return v === 'off' || v === 'ads' || v === 'full'; },
    read: function (cb) { cb(privacy.adBlockMode()); },
    write: function (v, cb) { control('setAdBlock', v, cb); }
  },
  {
    // The owner's own list of hosts to block, or null for none.
    id: 'adBlockList',
    valid: function (v) {
      return v === null || (isObject(v) && (v.mode === 'add' || v.mode === 'replace') && Array.isArray(v.names) &&
        v.names.length > 0 && v.names.every(function (n) { return typeof n === 'string' && n.length <= 253; }) &&
        isBool(v.enabled));
    },
    read: function (cb) {
      var c = privacy.customHosts();
      cb(c ? { mode: c.mode, names: c.names, enabled: c.enabled } : null);
    },
    write: function (v, cb) {
      if (!v) return privacy.setCustomHosts({ clear: true }, cb);
      privacy.setCustomHosts({ mode: v.mode, text: v.names.join('\n') }, function (r) {
        if (!r || !r.ok || v.enabled) return cb(r);
        privacy.setCustomHosts({ enabled: false }, cb);
      });
    }
  },
  {
    // { id: switched off } for the background services this TV lists.
    id: 'services',
    action: 'service',
    valid: function (v) {
      return isObject(v) && Object.keys(v).every(function (k) { return isBool(v[k]); });
    },
    read: function (cb) {
      services.getServices(function (r) {
        if (!r || !r.supported) return cb(undefined);
        var out = {};
        (r.services || []).forEach(function (s) { out[s.id] = !!s.disabled; });
        cb(out);
      });
    },
    // Only those both TVs list: one this TV lacks is left out, one the file lacks left as it is.
    merge: function (v, current) {
      var out = {};
      Object.keys(current).forEach(function (k) { out[k] = v.hasOwnProperty(k) ? v[k] : current[k]; });
      return out;
    },
    write: function (v, cb, current) {
      var ids = Object.keys(v).filter(function (k) { return v[k] !== current[k]; });
      var failed = [];
      (function next(i) {
        if (i >= ids.length) return cb({ ok: !failed.length, error: failed.length ? failed.join(', ') : undefined });
        services.toggleService(ids[i], v[ids[i]], function (r) {
          if (!r || !r.ok) failed.push(ids[i]);
          next(i + 1);
        });
      })(0);
    }
  },
  {
    // Network device scans: off holds LG's lookup service down, as its switch in Devices does.
    id: 'deviceScans',
    action: 'deviceScans',
    valid: isBool,
    read: function (cb) {
      cb(services.available('iconnectivity') ? !services.isDisabled('iconnectivity') : undefined);
    },
    write: function (v, cb) { control('deviceScans', v, cb); }
  },
  {
    // Each web page saved to the Home screen, as { title, address }. A restore adds those missing.
    id: 'savedPages',
    valid: function (v) {
      return Array.isArray(v) && v.length <= 100 && v.every(function (p) {
        return isObject(p) && typeof p.title === 'string' && p.title.length <= 60 &&
          typeof p.address === 'string' && /^https?:\/\//i.test(p.address) && p.address.length <= 2048;
      });
    },
    read: function (cb) {
      luna('com.webos.applicationManager/listLaunchPoints', {}, function (r) {
        if (!r || !Array.isArray(r.launchPoints)) return cb(undefined);
        cb(r.launchPoints.filter(function (p) {
          return browsers.isSavedPage(p) && p.params && typeof p.params.target === 'string';
        }).map(function (p) { return { title: String(p.title || ''), address: p.params.target }; }));
      });
    },
    merge: function (v, current) {
      var have = current.map(function (p) { return p.address; });
      return current.concat(v.filter(function (p) { return have.indexOf(p.address) === -1; }));
    },
    write: function (v, cb, current) {
      var add = v.slice(current.length);
      var failed = [];
      (function next(i) {
        if (i >= add.length) return cb({ ok: !failed.length, error: failed.length ? failed.join(', ') : undefined });
        apps.addSavedPage(add[i].address, add[i].title, function (r) {
          if (!r || !r.ok) failed.push(add[i].address);
          next(i + 1);
        });
      })(0);
    }
  },
  {
    // { key: what it opens, '' for nothing, null for as LG has it }, for the keys this TV offers.
    id: 'remoteKeys',
    action: 'remoteKey',
    valid: function (v) {
      return isObject(v) && Object.keys(v).every(function (k) {
        return v[k] === null || (typeof v[k] === 'string' && v[k].length <= 200);
      });
    },
    read: function (cb) {
      remoteKeys.getRemoteKeys(function (r) {
        if (!r || !r.supported) return cb(undefined);
        var out = {};
        (r.keys || []).forEach(function (k) { out[k.key] = k.action === 'lg' ? null : k.action === 'nothing' ? '' : k.id; });
        cb(out);
      }, null, true); // Save the owner's choices beneath the navigation preset.
    },
    merge: function (v, current) {
      var out = {};
      Object.keys(current).forEach(function (k) { out[k] = v.hasOwnProperty(k) ? v[k] : current[k]; });
      return out;
    },
    // A key set to an app this TV lacks is refused by setRemoteKey, and named.
    write: function (v, cb, current) {
      var keys = Object.keys(v).filter(function (k) { return v[k] !== current[k]; });
      var failed = [];
      (function next(i) {
        if (i >= keys.length) return cb({ ok: !failed.length, error: failed.length ? failed.join(', ') : undefined });
        var to = v[keys[i]];
        remoteKeys.setRemoteKey(keys[i], to === null ? 'lg' : to === '' ? 'nothing' : 'open', to || '', function (r) {
          if (!r || !r.ok) failed.push(keys[i]);
          next(i + 1);
        }, false, 'backup');
      })(0);
    }
  },
  {
    // { key: what holding it does, null for none of its own }, after the presses, as some of those rule a hold out.
    id: 'remoteHolds',
    valid: function (v) {
      return isObject(v) && Object.keys(v).every(function (k) {
        return v[k] === null || (typeof v[k] === 'string' && !!v[k] && v[k].length <= 200);
      });
    },
    read: function (cb) {
      remoteKeys.getRemoteKeys(function (r) {
        var out = {}, any = false;
        ((r && r.supported && r.keys) || []).forEach(function (k) { if (k.hold) { out[k.key] = k.hold.id || null; any = true; } });
        cb(any ? out : undefined);
      }, null, true); // Save the owner's choices beneath the navigation preset.
    },
    merge: function (v, current) {
      var out = {};
      Object.keys(current).forEach(function (k) { out[k] = v.hasOwnProperty(k) ? v[k] : current[k]; });
      return out;
    },
    write: function (v, cb, current) {
      var keys = Object.keys(v).filter(function (k) { return v[k] !== current[k]; });
      var failed = [];
      (function next(i) {
        if (i >= keys.length) return cb({ ok: !failed.length, error: failed.length ? failed.join(', ') : undefined });
        var to = v[keys[i]];
        remoteKeys.setRemoteKey(keys[i], to ? 'open' : 'lg', to || '', function (r) {
          if (!r || !r.ok) failed.push(keys[i]);
          next(i + 1);
        }, true, 'backup');
      })(0);
    }
  },
  {
    // How many points one press of a Brightness key moves the picture, kept with the remote keys.
    id: 'brightnessStep',
    valid: function (v) { return typeof v === 'number' && v % 1 === 0 && v >= 1 && v <= 50; },
    read: function (cb) {
      remoteKeys.getRemoteKeys(function (r) {
        cb(r && r.supported && typeof r.brightnessStep === 'number' ? r.brightnessStep : undefined);
      });
    },
    write: function (v, cb) { remoteKeys.setBrightnessStep(v, cb); }
  },
  {
    // How the level bar of a Brightness key looks, 'lg', 'horizontal', 'vertical' or 'none', kept with the remote keys.
    id: 'brightnessBarStyle',
    valid: function (v) { return v === 'lg' || v === 'horizontal' || v === 'vertical' || v === 'none'; },
    read: function (cb) {
      remoteKeys.getRemoteKeys(function (r) {
        cb(r && r.supported && typeof r.brightnessBarStyle === 'string' ? r.brightnessBarStyle : undefined);
      });
    },
    write: function (v, cb) { remoteKeys.setBrightnessBarStyle(v, cb); }
  },
  {
    // Whether an ARC receiver's volume is drawn as the volume bar, kept with the remote keys.
    id: 'speakerVolumeBar',
    valid: function (v) { return typeof v === 'boolean'; },
    read: function (cb) {
      remoteKeys.getVolumeSettings(function (r) {
        cb(r && r.speakerBarOffered ? !!r.speakerVolumeBar : undefined);
      });
    },
    write: function (v, cb) { remoteKeys.setSpeakerVolumeBar(v, cb); }
  },
  {
    // Whether the TV's own volume is drawn in the overlay on webOS 11, kept with the remote keys.
    id: 'tvVolumeBar',
    valid: function (v) { return typeof v === 'boolean'; },
    read: function (cb) {
      remoteKeys.getVolumeSettings(function (r) {
        cb(r && r.tvVolumeBarOffered ? !!r.tvVolumeBar : undefined);
      });
    },
    write: function (v, cb) { remoteKeys.setTvVolumeBar(v, cb); }
  },
  {
    // The volume overlay's look on webOS 11 (the pill or the dial), kept with the remote keys.
    id: 'overlayStyle',
    valid: function (v) { return v === 'vertical' || v === 'dial' || v === 'dial-corner'; },
    read: function (cb) {
      remoteKeys.getVolumeSettings(function (r) {
        cb(r && r.overlayStyleOffered ? (r.overlayStyle || 'vertical') : undefined);
      });
    },
    write: function (v, cb) { remoteKeys.setOverlayStyle(v, cb); }
  },
  {
    // Whether the Remote tab is folded to the remote(s) detected: { mode: 'auto' | 'all' }.
    id: 'remoteSelection',
    action: 'remoteSelection',
    valid: function (v) {
      return isObject(v) && (v.mode === 'auto' || v.mode === 'all');
    },
    read: function (cb) {
      remoteKeys.getRemoteKeys(function (r) {
        if (!r || !r.supported || !r.remotes) return cb(undefined);
        cb({ mode: r.remotes.mode });
      });
    },
    write: function (v, cb) { remoteKeys.setRemoteSelection(v.mode, cb); }
  },
  {
    // { '1'..'9': what the key opens, '' for nothing }.
    id: 'quickAccess',
    action: 'quickAccess',
    valid: function (v) {
      return isObject(v) && Object.keys(v).every(function (k) {
        return /^[1-9]$/.test(k) && typeof v[k] === 'string' && v[k].length <= 200;
      });
    },
    read: function (cb) {
      quickAccess.getQuickAccess(function (r) {
        if (!r || !r.supported) return cb(undefined);
        var out = {};
        (r.keys || []).forEach(function (k) { out[String(k.key)] = k.id || ''; });
        cb(out);
      });
    },
    merge: function (v, current) {
      var out = {};
      Object.keys(current).forEach(function (k) { out[k] = v.hasOwnProperty(k) ? v[k] : current[k]; });
      return out;
    },
    write: function (v, cb, current) {
      var keys = Object.keys(v).filter(function (k) { return v[k] !== current[k]; });
      var failed = [];
      (function next(i) {
        if (i >= keys.length) return cb({ ok: !failed.length, error: failed.length ? failed.join(', ') : undefined });
        quickAccess.setQuickAccess(Number(keys[i]), v[keys[i]], function (r) {
          if (!r || !r.ok) failed.push(keys[i]);
          next(i + 1);
        });
      })(0);
    }
  },
  {
    // { mode, level }: a screen saver this TV has, or LG's own.
    id: 'screensaver',
    action: 'screensaverMode',
    valid: function (v) {
      return isObject(v) && typeof v.mode === 'string' && v.mode.length <= 100 && (v.level === 'dim' || v.level === 'bright');
    },
    read: function (cb) { cb({ mode: screensavers.screensaverMode(), level: screensavers.screensaverLevel() }); },
    refuse: function (v) {
      var hit = screensavers.screensaverList().modes.filter(function (s) { return s.id === v.mode; })[0];
      return !hit ? 'absent' : !hit.available ? 'inactive' : null;
    },
    write: function (v, cb) { control('screensaverMode', v, cb); }
  },
  {
    id: 'audioPauseHeadphones',
    action: 'audioPauseHeadphones',
    valid: isBool,
    read: function (cb) { cb(!!config && config.audioPauseHeadphones === true); },
    write: function (v, cb) { control('audioPauseHeadphones', v, cb); }
  },
  {
    // The outputs a Sound output key goes through.
    id: 'soundOutputButton',
    action: 'soundOutputButton',
    valid: function (v) { return Array.isArray(v) && v.length <= 30 && v.every(function (id) { return typeof id === 'string' && /^[a-z0-9_]{1,80}$/.test(id); }); },
    read: function (cb) { cb(config && Array.isArray(config.soundOutputButton) ? config.soundOutputButton : undefined); },
    write: function (v, cb) { control('soundOutputButton', v, cb); }
  },
  {
    id: 'audioOutputPreference',
    action: 'audioOutputPreference',
    valid: function (v) { return typeof v === 'string' && (v === '' || /^[a-z0-9_]{1,80}$/.test(v)); },
    read: function (cb) { cb(config ? config.audioOutputPreference : undefined); },
    write: function (v, cb) { control('audioOutputPreference', v, cb); }
  },
  {
    id: 'notificationSound',
    action: 'notificationSound',
    valid: isBool,
    read: function (cb) { cb(!!config && config.notificationSound === true); },
    write: function (v, cb) { control('notificationSound', v, cb); }
  },
  {
    id: 'muteDim',
    action: 'muteDim',
    valid: isBool,
    read: function (cb) { cb(!!config && config.muteDim === true); },
    write: function (v, cb) { control('muteDim', v, cb); }
  },
  {
    // Minutes before LG's idle screen saver starts (webOS 10+: 3, 10, 20 or 30).
    id: 'screensaverIdleTimer',
    action: 'screensaverIdleTimer',
    valid: function (v) { return v === 3 || v === 10 || v === 20 || v === 30; },
    read: function (cb) {
      if (!screensavers || typeof screensavers.readIdleTimer !== 'function') return cb(undefined);
      screensavers.readIdleTimer(function (n) { cb(n !== null ? n : undefined); });
    },
    write: function (v, cb) { control('screensaverIdleTimer', v, cb); }
  },
  {
    // Minutes of screen saver before the TV switches off, 0 for never.
    id: 'screensaverPowerOff',
    action: 'screensaverPowerOff',
    valid: function (v) { return typeof v === 'number' && v % 1 === 0 && v >= 0 && v <= 1440; },
    read: function (cb) { cb(config && typeof config.screensaverPowerOffMinutes === 'number' ? config.screensaverPowerOffMinutes : 0); },
    write: function (v, cb) { control('screensaverPowerOff', v || '', cb); }
  },
  {
    id: 'haBar',
    valid: function (v) {
      return Array.isArray(v) && v.length <= 16 && v.every(function (item) {
        return isObject(item) && typeof item.id === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(item.id) &&
          (item.label === undefined || (typeof item.label === 'string' && item.label.length <= 40)) &&
          (item.control === undefined || typeof item.control === 'boolean');
      });
    },
    read: function (cb) { cb(haBar ? haBar.listConfig().entities : []); },
    refuse: function () { return haBar ? null : 'absent'; },
    write: function (v, cb) { cb(haBar.saveConfig(v)); }
  },
  {
    // What Glasshouse Settings shows and in what order, once chosen.
    id: 'settingsBarControls',
    valid: function (v) { return !!settingsBar && settingsBar.validControls(v); },
    read: function (cb) { cb(settingsBar && settingsBar.hasChoice() ? settingsBar.chosen() : undefined); },
    refuse: function () { return settingsBar ? null : 'absent'; },
    write: function (v, cb) { cb(settingsBar.choose(v)); }
  },
  {
    /*
     * The settings each add-on was given on the dashboard, by add-on id. Put
     * back for the add-ons this TV has; the add-ons themselves are installed
     * from the catalog, as screen savers are.
     */
    id: 'addonSettings',
    valid: function (v) {
      if (!isObject(v)) return false;
      return Object.keys(v).every(function (id) { return /^[a-z0-9][a-z0-9-]{0,31}$/.test(id) && isObject(v[id]); });
    },
    read: function (cb) {
      if (!addons) return cb(undefined);
      var out = {};
      addons.list().forEach(function (a) {
        var saved = addons.saved(a.id);
        if (Object.keys(saved).length) out[a.id] = saved;
      });
      cb(out);
    },
    // Only the add-ons installed here; the rest of current stays as it is.
    merge: function (v, current) {
      var out = {};
      Object.keys(current || {}).forEach(function (id) { out[id] = current[id]; });
      Object.keys(v).forEach(function (id) { if (addons && addons.get(id)) out[id] = v[id]; });
      return out;
    },
    write: function (v, cb, current) {
      var ids = Object.keys(v).filter(function (id) { return JSON.stringify(v[id]) !== JSON.stringify((current || {})[id]); });
      var error = null;
      (function next(i) {
        if (i >= ids.length) return cb(error ? { ok: false, error: error } : { ok: true });
        addons.setSettings(ids[i], v[ids[i]], function (r) {
          if (!r.ok && !error) error = ids[i] + ': ' + r.error;
          next(i + 1);
        });
      })(0);
    }
  }
];

/*
 * The controls a backup leaves out, by the reason given in the Server tab's
 * docs: 'action' does something now rather than keep a setting; 'panel' is
 * tuned to one panel or risky on another; 'access', 'experimental' and
 * 'tvName' are left out as config.json's are; 'choose' is to be decided on
 * each TV; 'carried' is in a backup another way.
 */
var NOT_CARRIED = {
  volume: 'action', soundSystemVolume: 'action', volumeStep: 'action', mute: 'action', screenOff: 'action', screenOn: 'action', signalInfo: 'action',
  input: 'action', sendText: 'action', launch_app: 'action', launchApp: 'action', launch_url: 'action',
  launchUrl: 'action', close_app: 'action', closeApp: 'action', playback: 'action', media: 'action',
  inputType: 'choose',
  resetAdId: 'action', clearAdCookies: 'action', privacyAllOff: 'action', sleepTimer: 'action',
  piccap: 'action', huesync: 'action', huesyncSetting: 'external Hue Sync app settings, not stored by Glasshouse', serviceMenuOpen: 'action', serviceMenuPin: 'action', tvAppInstall: 'action', tvAppRemove: 'action',
  rcu: 'action', keyboardText: 'action', keyboardKey: 'action', screensaver: 'action', toast: 'action',
  screensaverPreview: 'action', screensaverRandomPool: 'choose',
  powerOn: 'action', powerOff: 'action', reboot: 'action', refresherSchedule: 'action', refresherCancel: 'action',
  soundTest: 'action', channel: 'action', openChannel: 'action', pictureReset: 'action', whiteBalanceReset: 'action',
  updateCheck: 'action', update: 'action', updateRollback: 'action', clearHistory: 'action',
  // Picture settings are kept per input and picture mode, and suit the panel.
  picture_mode: 'panel', pictureMode: 'panel', energySaving: 'panel', backlight: 'panel',
  testCard: 'action', pictureSave: 'panel', pictureApply: 'action', pictureUndo: 'action', pictureForget: 'action', pictureTime: 'panel', picturePlace: 'panel',
  screenShift: 'panel', logoDimming: 'panel', oledProtection: 'panel', serviceMenuLock: 'panel',
  // LG's sound section, carried as lgsettings.js's rows.
  sound_output: 'carried', soundOutput: 'carried',
  // The logo light is only on some models, and is the same switch as the standby light on others.
  logoLight: 'panel',
  // LG's own agreements, each one a choice to make on the TV.
  consent: 'choose',
  // An On or Off Timer wakes or switches off the TV it was set on.
  powerTimer: 'choose',
  blockTvUpdates: 'choose',
  stopTvUpdater: 'experimental',
  appAutoUpdate: 'choose',
  // Rewrites LG's app list and restarts its app manager; Glasshouse Home's own hiding is in the layout.
  tileHiding: 'choose',
  // Rewrites LG's No Signal screen, as tile hiding rewrites its app list.
  plainNoSignal: 'choose',
  // Screen saver entity slots, colors, own settings and Video fallback can be chosen per TV.
  screensaverEntities: 'choose', screensaverColor: 'choose', screensaverSettings: 'choose', screensaverVideoFallback: 'choose',
  setTileHidingAllowed: 'experimental', setWebos10ScreensaversAllowed: 'experimental', setNativeKeyFilterAllowed: 'experimental', setInputBarAllowed: 'experimental', setPointerEnabled: 'experimental', setLunaViaPalmbus: 'experimental', setScreen120Hz: 'experimental', setFastFullscreen: 'experimental', btStandby: 'experimental', usbPower: 'experimental', usbSockets: 'experimental', setPointerSettings: 'experimental',
  setNetworkDebuggerAllowed: 'access', setDashboardPort: 'access',
  setDeviceName: 'tvName',
  // config.json's, in backup.js's GLASSHOUSE.
  // The adBlock part's control under its other names.
  adblock: 'carried', toggleAdBlock: 'carried',
  updateAutoCheck: 'carried', updateAskOnTv: 'carried', updateAutoInstall: 'carried', updateAutoInstallDelay: 'carried', closeInputBanner: 'carried', hideInputBanner: 'carried', closeInputApps: 'carried', setPrometheusEnabled: 'carried', setNtpServer: 'carried', setNtpEnabled: 'carried',
  setHistoryEnabled: 'carried', setBackupDaily: 'carried', setPageBrowser: 'carried',
  // One of lgsettings.js's rows: carried by its section.
  lgSetting: 'carried'
};

function init(opts) {
  luna = opts.luna;
  control = opts.control;
  config = opts.config || null;
  privacy = opts.privacy;
  services = opts.services;
  remoteKeys = opts.remoteKeys;
  quickAccess = opts.quickAccess;
  screensavers = opts.screensavers;
  apps = opts.apps;
  home = opts.home || null;
  iptv = opts.iptv || null;
  if (opts.resettime) resettime = opts.resettime;
  if (opts.habar || opts.haBar) haBar = opts.habar || opts.haBar;
  if (opts.settingsBar) settingsBar = opts.settingsBar;
  if (opts.addons) addons = opts.addons;
  if (opts.alwaysOnSupported) alwaysOnSupported = opts.alwaysOnSupported;
}

module.exports = {
  init: init,
  PARTS: PARTS,
  NOT_CARRIED: NOT_CARRIED
};
