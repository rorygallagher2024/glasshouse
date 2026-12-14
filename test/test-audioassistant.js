'use strict';
var assert = require('assert');
var Events = require('events').EventEmitter;
var aa = require('../server/lib/audioassistant');
var prompt, child, starts = 0, busy = false, playing = false;
var now = Date.now;
var clock = now();
Date.now = function () { return clock; };
aa.init({
  supported: true, launch: function (fn) { fn(); },
  voiceBusy: function () { return busy; },
  ask: {
    busy: function () { return false; },
    ask: function (q, cb) { prompt = q; cb({ok:true}); },
    close: function (id) { aa.onAskEvent({id:id,event_type:'closed'}); },
    progress: function () {}
  },
  audio: { status: function (cb) { cb({ live:{inputActive:playing}, outputName:'ARC' }); } },
  spawn: function (bin, args) {
    starts++;
    assert.strictEqual(bin,'/usr/bin/python');
    child = new Events();
    child.stdout = new Events();
    child.check = args[2];
    return child;
  }
});
function start(action) {
  clock += 6000;
  assert.ok(aa.request(action));
  assert.strictEqual(prompt.options[0].id,'no');
}
function approve() {
  assert.ok(aa.onAskEvent({id:prompt.id,event_type:'answer',choice:'start'}));
}
function complete() {
  child.stdout.emit('data','OPEN\nCLO');
  assert.strictEqual(aa.status().phase,'listening');
  child.stdout.emit('data','SED\nRESULT {"value":15,"values":[1]}\n');
  child.emit('close',0);
}
assert.ok(!aa.request('../file'));
start('all');
assert.ok(!aa.onAskEvent({id:'unrelated',event_type:'answer',choice:'start'}));
aa.onAskEvent({id:prompt.id,event_type:'timeout'});
assert.strictEqual(starts,0);
start('sweep');
aa.request('stop');
assert.strictEqual(starts,0);
playing=true;
start('sweep');
approve();
assert.strictEqual(aa.status().phase,'occupied');
playing=false;
start('all');
approve();
assert.strictEqual(child.check,'sweep');
assert.ok(aa.usingRemote());
assert.ok(!aa.request('sides'));
complete();
assert.strictEqual(child.check,'warm');
child.stdout.emit('data','wake\n');
child.emit('close',1);
assert.strictEqual(aa.status().phase,'wake');
assert.strictEqual(aa.status().results.sweep.value,15);
start('resume');
approve();
assert.strictEqual(child.check,'warm');
aa.request('stop');
complete();
assert.strictEqual(aa.status().phase,'stopped');
start('sweep');
approve();
complete();
assert.strictEqual(aa.status().previous.sweep.value,15);
assert.strictEqual(aa.status().phase,'done');
busy=true;
clock+=6000;
assert.ok(!aa.request('sides'));
Date.now=now;
console.log('Audio assistant approval, isolation, capture, resume and comparison passed.');
