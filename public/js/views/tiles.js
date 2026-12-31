// The small square cards of a member: what they have, and what they are in charge of. Those about the same thing share a colour and are marked together.
import { h } from '../dom.js';
import { houseStatus, isHome } from '../household.js';
import { formatShortDate, t } from '../i18n.js';
import { houseIcon, vehicleIcon } from '../icons.js';
import { dateText, goTo } from './charges.js';

/** A small square card with a drawing. What it is appears as a hint, and is read aloud. "placeId" is the property or the vehicle it is about, and "part" is what the member pays, in a few characters, when it is divided. */
export const tile = ({ className, about, icon, placeId, part, onclick }) =>
  h('button', { type: 'button', class: `mini ${className}`, 'aria-label': about, 'data-tip': about, 'data-place': placeId, onclick }, icon, part && h('span', { class: 'part' }, part));

/** Marks every card about the same property or vehicle, while the pointer or the keyboard is on one of them. */
export function linkTiles(root) {
  const mark = (id) => root.querySelectorAll('.mini[data-place]').forEach((item) => item.classList.toggle('related', item.dataset.place === id));
  const markOf = ({ target }) => mark(target.closest('.mini')?.dataset.place);
  for (const event of ['pointerover', 'focusin']) root.addEventListener(event, markOf);
  for (const event of ['pointerleave', 'focusout']) root.addEventListener(event, () => mark());
  return root;
}

export const vehicleTile = (car) => tile({
  className: 'vehicle-badge', about: car.name, placeId: car.id,
  icon: vehicleIcon(car.kind, 24), onclick: () => goTo(document.getElementById(`vehicle-${car.id}`)),
});

export const isGone = ({ to }, now) => Boolean(to) && to < dateText(now);
/** The colour and the drawing say what the property is for the family. One that was sold or left is grey. */
export const houseClass = (house, now) => `house-${houseStatus(house)}${isGone(house, now) ? ' ended' : ''}`;

export function houseTile(house, member, now) {
  const about = [house.name, t(`houseStatuses.${houseStatus(house)}`), house.owners.includes(member.id) && t('ownsIt'), house.residents.includes(member.id) && t(isHome(house) ? 'livesThere' : 'usesIt'),
    house.to && t(house.ownership === 'rented' ? 'until' : 'soldSince', { date: formatShortDate(house.to) })].filter(Boolean).join(' · ');
  return tile({ className: `house-badge ${houseClass(house, now)}`, about, placeId: house.id, icon: houseIcon(houseStatus(house), 24), onclick: () => goTo(document.getElementById(`house-${house.id}`)) });
}
