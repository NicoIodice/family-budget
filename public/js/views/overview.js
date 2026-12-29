// The overview: the revenues and the expenses of a year, with what is left. A year without anything shows the same, empty.
import { api } from '../api.js';
import { MONTHS, average, forMember, managedMonth, sum, summarise } from '../budget.js';
import { trendChart } from '../chart.js';
import { h } from '../dom.js';
import { rentIncomeLines } from '../household.js';
import { formatDate, formatNumber, monthName, t } from '../i18n.js';
import { incomesOfYear } from '../incomes.js';
import { isMemberIn } from '../members.js';
import { expensesOfYear } from './expenses.js';
import { incomeName } from './incomes.js';

/** What the members receive in a year, each one with the name of who receives it. */
function receivedIn(year, { state, closing }) {
  const { members } = closing ?? state.config;
  return incomesOfYear(year, (closing ?? state.household).incomes, members)
    .map((line) => ({ ...line, name: [incomeName(line), members.find(({ id }) => id === line.memberId)?.name].filter(Boolean).join(' · ') }));
}

/**
 * The overview of a year, with the rents received, which are defined in the profile. A year that came from a workbook
 * already has its expenses and what each member receives. The others have what is defined in the profile and what is typed
 * in the other pages, so nothing is counted twice.
 */
export async function readOverview(year, { state, now, closing }) {
  const data = state.years.includes(year) ? await api.year(year) : { year, revenues: receivedIn(year, { state, closing }), expenses: await expensesOfYear(year, { state, now, closing }) };
  const rents = rentIncomeLines(year, closing ?? state.household).map(({ id, house, values }) => ({ id, name: t('rentFrom', { name: house.name }), values }));
  return { ...data, revenues: [...data.revenues, ...rents] };
}

function budgetTable(title, data, currentMonth) {
  const summary = summarise(data);
  const now = (month) => (month === currentMonth ? 'now' : null);
  const amount = (value, className, isPlanned) => h('td', { class: [className, value < 0 && 'negative'].filter(Boolean).join(' ') || null },
    isPlanned ? h('span', { class: 'planned', tabindex: '0', 'data-tip': t('plannedAmount') }, formatNumber(value)) : formatNumber(value));
  const row = (name, values, className, planned = []) => h('tr', { class: className },
    h('th', { scope: 'row' }, name),
    values.map((value, month) => amount(value, now(month), planned[month])),
    amount(values.some((value) => value !== null) ? sum(values) : null, 'total'),
    amount(average(values), 'total'));
  const group = (name, rows, empty) => h('tbody', {},
    h('tr', { class: 'group' }, h('th', { scope: 'rowgroup', colspan: MONTHS.length + 3 }, h('span', {}, name))),
    rows.length ? rows : h('tr', { class: 'no-lines' }, h('th', { scope: 'row', colspan: MONTHS.length + 3 }, h('span', {}, empty))));
  const lines = (list) => list.map((line) => row(line.name, line.values, null, line.planned));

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
      group(t('revenues'), lines(data.revenues), t('noRevenues')),
      group(t('expenses'), lines(data.expenses), t('noExpenses'))));
}

const pageLinks = (...pages) => pages.flatMap((page, index) => [index > 0 && ' · ', h('a', { href: `#/${page}` }, t(`tabs.${page}`))]);

export const hasLines = ({ revenues, expenses }) => revenues.length + expenses.length > 0;

/** What is left each month. Without months that have both sides there is no line, so it says what is missing. */
function trendCard(data, currentMonth) {
  const { available } = summarise(data);
  const isEmpty = available.every((value) => value === null);
  return h('section', { class: 'card', id: 'trend' },
    h('h2', {}, t('trend')),
    isEmpty && h('p', { class: 'needs' }, t(hasLines(data) ? 'trendNeedsBoth' : 'trendEmpty', { year: data.year })),
    h('p', { class: 'muted' }, t('availableHint')),
    trendChart(available, currentMonth));
}

function memberCard(member, owners, data, currentMonth) {
  const own = forMember(data, owners, member.id);
  const isFilled = hasLines(own);
  return h('section', { class: 'card', id: `member-${member.id}`, 'data-member': member.id },
    h('h2', {}, member.name),
    h('p', { class: 'muted' }, t(isFilled ? 'memberHint' : 'noLines', { name: member.name, year: data.year }),
      ' ', h('a', { href: '#/settings' }, t('assignLink'))),
    isFilled && budgetTable(member.name, own, currentMonth));
}

export async function overviewView(context) {
  const { state, now, closing } = context;
  const { members, owners } = closing ?? state.config;
  const data = await readOverview(state.year, context);
  const currentMonth = managedMonth(state.year, now);
  return h('div', {},
    h('div', { class: 'page-head' },
      h('h1', {}, t('tabs.overview')),
      h('p', { class: 'today' }, h('span', { class: 'muted' }, t('today')), formatDate(now)),
      !closing && state.year < now.getFullYear() && h('a', { href: '#/closing' }, t('goToClosing', { year: state.year }))),
    trendCard(data, currentMonth),
    h('section', { class: 'card', id: 'family' },
      h('h2', {}, t('family')),
      !state.years.includes(state.year) && h('div', { class: 'muted sources' },
        h('p', {}, t('overviewSource')),
        h('ul', {},
          h('li', {}, h('strong', {}, t('sourceAutomatic')), ` ${t('sourceProfile')} `, pageLinks('profile')),
          h('li', {}, h('strong', {}, t('sourceManual')), ` ${t('sourceTyped')} `, pageLinks('monthly', 'car')))),
      budgetTable(t('family'), data, currentMonth)),
    // Who left the family is only in the years when they were in it, or that have lines of them.
    members.filter((member) => isMemberIn(member, state.year) || hasLines(forMember(data, owners, member.id))).map((member) => memberCard(member, owners, data, currentMonth)));
}
