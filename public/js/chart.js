import { MONTHS } from './budget.js';
import { h, svg } from './dom.js';
import { formatMoney, monthName, t } from './i18n.js';

const WIDTH = 1140; // long and low, as in the workbook
const HEIGHT = 170;
const PAD = { top: 14, right: 28, bottom: 28, left: 76 };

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

const TREND_LIMIT = 5000;
/** The axis of the trend: the same above and below zero, so that a bad month is seen at once. It only grows for larger values. */
export function trendTicks(values) {
  const limit = Math.max(1, Math.ceil(Math.max(0, ...values.map(Math.abs)) / TREND_LIMIT)) * TREND_LIMIT;
  return [-limit, -limit / 2, 0, limit / 2, limit];
}

/** Line chart with one value per month; months without a value leave a gap. */
export function trendChart(values, currentMonth) {
  const ticks = trendTicks(values.filter((value) => value !== null));
  const [low, high] = [ticks[0], ticks.at(-1)];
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
    currentMonth !== null && svg('rect', { class: 'month-now', x: x(currentMonth) - 16, y: 2, width: 32, height: HEIGHT - 4, rx: 8 }),
    ticks.map((tick) => [
      svg('line', { class: tick === 0 ? 'zero' : 'grid', x1: PAD.left, x2: WIDTH - PAD.right, y1: y(tick), y2: y(tick) }),
      svg('text', { class: 'tick', x: PAD.left - 20, y: y(tick) + 4, 'text-anchor': 'end' }, formatMoney(tick, 0)),
    ]),
    values.map((_, month) => svg('text', {
      class: month === currentMonth ? 'tick now' : 'tick', x: x(month), y: HEIGHT - 8, 'text-anchor': 'middle',
    }, monthName(month))),
    runs.map((run) => svg('path', { class: 'area', d: `${path(run)}L${run.at(-1)[0]} ${y(0)}L${run[0][0]} ${y(0)}Z` })),
    cursor,
    runs.map((run) => svg('path', { class: 'line', d: path(run) })),
    values.map((value, month) => value !== null &&
      svg('circle', { class: ['dot', month === currentMonth && 'now', value < 0 && 'negative'].filter(Boolean).join(' '), cx: x(month), cy: y(value), r: month === currentMonth ? 6 : 4 })),
    values.map((_, month) => svg('rect', {
      class: 'hit', x: x(month) - band / 2, y: 0, width: band, height: HEIGHT, onpointerenter: () => show(month),
    })));
  return h('div', { class: 'chart-scroll' }, h('div', { class: 'chart' }, chart, tooltip));
}

const BARS = { width: 720, height: 280, top: 16, right: 92, bottom: 30, left: 62, bar: 18, gap: 2 };

/** A bar from zero to the value, rounded only at the end of the value. */
function barPath(x, width, zero, end) {
  const radius = Math.min(4, Math.abs(end - zero)) * Math.sign(zero - end);
  const corner = Math.abs(radius);
  return `M${x} ${zero}V${end + radius}Q${x} ${end} ${x + corner} ${end}H${x + width - corner}Q${x + width} ${end} ${x + width} ${end + radius}V${zero}Z`;
}

/**
 * Bar chart with one group of bars per month and a line at the average of each series.
 * series: [{ name, values, average, className }], where the first one is the year being viewed.
 */
export function barChart(title, series, currentMonth) {
  const { width, height, top, right, bottom, left, bar, gap } = BARS;
  const ticks = axisTicks(series.flatMap(({ values }) => values).filter((value) => value !== null));
  const [low, high] = [ticks[0], ticks.at(-1) === ticks[0] ? ticks[0] + 1 : ticks.at(-1)];
  const band = (width - left - right) / 12;
  const y = (value) => top + ((high - value) * (height - top - bottom)) / (high - low);
  const center = (month) => left + band * (month + 0.5);
  const start = (month, index) => center(month) - (series.length * bar + (series.length - 1) * gap) / 2 + index * (bar + gap);

  const averages = series.filter((item) => item.average !== null).map((item) => ({ ...item, y: y(item.average), label: y(item.average) }));
  // Two labels need room for two lines each.
  if (averages.length === 2) {
    const [upper, lower] = averages.toSorted((a, b) => a.y - b.y);
    const missing = 32 - (lower.y - upper.y);
    if (missing > 0) {
      upper.label = Math.max(top + 6, upper.y - missing / 2);
      lower.label = upper.label + 32;
    }
  }

  const tooltip = h('div', { class: 'tooltip', hidden: true });
  const show = (month) => {
    const highest = Math.min(...series.map(({ values }) => y(Math.max(values[month] ?? 0, 0))));
    tooltip.replaceChildren(h('span', {}, monthName(month, 'long')), ...series.map(({ name, values, className }) =>
      h('span', { class: 'key' }, h('i', { class: className }), `${name}: `, h('strong', {}, formatMoney(values[month])))));
    tooltip.style.left = `${Math.min(86, Math.max(14, (center(month) / width) * 100))}%`;
    tooltip.style.top = `${(highest / height) * 100}%`;
    tooltip.classList.toggle('below', highest < 100);
    tooltip.hidden = false;
  };

  const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': [title, ...averages.map((item) => `${t('average')} ${item.name}: ${formatMoney(item.average)}`)].join('. '), onpointerleave: () => { tooltip.hidden = true; } },
    currentMonth !== null && svg('rect', { class: 'month-now', x: left + band * currentMonth, y: 2, width: band, height: height - 4, rx: 8 }),
    ticks.map((tick) => [
      svg('line', { class: tick === 0 ? 'zero' : 'grid', x1: left, x2: width - right, y1: y(tick), y2: y(tick) }),
      svg('text', { class: 'tick', x: left - 10, y: y(tick) + 4, 'text-anchor': 'end' }, formatMoney(tick, Number.isInteger(tick) ? 0 : 2)),
    ]),
    MONTHS.map((_, month) => svg('text', {
      class: month === currentMonth ? 'tick now' : 'tick', x: center(month), y: height - 8, 'text-anchor': 'middle',
    }, monthName(month))),
    series.map(({ values, className }, index) => values.map((value, month) => value !== null && value !== 0 &&
      svg('path', { class: `bar ${className}`, d: barPath(start(month, index), bar, y(0), y(value)) }))),
    averages.map((item) => [
      svg('line', { class: `average ${item.className}`, x1: left, x2: width - right, y1: item.y, y2: item.y }),
      svg('text', { class: 'tick', x: width - right + 8, y: item.label - 3 }, t('averageOf', { year: item.name })),
      svg('text', { class: 'tick now', x: width - right + 8, y: item.label + 11 }, formatMoney(item.average)),
    ]),
    MONTHS.map((_, month) => svg('rect', {
      class: 'hit', x: left + band * month, y: 0, width: band, height, onpointerenter: () => show(month),
    })));
  return h('div', {},
    h('p', { class: 'legend' }, series.map(({ name, className }) => h('span', { class: 'key' }, h('i', { class: className }), name))),
    h('div', { class: 'chart-scroll' }, h('div', { class: 'chart bars' }, chart, tooltip)));
}
