// Run the reading selection from the saver against the TV fixtures without Qt.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var qml = fs.readFileSync(path.join(__dirname, '../server/assets/screensavers/vitals/main.qml'), 'utf8');
// Node 0.10 copies vm globals. Keep the functions and the list they replace
// in one closure so the assertions see each refresh.
var readings = qml.slice(qml.indexOf('function known('), qml.indexOf('function poll('));
var state = new Function(
  'var pages = [], changing = 0, modelName, runtime;\n' + readings +
  '\nreturn { collect: collect, get pages() { return pages; },' +
  ' rotate: function (slot) { changing = slot; rotateReading(); } };'
)();
function titles() {
  return state.pages.map(function (page) { return page.title; }).join(',');
}
var data = require('./fixtures/stats-c4-webos9.json');
state.collect(data);
assert.strictEqual(titles().split(',').slice(0, 6).join(','), 'OLED panel,Processor,Memory,Network,Picture,Remote battery');
var size = state.pages.length;
assert.ok(size > 6);
for (var i = 0; i < size * 6; i++) {
  var before = titles().split(',');
  state.rotate(i % 6);
  var after = titles();
  assert.strictEqual(after.split(',')[i % 6], before[6]);
  assert.strictEqual(after.split(',').sort().join(','), before.sort().join(','));
  state.collect(data);
  assert.strictEqual(titles(), after);
}
state.collect({});
assert.strictEqual(state.pages.length, 0);
state.collect({ load: 0, volume: 0, remote: { battery: 0 } });
state.rotate(0);
assert.strictEqual(titles(), 'Processor,Remote battery');
assert.strictEqual(state.pages[1].value, '0%');
state.collect(require('./fixtures/stats-b8-webos4.json'));
assert.strictEqual(titles().indexOf('Remote battery'), -1);
assert.ok(titles().indexOf('Sound') !== -1);

// Panel vitals (tiles): its functions, with the window they set stood in for.
var tilesQml = fs.readFileSync(path.join(__dirname, '../server/assets/screensavers/vitals-tiles/main.qml'), 'utf8');
var tiles = new Function(
  'win',
  tilesQml.slice(tilesQml.indexOf('function two('), tilesQml.indexOf('function poll(')) +
  '\nreturn { collect: collect, deal: assignDeckForLayout, pick: pickUnusedCard, wide: isSlotWide, card: getSlotCard, set: setSlotCard };'
);
[require('./fixtures/stats-c4-webos9.json'), require('./fixtures/stats-b8-webos4.json'), {}].forEach(function (stats) {
  var win = { layoutPerm: 0, nextWideIdx: 2, nextStdIdx: 4, statsRev: 0,
    wideDeck: ['panel', 'signal', 'memwide'], stdDeck: ['silicon', 'remote', 'cpu', 'memory', 'network', 'uptime'] };
  var t = tiles(win);
  function check(when) {
    var seen = {};
    for (var slot = 0; slot < 6; slot++) {
      var card = t.card(slot);
      assert.ok(!seen[card], card + ' is on two tiles ' + when);
      assert.ok((t.wide(slot) ? win.wideDeck : win.stdDeck).indexOf(card) !== -1, card + ' does not fit its tile ' + when);
      seen[card] = true;
    }
  }
  t.deal();
  t.collect(stats);
  assert.strictEqual(win.statsRev, 1, 'the readings were taken in');
  for (var turn = 0; turn < 36; turn++) {
    var slot = turn % 6, wide = t.wide(slot);
    var next = t.pick(wide ? win.wideDeck : win.stdDeck, wide ? win.nextWideIdx : win.nextStdIdx, -1);
    if (wide) win.nextWideIdx = next.nextIdx; else win.nextStdIdx = next.nextIdx;
    t.set(slot, next.card);
    check('after turn ' + turn);
    if (slot === 5) { win.layoutPerm = (win.layoutPerm + 1) % 3; t.deal(); check('after moving'); }
  }
});
console.log('Panel vitals rotates unique readings and adapts to missing sensors.');
