// Run from the computer with --page, then over SSH on the TV via stdin.
// See docs/development/performance.md before running either step.
'use strict';
var fs = require('fs');
var home = 'com.tvweb.home';
var dashboard = 'com.tvweb.dashboard';

function observe(key, handler) {
  var selector = '.row.active .tile.focus';
  var before = document.querySelector(selector);
  handler(key);
  var after = document.querySelector(selector);
  if (before && after && before !== after && !observe.sent) {
    observe.sent = true;
    new Image().src = 'http://127.0.0.1:18149/' + Date.now();
  }
}

function instrument(html) {
  var listener = "document.addEventListener('keydown', onKeyDown, true);";
  if (html.split(listener).length !== 2) throw Error('Expected one Home key handler');
  return html.replace(listener, function () {
    return observe.toString() + "\n  document.addEventListener('keydown', function (event) {\n" +
      "    if (event.keyCode === 39) observe(event, onKeyDown);\n" +
      "    else onKeyDown(event);\n  }, true);";
  });
}

function clock() {
  var t = process.hrtime();
  return t[0] * 1000 + t[1] / 1e6;
}

function events(log, since) {
  var start, visible;
  log.split('\n').forEach(function (line) {
    var m = /\[([0-9.]+)\].*?\b(NL_APP_LAUNCH_BEGIN|NL_VSC)\s+(\{.*\})/.exec(line);
    if (!m || Number(m[1]) * 1000 < since) return;
    var data = JSON.parse(m[3]);
    if (data.app_id !== home) return;
    var at = Number(m[1]) * 1000;
    if (m[2] === 'NL_APP_LAUNCH_BEGIN') {
      if (start !== undefined) throw Error('Home launched twice');
      start = at;
    } else if (data.visible === true && visible === undefined) visible = at;
  });
  if (!(visible >= start)) throw Error('Missing or reversed Home events');
  return { start: start, visible: visible };
}

function result(log, launch, presses, response, now) {
  var times = events(log, launch);
  if (!presses.length || response < presses[0] || response < times.start || times.visible > now || response > now) {
    throw Error('Inconsistent timestamps');
  }
  return {
    visible_ms: Math.round(times.visible - times.start),
    focus_ms: Math.round(response - times.start),
    right_ms: presses.map(function (at) { return Math.round(at - times.start); })
  };
}

function run(call) {
  var manager = 'com.webos.applicationManager/';
  var launch, offset, presses = [], response;
  var server = require('http').createServer(function (req, res) {
    res.end();
    if (!presses.length || response || !/^\/[0-9]{13}$/.test(req.url)) return;
    response = Number(req.url.slice(1)) - offset;
  });
  function request(method, args, callback) {
    call(method, args, function (r) {
      if (!r || !r.returnValue) throw Error('TV refused ' + method);
      callback(r);
    });
  }
  function foreground(callback) {
    request(manager + 'getForegroundAppInfo', {}, function (r) { callback(r.appId); });
  }
  function running(callback) {
    request(manager + 'running', {}, function (r) {
      callback(r.running.some(function (a) { return a.id === home; }));
    });
  }
  function finish() {
    if (Math.abs(Date.now() - clock() - offset) > 3) throw Error('Clock changed');
    var log = fs.readFileSync('/var/log/messages', 'utf8');
    console.log(JSON.stringify(result(log, launch, presses, response, clock())));
    process.exit(0);
  }
  function probe() {
    foreground(function (id) {
      if (id !== home) {
        if (presses.length || (id && id !== dashboard)) throw Error('Unexpected foreground');
        return setTimeout(probe, 50);
      }
      if (response) return finish();
      if (presses.length >= 20) throw Error('No focus movement');
      presses.push(clock());
      request('com.webos.service.networkinput/test/sendKeyCode', { keyCode: 106 }, function () {
        setTimeout(probe, 100);
      });
    });
  }
  function launchHome() {
    foreground(function (id) {
      if (id !== dashboard) throw Error('Open the Glasshouse dashboard first');
      running(function (present) {
        if (present) throw Error('Home already running');
        launch = clock();
        offset = Date.now() - launch;
        request(manager + 'launch', { id: home }, probe);
      });
    });
  }
  function waitForClose() {
    running(function (present) {
      if (present) return setTimeout(waitForClose, 50);
      launchHome();
    });
  }
  setTimeout(function () { throw Error('Startup timed out'); }, 10000);
  server.listen(18149, '127.0.0.1', function () {
    foreground(function (id) {
      if (id !== dashboard) throw Error('Open the Glasshouse dashboard first');
      running(function (present) {
        if (!present) return launchHome();
        request(manager + 'closeByAppId', { id: home }, waitForClose);
      });
    });
  });
}

if (require.main === module || process.argv[1] === '-') {
  if (process.argv[2] === '--page') process.stdout.write(instrument(fs.readFileSync('server/assets/home.html', 'utf8')));
  else if (process.argv[2] === '--trial') {
    if (fs.readFileSync('assets/home.html', 'utf8').indexOf('http://127.0.0.1:18149/') < 0) {
      throw Error('Expected the instrumented Home page');
    }
    var luna = require(process.cwd() + '/lib/luna');
    luna.usePalmbus(true);
    run(luna.call);
  } else throw Error('Expected --page or --trial');
} else {
  module.exports = { instrument: instrument, events: events, result: result, observe: observe };
}
