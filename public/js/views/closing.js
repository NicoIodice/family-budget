// The end of a year: the notice at the top of every page, and the page that lists what is missing and closes the year.
import { api } from '../api.js';
import { missingData, monthsToCheck, yearEnd } from '../budget.js';
import { h } from '../dom.js';
import { billSlots } from '../household.js';
import { monthName, t } from '../i18n.js';
import { slotName } from './expenses.js';
import { button } from './forms.js';

const count = (rows) => rows.reduce((total, { months }) => total + months.length, 0);

/** "jan – mar, mai" */
function monthList(months) {
  const groups = [];
  for (const month of months) {
    if (groups.at(-1)?.at(-1) === month - 1) groups.at(-1).push(month);
    else groups.push([month]);
  }
  return groups.map((group) => [...new Set([group[0], group.at(-1)])].map((month) => monthName(month)).join(' – ')).join(', ');
}

async function findMissing(year, now, { household }) {
  const data = await api.expenses(year);
  const slots = billSlots(year, household, data);
  const missing = missingData(data, slots, monthsToCheck(year, now));
  const [empty, unpaid] = [count(missing.amounts) + count(missing.readings), count(missing.unpaid)];
  return { ...missing, slots, total: empty + unpaid, text: t('missingCount', { empty, unpaid }) };
}

const closeButton = (year, key, { closeYear }) =>
  h('button', { type: 'button', class: 'primary', id: 'close-year', onclick: () => closeYear(year) }, t(key, { year, next: year + 1 }));

/** From January there is a notice until the year is closed. In December there is one only when data is missing. */
export async function yearEndNotice(context) {
  const { state, now, page, hideNotice } = context;
  const end = yearEnd(state, now);
  if (!end || page === 'closing' || (!end.canClose && state.noticeHidden)) return null;
  // The notice must never stop the page from opening.
  const missing = await findMissing(end.year, now, state).catch(() => null);
  if (!end.canClose && !missing?.total) return null;
  const details = h('a', { href: '#/closing', onclick: () => { state.year = end.year; } }, t('seeMissing'));
  return h('section', { class: 'notice', 'aria-label': t('tabs.closing') },
    h('p', {},
      h('strong', {}, t(end.canClose ? 'yearOver' : 'yearEnding', { year: end.year, next: end.year + 1 })), ' ',
      missing?.total > 0 && [missing.text, ' ', details]),
    end.canClose ? closeButton(end.year, 'closeYear', context) : button('hide', hideNotice));
}

/** Opening a closed year again is confirmed first. */
function reopenButton({ state, reopenYear }) {
  const actions = h('div', { class: 'actions' });
  const start = () => actions.replaceChildren(button('reopenYear', () => {
    const cancel = button('cancel', start);
    actions.replaceChildren(h('span', {}, t('confirmReopen', { year: state.year })), button('reopenNow', () => reopenYear(state.year), 'primary'), cancel);
    cancel.focus();
  }));
  start();
  return actions;
}

/** Says that the year shown is closed, and lets it be opened again. */
export const closedNotice = (context) => h('section', { class: 'notice closed', 'aria-label': t('yearClosed') },
  h('p', {}, h('strong', {}, t('yearIsClosed', { year: context.state.year })), ' ', t('yearIsClosedHint')),
  reopenButton(context));

export async function closingView(context) {
  const { state, now, openExpenses, closing } = context;
  const { year } = state;
  const page = (...content) => h('div', { class: 'narrow' }, h('h1', {}, t('tabs.closing')), content);
  if (closing) {
    return page(h('section', { class: 'card', id: 'close' }, h('h2', {}, t('yearIsClosed', { year })), h('p', { class: 'muted' }, t('yearIsClosedHint')), reopenButton(context)));
  }
  if (year > now.getFullYear() || ![...state.years, ...state.expenseYears].includes(year)) {
    return page(h('section', { class: 'card empty' }, h('p', {}, t('nothingToClose', { year }))));
  }

  const canClose = year < now.getFullYear();
  const missing = await findMissing(year, now, state);
  const list = (title, rows, name) => rows.length > 0 && [
    h('h3', {}, t(title)),
    h('ul', { class: 'missing-list' }, rows.map(({ table, months }) => h('li', {},
      h('button', { type: 'button', class: 'link', onclick: () => openExpenses(year, table) }, name(table)),
      ` ${monthList(months)}`))),
  ];
  const tableName = (table) => (table === 'food' ? t('expenseTables.food')
    : slotName(missing.slots.find((slot) => slot.key === table), state.household.houses.length > 1));
  return page(
    h('section', { class: 'card', id: 'missing' },
      h('h2', {}, t('missingTitle', { year })),
      h('p', { class: 'muted' }, missing.total ? missing.text : t('nothingMissing')),
      list('withoutAmount', missing.amounts, tableName),
      list('withoutReading', missing.readings, tableName),
      list('unpaidBills', missing.unpaid, tableName)),
    h('section', { class: 'card', id: 'close' },
      h('h2', {}, t('closeYear', { year, next: year + 1 })),
      h('p', { class: 'muted' }, t('closeHint', { year, next: year + 1 })),
      canClose
        ? h('div', { class: 'actions' }, closeButton(year, missing.total ? 'closeAnyway' : 'closeYear', context))
        : h('p', {}, t('closeFrom', { next: year + 1 }))));
}
