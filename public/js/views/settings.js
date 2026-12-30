// How the application looks, and the archive. What the family is and has is in the profile.
import { api } from '../api.js';
import { archivableYears } from '../budget.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { button, field, heading, iconButton, options } from './forms.js';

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

const KEPT_IN_SIGHT = 3; // the years that are not suggested for the archive

/** The years that are over. One in the archive leaves the comparisons and the searches, and can come back at any time. */
function archiveCard({ state, now, change, openYear }) {
  const { archivedYears, closedYears } = state.config;
  const years = archivableYears(state, now);
  const save = (list, message) => change(() => api.archiveYears(list), message);
  const open = years.filter((year) => !archivedYears.includes(year));
  const until = h('select', { id: 'archive-until' }, options(open, open.find((year) => year <= now.getFullYear() - KEPT_IN_SIGHT) ?? open.at(-1), String));
  const row = (year) => {
    const isArchived = archivedYears.includes(year);
    const move = isArchived ? iconButton('unarchive', 'unarchive', () => save(archivedYears.filter((item) => item !== year), t('unarchived', { year })))
      : iconButton('archive', 'archiveYear', () => save([...archivedYears, year], t('archived', { year })));
    const see = iconButton('view', 'seeYear', () => openYear(year));
    for (const item of [move, see]) item.setAttribute('aria-label', `${item.dataset.tip}: ${year}`);
    return h('li', { class: isArchived && 'archived', 'data-year': year }, h('span', { class: 'grow' }, h('strong', {}, String(year)),
      h('div', { class: 'muted' }, t(isArchived ? 'inArchive' : closedYears.includes(year) ? 'yearStates.closed' : 'yearStates.open'))), see, move);
  };
  return h('section', { class: 'card', id: 'archive' },
    heading('h2', t('archive'), { info: t('archiveHint') }),
    !years.length && h('p', { class: 'muted' }, t('nothingToArchive')),
    open.length > 1 && h('div', { class: 'archive-until' }, field(t('archiveUntil'), until),
      button('archiveYear', () => save([...archivedYears, ...open.filter((year) => year <= Number(until.value))], t('archivedUntil', { year: until.value })))),
    years.length > 0 && h('ul', { class: 'archive-years' }, years.map(row)));
}

export const settingsView = (context) => h('div', { class: 'narrow' }, h('h1', {}, t('tabs.settings')), designCard(context), archiveCard(context));
