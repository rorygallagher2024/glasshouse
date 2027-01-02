/*
 * The TV's own channels in the IPTV guide (server/lib/iptv-tuner.js and its
 * section in lib/iptv-lineup.js), over the answers an OLED65B8SLC gives.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var tuner = require('../server/lib/iptv-tuner');
var lineup = require('../server/lib/iptv-lineup');

console.log('Running test-iptv-tuner.js ...');

var dir = path.join(os.tmpdir(), 'gh-tuner-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var file = path.join(dir, 'tuner.json');
var NOW = Date.UTC(2026, 11, 22, 13, 0, 0);
var refuseTune = false, video = null, current = { returnValue: true }, channelState = null;
var clock = NOW, supported = true, calls = [], changes = 0, moved = {}, choices = null, channelList, offset = -new Date(NOW).getTimezoneOffset() * 60000;

function two(n) { return (n < 10 ? '0' : '') + n; }
function stamp(ms) {
  var d = new Date(ms);
  return [d.getUTCFullYear(), two(d.getUTCMonth() + 1), two(d.getUTCDate()), two(d.getUTCHours()), two(d.getUTCMinutes()), two(d.getUTCSeconds())].join(',');
}
function ch(n, name, more) {
  var c = { channelId: '7_141_' + n + '_' + n + '_2050_' + (6900 + n) + '_2', channelNumber: String(n), channelName: name, channelMode: 'Satellite',
    channelType: 'Satellite Digital TV', Radio: false, Data: false, skipped: false, Invisible: false };
  Object.keys(more || {}).forEach(function (k) { c[k] = more[k]; });
  return c;
}
function fresh() {
  return [ch(101, 'BBC One'), ch(102, ' BBC Two '), ch(103, 'Skipped', { skipped: true }), ch(104, 'Hidden', { Invisible: true }),
    ch(105, 'Data', { Data: true }), ch(106, 'LG Channel', { channelMode: 'IP' }), ch(700, 'Radio 1', { Radio: true, channelType: 'Satellite Digital Radio' }), { channelName: 'no id' }];
}
var epg = function (params) {
  var list = [];
  params.channelId.forEach(function (id) {
    if (/_700_/.test(id)) return;
    var from = Date.UTC(2026, 11, 22, 12, 30, 0);
    list.push({ signalChannelId: id.split('_').slice(-3).join('_'), channelId: '', programName: 'News ' + id.split('_')[2], description: 'All of it',
      startTime: stamp(from), endTime: stamp(from + 3600000), localStartTime: stamp(from + offset) });
    list.push({ signalChannelId: id.split('_').slice(-3).join('_'), channelId: '', programName: 'Film', description: '',
      startTime: stamp(from + 3600000), endTime: stamp(from + 7200000), localStartTime: stamp(from + 3600000 + offset) });
  });
  return { returnValue: true, programList: list };
};
// The TV's clock, offset ahead of UTC.
function systemTime() {
  var d = new Date(clock + offset);
  return { returnValue: true, utc: Math.floor(clock / 1000), localtime: { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() } };
}
function luna(uri, params, cb) {
  calls.push({ uri: uri, params: params });
  setTimeout(function () {
    if (/getChannelList$/.test(uri)) return cb(channelList);
    if (/getSystemTime$/.test(uri)) return cb(systemTime());
    if (/getEventList$/.test(uri)) return cb(epg(params));
    if (/changeChannel$/.test(uri)) return cb({ returnValue: !refuseTune });
    if (/getVideoInfo$/.test(uri)) return cb(video);
    if (/getChannelState$/.test(uri)) return cb(channelState);
    if (/getCurrentChannel$/.test(uri)) return cb(current);
    cb({ returnValue: true });
  }, 2);
}
function asked(re) { return calls.filter(function (c) { return re.test(c.uri); }); }
function key(name) {
  var doc = tuner.added([]), found = null;
  Object.keys(doc.channels).forEach(function (k) { if (doc.channels[k].name === name) found = k; });
  return found;
}
function ctxFor(sel) {
  return {
    added: function (pl) { return pl === tuner.ID ? tuner.added(sel.sections) : pl === 'p0a1b2c3d' ? { channels: { x1: { name: 'One' }, x2: { name: 'Two' } }, groups: { s00000001: ['x1', 'x2'] }, missing: [] } : null; },
    hasPlaylist: function (pl) { return pl === tuner.ID ? tuner.active() : true; },
    isOff: function (pl) { return pl === tuner.ID && !tuner.active(); },
    selCurrent: function () { return true; }
  };
}

function removeTree(d) {
  fs.readdirSync(d).forEach(function (f) {
    f = path.join(d, f);
    if (fs.statSync(f).isDirectory()) removeTree(f); else fs.unlinkSync(f);
  });
  fs.rmdirSync(d);
}

var steps = [];
function test(name, fn) { steps.push({ name: name, fn: fn }); }

test('the TV\'s channels, without the hidden, data and internet ones', function (done) {
  channelList = { returnValue: true, channelList: fresh() };
  tuner.load(true);
  assert.equal(tuner.active(), false, 'none known yet');
  tuner.refresh(function (changed) {
    assert.equal(changed, true);
    assert.equal(changes, 1);
    var doc = tuner.added([{ id: 's00000009', kind: 'group', pl: tuner.ID }]);
    var names = doc.groups.s00000009.map(function (k) { return doc.channels[k].number + ' ' + doc.channels[k].name; });
    assert.deepEqual(names, ['101 BBC One', '102 BBC Two', '700 Radio 1']);
    assert.equal(doc.channels[doc.groups.s00000009[2]].radio, true);
    assert.equal(doc.channels[doc.groups.s00000009[0]].tuner, 'satellite');
    assert.equal(tuner.status().channels, 3);
    done();
  });
});

test('they are kept across a restart, and read again only when the copy is old', function (done) {
  tuner.load(true);
  assert.equal(tuner.active(), true);
  calls = [];
  tuner.freshen(function () {
    assert.equal(calls.length, 0, 'the copy is new');
    clock += 61 * 60000;
    tuner.freshen(function (changed) {
      assert.equal(asked(/getChannelList$/).length, 1);
      assert.equal(changed, false);
      assert.equal(changes, 1, 'nothing changed, so nothing is told');
      done();
    });
  });
});

test('a refused channel list is logged once, with the reason', function (done) {
  var said = [], log = console.log;
  console.log = function (m) { said.push(String(m)); };
  channelList = { returnValue: false, errorCode: -1, errorText: 'Denied' };
  tuner.refresh(function () {
    tuner.refresh(function () {
      channelList = { returnValue: true, channelList: fresh() };
      tuner.refresh(function () {
        console.log = log;
        assert.deepEqual(said, ['iptv: the TV did not give its channel list: Denied (-1)']);
        done();
      });
    });
  });
});

test('an empty or refused answer does not drop the channels', function (done) {
  channelList = { returnValue: true, channelList: [] };
  tuner.refresh(function () {
    assert.equal(tuner.status().channels, 3);
    channelList = { returnValue: false };
    tuner.refresh(function () {
      assert.equal(tuner.status().channels, 3);
      channelList = { returnValue: true, channelList: fresh() };
      done();
    });
  });
});

test('a screen of rows is read in one call, and kept', function (done) {
  var got = {}, left = 3;
  calls = [];
  ['BBC One', 'BBC Two', 'Radio 1'].forEach(function (n) {
    tuner.schedule(key(n), '20261222-2', function (list) {
      got[n] = list;
      if (--left) return;
      assert.equal(asked(/getEventList$/).length, 1);
      assert.equal(calls[0].params.channelId.length, 3, 'channelId is a list');
      assert.deepEqual(got['BBC One'][0], [Date.UTC(2026, 11, 22, 12, 30), Date.UTC(2026, 11, 22, 13, 30), 'News 101', 'All of it']);
      assert.equal(got['BBC Two'][0][2], 'News 102');
      assert.deepEqual(got['Radio 1'], []);
      tuner.schedule(key('BBC One'), '20261222-2', function (again) {
        assert.equal(again.length, 2);
        assert.equal(asked(/getEventList$/).length, 1, 'answered from what is kept');
        done();
      });
    });
  });
});

test('more rows than one call takes are read eight at a time, one call after another', function (done) {
  var many = [];
  for (var i = 0; i < 20; i++) many.push(ch(200 + i, 'C' + i));
  channelList = { returnValue: true, channelList: many };
  tuner.refresh(function () {
    var left = 20;
    calls = [];
    for (var i = 0; i < 20; i++) {
      tuner.schedule(key('C' + i), '20261222-2', function (list) {
        assert.equal(list.length, 2);
        if (--left) return;
        assert.deepEqual(asked(/getEventList$/).map(function (c) { return c.params.channelId.length; }), [8, 8, 4]);
        channelList = { returnValue: true, channelList: fresh() };
        tuner.refresh(function () { done(); });
      });
    }
  });
});

test('a TV whose clock is in another zone than the server is asked in its own time', function (done) {
  var here = -new Date(NOW).getTimezoneOffset() * 60000;
  offset = here + 2 * 3600000;
  calls = [];
  tuner.schedule(key('BBC One'), '20261222-1', function () {
    var c = asked(/getEventList$/);
    assert.equal(c.length, 2, 'asked once more, two hours on');
    function at(v) { var p = v.split(','); return Date.UTC(+p[0], p[1] - 1, +p[2], +p[3]); }
    assert.equal(at(c[1].params.localStartTime) - at(c[0].params.localStartTime), 2 * 3600000);
    offset = here;
    tuner.schedule(key('BBC One'), '20261222-3', function () { done(); });
  });
});

// What a TV with this offset gives for a programme at 12:30 UTC, its startTime in local time or in UTC.
function zoneCase(hours, inLocal, day, done) {
  var was = epg, here = offset, airs = Date.UTC(2026, 11, day, 12, 30);
  offset = hours * 3600000;
  // An hour on, so that the TV's offset is read again.
  clock += 2 * 3600000;
  calls = [];
  epg = function (params) {
    return { returnValue: true, programList: params.channelId.map(function (id) {
      return { signalChannelId: id.split('_').slice(-3).join('_'), programName: 'News', description: '', localStartTime: stamp(airs + offset),
        startTime: stamp(airs + (inLocal ? offset : 0)), endTime: stamp(airs + 3600000 + (inLocal ? offset : 0)) };
    }) };
  };
  tuner.schedule(key('BBC One'), '202612' + day + '-2', function (list) {
    var c = asked(/getEventList$/), last = c[c.length - 1].params.localStartTime;
    epg = was;
    offset = here;
    assert.deepEqual(list.map(function (p) { return [p[0], p[1]]; }), [[airs, airs + 3600000]], hours + ' hours, ' + (inLocal ? 'local' : 'UTC'));
    assert.equal(last, stamp(Date.UTC(2026, 11, day, 12) + hours * 3600000), 'asked in the TV\'s own time');
    done();
  });
}
test('programmes at the right time where startTime is the TV\'s local time, as in Japan', function (done) {
  var before = clock;
  zoneCase(9, true, 24, function () {
    // West of UTC, a TV on UTC, and startTime in UTC again.
    zoneCase(-3, true, 25, function () {
      zoneCase(0, false, 26, function () {
        zoneCase(9, false, 27, function () {
          // The zone of the TV the other tests are of, learnt again.
          clock = before;
          tuner.schedule(key('BBC One'), '20261223-0', function () { done(); });
        });
      });
    });
  });
});

test('a bad block, an unknown channel and a refused read give nothing', function (done) {
  tuner.schedule(key('BBC One'), '20261222', function (a) {
    assert.equal(a, null);
    tuner.schedule('tnone', '20261222-2', function (b) {
      assert.equal(b, null);
      var was = epg;
      epg = function () { return { returnValue: false }; };
      tuner.schedule(key('BBC One'), '20261223-2', function (c) {
        epg = was;
        assert.equal(c, null);
        done();
      });
    });
  });
});

test('now and next for Home\'s row, read again only when due', function (done) {
  var k = key('BBC One'), told = 0;
  tuner.nowNext([k], function (map) {
    told++;
    assert.equal(map[k][0][2], 'Film');
    assert.equal(map[k].length, 1, 'one that has ended is left out');
    calls = [];
    tuner.nowNext([k], function () { told++; });
    assert.equal(calls.length, 0);
    assert.equal(told, 1);
    done();
  });
});

test('now and next for the dashboard\'s cards: the channels asked for, each read once', function (done) {
  var one = key('BBC One'), two = key('BBC Two'), radio = key('Radio 1'), was = clock;
  calls = [];
  tuner.nowNextOf([one, one, 'tnone', radio], function (map) {
    assert.deepEqual(Object.keys(map), [one], 'nothing for one without listings, or not known');
    assert.equal(map[one][0][2], 'Film');
    assert.deepEqual(calls.map(function (c) { return c.params.channelId.length; }), [2]);
    calls = [];
    tuner.nowNextOf([one, two, radio], function (both) {
      assert.equal(Object.keys(both).length, 2);
      assert.deepEqual(calls.map(function (c) { return c.params.channelId; }), [['7_141_102_102_2050_7002_2']], 'only the one not read yet');
      clock += 31 * 60000;
      calls = [];
      tuner.nowNextOf([one], function () {
        assert.equal(calls.length, 1, 'read again after a while');
        clock = was;
        done();
      });
    });
  });
});

test('OK opens the channel in LG\'s Live TV', function (done) {
  calls = [];
  tuner.open(key('BBC One'), function (r) {
    assert.equal(r.ok, true);
    assert.equal(calls[0].params.channelId, '7_141_101_101_2050_7001_2');
    tuner.open('tnone', function (bad) { assert.equal(bad.ok, false); done(); });
  });
});

test('a channel for the page\'s own player: its address, or the stream it has open moved to it', function (done) {
  var media = '00000248-6bbd-4159-d09e-fec47d07bbc1', k = key('BBC One');
  calls = [];
  tuner.tune(k, '', function (r) {
    assert.deepEqual(r, { ok: true, url: 'tv://7_141_101_101_2050_7001_2' });
    tuner.tune(k, 'no such; id', function (odd) {
      assert.equal(odd.tuned, undefined);
      assert.equal(calls.length, 0, 'nothing asked of the TV with no stream of its own');
      tuner.tune(k, media, function (moved) {
        assert.deepEqual(moved, { ok: true, tuned: true });
        assert.deepEqual(calls[0].params, { broadcastId: media, channelId: '7_141_101_101_2050_7001_2' });
        refuseTune = true;
        tuner.tune(k, media, function (again) {
          refuseTune = false;
          assert.deepEqual(again, { ok: true, url: 'tv://7_141_101_101_2050_7001_2' }, 'refused: opened afresh');
          done();
        });
      });
    });
  });
});

test('whether it shows a picture', function (done) {
  var media = 'a4Dc9988e157aFcE0e9BB9f7fBE35e5';
  video = { returnValue: true, videoInfo: { video: { width: 0, height: 0 } } };
  channelState = { returnValue: true, channelState: { channelScreensaverType: 'AUDIO_ONLY' } };
  tuner.picture(media, function (radio) {
    assert.deepEqual(radio, { picture: false, audioOnly: true }, 'sound alone is radio');
    channelState = { returnValue: true, channelState: { channelScreensaverType: 'VIDEO' } };
    tuner.picture(media, function (none) {
      assert.deepEqual(none, { picture: false, audioOnly: false });
      channelState = { returnValue: false };
      tuner.picture(media, function (noState) {
        assert.deepEqual(noState, { picture: false, audioOnly: false }, 'a TV that does not say is not radio');
        video.videoInfo.video = { width: 1920, height: 1080 };
        tuner.picture(media, function (some) {
          assert.deepEqual(some, { picture: true, width: 1920, height: 1080 });
          current = { returnValue: true, isLocked: true };
          tuner.picture(media, function (locked) {
            current = { returnValue: true };
            assert.deepEqual(locked, { picture: false, locked: true }, 'one locked on the TV is LG\'s to ask the PIN of');
            video = { returnValue: false };
            tuner.picture(media, function (unknown) {
              assert.equal(unknown.picture, null, 'a TV that does not say');
              done();
            });
          });
        });
      });
    });
  });
});

test('one locked on the TV, or sent over the internet, is LG\'s Live TV\'s alone', function (done) {
  var was = channelList;
  channelList = { returnValue: true, channelList: [ch(101, 'Net', { rfIpChannel: true, channelMode: 'Terrestrial' }), ch(102, 'Locked', { locked: true }), ch(103, 'Plain')] };
  tuner.refresh(function () {
    var sel = lineup.normalise({ version: 2, sections: [] });
    lineup.addSection(sel, tuner.ID, tuner.GROUP);
    var lu = lineup.compute(sel, ctxFor(sel));
    assert.deepEqual(lu.channels.map(function (c) { return [c.tuner, !!c.lg]; }), [['tv', true], ['satellite', true], ['satellite', false]]);
    assert.equal(lu.sections[0].tuner, 'satellite', 'the tab is named by the channels with a source');
    assert.equal(tuner.status().here, 1);
    assert.deepEqual(tuner.status().sources, ['satellite']);
    tuner.tune(key('Locked'), '', function (r) {
      assert.deepEqual(r, { ok: false, error: 'lg' });
      channelList = was;
      tuner.refresh(function () { done(); });
    });
  });
});

test('the choice of player is kept, and a channel with the PIN lock needs the PIN in either', function (done) {
  var iptv = require('../server/lib/iptv'), state = path.join(dir, 'state');
  fs.mkdirSync(state);
  fs.mkdirSync(path.join(state, 'iptv'));
  iptv.init({ stateDir: state, clients: function () { return []; }, version: 'test', catchupMs: 600000, luna: luna,
    nowMs: function () { return NOW; }, tunerSupported: function () { return true; } });
  iptv.setTuner({ on: true }, function () {
    var plain = iptv.lineup().channels.filter(function (c) { return c.name === 'BBC One'; })[0], k = plain.key;
    assert.equal(iptv.rowStatus().tunerHere, false);
    assert.equal(iptv.tunerPlaysHere(k), false, 'LG\'s Live TV to begin with');
    iptv.setTuner({ playsHere: true }, function (r) {
      assert.equal(r.tuner.playsHere, true);
      assert.equal(iptv.rowStatus().tunerHere, true);
      assert.equal(iptv.tunerPlaysHere(k), true);
      assert.equal(iptv.tunerPlaysHere('tnone'), false);
      iptv.tuneHere({ key: k }, function (t) {
        assert.equal(t.url, 'tv://' + '7_141_101_101_2050_7001_2');
        assert.deepEqual(iptv.lastTv(), { id: null, at: 0 }, 'none watched yet');
        assert.equal(iptv.watchedTv('p1:x1'), false, 'not one of the TV\'s own');
        assert.equal(iptv.watchedTv(plain.id), true);
        assert.equal(iptv.lastTv().id, '7_141_101_101_2050_7001_2');
        assert.ok(iptv.lastTv().at > 0);
        assert.equal(JSON.parse(fs.readFileSync(path.join(state, 'iptv', 'last-tv.json'), 'utf8')).id, plain.id, 'kept over a restart');
        var set = iptv.pinAction({ action: 'set', pin: '1234' }, false);
        assert.ok(set.token, 'a PIN was set: ' + JSON.stringify(set));
        iptv.setLineup({ action: 'lock', id: plain.id, on: true, token: set.token }, function (lock) { assert.ok(lock.ok, JSON.stringify(lock)); });
        assert.equal(iptv.tunerLocked(plain.id), true);
        iptv.tuneHere({ key: k }, function (no) {
          assert.deepEqual(no, { ok: false, error: 'pin' });
          iptv.tuneHere({ key: k, token: set.token }, function (yes) {
            assert.equal(yes.ok, true);
            iptv.setTuner({ playsHere: false }, function () {
              assert.equal(iptv.tunerPlaysHere(k), false);
              iptv.currentProgramme(tuner.ID, k, function (p) {
                assert.strictEqual(p.title, 'News 101');
                assert.strictEqual(p.desc, 'All of it', 'the live banner can read the tuner guide description');
                iptv.stop();
                tuner.init(own);
                done();
              });
            });
          });
        });
      });
    });
  });
});

test('a webOS 3 TV\'s logos are taken from its own folder', function (done) {
  var list = fresh();
  list[0].imgUrl = '/tmp/fepg_dir/logo/4165_4165_9018_major_logo_img_h280x157.png';
  channelList = { returnValue: true, channelList: list };
  tuner.refresh(function () {
    assert.equal(tuner.channel(key('BBC One')).logo, list[0].imgUrl);
    done();
  });
});

test('logos only from where the TV keeps them', function (done) {
  var list = fresh();
  list[0].imgUrl = '/etc/passwd';
  list[1].imgUrl = '/tmp/gibbips/logo/../../../etc/passwd';
  channelList = { returnValue: true, channelList: list };
  tuner.refresh(function () {
    assert.equal(tuner.logoPath(key('BBC One')), null);
    assert.equal(tuner.logoPath(key('BBC Two')), null);
    done();
  });
});

test('a logo found for a channel the TV has none for is told apart from the TV\'s own', function (done) {
  var list = fresh();
  list[0].imgUrl = '/mnt/lg/cmn_data/channel_logo/one.png';
  channelList = { returnValue: true, channelList: list };
  tuner.init({ file: file, luna: luna, logoFor: function (name) { return name === 'BBC One' || name === 'BBC Two' || name === 'Radio 1' ? '/found/' + name : null; } });
  tuner.refresh(function () {
    var ids = tuner.added([]).channels, one = key('BBC One'), two = key('BBC Two');
    assert.equal(ids[one].logo, one, 'the TV\'s own first');
    assert.equal(ids[two].logo, 'f' + two);
    assert.equal(ids[key('Radio 1')].logo, '', 'no radio station\'s');
    assert.equal(tuner.logoPath('f' + two), '/found/BBC Two');
    assert.deepEqual([tuner.isFound(one), tuner.isFound('f' + two)], [false, true]);
    assert.deepEqual(tuner.withoutLogo(), ['BBC Two']);
    tuner.init({ file: file, luna: luna, logoFor: function () { return null; } });
    channelList = { returnValue: true, channelList: fresh() };
    tuner.refresh(function () { done(); });
  });
});

test('in the lineup: the TV\'s own numbers, taking none from the playlists', function (done) {
  var sel = lineup.normalise({ version: 2, sections: [] });
  lineup.addSection(sel, tuner.ID, tuner.GROUP);
  sel.sections.push({ id: 's00000001', kind: 'group', pl: 'p0a1b2c3d', group: 'A', name: '', from: 0, except: [] });
  sel.favourites = [{ pl: tuner.ID, key: key('BBC Two') }];
  var lu = lineup.compute(sel, ctxFor(sel));
  assert.deepEqual(lu.channels.map(function (c) { return String(c.number); }), ['101', '102', '700', '1', '2']);
  assert.equal(lu.channels[0].tuner, 'satellite');
  assert.equal(lu.channels[3].tuner, undefined);
  assert.deepEqual([lu.sections[0].start, lu.sections[0].end, lu.sections[0].tuner], [101, 700, 'satellite']);
  assert.deepEqual([lu.sections[1].start, lu.sections[1].end], [1, 2]);
  assert.equal(lu.favourites.length, 1);
  var own = lineup.normalise({ version: 2, sections: [{ id: 's00000002', kind: 'pick', channels: [{ pl: tuner.ID, key: key('BBC Two') }, { pl: tuner.ID, key: key('BBC One') }] }] });
  var picked = lineup.compute(own, ctxFor(own)).sections[0];
  assert.deepEqual([picked.start, picked.end, picked.count, picked.tuner], [101, 102, 2, undefined], 'picked out into a section of the owner\'s');

  // Off: its section, its favourites and its memory go, and the selection keeps its place.
  tuner.setOn(false);
  lu = lineup.compute(sel, ctxFor(sel));
  assert.deepEqual(lu.channels.map(function (c) { return c.name; }), ['One', 'Two']);
  assert.equal(lu.sections.length, 1);
  assert.equal(lu.favourites.length, 0);
  assert.equal(sel.sections.length, 2);
  assert.equal(tuner.status().channels, 0);
  tuner.setOn(true);
  assert.equal(lineup.compute(sel, ctxFor(sel)).favourites.length, 1, 'and back as it was');
  done();
});

test('an aerial and a dish have a section each, as the owner left them', function (done) {
  var was = channelList;
  var air = { channelMode: 'Terrestrial', channelType: 'Terrestrial Digital TV' };
  channelList = { returnValue: true, channelList: [ch(1, 'Air One', air), ch(2, 'Air Two', air), ch(3, 'Air Net', { channelMode: 'Terrestrial', rfIpChannel: true }),
    ch(101, 'Sky One'), ch(102, 'Sky Two'), ch(700, 'Sky Radio', { Radio: true })] };
  tuner.refresh(function () {
    function names(sel) {
      var lu = lineup.compute(sel, { added: function () { return tuner.added(sel.sections, sel.tunerSplit); },
        hasPlaylist: function () { return true; }, isOff: function () { return false; }, selCurrent: function () { return true; } });
      return lu.sections.map(function (s) {
        return s.tuner + ': ' + lu.channels.filter(function (c) { return c.sid === s.id; }).map(function (c) { return c.name; }).join(', ');
      });
    }
    var both = ['aerial: Air One, Air Two, Air Net', 'satellite: Sky One, Sky Two, Sky Radio'];
    assert.deepEqual(tuner.status().sources, ['aerial', 'satellite']);
    var sel = lineup.normalise({ version: 2, sections: [] });
    assert.equal(tuner.place(sel, lineup.addSection), true);
    assert.deepEqual(names(sel), both);
    assert.equal(tuner.place(sel, lineup.addSection), false, 'once');
    sel = lineup.normalise(JSON.parse(JSON.stringify(sel)));
    assert.equal(tuner.place(sel, lineup.addSection), false, 'and after a restart');

    // One section from an earlier version, with a channel of each taken out, an order, and a section after it.
    var old = lineup.normalise({ version: 2, tunerPlaced: true, sections: [
      { id: 's0000000a', kind: 'group', pl: tuner.ID, group: 'tuner', except: [key('Air One'), key('Sky One')], order: [key('Sky Radio'), key('Air Net')] },
      { id: 's0000000b', kind: 'pick', name: 'Mine', channels: [{ pl: tuner.ID, key: key('Sky One') }] }] });
    assert.equal(tuner.place(old, lineup.addSection), true);
    assert.deepEqual(names(old), ['aerial: Air Net, Air Two', 'satellite: Sky Radio, Sky Two', 'undefined: Sky One']);

    // Taken out, a source stays out, whichever it is, until the switch is turned on again.
    var gone = sel.sections.pop();
    assert.equal(tuner.place(sel, lineup.addSection), false);
    assert.deepEqual(names(sel), both.slice(0, 1));
    assert.equal(tuner.place(sel, lineup.addSection, true), true);
    assert.deepEqual(names(sel), both);
    assert.notEqual(sel.sections[1].id, gone.id);
    sel.sections.shift();
    assert.equal(tuner.place(sel, lineup.addSection), false);
    assert.deepEqual(names(sel), both.slice(1));

    // Named by the owner, it is theirs.
    var named = lineup.normalise({ version: 2, tunerPlaced: true, sections: [{ id: 's0000000a', kind: 'group', pl: tuner.ID, group: 'tuner', name: 'Home' }] });
    assert.equal(tuner.place(named, lineup.addSection), false);
    assert.deepEqual(names(named), ['aerial: Air One, Air Two, Air Net, Sky One, Sky Two, Sky Radio']);

    assert.equal(tuner.keyFor(ch(101, 'x').channelId), key('Sky One'), 'by LG\'s id');
    assert.equal(tuner.keyFor('9_9'), null);
    assert.equal(tuner.keyFor(null), null);
    // A scan without the aerial, and one with it again.
    sel = lineup.normalise({ version: 2, sections: [] });
    tuner.place(sel, lineup.addSection);
    var all = channelList;
    channelList = { returnValue: true, channelList: all.channelList.slice(3) };
    tuner.refresh(function () {
      assert.equal(tuner.place(sel, lineup.addSection), false);
      assert.deepEqual(names(sel), both.slice(1));
      channelList = all;
      tuner.refresh(function () {
        assert.equal(tuner.place(sel, lineup.addSection), false);
        assert.deepEqual(names(sel), both);
        channelList = was;
        tuner.refresh(function () { done(); });
      });
    });
  });
});

/*
 * A retune: ids as an OLED55B7V-Z (webOS 3.9.3) gives them, the number and the
 * multiplex in front and the broadcaster's own three numbers at the end.
 */
function dvbt(mux, num, name, sid, more) {
  return ch(num, name, { channelId: ['1', mux, num, num, '4165_9018', sid].join('_'), channelMode: 'Terrestrial', Radio: !!(more && more.Radio) });
}
function retuned(from, to, sel, then) {
  channelList = { returnValue: true, channelList: from };
  tuner.refresh(function () {
    var id = {};
    from.forEach(function (c) { id[c.channelName + c.channelNumber] = tuner.keyFor(c.channelId); });
    moved = {};
    choices = sel(id);
    var left = to.slice();
    (function step() {
      if (!left.length) { choices = null; return then(id, moved); }
      channelList = { returnValue: true, channelList: left.shift() };
      tuner.refresh(step);
    })();
  });
}

test('a channel a retune moved is followed by its name, once', function (done) {
  var before = [dvbt(43, 1, 'BBC ONE', 4164), dvbt(43, 2, 'BBC TWO', 4228), dvbt(50, 70, 'Talk', 9000), dvbt(50, 700, 'Talk', 9001, { Radio: true })];
  var after = [dvbt(43, 1, 'BBC ONE', 4164), dvbt(47, 2, 'BBC Two', 5228), dvbt(51, 71, 'Talk', 9002), dvbt(51, 701, 'Talk', 9003, { Radio: true })];
  retuned(before, [after], function () { return {}; }, function (id, moves) {
    var want = {};
    want[id['BBC TWO2']] = tuner.keyFor(after[1].channelId);
    want[id.Talk70] = tuner.keyFor(after[2].channelId);
    want[id.Talk700] = tuner.keyFor(after[3].channelId);
    assert.deepEqual(moves, want, 'TV and radio of one name apart, and one that stayed left alone');
    done();
  });
});

test('of several with one name, only the one with the same service number', function (done) {
  var before = [dvbt(43, 3, 'ITV1', 8261), dvbt(29, 800, 'ITV1', 8325)];
  retuned(before, [[dvbt(44, 3, 'ITV1', 8325), dvbt(30, 801, 'ITV1', 8261)]], function () { return {}; }, function (id, moves) {
    assert.equal(moves[id.ITV13], tuner.keyFor('1_30_801_801_4165_9018_8261'));
    assert.equal(moves[id.ITV1800], tuner.keyFor('1_44_3_3_4165_9018_8325'));
    retuned([before[0]], [[dvbt(44, 3, 'ITV1', 1), dvbt(30, 801, 'ITV1', 2)]], function () { return {}; }, function (id2, none) {
      assert.deepEqual(none, {}, 'either could be it, so neither is taken');
      done();
    });
  });
});

test('one the owner chose is waited for over a half-finished scan and a restart', function (done) {
  var before = [dvbt(43, 1, 'BBC ONE', 4164), dvbt(43, 2, 'BBC TWO', 4228), dvbt(43, 4, 'Film4', 27)];
  retuned(before, [[dvbt(43, 1, 'BBC ONE', 4164)]], function (id) {
    var u = {};
    u[id['BBC TWO2']] = true;
    return u;
  }, function (id, moves) {
    assert.deepEqual(moves, {});
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).lost.map(function (c) { return c.name; }), ['BBC TWO'], 'only what the owner chose is kept');
    tuner.load(true);
    channelList = { returnValue: true, channelList: [dvbt(43, 1, 'BBC ONE', 4164), dvbt(47, 2, 'BBC TWO', 4228), dvbt(47, 4, 'Film4', 27)] };
    tuner.refresh(function () {
      var want = {};
      want[id['BBC TWO2']] = tuner.keyFor('1_47_2_2_4165_9018_4228');
      assert.deepEqual(moved, want);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).lost, []);
      channelList = { returnValue: true, channelList: fresh() };
      tuner.refresh(function () { done(); });
    });
  });
});

test('a TV it is not known on is never asked', function (done) {
  supported = false;
  calls = [];
  assert.equal(tuner.active(), false);
  tuner.freshen(function () {
    tuner.refresh(function () {
      assert.equal(calls.length, 0);
      assert.equal(tuner.status().supported, false);
      done();
    });
  });
});

var own = { file: file, luna: luna, nowMs: function () { return clock; }, supported: function () { return supported; }, onChange: function () { changes++; },
  used: function () { return choices || {}; }, onMoved: function (m) { moved = m; } };
tuner.init(own);

var late = setTimeout(function () { console.error('timed out'); process.exit(1); }, 15000);
(function next() {
  var s = steps.shift();
  if (!s) {
    clearTimeout(late);
    removeTree(dir);
    console.log('ALL test-iptv-tuner.js assertions passed!');
    return;
  }
  s.fn(function () { console.log('  ✓ ' + s.name); setTimeout(next, 0); });
})();
