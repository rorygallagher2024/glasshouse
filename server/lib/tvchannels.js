/*
 * lib/tvchannels.js - the TV's own channels for Home Assistant
 *
 * The channels the TV found by aerial, satellite or cable, as the options of
 * one select: "101 BBC One HD", the number first as on the TV. LG Channels,
 * which have no tuner behind them, are left out, and so is what the TV hides
 * (lib/home's channelList). Home Assistant wants every option different, so
 * one that comes twice has its place in the list after it.
 *
 * The list is read when the bridge connects and when the TV names a channel
 * that is not in it, as after a retune: never on a timer.
 *
 * Strict ES5: runs on node 0.10.
 */
'use strict';

// Every option is in the one retained message that announces the select.
var MAX = 1000;
// An empty answer while the TV starts is asked again, this often and this many times.
var RETRY_MS = 60000;
var RETRIES = 3;
// A channel the list lacks has it read again, no more often than this.
var REREAD_MS = 600000;

var home = null;
var iptv = null;
/** @type {function(): void} */
var changedFn = function () {};
var nowMs = Date.now;
var retryMs = RETRY_MS;
/** @type {{ id: string, number: string, name: string, label: string }[]} */
var list = [];
var known = false;
var readAt = 0;
var reading = false;
var tries = 0;
var timer = null;

/**
 * @param {{ home: any, iptv?: any, onList?: function(): void, now?: function(): number, retryMs?: number }} opts
 */
function init(opts) {
  home = opts.home;
  iptv = opts.iptv || null;
  changedFn = opts.onList || function () {};
  nowMs = opts.now || Date.now;
  retryMs = opts.retryMs || RETRY_MS;
  list = [];
  known = false;
  readAt = 0;
  reading = false;
  tries = 0;
  clearTimeout(timer);
  timer = null;
}

function labelled(channels) {
  var seen = {}, out = [];
  channels.forEach(function (c) {
    if (c.ip || out.length >= MAX) return;
    var label = ((c.number ? c.number + ' ' : '') + (c.name || '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!label) return;
    // "None" is how a select is told it has no choice.
    if (label === 'None' || seen.hasOwnProperty(label)) label += ' (' + (out.length + 1) + ')';
    seen[label] = true;
    out.push({ id: c.id, number: c.number, name: c.name, label: label });
  });
  return out;
}

// Reads the list from the TV and says so where it changed.
function read() {
  if (reading || !home) return;
  reading = true;
  clearTimeout(timer);
  timer = null;
  readAt = nowMs();
  home.tvChannels(function (channels) {
    reading = false;
    if (!channels || !channels.length) {
      if (++tries <= RETRIES) {
        timer = setTimeout(read, retryMs);
        if (timer.unref) timer.unref();
        return;
      }
      // Asked often enough: the TV has none, unless it did not answer at all.
      if (!channels) return;
    }
    tries = 0;
    var next = labelled(channels), changed = !known || JSON.stringify(next) !== JSON.stringify(list);
    list = next;
    known = true;
    if (changed) changedFn();
  });
}

function find(test) {
  for (var i = 0; i < list.length; i++) if (test(list[i])) return list[i];
  return null;
}

// The id of the channel on the screen, in LG's Live TV or in Glasshouse, or null.
function currentId() {
  var playing = iptv && iptv.nowPlaying();
  if (playing) return playing.pl === iptv.tunerId ? iptv.tunerChannelId(playing.id) : null;
  return home ? home.liveChannel() : null;
}

// What the select shows: the channel's option, or "None" with no channel on.
function state() {
  var id = currentId();
  if (!id) return 'None';
  var hit = find(function (c) { return c.id === id; });
  if (hit) return hit.label;
  if (nowMs() - readAt > REREAD_MS || nowMs() < readAt) read();
  return 'None';
}

// The channel meant by an option, a number, a name or the TV's own id, in that order.
function match(value) {
  var want = String(value == null ? '' : value).replace(/\s+/g, ' ').trim(), low = want.toLowerCase();
  if (!want) return null;
  return find(function (c) { return c.label === want; }) || find(function (c) { return c.number === want; }) ||
    find(function (c) { return (c.name || '').toLowerCase() === low; }) || find(function (c) { return c.id === want; });
}

// Puts a channel on, in Glasshouse where the owner chose to watch them there; cb({ ok, error }).
function tune(value, openInLg, cb) {
  var c = match(value);
  if (!c) return cb({ ok: false, error: 'no channel ' + JSON.stringify(String(value).slice(0, 80)) });
  var item = iptv && iptv.tunerHereItem ? iptv.tunerHereItem(c.id) : null;
  if (!item) return openInLg(c.id, cb);
  var cut = item.indexOf(':');
  home.playChannel(item.slice(0, cut), item.slice(cut + 1), cb);
}

module.exports = {
  init: init, read: read, state: state, match: match, tune: tune,
  options: function () { return list.map(function (c) { return c.label; }); },
  // Whether the TV has said what it has, for a select to be taken away again.
  known: function () { return known; }
};
