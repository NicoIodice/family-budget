// The notices at the top, one at a time: dots say how many there are, and only the user moves between them.
import { h } from '../dom.js';
import { t } from '../i18n.js';

const SWIPE = 40; // how far a finger goes sideways, in pixels, to change the notice
let chosen = null; // the name of the notice being read, which stays when the page is drawn again

/** Moves with a finger that goes sideways: 1 is the next one, and -1 the one before. */
export function swipe(move) {
  let start = null;
  return {
    ontouchstart: ({ touches: [{ clientX, clientY }] }) => { start = [clientX, clientY]; },
    ontouchend: ({ changedTouches: [{ clientX, clientY }] }) => {
      const [across, down] = [clientX - start[0], clientY - start[1]];
      if (Math.abs(across) > SWIPE && Math.abs(across) > 2 * Math.abs(down)) move(across < 0 ? 1 : -1);
    },
  };
}

/** [{ name, content }] by order of importance. The first one opens, and with only one there is nothing to move. */
export function slides(list) {
  if (!list.length) return [];
  if (list.length < 2) return [h('div', { class: 'notices' }, h('div', { class: 'slides' }, list[0].content))];
  let current = Math.max(0, list.findIndex(({ name }) => name === chosen));
  const move = (step) => show((current + step + list.length) % list.length);
  const arrow = (key, text, step) => h('button', { type: 'button', class: 'slide-arrow', 'aria-label': t(`slides.${key}`), 'data-tip': t(`slides.${key}`), onclick: () => move(step) }, h('span', { 'aria-hidden': 'true' }, text));
  const dots = list.map((_, index) => h('button', { type: 'button', class: 'slide-dot', 'aria-label': t('slides.position', { index: index + 1, count: list.length }), onclick: () => show(index) }));

  const track = h('div', { class: 'slides', ...swipe(move) }, list.map(({ content }) => content));

  function show(index) {
    current = index;
    list.forEach(({ content }, item) => content.classList.toggle('away', item !== index));
    dots.forEach((dot, item) => (item === index ? dot.setAttribute('aria-current', 'true') : dot.removeAttribute('aria-current')));
    chosen = index ? list[index].name : null; // the most important one is not a choice
  }
  show(current);
  return [h('div', { class: 'notices', role: 'group', 'aria-label': t('slides.title') }, track,
    h('div', { class: 'slide-controls' }, arrow('before', '‹', -1), dots, arrow('after', '›', 1)))];
}
