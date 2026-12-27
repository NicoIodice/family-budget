import { h } from '../dom.js';
import { t } from '../i18n.js';

export const placeholderView = ({ page }) => h('div', {},
  h('h1', {}, t(`tabs.${page}`)),
  h('section', { class: 'card empty' },
    h('span', { class: 'badge' }, t('soon')),
    h('p', {}, t(`about.${page}`)),
    h('p', { class: 'muted' }, t('soonHint'))));
