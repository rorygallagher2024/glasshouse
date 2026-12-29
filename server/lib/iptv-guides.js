'use strict';
/*
 * lib/iptv-guides.js - which guide entry a channel's programmes come from,
 * where the owner chose it, and the list of the guides' channels to choose
 * from
 *
 * lib/iptv-parse matches a channel to its guide by ID and name. Where the two
 * have nothing in common, or two channels share a name, the owner says which
 * entry it is, or hides its programmes. A choice is kept with the lineup
 * (selection.json guides, by channel as its names are), so it follows the
 * channel when the provider changes its name or a token in its link:
 *   { feed, id, name }  an entry: the guide it is in (feedOf), as an ID is
 *                       local to its guide, and its name, to show and to
 *                       find it by once its ID or the guide's link changes
 *   { off: true }       its programmes are not shown
 *
 * Pure functions, for the server and its worker.
 *
 * Strict ES5: runs on node 0.12.
 */
var parse = require('./iptv-parse');

var FEED_RE = /^[0-9a-f]{12}$/;
var ID_MAX = 200;
var NAME_MAX = 80;
// The entries listed at a time, and those suggested for a channel.
var PAGE = 100;
var CLOSE_MAX = 8;
// How alike two names are to be suggested: half their words shared.
var CLOSE_MIN = 0.5;
// Words many channels share: a country, or that it is a channel at all.
var COMMON = /^(?:tv|channel|the|[a-z]{2})$/;

// A guide by its address, the same whatever login it has in it.
function feedOf(url) {
  return parse.sha1(String(url || '').replace(/^(https?:\/\/)[^\/?#@]*@/i, '$1').replace(/([?&](?:username|password)=)[^&#]*/gi, '$1')).slice(0, 12);
}

// Whether an entry can be listed and chosen: one whose ID a line of guides.tsv cannot hold as it is would never be found again.
function idFits(id) { return !!id && parse.cell(id, ID_MAX) === id; }

// A choice as it is kept, or null where it is not one.
function clean(v) {
  if (!v || typeof v !== 'object') return null;
  if (v.off === true) return { off: true };
  var name = parse.cell(v.name, NAME_MAX);
  return idFits(v.id) && name && FEED_RE.test(v.feed) ? { feed: String(v.feed), id: v.id, name: name } : null;
}

// A chosen entry in a word; '' for a channel matched by itself, hidden or not.
function tagOf(choice) { return choice && choice.id ? choice.feed + '|' + choice.id : ''; }

// What an entry is called: its first name that is more than a channel number.
function titleOf(c) {
  return parse.cell(c.names.filter(function (n) { return /\D/.test(n); })[0] || c.names[0] || c.id, NAME_MAX);
}

// A name's words. "+1" is one of them: it is another channel.
function wordsOf(name) {
  return parse.bareName(parse.withoutListNotes(name)).replace(/\+(?=\d)/g, ' plus').split(/[^a-z0-9\u0100-\uffff]+/).filter(Boolean);
}

// How alike two names are by their words: 1 for the same ones, 0 for none, or none but common ones where a has others.
function likeness(a, b) {
  function shared(w) { return b.indexOf(w) !== -1; }
  var telling = a.filter(function (w) { return !COMMON.test(w); });
  if (!a.length || !b.length || (telling.length && !telling.some(shared))) return 0;
  return 2 * a.filter(shared).length / (a.length + b.length);
}

// The first max entries of a list, the likest and then by name.
function first(list, max) {
  return list.sort(function (a, b) {
    return b.like - a.like || (a.folded < b.folded ? -1 : a.folded > b.folded ? 1 : a.at - b.at);
  }).slice(0, max);
}

/*
 * Reads the guides' entries one at a time and lists them by name, or with q
 * those with every word of it in their name, or starting one in their ID: a
 * page from the entry at from. With no q, the first page has those named most
 * like the channel too. { add({ feed, id, name }), result() }. guides.tsv can
 * hold tens of thousands, so each list is cut to what it needs as it grows.
 */
function finder(q, name, from) {
  var asked = parse.fold(q).split(/\s+/).filter(Boolean).slice(0, 6), words = wordsOf(asked.length ? q : name);
  var list = [], close = [], total = 0;
  function out(e) { return { feed: e.feed, id: e.id, name: e.name }; }
  function keep(all, max, e, like, folded) {
    all.push({ feed: e.feed, id: e.id, name: e.name, folded: folded, like: like, at: total });
    return all.length < max * 4 ? all : first(all, max);
  }
  return {
    add: function (e) {
      var folded = parse.fold(e.name), id = ' ' + parse.fold(e.id).replace(/[^a-z0-9\u0100-\uffff]+/g, ' ');
      if (!asked.every(function (w) { return folded.indexOf(w) !== -1 || id.indexOf(' ' + w) !== -1; })) return;
      var like = asked.length || !from ? likeness(words, wordsOf(e.name)) : 0;
      list = keep(list, from + PAGE, e, asked.length ? like : 0, folded);
      if (!asked.length && like >= CLOSE_MIN) close = keep(close, CLOSE_MAX, e, like, folded);
      total++;
    },
    result: function () { return { total: total, close: first(close, CLOSE_MAX).map(out), channels: first(list, from + PAGE).slice(from).map(out) }; }
  };
}

module.exports = { feedOf: feedOf, idFits: idFits, clean: clean, tagOf: tagOf, titleOf: titleOf, finder: finder };
