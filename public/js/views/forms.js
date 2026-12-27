// Form parts shared by the pages.
import { h } from '../dom.js';
import { t } from '../i18n.js';

export const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));
export const field = (label, control) => h('label', { class: 'field' }, label, control);

/** Marks what was typed as sent, so that the page does not put it back after saving. */
export const markSent = (form) => form.querySelectorAll('input').forEach((input) => { input.defaultValue = input.value; });

/** A form that adds an item, or edits the one passed to show(). A collapsed form starts as a button. */
export function itemForm({ id, build, save, remove, addLabel, collapsed = false }) {
  const form = h('form', { class: 'entry-form', id: `${id}-form` });
  const show = (item, open = !collapsed) => {
    form.onsubmit = (event) => {
      event.preventDefault();
      save(item, form);
    };
    form.classList.toggle('editing', Boolean(item) || (collapsed && open));
    if (!item && !open) {
      form.replaceChildren(button(addLabel, () => show(undefined, true)));
      return;
    }
    form.replaceChildren(...build(item, form), h('div', { class: 'actions' },
      h('button', { class: 'primary' }, t(item ? 'save' : addLabel)),
      (item || collapsed) && button('cancel', () => show()),
      item && button('remove', () => remove(item), 'danger')));
    if (item || collapsed) form.querySelector('input').focus();
  };
  show();
  return { form, show };
}
