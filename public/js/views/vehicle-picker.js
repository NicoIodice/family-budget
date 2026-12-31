// The vehicles at the top of their page, one drawing each. Moving along them shows what is about each one.
import { h } from '../dom.js';
import { formatCount, t } from '../i18n.js';
import { vehicleIcon } from '../icons.js';
import { richTip } from '../popups.js';
import { endText } from './car.js';
import { personLine } from './people.js';
import { swipe } from './slides.js';

const PAUSE = 350; // the turns of a wheel that come together count as one, in milliseconds
let lastTurn = 0;

/** The vehicles with the one shown marked. "members" are the owners, and choose(id) shows another one. */
export function vehiclePicker(cars, car, { km, members, state, choose }) {
  const current = cars.indexOf(car);
  const move = (step) => choose(cars[(current + step + cars.length) % cars.length].id);
  const arrow = (key, text, step) => h('button', { type: 'button', class: 'slide-arrow', id: `vehicle-${key}`, 'aria-label': t(`vehiclePicker.${key}`), 'data-tip': t(`vehiclePicker.${key}`), onclick: () => move(step) }, h('span', { 'aria-hidden': 'true' }, text));

  const symbol = (item) => {
    const owner = members.find(({ id }) => id === item.ownerId);
    const about = [item.name, owner && `${t('owner')}: ${owner.name}`, endText(item)].filter(Boolean).join(' · ');
    const button = h('button', {
      type: 'button', id: `pick-${item.id}`, class: `vehicle-symbol${item.endedOn ? ' ended' : ''}`, 'aria-pressed': String(item === car), 'aria-label': about, 'data-tip': about,
      onclick: () => { if (item !== car) choose(item.id); },
    }, vehicleIcon(item.kind, 30));
    richTip(button, () => h('div', { class: 'vehicle-tip' }, h('strong', {}, item.name), owner && personLine(owner, state), item.endedOn && h('span', { class: 'muted' }, endText(item))));
    return button;
  };

  const symbols = cars.map(symbol);
  const strip = h('div', {
    class: 'vehicle-strip', role: 'group', 'aria-label': t('tabs.car'),
    ...(cars.length > 1 && swipe(move)),
    onwheel: (event) => {
      const step = Math.sign(Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY);
      if (!step || !cars[current + step]) return; // at the end, the page moves as always
      event.preventDefault();
      if (Date.now() - lastTurn < PAUSE) return;
      lastTurn = Date.now();
      choose(cars[current + step].id);
    },
  }, symbols);
  // With many vehicles, the one shown is in the middle.
  setTimeout(() => { strip.scrollLeft = symbols[current].offsetLeft - (strip.clientWidth - symbols[current].offsetWidth) / 2; });

  return h('div', { class: 'vehicle-picker', id: 'vehicle-picker' },
    h('div', { class: 'vehicle-row' }, cars.length > 1 && arrow('before', '‹', -1), strip, cars.length > 1 && arrow('after', '›', 1)),
    h('p', { 'aria-live': 'polite' }, h('strong', {}, car.name), km !== null && h('span', { class: 'muted picked-km' }, `${formatCount(km)} km`), car.endedOn && h('span', { class: 'badge' }, endText(car))));
}
