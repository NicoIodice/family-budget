// Form parts shared by the pages.
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { clearProblem } from '../problems.js';
import { createDialog } from '../popups.js';

export const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));
/** The mark of what has to be filled in. The browser says it to who cannot see it. */
export const star = () => h('span', { class: 'star', 'aria-hidden': 'true' }, ' *');
const requiredNote = () => h('p', { class: 'muted required-note' }, t('requiredNote'));

/** Whether the user has to fill in a control. A list that always has something chosen does not need it. */
const mustFill = (control) => [control, ...control.querySelectorAll('input, select')].some((element) =>
  element.matches('input[required]') || (element.matches('select[required]') && [...element.options].some(({ value }) => value === '')));

/** A control with its name above. "size" is wide (two columns of the form) or full (the whole row). */
export const field = (label, control, size) => h('label', { class: `field ${size ?? ''}`.trim() }, h('span', {}, label, mustFill(control) && star()), control);

const openFolds = new Set(); // those that were opened stay open after a change

/** A section that closes, with a drawing, a title and what matters of it at the end. With an "id" it is remembered whether it is open. */
export function fold(id, { icon, title, end, level = 'h4', class: className = '', ...attributes }, ...content) {
  return h('details', {
    ...attributes, class: `fold ${className}`.trim(), open: openFolds.has(id),
    ontoggle: ({ currentTarget }) => id && openFolds[currentTarget.open ? 'add' : 'delete'](id),
  }, h('summary', {}, icon && h('span', { class: 'fold-icon' }, icon), h(level, { class: 'grow' }, title), end), content);
}

/** Part of a long form, with a title. A part that is seldom needed can start closed. */
export function section(title, fields, { closed = false, ...attributes } = {}) {
  const content = h('div', { class: 'fields' }, fields);
  const className = `section ${attributes.class ?? ''}`.trim();
  return closed
    ? fold(null, { ...attributes, icon: actionIcon('document', 22), title, level: 'h3' }, content)
    : h('div', { ...attributes, class: className, role: 'group', 'aria-label': title }, h('h3', {}, title), content);
}

/** Names and values, without those that are not known. */
export const factList = (items) => h('dl', { class: 'facts' }, items.filter(([, value]) => value).map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, value))));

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
    line?.remove();
    target.hidden = false;
    target.classList.remove('in-place');
  };
}

/** Opens a form in a popup. Returns what closes it. */
function putInPopup(form, { title, about, wide, onclose }) {
  const { dialog, close, open } = createDialog(`form-popup${wide ? ' wide-popup' : ''}`, `${form.id}-title`);
  dialog.append(h('div', {},
    h('div', { class: 'page-head' }, h('h2', { id: `${form.id}-title` }, title), button('close', close)),
    about && h('p', { class: 'muted' }, about),
    h('p', { class: 'problem negative', role: 'alert' }),
    form));
  dialog.addEventListener('close', onclose);
  open();
  return close;
}

/** A popup about something that is saved apart, such as a phone, with its lists and forms. draw(context) gives its content, and a change that is saved closes it. */
export function openPopup(context, { title, about, draw }) {
  const { dialog, close, open } = createDialog('charge-popup', 'charge-title');
  const change = async (action, message) => {
    const saved = await context.change(action, message);
    if (saved) close();
    return saved;
  };
  dialog.append(h('div', {},
    h('div', { class: 'page-head' }, h('h2', { id: 'charge-title' }, title), button('close', close)),
    h('p', { class: 'problem negative', role: 'alert' }),
    about && h('p', { class: 'muted' }, about),
    draw({ ...context, change })));
  open();
}

/** A button with only a drawing. What it does appears as a hint, and is read aloud. */
export const iconButton = (icon, key, onclick, className = '') =>
  h('button', { type: 'button', class: `icon-button ${className}`.trim(), 'aria-label': t(key), 'data-tip': t(key), onclick }, actionIcon(icon, 20));

/**
 * A form in a popup, that adds an item or edits the one passed to show(item, target). "place" goes in the page, with the
 * button that adds or, without "addLabel", empty. When the page is already a popup, the form opens inside it: where the
 * button is or, to edit, in the place of the target, such as a row of a list. "alwaysOpen" shows it there without a button,
 * and "addIcon" makes the button a drawing.
 * "about" says in the popup what the item is for, and nameOf(item) which one is edited. save(item, form) gives a promise
 * that is true when it was saved.
 */
export function itemForm({ id, build, save, remove, addLabel, addIcon, saveLabel = 'save', removeLabel = 'remove', editTitle = 'edit', nameOf = (item) => item.name, about, wide = false, alwaysOpen = false }) {
  const form = h('form', { class: 'entry-form', id: `${id}-form` });
  const place = h('div', { class: 'form-place' });
  let leave = null; // takes the form out of where it is open
  let saving = false;

  function rest() {
    const undo = leave;
    leave = null;
    undo?.();
    if (alwaysOpen) open(undefined);
    else if (addIcon && addLabel) {
      place.replaceChildren(iconButton(addIcon, addLabel, () => show()));
      place.firstChild.id = `${id}-add`;
    } else place.replaceChildren(...(addLabel ? [h('button', { type: 'button', id: `${id}-add`, onclick: () => show() }, t(addLabel))] : []));
  }

  function fill(item) {
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (saving) return; // pressing twice would add it twice
      saving = true;
      clearProblem(form.closest('dialog'));
      try {
        const popup = leave;
        const saved = await save(item, form);
        if (saved && popup && popup === leave) rest();
        // The next one can be added with the keyboard.
        if (saved && !item && !alwaysOpen) document.getElementById(`${id}-add`)?.focus();
      } finally {
        saving = false;
      }
    };
    form.classList.toggle('editing', Boolean(item) || !alwaysOpen);
    // The note about the mark comes after the fields that have it.
    form.replaceChildren(...build(item, form).flat().filter(Boolean));
    form.append(...[h('div', { class: 'actions' },
      h('button', { class: 'primary' }, t(item ? saveLabel : addLabel)),
      (item || !alwaysOpen) && button('cancel', rest),
      item && remove && button(removeLabel, async () => {
        const popup = leave;
        if (await remove(item) && popup && popup === leave) rest();
      }, 'danger')),
    form.querySelector('.star') && requiredNote()].filter(Boolean));
  }

  function open(item, target) {
    fill(item);
    const inPopup = alwaysOpen || place.closest('dialog');
    if (inPopup && item && target) leave = putInPlace(form, target);
    else if (inPopup) place.replaceChildren(form);
    else {
      const close = putInPopup(form, { title: item ? [t(editTitle), nameOf(item)].filter(Boolean).join(' · ') : t(addLabel), about, wide, onclose: () => { if (leave === close) rest(); } });
      leave = close;
    }
  }

  const show = (item, target = null) => {
    rest();
    open(item, target);
    if (item || !alwaysOpen) form.querySelector('input:not([type="hidden"]), select').focus();
  };
  rest();
  return { form, show, place };
}
