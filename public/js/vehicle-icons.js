// A drawing of each kind of vehicle, in the colour of the text around it.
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

export function vehicleIcon(kind, size = 24) {
  const { lines, circles } = DRAWINGS[kind] ?? DRAWINGS.other;
  return svg('svg', { class: 'vehicle-icon', 'data-kind': kind, viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  lines.map((d) => svg('path', { d })), circles.map(([cx, cy, r]) => svg('circle', { cx, cy, r })));
}
