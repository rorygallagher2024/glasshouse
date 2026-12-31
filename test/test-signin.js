/**
 * test/test-signin.js - the dashboard's password: nothing changes until one is
 * set; then other devices sign in, the TV and the tokens do not have to, and
 * what needs a token in config.json still does.
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var os = require('os');
var path = require('path');
var signin = require('../server/lib/signin');
var routes = require('../server/lib/routes');

console.log('Running test-signin.js ...');

var dir = path.join(os.tmpdir(), 'glasshouse-signin-' + process.pid);
var file = path.join(dir, 'signin.json');
try { fs.mkdirSync(dir); } catch (e) {}
try { fs.unlinkSync(file); } catch (e) {}
var now = 1.8e12, stopped = 0;
function restart() { signin.init({ stateDir: dir, now: function () { return now; }, rounds: 10 }); }
restart();

var config = { token: '', readToken: 'read-token-value-123', allowControl: true, allowPower: true, port: 8080, host: '::' };
routes.init({ config: config, fromHomebrewChannel: function () { return false; },
  assetPath: function (rel) { return path.join(__dirname, '../server/assets', rel); },
  sshKeys: { status: function (cb) { cb({ ok: true, keys: [{ fingerprint: 'f', comment: 'me@home' }] }); } },
  installer: { status: function () { return { state: 'idle' }; } }, repo: {},
  pointer: { isEnabled: function () { return false; }, isSupported: function () { return false; }, stop: function () { stopped++; } } });

// o: { from, method, body, cookie, headers }
function ask(url, o, cb) {
  o = o || {};
  var req = new events.EventEmitter();
  req.url = url;
  req.method = o.method || (o.body ? 'POST' : 'GET');
  req.headers = { host: '192.168.1.50:8080' };
  if (o.body) req.headers['content-type'] = 'application/json';
  if (o.cookie) req.headers.cookie = o.cookie;
  Object.keys(o.headers || {}).forEach(function (k) { req.headers[k] = o.headers[k]; });
  req.connection = { remoteAddress: o.from || '192.168.1.100' };
  req.setEncoding = function () {};
  var res = {
    writeHead: function (code, headers) { res.code = code; res.headers = headers || {}; },
    end: function (chunk) {
      res.text = chunk ? chunk.toString() : '';
      try { res.json = JSON.parse(res.text); } catch (e) { res.json = null; }
      res.cookie = String(res.headers['Set-Cookie'] || '').split(';')[0];
      cb(res);
    }
  };
  routes.handleRequest(req, res);
  if (o.body) { req.emit('data', JSON.stringify(o.body)); req.emit('end'); }
}
function signIn(body, o, cb) { o = o || {}; o.body = body; ask('/api/signin', o, cb); }

// A picture to show, for whether its address carries the token.
require('../server/lib/art').next = function (cb) { cb({ ok: true, id: 'a' }); };

var steps = [];
function step(name, fn) { steps.push({ name: name, fn: fn }); }
var mine, other;

step('with no password everything is as before', function (done) {
  ask('/api/caps', {}, function (r) {
    assert.strictEqual(r.code, 200);
    assert.strictEqual(r.headers['X-Glasshouse-Sign-In'], undefined);
    ask('/api/signin', {}, function (s) {
      assert.strictEqual(s.json.on, false);
      ask('/', {}, function (page) {
        assert.strictEqual(page.text.indexOf('/api/signin'), -1, 'no sign-in page');
        assert.ok(!fs.existsSync(file));
        done();
      });
    });
  });
});

step('a password is set, and the browser that set it is signed in', function (done) {
  signIn({ action: 'set', password: 'short' }, {}, function (no) {
    assert.strictEqual(no.json.error, 'length');
    signIn({ action: 'set', password: 'correct horse' }, {}, function (r) {
      assert.strictEqual(r.code, 200);
      assert.ok(/^glasshouse_signin=[0-9a-f]{64}$/.test(r.cookie));
      assert.ok(/HttpOnly; SameSite=Lax; Max-Age=7776000$/.test(r.headers['Set-Cookie']));
      assert.strictEqual(stopped, 1, 'the pointer lets nobody carry on');
      mine = r.cookie;
      var kept = fs.readFileSync(file, 'utf8');
      assert.strictEqual(kept.indexOf('correct horse'), -1);
      assert.strictEqual(kept.indexOf(mine.split('=')[1]), -1, 'nor the browser\'s key');
      assert.strictEqual(fs.statSync(file).mode & 63, 0, 'for root alone');
      ask('/api/caps', { cookie: mine }, function (ok) { assert.strictEqual(ok.code, 200); done(); });
    });
  });
});

step('another device is given the sign-in page and refused the rest', function (done) {
  ask('/', {}, function (page) {
    assert.strictEqual(page.code, 200);
    assert.ok(page.text.indexOf('/api/signin') !== -1);
    assert.strictEqual(page.headers['Cache-Control'], 'no-store');
    ask('/api/caps', {}, function (r) {
      assert.strictEqual(r.code, 401);
      assert.strictEqual(r.headers['X-Glasshouse-Sign-In'], '1');
      var left = 0, bad = ['', 'glasshouse_signin=', 'glasshouse_signin=' + new Array(65).join('0'), 'tvweb_k=', 'glasshouse_signin=%zz'];
      bad.forEach(function (c) {
        left++;
        ask('/api/caps?k=', { cookie: c }, function (b) { assert.strictEqual(b.code, 401, JSON.stringify(c)); left--; });
      });
      assert.strictEqual(left, 0);
      ask('/api/signin', {}, function (s) {
        assert.strictEqual(s.code, 401);
        signIn({ action: 'off', current: 'correct horse' }, {}, function (off) {
          assert.strictEqual(off.code, 401, 'signed in first');
          done();
        });
      });
    });
  });
});

step('the TV itself is not asked, and a page under another name there cannot switch it off', function (done) {
  ask('/api/caps', { from: '127.0.0.1' }, function (r) {
    assert.strictEqual(r.code, 200);
    signIn({ action: 'off' }, { from: '127.0.0.1', headers: { host: 'evil.example:8080' } }, function (no) {
      assert.strictEqual(no.json.ok, false);
      assert.strictEqual(signin.on(), true);
      done();
    });
  });
});

step('signing in needs the password, and another site cannot do it', function (done) {
  signIn({ action: 'in', password: 'wrong horse' }, {}, function (no) {
    assert.strictEqual(no.json.error, 'wrong');
    assert.strictEqual(no.headers['Set-Cookie'], undefined);
    signIn({ action: 'in', password: 'correct horse' }, { headers: { origin: 'http://evil.example' } }, function (x) {
      assert.strictEqual(x.code, 403);
      signIn({ action: 'in', password: 'correct horse' }, {}, function (r) {
        assert.strictEqual(r.json.ok, true);
        other = r.cookie;
        assert.notStrictEqual(other, mine);
        ask('/api/signin', { cookie: other }, function (s) {
          assert.strictEqual(s.json.browsers, 2);
          assert.strictEqual(s.json.here, true);
          done();
        });
      });
    });
  });
});

step('five wrong tries a minute from one address, counted before they are worked out', function (done) {
  now += 60000;
  var said = [], from = { from: '192.168.1.66' };
  for (var i = 0; i < 8; i++) signIn({ action: 'in', password: 'guess number ' + i }, { from: from.from }, note);
  function note(r) {
    said.push(r.json.error);
    if (said.length < 8) return;
    assert.strictEqual(said.filter(function (e) { return e === 'wrong'; }).length, 5);
    assert.strictEqual(said.filter(function (e) { return e === 'wait'; }).length, 3);
    signIn({ action: 'in', password: 'correct horse' }, { from: from.from }, function (r2) {
      assert.strictEqual(r2.code, 429, 'the right one waits too');
      signIn({ action: 'in', password: 'correct horse' }, { from: '192.168.1.67' }, function (r3) {
        assert.strictEqual(r3.json.ok, true, 'another address is not held up');
        now += 60000;
        signIn({ action: 'in', password: 'correct horse' }, { from: from.from }, function (r4) {
          assert.strictEqual(r4.json.ok, true, 'and a minute later neither is it');
          done();
        });
      });
    });
  }
});

step('the tokens carry on beside it', function (done) {
  function bearer(k) { return { headers: { authorization: 'Bearer ' + k } }; }
  ask('/api/caps', bearer(config.readToken), function (r) {
    assert.strictEqual(r.code, 200, 'the read token reads with a password and no token');
    ask('/api/signin', bearer(config.readToken), function (no) {
      assert.strictEqual(no.code, 401);
      config.token = 'main-token-value-123';
      ask('/api/signin?k=' + config.token, {}, function (t) {
        assert.strictEqual(t.code, 200);
        assert.strictEqual(t.json.here, false);
        ask('/?k=' + config.token, {}, function (page) {
          assert.strictEqual(page.text.indexOf('/api/signin'), -1, 'not the sign-in page');
          ask('/api/caps', { cookie: mine }, function (c) {
            assert.strictEqual(c.code, 200, 'and a signed-in browser needs no token');
            config.token = '';
            done();
          });
        });
      });
    });
  });
});

step('a password does not stand in for a token where one is asked for', function (done) {
  // With a token set too: one that is there but not brought opens nothing more.
  config.token = 'main-token-value-123';
  ask('/api/ssh', { cookie: mine }, function (ssh) {
    assert.strictEqual(ssh.json.writable, false, 'SSH keys');
    assert.strictEqual(ssh.json.keys[0].comment, undefined, 'nor whose they are');
    ask('/api/ssh?k=' + config.token, { cookie: mine }, function (held) {
      assert.strictEqual(held.json.writable, true);
      ask('/api/art/next', { cookie: mine }, function (art) {
        assert.strictEqual(art.text.indexOf(config.token), -1, 'and the token itself is not given');
        ask('/api/art/next?k=' + config.token, {}, function (own) {
          assert.ok(own.json.image.indexOf('&k=' + config.token) !== -1, 'but to whoever brought it');
          ask('/api/apps/install/status', { cookie: mine }, function (st) {
            assert.strictEqual(st.json.sideloadVia, null, 'packages from anywhere');
            ask('/api/apps/install/status?k=' + config.token, {}, function (tok) {
              assert.strictEqual(tok.json.sideloadVia, 'token');
              config.token = '';
              done();
            });
          });
        });
      });
    });
  });
});

step('sessions outlast a restart, and end after 90 days or when signed out', function (done) {
  restart();
  ask('/api/caps', { cookie: other }, function (r) {
    assert.strictEqual(r.code, 200);
    signIn({ action: 'out' }, { cookie: other }, function (out) {
      assert.strictEqual(out.cookie, 'glasshouse_signin=');
      ask('/api/caps', { cookie: other }, function (gone) {
        assert.strictEqual(gone.code, 401);
        ask('/api/caps', { cookie: mine }, function (still) {
          assert.strictEqual(still.code, 200);
          now += 91 * 86400000;
          ask('/api/caps', { cookie: mine }, function (old) { assert.strictEqual(old.code, 401); done(); });
        });
      });
    });
  });
});

step('changing it needs the old one and signs out every other browser', function (done) {
  signIn({ action: 'in', password: 'correct horse' }, {}, function (a) {
    signIn({ action: 'in', password: 'correct horse' }, {}, function (b) {
      signIn({ action: 'set', password: 'battery staple', current: 'nope nope' }, { cookie: a.cookie }, function (no) {
        assert.strictEqual(no.json.error, 'wrong');
        signIn({ action: 'set', password: 'battery staple', current: 'correct horse' }, { cookie: a.cookie }, function (r) {
          assert.strictEqual(r.json.ok, true);
          ask('/api/caps', { cookie: b.cookie }, function (x) {
            assert.strictEqual(x.code, 401);
            ask('/api/caps', { cookie: r.cookie }, function (y) {
              assert.strictEqual(y.code, 200);
              signIn({ action: 'in', password: 'correct horse' }, {}, function (z) {
                assert.strictEqual(z.json.error, 'wrong');
                signIn({ action: 'outAll' }, { cookie: r.cookie }, function () {
                  assert.strictEqual(signin.browsers(), 0);
                  assert.strictEqual(signin.on(), true);
                  done();
                });
              });
            });
          });
        });
      });
    });
  });
});

step('the TV switches it off without the password, and everything is open again', function (done) {
  signIn({ action: 'off' }, { from: '127.0.0.1', headers: { host: '127.0.0.1:8080' } }, function (r) {
    assert.strictEqual(r.json.ok, true);
    assert.ok(!fs.existsSync(file));
    ask('/api/caps', {}, function (c) { assert.strictEqual(c.code, 200); done(); });
  });
});

step('a damaged file leaves the dashboard shut until the TV switches it off', function (done) {
  fs.writeFileSync(file, '{"salt":');
  var said = console.error;
  console.error = function () {};
  restart();
  console.error = said;
  ask('/api/caps', {}, function (r) {
    assert.strictEqual(r.code, 401);
    signIn({ action: 'in', password: 'battery staple' }, {}, function (no) {
      assert.strictEqual(no.json.error, 'wrong');
      signIn({ action: 'off' }, { from: '::1', headers: { host: '[::1]:8080' } }, function (off) {
        assert.strictEqual(off.json.ok, true);
        assert.strictEqual(signin.on(), false);
        done();
      });
    });
  });
});

step('with controls off no password can be set', function (done) {
  config.allowControl = false;
  signIn({ action: 'set', password: 'correct horse' }, {}, function (r) {
    assert.strictEqual(r.code, 403);
    assert.strictEqual(signin.on(), false);
    done();
  });
});

(function next() {
  var s = steps.shift();
  if (!s) {
    try { fs.unlinkSync(file); } catch (e) {}
    try { fs.rmdirSync(dir); } catch (e) {}
    return console.log('test-signin.js passed');
  }
  s.fn(function () { console.log('  ✓ ' + s.name); setImmediate(next); });
})();
