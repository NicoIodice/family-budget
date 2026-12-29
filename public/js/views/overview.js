import { api } from '../api.js';
import { MONTHS, average, forMember, managedMonth, sum, summarise } from '../budget.js';
import { trendChart } from '../chart.js';
import { h } from '../dom.js';
import { rentIncomeLines } from '../household.js';
import { formatDate, formatNumber, monthName, t } from '../i18n.js';
import { isMemberIn } from '../members.js';

/** The overview of a year, with the rents received, which are defined in the profile. */
export async function readOverview(year, household) {
  const data = await api.year(year);
  const rents = rentIncomeLines(year, household).map(({ id, house, values }) => ({ id, name: t('rentFrom', { name: house.name }), values }));
  return { ...data, revenues: [...data.revenues, ...rents] };
}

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

const hasLines = ({ revenues, expenses }) => revenues.length + expenses.length > 0;

function memberCard(member, owners, data, currentMonth) {
  const own = forMember(data, owners, member.id);
  const isFilled = hasLines(own);
  return h('section', { class: 'card', id: `member-${member.id}`, 'data-member': member.id },
    h('h2', {}, member.name),
    h('p', { class: 'muted' }, t(isFilled ? 'memberHint' : 'noLines', { name: member.name, year: data.year }),
      ' ', h('a', { href: '#/settings' }, t('assignLink'))),
    isFilled && budgetTable(member.name, own, currentMonth));
}

export async function overviewView({ state, now, closing }) {
  if (!state.years.includes(state.year)) {
    return h('div', {}, h('h1', {}, t('tabs.overview')), h('section', { class: 'card empty' },
      state.years.length ? h('p', {}, t('noOverview', { year: state.year })) : [h('p', {}, t('noData')), h('p', { class: 'muted' }, t('noDataHint'))]));
  }
  const { members, owners } = closing ?? state.config;
  const data = await readOverview(state.year, closing ?? state.household);
  const currentMonth = managedMonth(state.year, now);
  return h('div', {},
    h('div', { class: 'page-head' },
      h('h1', {}, t('tabs.overview')),
      h('p', { class: 'today' }, h('span', { class: 'muted' }, t('today')), formatDate(now)),
      !closing && state.year < now.getFullYear() && h('a', { href: '#/closing' }, t('goToClosing', { year: state.year }))),
    h('section', { class: 'card', id: 'trend' },
      h('h2', {}, t('trend')),
      h('p', { class: 'muted' }, t('availableHint')),
      trendChart(summarise(data).available, currentMonth)),
    h('section', { class: 'card', id: 'family' },
      h('h2', {}, t('family')),
      budgetTable(t('family'), data, currentMonth)),
    // Who left the family is only in the years when they were in it, or that have lines of them.
    members.filter((member) => isMemberIn(member, state.year) || hasLines(forMember(data, owners, member.id))).map((member) => memberCard(member, owners, data, currentMonth)));
}
