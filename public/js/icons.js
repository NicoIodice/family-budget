// Drawings of the vehicles, of the properties, of what is paid and of the actions, in the colour of the text around them.
import { svg } from './dom.js';

const wheels = (left, right, y, r) => [[left, y, r], [right, y, r]];

/** Lines and circles in a square of 24 by 24. */
const DRAWINGS = {
  car: { lines: ['M4.8 16.5H3v-4l2-1 2.2-4.5h8.3l3.2 4.3 2.3.9v4.3h-1.8', 'M9.2 16.5h5.6', 'M5 11.5h13.6', 'M11.5 7v4.5'], circles: wheels(7, 17, 16.5, 2.2) },
  van: { lines: ['M4.8 16.5H3V6.5h11.5v10', 'M14.5 9h3.3l3.2 4v3.5h-1.8', 'M9.2 16.5h5.6', 'M14.5 13H21'], circles: wheels(7, 17, 16.5, 2.2) },
  camper: { lines: ['M4.8 16.5H3v-11h15v4l3 3.5v3.5h-1.8', 'M9.2 16.5h5.6', 'M6 8.5h4v3H6z', 'M15 9.5h3', 'M15 9.5v3.5h6'], circles: wheels(7, 17, 16.5, 2.2) },
  motorcycle: { lines: ['M8 17h5.5c0-3.5 1.5-5 3.6-5.6', 'M3.5 10.5h5.2l1.8-1.7h4.6l1.3 2.6-3 2H7z', 'M19 17L15.2 6H12.5', 'M15.8 7.8h2.4'], circles: wheels(5, 19, 17, 3) },
  bicycle: { lines: ['M5.5 16L9 9.5h6L11.5 16z', 'M8 7.5h2.2', 'M9 9.5l-.6-2', 'M11.5 16L9 9.5', 'M18.5 16L14.5 7H17'], circles: wheels(5.5, 18.5, 16, 3.5) },
  scooter: { lines: ['M8 17.5h7.6L13.5 5H10.5'], circles: wheels(6, 17.8, 17.5, 2) },
  boat: { lines: ['M3 14.5h18l-2.8 4H5.8z', 'M12 14.5V4', 'M12 4l6 8h-6', 'M9.5 7.5L6 12h3.5z', 'M3 21c1.5 0 1.5-.8 3-.8s1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8'], circles: [] },
  other: { lines: ['M9.2 16.5h5.6', 'M4.8 16.5H3V9h18v7.5h-1.8'], circles: wheels(7, 17, 16.5, 2.2) },
};

const WALLS = ['M3.5 11.5L12 4l8.5 7.5', 'M5.5 10v10h13V10'];
/** By what the property is for the family: a heart, a door, an arrow to someone else, or the key of a landlord. */
const HOUSES = {
  main: { lines: [...WALLS, 'M12 17.4l-2.9-2.9a1.9 1.9 0 0 1 2.9-2.4 1.9 1.9 0 0 1 2.9 2.4z'], circles: [] },
  owned: { lines: [...WALLS, 'M10 20v-5.5h4V20'], circles: [] },
  letOut: { lines: [...WALLS, 'M9.7 16.5l4.6-4.6', 'M10.8 11.9h3.5v3.5'], circles: [] },
  rented: { lines: ['M11.6 12H21v3.5', 'M17 12v2.8'], circles: [[8, 12, 3.8]] },
};

const PHONE = ['M8.5 2.8h7A1.7 1.7 0 0 1 17.2 4.5v15a1.7 1.7 0 0 1-1.7 1.7h-7a1.7 1.7 0 0 1-1.7-1.7v-15a1.7 1.7 0 0 1 1.7-1.7z', 'M11 18.4h2'];
/** A phone and, with a plus on it, one that is insured. */
const PHONES = {
  phone: { lines: PHONE, circles: [] },
  insured: { lines: [...PHONE, 'M12 7.4v6.4', 'M8.8 10.6h6.4'], circles: [] },
};

/** By the kind of bill. */
const BILLS = {
  electricity: ['M13 3L5.5 13.5H11L10 21l8-11h-5.6z'],
  gas: ['M12 3c.6 3.2 5 5.4 5 10.3a5 5 0 0 1-10 0c0-2.2 1.1-3.6 2.2-4.8.3 1.3.9 2 1.7 2.3C10.7 8 10.9 5.2 12 3z'],
  water: ['M12 3.5c3 3.7 5.5 6.7 5.5 10a5.5 5.5 0 0 1-11 0c0-3.3 2.5-6.3 5.5-10z'],
  telecom: ['M4 8h16v11H4z', 'M8.5 3.5L12 8l3.5-4.5'],
  phoneinsurance: ['M12 3.5l7 2.5v5.5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z', 'M12 9v6', 'M9 12h6'],
  refuels: ['M5 20V5a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 13 5v15', 'M3.5 20h11', 'M7.3 6.5h3.4v3.5H7.3z', 'M13 12h1.5a1.5 1.5 0 0 1 1.5 1.5v2.7a1.6 1.6 0 0 0 3.2 0V9L16.3 6'],
  maintenance: ['M14.7 6.3a4.2 4.2 0 0 1 5.4-1.2l-2.8 2.8 1.6 1.6 2.4-2.5a4.4 4.4 0 0 1-6 5.4L8 19.7a2.2 2.2 0 0 1-3.2-3.1l7.4-7.3a4.3 4.3 0 0 1 2.5-3z'],
  mortgage: [...WALLS, 'M10 17l4-4.5', 'M10 12.7h.1', 'M14 16.8h.1'],
  condominium: ['M6 20.5V4h12v16.5', 'M4 20.5h16', 'M9.5 8h.5', 'M14 8h.5', 'M9.5 12h.5', 'M14 12h.5', 'M10.5 20.5v-4h3v4'],
};
const ACTIONS = {
  add: ['M12 5v14', 'M5 12h14'],
  edit: ['M4 20l1-4.2L16.3 4.5l3.2 3.2L8.2 19z', 'M14 6.8l3.2 3.2'],
  paid: ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', 'M8 12.3l2.8 2.8L16 9.5'],
  document: ['M6 3.5h8l4 4v13H6z', 'M14 3.5v4h4', 'M9 12h6', 'M9 16h6'],
  archive: ['M3.5 5h17v4h-17z', 'M5 9v10.5h14V9', 'M12 11.5v5', 'M9.8 14.5l2.2 2.2 2.2-2.2'],
  unarchive: ['M3.5 5h17v4h-17z', 'M5 9v10.5h14V9', 'M12 17v-5', 'M9.8 14l2.2-2.2 2.2 2.2'],
  view: ['M2.5 12c2.4-4.2 5.6-6.3 9.5-6.3s7.1 2.1 9.5 6.3c-2.4 4.2-5.6 6.3-9.5 6.3S4.9 16.2 2.5 12z', 'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z'],
  history: ['M4.5 9a8 8 0 1 1-.5 3', 'M4 4.5V9h4.5', 'M12 8v4.5l3 1.8'],
  picture: ['M4 8h3.5L9 5.5h6L16.5 8H20v11H4z', 'M12 10.3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  share: ['M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11z', 'M3 19.5a6 6 0 0 1 12 0', 'M15.5 4.9a3.2 3.2 0 0 1 0 5.9', 'M17.5 14.2a6 6 0 0 1 3.5 5.3'],
  percent: ['M18 6L6 18', 'M7.5 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', 'M16.5 14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'],
  close: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
  overview: ['M4 20h16', 'M6.5 16.5v-4', 'M12 16.5V5', 'M17.5 16.5V9'],
  alert: ['M12 5v8.5', 'M12 18.4h.1'],
  info: ['M12 5.6h.1', 'M12 10.5V19'],
  warning: ['M12 4l9 15.5H3z', 'M12 10v4.5', 'M12 17h.1'],
  calendar: ['M4.5 6h15v13.5h-15z', 'M4.5 10.5h15', 'M8.5 3.8v4', 'M15.5 3.8v4'],
  money: ['M17 6.5a7 7 0 1 0 0 11', 'M4 10.5h8.5', 'M4 13.5h8.5'],
  place: ['M12 21c4-4.6 6.5-7.8 6.5-11a6.5 6.5 0 0 0-13 0c0 3.2 2.5 6.4 6.5 11z', 'M12 7.8a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z'],
  basket: ['M4 9.5h16l-1.8 10H5.8z', 'M8 9.5L11 4', 'M16 9.5L13 4'],
  bell: ['M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z', 'M10 21h4'],
  open: ['M13.5 4.5h6v6', 'M19.5 4.5L11 13', 'M17 14v5.5H4.5V7H10'],
  search: ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z', 'M15.3 15.3L20 20'],
  gauge: ['M4 17.5a8.5 8.5 0 1 1 16 0', 'M12 15l3.5-4.5'],
  remove: ['M5 7h14', 'M9.5 7V4.5h5V7', 'M7 7l.8 12.5h8.4L17 7', 'M10.5 10.5v5.5', 'M13.5 10.5v5.5'],
};

export const vehicleIcon = (kind, size) => draw(DRAWINGS[kind] ?? DRAWINGS.other, kind, size);
export const houseIcon = (status, size) => draw(HOUSES[status], status, size);
export const phoneIcon = (isInsured, size) => draw(PHONES[isInsured ? 'insured' : 'phone'], isInsured ? 'insured' : 'phone', size);
export function billIcon(kind, size) {
  if (kind === 'mobile') return phoneIcon(false, size);
  if (kind === 'rent') return draw(HOUSES.rented, kind, size);
  if (kind === 'food') return draw({ lines: ACTIONS.basket, circles: [] }, kind, size);
  return draw({ lines: BILLS[kind === 'energy' ? 'electricity' : kind], circles: [] }, kind, size);
}
export const personIcon = (size) => draw({ lines: ['M5 20a7 7 0 0 1 14 0'], circles: [[12, 8.5, 4]] }, 'person', size);
export const actionIcon = (action, size) => draw({ lines: ACTIONS[action], circles: [] }, action, size);

function draw({ lines, circles }, kind, size) {
  return svg('svg', { class: 'drawing', 'data-kind': kind, viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  lines.map((d) => svg('path', { d })), circles.map(([cx, cy, r]) => svg('circle', { cx, cy, r })));
}
