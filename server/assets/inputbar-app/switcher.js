/*
 * After the wheel, or the button pressed again, moves the highlight, a click
 * is OK on it wherever the pointer rests, until the pointer is moved away: a
 * notch or a press shakes it a little.
 */
/** @type {any} */ (window).glasshouseStepped = function () {
  var x = -1, y = -1, at = null;
  // This can load after the pointer last moved: the wheel says where it is too, and a place not known yet is the next
  // one seen.
  function seen(e) {
    x = e.clientX;
    y = e.clientY;
    if (at && at.x < 0) at = { x: x, y: y };
  }
  window.addEventListener('mousemove', seen, true);
  window.addEventListener('onwheel' in document ? 'wheel' : 'mousewheel', seen, true);
  return {
    step: function () { at = { x: x, y: y }; },
    clear: function () { at = null; },
    near: function (e) { return !!at && (at.x < 0 || (Math.abs(e.clientX - at.x) <= 48 && Math.abs(e.clientY - at.y) <= 48)); }
  };
};
// Shared by Home and the Input Bar. The host owns key repeat, dismissal
// and launching because only the packaged overlay has a service bridge.
/** @type {any} */ (window).GlasshouseSwitcher = function (host) {
  var BASE = host.base, esc = host.esc, close = host.close;
  function $(id) { return document.getElementById(id); }
  // OLED care: up to 6 px either way, 2 px further every five and a half hours, so an edge or a word drawn in the same
  // place at each opening does not always light the same pixels. Read as it opens, never while it is up.
  function careShift() { var n = Math.floor(Date.now() / 198e5) % 12; return (n < 7 ? n : 12 - n) * 2 - 6; }
  var root = document.createElement('div');
  root.id = 'switcher';
  root.innerHTML = '<div id="switchTitle"><span id="switchAll"></span><span id="switchLabel"></span><span id="switchCount"></span></div><div id="switchView"><div id="switchRow"></div></div><div id="switchNote"></div>';
  (host.parent || document.body).appendChild(root);
  var all = $('switchAll'), onAll = false;
  var switchData = null, selected = 0, armed = false, busy = false;
  var stepped = /** @type {any} */ (window).glasshouseStepped();
  function clearSwitcher() {
    root.className = '';
    selected = 0;
    busy = armed = onAll = false;
    switchData = null;
    stepped.clear();
    $('switchRow').innerHTML = '';
    $('switchNote').textContent = '';
  }
  function switchFocus(index, closingApp, pointer) {
    if (!switchData || busy) return;
    var cards = switchData.cards, nodes = $('switchRow').children;
    if (!cards.length) return;
    onAll = false;
    all.className = '';
    var old = nodes[selected];
    if (old) {
      old.className = 'sc';
      if (armed) {
        old.lastChild.textContent = '\u00d7';
        old.lastElementChild.className = 'sc-close';
      }
    }
    selected = (index + cards.length) % cards.length;
    armed = !!closingApp && !!cards[selected].canClose;
    var node = nodes[selected];
    node.className = 'sc picked';
    if (armed) {
      node.lastChild.textContent = switchData.close;
      node.lastElementChild.className = 'sc-close armed';
    }
    $('switchCount').textContent = (selected + 1) + ' / ' + cards.length;
    // Moving the row under a hovering pointer would focus the next card
    // and keep scrolling until the last one.
    var offset = -400 * Math.max(0, Math.min(selected - 1, cards.length - 4));
    if (!pointer) $('switchRow').style.webkitTransform = $('switchRow').style.transform = 'translateX(' + offset + 'px)';
    $('switchNote').textContent = '';
    host.activity();
  }
  function drawSwitcher() {
    var cards = switchData.cards;
    $('switchLabel').textContent = switchData.title;
    $('switchNote').textContent = cards.length ? '' : switchData.empty;
    $('switchCount').textContent = '';
    $('switchView').style.width = Math.min(4, cards.length) * 400 + 'px';
    $('switchRow').innerHTML = cards.map(function (card, i) {
      var icon = /** @type {any} */ (window).glasshouseDevIcon;
      var symbol = card.input && icon ? icon(card, BASE) :
        card.icon ? '<img src="' + BASE + esc(card.icon) + '">' : esc(card.channel ? card.name : card.name.charAt(0));
      return '<div class="sc' + (card.channel ? ' sc-channel' : '') + '" data-i="' + i + '"><div class="sc-picture">' +
        '<div class="sc-symbol">' + symbol + '</div>' +
        (card.image ? '<img src="' + BASE + esc(card.image) + '">' : '') +
        (card.last ? '<div class="sc-last">' + esc(card.last) + '</div>' : '') +
        '</div><div class="sc-name">' + esc(card.name) + '</div>' +
        (card.canClose ? '<div class="sc-close" data-close="1">\u00d7</div>' : '') + '</div>';
    }).join('');
    all.textContent = cards.some(function (c) { return c.canClose; }) ? switchData.closeAll : '';
    all.style.display = all.textContent ? '' : 'none';
    if (root.className !== 'visible') root.style.marginLeft = careShift() + 'px';
    root.className = 'visible';
    armed = false;
    switchFocus(Math.min(selected, cards.length - 1), false);
    host.activity();
  }
  function switchChoose() {
    if (!switchData || busy) return;
    var card = switchData.cards[selected];
    if (!card) return close();
    if (!armed && !onAll) return host.launch(card);
    var bulk = onAll;
    var data = switchData;
    busy = true;
    host.pause();
    var x = new XMLHttpRequest();
    x.open('POST', BASE + '/api/home/switcher/close', true);
    x.timeout = 6000;
    x.setRequestHeader('Content-Type', 'application/json');
    x.onload = x.onerror = x.ontimeout = function () {
      if (switchData !== data) return;
      busy = false;
      var result;
      try { result = JSON.parse(x.responseText); } catch (e) {}
      if (result && result.ok) {
        if (bulk) return close(true);
        data.cards.splice(selected, 1);
        if (!data.cards.length) return close();
        drawSwitcher();
      } else {
        switchFocus(selected, false);
        $('switchNote').textContent = data.failed;
      }
    };
    x.send(JSON.stringify(bulk ? { ids: data.cards.filter(function (c) {
      return c.canClose;
    }).map(function (c) { return c.id; }) } : { id: card.id }));
  }
  function switchKey(key) {
    if (key === 461 || key === 8 || key === 27) {
      if ((armed || onAll) && !busy) switchFocus(selected, false);
      else close();
    } else if (key === 38 && !armed) selectAll();
    else if (key === 39 || key === 37) switchFocus(selected + (key === 39 ? 1 : -1), false);
    else if (key === 40 || key === 38) switchFocus(selected, key === 40 && !onAll);
    else if (key === 13) switchChoose();
  }
  $('switchRow').addEventListener('error', function (e) {
    var image = /** @type {HTMLElement} */ (e.target);
    if (image.tagName !== 'IMG') return;
    image.style.display = 'none';
    var parent = image.parentElement;
    if (parent && parent.className === 'sc-symbol') parent.textContent = parent.parentNode.nextSibling.textContent.charAt(0);
  }, true);
  function switchPointer(e) {
    if (!switchData || busy || (host.pointerOff && host.pointerOff())) return;
    // The row moving brings another card under a still pointer.
    if (stepped.near(e)) {
      if (e.type === 'click') { e.stopPropagation(); switchChoose(); }
      return;
    }
    var idx = tileIndex(e.target, $('switchRow'));
    if (idx === null) return;
    var onClose = e.target.getAttribute('data-close') === '1';
    if (onAll || idx !== selected || onClose !== armed) switchFocus(idx, onClose, true);
    if (e.type === 'click') { e.stopPropagation(); switchChoose(); }
  }
  $('switchRow').addEventListener('mouseover', switchPointer);
  $('switchRow').addEventListener('click', switchPointer);
  function tileIndex(target, root) {
    var el = target;
    while (el && el !== root && !el.getAttribute('data-i')) el = el.parentNode;
    return el && el !== root ? +el.getAttribute('data-i') : null;
  }

  function selectAll() {
    if (!switchData || busy || !all.textContent) return;
    switchFocus(selected, false);
    onAll = true;
    $('switchRow').children[selected].className = 'sc';
    all.className = 'picked';
  }
  all.addEventListener('mouseover', function (e) {
    if (!stepped.near(e) && (!host.pointerOff || !host.pointerOff())) selectAll();
  });
  all.addEventListener('click', function (e) {
    if (host.pointerOff && host.pointerOff()) return;
    e.stopPropagation();
    if (stepped.near(e)) return switchChoose();
    selectAll();
    if (onAll) switchChoose();
  });
  return {
    show: function (data) { switchData = data; drawSwitcher(); },
    clear: clearSwitcher, key: switchKey,
    step: function (step) { switchFocus(selected + (step > 0 ? 1 : -1), false); stepped.step(); },
    // A click the cards did not take: off the switcher, it closes it.
    click: function (e) {
      if (!switchData) return;
      if (stepped.near(e)) return switchChoose();
      if (!root.contains(e.target)) close();
    }
  };
};
