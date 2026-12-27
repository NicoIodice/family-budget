import { api } from './api.js';
import { defaultYear, yearEnd } from './budget.js';
import { movableCards } from './cards.js';
import { h, svg } from './dom.js';
import { errorText, setLanguage, t } from './i18n.js';
import { installPopups } from './popups.js';
import { carView } from './views/car.js';
import { closingView, yearEndNotice } from './views/closing.js';
import { expensesView } from './views/expenses.js';
import { homeView } from './views/home.js';
import { overviewView } from './views/overview.js';
import { placeholderView } from './views/placeholder.js';
import { profileView } from './views/profile.js';
import { tariffsView } from './views/tariffs.js';

// To add a page: create its view and register it here.
export const PAGES = {
  home: homeView,
  overview: overviewView,
  monthly: expensesView,
  tariffs: tariffsView,
  car: carView,
  previous: placeholderView,
  profile: profileView,
  closing: closingView,
};
const NOT_IN_MENU = ['profile', 'closing'];

// Without a houseId, the expenses show every house together.
const state = { config: null, household: null, years: [], year: null, expenseYears: [], expenseYear: null, compareYear: null, expensesAs: 'tables', houseId: null, tariffHouse: null, carId: null, today: null, noticeHidden: false };
let section = null; // the part of the next page to scroll to
let renderCount = 0;
let shownPage = null;

/** The date of this computer, unless the server was started with another one. */
const currentDate = () => (state.today ? new Date(`${state.today}T12:00:00`) : new Date());

const currentPage = () => {
  const page = location.hash.replace(/^#\/?/, '');
  return Object.hasOwn(PAGES, page) ? page : 'home';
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

function showError(error) {
  // An open popup covers the page, so it shows its own message.
  const problem = document.querySelector('dialog .problem');
  if (problem) {
    problem.textContent = errorText(error);
    return;
  }
  document.getElementById('message').replaceChildren(h('div', { class: 'toast' }, errorText(error),
    h('button', { type: 'button', 'aria-label': 'OK', onclick: () => document.getElementById('message').replaceChildren() }, '✕')));
}

/** Runs a change, reloads the state and draws the page again. Returns false if it failed. */
async function change(action) {
  try {
    await action();
    Object.assign(state, await api.state());
    await render();
    document.getElementById('message').replaceChildren();
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

function isDark() {
  const { theme } = state.config.preferences;
  return theme === 'dark' || (theme === 'system' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches));
}

function header(page) {
  const { language } = state.config.preferences;
  const link = (name) => h('a', { href: `#/${name}`, 'aria-current': name === page ? 'page' : null }, t(`tabs.${name}`));
  return [
    h('a', { class: 'brand', href: '#/home' }, h('img', { src: '/icon.svg', alt: '', width: 30, height: 30 }), h('span', {}, t('appName'))),
    h('nav', { 'aria-label': t('navigation') }, Object.keys(PAGES).filter((name) => !NOT_IN_MENU.includes(name)).map(link)),
    h('div', { class: 'tools' },
      h('div', { class: 'segmented', role: 'group', 'aria-label': t('language') },
        [['pt-PT', 'PT'], ['en', 'EN']].map(([value, text]) => h('button', {
          type: 'button',
          lang: value,
          'aria-pressed': String(value === language),
          onclick: () => change(() => api.savePreferences({ language: value })),
        }, text))),
      h('button', {
        type: 'button',
        class: 'icon-button',
        'aria-label': t('toggleTheme'),
        'data-tip': t('toggleTheme'),
        onclick: () => change(() => api.savePreferences({ theme: isDark() ? 'light' : 'dark' })),
      }, '◐'),
      h('a', { class: 'icon-button', href: '#/profile', 'aria-label': t('tabs.profile'), 'data-tip': t('tabs.profile'), 'aria-current': page === 'profile' ? 'page' : null },
        svg('svg', { viewBox: '0 0 20 20', width: 20, height: 20, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' },
          svg('circle', { cx: 10, cy: 6.5, r: 3.5 }), svg('path', { d: 'M3.5 17a6.5 6.5 0 0 1 13 0' })))),
  ];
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

/** Changes what the expenses page shows. Without compareYear it compares with the year before. */
function showExpenses(options) {
  Object.assign(state, options);
  return render().catch(showError);
}

/** Opens one table of the expenses of a year. */
function openExpenses(year, table) {
  Object.assign(state, { expenseYear: year, compareYear: null, expensesAs: 'tables', houseId: null });
  section = table;
  location.hash = '#/monthly';
}

/** Closes a year and shows the expenses of the next one, ready to be filled in. */
async function closeYear(year) {
  if (!await change(() => api.closeYear(year))) return;
  if (state.years.includes(year + 1)) state.year = year + 1;
  if (currentPage() !== 'monthly') openExpenses(year + 1, null);
  else await showExpenses({ expenseYear: year + 1, compareYear: null }).then(scrollToSection);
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
  const context = {
    page,
    state,
    now: currentDate(),
    change,
    selectYear(year) {
      state.year = year;
      return render().catch(showError);
    },
    selectExpenseYear: (year) => showExpenses({ expenseYear: year, compareYear: null }),
    showExpenses,
    openExpenses,
    closeYear,
    hideNotice: () => showExpenses({ noticeHidden: true }),
  };
  const [content, notice] = await Promise.all([PAGES[page](context), yearEndNotice(context)]);
  if (thisRender !== renderCount) return false; // the user already moved on
  document.title = `${t(`tabs.${page}`)} · ${t('appName')}`;
  document.getElementById('header').replaceChildren(...header(page));
  document.getElementById('notice').replaceChildren(...(notice ? [notice] : []));
  const current = document.querySelector('nav [aria-current]');
  if (current) current.parentElement.scrollLeft = current.offsetLeft - (current.parentElement.clientWidth - current.offsetWidth) / 2;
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

export async function start() {
  installPopups();
  try {
    Object.assign(state, await api.state());
    // Until it is closed, last year is still the one in use.
    const end = yearEnd(state, currentDate());
    const year = end?.canClose ? end.year : currentDate().getFullYear();
    state.year = defaultYear(state.years, year);
    state.expenseYear = year;
    window.addEventListener('hashchange', () => render().then((shown) => shown && scrollToSection()).catch(showError));
    await render();
  } catch (error) {
    showError(error);
  }
}
