'use strict';
/*
 * lib/iptv-guides: the guide entry chosen for a channel as it is kept, and the
 * list of the guides' channels to choose from.
 */
var assert = require('assert');
var guides = require('../server/lib/iptv-guides');

var FEED = guides.feedOf('https://epg.test/uk.xml');
assert.ok(/^[0-9a-f]{12}$/.test(FEED));
assert.equal(guides.feedOf('http://panel.test/xmltv.php?username=a&password=b'), guides.feedOf('http://panel.test/xmltv.php?username=a&password=new'),
  'a new password is the same guide');
assert.equal(guides.feedOf('https://a:b@epg.test/uk.xml'), FEED);
assert.notEqual(guides.feedOf('https://epg.test/epg?country=de'), guides.feedOf('https://epg.test/epg?country=gb'));

assert.deepEqual(guides.clean({ feed: FEED, id: 'BBCNewsChannel.uk', name: 'UK - BBC News Channel', other: 1 }),
  { feed: FEED, id: 'BBCNewsChannel.uk', name: 'UK - BBC News Channel' });
assert.deepEqual(guides.clean({ off: true, id: 'x' }), { off: true });
[null, 'off', {}, { off: 1 }, { feed: FEED, id: 'x' }, { feed: FEED, id: '', name: 'Quay' }, { feed: 'zz', id: 'x', name: 'Quay' }, { feed: FEED, id: 'a\nb', name: 'Quay' },
  { feed: FEED, id: new Array(202).join('x'), name: 'Quay' }].forEach(function (bad) { assert.strictEqual(guides.clean(bad), null, JSON.stringify(bad)); });
console.log('  ✓ a choice is an entry of one guide or hidden, and anything else is dropped');

assert.equal(guides.titleOf({ id: 'x', names: ['101', '101 PIER', 'Pier News'] }), '101 PIER', 'more than its number');
assert.equal(guides.titleOf({ id: 'x', names: ['101'] }), '101');
assert.equal(guides.titleOf({ id: 'x', names: [] }), 'x');

function find(q, name, list, from) {
  var f = guides.finder(q, name, from || 0);
  list.forEach(function (e, i) { f.add({ feed: FEED, id: e[1] || 'id' + i, name: e[0] }); });
  return f.result();
}
function names(list) { return list.map(function (e) { return e.name; }); }
function close(name, list) { return names(find('', name, list).close); }
function search(q, list) { return names(find(q, '', list).channels); }
var LIST = [['UK - BBC One'], ['UK - BBC News Channel', 'BBCNewsChannel.uk'], ['DE - CNN International'], ['CURIOSITY Now'], ['UK - ITV1 +1'], ['UK - ITV1'], ['Red Bull TV'], ['Red Bull TV Motorsport']];
assert.equal(close('BBC News', LIST)[0], 'UK - BBC News Channel');
assert.deepEqual(close('CNN International', LIST), ['DE - CNN International']);
assert.deepEqual(close('Curiosity NOW EN (1080p) [Geo-blocked]', LIST), ['CURIOSITY Now']);
assert.deepEqual(close('Red Bull TV DE (1080p)', LIST.concat([['Zee TV HD DE']])), ['Red Bull TV', 'Red Bull TV Motorsport'], 'more in common than TV and a country');
assert.deepEqual(close('RT', [['UK - RT'], ['Quay']]), ['UK - RT'], 'a name of two letters is one all the same');
assert.equal(close('ITV1 HD', LIST)[0], 'UK - ITV1', 'quality marks do not count');
assert.equal(close('ITV 1 (720p)', [['ITV +1'], ['ITV 1']])[0], 'ITV 1', 'an hour later is another channel');
assert.deepEqual(close('Harbour Kids', [['Quay Kids'], ['Lantern']]), ['Quay Kids'], 'half the words');
assert.deepEqual(close('Lighthouse', LIST), []);
console.log('  ✓ the entries suggested are those named most like the channel');

assert.deepEqual(search('news chan', LIST), ['UK - BBC News Channel'], 'every word, whole or not');
assert.deepEqual(search('bbcnews', LIST), ['UK - BBC News Channel'], 'the start of a word in its ID too');
assert.deepEqual(search('bbc', [['Pop', 'GBBBC2800001'], ['Quay', 'uk.bbc.one']]), ['Quay'], 'not letters in the middle of one');
assert.deepEqual(search('red bull', LIST), ['Red Bull TV', 'Red Bull TV Motorsport'], 'the closest first');
assert.deepEqual(search('t\u00e9l\u00e9', [['TELE 5'], ['T\u00e9l\u00e9 Lyon']]).sort(), ['TELE 5', 'T\u00e9l\u00e9 Lyon'], 'accents aside');
var none = find('lighthouse', 'BBC News', LIST);
assert.deepEqual([none.total, none.close, none.channels], [0, [], []]);
console.log('  ✓ a search finds every word in a name, or starting one in an ID, the closest name first');

var many = [];
for (var i = 0; i < 5000; i++) many.push(['Quay ' + (10000 + (i * 7919) % 5000)]);
many.push(['\u00c9toile'], ['Harbour']);
var first = find('', 'Harbour', many), pages = [first, find('', 'Harbour', many, 100), find('', 'Harbour', many, 5000)];
assert.deepEqual(names(first.close), ['Harbour']);
assert.deepEqual(names(first.channels.slice(0, 3)), ['\u00c9toile', 'Harbour', 'Quay 10000'], 'by name, accents aside, whatever order the guide has');
assert.deepEqual(pages.map(function (r) { return [r.total, r.channels.length, r.close.length]; }), [[5002, 100, 1], [5002, 100, 0], [5002, 2, 0]]);
assert.equal(pages[1].channels[0].name, 'Quay 10098', 'the next page follows on');
assert.equal(find('quay', '', many).total, 5000);
console.log('  ✓ every entry is listed by name, a page at a time');
console.log('ALL test-iptv-guides.js assertions passed!');
