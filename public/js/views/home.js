// The landing page: the year chosen, the month being managed, what is still to be paid and the vehicles to look at.
import { api } from '../api.js';
import { budgetMonth, managedMonth, managedYear, monthsSoFar, sum, summarise } from '../budget.js';
import { partsToCheck } from '../car.js';
import { h } from '../dom.js';
import { billSlots, billsToPay } from '../household.js';
import { formatCount, formatDate, formatMoney, formatMonth, formatShortDate, t } from '../i18n.js';
import { dateText } from './charges.js';
import { slotName } from './expenses.js';
import { fold, iconButton } from './forms.js';
import { hasLines, readOverview } from './overview.js';

const CARDS = ['overview', 'monthly', 'tariffs', 'car', 'profile', 'settings'];
const MOST_LINES = 6; // expenses of the month shown one by one
const MOST_BILLS = 6; // the others are in a section that opens

const figures = (list) => h('dl', { class: 'stats' }, list.map(([name, value]) => h('div', {},
  h('dt', {}, name), h('dd', { class: value < 0 && 'negative' }, formatMoney(value)))));

/** The largest expenses of the month, and the others together: [{ name, amount, isDefined }]. */
function largest(expenses, month) {
  const lines = expenses.map(({ name, values, planned }) => ({ name, amount: values[month], isDefined: planned?.[month] }))
    .filter(({ amount }) => amount > 0).toSorted((a, b) => b.amount - a.amount);
  if (lines.length <= MOST_LINES) return lines;
  return [...lines.slice(0, MOST_LINES - 1), { name: t('otherExpenses'), amount: sum(lines.slice(MOST_LINES - 1).map(({ amount }) => amount)) }];
}

const amountText = (amount, isDefined) => (isDefined
  ? h('span', { class: 'planned', tabindex: '0', 'data-tip': t('plannedAmount') }, formatMoney(amount)) : h('span', {}, formatMoney(amount)));

function monthCard(data, now) {
  const month = managedMonth(data.year, now);
  const summary = summarise(data);
  const lines = largest(data.expenses, month);
  const bar = (amount) => {
    const part = h('i', {});
    part.style.width = `${(amount / lines[0].amount) * 100}%`;
    return h('span', { class: 'share-bar', 'aria-hidden': 'true' }, part);
  };
  const isEmpty = summary.revenues[month] === null && summary.expenses[month] === null;
  return h('section', { class: 'card panel', id: 'month' },
    h('h2', {}, t('monthNow', { month: formatMonth(budgetMonth(dateText(now))) })),
    isEmpty ? h('p', { class: 'muted' }, t('monthEmpty')) : figures(['revenues', 'expenses', 'available'].map((key) => [t(key), summary[key][month]])),
    lines.length > 0 && h('ul', { class: 'spending' }, lines.map(({ name, amount, isDefined }) => h('li', {}, h('span', {}, name), amountText(amount, isDefined), bar(amount)))));
}

/** The bills until this month. In the first half of a year, those left from the year before still count until it is closed. */
async function readBills({ state, now }) {
  const year = managedYear(now);
  const hasBefore = managedMonth(year, now) < 6 && state.expenseYears.includes(year - 1) && !state.config.closedYears.includes(year - 1);
  const read = async (item) => {
    const data = await api.expenses(item);
    return { data, slots: billSlots(item, { ...state.household, members: state.config.members }, data), monthCount: monthsSoFar(item, now), defined: item === year };
  };
  const years = await Promise.all([hasBefore && year - 1, year].filter(Boolean).map(read));
  const isPaid = ({ data, slots, monthCount }) => slots.some(({ key }) => data.bills[key]?.months.slice(0, monthCount).some(({ paid }) => paid));
  return { hasSlots: years.some(({ slots }) => slots.length > 0), hasPaid: years.some(isPaid), bills: billsToPay(years, dateText(now)) };
}

function billsCard({ hasSlots, hasPaid, bills }, { state, change, openExpenses }) {
  if (!hasSlots) return null; // without contracts or amounts there is nothing to pay
  const row = ({ year, month, slot, amount, due, late, isDefined }) => {
    const name = slotName(slot, state.household.houses.length > 1);
    const when = formatMonth(`${year}-${String(month + 1).padStart(2, '0')}`);
    const pay = iconButton('paid', 'markPaid', async () => {
      pay.disabled = true; // it can take a moment
      pay.disabled = await change(
        () => api.updateBill(year, slot.kind, slot.placeId, month, { ...(isDefined && { amount }), paid: true }), t('billPaid', { name: `${name}, ${when}` }));
    });
    pay.setAttribute('aria-label', `${t('markPaid')}: ${name}, ${when}`);
    return h('li', {},
      h('div', { class: 'grow' },
        h('button', { type: 'button', class: 'link', onclick: () => openExpenses(year, slot.key) }, name),
        h('div', { class: 'muted' }, [when, due && `${t('payUntil')} ${formatShortDate(due)}`].filter(Boolean).join(' · '), late && [' ', h('span', { class: 'status bad' }, t('late'))])),
      amountText(amount, isDefined), pay);
  };
  const list = (items) => h('ul', { class: 'to-do' }, items.map(row));
  const others = bills.slice(MOST_BILLS);
  const hint = bills.length ? 'toPayHint' : hasPaid ? 'allPaid' : 'noBillsYet';
  return h('section', { class: 'card panel', id: 'to-pay' },
    h('div', { class: 'page-head' }, h('h2', { class: 'grow' }, t('toPay')), bills.length > 0 && h('strong', {}, formatMoney(sum(bills.map(({ amount }) => amount))))),
    h('p', { class: 'muted' }, t(hint)),
    bills.length > 0 && list(bills.slice(0, MOST_BILLS)),
    others.length > 0 && fold('more-bills', { title: t('moreBills', { count: others.length }), end: h('span', {}, formatMoney(sum(others.map(({ amount }) => amount)))), level: 'h3' }, list(others)));
}

function vehiclesCard(alerts, { state, now, openCard }) {
  if (!alerts.length) return null;
  const open = (car) => {
    Object.assign(state, { carId: car.id, year: managedYear(now) }); // the alerts are not in a closed year
    openCard('car', 'alerts');
  };
  return h('section', { class: 'card panel', id: 'vehicle-alerts' },
    h('h2', {}, t('vehicleAlerts')),
    h('ul', { class: 'to-do' }, alerts.map(({ car, part, used, limit, status }) => h('li', {},
      h('div', { class: 'grow' },
        h('button', { type: 'button', class: 'link', onclick: () => open(car) }, `${car.name} · ${t(`parts.${part}`)}`),
        h('div', { class: 'muted' }, t('kmSinceChange', { used: formatCount(used), limit: formatCount(limit) }))),
      h('span', { class: `status ${status}` }, t(`partStates.${status}`))))));
}

export async function homeView(context) {
  const { state, now } = context;
  const thisYear = managedYear(now);
  const data = readOverview(state.year, context);
  // This month is always the one of today, even when another year is chosen.
  const [chosen, current, bills, vehicles] = await Promise.all([
    data, state.year === thisYear ? data : readOverview(thisYear, { ...context, closing: null }), readBills(context), api.car(),
  ]);
  const summary = hasLines(chosen) && summarise(chosen);
  const total = (values) => (values.some((value) => value !== null) ? sum(values) : null);
  return h('div', {},
    h('section', { class: 'hero' },
      h('p', { class: 'muted' }, formatDate(now)),
      h('h1', {}, t('welcome')),
      summary && figures([['revenues', 'revenues'], ['expenses', 'expenses'], ['yearBalance', 'available']].map(([name, key]) => [`${t(name)} · ${state.year}`, total(summary[key])]))),
    h('div', { class: 'tiles' },
      monthCard(current, now),
      billsCard(bills, context),
      vehiclesCard(partsToCheck(vehicles), context),
      CARDS.map((page) => h('section', { class: 'card tile', id: `tile-${page}` },
        h('h2', {}, h('a', { href: `#/${page}` }, t(`tabs.${page}`))),
        h('p', { class: 'muted' }, t(`about.${page}`))))));
}
