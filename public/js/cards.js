// Lets the user change the order of the cards of a page: by dragging, with a menu, or with the arrow keys.
import { h, svg } from './dom.js';
import { t } from './i18n.js';
import { openMenu } from './popups.js';

const DRAG_AFTER = 6; // pixels: less than this is a click
const EDGE = 70; // pixels from the top and bottom of the window where dragging scrolls the page

/** The saved order, with the cards it does not know after the one they normally follow. */
export function orderCards(ids, saved = []) {
  const order = saved.filter((id) => ids.includes(id));
  ids.forEach((id, index) => {
    if (!order.includes(id)) order.splice(index === 0 ? 0 : order.indexOf(ids[index - 1]) + 1, 0, id);
  });
  return order;
}

/** Puts the cards of a page in the saved order and adds the button that moves each one. save(ids) keeps a new order. */
export function movableCards(content, saved, save) {
  const container = content.querySelector('.card')?.parentElement;
  const isCard = (element) => element.matches('.card[id]');
  const cards = [...container?.children ?? []].filter(isCard);
  if (cards.length < 2) return;
  const normal = cards.map((card) => card.id);
  const current = () => [...container.children].filter(isCard);
  const handles = new Map();
  let saving = Promise.resolve();

  const arrange = (ids) => container.append(...ids.map((id) => cards.find((card) => card.id === id)));
  const describe = () => current().forEach((card, index) => handles.get(card).setAttribute('aria-label',
    t('moveCard', { name: card.querySelector('h2').textContent, position: index + 1, total: cards.length })));
  const keep = () => {
    describe();
    const ids = current().map((card) => card.id);
    // One at a time, so that the last order is the one that stays.
    saving = saving.then(() => save(ids.join() === normal.join() ? [] : ids));
  };

  /** Moves a card to the place of another. Only the others move in the page, so that a finger does not lose the card. */
  function moveTo(card, index) {
    const list = current();
    const from = list.indexOf(card);
    if (index > from) card.before(...list.slice(from + 1, index + 1));
    else if (index < from) card.after(...list.slice(index, from));
  }

  function step(card, index) {
    if (index < 0 || index >= cards.length || index === current().indexOf(card)) return;
    moveTo(card, index);
    keep();
    handles.get(card).focus();
    handles.get(card).scrollIntoView?.({ block: 'nearest' });
  }

  /** While dragging, every card shows only its title, so that long ones are easy to pass. */
  function startDrag(card, down, finished) {
    const before = current().map((item) => item.id);
    let pointer = down;
    let grab = null;
    let over = null;
    let timer = null;

    const follow = () => {
      card.style.transform = '';
      const { clientX: x, clientY: y } = pointer;
      const list = current();
      const target = list.find((item) => {
        const box = item.getBoundingClientRect();
        return item !== card && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      });
      if (target && target !== over) moveTo(card, list.indexOf(target));
      over = target;
      const box = card.getBoundingClientRect();
      card.style.transform = `translate(${x - grab.x - box.left}px, ${y - grab.y - box.top}px)`;
    };
    const begin = () => {
      const left = down.clientX - card.getBoundingClientRect().left;
      container.classList.add('arranging');
      card.classList.add('moving');
      const box = card.getBoundingClientRect();
      grab = { x: left, y: box.height / 2 };
      window.scrollBy(0, box.top + grab.y - pointer.clientY);
      timer = setInterval(() => {
        const { clientY: y } = pointer;
        const speed = y < EDGE ? -10 : (y > window.innerHeight - EDGE ? 10 : 0);
        if (speed === 0) return;
        window.scrollBy(0, speed);
        follow();
      }, 16);
    };
    const move = (event) => {
      if (event.pointerId !== down.pointerId) return;
      pointer = event;
      if (!grab && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_AFTER) return;
      if (!grab) begin();
      follow();
    };
    const end = (accepted) => {
      clearInterval(timer);
      for (const [name, listener] of Object.entries(listeners)) document.removeEventListener(name, listener);
      if (!grab) return;
      card.style.transform = '';
      const { top } = card.getBoundingClientRect();
      container.classList.remove('arranging');
      card.classList.remove('moving');
      if (!accepted) arrange(before);
      window.scrollBy(0, card.getBoundingClientRect().top - Math.max(top, EDGE));
      finished();
      if (accepted && current().map((item) => item.id).join() !== before.join()) keep();
    };
    const listeners = {
      pointermove: move,
      pointerup: (event) => { if (event.pointerId === down.pointerId) end(true); },
      pointercancel: (event) => { if (event.pointerId === down.pointerId) end(false); },
      keydown: ({ key }) => { if (key === 'Escape') end(false); },
    };
    for (const [name, listener] of Object.entries(listeners)) document.addEventListener(name, listener);
  }

  arrange(orderCards(normal, saved));
  for (const card of cards) {
    let dragged = false; // the click that ends a drag must not open the menu
    const index = () => current().indexOf(card);
    const handle = h('button', {
      type: 'button',
      class: 'move',
      'data-tip': t('moveHint'),
      onpointerdown: (event) => {
        if (event.button === 0) startDrag(card, event, () => { dragged = true; setTimeout(() => { dragged = false; }); });
      },
      onclick: () => {
        if (dragged) return;
        openMenu(handle, [
          { text: t('moveUp'), disabled: index() === 0, action: () => step(card, index() - 1) },
          { text: t('moveDown'), disabled: index() === cards.length - 1, action: () => step(card, index() + 1) },
          { text: t('moveFirst'), disabled: index() === 0, action: () => step(card, 0) },
          { text: t('normalOrder'), disabled: current().map(({ id }) => id).join() === normal.join(), action: () => { arrange(normal); keep(); handle.focus(); } },
        ]);
      },
      onkeydown: (event) => {
        const change = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
        if (!change) return;
        event.preventDefault();
        step(card, index() + change);
      },
    }, svg('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true', fill: 'currentColor' },
      [3, 8, 13].flatMap((y) => [5.5, 10.5].map((x) => svg('circle', { cx: x, cy: y, r: 1.4 })))));
    handles.set(card, handle);
    card.classList.add('movable');
    card.firstElementChild.after(handle);
  }
  describe();
}
