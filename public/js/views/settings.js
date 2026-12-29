// How the budget is managed and how the application looks. What the family has is in the profile.
import { api } from '../api.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { currentMembers } from '../members.js';
import { hasLines, readOverview } from './overview.js';

function ownersCard({ state, change }, years) {
  const { members, owners } = state.config;
  const group = (kind) => {
    // Later years replace earlier ones, so each line shows its most recent name.
    const lines = new Map(years.flatMap((data) => data[kind].filter(({ memberId }) => !memberId).map((line) => [line.id, line.name])));
    return [h('h3', {}, t(kind)), h('ul', { class: 'rows' }, [...lines].map(([id, name]) => {
      const key = `${kind}:${id}`;
      return h('li', {}, h('label', {}, h('span', { class: 'grow' }, name),
        h('select', { 'data-line': key, onchange: (event) => change(() => api.setOwner(key, event.target.value || null)) },
          h('option', { value: '' }, t('shared')),
          currentMembers(members, [owners[key]]).map((member) => h('option', { value: member.id, selected: owners[key] === member.id }, member.name)))));
    }))];
  };
  return h('section', { class: 'card', id: 'owners' },
    h('h2', {}, t('owners')),
    h('p', { class: 'muted' }, t('ownersHint')),
    group('revenues'), group('expenses'));
}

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

export async function settingsView(context) {
  const { state, now } = context;
  const all = [...new Set([...state.years, ...state.expenseYears, state.year])].sort((a, b) => a - b);
  const years = (await Promise.all(all.map((year) => readOverview(year, { state, now })))).filter(hasLines);
  return h('div', { class: 'narrow' },
    h('h1', {}, t('tabs.settings')),
    years.length > 0 && state.config.members.length > 0 && ownersCard(context, years),
    designCard(context));
}
