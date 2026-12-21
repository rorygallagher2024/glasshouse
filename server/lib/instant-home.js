'use strict';
// Only the CX build measured with the standalone launcher. The worker
// independently checks the exact QML before touching the display.
var fs = require('fs');
var child = require('child_process');
var children = require('./children');
var dir = '/run/tvweb-instant';
var delegate = '/usr/lib/qml/WebOSCompositor/views/fullscreen/StarfishFullscreenDelegate.qml';
var digest = '12daabfa2e0f36f0f478e340214fd79d6278cf2fcfe1aa905983fa0acbcd43eb';
var busy = false;
var lastReady = '';

function noteFrame(body) {
  if (body && body.boot && body.boot.firstFrame && read(dir + '/state') === 'pending') {
    lastReady = read(dir + '/trial');
  }
}

function read(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { return ''; }
}

function compatible(device) {
  return !!device && device.model === 'OLED55CX6LA' && device.sw_version === '04.64.00';
}

function available(config) {
  if (!compatible(config.device)) return false;
  try {
    return /^webOS TV 5\.6\.2\b/.test(read('/etc/issue')) && fs.existsSync('/usr/bin/systemd-run') &&
      require('crypto').createHash('sha256').update(fs.readFileSync(delegate)).digest('hex') === digest;
  } catch (e) { return false; }
}

function status(config) {
  if (!config || !compatible(config.device)) return null;
  var state = read(dir + '/state');
  if (state === 'on' && read('/proc/' + read(dir + '/pid') + '/comm') !== 'surface-manager') state = 'off';
  if ((!state || state === 'off') && !available(config)) return null;
  var trial = read(dir + '/trial');
  return { state: state || 'off', trial: trial, ready: !!trial && trial === lastReady };
}

function allowed(state, action, front, sameTrial) {
  if (!sameTrial) return false;
  if (action === 'try') return front && (state === 'off' || state === 'failed');
  if (action === 'keep') return front && state === 'pending';
  return action === 'off' && (state === 'pending' || (front && state === 'on'));
}

// LG's Node 8 can abort a fork from a socket callback. Use the same
// queue as Luna and retry a child that died before reaching systemd.
function startWorker(trial, action, done, retried) {
  children.launch(function () {
    child.execFile('/usr/bin/systemd-run', ['--unit=tvweb-instant-' + trial, '/bin/sh', dir + '/worker', action], function (err) {
      if (!retried && children.diedEarly(err)) return startWorker(trial, action, done, true);
      done(err);
    });
  });
}

function change(config, body, front, reply) {
  var st = status(config);
  var reject = function () { reply({ ok: false }); };
  if (!st || busy || !body || !allowed(st.state, body.action, front, st.trial === body.trial)) return reject();
  try {
    if (st.state === 'pending') {
      if (body.action === 'keep' && !st.ready) return reject();
      fs.writeFileSync(dir + (body.action === 'keep' ? '/keep' : '/cancel'), '1');
      return reply({ ok: true });
    }
    if (body.action === 'try' && !available(config)) return reject();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, 448);
    var trial = require('crypto').randomBytes(12).toString('hex');
    ['keep', 'cancel'].forEach(function (f) {
      if (fs.existsSync(dir + '/' + f)) fs.unlinkSync(dir + '/' + f);
    });
    fs.writeFileSync(dir + '/trial', trial);
    fs.writeFileSync(dir + '/worker', fs.readFileSync(__dirname + '/instant-home.sh'));
    fs.writeFileSync(dir + '/state', body.action === 'try' ? 'starting' : 'restoring');
    busy = true;
    startWorker(trial, body.action, function (err) {
      busy = false;
      if (err) {
        fs.writeFileSync(dir + '/state', st.state);
        return reject();
      }
      reply({ ok: true });
    });
  } catch (e) { busy = false; reject(); }
}

module.exports = { noteFrame: noteFrame, status: status, change: change, compatible: compatible, allowed: allowed };
