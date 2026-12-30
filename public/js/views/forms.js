// Form parts shared by the pages.
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { clearProblem } from '../problems.js';
import { askConfirm, forgetChanges, openFrame, watchForm } from './popup.js';

export const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));
/** A round mark next to a name: its text appears as a hint, and is read aloud. A click in it does not reach the label or the section it is in. */
const mark = (icon, text) => h('span', { class: `mark ${icon}`, role: 'img', tabindex: '0', 'aria-label': text, 'data-tip': text, onclick: (event) => event.preventDefault() }, actionIcon(icon, 14));
/** Explains something that does not need to be always in sight. */
export const info = (text) => mark('info', text);
/** Something is missing here. */
export const alertMark = (text) => mark('alert', text);
/** A title, with what explains it and what is missing in its part of the page. */
export const heading = (level, title, { info: explanation, missing, ...attributes } = {}) =>
  h(level, attributes, title, explanation && [info(explanation)], missing && alertMark(missing));
/** What is still to be done, in a few words. "detail" is the hint of its mark, and "action" is a link that does it. */
export const todo = (text, { detail, action, ...attributes } = {}) => h('p', { ...attributes, class: 'todo' },
  detail ? alertMark(detail) : h('span', { class: 'mark alert', 'aria-hidden': 'true' }, actionIcon('alert', 14)), h('span', {}, text), action);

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
    ...attributes, class: `fold ${className || ''}`.trim(), open: openFolds.has(id),
    ontoggle: ({ currentTarget }) => id && openFolds[currentTarget.open ? 'add' : 'delete'](id),
  }, h('summary', {}, icon && h('span', { class: 'fold-icon' }, icon), h(level, { class: 'grow' }, title), end), content);
}

/**
 * Part of a form, in a card with a drawing and a title. A part that is seldom needed can start closed, and "required" puts
 * the mark in the title, and "info" explains it. Nothing when it has no fields.
 */
export function section(title, fields, { closed = false, icon = actionIcon('document', 20), required = false, info: explanation, class: className = '', ...attributes } = {}) {
  const shown = [fields].flat(Infinity).filter(Boolean);
  if (!shown.length) return null;
  const content = h('div', { class: 'fields' }, shown);
  if (closed) return fold(null, { ...attributes, class: className, icon, title, level: 'h3' }, content);
  return h('div', { ...attributes, class: `section ${className}`.trim(), ...(title && { role: 'group', 'aria-label': title }) },
    title && h('h3', {}, h('span', { class: 'fold-icon' }, icon), title, required && star(), explanation && info(explanation)), content);
}

/** The parts of a form in cards. Fields that are in none go together in one without a title, and notes stay between them. */
function inCards(parts) {
  let loose = null;
  return parts.flatMap((part) => {
    if (part.matches('.section, .fold, .cards, p')) {
      loose = null;
      return [part];
    }
    if (loose) {
      loose.lastChild.append(part);
      return [];
    }
    loose = section(null, part);
    return [loose];
  });
}

/** Names and values, without those that are not known. */
export const factList = (items) => h('dl', { class: 'facts' }, items.filter(([, value]) => value).map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, value))));

export const checkbox = (label, attributes) => h('label', {}, h('input', { type: 'checkbox', ...attributes }), label);
/** The values of the boxes with a name that are ticked. */
export const checked = (form, name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].map((input) => input.value);

/** The box that says if a search looks in the archive too. onchange() runs after a change. */
export const archiveBox = (id, onchange, isOn = false) => h('input', { type: 'checkbox', id, name: 'archive', checked: isOn, onchange });
/** After nothing was found: looks in the archive too. Nothing when it was already in the search, or is empty. */
export const searchArchive = (box, { archivedYears }) => archivedYears.length > 0 && !box.checked && [' ', button('searchArchive', () => box.click(), 'link')];

/** What must exist first is explained, instead of a form that would be refused. */
export const needs = (key) => h('p', { class: 'needs' }, t(key));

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

/** A button with only a drawing. What it does appears as a hint, and is read aloud. */
export const iconButton = (icon, key, onclick, className = '') =>
  h('button', { type: 'button', class: `icon-button ${className}`.trim(), 'aria-label': t(key), 'data-tip': t(key), onclick }, actionIcon(icon, 20));

/**
 * A form in a popup, that adds an item or edits the one passed to show(item, target). "place" goes in the page, with the
 * button that adds or, without "addLabel", empty. When the page is already a popup, the form opens inside it: where the
 * button is or, to edit, in the place of the target, such as a row of a list. "alwaysOpen" shows it there without a button,
 * and "addIcon" makes the button a drawing, or "addButton(onclick)" gives another one.
 * "about" says in the popup what the item is for, "icon" is its drawing, and nameOf(item) says which one is edited. "leave"
 * closes the popup of a form that is all there is in it. save(item, form) gives a promise that is true when it was saved.
 */
export function itemForm({ id, build, save, remove, addLabel, addIcon, addButton = (onclick) => iconButton(addIcon, addLabel, onclick), saveLabel = 'save', removeLabel = 'remove', editTitle = 'edit', nameOf = (item) => item.name, about, icon, wide = false, alwaysOpen = false, leave: leavePopup }) {
  const form = h('form', { class: 'entry-form', id: `${id}-form` });
  const place = h('div', { class: 'form-place' });
  let leave = null; // takes the form out of where it is open
  let frame = null; // the popup it opened
  let saving = false;
  watchForm(form);

  function rest() {
    const undo = leave;
    leave = null;
    frame = null;
    undo?.();
    if (alwaysOpen) open(undefined);
    else if (addIcon && addLabel) {
      place.replaceChildren(addButton(() => show()));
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
    const isWhole = Boolean(leavePopup) || (!alwaysOpen && !place.closest('dialog')); // it is all there is in its popup
    form.classList.toggle('editing', Boolean(item) || !alwaysOpen || isWhole);
    form.classList.toggle('framed', isWhole);
    const parts = build(item, form).flat().filter(Boolean);
    form.replaceChildren(...(isWhole ? inCards(parts) : parts));
    forgetChanges(form);
    form.append(h('div', { class: 'actions' },
      form.querySelector('.star') && requiredNote(),
      item && remove && button(removeLabel, async () => {
        const popup = leave;
        if (!await askConfirm({ title: t('confirmRemove'), about: [nameOf(item), about].filter(Boolean).join(' · '), text: t('confirmRemoveHint'), action: t(removeLabel) })) return;
        if (await remove(item) && popup && popup === leave) rest();
      }, 'danger'),
      (item || !alwaysOpen || isWhole) && button('cancel', () => (leavePopup ?? frame?.leave ?? rest)()),
      h('button', { class: 'primary' }, t(item ? saveLabel : addLabel))));
  }

  function open(item, target) {
    fill(item);
    const inPopup = alwaysOpen || place.closest('dialog');
    if (inPopup && item && target) leave = putInPlace(form, target);
    else if (inPopup) place.replaceChildren(form);
    else {
      const opened = openFrame({
        id: form.id, title: item ? [t(editTitle), nameOf(item)].filter(Boolean).join(' · ') : t(addLabel), about, icon: icon ?? actionIcon(item ? 'edit' : 'add', 22), size: wide && 'wide',
      }, form);
      opened.dialog.addEventListener('close', () => { if (leave === opened.close) rest(); });
      frame = opened;
      leave = opened.close;
    }
  }

  const show = (item, target = null) => {
    rest();
    open(item, target);
    if (item || !alwaysOpen) form.querySelector('input:not([type="hidden"]), select')?.focus();
  };
  rest();
  return { form, show, place };
}
