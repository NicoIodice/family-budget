import { api } from '../api.js';
import { sum, summarise } from '../budget.js';
import { h } from '../dom.js';
import { formatDate, formatMoney, t } from '../i18n.js';

const CARDS = ['overview', 'monthly', 'tariffs', 'car', 'previous', 'profile'];
const READY = ['overview', 'monthly', 'tariffs', 'car', 'profile'];

export async function homeView({ state, now }) {
  const summary = state.years.includes(state.year) && summarise(await api.year(state.year));
  return h('div', {},
    h('section', { class: 'hero' },
      h('p', { class: 'muted' }, formatDate(now)),
      h('h1', {}, t('welcome')),
      summary && h('dl', { class: 'stats' }, ['revenues', 'expenses', 'available'].map((key) => h('div', {},
        h('dt', {}, `${t(key)} · ${state.year}`),
        h('dd', {}, formatMoney(sum(summary[key]))))))),
    h('div', { class: 'tiles' }, CARDS.map((page) => h('section', { class: 'card tile', id: `tile-${page}` },
      h('h2', {}, h('a', { href: `#/${page}` }, t(`tabs.${page}`))),
      h('p', { class: 'muted' }, t(`about.${page}`)),
      !READY.includes(page) && h('span', { class: 'badge' }, t('soon'))))));
}
