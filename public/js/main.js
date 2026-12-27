import { api } from './api.js';
import { defaultYear } from './budget.js';
import { h } from './dom.js';
import { errorText, setLanguage, t } from './i18n.js';
import { expensesView } from './views/expenses.js';
import { homeView } from './views/home.js';
import { overviewView } from './views/overview.js';
import { placeholderView } from './views/placeholder.js';
import { settingsView } from './views/settings.js';
import { tariffsView } from './views/tariffs.js';

// To add a page: create its view and register it here.
export const PAGES = {
  home: homeView,
  overview: overviewView,
  monthly: expensesView,
  tariffs: tariffsView,
  car: placeholderView,
  previous: placeholderView,
  settings: settingsView,
};

const state = { config: null, years: [], year: null, expenseYears: [], expenseYear: null, compareYear: null, expensesAs: 'tables' };
let renderCount = 0;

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
    const { config, expenseYears } = await api.state();
    Object.assign(state, { config, expenseYears });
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
    h('nav', { 'aria-label': t('navigation') }, Object.keys(PAGES).filter((name) => name !== 'settings').map(link)),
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
        title: t('toggleTheme'),
        onclick: () => change(() => api.savePreferences({ theme: isDark() ? 'light' : 'dark' })),
      }, '◐'),
      h('a', { class: 'icon-button', href: '#/settings', 'aria-label': t('tabs.settings'), title: t('tabs.settings'), 'aria-current': page === 'settings' ? 'page' : null }, '⚙')),
  ];
}

/** Replaces the page, keeping the cursor and any text typed while the change was being saved. */
function replaceView(content) {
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

export async function render() {
  renderCount += 1;
  const thisRender = renderCount;
  const page = currentPage();
  applyPreferences();
  const context = {
    page,
    state,
    now: new Date(),
    change,
    selectYear(year) {
      state.year = year;
      return render().catch(showError);
    },
    selectExpenseYear: (year) => showExpenses({ expenseYear: year, compareYear: null }),
    showExpenses,
  };
  const content = await PAGES[page](context);
  if (thisRender !== renderCount) return; // the user already moved on
  document.title = `${t(`tabs.${page}`)} · ${t('appName')}`;
  document.getElementById('header').replaceChildren(...header(page));
  replaceView(content);
}

export async function start() {
  try {
    Object.assign(state, await api.state());
    state.year = defaultYear(state.years, new Date().getFullYear());
    state.expenseYear = new Date().getFullYear();
    window.addEventListener('hashchange', () => render().then(() => window.scrollTo(0, 0)).catch(showError));
    await render();
  } catch (error) {
    showError(error);
  }
}
