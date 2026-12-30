// The popup that every page uses: a header with a drawing, the title and what it is about, the mistake to correct, and the content, which scrolls under them.
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { createDialog } from '../popups.js';
import { markMissing } from './missing.js';

const changed = new WeakSet(); // the forms where something was typed or chosen

/** Remembers when the user changes a form. What only changes the fields that are shown has "data-browse". */
export function watchForm(form) {
  for (const event of ['input', 'change']) form.addEventListener(event, ({ target }) => { if (!target.closest('[data-browse]')) changed.add(form); });
}
export const forgetChanges = (form) => changed.delete(form);

/**
 * Opens a popup: { dialog, body, close, leave }. "size" is small or wide, "tools" are buttons next to the one that closes,
 * and "tone" is danger. leave() closes it too, but first asks about what was typed and not saved.
 */
export function openFrame({ id, title, about, icon, size, tone, tools }, ...content) {
  const { dialog, close, open } = createDialog(size ? `${size}-popup` : '', `${id}-title`);
  const body = h('div', { class: 'popup-body' }, content);
  const hasChanges = () => [...body.querySelectorAll('form')].some((form) => changed.has(form));
  const leave = async () => {
    if (!hasChanges() || await askConfirm({ title: t('discardChanges'), text: t('discardHint'), action: t('discard'), back: t('keepEditing'), icon: 'warning' })) close();
  };
  dialog.append(h('div', { class: 'popup-frame' },
    h('div', { class: 'popup-head' },
      icon && h('span', { class: `popup-icon ${tone ?? ''}`.trim() }, icon),
      h('div', { class: 'grow' }, h('h2', { id: `${id}-title` }, title), about && h('p', { class: 'muted' }, about)),
      tools,
      h('button', { type: 'button', class: 'icon-button popup-close', 'aria-label': t('close'), 'data-tip': t('close'), onclick: leave }, actionIcon('close', 20))),
    h('p', { class: 'problem negative', role: 'alert' }),
    body));
  dialog.addEventListener('cancel', (event) => { // Escape
    if (event.target !== dialog || !hasChanges()) return;
    event.preventDefault();
    leave();
  });
  open();
  queueMicrotask(() => markMissing(dialog)); // after its content is in place
  return { dialog, body, close, leave };
}

/** Asks before something that cannot be taken back at once. Gives a promise that is true when the answer is yes. */
export const askConfirm = ({ title, about, text, action, back = t('cancel'), icon = 'remove' }) => new Promise((resolve) => {
  let answer = false;
  const no = h('button', { type: 'button', onclick: () => close() }, back);
  const { dialog, close } = openFrame({ id: 'confirm', title, about, icon: actionIcon(icon, 22), size: 'small', tone: 'danger' },
    text && h('p', {}, text),
    h('div', { class: 'actions popup-foot' }, no, h('button', { type: 'button', class: 'danger', onclick: () => { answer = true; close(); } }, action)));
  dialog.classList.add('confirm');
  dialog.setAttribute('role', 'alertdialog');
  dialog.addEventListener('close', () => resolve(answer));
  no.focus();
});

/**
 * A popup about something that is saved apart, such as a phone, with its lists and forms. draw(context) gives its content,
 * where context.leave() closes it, and a change that is saved closes it. With "stays" it is drawn again instead, with what was
 * saved, so that more can be added. It closes when draw() gives nothing, because what it was about is gone.
 */
export function openPopup(context, { draw, stays = false, ...frame }) {
  const saved = h('p', { class: 'saved', role: 'status' });
  const change = async (action, message) => {
    // Only one form is saved, and what was typed in the others would be lost.
    if (stays && [...opened.body.querySelectorAll('form')].filter((form) => changed.has(form)).length > 1
      && !await askConfirm({ title: t('discardOthers'), text: t('discardOthersHint'), action: t('saveAnyway'), back: t('keepEditing'), icon: 'warning' })) return false;
    const isSaved = await context.change(action, message);
    if (isSaved && stays) {
      fill();
      saved.replaceChildren([message ?? t('saved')].flat().join(' · '));
    } else if (isSaved) opened.close();
    return isSaved;
  };
  const opened = openFrame({ id: 'popup', ...frame });
  function fill() {
    const parts = [draw({ ...context, change, leave: () => opened.leave() })].flat(Infinity).filter(Boolean);
    if (!parts.length) return opened.close();
    const { scrollTop } = opened.body;
    opened.body.replaceChildren(...parts);
    opened.body.scrollTop = scrollTop;
    markMissing(opened.dialog);
  }
  if (stays) {
    opened.dialog.querySelector('.problem').after(saved);
    opened.body.addEventListener('input', () => saved.replaceChildren());
  }
  fill();
}
