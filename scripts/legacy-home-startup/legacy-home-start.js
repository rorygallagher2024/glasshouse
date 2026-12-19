/* Opt-in, once-per-cold-boot Home opening for legacy webOS 3. Strict ES5. */
'use strict';
function decide(s) {
  if (s.major !== 3) return 'unsupported webOS';
  if (!s.optIn || !s.homeEnabled) return 'disabled';
  if (s.savedAutoLaunch === 'off') return 'owner selected auto launch off';
  if (!(s.uptime >= 0 && s.uptime <= 180)) return 'outside startup window';
  if (s.attempted) return 'already attempted this boot';
  if (!s.ready) return 'wait';
  if (['remoteKey', 'localKey', 'lastPowerOn', 'aiKey'].indexOf(s.reason) === -1) return 'noninteractive or unknown power-on reason';
  if (!/^com\.webos\.app\.(?:hdmi[1-4]|livetv|av[1-4]|comp[1-4])$/.test(s.bootApp || '')) return 'unknown boot input';
  if (s.historyChanged) return 'foreground changed after boot';
  if (s.front !== s.bootApp) return 'foreground no longer matches boot input';
  if (!s.appReady) return 'wait';
  return 'launch';
}
module.exports = { decide: decide };
if (require.main === module) run();
function run() {
  var fs = require('fs'), http = require('http');
  var dry = process.argv.indexOf('--check') !== -1;
  var root = '/var/lib/tvweb', marker = '/tmp/glasshouse-legacy-home-start.attempted';
  var luna = require(root + '/lib/luna');
  var deadline = setTimeout(function () { finish('bounded run timed out'); }, 170000);
  function read(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return ''; } }
  function json(p) { try { return JSON.parse(read(p)); } catch (e) { return {}; } }
  function finish(message) { console.log(new Date().toISOString() + ' legacy-home: ' + message); clearTimeout(deadline); process.exit(0); }
  function state() {
    var config = json(root + '/home.json'), issue = read('/etc/issue');
    var version = /webOS[^0-9]*([0-9]+)\./.exec(issue);
    var history = [], match, re = /(?:Controller|BootSequencer)\) '([^']+)' is foreground/g;
    var log = read('/var/log/bootd.log');
    while ((match = re.exec(log))) history.push(match[1]);
    var bootApp = history[0] || '';
    return { major: version ? Number(version[1]) : 0,
      optIn: fs.existsSync(root + '/legacy-home-autostart-enabled'), homeEnabled: config.enabled === true,
      savedAutoLaunch: config.lgAutoLaunch, uptime: parseFloat(read('/proc/uptime')),
      attempted: fs.existsSync(marker), ready: false, appReady: false,
      bootApp: bootApp, historyChanged: history.some(function (id) { return id !== bootApp; }) };
  }
  function serverReady(cb) {
    var c = json(root + '/config.json'), port = Number(c.port) || 8080;
    var req = http.get({host: '127.0.0.1', port: port, path: '/' + (c.token ? '?k=' + encodeURIComponent(c.token) : '')}, function (res) {
      res.resume(); cb(res.statusCode === 200);
    });
    var called = false, original = cb;
    cb = function (ok) { if (!called) { called = true; original(ok); } };
    req.on('error', function () { cb(false); });
    req.setTimeout(2000, function () { req.abort(); cb(false); });
  }
  function tick() {
    var s = state(), preliminary = decide(s);
    if (!dry && preliminary !== 'wait' && preliminary !== 'launch') return finish(preliminary);
    serverReady(function (ready) {
      s.ready = ready;
      if (!ready) return again('wait');
      luna.call('com.webos.service.tvpower/power/getPowerOnReason', {}, function (r) {
        s.reason = r && r.returnValue === true ? r.reason : '';
        luna.call('com.webos.applicationManager/getForegroundAppInfo', {}, function (f) {
          s.front = f && f.returnValue === true ? f.appId : '';
          luna.call('com.webos.applicationManager/getAppInfo', {id: 'com.tvweb.home'}, function (a) {
            s.appReady = !!(a && a.returnValue === true && a.appInfo && a.appInfo.id === 'com.tvweb.home');
            var current = state();
            s.uptime = current.uptime; s.homeEnabled = current.homeEnabled; s.optIn = current.optIn;
            s.attempted = current.attempted; s.historyChanged = current.historyChanged;
            s.savedAutoLaunch = current.savedAutoLaunch;
            var action = decide(s);
            if (dry) return finish('CHECK ONLY: ' + action + '; boot=' + s.bootApp + '; front=' + s.front + '; uptime=' + s.uptime);
            if (action !== 'launch') return again(action);
            // Recheck foreground immediately before the single launch attempt.
            luna.call('com.webos.applicationManager/getForegroundAppInfo', {}, function (latest) {
              if (!latest || latest.returnValue !== true || latest.appId !== s.bootApp) return finish('foreground changed before launch');
              fs.writeFileSync(marker, 'attempted\n', {mode: 384});
              luna.call('com.webos.applicationManager/launch', {id: 'com.tvweb.home'}, function (answer) {
                finish(answer && answer.returnValue === true ? 'Home launch accepted' : 'Home launch failed; no retry');
              });
            });
          });
        });
      });
    });
  }
  function again(action) {
    if (action !== 'wait' || dry) return finish((dry ? 'CHECK ONLY: ' : '') + action);
    setTimeout(tick, 2000);
  }
  tick();
}
