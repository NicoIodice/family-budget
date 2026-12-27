import { api } from '../api.js';
import { sum, summarise } from '../budget.js';
import { h } from '../dom.js';
import { formatDate, formatMoney, t } from '../i18n.js';

const CARDS = ['overview', 'charts', 'monthly', 'tariffs', 'car', 'previous', 'settings'];
const READY = ['overview', 'monthly', 'tariffs', 'settings'];

export async function homeView({ state, now }) {
  const summary = state.year && summarise(await api.year(state.year));
  return h('div', {},
    h('section', { class: 'hero' },
      h('p', { class: 'muted' }, formatDate(now)),
      h('h1', {}, t('welcome')),
      summary && h('dl', { class: 'stats' }, ['revenues', 'expenses', 'available'].map((key) => h('div', {},
        h('dt', {}, `${t(key)} · ${state.year}`),
        h('dd', {}, formatMoney(sum(summary[key]))))))),
    h('div', { class: 'tiles' }, CARDS.map((page) => h('a', { class: 'card tile', href: `#/${page}` },
      h('h2', {}, t(`tabs.${page}`)),
      h('p', { class: 'muted' }, t(`about.${page}`)),
      !READY.includes(page) && h('span', { class: 'badge' }, t('soon'))))));
}
