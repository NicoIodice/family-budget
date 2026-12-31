// The notices at the top of every page (what must be added first, the passage to a new year, and its tariffs), and the page
// with what is missing in a year and the plan of the next one, which closes both.
import { api } from '../api.js';
import { PLAN_STEPS, budgetMonth, isStarted, missingData, monthsToCheck, yearTurn } from '../budget.js';
import { missingCondominium } from '../charges.js';
import { h } from '../dom.js';
import { billSlots, homesWithoutContracts, missingSetup, missingTariffs, oldTariffs, servicesWithout } from '../household.js';
import { monthName, t } from '../i18n.js';
import { actionIcon, billIcon, houseIcon, personIcon, vehicleIcon } from '../icons.js';
import { membersWithoutRevenues } from '../work.js';
import { openTariffs } from './charges.js';
import { slotName } from './expenses.js';
import { button, checkbox, heading, iconButton } from './forms.js';
import { askConfirm } from './popup.js';
import { slides } from './slides.js';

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
  const missing = missingData(data, slots, monthsToCheck(year, now), { hasFood: config.members.length > 0 });
  const [empty, unpaid] = [count(missing.amounts) + count(missing.readings), count(missing.unpaid)];
  return { ...missing, slots, total: empty + unpaid, text: t('missingCount', { empty, unpaid }) };
}

/** What was not confirmed yet in the plan of a new year. */
function toReview({ config: { plan } }) {
  const steps = PLAN_STEPS.filter((step) => !plan.reviewed.includes(step));
  return steps.length > 0 && t('plan.toReview', { steps: steps.map((step) => t(`plan.steps.${step}`)).join(', ') });
}

/** Closing is confirmed first, with what is still missing. */
const closeButton = (year, { turn, missing, setup }, { state, closeYear }) => {
  const isInUse = turn?.year === year;
  const texts = { year, next: year + 1 };
  const text = [isInUse && toReview(state), missing.total > 0 && missing.text, setup.length > 0 && t('listIncomplete'), t(isInUse ? 'plan.closeHint' : 'closeHint', texts)].filter(Boolean).join(' ');
  return h('button', { type: 'button', class: 'primary', id: 'close-year', onclick: async () => {
    if (await askConfirm({ title: t(isInUse ? 'plan.confirmClose' : 'confirmClose', texts), text, action: t(isInUse ? 'plan.closeNow' : 'closeNow'), icon: 'warning' })) await closeYear(year);
  } }, t(isInUse ? 'plan.close' : 'closeYear', texts));
};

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
    h('strong', {}, t('setupTitle')),
    h('ul', {}, missing.map((name) => h('li', {}, h('button', { type: 'button', class: 'chip', onclick: () => openMissing(name, all, context) }, SETUP_ICONS[name](), t(`setup.${name}`))))));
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
  return slides([
    { name: 'setup', content: missing.length > 0 && setupNotice(missing, all, context) },
    { name: 'turn', content: await turnNotice(context, setup) },
    { name: 'tariffs', content: all && tariffsNotice(all, context) },
  ].filter(({ content }) => content));
}

/** Where the family is in the passage to a new year, with what is pending. Once dismissed, it returns when the stage changes. */
async function turnNotice(context, setup) {
  const { state, now, page, change, startPlan } = context;
  const turn = yearTurn(state, now);
  if (!turn || page === 'closing') return null;
  const key = `${turn.year}-${turn.stage}${turn.over ? '-late' : ''}`;
  if (state.config.plan.seen === key) return null;
  const missing = await findMissing(turn.year, now, state).catch(() => null);
  const stage = turn.stage === 'ready' && !turn.canClose ? 'readyEarly' : turn.stage;
  const parts = [
    !isStarted(turn) && t('plan.prepare', turn),
    turn.stage === 'draft' && toReview(state),
    missing?.total === 0 && !setup.length && t('plan.nothingMissingIn', turn),
    setup.length > 0 && !missing?.total && t('listIncomplete'), // otherwise the notice above is enough
  ];
  return h('section', { class: 'notice turn', 'aria-label': t('tabs.closing') },
    h('p', {}, h('strong', {}, t(`plan.stages.${stage}`, turn)), ' ', parts.filter(Boolean).join(' '), ' ',
      h('a', { href: '#/closing', 'data-tip': missing?.total > 0 && missing.text }, t('plan.see'), missing?.total > 0 && ` (${missing.total})`)),
    h('div', { class: 'actions' },
      !isStarted(turn) && h('button', { type: 'button', class: 'primary', id: 'start-plan', onclick: () => startPlan(turn) }, t('plan.start', turn)),
      iconButton('close', 'hide', () => change(() => api.savePreferences({ planSeen: key })), 'dismiss')));
}

/** What the user confirms in the plan of a new year. Each one opens where it is changed. */
function planCard(turn, { state, change, startPlan, openCard, openYear }) {
  const { next } = turn;
  const { reviewed } = state.config.plan;
  const places = { members: ['profile', 'members'], work: ['profile', 'members'], contracts: ['profile', 'houses'], tariffs: ['tariffs', null] };
  const mark = (step, isDone) => change(() => api.savePreferences({ planReviewed: PLAN_STEPS.filter((item) => (item === step ? isDone : reviewed.includes(item))) }));
  return h('section', { class: 'card', id: 'plan' },
    heading('h2', t('plan.title', turn), { info: t('plan.details', turn) }),
    h('p', { class: 'muted' }, t(isStarted(turn) ? 'plan.draftHint' : 'plan.startHint', turn)),
    !isStarted(turn)
      ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', id: 'start-plan', onclick: () => startPlan(turn) }, t('plan.start', turn)))
      : [
        h('h3', {}, t('plan.review')),
        h('ul', { class: 'missing-list plan-steps' }, PLAN_STEPS.map((step) => h('li', {},
          checkbox(t(`plan.steps.${step}`), { id: `plan-${step}`, checked: reviewed.includes(step), onchange: ({ target }) => mark(step, target.checked) }),
          h('button', { type: 'button', class: 'link', 'aria-label': `${t('plan.open')}: ${t(`plan.steps.${step}`)}`, onclick: () => openCard(...places[step]) }, t('plan.open'))))),
        h('div', { class: 'actions' }, h('button', { type: 'button', id: 'see-plan', onclick: () => openYear(next) }, t('plan.seeYear', turn))),
      ]);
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
  const turn = yearTurn(state, now);
  const year = turn?.next === state.year ? turn.year : state.year; // the plan is with the year that it closes
  const page = (...content) => h('div', { class: 'narrow' }, h('h1', {}, t('tabs.closing')), content);
  if (closing) {
    return page(h('section', { class: 'card', id: 'close' }, h('h2', {}, t('yearIsClosed', { year })), h('p', { class: 'muted' }, t('yearIsClosedHint')), reopenButton(context)));
  }
  if (turn?.year !== year && (year >= now.getFullYear() || ![...state.years, ...state.expenseYears].includes(year))) {
    return page(h('section', { class: 'card empty' }, h('p', {}, t('nothingToClose', { year }))));
  }

  const isInUse = turn?.year === year;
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
      setup.length > 0 && h('p', { class: 'needs' }, t('listIncomplete')),
      (missing.total > 0 || !setup.length) && h('p', { class: 'muted' }, missing.total ? missing.text : t('nothingMissing')),
      list('withoutAmount', missing.amounts, tableName),
      list('withoutReading', missing.readings, tableName),
      list('unpaidBills', missing.unpaid, tableName),
      unchecked.length > 0 && [
        heading('h3', t('notChecked'), { info: t('notCheckedHint', { year }) }),
        h('ul', { class: 'missing-list' }, unchecked.map(({ house, service, months }) => h('li', {},
          `${house.name} · ${t(`billKinds.${service}`)} ${monthList(months)}`))),
      ]),
    isInUse && planCard(turn, context),
    (!isInUse || isStarted(turn)) && h('section', { class: 'card', id: 'close' },
      h('h2', {}, t(isInUse ? 'plan.close' : 'closeYear', { year, next: year + 1 })),
      h('p', { class: 'muted' }, t(isInUse ? 'plan.closeHint' : 'closeHint', { year, next: year + 1 })),
      !isInUse || turn.canClose
        ? h('div', { class: 'actions' }, closeButton(year, { turn, missing, setup }, context))
        : h('p', {}, t('plan.closeFrom'))));
}
