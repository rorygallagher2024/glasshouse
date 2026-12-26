/*
 * Logos for the TV's own channels that LG has none for (server/lib/iptv-logos.js),
 * looked up in the collection's folders as GitHub lists them.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var logos = require('../server/lib/iptv-logos');

console.log('Running test-iptv-logos.js ...');

var root = path.join(os.tmpdir(), 'gh-logos-' + process.pid + '-' + Date.now()), dir = path.join(root, 'iptv', 'tv-logos');
fs.mkdirSync(root);
fs.mkdirSync(path.join(root, 'iptv'));
var PNG = new Buffer('89504e470d0a1a0a00', 'hex');
var clock = Date.UTC(2026, 11, 26), country = 'FI', lists = [], files = [], offline = false, bad = {}, refused = '';
var folders = {
  'nordic/finland': ['0_all_logos_mosaic.md', 'mtv3-fi.png', 'yle-teema-fem-fi.png', 'nelonen-fi.png', 'tv5-fi.png'],
  'nordic/sweden': ['tv4-se.png'], 'nordic/denmark': ['tlc-dk.png'], 'nordic/norway': ['tlc-no.png'],
  international: ['france-24-int.png', 'mtv3-int.png'],
  'united-kingdom': ['bbc-one-uk.png']
};
function luna(uri, params, cb) { cb({ returnValue: true, settings: { smartServiceCountryCode2: country } }); }
var mine = {}, version = 'aaaa';
function getJson(url, cb) {
  var f = url.split('HEAD:countries/')[1];
  if (url.indexOf('/repos/tv-logo/tv-logos/') === -1) {
    lists.push('mine ' + f);
    var none = new Error('404');
    /** @type {any} */ (none).status = 404;
    return setTimeout(function () { cb(mine[f] ? null : none, mine[f] && { tree: mine[f].map(function (n) { return { path: n, type: 'blob', size: 100, sha: version }; }) }); }, 0);
  }
  lists.push(f);
  setTimeout(function () {
    if (offline) return cb(new Error('offline'));
    cb(null, { tree: folders[f].map(function (n) { return { path: n, type: 'blob', size: 100 }; }) });
  }, 0);
}
function fetchFile(url, file, max, cb) {
  var f = url.split('/HEAD/countries/')[1];
  files.push((url.indexOf('/tv-logo/tv-logos/') === -1 ? 'mine ' : '') + f);
  if (f === refused) return setTimeout(function () { cb(new Error('refused')); }, 0);
  setTimeout(function () { fs.writeFileSync(file, bad[f] ? '<html>' : PNG); cb(null); }, 0);
}
function start() {
  lists = [];
  files = [];
  logos.init({ dir: dir, luna: luna, getJson: getJson, fetchFile: fetchFile, nowMs: function () { return clock; }, gapMs: 0 });
}
// cb once the run is over.
function run(names, cb) {
  logos.want(names);
  (function wait() { if (logos.status().busy) return setTimeout(wait, 1); cb(); })();
}

var steps = [];
function test(name, fn) { steps.push({ name: name, fn: fn }); }

test('names as LG and the collection write them', function (done) {
  [['Yle Teema & Fem HD', 'yle-teema-fem-fi.png'], ['MTV3 HD', 'mtv3-fi.png'], ['BBC One', 'bbc-one-uk.png'], ['Canal+', 'canal-plus-fr.png'],
    ['U&Dave', 'u-and-dave-uk.png']].forEach(function (p) { assert.equal(logos.plain(p[0]), logos.plainFile(p[1]), p[0]); });
  assert.notEqual(logos.plain('BBC One'), logos.plain('BBC One Wales'));
  assert.equal(logos.plain('\u041f\u0435\u0440\u0432\u044b\u0439'), '', 'nothing to look up');
  done();
});

test('off, nothing is asked for and nothing found', function (done) {
  start();
  logos.load(false);
  run(['MTV3 HD'], function () {
    assert.deepEqual([lists, files, logos.find('MTV3 HD')], [[], [], null]);
    done();
  });
});

test('from the TV\'s country first, then its neighbours, only for the names given', function (done) {
  start();
  logos.load(true);
  run(['MTV3 HD', 'Yle Teema & Fem HD', 'TLC HD', 'France 24 HD', 'EVEO', 'TV7 HD'], function () {
    assert.deepEqual(files, ['nordic/finland/tapahtuma-tv-eveo-fi.png', 'nordic/finland/mtv3-fi.png', 'nordic/finland/yle-teema-fem-fi.png', 'nordic/denmark/tlc-dk.png', 'international/france-24-int.png']);
    assert.ok(fs.existsSync(logos.find('MTV3 HD')));
    assert.equal(path.dirname(logos.find('TLC HD')), dir);
    assert.ok(logos.find('EVEO'), 'under another name there');
    assert.equal(logos.find('TV7 HD'), null);
    assert.equal(logos.find('Nelonen HD'), null);
    done();
  });
});

test('kept over a restart, and asked for again only for a name not known', function (done) {
  start();
  logos.load(true);
  run(['MTV3 HD', 'TV7 HD'], function () {
    assert.deepEqual([lists, files], [[], []]);
    assert.ok(logos.find('MTV3 HD'));
    run(['MTV3 HD', 'TV7 HD', 'Nelonen HD'], function () {
      assert.deepEqual([lists, files], [['nordic/finland'], ['nordic/finland/nelonen-fi.png']]);
      clock += 31 * 24 * 3600000;
      run(['TV7 HD'], function () {
        assert.equal(lists.length, 6, 'one not found is looked for again after a month');
        done();
      });
    });
  });
});

test('where all are found, they are kept over a restart too', function (done) {
  start();
  fs.unlinkSync(path.join(dir, 'names.json'));
  logos.load(true);
  run(['Nelonen HD'], function () {
    start();
    logos.load(true);
    assert.ok(logos.find('Nelonen HD'));
    done();
  });
});

test('a file that is no PNG is not kept', function (done) {
  start();
  bad['nordic/finland/tv5-fi.png'] = true;
  run(['TV5 HD'], function () {
    assert.equal(logos.find('TV5 HD'), null);
    assert.deepEqual(fs.readdirSync(dir).filter(function (n) { return /tmp$/.test(n); }), []);
    done();
  });
});

test('a picture that does not come is asked for again an hour later, the others kept', function (done) {
  start();
  fs.unlinkSync(path.join(dir, 'names.json'));
  logos.load(true);
  bad = {};
  refused = 'nordic/finland/tv5-fi.png';
  run(['TV5 HD', 'France 24', 'TV7 HD'], function () {
    assert.equal(logos.status().error, 'refused');
    assert.ok(logos.find('France 24'));
    refused = '';
    clock += 3600000;
    files = [];
    run(['TV5 HD', 'France 24', 'TV7 HD'], function () {
      assert.deepEqual(files, ['nordic/finland/tv5-fi.png']);
      assert.ok(logos.find('TV5 HD'));
      lists = [];
      logos.want(['TV7 HD'], true);
      setTimeout(function () {
        assert.ok(lists.length > 0, 'switched on again, those not found are looked for at once');
        done();
      }, 50);
    });
  });
});

test('offline, it says so and is tried again an hour later', function (done) {
  start();
  offline = true;
  run(['TV4 HD'], function () {
    assert.equal(logos.status().error, 'offline');
    assert.equal(logos.due(), false);
    offline = false;
    logos.want(['TV4 HD']);
    assert.equal(lists.length, 1, 'not at once');
    clock += 3600000;
    assert.equal(logos.due(), true);
    run(['TV4 HD'], function () {
      assert.equal(logos.status().error, '');
      assert.ok(logos.find('TV4 HD'));
      done();
    });
  });
});

test('a TV moved to another country starts over', function (done) {
  start();
  country = 'GB';
  run(['BBC One HD', 'MTV3 HD'], function () {
    assert.deepEqual(files, ['united-kingdom/bbc-one-uk.png', 'international/mtv3-int.png']);
    done();
  });
});

test('the owner\'s own repository is looked in first, and what it lacks comes from the collection', function (done) {
  start();
  fs.readdirSync(dir).forEach(function (n) { fs.unlinkSync(path.join(dir, n)); });
  country = 'FI';
  mine = { 'nordic/finland': ['tv7-fi.png', 'nelonen-fi.png'] };
  logos.load(true, 'someone/logos');
  run(['TV7 HD', 'Nelonen HD', 'MTV3 HD'], function () {
    assert.deepEqual(files, ['mine nordic/finland/tv7-fi.png', 'mine nordic/finland/nelonen-fi.png', 'nordic/finland/mtv3-fi.png']);
    assert.deepEqual([logos.status().repo, logos.status().repoEmpty, logos.status().error], ['someone/logos', false, '']);
    var before = logos.find('TV7 HD'), same = logos.find('MTV3 HD');
    files = [];
    version = 'bbbb';
    mine['nordic/finland'].pop();
    logos.load(true, 'someone/logos');
    logos.want(['TV7 HD', 'Nelonen HD', 'MTV3 HD'], true);
    run([], function () {
      assert.deepEqual(files, ['mine nordic/finland/tv7-fi.png', 'nordic/finland/nelonen-fi.png'], 'a changed one is fetched again, and one taken away comes from the collection');
      assert.notEqual(logos.find('TV7 HD'), before);
      assert.equal(fs.existsSync(before), false, 'the old picture is not kept');
      assert.equal(logos.find('MTV3 HD'), same);
      done();
    });
  });
});

test('one with nothing for the country says so, and the collection does', function (done) {
  start();
  mine = {};
  var changes = 0;
  logos.init({ dir: dir, luna: luna, getJson: getJson, fetchFile: fetchFile, nowMs: function () { return clock; }, gapMs: 0, onChange: function () { changes++; } });
  logos.load(true, 'someone/logos');
  logos.want(['Nelonen HD', 'TV7 HD'], true);
  run([], function () {
    assert.equal(logos.status().repoEmpty, true);
    assert.ok(logos.find('Nelonen HD'));
    assert.equal(logos.find('TV7 HD'), null, 'gone with the repository');
    assert.equal(changes, 1);
    ['', 'someone', 'a/b/c', '../x', 'a/..', 'a b/c', null].forEach(function (v) { assert.equal(logos.isRepo(v), false, String(v)); });
    logos.load(true, '');
    done();
  });
});

test('switched off during a run, it stops there', function (done) {
  start();
  logos.want(['Nelonen HD', 'France 24'], true);
  logos.load(false);
  setTimeout(function () {
    assert.deepEqual([files, logos.status().busy, logos.find('Nelonen HD')], [[], false, null]);
    done();
  }, 20);
});

function removeTree(d) {
  fs.readdirSync(d).forEach(function (n) { var f = path.join(d, n); if (fs.statSync(f).isDirectory()) removeTree(f); else fs.unlinkSync(f); });
  fs.rmdirSync(d);
}
var late = setTimeout(function () { console.error('timed out'); process.exit(1); }, 10000);
(function next() {
  var s = steps.shift();
  if (!s) {
    clearTimeout(late);
    removeTree(root);
    console.log('ALL test-iptv-logos.js assertions passed!');
    return;
  }
  s.fn(function () { console.log('  ✓ ' + s.name); setTimeout(next, 0); });
})();
