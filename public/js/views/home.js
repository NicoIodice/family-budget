import { sum, summarise } from '../budget.js';
import { h } from '../dom.js';
import { formatDate, formatMoney, t } from '../i18n.js';
import { readOverview } from './overview.js';

const CARDS = ['overview', 'monthly', 'tariffs', 'car', 'previous', 'profile', 'settings'];
const READY = ['overview', 'monthly', 'tariffs', 'car', 'profile', 'settings'];

export async function homeView({ state, now, closing }) {
  const summary = state.years.includes(state.year) && summarise(await readOverview(state.year, closing ?? state.household));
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
