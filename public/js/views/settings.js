// How the application looks. What the family is and has is in the profile.
import { api } from '../api.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';

function designCard({ state, change }) {
  const { preferences } = state.config;
  const choice = (name, values, label) => h('fieldset', {},
    h('legend', {}, t(name)),
    h('div', { class: 'choices' }, values.map((value) => h('label', { class: 'choice' },
      h('input', {
        type: 'radio', name, value, checked: preferences[name] === value,
        onchange: () => change(() => api.savePreferences({ [name]: value })),
      }),
      name === 'accent' && h('span', { class: `swatch ${value}` }),
      h('span', { lang: name === 'language' && value }, t(`${label}.${value}`))))));
  return h('section', { class: 'card', id: 'design' },
    h('h2', {}, t('design')),
    choice('language', ['pt-PT', 'en'], 'languages'),
    choice('theme', ['light', 'dark', 'system'], 'themes'),
    choice('accent', ['teal', 'blue', 'violet', 'rose'], 'accents'),
    choice('messageTime', [3, 5, 10, 20, 0], 'messageTimes'));
}

export const settingsView = (context) => h('div', { class: 'narrow' }, h('h1', {}, t('tabs.settings')), designCard(context));
