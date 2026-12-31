/*
 * Dragging a list into order by the grip on each row or card, with a mouse or
 * a finger alike, where the browser's own drag events would leave a phone
 * behind. The others move aside to show where it would go. The arrow buttons
 * beside the grip do the same from a keyboard.
 *
 * The list has data-drag-list, its name, and data-drag-axis="y" where the rows
 * are under one another rather than a grid. What can be moved has data-drag-id,
 * and data-drag-group where it can only go among its own. dragList() names what
 * to do with a drop, which happens once, when the grip is let go.
 */
const DRAG_GRIP_SVG = '<svg viewBox="0 0 16 16" width="14" height="16" aria-hidden="true"><circle cx="5" cy="4" r="1.4" fill="currentColor"/><circle cx="11" cy="4" r="1.4" fill="currentColor"/><circle cx="5" cy="8" r="1.4" fill="currentColor"/><circle cx="11" cy="8" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="11" cy="12" r="1.4" fill="currentColor"/></svg>';
const dragLists = {};
let dragNow = null;

// drop(id, targetId, after): the one moved, and the side of the other it goes on.
function dragList(name, drop) { dragLists[name] = drop; }

function dragGrip(on) { return `<span class="drag-grip${on ? '' : ' off'}">${DRAG_GRIP_SVG}</span>`; }

// The list with the drop made in it, or null where that changes nothing. key: an item's data-drag-id, itself unless given.
function orderAfterDrop(items, id, targetId, after, key) {
  key = key || (x => x);
  const from = items.findIndex(x => key(x) === id);
  if (from < 0 || id === targetId) return null;
  const next = items.slice();
  const moved = next.splice(from, 1)[0];
  const at = next.findIndex(x => key(x) === targetId);
  next.splice(at < 0 ? next.length : at + (after ? 1 : 0), 0, moved);
  return next.every((x, i) => x === items[i]) ? null : next;
}

function dragStart(e) {
  const grip = e.target.closest && e.target.closest('.drag-grip');
  if (!grip || grip.classList.contains('off') || e.button !== 0 || dragNow) return;
  const item = grip.closest('[data-drag-id]'), list = grip.closest('[data-drag-list]');
  if (!item || !list || !dragLists[list.dataset.dragList]) return;
  e.preventDefault();
  let box = list.parentElement;
  while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
  if (box === document.body || box === document.documentElement) box = null;
  // Where everything is before anything moves: these stay the places to drop it on.
  const items = [...list.querySelectorAll('[data-drag-id]')].filter(x => x.dataset.dragGroup === item.dataset.dragGroup && x.offsetWidth);
  const places = items.map(x => { const r = x.getBoundingClientRect(), up = dragScrolled(box); return { left: r.left, right: r.right, top: r.top + up, bottom: r.bottom + up }; });
  const from = items.indexOf(item);
  dragNow = {
    item, items, places, from, to: from, list, box, pointerId: e.pointerId, down: list.dataset.dragAxis === 'y',
    x: e.clientX, y: e.clientY, fromX: e.clientX, fromY: e.clientY + dragScrolled(box), frame: 0
  };
  item.classList.add('dragging-item');
  document.body.classList.add('drag-order');
  try { grip.setPointerCapture(e.pointerId); } catch (err) { /* not every engine */ }
  document.addEventListener('pointermove', dragMove);
  document.addEventListener('pointerup', dragDrop);
  document.addEventListener('pointercancel', dragCancel);
  document.addEventListener('keydown', dragKey, true);
  dragNow.frame = requestAnimationFrame(dragScroll);
}

function dragScrolled(box) { return box ? box.scrollTop : window.scrollY; }

function dragMove(e) {
  if (!dragNow || e.pointerId !== dragNow.pointerId) return;
  dragNow.x = e.clientX;
  dragNow.y = e.clientY;
  dragHover();
}

// The one in hand takes the place nearest the pointer. Well outside the list, its own.
function dragHover() {
  const d = dragNow, y = d.y + dragScrolled(d.box);
  d.item.style.transform = `translate(${d.down ? 0 : d.x - d.fromX}px,${y - d.fromY}px)`;
  const all = d.list.getBoundingClientRect(), room = 60;
  let to = d.from, least = Infinity;
  if (d.x > all.left - room && d.x < all.right + room && d.y > all.top - room && d.y < all.bottom + room) {
    d.places.forEach((r, i) => {
      const far = Math.hypot(Math.max(r.left - d.x, 0, d.x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (far < least) { least = far; to = i; }
    });
  }
  if (to === d.to) return;
  d.to = to;
  const height = d.places[d.from].bottom - d.places[d.from].top;
  d.items.forEach((x, i) => {
    if (x === d.item) return;
    const by = i > d.from && i <= to ? -1 : i < d.from && i >= to ? 1 : 0;
    const p = d.places[i], n = d.places[i + by];
    x.style.transform = !by ? '' : d.down ? `translateY(${by * height}px)` : `translate(${n.left - p.left}px,${n.top - p.top}px)`;
  });
}

// A long list scrolls while the pointer rests near its edge, or the window's.
function dragScroll() {
  const d = dragNow;
  if (!d) return;
  const r = d.box ? d.box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const top = Math.max(0, r.top), end = Math.min(window.innerHeight, r.bottom), edge = Math.min(64, (end - top) / 4);
  const by = d.y < top + edge ? -Math.max(4, Math.round((top + edge - d.y) / 4))
    : d.y > end - edge ? Math.max(4, Math.round((d.y - end + edge) / 4)) : 0;
  if (by) {
    (d.box || window).scrollBy(0, by);
    dragHover();
  }
  d.frame = requestAnimationFrame(dragScroll);
}

function dragDrop(e) {
  if (!dragNow || e.pointerId !== dragNow.pointerId) return;
  const d = dragNow, target = d.items[d.to], after = d.to > d.from, was = d.item.getBoundingClientRect();
  dragEnd();
  if (d.to === d.from || !target.isConnected || !d.item.isConnected) return;
  // In its place at once, sliding there from the hand; the list is drawn again when the TV has answered.
  target.parentNode.insertBefore(d.item, after ? target.nextSibling : target);
  const now = d.item.getBoundingClientRect();
  if (d.item.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    d.item.animate([{ transform: `translate(${was.left - now.left}px,${was.top - now.top}px)` }, { transform: 'none' }], { duration: 150, easing: 'ease-out' });
  }
  dragLists[d.list.dataset.dragList](d.item.dataset.dragId, target.dataset.dragId, after);
}

function dragCancel(e) {
  if (dragNow && e.pointerId === dragNow.pointerId) dragEnd();
}

// Escape puts it back, and closes nothing else.
function dragKey(e) {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  dragEnd();
}

function dragEnd() {
  const d = dragNow;
  if (!d) return;
  dragNow = null;
  cancelAnimationFrame(d.frame);
  document.removeEventListener('pointermove', dragMove);
  document.removeEventListener('pointerup', dragDrop);
  document.removeEventListener('pointercancel', dragCancel);
  document.removeEventListener('keydown', dragKey, true);
  d.item.classList.remove('dragging-item');
  d.items.forEach(x => { x.style.transform = ''; });
  document.body.classList.remove('drag-order');
}

if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('pointerdown', dragStart);
