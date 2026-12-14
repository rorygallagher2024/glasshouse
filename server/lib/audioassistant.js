'use strict';
// Only the TV's token-bound question can authorise a batch. Keep two sets of
// numbers in RAM. No microphone stream or recording is exposed over HTTP.
var fs = require('fs');
var crypto = require('crypto');
var path = require('path');
var children = require('./children');
var spawn = require('child_process').spawn;
var msg = require('./say').msg;
var checks = ['sweep', 'warm', 'sides', 'decay', 'timing'];
var opts;
var job = null;
var results = {};
var previous = {};
var phase = 'ready';
var lastRequest = 0;
var supported = false;

function init(o) {
  opts = o;
  supported = o.supported !== undefined ? o.supported :
    parseInt(process.versions.node, 10) >= 8 &&
    ['/usr/sbin/voiceinput','/usr/bin/python','/usr/bin/node','/usr/bin/pacat',
      '/usr/bin/parec','/usr/bin/pactl','/proc/lgtv-driver/audio/sndout',
      path.join(__dirname, 'audioassistant.py')].every(function (p) { return fs.existsSync(p); });
}

function status() {
  return { supported: supported, busy: !!job, phase: phase, active: job ? job.names[job.index] : '',
    results: results, previous: previous, stopping: !!(job && job.stop) };
}

function show(state, message) {
  opts.ask.progress(job.id, { title: msg('srv.aa.title', 'Audio assistant'),
    message: message, state: state, step: job.index + 1, steps: job.names.length });
}

function finish(reason) {
  phase = reason;
  if (job.allowed) show(reason === 'done' ? 'done' : 'failed', reason === 'done' ?
    msg('srv.aa.done', 'Checks complete. View the report under Audio.') :
    msg('srv.aa.ended', 'Checks stopped. See Audio for details.'));
  job = null;
}

function next() {
  if (job.stop) return finish('stopped');
  if (job.index === job.names.length) return finish('done');
  if (opts.voiceBusy()) return finish('occupied');
  phase = 'preparing';
  show('working', msg('srv.aa.setting', 'Keep the remote still. Preparing the next check.'));
  var current = job;
  opts.audio.status(function (st) {
    if (job !== current) return;
    if (job.stop) return finish('stopped');
    if (!st || !st.live || st.live.inputActive || st.live.input) return finish('occupied');
    (opts.launch || children.launch)(function () {
      if (job !== current) return;
      if (job.stop) return finish('stopped');
      if (opts.voiceBusy()) return finish('occupied');
      measure(job.names[job.index], st.outputName || '');
    });
  }, true);
}

function measure(name, output) {
  var proc;
  try {
    proc = (opts.spawn || spawn)('/usr/bin/python', ['-u', path.join(__dirname, 'audioassistant.py'), name],
      { stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) { return finish('failed'); }
  var timeout = setTimeout(function () { proc.kill(); }, 35000);
  var buffer = '', reason = 'failed', reading = null;
  proc.on('error', function () { reason = 'failed'; });
  proc.stdout.on('data', function (data) {
    buffer += data.toString();
    var lines = buffer.split('\n');
    buffer = lines.pop();
    lines.forEach(function (line) {
      if (line === 'OPEN') {
        phase = 'listening';
        show('working', msg('srv.aa.listening', 'Remote microphone active. Keep the room quiet.'));
      }
      if (line === 'CLOSED') {
        phase = 'analysing';
        show('working', msg('srv.aa.analysing', 'Microphone released. Checking the sound.'));
      }
      if (/^(wake|quiet|occupied|disabled|interrupted|mixed)$/.test(line)) reason = line;
      if (line.indexOf('RESULT ') === 0) {
        try { reading = JSON.parse(line.slice(7)); } catch (e) { reading = null; }
      }
    });
  });
  proc.once('close', function (code) {
    clearTimeout(timeout);
    if (code !== 0 || !reading || !Array.isArray(reading.values)) return finish(reason);
    reading.output = output;
    reading.time = Date.now();
    if (results[name]) previous[name] = results[name];
    results[name] = reading;
    job.index++;
    next();
  });
}

function request(action) {
  if (action === 'stop' && job) {
    if (!job.allowed) opts.ask.close(job.id);
    else job.stop = true;
    return true;
  }
  if (!supported || job || opts.ask.busy() || opts.voiceBusy() || Date.now() - lastRequest < 5000) return false;
  var names = action === 'all' ? checks : checks.indexOf(action) >= 0 ? [action] : [];
  if (action === 'resume') names = checks.filter(function (key) { return !results[key]; });
  if (!names.length) return false;
  lastRequest = Date.now();
  var id = 'audio-' + crypto.randomBytes(10).toString('hex');
  job = { id: id, names: names, index: 0, allowed: false, stop: false };
  phase = 'confirm';
  opts.ask.ask({ id: id, title: msg('srv.aa.ask', 'Allow an audio check?'),
    message: msg('srv.aa.consent', 'Play tones and use the Magic Remote microphone for up to five checks? Audio stays on this TV. Set the remote down after approval.'),
    timeout: 60, options: [{id:'no',label:msg('srv.aa.cancel', 'Cancel')},
      {id:'start',label:msg('srv.aa.start', 'Start checks')}] }, function (r) {
    if (!r.ok && job && job.id === id && !job.allowed) finish('failed');
  });
  return true;
}

function onAskEvent(ev) {
  if (!job || ev.id !== job.id || job.allowed) return false;
  if (ev.event_type !== 'answer' || ev.choice !== 'start') finish('cancelled');
  else {
    job.allowed = true;
    if (job.names === checks) {
      Object.keys(results).forEach(function (key) { previous[key] = results[key]; });
      results = {};
    }
    next();
  }
  return true;
}

module.exports = { init: init, status: status, request: request, onAskEvent: onAskEvent,
  usingRemote: function () { return !!(job && job.allowed); } };
