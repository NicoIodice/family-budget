// The notices at the top of every page (what must be added first, the end of a year, and the tariffs of a new one), and
// the page that lists what is missing and closes the year.
import { api } from '../api.js';
import { budgetMonth, missingData, monthsToCheck, yearEnd } from '../budget.js';
import { missingCondominium } from '../charges.js';
import { h } from '../dom.js';
import { billSlots, homesWithoutContracts, missingSetup, missingTariffs, oldTariffs, servicesWithout } from '../household.js';
import { monthName, t } from '../i18n.js';
import { actionIcon, billIcon, houseIcon, personIcon, vehicleIcon } from '../icons.js';
import { membersWithoutRevenues } from '../work.js';
import { openTariffs } from './charges.js';
import { slotName } from './expenses.js';
import { button, heading, info } from './forms.js';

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

async function findMissing(year, now, { household, config }) {
  const data = await api.expenses(year);
  const slots = billSlots(year, { ...household, members: config.members }, data);
  const missing = missingData(data, slots, monthsToCheck(year, now));
  const [empty, unpaid] = [count(missing.amounts) + count(missing.readings), count(missing.unpaid)];
  return { ...missing, slots, total: empty + unpaid, text: t('missingCount', { empty, unpaid }) };
}

const closeButton = (year, key, { closeYear }) =>
  h('button', { type: 'button', class: 'primary', id: 'close-year', onclick: () => closeYear(year) }, t(key, { year, next: year + 1 }));

const dateText = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');

const withoutCondominium = (all, today) => all.houses.filter((house) => missingCondominium(house, all, today).length > 0);

/** Everything of the family that is missing, in order. The bills to check do not depend on the revenues nor on the condominium. */
function missingOfFamily(all, setup, today) {
  const hasRevenues = !membersWithoutRevenues(all.members, all, budgetMonth(today)).length;
  const others = { revenues: !hasRevenues, condominium: withoutCondominium(all, today).length > 0 };
  return ['members', 'revenues', 'houses', 'cars', 'contracts', 'condominium', 'tariffs'].filter((name) => others[name] ?? setup.includes(name));
}

/** Opens the card where something is missing, which says what it is. */
async function openMissing(name, all, { openCard, show, now }) {
  const today = dateText(now);
  if (name === 'tariffs') {
    const [first] = missingTariffs(all, today);
    return first ? openTariffs(first, { openCard, show }) : openCard('tariffs', null);
  }
  if (name === 'contracts') return openCard('profile', `house-${homesWithoutContracts(all, today)[0].id}`);
  if (name === 'condominium') return openCard('profile', `house-${withoutCondominium(all, today)[0].id}`);
  return openCard('profile', name === 'revenues' ? 'members' : name);
}

const SETUP_ICONS = {
  members: () => personIcon(16), revenues: () => actionIcon('money', 16), houses: () => houseIcon('owned', 16), cars: () => vehicleIcon('car', 16),
  contracts: () => actionIcon('document', 16), condominium: () => billIcon('condominium', 16), tariffs: () => billIcon('electricity', 16),
};

/** What is missing of the family comes first: without a house, for example, no bill can be missing. */
function setupNotice(missing, all, context) {
  return h('section', { class: 'notice setup', 'aria-label': t('setupTitle') },
    h('div', {},
      h('p', {}, h('strong', {}, t('setupTitle'))),
      h('div', { class: 'to-complete' }, h('span', {}, t('setupHint')), h('ul', {}, missing.map((name) => h('li', {}, h('button', { type: 'button', class: 'badge', onclick: () => openMissing(name, all, context) }, SETUP_ICONS[name](), t(`setup.${name}`))))))));
}

/** After a year is closed, the prices of the new one are confirmed or updated, until the summer. */
function tariffsNotice(household, { state, now, change, openCard }) {
  const year = now.getFullYear();
  const { closedYears, preferences } = state.config;
  if (now.getMonth() >= 6 || !closedYears.includes(year - 1) || preferences.tariffsChecked === year) return null;
  const old = oldTariffs(year, household, dateText(now));
  return old.length > 0 && h('section', { class: 'notice tariffs-notice', 'aria-label': t('tabs.tariffs') },
    h('p', {}, h('strong', {}, t('checkTariffs', { year })), ' ',
      t('oldTariffs', { year, supplies: old.map((supply) => t(`supplies.${supply}`)).join(', ') }), ' ',
      button('seeTariffs', () => openCard('tariffs', null), 'link')),
    button('tariffsUnchanged', () => change(() => api.savePreferences({ tariffsChecked: year }))));
}

/** The members, houses, contracts, cars and tariffs, and which of them are still missing. */
async function readSetup({ state, now }) {
  const { members, preferences } = state.config;
  const all = { ...state.household, members, noCar: preferences.noCar, tariffs: await api.tariffs() };
  return { all, setup: missingSetup(all, dateText(now)) };
}

/** The notices of a page, by order of importance. */
export async function notices(context) {
  // A notice must never stop the page from opening.
  const { all, setup } = await readSetup(context).catch(() => ({ all: null, setup: [] }));
  const missing = all ? missingOfFamily(all, setup, dateText(context.now)) : [];
  return [
    missing.length > 0 && setupNotice(missing, all, context),
    await yearEndNotice(context, setup),
    all && tariffsNotice(all, context),
  ].filter(Boolean);
}

/** In the last 15 days of a year there is always a notice, and from January until the year is closed. */
async function yearEndNotice(context, setup) {
  const { state, now, page, hideNotice } = context;
  const end = yearEnd(state, now);
  if (!end || page === 'closing' || (!end.canClose && state.noticeHidden)) return null;
  const missing = await findMissing(end.year, now, state).catch(() => null);
  let status = missing && [missing.total > 0 ? `${t('incomplete')} ${missing.text}` : t('nothingMissing')];
  if (setup.length > 0) status = [t('checkedAfterSetup')]; // a count would leave out what does not exist yet
  const details = h('a', { href: '#/closing', onclick: () => { state.year = end.year; } }, t('seeMissing'));
  return h('section', { class: 'notice', 'aria-label': t('tabs.closing') },
    h('p', {},
      h('strong', {}, t(end.canClose ? 'yearOver' : 'yearEnding', { year: end.year, next: end.year + 1 })), ' ',
      status, ' ', details),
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
  const [missing, { setup }] = await Promise.all([findMissing(year, now, state), readSetup(context)]);
  const unchecked = servicesWithout(year, state.household);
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
      setup.length > 0 && h('p', { class: 'needs' }, t('checkedAfterSetup')),
      (missing.total > 0 || !setup.length) && h('p', { class: 'muted' }, missing.total ? missing.text : t('nothingMissing')),
      list('withoutAmount', missing.amounts, tableName),
      list('withoutReading', missing.readings, tableName),
      list('unpaidBills', missing.unpaid, tableName),
      unchecked.length > 0 && [
        heading('h3', t('notChecked'), { info: t('notCheckedHint', { year }) }),
        h('ul', { class: 'missing-list' }, unchecked.map(({ house, service, months }) => h('li', {},
          `${house.name} · ${t(`billKinds.${service}`)} ${monthList(months)}`))),
      ]),
    h('section', { class: 'card', id: 'close' },
      h('h2', {}, t('closeYear', { year, next: year + 1 })),
      h('p', { class: 'muted' }, t('closeHint', { year }), info(t('closeDetails', { year, next: year + 1 }))),
      canClose
        ? h('div', { class: 'actions' }, closeButton(year, missing.total || setup.length ? 'closeAnyway' : 'closeYear', context))
        : h('p', {}, t('closeFrom', { next: year + 1 }))));
}
