import { api, takeUndo } from './api.js';
import { defaultYear, isStarted, yearTurn, yearsToChoose } from './budget.js';
import { movableCards } from './cards.js';
import { h, svg } from './dom.js';
import { errorText, setLanguage, t } from './i18n.js';
import { installPopups, openMenu } from './popups.js';
import { showProblem } from './problems.js';
import { carView } from './views/car.js';
import { closedNotice, closingView, notices } from './views/closing.js';
import { expensesView } from './views/expenses.js';
import { actionIcon, billIcon, vehicleIcon } from './icons.js';
import { markMissing } from './views/missing.js';
import { notificationBell } from './views/notifications.js';
import { overviewView } from './views/overview.js';
import { profileView } from './views/profile.js';
import { settingsView } from './views/settings.js';
import { tariffsView } from './views/tariffs.js';

// To add a page: create its view and register it here. The overview is the one that opens first.
export const PAGES = {
  overview: overviewView,
  monthly: expensesView,
  tariffs: tariffsView,
  car: carView,
  profile: profileView,
  settings: settingsView,
  closing: closingView,
};
const NOT_IN_MENU = ['profile', 'settings', 'closing'];
const YEAR_PAGES = ['overview', 'monthly', 'car', 'closing']; // the year in the header only matters in these

// The year is the one in the header. Without a houseId, the expenses show every house together.
const state = { config: null, household: null, pictures: null, years: [], expenseYears: [], folders: [], year: null, compareYear: null, expensesAs: 'tables', houseId: null, tariffHouse: null, tariffChanges: false, carId: null, today: null, lastPurchase: null };
let section = null; // the part of the next page to scroll to
let renderCount = 0;
let shownPage = null;

/** The date of this computer, unless the server was started with another one. */
const currentDate = () => (state.today ? new Date(`${state.today}T12:00:00`) : new Date());

const currentPage = () => {
  const page = location.hash.replace(/^#\/?/, '');
  return Object.hasOwn(PAGES, page) ? page : 'overview';
};

function applyPreferences() {
  const { language, theme, accent } = state.config.preferences;
  setLanguage(language);
  Object.assign(document.documentElement.dataset, { theme, accent });
  document.documentElement.lang = language;
  try {
    localStorage.setItem('design', JSON.stringify({ theme, accent }));
  } catch {
    // Storage can be blocked; it only avoids a flash on the next visit.
  }
}

const hideMessage = () => document.getElementById('message').replaceChildren();

/**
 * A message at the top right of the page, with an optional button. A list has a title and then what was related to it. With a time, in seconds, a bar shows what is left of it
 * and the message leaves when it ends. The style sheet stops the bar while the message is being used or is covered.
 */
function showMessage(message, { action, time } = {}) {
  const [text, ...details] = [message].flat();
  const bar = time > 0 && h('div', { class: 'toast-time', 'aria-hidden': 'true', onanimationend: hideMessage });
  if (bar) bar.style.animationDuration = `${time}s`;
  const toast = h('div', { class: 'toast' }, h('div', { class: 'grow' }, details.length ? h('strong', {}, text) : text, details.map((detail) => h('div', { class: 'muted' }, detail))), action,
    h('button', { type: 'button', 'aria-label': t('close'), onclick: hideMessage }, '✕'), bar);
  // Below the header, whose height depends on the page and on the window, or at the top when it scrolled away.
  toast.style.top = `${Math.max(0, document.getElementById('header').getBoundingClientRect().bottom) + 12}px`;
  document.getElementById('message').replaceChildren(toast);
}

/** After a change, says what was done and offers to undo it for a while. */
function offerUndo(id, message = t('saved')) {
  showMessage(message, {
    action: h('button', { type: 'button', class: 'undo', onclick: () => change(() => api.undo(id)) }, t('undo')),
    time: state.config.preferences.messageTime,
  });
}

function showError(error) {
  // An open popup covers the page, so it shows its own message.
  const problem = [...document.querySelectorAll('dialog .problem')].at(-1);
  if (problem) {
    showProblem(problem.closest('dialog'), error);
    return;
  }
  showMessage(errorText(error)); // stays until it is closed, so that it can be read
}

/** Runs a change, reloads the state and draws the page again, with a message. Returns false if it failed. */
async function change(action, message) {
  try {
    await action();
    const undo = takeUndo();
    Object.assign(state, await api.state());
    await render();
    if (undo) offerUndo(undo, message);
    else hideMessage();
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

/** The pages opened by an icon in the header. */
const ICONS = {
  profile: () => [svg('circle', { cx: 10, cy: 6.5, r: 3.5 }), svg('path', { d: 'M3.5 17a6.5 6.5 0 0 1 13 0' })],
  settings: () => [svg('path', { d: 'M2.5 6h8m5 0h2M2.5 14h2m5 0h8' }), svg('circle', { cx: 13, cy: 6, r: 2.3 }), svg('circle', { cx: 7, cy: 14, r: 2.3 })],
};

/** Whether a year is in the archive, closed, or a plan that is not closed, in a word. */
function yearState(year) {
  if (state.config.archivedYears.includes(year)) return t('inArchive');
  if (state.config.closedYears.includes(year)) return t('yearStates.closed');
  const turn = yearTurn(state, currentDate());
  return turn?.next === year && isStarted(turn) ? t('yearStates.draft') : null;
}

/** The list of the years. One without a folder is there, but cannot be chosen, and says why. */
function chooseYear(anchor) {
  const next = yearTurn(state, currentDate())?.next;
  openMenu(anchor, yearsToChoose(state, currentDate()).map(({ year, exists }) => ({
    text: String(year), detail: yearState(year), current: year === state.year, blocked: !exists && t(year === next ? 'plan.startFirst' : 'noFolder', { year }), action: () => selectYear(year),
  })), 'year-menu');
}

const TAB_ICONS = {
  overview: () => actionIcon('overview', 22), monthly: () => actionIcon('calendar', 22), tariffs: () => billIcon('electricity', 22), car: () => vehicleIcon('car', 22),
};

function header(page, bell) {
  // On a phone these are at the bottom of the screen, each one with its drawing above a short name.
  const link = (name) => h('a', { href: `#/${name}`, 'aria-current': name === page ? 'page' : null, 'aria-label': t(`tabs.${name}`) },
    TAB_ICONS[name](), h('span', { 'data-short': t(`shortTabs.${name}`) }, t(`tabs.${name}`)));
  return [
    h('a', { class: 'brand', href: '#/overview' }, h('img', { src: '/icon.svg', alt: '', width: 30, height: 30 }), h('span', {}, t('appName'))),
    h('nav', { 'aria-label': t('navigation') }, Object.keys(PAGES).filter((name) => !NOT_IN_MENU.includes(name)).map(link)),
    YEAR_PAGES.includes(page) && h('div', { class: 'year' }, h('span', {}, t('year')),
      h('button', { type: 'button', id: 'year', value: state.year, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `${t('year')}: ${state.year}`, onclick: ({ currentTarget }) => chooseYear(currentTarget) }, String(state.year), yearState(state.year) && h('span', { class: 'muted' }, ` (${yearState(state.year).toLowerCase()})`))),
    h('div', { class: 'tools' }, bell,
      Object.entries(ICONS).map(([name, draw]) => h('a', { class: 'icon-button', href: `#/${name}`, 'aria-label': t(`tabs.${name}`), 'data-tip': t(`tabs.${name}`), 'aria-current': page === name ? 'page' : null },
        svg('svg', { viewBox: '0 0 20 20', width: 20, height: 20, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' }, draw())))),
  ].filter(Boolean);
}

/** The parts of the page that scroll sideways, each with a name that stays the same when the page is drawn again. */
const sideways = () => [...document.querySelectorAll('#view .table-scroll, #view .chart-scroll')]
  .map((region) => [`${region.closest('[id]').id} ${region.getAttribute('aria-label')}`, region]);

/** Keeps tables where the user left them. On a new page, shows the month being managed. */
function scrollSideways(positions) {
  for (const [name, region] of sideways()) {
    const month = region.querySelector('.now');
    if (positions.has(name)) region.scrollLeft = positions.get(name);
    else if (month) region.scrollLeft = month.getBoundingClientRect().right - region.getBoundingClientRect().right + 8;
  }
}

/** Replaces the page, keeping the cursor and any text typed while the change was being saved. */
function replaceView(content, samePage) {
  const positions = new Map(samePage ? sideways().map(([name, region]) => [name, region.scrollLeft]) : []);
  drawView(content);
  scrollSideways(positions);
}

function drawView(content) {
  const before = document.activeElement;
  const typed = before?.id && before.value !== before.defaultValue ? before.value : undefined;
  document.getElementById('view').replaceChildren(content);
  const after = before?.id && document.getElementById(before.id);
  if (!after || after === before) return;
  after.focus();
  if (after.matches('input') && typed !== undefined) after.value = typed;
}

/** Changes what the pages show. */
function show(options) {
  Object.assign(state, options);
  return render().catch(showError);
}

/** Every page follows the year in the header, and reads its data. Expenses are compared with the year before. */
const selectYear = (year) => show({ year, compareYear: null });

/** Opens the overview of a year. */
function openYear(year) {
  Object.assign(state, { year, compareYear: null });
  location.hash = '#/overview';
}

/** Opens one table of the expenses of a year. */
function openExpenses(year, table) {
  Object.assign(state, { year, compareYear: null, expensesAs: 'tables', houseId: null });
  section = table;
  location.hash = '#/monthly';
}

/** Opens a page on one of its cards. */
function openCard(page, id) {
  section = id;
  if (currentPage() === page) scrollToSection();
  else location.hash = `#/${page}`;
}

/** Shows the part that a notification is about, in the vehicles of the year in use, where the alerts are. */
function openNotification({ car, part }) {
  Object.assign(state, { carId: car.id, year: defaultYear(state, currentDate()), compareYear: null });
  section = `alert-${part}`;
  if (currentPage() === 'car') onPageChange();
  else location.hash = '#/car';
}

/** Starts the plan of the next year, and shows what there is to confirm. The year in use stays the same. */
async function startPlan({ year, next }) {
  if (!await change(() => api.startPlan(next))) return;
  Object.assign(state, { year, compareYear: null });
  if (currentPage() !== 'closing') return openCard('closing', 'plan');
  // Who moved on to another page in the meantime stays there.
  if (!await render()) return;
  section = 'plan';
  scrollToSection();
}

/** Closes a year. The one in use closes with the plan of the next one, whose expenses are shown, ready to be filled in. */
async function closeYear(year) {
  const isInUse = yearTurn(state, currentDate())?.year === year;
  if (!await change(() => api.closeYear(year)) || !isInUse) return;
  if (currentPage() !== 'monthly') openExpenses(year + 1, null);
  else await selectYear(year + 1).then(scrollToSection);
}

/** Keeps the order of the cards. The page is not drawn again, so what is typed in a form stays there. */
async function saveOrder(layout, ids) {
  // Cards that are not shown now, such as those of another house, keep their place in the list.
  const others = (state.config.preferences.cards[layout] ?? []).filter((id) => ids.length > 0 && !ids.includes(id));
  try {
    state.config.preferences = await api.savePreferences({ cards: { [layout]: [...ids, ...others].slice(0, 60) } });
  } catch (error) {
    showError(error);
  }
}

/** Draws the current page. Returns false when another page was asked for in the meantime. */
export async function render() {
  renderCount += 1;
  const thisRender = renderCount;
  const page = currentPage();
  applyPreferences();
  // A closed year shows what was saved when it was closed.
  const closing = YEAR_PAGES.includes(page) && state.config.closedYears.includes(state.year) ? await api.closing(state.year) : null;
  const context = {
    page,
    closing,
    state,
    now: currentDate(),
    change,
    selectYear,
    show,
    openYear,
    openExpenses,
    openCard,
    startPlan,
    closeYear,
    reopenYear: (year) => change(() => api.reopenYear(year)),
  };
  const [content, shownNotices, cars] = await Promise.all([PAGES[page](context), notices(context), api.car()]);
  if (thisRender !== renderCount) return false; // the user already moved on
  document.title = `${t(`tabs.${page}`)} · ${t('appName')}`;
  const focused = ['year', 'notifications'].find((id) => document.activeElement?.id === id);
  document.getElementById('header').replaceChildren(...header(page, notificationBell(cars, { state, open: openNotification, onerror: showError })));
  if (focused) document.getElementById(focused)?.focus();
  document.getElementById('notice').replaceChildren(...[...shownNotices, closing && page !== 'closing' && closedNotice(context)].filter(Boolean));
  const current = document.querySelector('nav [aria-current]');
  if (current) current.parentElement.scrollLeft = current.offsetLeft - current.parentElement.offsetLeft - (current.parentElement.clientWidth - current.offsetWidth) / 2;
  markMissing(content);
  if (page !== 'closing') {
    const layout = page === 'monthly' && state.expensesAs === 'charts' ? 'charts' : page;
    movableCards(content, state.config.preferences.cards[layout], (ids) => saveOrder(layout, ids));
  }
  replaceView(content, page === shownPage);
  shownPage = page;
  return true;
}

function scrollToSection() {
  const target = section && document.getElementById(section);
  section = null;
  if (target) target.scrollIntoView();
  else window.scrollTo(0, 0);
}

const onPageChange = () => render().then((shown) => shown && scrollToSection()).catch(showError);

export async function start() {
  installPopups();
  state.lastPurchase = null;
  try {
    Object.assign(state, await api.state());
    state.year = defaultYear(state, currentDate());
    window.addEventListener('hashchange', onPageChange); // the same one is only added once, when it starts again
    await render();
  } catch (error) {
    showError(error);
  }
}
