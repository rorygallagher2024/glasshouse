/* Authenticated screenshot HTTP routes and file boundaries. Strict ES5. */
var assert = require('assert');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var screenshots = require('../server/lib/screenshots');
var routes = require('../server/lib/routes');
var png = require('../server/lib/util').toBuffer('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
var directory = path.join(os.tmpdir(), 'tvweb-screenshots-api-' + process.pid);
var remoteId = 'capture_remote.png', manualId = 'capture_manual.png';
var secret = path.join(directory, 'private.txt');
fs.mkdirSync(directory);
fs.writeFileSync(path.join(directory, remoteId), png);
fs.writeFileSync(path.join(directory, manualId), png);
fs.utimesSync(path.join(directory, remoteId), new Date(1000), new Date(1000));
fs.utimesSync(path.join(directory, manualId), new Date(2000), new Date(2000));
fs.writeFileSync(secret, 'private');
fs.writeFileSync(path.join(directory, 'capture_empty.png'), '');
fs.symlinkSync(secret, path.join(directory, 'capture_link.png'));
fs.mkdirSync(path.join(directory, 'capture_directory.png'));
process.on('exit', function () {
  fs.readdirSync(directory).forEach(function (name) {
    var file = path.join(directory, name);
    if (fs.lstatSync(file).isDirectory()) fs.rmdirSync(file);
    else fs.unlinkSync(file);
  });
  fs.rmdirSync(directory);
});
var savedSettings = [];
screenshots.init({ directory: directory, maxMiB: 64,
  writeSettings: function (patch, cb) { savedSettings.push(patch); cb(null); } });
var config = { allowControl: true, token: 'screenshot-test-token' };
routes.init({ config: config, screenshots: screenshots });
var remoteAddress = '192.0.2.1';
var server = http.createServer(function (req, res) {
  // Keep the real socket lifecycle while exercising the network authentication path.
  Object.defineProperty(req.connection, 'remoteAddress', { value: remoteAddress, configurable: true });
  routes.handleRequest(req, res);
});
function request(method, suffix, body, cb, headers) {
  var req = http.request({ host: '127.0.0.1', port: server.address().port,
    path: '/api/screenshots' + suffix, method: method,
    headers: headers || { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' }
  }, function (res) {
    var chunks = [];
    res.on('data', function (chunk) { chunks.push(chunk); });
    res.on('end', function () {
      var bytes = Buffer.concat(chunks);
      cb(res, /application\/json/.test(res.headers['content-type']) && bytes.length ? JSON.parse(bytes.toString()) : bytes);
    });
  });
  req.on('error', function (err) { throw err; });
  req.end(body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body));
}
var steps = [];
function step(fn) { steps.push(fn); }
// Off until switched on: nothing is listed, nothing can be read or deleted.
step(function off(next) {
  request('GET', '', null, function (res, result) {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(result.enabled, false);
    assert.deepEqual(result.screenshots, []);
    request('GET', '/image?id=' + manualId, null, function (res2) {
      assert.strictEqual(res2.statusCode, 404, 'no image while switched off');
      request('POST', '', { action: 'delete', id: manualId }, function (res3, r3) {
        assert.strictEqual(r3.ok, false);
        request('POST', '', { action: 'enable', on: true }, function (res4, r4) {
          assert.strictEqual(r4.ok, true);
          assert.strictEqual(r4.enabled, true);
          assert.deepEqual(savedSettings, [{ screenshots: { enabled: true } }]);
          assert.strictEqual(screenshots.isEnabled(), true);
          console.log('  ✓ off until switched on, and switched on with the enable action');
          next();
        });
      });
    });
  });
});
step(function list(next) {
  request('GET', '', null, function (res, result) {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.writable, true);
    assert.strictEqual(result.maxBytes, 64 * 1024 * 1024);
    assert.deepEqual(result.screenshots, [
      { id: manualId, size: png.length, modified: new Date(2000).toISOString() },
      { id: remoteId, size: png.length, modified: new Date(1000).toISOString() }
    ]);
    next();
  });
});
step(function image(next) {
  request('GET', '/image?id=' + manualId, null, function (res, bytes) {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['content-type'], 'image/png');
    assert.strictEqual(res.headers['cache-control'], 'private, no-store');
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(bytes.toString('hex'), png.toString('hex'));
    request('HEAD', '/image?id=' + manualId, null, function (head, empty) {
      assert.strictEqual(head.statusCode, 200);
      assert.strictEqual(+head.headers['content-length'], png.length);
      assert.strictEqual(empty.length, 0);
      next();
    });
  });
});
step(function captureRefused(next) {
  var before = fs.readdirSync(directory).sort();
  request('POST', '', { action: 'capture' }, function (res, result) {
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, 'enable, delete or clear expected');
    request('POST', '', { action: 'capture', method: 'GRAPHIC', resolution: '960x540' }, function (selected, r) {
      assert.strictEqual(selected.statusCode, 400);
      assert.strictEqual(r.ok, false);
      assert.deepEqual(fs.readdirSync(directory).sort(), before, 'capture requests cannot create or remove files');
      next();
    });
  });
});
step(function fileBoundaries(next) {
  var ids = ['../private.txt', secret, 'private.txt', 'capture_link.png', 'capture_directory.png', 'capture_empty.png', 'capture_missing.png'];
  (function check() {
    if (!ids.length) {
      assert.strictEqual(fs.readFileSync(secret, 'utf8'), 'private');
      assert.ok(fs.lstatSync(path.join(directory, 'capture_link.png')).isSymbolicLink());
      return next();
    }
    var id = ids.shift();
    request('GET', '/image?id=' + encodeURIComponent(id), null, function (res) {
      assert.strictEqual(res.statusCode, 404);
      request('POST', '', { action: 'delete', id: id }, function (deleted, result) {
        assert.strictEqual(deleted.statusCode, 400);
        assert.strictEqual(result.ok, false);
        check();
      });
    });
  })();
});
step(function deleteSelected(next) {
  request('POST', '', { action: 'delete', id: remoteId }, function (res, result) {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(fs.existsSync(path.join(directory, remoteId)), false);
    assert.ok(fs.existsSync(path.join(directory, manualId)));
    next();
  });
});
step(function controlsOff(next) {
  config.allowControl = false;
  request('GET', '', null, function (res, result) {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(result.writable, false);
    request('GET', '/image?id=' + manualId, null, function (image) {
      assert.strictEqual(image.statusCode, 200);
      request('POST', '', { action: 'delete', id: manualId }, function (deleted) {
        assert.strictEqual(deleted.statusCode, 403);
        request('POST', '', { action: 'capture' }, function (captured) {
          assert.strictEqual(captured.statusCode, 403);
          request('POST', '', { action: 'clear' }, function (cleared) {
            assert.strictEqual(cleared.statusCode, 403);
            assert.ok(fs.existsSync(path.join(directory, manualId)));
            config.allowControl = true;
            next();
          });
        });
      });
    });
  });
});
step(function guards(next) {
  var cases = [
    [415, { action: 'delete', id: manualId }, { authorization: 'Bearer ' + config.token, 'content-type': 'text/plain' }],
    [403, { action: 'delete', id: manualId }, { authorization: 'Bearer ' + config.token, 'content-type': 'application/json', origin: 'http://other.example' }],
    [415, { action: 'clear' }, { authorization: 'Bearer ' + config.token, 'content-type': 'text/plain' }],
    [403, { action: 'clear' }, { authorization: 'Bearer ' + config.token, 'content-type': 'application/json', origin: 'http://other.example' }],
    [400, '{'], [400, 'null'], [400, { action: 'unknown' }]
  ];
  (function check() {
    if (!cases.length) return request('DELETE', '/image?id=' + manualId, null, function (res) { assert.strictEqual(res.statusCode, 405); next(); });
    var item = cases.shift();
    request('POST', '', item[1], function (res) {
      assert.strictEqual(res.statusCode, item[0]);
      assert.ok(fs.existsSync(path.join(directory, manualId)));
      check();
    }, item[2]);
  })();
});
step(function authentication(next) {
  var cases = [['GET', '', null], ['GET', '/image?id=' + manualId, null], ['POST', '', { action: 'capture' }], ['POST', '', { action: 'delete', id: manualId }], ['POST', '', { action: 'clear' }]];
  (function check() {
    if (!cases.length) return next();
    var item = cases.shift();
    request(item[0], item[1], item[2], function (res) { assert.strictEqual(res.statusCode, 401); check(); }, {});
  })();
});
step(function replacedPath(next) {
  var originalOpen = screenshots.openImage;
  screenshots.openImage = function (id, cb) {
    originalOpen(id, function (image) {
      assert.strictEqual(image.ok, true);
      fs.renameSync(image.path, image.path + '.saved');
      fs.symlinkSync(secret, image.path);
      cb(image);
    });
  };
  request('GET', '/image?id=' + manualId, null, function (res, bytes) {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(bytes.toString('hex'), png.toString('hex'));
    screenshots.openImage = originalOpen;
    fs.unlinkSync(path.join(directory, manualId));
    fs.renameSync(path.join(directory, manualId) + '.saved', path.join(directory, manualId));
    next();
  });
});
step(function disconnectedClient(next) {
  var originalOpen = screenshots.openImage, originalClose = fs.close, originalStream = fs.createReadStream;
  var image, deliver;
  server.once('request', function (req, res) {
    res.once('close', function () { deliver(image); });
  });
  screenshots.openImage = function (id, cb) {
    originalOpen(id, function (opened) {
      assert.strictEqual(opened.ok, true);
      image = opened; deliver = cb;
      fs.createReadStream = function (file, opts) {
        assert.notStrictEqual(opts && opts.fd, image.fd, 'a disconnected client must not start streaming');
        return originalStream.apply(fs, arguments);
      };
      fs.close = function (fd, done) {
        originalClose(fd, function (err) {
          if (done) done(err);
          if (fd !== image.fd) return;
          fs.close = originalClose; fs.createReadStream = originalStream; screenshots.openImage = originalOpen;
          fs.fstat(fd, function (statErr) { assert.strictEqual(statErr.code, 'EBADF'); next(); });
        });
      };
      client.abort();
    });
  };
  var client = http.request({ host: '127.0.0.1', port: server.address().port,
    path: '/api/screenshots/image?id=' + manualId, headers: { authorization: 'Bearer ' + config.token }
  });
  client.on('error', function (err) { assert.strictEqual(err.code, 'ECONNRESET'); });
  client.end();
});
step(function clearAll(next) {
  var first = path.join(directory, 'capture_clear-first.png');
  var refused = path.join(directory, 'capture_clear-refused.png');
  fs.writeFileSync(first, png); fs.writeFileSync(refused, png);
  fs.utimesSync(first, new Date(0), new Date(0));
  fs.utimesSync(refused, new Date(1), new Date(1));
  var originalUnlink = fs.unlink;
  fs.unlink = function (file, cb) {
    if (file === refused) return process.nextTick(function () { cb(new Error('unlink refused')); });
    originalUnlink(file, cb);
  };
  request('POST', '', { action: 'clear' }, function (failed, error) {
    fs.unlink = originalUnlink;
    assert.strictEqual(failed.statusCode, 400);
    assert.strictEqual(error.ok, false, 'partial deletion reports failure');
    assert.strictEqual(fs.existsSync(first), false);
    assert.ok(fs.existsSync(refused));
    request('POST', '', { action: 'clear' }, function (res, result) {
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(result.ok, true);
      request('GET', '', null, function (listed, images) {
        assert.deepEqual(images.screenshots, []);
        assert.strictEqual(fs.readFileSync(secret, 'utf8'), 'private');
        assert.ok(fs.lstatSync(path.join(directory, 'capture_link.png')).isSymbolicLink());
        assert.ok(fs.statSync(path.join(directory, 'capture_directory.png')).isDirectory());
        assert.ok(fs.existsSync(path.join(directory, 'capture_empty.png')));
        request('POST', '', { action: 'clear' }, function (empty, r) {
          assert.strictEqual(empty.statusCode, 200);
          assert.strictEqual(r.ok, true, 'clearing an empty gallery succeeds');
          next();
        });
      });
    });
  });
});
var access = require('../server/lib/shotaccess');
var time = 1000, question, pair = { 'content-type': 'application/json' };
var opts = { stateDir: directory, now: function () { return time; },
  ready: function () { return true; }, busy: function () { return false; },
  ask: function (q, cb, flags) {
    assert.strictEqual(flags.remoteOnly, true);
    assert.strictEqual(q.options[q.focus].id, 'deny');
    question = q;
    cb({ ok: true });
  }
};
step(function askOnTV(next) {
  fs.writeFileSync(path.join(directory, manualId), png);
  access.init(opts);
  config.token = '';
  request('POST', '', { action: 'request' }, function (res, result) {
    assert.strictEqual(res.statusCode, 200);
    var cookie = res.headers['set-cookie'][0];
    assert.ok(/HttpOnly; SameSite=Strict/.test(cookie));
    pair.cookie = cookie.split(';')[0];
    assert.ok(/^\d{4}$/.test(result.code) && question.message.indexOf(result.code) !== -1);
    request('GET', '', null, function (other, status) {
      assert.ok(!status.code && !status.here);
      request('GET', '', null, function (browser, waiting) {
        assert.strictEqual(waiting.code, result.code);
        assert.strictEqual(waiting.here, false);
        access.onAskEvent({ id: question.id, event_type: 'answer', choice: 'hour' });
        next();
      }, pair);
    }, {});
  }, pair);
});
step(function approvedReadsOnly(next) {
  request('GET', '', null, function (res, result) {
    assert.ok(result.here && !result.canDelete && !result.canRevoke);
    request('GET', '/image?id=' + manualId, null, function (img) {
      assert.strictEqual(img.statusCode, 200);
      request('POST', '', { action: 'clear' }, function (clear) {
        assert.strictEqual(clear.statusCode, 403);
        request('POST', '', { action: 'revoke' }, function (remote) {
          assert.strictEqual(remote.statusCode, 403);
          config.token = 'screenshot-test-token';
          request('GET', '', null, function (locked) {
            assert.strictEqual(locked.statusCode, 401);
            next();
          }, pair);
        }, pair);
      }, pair);
    }, pair);
  }, pair);
});
step(function lifetime(next) {
  function allowed() { return access.status({ headers: pair }).allowed; }
  function ask() {
    time += 31000;
    access.request({ headers: {}, connection: {} }, function (err, code, cookie) {
      assert.ifError(err);
      pair.cookie = cookie.split(';')[0];
    });
  }
  function answer(choice) { access.onAskEvent({ id: question.id, event_type: 'answer', choice: choice }); }
  time += 3599999;
  assert.ok(allowed());
  time++;
  assert.ok(!allowed());
  ask();
  answer('deny');
  assert.ok(!allowed());
  ask();
  time += 30000;
  answer('remember');
  assert.ok(!allowed());
  // An expired pending request with no TV event must not block a later request.
  ask();
  time += 30000;
  assert.strictEqual(access.status({ headers: pair }).active, false);
  ask();
  answer('remember');
  access.init(opts);
  time += 90 * 86400000 - 1;
  assert.ok(allowed());
  time++;
  assert.ok(!allowed());
  ask();
  answer('remember');
  remoteAddress = '127.0.0.1';
  request('POST', '', { action: 'revoke' }, function (res) {
    assert.strictEqual(res.statusCode, 200);
    access.init(opts);
    assert.ok(!allowed());
    remoteAddress = '192.0.2.1';
    next();
  });
});

// A tokenless network dashboard may use the switch, which shows nothing, but not see or delete images.
step(function notHere(next) {
  var token = config.token;
  config.token = '';
  var headers = { 'content-type': 'application/json' };
  fs.writeFileSync(path.join(directory, manualId), png);
  request('GET', '', null, function (res, result) {
    assert.strictEqual(result.enabled, true);
    assert.strictEqual(result.here, false);
    assert.strictEqual(result.writable, true, 'the switch follows controls');
    assert.deepEqual(result.screenshots, []);
    request('GET', '/image?id=' + manualId, null, function (res2) {
      assert.strictEqual(res2.statusCode, 403, 'no image off the TV without a token');
      request('POST', '', { action: 'delete', id: manualId }, function (deleted) {
        assert.strictEqual(deleted.statusCode, 403, 'no deleting off the TV without a token');
        assert.ok(fs.existsSync(path.join(directory, manualId)));
        request('POST', '', { action: 'enable', on: false }, function (off, changed) {
          assert.strictEqual(off.statusCode, 200);
          assert.strictEqual(changed.enabled, false);
          assert.strictEqual(fs.existsSync(path.join(directory, manualId)), false, 'switching off still deletes the images');
          config.token = token;
          console.log('  ✓ without a dashboard token, images stay on the TV, and the switch works like other controls');
          next();
        }, headers);
      }, headers);
    }, headers);
  }, headers);
});

function run() {
  if (!steps.length) return server.close(function () { console.log('test-screenshots-api.js passed'); });
  steps.shift()(run);
}
server.listen(0, '127.0.0.1', run);
