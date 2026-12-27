import { h, svg } from './dom.js';
import { formatMoney, monthName, t } from './i18n.js';

const WIDTH = 960;
const HEIGHT = 250;
const PAD = { top: 20, right: 28, bottom: 32, left: 76 };

/** Round axis values that cover the data and always include zero. */
export function axisTicks(values) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const rough = (high - low) / 4 || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((factor) => factor * power >= rough) * power;
  const ticks = [];
  for (let index = Math.floor(low / step); index <= Math.ceil(high / step); index += 1) ticks.push(index * step);
  return ticks;
}

/** Line chart with one value per month; months without a value leave a gap. */
export function trendChart(values, currentMonth) {
  const ticks = axisTicks(values.filter((value) => value !== null));
  const [low, high] = [ticks[0], ticks.at(-1) === ticks[0] ? ticks[0] + 1 : ticks.at(-1)];
  const x = (month) => PAD.left + (month * (WIDTH - PAD.left - PAD.right)) / 11;
  const y = (value) => PAD.top + ((high - value) * (HEIGHT - PAD.top - PAD.bottom)) / (high - low);

  const runs = [];
  values.forEach((value, month) => {
    if (value === null) return;
    if (month === 0 || values[month - 1] === null) runs.push([]);
    runs.at(-1).push([x(month), y(value)]);
  });
  const path = (run) => `M${run.map((point) => point.join(' ')).join('L')}`;

  const tooltip = h('div', { class: 'tooltip', hidden: true });
  const cursor = svg('line', { class: 'cursor', y1: PAD.top, y2: HEIGHT - PAD.bottom, visibility: 'hidden' });
  const hide = () => {
    tooltip.hidden = true;
    cursor.setAttribute('visibility', 'hidden');
  };
  const show = (month) => {
    cursor.setAttribute('x1', x(month));
    cursor.setAttribute('x2', x(month));
    cursor.setAttribute('visibility', 'visible');
    tooltip.replaceChildren(h('span', {}, monthName(month, 'long')), h('strong', {}, formatMoney(values[month])));
    tooltip.style.left = `${Math.min(92, Math.max(8, (x(month) / WIDTH) * 100))}%`;
    tooltip.style.top = `${(y(values[month] ?? 0) / HEIGHT) * 100}%`;
    tooltip.classList.toggle('below', y(values[month] ?? 0) < 80);
    tooltip.hidden = false;
  };

  const band = (WIDTH - PAD.left - PAD.right) / 11;
  const chart = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img', 'aria-label': t('trend'), onpointerleave: hide },
    ticks.map((tick) => [
      svg('line', { class: tick === 0 ? 'zero' : 'grid', x1: PAD.left, x2: WIDTH - PAD.right, y1: y(tick), y2: y(tick) }),
      svg('text', { class: 'tick', x: PAD.left - 12, y: y(tick) + 4, 'text-anchor': 'end' }, formatMoney(tick, 0)),
    ]),
    values.map((_, month) => svg('text', {
      class: month === currentMonth ? 'tick now' : 'tick', x: x(month), y: HEIGHT - 8, 'text-anchor': 'middle',
    }, monthName(month))),
    runs.map((run) => svg('path', { class: 'area', d: `${path(run)}L${run.at(-1)[0]} ${y(0)}L${run[0][0]} ${y(0)}Z` })),
    cursor,
    runs.map((run) => svg('path', { class: 'line', d: path(run) })),
    values.map((value, month) => value !== null &&
      svg('circle', { class: month === currentMonth ? 'dot now' : 'dot', cx: x(month), cy: y(value), r: month === currentMonth ? 6 : 4 })),
    values.map((_, month) => svg('rect', {
      class: 'hit', x: x(month) - band / 2, y: 0, width: band, height: HEIGHT, onpointerenter: () => show(month),
    })));
  return h('div', { class: 'chart-scroll' }, h('div', { class: 'chart' }, chart, tooltip));
}
