/* Glasshouse Home's search with Jellyfin servers saved: their films and
 * series join LG's titles on Litefin or AIOStreams, a title on both as one, and
 * open in the app at the server's own id. The keys are kept on the TV and never
 * shown.
 * Strict ES5: also runs on node 0.10. */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var search = require('../server/lib/home-search');
var jellyfin = require('../server/lib/home-search-jellyfin');
var answer = require('./fixtures/search-g3-dune.json');

var KEY = '0123456789abcdef0123456789abcdef';
var SERVER = 'http://192.168.1.20:8096';
var OTHER = 'http://192.168.1.30:8096';
var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'home-jellyfin-')) : path.join(os.tmpdir(), 'home-jellyfin-' + process.pid);
if (!fs.existsSync(dir)) fs.mkdirSync(dir);
var calls, requests, server;

// Two of the server's titles: one LG lists too, one only the server has.
var ITEMS = { Items: [
  { Name: 'Dune', Id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', Type: 'Movie', ProductionYear: 2021, RunTimeTicks: 93540000000,
    Genres: ['Science Fiction', 'Adventure'], OfficialRating: 'PG-13', ImageTags: { Primary: 'tag1' } },
  { Name: 'Dune Home Videos', Id: 'ffeeddccbbaa00998877665544332211', Type: 'Series', ProductionYear: 2019 },
  { Name: 'A folder', Id: '00000000000000000000000000000000', Type: 'Folder' }
] };

function request(url, headers, ms, cb) {
  requests.push({ url: url, headers: headers });
  var other = url.indexOf(OTHER) === 0;
  var reply = /\/System\/Info$/.test(url) ? (other ? server.otherInfo : server.info)
    : /\/Items\?/.test(url) ? (other ? server.otherItems : server.items) : null;
  if (server.certificate) return process.nextTick(function () { cb(null, 'certificate'); });
  // A server asleep: it answers only long after LG has.
  if (server.slowMs && /\/Items\?/.test(url)) return setTimeout(function () { cb(reply); }, server.slowMs);
  process.nextTick(function () { cb(reply); });
}

function FakeSubscription(uri, payload, appId, handlers) {
  this.start = function () {
    calls.push({ uri: uri });
    process.nextTick(function () {
      if (calls.lgFails) return handlers.message({ returnValue: false, errorText: 'no network' });
      handlers.message(answer);
      handlers.message({ subscribed: true, event: 'sessionEnd' });
    });
  };
  this.stop = function () {};
}

function luna(uri, payload, cb) {
  if (uri === 'com.webos.service.sdx/getHttpHeaderForServiceRequest') {
    return process.nextTick(function () { cb({ returnValue: true, HOST: 'GB.nextlgsdp.com' }); });
  }
  calls.push({ uri: uri, payload: payload });
  process.nextTick(function () { cb({ returnValue: true }); });
}

function setUp(installed, blockedBy) {
  calls = [];
  requests = [];
  server = { info: { ServerName: 'Living room' }, items: ITEMS, otherInfo: { ServerName: 'Office' },
    otherItems: { Items: [{ Name: 'Dune Office Cut', Id: '11111111111111111111111111111111', Type: 'Movie' }] } };
  search.init({
    blockedBy: blockedBy,
    luna: luna,
    Subscription: FakeSubscription,
    apps: function (cb) { cb(installed.map(function (id) { return { id: id, title: id }; })); },
    opened: function (id) { calls.opened = id; },
    jellyfin: { stateDir: dir, request: request },
    jellyfinGraceMs: 50
  });
}

function saved(cb) {
  // Each test starts with no server saved.
  try { fs.unlinkSync(path.join(dir, 'home-jellyfin.json')); } catch (e) {}
  jellyfin.save({ url: SERVER + '/', key: KEY }, function (r) {
    assert.ok(r.ok, JSON.stringify(r));
    requests = [];
    cb(r);
  });
}

var tests = [
  function searchesOnlyTheServerWhereLgIsBlocked(done) {
    setUp(['amazon', 'org.litefin.app'], function () { return 'level'; });
    saved(function () {
      // LG's host is read when search starts.
      setImmediate(function () {
        assert.ok(search.blocked());
        assert.equal(search.unavailable(), null);
        search.find('Dune', function (r) {
          assert.ok(r.ok, JSON.stringify(r));
          assert.ok(r.results.length);
          r.results.forEach(function (t) { assert.deepEqual(t.apps.map(function (a) { return a.id; }), ['org.litefin.app']); });
          assert.equal(calls.length, 0, 'nothing went to LG');
          search.open({ id: r.results[0].id, app: 'org.litefin.app' }, function (opened) {
            assert.ok(opened.ok, JSON.stringify(opened));
            assert.deepEqual(calls.map(function (c) { return c.uri; }), ['com.webos.applicationManager/launch']);
            jellyfin.save({ remove: SERVER }, function () {
              assert.ok(search.unavailable(), 'with no server the block stands');
              done();
            });
          });
        });
      });
    });
  },

  function asksNoServerUntilOneIsSet(done) {
    setUp(['amazon', 'org.litefin.app']);
    search.find('Dune', function (r) {
      assert.ok(r.ok);
      assert.equal(requests.length, 0);
      r.results.forEach(function (t) { t.apps.forEach(function (a) { assert.notEqual(a.id, 'org.litefin.app'); }); });
      done();
    });
  },

  function savesOnlyWhatTheServerAccepts(done) {
    setUp([]);
    jellyfin.save({ url: 'ftp://nas', key: KEY }, function (bad) {
      assert.ok(!bad.ok);
      jellyfin.save({ url: SERVER, key: 'not"a-key' }, function (badKey) {
        assert.ok(!badKey.ok);
        server.info = null;
        jellyfin.save({ url: SERVER, key: KEY }, function (silent) {
          assert.ok(!silent.ok, 'a server that does not answer is not kept');
          assert.deepEqual(jellyfin.settings().servers, []);
          server.info = { ServerName: 'Living room' };
          saved(function (r) {
            assert.deepEqual(r.added, { url: SERVER, name: 'Living room' }, 'kept without its trailing slash');
            assert.ok(JSON.stringify(r).indexOf(KEY) === -1, 'the key is never sent back');
            assert.deepEqual(jellyfin.settings().servers, [{ url: SERVER, name: 'Living room' }]);
            done();
          });
        });
      });
    });
  },

  function savesALongKeyFromACompatibleServer(done) {
    setUp([]);
    var longKey = new Array(33).join('eyJ_a-b.c+/=~:$x');
    saved(function () {
      jellyfin.save({ url: OTHER, key: longKey }, function (r) {
        assert.ok(r.ok, JSON.stringify(r));
        assert.ok(requests[0].headers.Authorization.indexOf('Token="' + longKey + '"') !== -1, 'the whole key is sent');
        setUp([]);
        assert.deepEqual(jellyfin.settings().servers.map(function (x) { return x.url; }), [SERVER, OTHER], 'kept after a restart');
        ['a\'b', 'a\\b', 'a\u00e9b', new Array(2050).join('a')].forEach(function (bad) {
          jellyfin.save({ url: OTHER, key: bad }, function (refused) { assert.ok(!refused.ok, bad.slice(0, 10)); });
        });
        assert.equal(requests.length, 0, 'a refused key is never sent');
        done();
      });
    });
  },

  function listsSeveralServersAndRemovesOne(done) {
    setUp([]);
    saved(function () {
      jellyfin.save({ url: OTHER, key: KEY.split('').reverse().join('') }, function (r) {
        assert.ok(r.ok);
        assert.deepEqual(r.servers.map(function (x) { return x.name; }), ['Living room', 'Office']);
        // The same address again, with no key, keeps its key and its place.
        jellyfin.save({ url: SERVER, key: '' }, function (again) {
          assert.ok(again.ok);
          assert.ok(requests[requests.length - 1].headers.Authorization.indexOf('Token="' + KEY + '"') !== -1, 'the kept key is used');
          assert.deepEqual(again.servers.map(function (x) { return x.url; }), [SERVER, OTHER]);
          jellyfin.save({ remove: SERVER }, function (removed) {
            assert.ok(removed.ok);
            assert.deepEqual(removed.servers.map(function (x) { return x.url; }), [OTHER]);
            jellyfin.save({ remove: SERVER }, function (gone) {
              assert.ok(!gone.ok);
              jellyfin.save({ remove: OTHER }, function () {
                assert.ok(!fs.existsSync(path.join(dir, 'home-jellyfin.json')), 'the file goes with the last server');
                done();
              });
            });
          });
        });
      });
    });
  },

  function keepsAtMostFiveServers(done) {
    setUp([]);
    saved(function () {
      (function add(n) {
        jellyfin.save({ url: 'http://192.168.1.' + (40 + n) + ':8096', key: KEY }, function (r) {
          if (n < 4) { assert.ok(r.ok); return add(n + 1); }
          assert.ok(!r.ok, 'a sixth server is refused');
          assert.equal(jellyfin.settings().servers.length, 5);
          done();
        });
      })(0);
    });
  },

  function joinsTheServersTitlesToLgsOnLitefin(done) {
    setUp(['amazon', 'com.apple.appletv', 'org.litefin.app']);
    saved(function () {
      search.find('Dune', function (r) {
        assert.ok(r.ok);
        assert.equal(requests.length, 1);
        assert.ok(requests[0].url.indexOf(SERVER + '/Items?searchTerm=Dune&IncludeItemTypes=Movie,Series') === 0);
        var dune = r.results[0];
        assert.equal(dune.title + ' ' + dune.year, 'Dune 2021');
        assert.deepEqual(dune.apps.map(function (a) { return a.id; }), ['amazon', 'com.apple.appletv', 'org.litefin.app']);
        var own = r.results.filter(function (t) { return t.title === 'Dune Home Videos'; })[0];
        assert.ok(own, 'a title only the server has');
        assert.equal(own.kind, 'series');
        assert.deepEqual(own.apps.map(function (a) { return a.id; }), ['org.litefin.app']);
        assert.equal(own.poster, '');
        assert.ok(!r.results.some(function (t) { return t.title === 'A folder'; }));
        search.open({ id: dune.id, app: 'org.litefin.app' }, function (o) {
          assert.ok(o.ok);
          var launch = calls[calls.length - 1];
          assert.deepEqual(launch.payload, { id: 'org.litefin.app', params: { itemId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', title: 'Dune' } });
          assert.equal(calls.opened, 'org.litefin.app');
          assert.ok(!calls.some(function (c) { return c.uri === 'com.webos.service.sdx/send'; }), 'nothing asked of LG to open it');
          done();
        });
      });
    });
  },

  function asksEveryServerAndKeepsTheirOrder(done) {
    setUp(['org.litefin.app']);
    saved(function () {
      jellyfin.save({ url: OTHER, key: KEY }, function () {
        requests = [];
        calls.lgFails = true;
        search.find('Dune', function (r) {
          assert.equal(requests.length, 2);
          assert.deepEqual(r.results.map(function (t) { return t.title; }), ['Dune', 'Dune Home Videos', 'Dune Office Cut']);
          done();
        });
      });
    });
  },

  function opensAiostreamsWithALinkToTheItemsOwnServer(done) {
    setUp(['io.github.viren070.aiostreams']);
    saved(function () {
      jellyfin.save({ url: OTHER, key: KEY }, function () {
        calls.lgFails = true;
        search.find('Dune', function (r) {
          var office = r.results.filter(function (t) { return t.title === 'Dune Office Cut'; })[0];
          search.open({ id: office.id, app: 'io.github.viren070.aiostreams' }, function (o) {
            assert.ok(o.ok);
            var payload = calls[calls.length - 1].payload;
            assert.deepEqual(payload, { id: 'io.github.viren070.aiostreams',
              params: { link: 'aiostreams://item/11111111111111111111111111111111?server=' + encodeURIComponent(OTHER) } });
            assert.equal(JSON.stringify(payload).indexOf(KEY), -1);
            done();
          });
        });
      });
    });
  },

  function keepsTheAddressesPasswordOutOfTheAiostreamsLink(done) {
    setUp(['io.github.viren070.aiostreams']);
    saved(function () {
      jellyfin.save({ remove: SERVER }, function () {
        jellyfin.save({ url: SERVER.replace('//', '//user:pass@'), key: KEY }, function () {
          calls.lgFails = true;
          search.find('Dune', function (r) {
            search.open({ id: r.results[0].id, app: 'io.github.viren070.aiostreams' }, function (o) {
              assert.ok(o.ok);
              var payload = decodeURIComponent(JSON.stringify(calls[calls.length - 1].payload));
              assert.equal(payload.indexOf('user:'), -1);
              assert.equal(payload.indexOf('pass'), -1);
              assert.ok(payload.indexOf('?server=' + SERVER) !== -1);
              done();
            });
          });
        });
      });
    });
  },

  function offersTheServersTitlesWhenLgDoesNotAnswer(done) {
    setUp(['amazon', 'org.litefin.app']);
    saved(function () {
      calls.lgFails = true;
      search.find('Dune', function (r) {
        assert.ok(r.ok);
        assert.deepEqual(r.results.map(function (t) { return t.title; }), ['Dune', 'Dune Home Videos']);
        var dune = r.results[0];
        assert.equal(dune.minutes, 156);
        assert.equal(dune.genre, 'Science Fiction, Adventure');
        assert.equal(dune.poster, SERVER + '/Items/a1b2c3d4e5f60718293a4b5c6d7e8f90/Images/Primary?maxHeight=360&tag=tag1');
        done();
      });
    });
  },

  function doesNotHoldLgsTitlesForASleepingServer(done) {
    setUp(['amazon', 'org.litefin.app']);
    saved(function () {
      server.slowMs = 400;
      var started = Date.now();
      search.find('Dune', function (r) {
        var took = Date.now() - started;
        assert.ok(r.ok);
        assert.ok(took < 300, 'LG\'s titles waited ' + took + ' ms');
        assert.ok(r.results.length > 0, 'LG\'s titles are shown');
        assert.ok(!r.results.some(function (t) { return t.title === 'Dune Home Videos'; }), 'the late server is left out');
        // Its answer, when it comes, changes nothing.
        setTimeout(done, 450);
      });
    });
  },

  function saysWhenTheCertificateWasRefused(done) {
    setUp([]);
    try { fs.unlinkSync(path.join(dir, 'home-jellyfin.json')); } catch (e) {}
    server.certificate = true;
    jellyfin.save({ url: 'https://jellyfin.example.net', key: KEY }, function (r) {
      assert.ok(!r.ok);
      assert.ok(/certificate/.test(r.error), r.error);
      server.certificate = false;
      jellyfin.save({ url: SERVER, key: '00000000000000000000000000000000' }, function (other) {
        // Not to be confused with a server that does not answer.
        server.info = null;
        jellyfin.save({ url: SERVER, key: KEY }, function (silent) {
          assert.ok(!/certificate/.test(silent.error), silent.error);
          assert.ok(other.ok);
          done();
        });
      });
    });
  },

  function saysWhetherLitefinIsInstalled(done) {
    setUp(['amazon']);
    search.jellyfinSettings(function (without) {
      assert.strictEqual(without.app, false);
      setUp(['amazon', 'org.litefin.app']);
      search.jellyfinSettings(function (withApp) {
        assert.strictEqual(withApp.app, true);
        assert.ok(Object.prototype.toString.call(withApp.servers) === '[object Array]');
        done();
      });
    });
  },

  function leavesTheServerOutWithoutLitefin(done) {
    setUp(['amazon']);
    saved(function () {
      search.find('Dune', function (r) {
        assert.ok(r.ok);
        assert.ok(!r.results.some(function (t) { return t.title === 'Dune Home Videos'; }));
        assert.deepEqual(r.results[0].apps.map(function (a) { return a.id; }), ['amazon']);
        done();
      });
    });
  }
];

(function next(i) {
  if (i === tests.length) {
    fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
    fs.rmdirSync(dir);
    console.log('test-home-search-jellyfin: ' + tests.length + ' passed');
    process.exit(0);
    return;
  }
  tests[i](function () { next(i + 1); });
})(0);
