// Drawings of the vehicles, of the properties and of the phones, in the colour of the text around them.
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

export const vehicleIcon = (kind, size) => draw(DRAWINGS[kind] ?? DRAWINGS.other, kind, size);
export const houseIcon = (status, size) => draw(HOUSES[status], status, size);
export const phoneIcon = (isInsured, size) => draw(PHONES[isInsured ? 'insured' : 'phone'], isInsured ? 'insured' : 'phone', size);

function draw({ lines, circles }, kind, size) {
  return svg('svg', { class: 'drawing', 'data-kind': kind, viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  lines.map((d) => svg('path', { d })), circles.map(([cx, cy, r]) => svg('circle', { cx, cy, r })));
}
