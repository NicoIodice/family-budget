import { api } from '../api.js';
import { MONTHS, average, forMember, managedMonth, sum, summarise } from '../budget.js';
import { trendChart } from '../chart.js';
import { h } from '../dom.js';
import { formatDate, formatNumber, monthName, t } from '../i18n.js';

function budgetTable(title, data, currentMonth) {
  const summary = summarise(data);
  const now = (month) => (month === currentMonth ? 'now' : null);
  const amount = (value, className) =>
    h('td', { class: [className, value < 0 && 'negative'].filter(Boolean).join(' ') || null }, formatNumber(value));
  const row = (name, values, className) => h('tr', { class: className },
    h('th', { scope: 'row' }, name),
    values.map((value, month) => amount(value, now(month))),
    amount(values.some((value) => value !== null) ? sum(values) : null, 'total'),
    amount(average(values), 'total'));
  const group = (name, rows) => rows.length > 0 && h('tbody', {},
    h('tr', { class: 'group' }, h('th', { scope: 'rowgroup', colspan: MONTHS.length + 3 }, h('span', {}, name))), rows);
  const lines = (list) => list.map((line) => row(line.name, line.values));

  return h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': title },
    h('table', {},
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, title),
        MONTHS.map((_, month) => h('th', { scope: 'col', class: now(month) }, monthName(month))),
        h('th', { scope: 'col', class: 'total' }, t('total')),
        h('th', { scope: 'col', class: 'total' }, t('average')))),
      group(t('summary'), [
        row(t('revenues'), summary.revenues),
        row(t('expenses'), summary.expenses),
        row(t('available'), summary.available, 'result'),
      ]),
      group(t('revenues'), lines(data.revenues)),
      group(t('expenses'), lines(data.expenses))));
}

function memberCard(member, data, state, currentMonth) {
  const own = forMember(data, state.config.owners, member.id);
  const hasLines = own.revenues.length + own.expenses.length > 0;
  return h('section', { class: 'card', id: `member-${member.id}`, 'data-member': member.id },
    h('h2', {}, member.name),
    h('p', { class: 'muted' }, t(hasLines ? 'memberHint' : 'noLines', { name: member.name, year: state.year }),
      ' ', h('a', { href: '#/settings' }, t('assignLink'))),
    hasLines && budgetTable(member.name, own, currentMonth));
}

export async function overviewView({ state, now, selectYear }) {
  if (!state.year) {
    return h('div', {}, h('h1', {}, t('tabs.overview')),
      h('section', { class: 'card empty' }, h('p', {}, t('noData')), h('p', { class: 'muted' }, t('noDataHint'))));
  }
  const data = await api.year(state.year);
  const currentMonth = managedMonth(state.year, now);
  return h('div', {},
    h('div', { class: 'page-head' },
      h('h1', {}, t('tabs.overview')),
      h('p', { class: 'today' }, h('span', { class: 'muted' }, t('today')), formatDate(now)),
      h('label', { class: 'field' }, t('year'),
        h('select', { id: 'year', onchange: (event) => selectYear(Number(event.target.value)) },
          state.years.toReversed().map((year) => h('option', { value: year, selected: year === state.year }, year))))),
    h('section', { class: 'card', id: 'trend' },
      h('h2', {}, t('trend')),
      h('p', { class: 'muted' }, t('availableHint')),
      trendChart(summarise(data).available, currentMonth)),
    h('section', { class: 'card', id: 'family' },
      h('h2', {}, t('family')),
      budgetTable(t('family'), data, currentMonth)),
    state.config.members.map((member) => memberCard(member, data, state, currentMonth)));
}
