import { api } from '../api.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';

function memberRow(member, change) {
  const row = h('li', { 'data-member': member.id });
  const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));

  const view = () => row.replaceChildren(
    h('span', { class: 'grow' }, member.name),
    button('edit', edit),
    button('remove', askRemove, 'danger'));

  const edit = () => {
    const input = h('input', { name: 'name', value: member.name, maxlength: 40, required: true, 'aria-label': t('name') });
    row.replaceChildren(h('form', {
      class: 'inline',
      onsubmit: (event) => {
        event.preventDefault();
        change(() => api.updateMember(member.id, input.value));
      },
    }, input, h('button', { class: 'primary' }, t('save')), button('cancel', view)));
    input.focus();
  };

  const askRemove = () => {
    const cancel = button('cancel', view);
    row.replaceChildren(
      h('span', { class: 'grow' }, t('confirmRemove', { name: member.name })),
      cancel,
      button('remove', () => change(() => api.removeMember(member.id)), 'danger'));
    cancel.focus();
  };

  view();
  return row;
}

function membersCard({ state, change }) {
  const { members } = state.config;
  const input = h('input', { name: 'name', maxlength: 40, required: true, placeholder: t('name'), 'aria-label': t('name') });
  return h('section', { class: 'card', id: 'members' },
    h('h2', {}, t('members')),
    h('p', { class: 'muted' }, t('membersHint')),
    members.length
      ? h('ul', { class: 'rows' }, members.map((member) => memberRow(member, change)))
      : h('p', {}, t('noMembers')),
    h('form', {
      class: 'inline',
      id: 'add-member',
      onsubmit: (event) => {
        event.preventDefault();
        change(() => api.addMember(input.value));
      },
    }, input, h('button', { class: 'primary' }, t('add'))));
}

function ownersCard({ state, change }, years) {
  const { members, owners } = state.config;
  const group = (kind) => {
    // Later years replace earlier ones, so each line shows its most recent name.
    const lines = new Map(years.flatMap((data) => data[kind].map((line) => [line.id, line.name])));
    return [h('h3', {}, t(kind)), h('ul', { class: 'rows' }, [...lines].map(([id, name]) => {
      const key = `${kind}:${id}`;
      return h('li', {}, h('label', {}, h('span', { class: 'grow' }, name),
        h('select', { 'data-line': key, onchange: (event) => change(() => api.setOwner(key, event.target.value || null)) },
          h('option', { value: '' }, t('shared')),
          members.map((member) => h('option', { value: member.id, selected: owners[key] === member.id }, member.name)))));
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
      t(`${label}.${value}`)))));
  return h('section', { class: 'card', id: 'design' },
    h('h2', {}, t('design')),
    choice('theme', ['light', 'dark', 'system'], 'themes'),
    choice('accent', ['teal', 'blue', 'violet', 'rose'], 'accents'));
}

export async function settingsView(context) {
  const years = await Promise.all(context.state.years.map(api.year));
  return h('div', { class: 'narrow' },
    h('h1', {}, t('tabs.settings')),
    membersCard(context),
    designCard(context),
    years.length > 0 && context.state.config.members.length > 0 && ownersCard(context, years));
}
