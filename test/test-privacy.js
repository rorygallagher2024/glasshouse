/**
 * test/test-privacy.js - Unit tests for the ad blocker's hosts table
 */

var assert = require('assert');
var fs = require('fs');
var mockEnv = require('./mocks/mock-env').createMockEnv();
mockEnv.install();

var privacy = require('../server/lib/privacy');

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

var HBC_FLAG = '/var/luna/preferences/webosbrew_block_updates';
var UPDATE_HOSTS = ['snu.lge.com', 'su.lge.com', 'su-ssl.lge.com', 'snu-dev.lge.com', 'su-dev.lge.com', 'nsu.lge.com'];

function sinkholed(table, host) {
  return table.indexOf('0.0.0.0\t' + host) !== -1 && table.indexOf('::\t' + host) !== -1;
}

test('every blocked host is answered on both families', function () {
  ['ads', 'full'].forEach(function (mode) {
    var table = privacy.adBlockHostsTable(mode);
    var hosts = privacy.adBlockList(mode);
    hosts.forEach(function (host) {
      assert.ok(sinkholed(table, host), mode + ': ' + host + ' is missing an IPv4 or IPv6 line');
    });
  });
});

test('with the ad blocker off the table carries no ad hosts', function () {
  assert.deepEqual(privacy.adBlockList('off'), []);
  assert.ok(!sinkholed(privacy.adBlockHostsTable('off'), 'ad.lgsmartad.com'));
});

test('LG Channels is left out of the consents and cannot be written', function () {
  mockEnv.files['/var/luna/preferences/eula'] = '{"eulaStatus":{"chpAllowed":true,"acrOnAllowed":false,"marketingOnAllowed":true}}';
  var flags = privacy.readConsentFlags();
  var keys = flags.known.concat(flags.other).map(function (f) { return f.key; });
  assert.strictEqual(keys.indexOf('chpAllowed'), -1, 'not listed');
  assert.ok(keys.indexOf('marketingOnAllowed') !== -1, 'the others still are');
  delete mockEnv.files['/var/luna/preferences/eula'];
  var called = false;
  privacy.init({ luna: function () { called = true; } });
  called = false;   // init asks the TV its country
  privacy.setConsent('chpAllowed', false, function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(called, false, 'nothing reaches the TV');
  });
});

test('the summary counts what is on, and leaves voice, LG Channels and fixed flags alone', function () {
  var sm = privacy.simpleSummary({
    consentWritable: true,
    consent: { known: [
      { key: 'acrAllowed', group: 'watching', enabled: true, settable: true, label: 'Screen content recognition' },
      { key: 'voiceAllowed', group: 'watching', enabled: true, settable: true, label: 'Voice recordings' },
      { key: 'customAdAllowed', group: 'advertising', enabled: false, settable: true },
      { key: 'remoteDiagAllowed', group: 'analytics', enabled: true, settable: false },
      { key: 'chpAllowed', group: 'services', enabled: true, settable: true, label: 'LG Channels' }
    ], other: [] },
    acr: { active: true },
    advertisingId: { available: true, limitTracking: true },
    adblock: { mode: 'ads' },
    daemons: [{ name: 'uploadd', label: 'Diagnostics uploader', stoppable: true, running: false },
              { name: 'rdxd', label: 'Diagnostics collector', stoppable: true, running: true }]
  });
  var by = {};
  sm.areas.forEach(function (a) { by[a.id] = a.items; });
  assert.strictEqual(by.watching.length, 2);
  assert.strictEqual(by.ads.length, 0);
  assert.deepEqual(by.reports.map(function (i) { return i.service; }), ['rdxd']);
  assert.strictEqual(sm.total, 3);
  assert.deepEqual(sm.kept, ['Voice recordings', 'LG Channels']);
});

test("LG's ads on screen count, and switching all off turns off the ones that are on", function () {
  var sm = privacy.simpleSummary({
    consentWritable: true,
    consent: { known: [], other: [] },
    adblock: { mode: 'ads' },
    lgSettings: [
      { id: 'livePromotion', section: 'promotions', title: 'Ads while watching', on: true },
      { id: 'homePromotion', section: 'promotions', title: 'Sponsored tiles on Home', on: false }
    ]
  });
  var screen = sm.areas.filter(function (a) { return a.id === 'onScreen'; })[0];
  assert.deepEqual(screen.items, [{ label: 'Ads while watching', action: 'lgSetting', value: { id: 'livePromotion', on: false } }]);
  assert.strictEqual(sm.total, 1);
});

test('the table still carries the marker the mount is detected by', function () {
  assert.ok(privacy.adBlockHostsTable('ads').indexOf('lg-webos-dashboard') !== -1);
});

test('localhost keeps its own entries', function () {
  var table = privacy.adBlockHostsTable('ads');
  assert.ok(table.indexOf('127.0.0.1\tlocalhost.localdomain\tlocalhost') !== -1);
  assert.ok(table.indexOf('::1\tlocalhost ip6-localhost ip6-loopback') !== -1);
});

test("LG's update servers are left out when the Homebrew flag is not set", function () {
  var table = privacy.adBlockHostsTable('full');
  UPDATE_HOSTS.forEach(function (host) {
    assert.ok(table.indexOf(host) === -1, host + ' should not be blocked unasked');
  });
});

test("they are carried over when it is, so this table does not undo it", function () {
  mockEnv.files[HBC_FLAG] = '';
  try {
    var table = privacy.adBlockHostsTable('ads');
    UPDATE_HOSTS.forEach(function (host) {
      assert.ok(sinkholed(table, host), host + ' should be blocked while the flag is set');
    });
  } finally {
    delete mockEnv.files[HBC_FLAG];
  }
});

var AMAZOFF = ['127.0.0.1 cloudfront.xp-assets.aiv-cdn.net', '::1 cloudfront.xp-assets.aiv-cdn.net'];

test('a table left with Answer device scans on the TV is rebuilt without its lines, and its flag removed', function () {
  var LOCAL = '/var/lib/tvweb/local_lookups', TABLE = '/var/lib/tvweb/adblock_hosts';
  var saved = mockEnv.files['/etc/hosts'];
  var left = privacy.adBlockHostsTable('ads') + '\n# The local network\n192.168.2.1\t192.168.2.1\n192.168.2.2\t192.168.2.2\n192.168.2.5\tnas\n';
  mockEnv.files['/etc/hosts'] = left;
  mockEnv.files[TABLE] = left;
  mockEnv.files[LOCAL] = '';
  try {
    privacy.checkBootAdBlock(false);
    assert.strictEqual(mockEnv.files[LOCAL], undefined, 'the flag is gone');
    assert.strictEqual(mockEnv.files[TABLE].indexOf('192.168.2.1\t192.168.2.1'), -1, 'its lines are gone');
    assert.ok(mockEnv.files[TABLE].indexOf('192.168.2.5\tnas') !== -1, 'a real name is kept');
  } finally {
    delete mockEnv.files[LOCAL];
    if (saved === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = saved;
  }
});

test("other tools' lines are told apart from the table's own and the Homebrew Channel's", function () {
  var hosts = privacy.adBlockHostsTable('ads') + '\n# webosbrew startup script\n' +
    '127.0.0.1 snu.lge.com su-dev.lge.com su.lge.com su-ssl.lge.com\n::1 snu.lge.com su-dev.lge.com su.lge.com su-ssl.lge.com\n' +
    AMAZOFF.join('\n') + '\n' + AMAZOFF[0] + '\n192.168.1.5\tnas\n';
  assert.deepEqual(privacy.foreignHostsLines(hosts), AMAZOFF.concat(['192.168.1.5\tnas']));
});

// Life's Good Without Spying and LG App Update Blocker write nothing but sinkholes (#1370).
var LGWSS = ['0.0.0.0 ae.lgtvsdp.com', ':: ae.lgtvsdp.com', '0.0.0.0 ad.lgsmartad.com', ':: ad.lgsmartad.com'];

test("another tool's sinkholes are kept from its file, and from under this table's header in its own", function () {
  var theirs = '127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n' + LGWSS.join('\n') + '\n';
  assert.deepEqual(privacy.foreignHostsLines(theirs), LGWSS, 'every sinkhole in a file this table did not write');
  var own = privacy.adBlockHostsTable('full', LGWSS);
  var kept = privacy.foreignHostsLines(own);
  assert.deepEqual(kept, LGWSS,
    "this table's own sinkholes stay its own; another tool's under the header are kept, even for a name both block");
});

// Their comments go with their lines (#1716): Life's Good Without Spying looks for its marker.
var NOSPY = '# lifesgoodwithoutspying - blocked LG ad/ACR/telemetry endpoints generation 1795428444-5501';
var UPDATER = '# LG App Update Blocker - Update domains';

test("another tool's comments are kept with its lines, in their order, and the table's own are not", function () {
  var theirs = '127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n' + NOSPY + '\n' + LGWSS.join('\n') + '\n\n' +
    UPDATER + '\n0.0.0.0 snu.lge.com\n';
  assert.deepEqual(privacy.foreignHostsLines(theirs), [NOSPY].concat(LGWSS, [UPDATER, '0.0.0.0 snu.lge.com']));
  // Carried in the table, and read back out of it unchanged.
  var table = privacy.adBlockHostsTable('ads', privacy.foreignHostsLines(theirs));
  assert.ok(table.indexOf(NOSPY) !== -1, 'the marker is in the table');
  assert.deepEqual(privacy.foreignHostsLines(table), [NOSPY].concat(LGWSS, [UPDATER, '0.0.0.0 snu.lge.com']));
  // A boot hook appending its section to the table, without the table's header.
  var appended = privacy.adBlockHostsTable('ads') + UPDATER + '\n0.0.0.0 su.lge.com\n';
  assert.deepEqual(privacy.foreignHostsLines(appended), [UPDATER, '0.0.0.0 su.lge.com'], 'its section, with its header');
  // A comment over lines that are not kept goes with them.
  assert.deepEqual(privacy.foreignHostsLines('# webosbrew startup script\n127.0.0.1 snu.lge.com\n'), []);
});

test("with only updates blocked, the table keeps another blocker's sinkholes, and drops a tier's when it is switched off", function () {
  var TABLE = '/var/lib/tvweb/adblock_hosts';
  var saved = mockEnv.files['/etc/hosts'];
  mockEnv.files[HBC_FLAG] = '';
  mockEnv.files['/etc/hosts'] = '127.0.0.1 localhost\n' + LGWSS.join('\n') + '\n';
  try {
    privacy.checkBootAdBlock(false);
    LGWSS.forEach(function (line) {
      assert.ok(mockEnv.files[TABLE].indexOf(line) !== -1, line + ' was dropped');
    });
    UPDATE_HOSTS.forEach(function (host) { assert.ok(sinkholed(mockEnv.files[TABLE], host)); });
    // Mounted with Everything on, then switched to updates only: the tier's
    // names go, the other blocker's stay.
    mockEnv.files['/etc/hosts'] = privacy.adBlockHostsTable('full', LGWSS);
    mockEnv.files['/var/lib/tvweb/adblock_enabled'] = 'full';
    var result;
    privacy.setAdBlock('off', function (r) { result = r; });
    assert.ok(result && result.ok);
    assert.ok(!sinkholed(mockEnv.files[TABLE], 'lgtviot.com'), "the tier's own names are gone");
    LGWSS.forEach(function (line) {
      assert.ok(mockEnv.files[TABLE].indexOf(line) !== -1, line + ' was dropped when the tier was switched off');
    });
  } finally {
    delete mockEnv.files[HBC_FLAG];
    delete mockEnv.files['/var/lib/tvweb/adblock_enabled'];
    delete mockEnv.files[TABLE];
    if (saved === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = saved;
  }
});

// #1369: with updates switched off, only the Homebrew Channel's own layer is
// unmounted. Life's Good Without Spying's is a copy of it, comment and all.
test("switching updates off lifts the Homebrew Channel's layer, and leaves another tool's copy of it under the table", function () {
  var TABLE = '/var/lib/tvweb/adblock_hosts', MOUNTS = '/proc/self/mountinfo';
  var saved = mockEnv.files['/etc/hosts'];
  var HBC_LAYER = '1113 50 0:36 /hosts /etc/hosts rw,relatime shared:23 - tmpfs tmpfs rw,size=733456k\n';
  var COPY = '127.0.0.1 localhost\n# This file is dynamically regenerated on boot by webosbrew startup script\n' +
    '127.0.0.1 snu.lge.com su-dev.lge.com su.lge.com su-ssl.lge.com\n::1 snu.lge.com su-dev.lge.com su.lge.com su-ssl.lge.com\n';
  var ran = [];
  privacy.init({ exec: function (file, args, opts, cb) { ran.push([file].concat(args).join(' ')); cb(null, '', ''); } });
  function switchOff(hosts, mounts) {
    ran = [];
    mockEnv.files[HBC_FLAG] = '';
    mockEnv.files['/etc/hosts'] = hosts;
    mockEnv.files[MOUNTS] = mounts;
    privacy.clearCache();
    var result;
    privacy.setTvUpdatesBlocked(false, function (r) { result = r; });
    assert.ok(result && result.ok, JSON.stringify(result));
  }
  try {
    // The Homebrew Channel's own layer on top: unmounted, as before.
    switchOff(COPY, HBC_LAYER);
    assert.deepEqual(ran, ['/bin/umount /etc/hosts']);

    // Another tool's layer over it, made from a copy: not unmounted. The table
    // goes over it with that tool's lines and without the update block.
    switchOff(COPY + LGWSS.join('\n') + '\n', HBC_LAYER +
      '1329 1113 179:59 /var/lib/webosbrew/lifesgoodwithoutspying.hosts /etc/hosts rw,nosuid,relatime shared:39 - ext4 /dev/mmcblk0p59 rw,data=ordered\n');
    assert.deepEqual(ran, ['/bin/mount --make-slave /etc/hosts', '/bin/mount --bind ' + TABLE + ' /etc/hosts', '/bin/mount --make-slave /etc/hosts'],
      "the other tool's layer is not unmounted, and the table is kept off its file (#1571, #1712)");
    LGWSS.forEach(function (line) { assert.ok(mockEnv.files[TABLE].indexOf(line) !== -1, line + ' was dropped'); });
    UPDATE_HOSTS.forEach(function (host) {
      assert.ok(!sinkholed(mockEnv.files[TABLE], host) && mockEnv.files[TABLE].indexOf(host) === -1, host + ' is still blocked');
    });

    // A mount table that cannot be read: nothing is taken for the Homebrew Channel's.
    delete mockEnv.files[MOUNTS];
    assert.strictEqual(privacy.hbcLayerOnTop(), false);
    // No comment in /etc/hosts: nothing more is done.
    switchOff('127.0.0.1 localhost\n', HBC_LAYER);
    assert.deepEqual(ran, []);
  } finally {
    privacy.init({ exec: require('child_process').execFile });
    delete mockEnv.files[HBC_FLAG];
    delete mockEnv.files[TABLE];
    delete mockEnv.files[MOUNTS];
    if (saved === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = saved;
    privacy.clearCache();
  }
});

// #1571: a mount on a shared /etc/hosts reached the file under it too, and
// switching off put the table back up for other tools' lines.
test("the table's mount is kept to /etc/hosts, and other tools' lines go back under it on switching off", function () {
  var TABLE = '/var/lib/tvweb/adblock_hosts', MOUNTS = '/proc/self/mountinfo', ENABLED = '/var/lib/tvweb/adblock_enabled';
  var saved = mockEnv.files['/etc/hosts'];
  var LGWS_LAYER = '2008 50 179:59 /var/lib/webosbrew/lifesgoodwithoutspying.hosts /etc/hosts rw,nosuid,relatime shared:39 - ext4 /dev/mmcblk0p59 rw\n';
  var PRIVATE_LAYER = '2008 50 179:59 /var/lib/webosbrew/lifesgoodwithoutspying.hosts /etc/hosts rw,nosuid,relatime - ext4 /dev/mmcblk0p59 rw\n';
  var BELOW = '127.0.0.1 localhost\n' + LGWSS.join('\n') + '\n';
  // LG App Update Blocker's, written into /etc/hosts while the table was up.
  var ADDED = ['0.0.0.0 snu.lge.com'];
  var ran = [];
  // umount uncovers the layer below; mount covers it with the table.
  privacy.init({ exec: function (file, args, opts, cb) {
    ran.push([file].concat(args).join(' '));
    if (file === '/bin/umount') mockEnv.files['/etc/hosts'] = below;
    cb(null, '', '');
  } });
  var below = BELOW;
  try {
    // Switched on over a shared layer: made a slave before and after binding.
    mockEnv.files[MOUNTS] = LGWS_LAYER;
    mockEnv.files['/etc/hosts'] = BELOW;
    privacy.clearCache();
    var r1;
    privacy.setAdBlock('ads', function (r) { r1 = r; });
    assert.ok(r1 && r1.ok, JSON.stringify(r1));
    assert.deepEqual(ran, ['/bin/mount --make-slave /etc/hosts', '/bin/mount --bind ' + TABLE + ' /etc/hosts', '/bin/mount --make-slave /etc/hosts']);

    // Over a layer that shares nothing: bound as before.
    ran = [];
    mockEnv.files[MOUNTS] = PRIVATE_LAYER;
    mockEnv.files['/etc/hosts'] = BELOW;
    privacy.clearCache();
    privacy.setAdBlock('ads', function () {});
    assert.deepEqual(ran, ['/bin/mount --bind ' + TABLE + ' /etc/hosts']);

    // Switched off with another tool's line added to the table: it goes into
    // the writable layer below, and the table is not mounted again.
    ran = [];
    mockEnv.files['/etc/hosts'] = mockEnv.files[TABLE] + ADDED.join('\n') + '\n';
    below = BELOW;
    privacy.clearCache();
    var r2;
    privacy.setAdBlock('off', function (r) { r2 = r; });
    assert.ok(r2 && r2.ok, JSON.stringify(r2));
    assert.deepEqual(ran, ['/bin/umount /etc/hosts'], 'not mounted again: ' + ran.join(', '));
    ADDED.concat(LGWSS).forEach(function (line) {
      assert.ok(mockEnv.files['/etc/hosts'].indexOf(line) !== -1, line + ' is not under the table');
    });

    // Where the layer below cannot be written, the table goes back up, as before.
    privacy.setAdBlock('ads', function () {});
    ran = [];
    mockEnv.files['/etc/hosts'] = mockEnv.files[TABLE] + ADDED.join('\n') + '\n';
    below = BELOW;
    privacy.clearCache();
    var write = fs.writeFileSync;
    fs.writeFileSync = function (p) {
      if (p === '/etc/hosts') { var e = new Error('EROFS'); e.code = 'EROFS'; throw e; }
      return write.apply(fs, arguments);
    };
    try {
      privacy.setAdBlock('off', function () {});
    } finally {
      fs.writeFileSync = write;
    }
    assert.deepEqual(ran, ['/bin/umount /etc/hosts', '/bin/mount --bind ' + TABLE + ' /etc/hosts']);
  } finally {
    privacy.init({ exec: require('child_process').execFile });
    delete mockEnv.files[TABLE];
    delete mockEnv.files[MOUNTS];
    delete mockEnv.files[ENABLED];
    if (saved === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = saved;
    privacy.clearCache();
  }
});

// #1712: the table's own bind mount inherits shared: from /var/lib, so binding
// over /etc/hosts makes /etc/hosts a slave again afterwards and boot heals an
// already-mounted shared table in place.
test('a new table mount inheriting shared propagation is made a slave after binding (#1712)', function () {
  var TABLE = '/var/lib/tvweb/adblock_hosts', MOUNTS = '/proc/self/mountinfo', ENABLED = '/var/lib/tvweb/adblock_enabled';
  var saved = mockEnv.files['/etc/hosts'];
  var PRIVATE_LAYER = '2008 50 179:59 /var/lib/webosbrew/lifesgoodwithoutspying.hosts /etc/hosts rw,nosuid,relatime - ext4 /dev/mmcblk0p59 rw\n';
  var SHARED_LAYER = '2008 50 179:59 /var/lib/webosbrew/lifesgoodwithoutspying.hosts /etc/hosts rw,nosuid,relatime shared:39 - ext4 /dev/mmcblk0p59 rw\n';
  var OWN_SHARED = '3001 2008 179:55 /var/lib/tvweb/adblock_hosts /etc/hosts rw,nosuid,relatime shared:39 - ext4 /dev/mmcblk0p55 rw\n';
  var OWN_SLAVE = '3001 2008 179:55 /var/lib/tvweb/adblock_hosts /etc/hosts rw,nosuid,relatime master:39 - ext4 /dev/mmcblk0p55 rw\n';
  var ran = [];
  privacy.init({ exec: function (file, args, opts, cb) {
    ran.push([file].concat(args).join(' '));
    if (file === '/bin/mount' && args[0] === '--bind') {
      mockEnv.files[MOUNTS] += OWN_SHARED;
    } else if (file === '/bin/mount' && args[0] === '--make-slave') {
      mockEnv.files[MOUNTS] = mockEnv.files[MOUNTS].replace(/shared:39/g, 'master:39');
    }
    cb(null, '', '');
  } });
  try {
    // Even when the layer below is private, binding from a shared /var/lib makes the new layer shared.
    mockEnv.files[MOUNTS] = PRIVATE_LAYER;
    mockEnv.files['/etc/hosts'] = '127.0.0.1 localhost\n';
    privacy.clearCache();
    privacy.setAdBlock('ads', function (r) { assert.ok(r && r.ok); });
    assert.deepEqual(ran, ['/bin/mount --bind ' + TABLE + ' /etc/hosts', '/bin/mount --make-slave /etc/hosts']);

    // When the layer below is shared, --make-slave runs both before and after --bind.
    ran = [];
    mockEnv.files[MOUNTS] = SHARED_LAYER;
    mockEnv.files[TABLE] = '';
    privacy.clearCache();
    privacy.setAdBlock('ads', function (r) { assert.ok(r && r.ok); });
    assert.deepEqual(ran, ['/bin/mount --make-slave /etc/hosts', '/bin/mount --bind ' + TABLE + ' /etc/hosts', '/bin/mount --make-slave /etc/hosts']);

    // Already-mounted shared table (e.g. upgraded from v0.159.0): checkBootAdBlock heals it in place.
    ran = [];
    mockEnv.files[ENABLED] = 'ads';
    mockEnv.files[MOUNTS] = SHARED_LAYER.replace('shared:39', 'master:39') + OWN_SHARED;
    mockEnv.files['/etc/hosts'] = mockEnv.files[TABLE];
    privacy.clearCache();
    privacy.checkBootAdBlock(false);
    assert.deepEqual(ran, ['/bin/mount --make-slave /etc/hosts']);

    // Already a slave: nothing further run on boot.
    ran = [];
    mockEnv.files[MOUNTS] = SHARED_LAYER.replace('shared:39', 'master:39') + OWN_SLAVE;
    privacy.clearCache();
    privacy.checkBootAdBlock(false);
    assert.deepEqual(ran, []);
  } finally {
    privacy.init({ exec: require('child_process').execFile });
    delete mockEnv.files[TABLE];
    delete mockEnv.files[MOUNTS];
    delete mockEnv.files[ENABLED];
    if (saved === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = saved;
    privacy.clearCache();
  }
});

// #1434: AirPlay's key check with LG is skipped while the table blocks the
// time servers' domain, and runs again once it does not.
test("AirPlay's MFi key check is skipped while the table blocks LG's time servers, and only then", function () {
  // An in-memory filesystem for the flag: entries are 'file' or 'dir'.
  var disk = {};
  var FLAG = '/tmp/mfi_key_requested', MINE = FLAG + '/glasshouse';
  function enoent() { var e = new Error('ENOENT'); e.code = 'ENOENT'; return e; }
  var airplayFs = {
    lstatSync: function (p) { if (!disk[p]) throw enoent(); return { isDirectory: function () { return disk[p] === 'dir'; } }; },
    existsSync: function (p) { return !!disk[p]; },
    unlinkSync: function (p) { if (disk[p] !== 'file') throw enoent(); delete disk[p]; },
    mkdirSync: function (p) { if (disk[p]) throw new Error('EEXIST'); disk[p] = 'dir'; },
    rmdirSync: function (p) {
      if (disk[p] !== 'dir') throw enoent();
      if (Object.keys(disk).some(function (k) { return k.indexOf(p + '/') === 0; })) throw new Error('ENOTEMPTY');
      delete disk[p];
    }
  };
  var saved = mockEnv.files['/etc/hosts'];
  var TABLE = '/var/lib/tvweb/adblock_hosts', ENABLED = '/var/lib/tvweb/adblock_enabled';
  function set(mode) {
    var result;
    privacy.setAdBlock(mode, function (r) { result = r; });
    assert.ok(result && result.ok, mode + ': ' + JSON.stringify(result));
    // As mounted, then once more so the check sees the table in place.
    mockEnv.files['/etc/hosts'] = mode === 'off' ? '127.0.0.1 localhost\n' : mockEnv.files[TABLE];
    privacy.clearCache();
    privacy.setAdBlock(mode, function () {});
  }
  // umount and mount answer at once, so switching off is done when set returns.
  privacy.init({ airplayFs: airplayFs, exec: function (file, args, opts, cb) { cb(null, '', ''); } });
  privacy._setSdpGraceActive(false);
  try {
    // The daemon's own marker, a file a power-on deletes, gives way to the directory.
    disk[FLAG] = 'file';
    set('full');
    assert.strictEqual(disk[FLAG], 'dir', 'the marker is a directory while Everything blocks the time servers');
    assert.strictEqual(disk[MINE], 'dir');
    set('ads');
    assert.ok(!disk[FLAG], 'gone with a tier that leaves them reachable, so LG checks again');
    set('full');
    disk[FLAG + '/other'] = 'dir';
    set('off');
    assert.ok(!disk[MINE], 'its folder goes when blocking is off');
    assert.strictEqual(disk[FLAG], 'dir', "a directory still holding another tool's is left");
    delete disk[FLAG + '/other'];
    delete disk[FLAG];
    // While the clock is still unset the time servers are reachable, so the check runs.
    privacy._setSdpGraceActive(true);
    set('full');
    assert.ok(!disk[FLAG], 'not before the clock is set');
  } finally {
    privacy._setSdpGraceActive(false);
    privacy.init({ airplayFs: require('fs'), exec: require('child_process').execFile });
    delete mockEnv.files[ENABLED];
    delete mockEnv.files[TABLE];
    if (saved === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = saved;
  }
});

test("rewriting the mounted table keeps what other tools added to it", function () {
  var TABLE = '/var/lib/tvweb/adblock_hosts';
  var saved = mockEnv.files['/etc/hosts'];
  mockEnv.files['/etc/hosts'] = privacy.adBlockHostsTable('ads') + AMAZOFF.join('\n') + '\n';
  try {
    var result;
    privacy.setAdBlock('ads', function (r) { result = r; });
    assert.ok(result && result.ok, 'applied without remounting');
    AMAZOFF.forEach(function (line) {
      assert.ok(mockEnv.files[TABLE].indexOf(line) !== -1, line + ' was dropped');
    });
    assert.ok(sinkholed(mockEnv.files[TABLE], 'ad.lgsmartad.com'));
  } finally {
    if (saved === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = saved;
    delete mockEnv.files['/var/lib/tvweb/adblock_enabled'];
    delete mockEnv.files[TABLE];
  }
});

test('LG Channels\' content API cdpsvc is blocked only in Everything mode, its beacons in both', function () {
  var adsList = privacy.adBlockList('ads');
  ['cdpsvc.lgtvcommon.com', 'gb.cdpsvc.lgtvcommon.com', 'aic.cdpsvc.lgtvcommon.com'].forEach(function (h) {
    assert.strictEqual(adsList.indexOf(h), -1, h + ' must not be in ads mode (#1662)');
  });
  ['cdpbeacon.lgtvcommon.com', 'aic.cdpbeacon.lgtvcommon.com', 'cdpbeacon2.lgtvcommon.com'].forEach(function (h) {
    assert.ok(adsList.indexOf(h) !== -1, h + ' must be in ads mode');
  });

  var fullList = privacy.adBlockList('full');
  assert.ok(fullList.indexOf('cdpsvc.lgtvcommon.com') !== -1, 'cdpsvc base domain must be in full mode');
  assert.ok(fullList.indexOf('gb.cdpsvc.lgtvcommon.com') !== -1, 'regional cdpsvc must be in full mode');
  assert.ok(fullList.indexOf('eic.cdpsvc.lgtvcommon.com') !== -1, 'region-prefixed cdpsvc must be in full mode');
});

test('LG\'s macro-regions are blocked on the ad hosts, on both tiers (#1556)', function () {
  ['ads', 'full'].forEach(function (mode) {
    var list = privacy.adBlockList(mode);
    ['eu7.info.lgsmartad.com', 'eu7.ad.lgsmartad.com', 'na.info.lgsmartad.com', 'me.cdpbeacon.lgtvcommon.com'].forEach(function (h) {
      assert.ok(list.indexOf(h) !== -1, h + ' must be in ' + mode + ' mode');
    });
  });
  assert.strictEqual(privacy.adBlockList('ads').indexOf('eu7.cdpsvc.lgtvcommon.com'), -1, 'cdpsvc stays off the Ads tier');
});

test('Google push messaging is blocked only in Everything mode, on both address families', function () {
  assert.ok(sinkholed(privacy.adBlockHostsTable('full'), 'mtalk.google.com'));
  ['ads', 'off'].forEach(function (mode) {
    assert.strictEqual(privacy.adBlockList(mode).indexOf('mtalk.google.com'), -1, mode);
    assert.strictEqual(privacy.adBlockHostsTable(mode).indexOf('mtalk.google.com'), -1, mode);
  });
});

test('webOS 11 upload hosts are in the Ads & telemetry tier, its platform is not', function () {
  var adsList = privacy.adBlockList('ads');
  assert.ok(adsList.indexOf('api.adts.lgtvcommon.com') !== -1, 'the ad log script\'s host');
  assert.ok(adsList.indexOf('aic.api.adts.lgtvcommon.com') !== -1, 'with LG\'s regional prefix');
  assert.ok(adsList.indexOf('rone-aic.lge.com') !== -1, 'remote diagnostics');
  assert.strictEqual(adsList.indexOf('tv.wiselg.com'), -1, 'the service platform also serves the Content Store');
  assert.strictEqual(adsList.indexOf('aic.tv.wiselg.com'), -1);
});

test('Everything covers regional LG cloud services without blocking network detection', function () {
  var countryFile = '/var/lib/tvweb/country';
  var savedCountry = mockEnv.files[countryFile];
  var savedGrace = privacy.isSdpGracePeriodActive();
  try {
    mockEnv.files[countryFile] = 'de';
    privacy._setSdpGraceActive(false);
    var table = privacy.adBlockHostsTable('full');
    ['de.nextlgsdp.com', 'de.ibs.nextlgsdp.com', 'de.ibsstat.nextlgsdp.com',
     'de.lgeapi.com', 'eic.lgtviot.com', 'eic.api.lgtviot.com',
     'eic.push.lgtviot.com', 'eic.sports.lgtviot.com', 'eic.buddy.lgtviot.com',
     'connect-client.lgthinq.com', 'aic-connect-client.lgthinq.com',
     'eic-connect-client.lgthinq.com', 'kic-connect-client.lgthinq.com',
     'common.lgthinq.com', 'eic-common.lgthinq.com', 'www.ueiwsp.com',
     'eic-ocp.lgtviot.com', 'eic-ngfts.lge.com', 'eic-gfts.tv.wiselg.com',
     'device-provisioning.googleapis.com'].forEach(function (host) {
      assert.ok(sinkholed(table, host), host + ': both address families');
      ['ads', 'off'].forEach(function (mode) {
        assert.strictEqual(privacy.adBlockHostsTable(mode).indexOf(host), -1, mode + ': ' + host);
      });
    });
    ['lgtvonline.lge.com', 'tools.google.com', 'www.googleapis.com',
     'www.gstatic.com', 'connectivitycheck.gstatic.com', 'www.google.com',
     'clients1.google.com', 'clients2.google.com', 'clients3.google.com',
     'clients4.google.com', 'clients3',
     'static.doubleclick.net', 'www.youtube.com', 'i.ytimg.com',
     'eligibility-panelresearch.googlevideo.com', 'de.emp.lgsmartplatform.com',
     'eic.connect-client.lgthinq.com',
     'nl.lgeapi.com'].forEach(function (host) {
      assert.strictEqual(table.indexOf(host), -1, host + ': not a selected service host');
    });
    var list = privacy.adBlockList('full');
    assert.strictEqual(list.length, list.filter(function (host, i) { return list.indexOf(host) === i; }).length, 'no duplicate hosts');
  } finally {
    if (savedCountry === undefined) delete mockEnv.files[countryFile];
    else mockEnv.files[countryFile] = savedCountry;
    privacy._setSdpGraceActive(savedGrace);
  }
});

test('Content Store interface and recommendations are blocked only in Everything, including before clock sync', function () {
  var countryFile = '/var/lib/tvweb/country';
  var savedCountry = mockEnv.files[countryFile];
  var savedGrace = privacy.isSdpGracePeriodActive();
  try {
    mockEnv.files[countryFile] = 'de';
    [true, false].forEach(function (grace) {
      privacy._setSdpGraceActive(grace);
      var table = privacy.adBlockHostsTable('full');
      ['app.lgwebostv.com', 'lgrecommends.lgappstv.com'].forEach(function (host) {
        [host, 'de.' + host].forEach(function (name) {
          assert.ok(sinkholed(table, name), name + ': both address families');
          ['ads', 'off'].forEach(function (mode) {
            assert.strictEqual(privacy.adBlockList(mode).indexOf(name), -1, mode + ': ' + name);
          });
        });
        ['aic', 'eic', 'kic', 'eu', 'nl'].forEach(function (prefix) {
          assert.strictEqual(privacy.adBlockList('full').indexOf(prefix + '.' + host), -1,
            prefix + '.' + host + ': not a selected country');
        });
      });
    });
  } finally {
    if (savedCountry === undefined) delete mockEnv.files[countryFile];
    else mockEnv.files[countryFile] = savedCountry;
    privacy._setSdpGraceActive(savedGrace);
  }
});

test('Content Store hosts follow the TV country and use fallback countries until it is known', function () {
  var countryFile = '/var/lib/tvweb/country';
  var savedCountry = mockEnv.files[countryFile];
  try {
    [{ country: 'NL', prefixes: ['nl'], absent: 'de' },
     { country: undefined, prefixes: ['us', 'gb', 'au', 'br', 'ca', 'de', 'fr'], absent: 'nl' },
     { country: 'invalid', prefixes: ['us', 'gb', 'au', 'br', 'ca', 'de', 'fr'], absent: 'invalid' }].forEach(function (sample) {
      if (sample.country === undefined) delete mockEnv.files[countryFile];
      else mockEnv.files[countryFile] = sample.country;
      var table = privacy.adBlockHostsTable('full');
      var list = privacy.adBlockList('full');
      ['app.lgwebostv.com', 'lgrecommends.lgappstv.com'].forEach(function (host) {
        assert.ok(sinkholed(table, host), 'bare host remains covered');
        sample.prefixes.forEach(function (prefix) {
          assert.ok(sinkholed(table, prefix + '.' + host), String(sample.country) + ': ' + prefix + '.' + host);
        });
        assert.strictEqual(list.indexOf(sample.absent + '.' + host), -1, 'unselected country stays out');
      });
      assert.strictEqual(list.length, list.filter(function (host, i) { return list.indexOf(host) === i; }).length,
        'no duplicate hosts');
    });
  } finally {
    if (savedCountry === undefined) delete mockEnv.files[countryFile];
    else mockEnv.files[countryFile] = savedCountry;
  }
});

test('additional advertising, ACR and APM hosts are blocked on both tiers, including the saved country', function () {
  var countryFile = '/var/lib/tvweb/country';
  var savedCountry = mockEnv.files[countryFile];
  try {
    mockEnv.files[countryFile] = 'DE';
    var names = ['de.ad.lgsmartad.com', 'ad.lgappstv.com', 'info.lgsmartad.net',
      'eic.ads.lgtvcommon.com', 'eic.videoads.lgtvcommon.com',
      'eic.cdpbeacon2.lgtvcommon.com', 'ruc.cdpbeacon.lgtvcommon.com',
      'lgad.cjpowercast.com', 'lgads.tv', 'ad-inserter.alphonso.tv',
      'config-overlay-ads.alphonso.tv', 'eic-rum.elsa.lgecloudapm.com',
      'lgecloudapm.com', 'tracking.lgtvsdp.com',
      'eu-acr21.alphonso.tv', 'eu-acr111.alphonso.tv', 'eu-bl-server.alphonso.tv',
      'eu-clockskew.alphonso.tv', 'cdn-aas-campaigns.alphonso.tv',
      'eu-ssp-pix.adstk.io', 'media.bidr.io'];
    ['ads', 'full'].forEach(function (mode) {
      var table = privacy.adBlockHostsTable(mode);
      names.forEach(function (name) { assert.ok(sinkholed(table, name), mode + ': ' + name); });
    });
    names.forEach(function (name) { assert.strictEqual(privacy.adBlockList('off').indexOf(name), -1); });
    assert.strictEqual(privacy.adBlockList('ads').indexOf('nl.ad.lgsmartad.com'), -1, 'other countries are not added');
    mockEnv.files[countryFile] = 'nl';
    assert.ok(sinkholed(privacy.adBlockHostsTable('ads'), 'nl.ad.lgsmartad.com'));
    assert.strictEqual(privacy.adBlockList('ads').indexOf('de.ad.lgsmartad.com'), -1, 'the old country is replaced');
  } finally {
    if (savedCountry === undefined) delete mockEnv.files[countryFile];
    else mockEnv.files[countryFile] = savedCountry;
  }
});

test('Home, ThinQ and LG Channels dependencies belong only to Everything and do not wait for the clock', function () {
  var savedGrace = privacy.isSdpGracePeriodActive();
  try {
    var names = ['eic.cdplauncher.lgtvcommon.com', 'eic.homeprv.lgtvcommon.com',
      'eic.recommend.lgtvcommon.com', 'eic.wiseconfig.lgtvcommon.com',
      'ruc.nudge.lgtvcommon.com', 'qcardservice.lgtvcommon.com', 'thetake.com',
      'config.lgtvsdp.com', 'eic.commonpush.lgtviot.com', 'ocp.lgtviot.com',
      'aic-ocp.lgtviot.com', 'kic-ocp.lgtviot.com', 'eic-iotservice.lgthinq.com',
      'eic-service.lgthinq.com', 'eic-op-lss.lgthinq.com', 'ruc-op-lss.lgthinq.com',
      'it-service.lgthinq.com', 'lgthinq.com', 'lss.lgthinq.com', 'noti.lgthinq.com',
      'prd-api.lgthinq.com', 'eic.lgchhomeapp.lgtvcommon.com',
      'app-lgwebos.pluto.tv', 'sp.pluto.tv', 'tags.tiqcdn.com',
      'lg-channelplus-eu-beacons.xumo.com', 'lg-channelplus-eu-mds.xumo.com',
      'bss.lgechannel.com', 'lgechannel.com'];
    [true, false].forEach(function (grace) {
      privacy._setSdpGraceActive(grace);
      var table = privacy.adBlockHostsTable('full');
      names.forEach(function (name) {
        assert.ok(sinkholed(table, name), 'Everything: ' + name);
        ['ads', 'off'].forEach(function (mode) {
          assert.strictEqual(privacy.adBlockList(mode).indexOf(name), -1, mode + ': ' + name);
        });
      });
    });
  } finally { privacy._setSdpGraceActive(savedGrace); }
});

test('documented SDP variants follow the saved country and stay reachable until clock sync', function () {
  var countryFile = '/var/lib/tvweb/country';
  var savedCountry = mockEnv.files[countryFile];
  var savedGrace = privacy.isSdpGracePeriodActive();
  try {
    [{ country: 'US', wanted: ['us7'], absent: ['au7', 'de7'] },
     { country: 'au', wanted: ['au7'], absent: ['us7', 'de7'] },
     { country: 'de', wanted: [], absent: ['de7', 'us7', 'au7'] },
     { country: undefined, wanted: ['us7', 'au7', 'br7'], absent: ['de7', 'gb7', 'nl7'] },
     { country: 'invalid', wanted: ['us7', 'au7', 'br7'], absent: ['de7', 'gb7', 'nl7'] }].forEach(function (sample) {
      if (sample.country === undefined) delete mockEnv.files[countryFile];
      else mockEnv.files[countryFile] = sample.country;
      var names = sample.wanted.map(function (prefix) { return prefix + '.nextlgsdp.com'; })
        .concat(['eu7.nextlgsdp.com', 'af.nextlgsdp.com', 'as.nextlgsdp.com',
          'la.nextlgsdp.com', 'me.nextlgsdp.com', 'na.nextlgsdp.com', 'ruc.tv.wiselg.com']);
      privacy._setSdpGraceActive(false);
      var table = privacy.adBlockHostsTable('full');
      var list = privacy.adBlockList('full');
      assert.strictEqual(list.length, list.filter(function (name, i) { return list.indexOf(name) === i; }).length,
        String(sample.country) + ': no duplicate names');
      names.forEach(function (name) {
        assert.ok(sinkholed(table, name), String(sample.country) + ': ' + name);
        ['ads', 'off'].forEach(function (mode) { assert.strictEqual(privacy.adBlockList(mode).indexOf(name), -1); });
      });
      sample.absent.forEach(function (prefix) {
        assert.strictEqual(privacy.adBlockList('full').indexOf(prefix + '.nextlgsdp.com'), -1, 'unselected or undocumented variant');
      });
      privacy._setSdpGraceActive(true);
      names.forEach(function (name) { assert.strictEqual(privacy.adBlockList('full').indexOf(name), -1, name + ': clock gate'); });
    });
  } finally {
    if (savedCountry === undefined) delete mockEnv.files[countryFile];
    else mockEnv.files[countryFile] = savedCountry;
    privacy._setSdpGraceActive(savedGrace);
  }
});

test('known WiseLG platform and CDN names are blocked only in Everything after clock sync', function () {
  var countryFile = '/var/lib/tvweb/country';
  var savedCountry = mockEnv.files[countryFile];
  var savedGrace = privacy.isSdpGracePeriodActive();
  var names = ['tv.wiselg.com', 'aic.tv.wiselg.com', 'eic.tv.wiselg.com',
    'kic.tv.wiselg.com', 'eu.tv.wiselg.com', 'de.tv.wiselg.com',
    'ngfts.tv.wiselg.com', 'eic-gfts.tv.wiselg.com', 'dev-ruc-ngfts.tv.wiselg.com'];
  try {
    mockEnv.files[countryFile] = 'de';
    privacy._setSdpGraceActive(false);
    var table = privacy.adBlockHostsTable('full');
    names.forEach(function (host) {
      assert.ok(sinkholed(table, host), host + ': both address families');
      ['ads', 'off'].forEach(function (mode) {
        assert.strictEqual(privacy.adBlockList(mode).indexOf(host), -1, mode + ': ' + host);
      });
    });
    privacy._setSdpGraceActive(true);
    names.forEach(function (host) {
      assert.strictEqual(privacy.adBlockList('full').indexOf(host), -1, host + ': waits for clock sync');
    });
  } finally {
    if (savedCountry === undefined) delete mockEnv.files[countryFile];
    else mockEnv.files[countryFile] = savedCountry;
    privacy._setSdpGraceActive(savedGrace);
  }
});

test('regional platform coverage follows the TV country and has a fallback before it is learned', function () {
  var countryFile = '/var/lib/tvweb/country';
  var savedCountry = mockEnv.files[countryFile];
  var savedGrace = privacy.isSdpGracePeriodActive();
  try {
    privacy._setSdpGraceActive(false);
    [{ country: 'NL', prefix: 'nl' }, { country: undefined, prefix: 'de' },
     { country: 'invalid', prefix: 'de' }].forEach(function (sample) {
      if (sample.country === undefined) delete mockEnv.files[countryFile];
      else mockEnv.files[countryFile] = sample.country;
      var table = privacy.adBlockHostsTable('full');
      ['nextlgsdp.com', 'ibs.nextlgsdp.com', 'ibsstat.nextlgsdp.com',
       'lgeapi.com', 'api.lgtviot.com'].forEach(function (host) {
        assert.ok(sinkholed(table, sample.prefix + '.' + host), String(sample.country) + ': ' + host);
      });
    });
  } finally {
    if (savedCountry === undefined) delete mockEnv.files[countryFile];
    else mockEnv.files[countryFile] = savedCountry;
    privacy._setSdpGraceActive(savedGrace);
  }
});

test('Ads & telemetry blocks the store\'s request logs and the rdx2 report host, the latter once the clock is set', function () {
  privacy._setSdpGraceActive(false);
  var list = privacy.adBlockList('ads');
  ['us.elastic.lgwebostv.com', 'us.rdx2.nextlgsdp.com', 'rdx2.nextlgsdp.com'].forEach(function (host) {
    assert.ok(list.indexOf(host) !== -1, host + ' must be in ads mode');
  });
  assert.strictEqual(list.indexOf('us.nextlgsdp.com'), -1, 'the Content Store host stays reachable');
  assert.ok(privacy.adBlockList('full').indexOf('us.rdx2.nextlgsdp.com') !== -1, 'and in full mode');

  privacy._setSdpGraceActive(true);
  list = privacy.adBlockList('ads');
  assert.strictEqual(list.indexOf('us.rdx2.nextlgsdp.com'), -1, 'reachable while the TV waits for its clock');
  assert.ok(list.indexOf('us.elastic.lgwebostv.com') !== -1, 'the store logs do not wait');
  assert.ok(list.indexOf('us.rdx2.lgtvsdp.com') !== -1, 'nor does the lgtvsdp.com rdx2 host');
  privacy._setSdpGraceActive(false);
});

test('Ads & telemetry waits for the clock and blocks rdx2.nextlgsdp.com once it is set', function () {
  privacy._setSdpGraceActive(true);
  var timeState = { timeValid: false, systemTimeSource: 'system' };
  privacy.init({ luna: function (uri, params, cb) {
    if (uri === 'com.webos.service.systemservice/time/getSystemTime') {
      cb({ returnValue: true, timeValid: timeState.timeValid, systemTimeSource: timeState.systemTimeSource });
    }
  } });
  withTable('ads', function () {
    privacy.checkBootAdBlock();
    assert.strictEqual(privacy.isSdpGracePeriodActive(), true, 'open while the time is invalid');
    assert.ok(!sinkholed(mockEnv.files['/var/lib/tvweb/adblock_hosts'], 'us.rdx2.nextlgsdp.com'));
    timeState.timeValid = true;
    timeState.systemTimeSource = 'sdp';
    privacy._checkSdpClockSync(false);
    assert.strictEqual(privacy.isSdpGracePeriodActive(), false, 'closed once the sdp time is valid');
    assert.ok(sinkholed(mockEnv.files['/var/lib/tvweb/adblock_hosts'], 'us.rdx2.nextlgsdp.com'), 'written to the table');
  });
  privacy._clearSdpTimer();
});

test('nextlgsdp.com is omitted while SDP grace period is active', function () {
  privacy._setSdpGraceActive(true);
  assert.strictEqual(privacy.isSdpGracePeriodActive(), true);
  var list = privacy.adBlockList('full');
  assert.strictEqual(list.indexOf('nextlgsdp.com'), -1, 'nextlgsdp omitted during grace period');
  assert.strictEqual(list.indexOf('gb.nextlgsdp.com'), -1, 'regional nextlgsdp omitted during grace period');
  assert.strictEqual(privacy.adBlockHostsTable('full').indexOf('de.nextlgsdp.com'), -1, 'German nextlgsdp stays reachable while the clock is invalid');
  ['de.ibs.nextlgsdp.com', 'de.ibsstat.nextlgsdp.com', 'eic-gfts.tv.wiselg.com'].forEach(function (host) {
    assert.strictEqual(privacy.adBlockHostsTable('full').indexOf(host), -1, host + ': waits for clock sync');
  });
  assert.strictEqual(list.indexOf('tv.wiselg.com'), -1, 'the webOS 11 platform, also the clock source, omitted during grace period');
  assert.strictEqual(list.indexOf('aic.tv.wiselg.com'), -1, 'and its regional names');
});

test('SDP grace period is skipped when getSystemTime reports time is already valid on restart', function () {
  privacy._setSdpGraceActive(true);
  var mockLuna = function (uri, params, cb) {
    if (uri === 'com.webos.service.systemservice/time/getSystemTime') {
      cb({ returnValue: true, timeValid: true, systemTimeSource: 'sdp' });
    }
  };
  privacy.init({ luna: mockLuna });
  privacy._checkSdpClockSync(true);

  assert.strictEqual(privacy.isSdpGracePeriodActive(), false, 'grace period should be closed immediately');
  var fullList = privacy.adBlockList('full');
  assert.ok(fullList.indexOf('nextlgsdp.com') !== -1, 'nextlgsdp blocked after window skipped');
  assert.ok(fullList.indexOf('gb.nextlgsdp.com') !== -1, 'regional nextlgsdp blocked after window skipped');
  assert.ok(sinkholed(privacy.adBlockHostsTable('full'), 'de.nextlgsdp.com'), 'German nextlgsdp blocked on both address families when the clock is already valid');
  ['ads', 'off'].forEach(function (mode) {
    assert.strictEqual(privacy.adBlockHostsTable(mode).indexOf('de.nextlgsdp.com'), -1, mode);
  });
  privacy._clearSdpTimer();
});

test('SDP grace period stays open on cold boot until timeValid with source sdp is reported', function () {
  privacy._setSdpGraceActive(true);
  var timeState = { timeValid: false, systemTimeSource: 'system' };
  var mockLuna = function (uri, params, cb) {
    if (uri === 'com.webos.service.systemservice/time/getSystemTime') {
      cb({ returnValue: true, timeValid: timeState.timeValid, systemTimeSource: timeState.systemTimeSource });
    }
  };
  privacy.init({ luna: mockLuna });

  // First check at boot - time is invalid
  privacy._checkSdpClockSync(true);
  assert.strictEqual(privacy.isSdpGracePeriodActive(), true, 'grace period stays open while time is invalid');
  assert.strictEqual(privacy.adBlockList('full').indexOf('nextlgsdp.com'), -1);

  // Intermediate poll - time becomes valid with source sdp
  timeState.timeValid = true;
  timeState.systemTimeSource = 'sdp';
  privacy._checkSdpClockSync(false);

  assert.strictEqual(privacy.isSdpGracePeriodActive(), false, 'grace period closes once sdp time is valid');
  assert.ok(privacy.adBlockList('full').indexOf('nextlgsdp.com') !== -1, 'nextlgsdp blocked once synced');
  assert.ok(sinkholed(privacy.adBlockHostsTable('full'), 'de.nextlgsdp.com'), 'German nextlgsdp blocked on both address families after cold-boot clock sync');
  ['de.ibs.nextlgsdp.com', 'de.ibsstat.nextlgsdp.com', 'eic-gfts.tv.wiselg.com'].forEach(function (host) {
    assert.ok(sinkholed(privacy.adBlockHostsTable('full'), host), host + ': both address families after clock sync');
  });
  privacy._clearSdpTimer();
});

test('SDP grace period closes and blocks nextlgsdp.com when finalized', function () {
  privacy._setSdpGraceActive(true);
  privacy._finalizeSdpBlock('done');
  assert.strictEqual(privacy.isSdpGracePeriodActive(), false);
  assert.ok(privacy.adBlockList('full').indexOf('nextlgsdp.com') !== -1);
  assert.ok(privacy.adBlockList('full').indexOf('tv.wiselg.com') !== -1, 'the webOS 11 platform once the clock has synced');
  assert.ok(privacy.adBlockList('full').indexOf('aic.tv.wiselg.com') !== -1, 'with LG\'s regional prefix');
});

test('SDP grace period stays open past two minutes until the time is valid from any source', function () {
  privacy._setSdpGraceActive(true);
  var timeState = { timeValid: false, systemTimeSource: 'system' };
  privacy.init({ luna: function (uri, params, cb) {
    if (uri === 'com.webos.service.systemservice/time/getSystemTime') {
      cb({ returnValue: true, timeValid: timeState.timeValid, systemTimeSource: timeState.systemTimeSource });
    }
  } });

  privacy._checkSdpClockSync(true);
  timeState.timeValid = true;
  timeState.systemTimeSource = 'manual';
  privacy._checkSdpClockSync(false);
  assert.strictEqual(privacy.isSdpGracePeriodActive(), true, 'a time from another source waits for SDP at first');

  timeState.timeValid = false;
  privacy._acceptAnyTimeSource();
  privacy._checkSdpClockSync(false);
  assert.strictEqual(privacy.isSdpGracePeriodActive(), true, 'still open after two minutes while the time is invalid');
  assert.strictEqual(privacy.adBlockList('full').indexOf('nextlgsdp.com'), -1);

  timeState.timeValid = true;
  privacy._checkSdpClockSync(false);
  assert.strictEqual(privacy.isSdpGracePeriodActive(), false, 'closed once a time set by hand is valid');
  assert.ok(privacy.adBlockList('full').indexOf('nextlgsdp.com') !== -1);
  privacy._clearSdpTimer();
});

test('SDP grace period correctly handles webOS 4 where timeValid is omitted from getSystemTime', function () {
  privacy._setSdpGraceActive(true);
  var timeState = { utc: 1000, systemTimeSource: 'system' };
  var mockLuna = function (uri, params, cb) {
    if (uri === 'com.webos.service.systemservice/time/getSystemTime') {
      cb({ returnValue: true, utc: timeState.utc, systemTimeSource: timeState.systemTimeSource });
    }
  };
  privacy.init({ luna: mockLuna });

  // Boot check with invalid (epoch) UTC
  privacy._checkSdpClockSync(true);
  assert.strictEqual(privacy.isSdpGracePeriodActive(), true, 'grace period active while utc is epoch');

  // Once synced to current year with source sdp
  timeState.utc = 1791222699;
  timeState.systemTimeSource = 'sdp';
  privacy._checkSdpClockSync(false);
  assert.strictEqual(privacy.isSdpGracePeriodActive(), false, 'grace period closed once utc is valid and source is sdp');
  privacy._clearSdpTimer();
});

// The owner's hosts list. With the blocker flag off, setCustomHosts saves
// and answers at once, without touching /etc/hosts.
var CUSTOM_FILE = '/var/lib/tvweb/adblock_custom.json';
var FLAG_FILE = '/var/lib/tvweb/adblock_enabled';

function setCustom(opts) {
  var out = null;
  privacy.setCustomHosts(opts, function (r) { out = r; });
  assert.ok(out, 'answered at once');
  return out;
}

function withCustom(opts, fn) {
  mockEnv.files[FLAG_FILE] = null;
  try {
    var r = setCustom(opts);
    assert.ok(r.ok, r.error);
    fn(r);
  } finally {
    setCustom({ clear: true });
    delete mockEnv.files[CUSTOM_FILE];
    delete mockEnv.files[FLAG_FILE];
  }
}

test('an ordinary text file gives no names: one word is not a host name, nor is a line of words', function () {
  var p = privacy.parseCustomHosts('Shopping: milk, eggs, bread.\nCall the plumber on Monday!\nnotes\n10.0.0.1\n');
  assert.deepEqual(p.names, []);
  assert.strictEqual(privacy.parseCustomHosts('ads.example.com\nsingleword\n').names.length, 1);
});

test('a hosts file gives its blackholed names; redirects and junk are counted, not taken', function () {
  var p = privacy.parseCustomHosts('# comment\n0.0.0.0 a.example.com b.example.com # trailing\r\n' +
    '127.0.0.1 localhost\n::1 ip6-localhost\n192.168.1.5 nas.example.com\nPlain.Example.org.\n' +
    ':: v6.example.com\nbad!name.example.com\na.example.com\n');
  assert.deepEqual(p.names, ['a.example.com', 'b.example.com', 'plain.example.org', 'v6.example.com']);
  assert.strictEqual(p.skipped, 2, 'the redirect and the name with a "!"');
});

test('"add" blocks the owner\'s names with the tier\'s, once each', function () {
  var own = privacy.ownBlockList('ads');
  withCustom({ mode: 'add', text: '0.0.0.0 mine.example.com\n0.0.0.0 ' + own[0] + '\n' }, function (r) {
    var list = privacy.adBlockList('ads');
    assert.strictEqual(list.length, own.length + 1);
    assert.ok(list.indexOf('mine.example.com') !== -1);
    assert.ok(sinkholed(privacy.adBlockHostsTable('ads'), 'mine.example.com'));
    assert.strictEqual(r.custom.shared, 1);
    assert.deepEqual(privacy.adBlockList('off'), [], 'nothing while the blocker is off');
  });
});

// What Glasshouse Home's search asks: whether the table in use holds LG's search host.
function withTable(mode, fn) {
  var savedHosts = mockEnv.files['/etc/hosts'];
  mockEnv.files['/etc/hosts'] = '127.0.0.1 localhost\n# LG Ad & Telemetry Blackhole (lg-webos-dashboard)\n';
  mockEnv.files[FLAG_FILE] = mode;
  privacy.clearCache();
  try { fn(); } finally {
    if (savedHosts === undefined) delete mockEnv.files['/etc/hosts'];
    else mockEnv.files['/etc/hosts'] = savedHosts;
    delete mockEnv.files[FLAG_FILE];
    privacy.clearCache();
  }
}

test('LG\'s search host is blocked by Everything once the clock is set, not by Ads & telemetry', function () {
  privacy._setSdpGraceActive(false);
  withTable('ads', function () { assert.strictEqual(privacy.blockedBy('GB.nextlgsdp.com'), null); });
  withTable('full', function () {
    assert.strictEqual(privacy.blockedBy('GB.nextlgsdp.com'), 'level');
    privacy._setSdpGraceActive(true);
    assert.strictEqual(privacy.blockedBy('gb.nextlgsdp.com'), null, 'reachable while the TV waits for its clock');
    privacy._setSdpGraceActive(false);
  });
  assert.strictEqual(privacy.blockedBy('gb.nextlgsdp.com'), null, 'nothing while the blocker is off');
});

test('an uploaded list that names LG\'s search host blocks it on Ads & telemetry', function () {
  privacy._setSdpGraceActive(false);
  withCustom({ mode: 'add', text: 'gb.nextlgsdp.com\n' }, function () {
    withTable('ads', function () { assert.strictEqual(privacy.blockedBy('gb.nextlgsdp.com'), 'list'); });
  });
});

test('switched off, the list is kept but nothing in it is blocked; a new upload switches it on', function () {
  var own = privacy.ownBlockList('ads');
  withCustom({ mode: 'replace', text: 'mine.example.com\n', file: 'my-list.txt' }, function (r) {
    assert.strictEqual(r.custom.enabled, true);
    assert.strictEqual(r.custom.file, 'my-list.txt');
    var off = setCustom({ enabled: false });
    assert.ok(off.ok, off.error);
    assert.strictEqual(off.custom.enabled, false);
    assert.strictEqual(off.custom.count, 1, 'kept');
    assert.deepEqual(privacy.adBlockList('ads'), own, 'the tier\'s own list, as with none uploaded');
    assert.strictEqual(setCustom({ mode: 'add' }).custom.enabled, false, 'a mode change keeps it off');
    assert.strictEqual(privacy.customSummary().file, 'my-list.txt', 'and keeps its name');
    assert.ok(setCustom({ enabled: true }).custom.enabled);
    assert.ok(privacy.adBlockList('ads').indexOf('mine.example.com') !== -1);
    setCustom({ enabled: false });
    assert.strictEqual(setCustom({ mode: 'add', text: 'other.example.com\n', file: 'new.txt' }).custom.enabled, true);
  });
  assert.strictEqual(setCustom({ enabled: true }).ok, false, 'nothing to switch on without a list');
});

test('"replace" blocks only the owner\'s names, on either tier', function () {
  withCustom({ mode: 'replace', text: 'mine.example.com\nother.example.com\n' }, function () {
    ['ads', 'full'].forEach(function (mode) {
      assert.deepEqual(privacy.adBlockList(mode), ['mine.example.com', 'other.example.com'], mode);
      assert.ok(!sinkholed(privacy.adBlockHostsTable(mode), 'ad.lgsmartad.com'), mode);
    });
  });
});

test('only the owner\'s names are stored, so an update\'s own list changes take effect', function () {
  withCustom({ mode: 'add', text: 'mine.example.com\n' }, function () {
    assert.deepEqual(JSON.parse(mockEnv.files[CUSTOM_FILE]).names, ['mine.example.com']);
    // An update that adds a name to the built-in list and drops another.
    var dropped = privacy.ADBLOCK_ADS[0];
    privacy.ADBLOCK_ADS.push('new-in-update.example.com');
    privacy.ADBLOCK_ADS.splice(0, 1);
    try {
      var list = privacy.adBlockList('ads');
      assert.ok(list.indexOf('new-in-update.example.com') !== -1, 'a name the update added');
      assert.strictEqual(list.indexOf(dropped), -1, 'a name the update dropped');
      assert.ok(list.indexOf('mine.example.com') !== -1, 'the owner\'s, not sent again');
    } finally {
      privacy.ADBLOCK_ADS.splice(0, 0, dropped);
      privacy.ADBLOCK_ADS.pop();
    }
  });
});

test('a name the owner lists stays blocked when an update drops it from the built-in list', function () {
  var name = privacy.ADBLOCK_ADS[0];
  withCustom({ mode: 'add', text: name + '\n' }, function () {
    privacy.ADBLOCK_ADS.splice(0, 1);
    try {
      assert.ok(privacy.adBlockList('ads').indexOf(name) !== -1);
    } finally {
      privacy.ADBLOCK_ADS.splice(0, 0, name);
    }
  });
});

test('the mode changes without the list being sent again', function () {
  withCustom({ mode: 'add', text: 'mine.example.com\n' }, function () {
    var r = setCustom({ mode: 'replace' });
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.custom.mode, 'replace');
    assert.deepEqual(privacy.adBlockList('full'), ['mine.example.com']);
  });
});

test('the owner\'s time-server names wait for the clock like the Everything tier\'s', function () {
  withCustom({ mode: 'replace', text: 'nextlgsdp.com\nus.nextlgsdp.com\nmine.example.com\n' }, function () {
    privacy._setSdpGraceActive(true);
    try {
      assert.deepEqual(privacy.adBlockList('ads'), ['mine.example.com']);
    } finally {
      privacy._setSdpGraceActive(false);
    }
    assert.strictEqual(privacy.adBlockList('ads').length, 3);
  });
});

test('an upload with no names, too many names or no mode is refused and nothing is kept', function () {
  mockEnv.files[FLAG_FILE] = null;
  try {
    assert.strictEqual(setCustom({ mode: 'add', text: '# only a comment\n' }).ok, false);
    var many = [];
    for (var i = 0; i < 10001; i++) many.push('h' + i + '.example.com');
    assert.strictEqual(setCustom({ mode: 'add', text: many.join('\n') }).ok, false);
    assert.strictEqual(setCustom({ mode: 'both', text: 'mine.example.com' }).ok, false);
    assert.strictEqual(setCustom({ mode: 'add' }).ok, false, 'a mode change with no list kept');
    assert.strictEqual(privacy.customSummary(), null);
  } finally {
    delete mockEnv.files[FLAG_FILE];
  }
});

test('removing the list puts the tier\'s own back', function () {
  mockEnv.files[FLAG_FILE] = null;
  try {
    setCustom({ mode: 'replace', text: 'mine.example.com\n' });
    assert.strictEqual(setCustom({ clear: true }).ok, true);
    assert.deepEqual(privacy.adBlockList('ads'), privacy.ownBlockList('ads'));
    assert.strictEqual(privacy.customSummary(), null);
  } finally {
    delete mockEnv.files[CUSTOM_FILE];
    delete mockEnv.files[FLAG_FILE];
  }
});

// Answers as the TV would: the model setting from configd, the switch from
// the voice service, or "Service does not exist" where there is none.
function micTv(support, status) {
  var asked = [];
  privacy.init({
    luna: function (uri, params, cb) {
      asked.push(uri);
      if (uri === 'com.webos.service.voiceinput.sound/getMicSwitchStatus') {
        return cb(status ? { returnValue: true, micSwitchStatus: status }
                         : { returnValue: false, errorText: 'Service does not exist: com.webos.service.voiceinput.sound.' });
      }
      cb({ returnValue: true });
    },
    lunaCached: function (uri, params, ttl, cb) {
      asked.push(uri);
      var configs = {};
      if (support) configs['tv.model.supportFarFieldVoice'] = support;
      cb({ returnValue: true, configs: configs });
    }
  });
  return asked;
}

test('the microphone switch is read on a TV that has one', function () {
  micTv('on with switch', 'high');
  var got;
  privacy.readMicSwitch(function (m) { got = m; });
  assert.strictEqual(got.on, true);
  assert.ok(got.label && got.detail);
  micTv('on with switch', 'low');
  privacy.readMicSwitch(function (m) { got = m; });
  assert.strictEqual(got.on, false);
});

test('a TV without the switch shows nothing and is not asked for one', function () {
  var asked = micTv(null, null);
  var got = 'unset';
  privacy.readMicSwitch(function (m) { got = m; });
  assert.strictEqual(got, null);
  assert.strictEqual(asked.indexOf('com.webos.service.voiceinput.sound/getMicSwitchStatus'), -1);
});

test('an answer that is not high or low shows nothing', function () {
  micTv('on with switch', null);
  var got = 'unset';
  privacy.readMicSwitch(function (m) { got = m; });
  assert.strictEqual(got, null);
  micTv('on with switch', 'unknown');
  privacy.readMicSwitch(function (m) { got = m; });
  assert.strictEqual(got, null);
});


// The bus's service files as a CX and a C5 have them: acr2 and admanager
// started on demand, the voice service not listed.
var pathMod = require('path');
var busDir = pathMod.join(__dirname, 'fixtures', 'bus-cx');
privacy._setBusDir(busDir);
var PS_NONE = 'COMMAND\n/usr/sbin/tvpowerd\n/usr/bin/node /media/developer/tvweb.js\n';
var PS_BOTH = PS_NONE + '/usr/sbin/acr2\n/usr/sbin/admanager --flag\n';

test('a service is taken as started by a call only where the bus starts it on demand and it is not running', function () {
  assert.strictEqual(privacy.wouldStart('com.webos.service.acr', PS_NONE), true);
  assert.strictEqual(privacy.wouldStart('com.webos.service.acr', PS_BOTH), false);
  assert.strictEqual(privacy.wouldStart('com.webos.service.admanager', PS_BOTH), false);
  assert.strictEqual(privacy.wouldStart('com.webos.service.tvpower', PS_NONE), false, 'not on demand');
  assert.strictEqual(privacy.wouldStart('com.webos.service.voiceinput.sound', PS_NONE), false, 'not listed');
});

// A TV answering luna calls from answers, with ps reading psText; asked
// collects every uri called.
function busTv(psText, answers, services) {
  var asked = [];
  var answer = function (uri, params, cb) {
    asked.push(uri);
    var a = answers[uri];
    cb(typeof a === 'function' ? a(params) : (a || { returnValue: true }));
  };
  privacy.init({
    luna: answer,
    lunaCached: function (uri, params, ttl, cb) { answer(uri, params, cb); },
    lgSettings: { collect: function (section, cb) { cb({ rows: [] }); } },
    config: { allowControl: true },
    services: services || { available: function () { return false; }, isDisabled: function () { return false; } }
  });
  privacy._setPs(function (cb) { cb(psText); });
  privacy.clearCache();
  return asked;
}
var LMT_URI = 'com.webos.settingsservice/getSystemSettings';
function askedOf(asked, re) { return asked.filter(function (u) { return re.test(u); }); }

test('the privacy panel does not ask a stopped ACR or ad service, and reads Limit ad tracking from the setting', function () {
  var lmtAnswer = { returnValue: true, settings: { lmt: 'off' } };
  var got;
  var asked = busTv(PS_NONE, (function () { var a = {}; a[LMT_URI] = lmtAnswer; return a; })());
  privacy.collectPrivacy(function (p) { got = p; });
  assert.deepEqual(askedOf(asked, /service\.(acr|admanager)\//), []);
  assert.strictEqual(got.acr.active, false);
  assert.strictEqual(got.acr.stopped, true);
  assert.strictEqual(got.acr.captureState, 'stopped');
  assert.strictEqual(got.advertisingId.available, false);
  assert.strictEqual(got.advertisingId.stopped, true);
  assert.strictEqual(got.advertisingId.lmtKnown, true);
  assert.strictEqual(got.advertisingId.limitTracking, false);
  var ads = got.simple.areas.filter(function (a) { return a.id === 'ads'; })[0];
  assert.ok(ads.items.some(function (i) { return i.action === 'limitAdTracking'; }), 'Limit ad tracking off is still counted');
});

test('on webOS 11, Luna services.d files keep acr, admanager and voiceinput.sound from being woken', function () {
  var fsMod = require('fs');
  var osMod = require('os');
  var tmp = pathMod.join(osMod.tmpdir(), 'tvweb-privacy-bus-webos11-' + process.pid);
  var lunaDir = pathMod.join(tmp, 'luna-services.d');
  var dbusDir = pathMod.join(tmp, 'dbus-system-services');
  function rmrf(p) {
    if (!fsMod.existsSync(p)) return;
    if (fsMod.statSync(p).isDirectory()) {
      fsMod.readdirSync(p).forEach(function (f) { rmrf(pathMod.join(p, f)); });
      fsMod.rmdirSync(p);
    } else {
      fsMod.unlinkSync(p);
    }
  }
  // On macOS/Linux os.tmpdir() starts with /var/ or /tmp/, which mockEnv intercepts
  // in writeFileSync/mkdirSync without mocking readdirSync.
  mockEnv.restore();
  try {
    fsMod.mkdirSync(tmp);
    fsMod.mkdirSync(lunaDir);
    fsMod.mkdirSync(dbusDir);
    fsMod.writeFileSync(pathMod.join(dbusDir, 'pacrunner.service'),
      '[D-BUS Service]\nName=org.pacrunner\nExec=/usr/sbin/pacrunner\nUser=root\n');
    fsMod.writeFileSync(pathMod.join(lunaDir, 'com.webos.service.acr.service'),
      '[D-BUS Service]\nName=com.webos.service.acr;\nExec=/usr/sbin/acr2\nType=dynamic\n');
    fsMod.writeFileSync(pathMod.join(lunaDir, 'com.webos.service.admanager.service'),
      '[D-BUS Service]\nName=com.webos.service.admanager\nExec=/usr/sbin/admanager\nType=dynamic\n');
    fsMod.writeFileSync(pathMod.join(lunaDir, 'com.webos.service.voiceinput.sound.service'),
      '[D-BUS Service]\nName=com.webos.service.voiceinput.sound\nExec=/usr/sbin/voiceinput_sound\nType=dynamic\n');
  } finally {
    mockEnv.install();
  }

  try {
    privacy._setBusDir([lunaDir, dbusDir]);
    assert.strictEqual(privacy.wouldStart('com.webos.service.acr', PS_NONE), true);
    assert.strictEqual(privacy.wouldStart('com.webos.service.admanager', PS_NONE), true);
    assert.strictEqual(privacy.wouldStart('com.webos.service.voiceinput.sound', PS_NONE), true);
    assert.strictEqual(privacy.wouldStart('com.webos.service.acr', PS_BOTH), false);
    assert.strictEqual(privacy.wouldStart('com.webos.service.admanager', PS_BOTH), false);
    assert.strictEqual(privacy.wouldStart('com.webos.service.voiceinput.sound', PS_NONE + '/usr/sbin/voiceinput_sound\n'), false);

    var micAnswers = {
      'com.webos.service.config/getConfigs': { returnValue: true, configs: { 'tv.model.supportFarFieldVoice': 'on with switch' } },
      'com.webos.service.voiceinput.sound/getMicSwitchStatus': { returnValue: true, micSwitchStatus: 'high' }
    };
    var micAskedStopped = busTv(PS_NONE, micAnswers);
    var micStopped = 'unset';
    privacy.readMicSwitch(function (m) { micStopped = m; }, PS_NONE);
    assert.strictEqual(micStopped, null);
    assert.strictEqual(micAskedStopped.indexOf('com.webos.service.voiceinput.sound/getMicSwitchStatus'), -1);

    var micAskedRunning = busTv(PS_NONE + '/usr/sbin/voiceinput_sound\n', micAnswers);
    var micRunning = null;
    privacy.readMicSwitch(function (m) { micRunning = m; }, PS_NONE + '/usr/sbin/voiceinput_sound\n');
    assert.strictEqual(micRunning && micRunning.on, true);
    assert.notStrictEqual(micAskedRunning.indexOf('com.webos.service.voiceinput.sound/getMicSwitchStatus'), -1);

    var asked = busTv(PS_NONE, micAnswers);
    privacy.collectPrivacy(function () {});
    assert.deepEqual(askedOf(asked, /service\.(acr|admanager|voiceinput\.sound)\//), []);
  } finally {
    privacy._setBusDir(busDir);
    mockEnv.restore();
    try { rmrf(tmp); } finally { mockEnv.install(); }
  }
});

test('a process that only names a daemon in its arguments is not the daemon running', function () {
  // An SSH session grepping for acr2 is in ps while the panel reads it.
  busTv(PS_NONE + 'sh -c ps -eo args | grep -c "^/usr/sbin/acr2"\ngrep /usr/sbin/admanager\n', {});
  var got;
  privacy.collectPrivacy(function (p) { got = p; });
  var acr2 = got.daemons.filter(function (d) { return d.name === 'acr2'; })[0];
  assert.strictEqual(acr2.running, false);
  assert.strictEqual(got.acr.running, false);
  assert.strictEqual(got.acr.stopped, true);
  busTv(PS_BOTH, {});
  privacy.collectPrivacy(function (p) { got = p; });
  assert.strictEqual(got.daemons.filter(function (d) { return d.name === 'acr2'; })[0].running, true, 'and the daemon itself is');
});

test('the privacy panel asks both services while they run', function () {
  var asked = busTv(PS_BOTH, {
    'com.webos.service.acr/getACRSolutionStatus': { returnValue: true, ACRSolutionStatus: true },
    'com.webos.service.acr/getVideoCaptureStatus': { returnValue: true, status: 'capturing' },
    'com.webos.service.admanager/getAdid': { returnValue: true, IFA: 'x', LMT: 'on' }
  });
  var got;
  privacy.collectPrivacy(function (p) { got = p; });
  assert.strictEqual(askedOf(asked, /service\.(acr|admanager)\//).length, 3);
  assert.strictEqual(got.acr.active, true);
  assert.strictEqual(got.acr.capturing, true);
  assert.ok(!got.acr.stopped);
  assert.strictEqual(got.advertisingId.present, true);
  assert.ok(!got.advertisingId.stopped);
});

test('resetting the ID or clearing cookies does not start a stopped ad service', function () {
  var asked = busTv(PS_NONE, {});
  var r1, r2;
  privacy.resetAdId(function (r) { r1 = r; });
  privacy.clearAdCookies(function (r) { r2 = r; });
  assert.strictEqual(r1.ok, false);
  assert.strictEqual(r2.ok, false);
  assert.deepEqual(askedOf(asked, /admanager/), []);
});

test('Limit ad tracking is not written on a TV without the setting', function () {
  var none = {};
  none[LMT_URI] = { returnValue: false, errorText: 'There is no matched result from DB' };
  var asked = busTv(PS_BOTH, none);
  var got;
  privacy.setLimitTracking(true, function (r) { got = r; });
  assert.strictEqual(got.ok, false);
  assert.deepEqual(askedOf(asked, /setSystemSettings/), []);
});

test('with the ad service stopped, Limit ad tracking is checked from the setting', function () {
  var lmt = 'off';
  var a = {};
  a[LMT_URI] = function () { return { returnValue: true, settings: { lmt: lmt } }; };
  a['com.webos.settingsservice/setSystemSettings'] = function (p) { lmt = p.settings.lmt; return { returnValue: true }; };
  var asked = busTv(PS_NONE, a);
  var got;
  privacy.setLimitTracking(true, function (r) { got = r; });
  assert.deepEqual(got, { ok: true, limitTracking: true });
  assert.deepEqual(askedOf(asked, /admanager/), []);
});

test('the microphone switch is read only on a TV that names one exactly, and never by starting the voice service', function () {
  ['on', 'off', 'on without switch', 'with switch'].forEach(function (support) {
    var asked = micTv(support, 'high');
    var got = 'unset';
    privacy.readMicSwitch(function (m) { got = m; }, PS_NONE);
    assert.strictEqual(got, null, support);
    assert.deepEqual(askedOf(asked, /voiceinput/), [], support);
  });
  privacy._setBusDir(pathMod.join(__dirname, 'fixtures', 'bus-voice'));
  var asked2 = micTv('on with switch', 'high');
  var got2 = 'unset';
  privacy.readMicSwitch(function (m) { got2 = m; }, PS_NONE);
  assert.strictEqual(got2, null);
  assert.deepEqual(askedOf(asked2, /voiceinput/), []);
  privacy.readMicSwitch(function (m) { got2 = m; }, PS_NONE + '/usr/sbin/voiceinput\n');
  assert.strictEqual(got2.on, true, 'asked while it runs');
  privacy._setBusDir(busDir);
});


test('the diagnostics daemons are stoppable and kept off as the background services switch has them', function () {
  var services = {
    available: function (id) { return id === 'uploadd' || id === 'rdxd'; },
    isDisabled: function (id) { return id === 'rdxd'; }
  };
  busTv(PS_NONE + '/usr/sbin/uploadd -d\n', {}, services);
  var got;
  privacy.collectPrivacy(function (p) { got = p; });
  var by = {};
  got.daemons.forEach(function (d) { by[d.name] = d; });
  assert.deepEqual([by.uploadd.running, by.uploadd.stoppable, by.uploadd.heldDown], [true, true, false]);
  assert.deepEqual([by.rdxd.running, by.rdxd.stoppable, by.rdxd.heldDown], [false, true, true]);
  assert.strictEqual(by.acr2.stoppable, false, 'started on demand, not stoppable');
  var reports = got.simple.areas.filter(function (a) { return a.id === 'reports'; })[0];
  assert.deepEqual(reports.items.map(function (i) { return i.service; }), ['uploadd']);
});


test('ACR reports its consents and its service separately', function () {
  mockEnv.files['/var/luna/preferences/eula'] = '{"eulaStatus":{"acrAllowed":false,"cookiesAllowed":true}}';
  var a = {};
  a[LMT_URI] = function (p) { return p.category === 'option' ? { returnValue: true, settings: { livePlus: 'off' } } : { returnValue: true, settings: { lmt: 'on' } }; };
  busTv(PS_NONE, a);
  var got;
  privacy.collectPrivacy(function (p) { got = p; });
  assert.deepEqual([got.acr.livePlus, got.acr.consentOn, got.acr.running], [false, false, false]);
  assert.deepEqual(got.acr.consents.map(function (c) { return c.key + ':' + c.on; }), ['acrAllowed:false']);

  a[LMT_URI] = function (p) { return p.category === 'option' ? { returnValue: true, settings: { livePlus: 'on' } } : { returnValue: true, settings: { lmt: 'on' } }; };
  busTv(PS_NONE, a);
  privacy.collectPrivacy(function (p) { got = p; });
  assert.deepEqual([got.acr.livePlus, got.acr.consentOn, got.acr.running], [true, true, false]);
  var watching = got.simple.areas.filter(function (x) { return x.id === 'watching'; })[0];
  assert.ok(watching.items.some(function (i) { return i.action === 'acr' && i.value === false; }), 'Live Plus on is counted');

  a[LMT_URI] = { returnValue: false, errorText: 'There is no matched result from DB' };
  busTv(PS_BOTH, a);
  privacy.collectPrivacy(function (p) { got = p; });
  assert.deepEqual([got.acr.livePlus, got.acr.consentOn, got.acr.running], [null, false, true]);
  delete mockEnv.files['/var/luna/preferences/eula'];
});

// Another tool took the table off /etc/hosts while the TV ran (#1716): put back.
test('the table is put back where another tool took it off, and only then', function () {
  var MOUNTS = '/proc/self/mountinfo', ENABLED = '/var/lib/tvweb/adblock_enabled';
  var LAYER = '2008 50 179:59 /var/lib/webosbrew/lifesgoodwithoutspying.hosts /etc/hosts rw,nosuid,relatime - ext4 /dev/mmcblk0p59 rw\n';
  var saved = { hosts: mockEnv.files['/etc/hosts'], enabled: mockEnv.files[ENABLED], mounts: mockEnv.files[MOUNTS], flag: mockEnv.files[HBC_FLAG] };
  var ran = [];
  privacy.init({ exec: function (file, args, opts, cb) { ran.push([file].concat(args).join(' ')); cb(null, '', ''); } });
  try {
    privacy._hostsIdle();
    mockEnv.files[ENABLED] = 'ads';
    mockEnv.files[MOUNTS] = LAYER;
    mockEnv.files['/etc/hosts'] = '127.0.0.1 localhost\n# lifesgoodwithoutspying - blocked\n' + LGWSS.join('\n') + '\n';
    var put;
    privacy.keepTable(function (r) { put = r; });
    assert.strictEqual(put, true);
    assert.ok(ran.indexOf('/bin/mount --bind /var/lib/tvweb/adblock_hosts /etc/hosts') !== -1, ran.join(', '));
    // The table showing: nothing done.
    ran = [];
    mockEnv.files['/etc/hosts'] = privacy.adBlockHostsTable('ads', LGWSS);
    privacy.keepTable(function (r) { put = r; });
    assert.deepEqual([put, ran], [false, []]);
    // Switched off, and updates not blocked: nothing wanted, nothing done.
    delete mockEnv.files[ENABLED];
    delete mockEnv.files[HBC_FLAG];
    mockEnv.files['/etc/hosts'] = '127.0.0.1 localhost\n';
    privacy.keepTable(function (r) { put = r; });
    assert.deepEqual([put, ran], [false, []]);
  } finally {
    ['hosts', 'enabled', 'mounts', 'flag'].forEach(function (k) {
      var f = { hosts: '/etc/hosts', enabled: ENABLED, mounts: MOUNTS, flag: HBC_FLAG }[k];
      if (saved[k] === undefined) delete mockEnv.files[f]; else mockEnv.files[f] = saved[k];
    });
    privacy.clearCache();
  }
});

// LG's own update check goes with the update block (#1363), as the Homebrew Channel 0.8.0 sets it.
test("blocking TV updates switches LG's update check off, unblocking switches it back on, and a start puts it right", function () {
  var calls = [], current = 'true';
  var savedFlag = mockEnv.files[HBC_FLAG];
  var CACHE = '/mnt/lg/cmn_data/swupdate/Image_Update_Info.xml';
  privacy.init({
    exec: function (file, args, opts, cb) { cb(null, '', ''); },
    luna: function (uri, params, cb) {
      if (uri === 'com.webos.settingsservice/setSystemSettings' && params.category === 'support') calls.push(params.settings.softwareUpdateEnable);
      if (uri === 'com.webos.settingsservice/getSystemSettings' && params.category === 'support') return cb({ returnValue: true, settings: { softwareUpdateEnable: current } });
      if (cb) cb({ returnValue: true });
    }
  });
  try {
    mockEnv.files[CACHE] = '<xml/>';
    privacy.setTvUpdatesBlocked(true, function () {});
    assert.deepEqual(calls, [false]);
    assert.strictEqual(mockEnv.files[CACHE], undefined, "LG's cached update details are discarded");
    privacy.setTvUpdatesBlocked(false, function () {});
    assert.deepEqual(calls, [false, true]);
    // At start, blocked with LG's check still on, as with a Homebrew Channel before 0.8.0.
    calls = [];
    mockEnv.files[HBC_FLAG] = '';
    privacy.checkUpdateSetting();
    assert.deepEqual(calls, [false]);
    calls = []; current = false;
    privacy.checkUpdateSetting();
    assert.deepEqual(calls, [], 'already off: nothing written');
    // Details cached before the block are discarded at a start, with the check already off.
    mockEnv.files[CACHE] = '<xml/>';
    privacy.checkUpdateSetting();
    assert.strictEqual(mockEnv.files[CACHE], undefined, "a start discards LG's cached update details");
    // Not blocked: left alone.
    delete mockEnv.files[HBC_FLAG];
    privacy.clearCache();
    mockEnv.files[CACHE] = '<xml/>';
    privacy.checkUpdateSetting();
    assert.strictEqual(mockEnv.files[CACHE], '<xml/>', 'not blocked: the details are kept');
    delete mockEnv.files[CACHE];
  } finally {
    if (savedFlag === undefined) delete mockEnv.files[HBC_FLAG]; else mockEnv.files[HBC_FLAG] = savedFlag;
    privacy.clearCache();
  }
});

test('collectPrivacy starts independent reads in parallel and deduplicates in-flight calls', function () {
  var pendingPs = [];
  var pendingLuna = [];
  var pendingLg = [];
  var lgCalls = 0;
  var results1 = [];
  var results2 = [];
  privacy.clearCache();
  privacy._setPs(function (cb) { pendingPs.push(cb); });
  privacy.init({
    luna: function (uri, params, cb) {
      if (params && params.keys && params.keys[0] === 'smartServiceCountryCode2') return cb({ returnValue: true, settings: {} });
      pendingLuna.push({ uri: uri, params: params, cb: cb });
    },
    lunaCached: function (uri, params, ttl, cb) {
      pendingLuna.push({ uri: uri, params: params, cb: cb });
    },
    lgSettings: {
      collect: function (sections, cb) {
        lgCalls++;
        pendingLg.push(cb);
      }
    }
  });
  try {
    privacy.collectPrivacy(function (r) { results1.push(r); });
    privacy.collectPrivacy(function (r) { results1.push(r); });
    // Before ps returns, eulaInfoNetwork, livePlus and lgSettings are all already in flight,
    // and lgSettings.collect was only called once for both callers.
    assert.strictEqual(pendingPs.length, 1, 'ps started');
    assert.strictEqual(lgCalls, 1, 'concurrent collectPrivacy shares one run');
    var uris = pendingLuna.map(function (c) { return c.uri; });
    assert.ok(uris.indexOf('com.webos.settingsservice/getSystemSettings') !== -1, 'settings started in parallel with ps');

    // Complete ps with acr2 and admanager running; their status calls and mic switch start together.
    pendingPs.shift()('/usr/sbin/acr2\n/usr/sbin/admanager\n');
    uris = pendingLuna.map(function (c) { return c.uri; });
    assert.ok(uris.indexOf('com.webos.service.acr/getACRSolutionStatus') !== -1);
    assert.ok(uris.indexOf('com.webos.service.acr/getVideoCaptureStatus') !== -1);
    assert.ok(uris.indexOf('com.webos.service.admanager/getAdid') !== -1);
    assert.ok(uris.indexOf('com.webos.service.config/getConfigs') !== -1);

    var batch1Luna = pendingLuna.splice(0);
    var batch1Lg = pendingLg.shift();

    // Clear cache mid-flight and start a third caller while batch 1 is still pending:
    // it must start a fresh batch instead of attaching to the stale one.
    privacy.clearCache();
    privacy.collectPrivacy(function (r) { results2.push(r); });
    assert.strictEqual(lgCalls, 2, 'caller after clearCache starts a fresh batch');
    assert.strictEqual(pendingPs.length, 1, 'fresh batch started its own ps');
    pendingPs.shift()('');
    var batch2Luna = pendingLuna.splice(0);
    var batch2Lg = pendingLg.shift();

    // Finish batch 1: only callers 1 and 2 receive its result, and it does not populate cache.
    while (batch1Luna.length) batch1Luna.shift().cb({ returnValue: true, settings: {}, configs: {} });
    batch1Lg({ ok: true, rows: [] });
    assert.strictEqual(results1.length, 2);
    assert.strictEqual(results1[0], results1[1]);
    assert.strictEqual(results2.length, 0);

    // Finish batch 2: caller 3 receives batch 2's result, and a fourth call hits batch 2's cache.
    while (batch2Luna.length) batch2Luna.shift().cb({ returnValue: true, settings: {}, configs: {} });
    batch2Lg({ ok: true, rows: [] });
    assert.strictEqual(results2.length, 1);
    var cached = null;
    privacy.collectPrivacy(function (r) { cached = r; });
    assert.strictEqual(lgCalls, 2, 'batch 2 populated cache');
    assert.strictEqual(cached, results2[0]);
  } finally {
    privacy._setPs(null);
    privacy.init({ luna: null, lunaCached: null, lgSettings: null });
    privacy.clearCache();
  }
});

// The ACR consent keys are read once, from acr2's binary; read them first so
// the panel's collection completes in step.
privacy._setAcrBinary(pathMod.join(__dirname, 'fixtures', 'no-acr2'));
privacy.acrConsentKeys(function () {
  var failures = 0;
  tests.forEach(function (t) {
    try {
      t[1]();
      console.log('  ✓ ' + t[0]);
    } catch (e) {
      failures++;
      console.log('  ✗ ' + t[0] + '\n      ' + e.message);
    }
  });
  mockEnv.restore();
  process.exit(failures ? 1 : 0);
});
