// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var msg = require('./say').msg;
var fs = require('fs');
var readTrimmed = require('./util').readTrimmed;
var monotonicMs = require('./util').monotonicMs;
var names = require('./names');

var SERVICE_MENU_APP = 'com.webos.app.factorywin';
var SERVICE_MENUS = { ezAdjust: 1, inStart: 1 };
var OLED_EPL = 'com.webos.service.oledepl';
var OLED_SYSPROP = 'com.webos.service.tv.systemproperty';

var luna = null;
// The luna queue's first lane: the panel type is part of what the start waits on.
var lunaFirst = null;
var config = {};
var isOled = null;   // null = not yet determined
var cachedOled = null;
var lastOledCheck = 0;
/*
 * The panel hours from the system properties service. An A1 (webOS 6) answers
 * "Not found any keys" and a C2 (webOS 9.2) "Invalid argument" for both keys
 * (#1418), and both read them from the panel controller instead.
 */
var SYSPROP_PANEL_SKIP_MS = 10 * 60 * 1000;
var syspropPanelSkipUntil = 0;
var oledProtVia = null;
var gsrStressCountSupported = null;

function hasGsrStressCount() {
  return gsrStressCountSupported;
}

function clearCache() {
  cachedOled = null;
  lastOledCheck = 0;
}

function getIsOled() {
  return isOled;
}

// OLED sets whose model number does not start with "OLED": the Flex
// (42LX3Q6LA, 42LX3QPUA), the Objet Pose (42/48/55LX1QPUA) and the Easel
// (65ART90E6QA, 65ART90EPUA). The ART10 StanbyME is LCD, hence ART9 only.
var OLED_MODELS = [/^\d{2}LX\d/i, /^\d{2}ART9\d/i];

function oledByModel(model) {
  if (/oled/i.test(model)) return true;
  for (var i = 0; i < OLED_MODELS.length; i++) {
    if (OLED_MODELS[i].test(model)) return true;
  }
  return false;
}

// Pixel refresher records exist only on OLED. Panel usage time is no
// evidence either way: an LCD 50UP81006LR (webOS 6.5.0) reports it too.
function hasPnwashRecords() {
  return fs.existsSync('/mnt/lg/cmn_data/pnwash/autoOffRsLastTime') ||
         fs.existsSync('/mnt/lg/cmn_data/pnwash/autoOffRsTime');
}

// As telemetry's device detection: a lost answer at start should not settle
// the panel type for the life of the process.
var MODEL_TRIES = 3;
var MODEL_RETRY_MS = 3000;

function detectOled(cb, triesLeft) {
  cb = cb || function () {};
  if (isOled !== null) return cb(isOled);
  if (triesLeft === undefined) triesLeft = MODEL_TRIES - 1;

  var forced = config.panel || (config.device && config.device.panel);
  if (forced) {
    isOled = /oled/i.test(forced);
    console.log('panel: ' + (isOled ? 'OLED' : 'not OLED') + ' (from config)');
    return cb(isOled);
  }
  if (fs.existsSync('/var/luna/preferences/paneltype_oled')) {
    isOled = true;
    console.log('panel: OLED (paneltype_oled present)');
    return cb(true);
  }
  if (!luna) return cb(false);

  luna('com.webos.service.tv.systemproperty/getSystemProperties',
    { keys: ['modelName'] },
    function (res) {
      var model = (res && res.modelName) || (config.device && config.device.model) || '';
      // "webOS TV" is the placeholder telemetry sets when it could not read one.
      if (model === 'webOS TV') model = '';
      if (!model && !(res && res.returnValue) && triesLeft > 0) {
        return setTimeout(function () { detectOled(cb, triesLeft - 1); }, MODEL_RETRY_MS);
      }
      if (model && oledByModel(model)) {
        isOled = true;
        console.log('panel: OLED (model ' + model + ')');
        return cb(true);
      }
      // Checked for a named model too: not every OLED has a model number
      // that says so, and the list above only covers the ones reported.
      if (hasPnwashRecords()) {
        isOled = true;
        console.log('panel: OLED (detected via pnwash records' + (model ? ', model ' + model : '') + ')');
        return cb(true);
      }
      isOled = false;
      console.log('panel: ' + (model ? 'not OLED (model ' + model + ')' : 'model unknown and no OLED records') +
                  ' - panel features disabled (set "panel" in config.json to override)');
      cb(false);
    });
}

function serviceMenuState(cb) {
  var present = fs.existsSync('/usr/palm/applications/' + SERVICE_MENU_APP);
  if (!luna) {
    return cb({ ok: false, error: 'no luna wrapper' });
  }
  luna('com.webos.settingsservice/getSystemSettings',
       { category: 'other', keys: ['svcMenuFlag'] }, function (r) {
    var flag = (r && r.returnValue === true && r.settings &&
                typeof r.settings.svcMenuFlag !== 'undefined') ? r.settings.svcMenuFlag : null;
    cb({
      ok: true,
      app: present,
      lockable: flag !== null,
      locked: (flag === null) ? null : (flag === true),
      writable: config.allowControl
    });
  });
}

function setServiceMenuLock(locked, cb) {
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });
  luna('com.webos.settingsservice/setSystemSettings',
       { category: 'other', settings: { svcMenuFlag: !!locked } }, function (r) {
    if (!r || r.returnValue !== true) return cb({ ok: false, error: msg('srv.tvRefused', 'the TV would not change it') });
    serviceMenuState(function (st) {
      cb({ ok: st.locked === !!locked, state: st,
           error: st.locked === !!locked ? undefined : 'the setting did not take' });
    });
  });
}

function openServiceMenu(which, cb) {
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });
  var key = SERVICE_MENUS[which] ? which : 'ezAdjust';
  luna('com.webos.applicationManager/launch',
       { id: SERVICE_MENU_APP, params: { irKey: key } }, function (r) {
    cb({ ok: !!(r && r.returnValue), menu: key });
  });
}

function oledProtControllable() {
  return oledProtVia === 'epl' || oledProtVia === 'sysprop';
}

function readViaSysprop(cb, first) {
  if (!luna) return cb(null);
  var via = (first && lunaFirst) || luna;
  via(OLED_SYSPROP + '/getProperties', { keys: ['OledTPC', 'OledGSR'] }, function (r) {
    gsrStressCountSupported = false;
    if (!r || r.returnValue !== true || typeof r.OledTPC === 'undefined') {
      oledProtVia = false;
      return cb(null);
    }
    oledProtVia = 'sysprop';
    cb({
      gsr: String(r.OledGSR) === 'true',
      tpc: String(r.OledTPC) === 'true',
      gsrStressCount: null
    });
  });
}

// first: through the luna queue's first lane, for the discovery a start waits on.
function readOledProtections(cb, first) {
  if (oledProtVia === 'sysprop') return readViaSysprop(cb, first);
  if (!luna) return cb(null);
  var via = (first && lunaFirst) || luna;
  via(OLED_EPL + '/getGlobalStressReduction', {}, function (gsr) {
    if (!gsr || gsr.returnValue !== true) return readViaSysprop(cb, first);
    var stressCount = (typeof gsr.stressCount === 'number') ? gsr.stressCount : null;
    gsrStressCountSupported = stressCount !== null;
    via(OLED_EPL + '/getTemporalPeakControl', {}, function (tpc) {
      oledProtVia = 'epl';
      cb({
        gsr: gsr.enable === true,
        gsrStressCount: stressCount,
        tpc: (tpc && tpc.returnValue === true) ? tpc.enable === true : null
      });
    });
  });
}

function setOledProtection(which, enabled, cb) {
  if (which !== 'gsr' && which !== 'tpc') {
    return cb({ ok: false, error: 'unknown protection: ' + which });
  }
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });

  function afterWrite(r) {
    clearCache();
    if (!r || r.returnValue !== true) {
      return cb({ ok: false, error: msg('srv.tvRefused', 'the TV would not change it') });
    }
    readOledProtections(function (state) {
      var now = state ? (which === 'gsr' ? state.gsr : state.tpc) : null;
      cb({ ok: now === !!enabled, state: state,
           error: now === !!enabled ? undefined : 'the setting did not take' });
    });
  }

  readOledProtections(function () {
    if (oledProtVia === 'sysprop') {
      var prop = {};
      prop[which === 'gsr' ? 'OledGSR' : 'OledTPC'] = enabled ? 'true' : 'false';
      return luna(OLED_SYSPROP + '/setProperties', prop, afterWrite);
    }
    if (oledProtVia !== 'epl') {
      return cb({ ok: false, error: msg('srv.oled.notOffered', 'this TV does not offer the control') });
    }
    var method = (which === 'gsr') ? 'setGlobalStressReduction' : 'setTemporalPeakControl';
    luna(OLED_EPL + '/' + method, { enable: !!enabled }, afterWrite);
  });
}

function requestClearPanelNoise(mode, cb) {
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });
  luna('com.webos.service.tv.display/requestClearPanelNoise', { mode: mode }, function (r) {
    clearCache();
    cb({ ok: !!(r && r.returnValue) });
  });
}

/*
 * Whether a panel cycle runs: pnwash/state starts with 2 while one does (a
 * C2 on webOS 9.2.2 has no jobScope file). jobScope is read only where there
 * is no state file: an OLED65E6V (webOS 3) keeps it at 1 with the TV on and
 * no cycle running, so the dashboard said "Completing Panel Maintenance"
 * throughout (#2313).
 */
function pnwashRunning() {
  var state = readTrimmed('/mnt/lg/cmn_data/pnwash/state');
  if (state !== null) return state.indexOf('2') === 0;
  return readTrimmed('/mnt/lg/cmn_data/pnwash/jobScope') === '1';
}

function refreshOledStats(picSettings, pState, cb) {
  var now = Date.now();
  if (cachedOled && (now - lastOledCheck < 30000)) {
    if (picSettings) {
      if (picSettings.screenShift) cachedOled.screen_shift = picSettings.screenShift;
      if (picSettings.logoLuminanceAdjust) cachedOled.logo_dimming = picSettings.logoLuminanceAdjust;
    }
    var compCached = names.compensationStatus(pnwashRunning());
    cachedOled.comp_status = compCached.display;
    cachedOled.comp_status_label = compCached.detail;
    return cb(cachedOled);
  }

  var autoPnwashRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/autoPnwashTime') ||
                      readTrimmed('/mnt/lg/cmn_data/pnwash/autoJbLastTime');
  var lastRefresher = autoPnwashRaw ? parseInt(autoPnwashRaw, 10) : 0;

  var autoOffRsRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/autoOffRsTime') ||
                     readTrimmed('/mnt/lg/cmn_data/pnwash/autoOffRsLastTime');
  var fsLastCompHours = autoOffRsRaw ? parseInt(autoOffRsRaw, 10) : null;

  var compIntervalRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/autoOffRsIntervalHomeMode');
  var compIntervalUnits;
  var compInterval;
  if (compIntervalRaw) {
    compIntervalUnits = parseInt(compIntervalRaw, 10);
    if (!compIntervalUnits || compIntervalUnits <= 0) compIntervalUnits = 24;
    compInterval = Math.round((compIntervalUnits * 10 / 60) * 10) / 10;
  } else {
    var compIntervalHoursRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/autoOffRsInterval');
    var hVal = compIntervalHoursRaw ? parseFloat(compIntervalHoursRaw) : 4;
    if (!hVal || hVal <= 0) hVal = 4;
    compInterval = hVal;
    compIntervalUnits = Math.round(hVal * 6);
  }
  if (compInterval < 0.5 || compInterval > 24) compInterval = 4;

  var autoJbIntervalRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/autoJbInterval');
  var REFRESHER_INTERVAL_HOURS = autoJbIntervalRaw ? parseInt(autoJbIntervalRaw, 10) : 2000;
  if (!REFRESHER_INTERVAL_HOURS || REFRESHER_INTERVAL_HOURS <= 0) REFRESHER_INTERVAL_HOURS = 2000;

  function finishOledStats(usageUnits, lastCompUnits, dispRes, live) {
    var rawStatus = (dispRes && dispRes.status) ? dispRes.status : 'schedule';
    var statusStr = names.refresherStatus(rawStatus);

    if (usageUnits === null && fsLastCompHours !== null) {
      usageUnits = fsLastCompHours * 6;
    }

    var panelHours = (usageUnits !== null) ? Math.floor(usageUnits / 6) : 0;
    var panelHoursExact = (usageUnits !== null) ? Math.round((usageUnits * 10 / 60) * 10) / 10 : 0;

    var lastCompHours = 0;
    var hoursSinceComp = 0;
    if (lastCompUnits !== null) {
      lastCompHours = Math.round((lastCompUnits * 10 / 60) * 10) / 10;
      hoursSinceComp = (usageUnits !== null) ?
        Math.round(((usageUnits - lastCompUnits) * 10 / 60) * 10) / 10 : 0;
    } else if (fsLastCompHours !== null) {
      lastCompHours = fsLastCompHours;
      hoursSinceComp = (panelHoursExact && lastCompHours) ?
        Math.max(0, Math.round((panelHoursExact - lastCompHours) * 10) / 10) : 0;
    }
    var hoursUntilComp = Math.max(0, Math.round((compInterval - hoursSinceComp) * 10) / 10);

    var hoursSinceRefresher = (panelHours && lastRefresher) ? Math.max(0, panelHours - lastRefresher) : 0;
    var hoursUntilRefresher = Math.max(0, REFRESHER_INTERVAL_HOURS - hoursSinceRefresher);

    var offRsCountRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/completedOffRsCount');
    var jbCountRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/completedJbCount');
    var failAlertCountRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/failAlertCount');
    var tpcOffExists = fs.existsSync('/mnt/lg/cmn_data/pnwash/tpcOff');
    var gsrOffExists = fs.existsSync('/mnt/lg/cmn_data/pnwash/gsrOff');
    var socTpcRaw = readTrimmed('/mnt/lg/cmn_data/pnwash/socTpcStatus');

    var offRsCycles = offRsCountRaw ? parseInt(offRsCountRaw, 10) : null;
    var jbCycles = jbCountRaw ? parseInt(jbCountRaw, 10) : null;
    var failCount = failAlertCountRaw ? parseInt(failAlertCountRaw, 10) : null;
    var hasTpcMonitoring = tpcOffExists || (socTpcRaw !== null) || fs.existsSync('/mnt/lg/cmn_data/pnwash/autoOffRsInterval');
    // tpcOff is the setting's marker, as gsrOff is GSR's. socTpcStatus is not
    // the setting but the dimming state: eplmanager writes 1 and then 0 about
    // 25 ms later on each 300 s check (tpcFppCheckInterval), so it reads 0
    // between checks; a C4 read 0 throughout 25 minutes of use with
    // getTemporalPeakControl reporting enable: true.
    var asblStatus = hasTpcMonitoring ? (tpcOffExists ? 'Disabled' : 'Active') : null;
    var gsrStatus = hasTpcMonitoring ? (gsrOffExists ? 'Disabled' : 'Active') : null;

    var comp = names.compensationStatus(pnwashRunning());

    cachedOled = {
      // The TV's own counts, in 10-minute units, which the hours round.
      panel_usage_units: usageUnits,
      last_compensation_units: lastCompUnits !== null ? lastCompUnits
        : (fsLastCompHours !== null ? fsLastCompHours * 6 : null),
      panel_hours: panelHours,
      panel_hours_exact: panelHoursExact,
      last_compensation_hours: lastCompHours,
      hours_since_comp: hoursSinceComp,
      hours_until_comp: hoursUntilComp,
      comp_interval_hours: compInterval,
      comp_interval_units: compIntervalUnits,
      comp_cycles: offRsCycles,
      comp_status: comp.display,
      comp_status_label: comp.detail,
      refresher_interval_hours: REFRESHER_INTERVAL_HOURS,
      last_refresher_hours: lastRefresher,
      hours_since_refresher: hoursSinceRefresher,
      hours_until_refresher: hoursUntilRefresher,
      refresher_cycles: jbCycles,
      refresher_status: statusStr,
      refresher_status_raw: rawStatus,
      failure_alerts: failCount,
      asbl_protection: asblStatus,
      gsr_protection: gsrStatus,
      /*
       * The live service where the TV has one, the marker files otherwise, and
       * null where neither reports: a B8 writes neither marker, which says
       * nothing about whether the protections are on. TPC is the service's
       * name for what the markers call ASBL.
       */
      gsr_enabled: live ? live.gsr : (gsrStatus ? gsrStatus === 'Active' : null),
      tpc_enabled: live ? live.tpc : (asblStatus ? asblStatus === 'Active' : null),
      gsr_stress_count: live ? live.gsrStressCount : null,
      screen_shift: (picSettings && picSettings.screenShift) ? picSettings.screenShift : 'off',
      logo_dimming: (picSettings && picSettings.logoLuminanceAdjust) ? picSettings.logoLuminanceAdjust : 'off'
    };
    lastOledCheck = Date.now();
    cb(cachedOled);
  }

  if (!luna) return cb(null);

  // Refused, the hours come from the panel controller: skip asking for them
  // here for a while, as with a missing method (lib/luna).
  if (syspropPanelSkipUntil > monotonicMs()) return withSysprop(null);
  luna('com.webos.service.tv.systemproperty/getSystemProperties',
    { keys: ['panelUsageTime', 'lastCompensationTimestamp'] },
    function (sysRes) {
      if (sysRes && sysRes.returnValue === false) syspropPanelSkipUntil = monotonicMs() + SYSPROP_PANEL_SKIP_MS;
      withSysprop(sysRes);
    }
  );

  function withSysprop(sysRes) {
    var usageUnits = (sysRes && sysRes.panelUsageTime) ? parseInt(sysRes.panelUsageTime, 10) : null;
    var lastCompUnits = (sysRes && sysRes.lastCompensationTimestamp) ? parseInt(sysRes.lastCompensationTimestamp, 10) : null;

    function queryDisplayStatus(uUnits, cUnits) {
      luna('com.webos.service.tv.display/getClearPanelNoiseStatus', {}, function (dispRes) {
        // Read here, at the cache interval, so a scrape or the OLED Care tab
        // never waits on the service.
        readOledProtections(function (live) {
          finishOledStats(uUnits, cUnits, dispRes, live);
        });
      });
    }

    if (usageUnits !== null) {
      queryDisplayStatus(usageUnits, lastCompUnits);
    } else {
      luna('com.webos.service.panelcontroller/getPanelUsageTime', { subscribe: false }, function (pcRes) {
        if (pcRes && pcRes.panelUsageTime) {
          usageUnits = parseInt(pcRes.panelUsageTime, 10);
        }
        queryDisplayStatus(usageUnits, lastCompUnits);
      });
    }
  }
}

function readPanelControllerInfo(cb) {
  if (!luna) return cb(null);
  if (isOled === false) return cb(null);
  luna('com.webos.service.panelcontroller/getOledCellInfo', {}, function (cellRes) {
    var rawCell = cellRes && cellRes.cellInfo;
    var cell = (rawCell && /[1-9a-zA-Z]/.test(rawCell)) ? rawCell : null;
    if (!cell) return cb(null);
    var out = {
      cell: cell,
      tconFirmware: null,
      tconModule: null
    };
    luna('com.webos.service.panelcontroller/getOledTconInfo', {}, function (tconRes) {
      if (tconRes && tconRes.tconParamForInstart) {
        out.tconFirmware = tconRes.tconParamForInstart.tconFpgaFirmwareVer || null;
        out.tconModule = tconRes.tconParamForInstart.tconModuleInfo || null;
      }
      cb(out);
    });
  });
}

function init(opts) {
  opts = opts || {};
  if (opts.luna) {
    luna = opts.luna;
    oledProtVia = null;
    gsrStressCountSupported = null;
  }
  if (opts.lunaFirst) lunaFirst = opts.lunaFirst;
  if (opts.config) config = opts.config;
}

module.exports = {
  init: init,
  detectOled: detectOled,
  getIsOled: getIsOled,
  hasGsrStressCount: hasGsrStressCount,
  serviceMenuState: serviceMenuState,
  setServiceMenuLock: setServiceMenuLock,
  openServiceMenu: openServiceMenu,
  oledProtControllable: oledProtControllable,
  readOledProtections: readOledProtections,
  setOledProtection: setOledProtection,
  refreshOledStats: refreshOledStats,
  pnwashRunning: pnwashRunning,
  requestClearPanelNoise: requestClearPanelNoise,
  readPanelControllerInfo: readPanelControllerInfo,
  clearCache: clearCache
};
