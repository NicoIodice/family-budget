// Form parts shared by the pages.
import { h } from '../dom.js';
import { t } from '../i18n.js';

export const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));
/** The mark of what has to be filled in. The browser says it to who cannot see it. */
export const star = () => h('span', { class: 'star', 'aria-hidden': 'true' }, ' *');
const requiredNote = () => h('p', { class: 'muted required-note' }, t('requiredNote'));

/** Whether the user has to fill in a control. A list that always has something chosen does not need it. */
const mustFill = (control) => [control, ...control.querySelectorAll('input, select')].some((element) =>
  element.matches('input[required]') || (element.matches('select[required]') && [...element.options].some(({ value }) => value === '')));

/** A control with its name above. "size" is wide (two columns of the form) or full (the whole row). */
export const field = (label, control, size) => h('label', { class: `field ${size ?? ''}`.trim() }, h('span', {}, label, mustFill(control) && star()), control);

/** Part of a long form, with a title. A part that is seldom needed can start closed. */
export function section(title, fields, { closed = false, ...attributes } = {}) {
  const content = h('div', { class: 'fields' }, fields);
  const className = `section ${attributes.class ?? ''}`.trim();
  return closed
    ? h('details', { ...attributes, class: className }, h('summary', {}, title), content)
    : h('div', { ...attributes, class: className, role: 'group', 'aria-label': title }, h('h3', {}, title), content);
}

export const options = (list, selected, name) => list.map((value) => h('option', { value, selected: value === selected }, name(value)));

/** A list of entries: on a phone each row becomes a block, where every value has the name of its column. */
export function asList(region) {
  const table = region.querySelector('table');
  const names = [...table.querySelectorAll('thead th')].map((cell) => cell.textContent);
  table.classList.add('list');
  for (const row of table.querySelectorAll('tbody tr')) {
    let column = 0;
    for (const cell of row.children) {
      if (cell.matches('td')) cell.dataset.label = names[column + cell.colSpan - 1];
      column += cell.colSpan;
    }
  }
  return region;
}

/** Marks what was typed as sent, so that the page does not put it back after saving. */
export const markSent = (form) => form.querySelectorAll('input').forEach((input) => { input.defaultValue = input.value; });

/** Puts a form in the place of what it edits: a row of a table, or any other element. Returns what undoes it. */
function putInPlace(form, target) {
  const home = document.createComment('form');
  form.before(home);
  let line = null;
  if (target.matches('tr')) {
    line = h('tr', { class: 'edit-line' }, h('td', { colspan: [...target.children].reduce((total, cell) => total + cell.colSpan, 0) }, form));
    target.after(line);
    target.hidden = true;
  } else {
    target.append(form);
    target.classList.add('in-place');
  }
  return () => {
    form.remove();
    home.replaceWith(form);
    line?.remove();
    target.hidden = false;
    target.classList.remove('in-place');
  };
}

/**
 * A form that adds an item, or edits the one passed to show(item, target). With a target, such as its row in a list,
 * the form opens in its place. A collapsed form starts as a button or, without "addLabel", empty, because it only changes
 * items. Without "remove", the form cannot remove the item.
 */
export function itemForm({ id, build, save, remove, addLabel, saveLabel = 'save', collapsed = false }) {
  const form = h('form', { class: 'entry-form', id: `${id}-form` });
  let putBack = null;
  const show = (item, target = null, open = !collapsed) => {
    putBack?.();
    putBack = item && target ? putInPlace(form, target) : null;
    form.onsubmit = (event) => {
      event.preventDefault();
      save(item, form);
    };
    form.classList.toggle('editing', Boolean(item) || (collapsed && open));
    if (!item && !open) {
      form.replaceChildren(...(addLabel ? [button(addLabel, () => show(undefined, null, true))] : []));
      return;
    }
    // The note about the mark comes after the fields that have it.
    form.replaceChildren(...build(item, form).flat().filter(Boolean));
    form.append(...[h('div', { class: 'actions' },
      h('button', { class: 'primary' }, t(item ? saveLabel : addLabel)),
      (item || collapsed) && button('cancel', () => show()),
      item && remove && button('remove', () => remove(item), 'danger')),
    form.querySelector('.star') && requiredNote()].filter(Boolean));
    if (item || collapsed) form.querySelector('input, select').focus();
  };
  show();
  return { form, show };
}
