// Everything that opens over the page in the style of the application: hints, form messages and calendars.
import { showInvalid, unmarkField } from './problems.js';
import { h, svg } from './dom.js';
import { formatMonth, monthName, t, weekdayName } from './i18n.js';

let tip = null; // the hint being shown: { element, target }

/** Hints with more than a text, such as a picture. What "data-tip" says is what is read aloud. */
const richTips = new WeakMap();
export const richTip = (target, build) => richTips.set(target, build);

function hideTip() {
  tip?.element.remove();
  tip?.target.removeAttribute('aria-describedby');
  tip = null;
}

/** Places a popup next to an element, inside the window. */
function place(popup, anchor, side) {
  const [box, size] = [anchor.getBoundingClientRect(), popup.getBoundingClientRect()];
  const above = box.top - size.height - 6;
  const below = box.bottom + 6;
  const fitsBelow = below + size.height < window.innerHeight;
  const top = side === 'above' ? (above > 6 ? above : below) : (fitsBelow || above < 6 ? below : above);
  const left = side === 'above' ? box.left + (box.width - size.width) / 2 : box.left;
  popup.style.top = `${top}px`;
  popup.style.left = `${Math.max(6, Math.min(left, document.documentElement.clientWidth - size.width - 6))}px`;
}

function showTip(target, text) {
  if (tip?.target === target) return;
  hideTip();
  const element = h('div', { class: 'tip', id: 'tip', role: 'tooltip', popover: 'manual' }, richTips.get(target)?.() ?? text);
  (target.closest('dialog') ?? document.body).append(element);
  element.showPopover?.();
  target.setAttribute('aria-describedby', 'tip');
  tip = { element, target };
  place(element, target, 'above');
}

/** Elements with "data-tip" show it on hover and on keyboard focus. Forms explain what is wrong in the same way. */
export function installPopups() {
  if (document.documentElement.dataset.popups) return;
  document.documentElement.dataset.popups = 'ready';
  const showFor = ({ target, pointerType }) => {
    if (pointerType === 'touch') return; // a finger does not hover: it shows the hint with a tap
    const owner = target.closest?.('[data-tip]');
    if (owner) showTip(owner, owner.dataset.tip);
    else if (tip?.target.dataset.tip) hideTip();
  };
  document.addEventListener('pointerover', showFor);
  document.addEventListener('click', ({ target }) => {
    const owner = target.closest?.('[data-tip]');
    if (owner && !owner.closest('button:not([aria-disabled="true"]), a, input, select')) showTip(owner, owner.dataset.tip);
  });
  document.addEventListener('focusin', ({ target }) => { if (target.matches('[data-tip]:focus-visible')) showTip(target, target.dataset.tip); });
  for (const event of ['focusout', 'pointerdown', 'input']) document.addEventListener(event, hideTip);
  document.addEventListener('scroll', ({ target }) => {
    hideTip();
    if (!menu?.root.contains(target)) closeMenu(); // a long list scrolls inside
  }, true);
  document.addEventListener('keydown', ({ key }) => { if (key === 'Escape') hideTip(); });
  for (const event of ['input', 'change']) document.addEventListener(event, ({ target }) => unmarkField(target));
  document.addEventListener('invalid', (event) => {
    event.preventDefault();
    const { target } = event;
    showInvalid(target);
    if (target.form && [...target.form.elements].find((item) => item.validity && !item.validity.valid) !== target) return;
    target.focus();
    showTip(target, t(target.validity.valueMissing ? 'fillIn' : 'invalidValue'));
  }, true);
}

let menu = null; // the open menu: { root, anchor }
let menuClosed = { anchor: null, at: 0 };

function closeMenu() {
  if (!menu) return;
  menuClosed = { anchor: menu.anchor, at: Date.now() };
  menu.root.remove();
  menu.anchor.setAttribute('aria-expanded', 'false');
  menu = null;
}

/**
 * A list of actions next to a button: [{ text, action, disabled }]. In a list of choices "current" is the one chosen, "detail" a
 * word at the end, and "blocked" says, as a hint, why one cannot be chosen.
 */
export function openMenu(anchor, items, className = '') {
  hideTip();
  // The click that closes the menu by being outside of it must not open it again.
  if (menuClosed.anchor === anchor && Date.now() - menuClosed.at < 200) return;
  if (menu?.anchor === anchor) {
    closeMenu();
    menuClosed.at = 0;
    return;
  }
  closeMenu();
  const root = h('div', {
    class: `menu ${className}`.trim(), role: 'menu', popover: 'auto',
    onkeydown: (event) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const options = [...root.querySelectorAll('button:not(:disabled)')];
      options.at((options.indexOf(document.activeElement) + step) % options.length).focus();
    },
  }, items.map(({ text, action, disabled, current, detail, blocked }) => h('button', {
    type: 'button', role: current === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': current !== undefined && String(current), disabled, 'aria-disabled': blocked && 'true', 'data-tip': blocked,
    onclick: () => { if (!blocked) { closeMenu(); action(); } },
  }, text, detail && h('span', { class: 'muted' }, detail))));
  openRoot(root, anchor);
  (root.querySelector('[aria-checked="true"]') ?? root.querySelector('button:not(:disabled)'))?.focus();
}

/** Opens or closes a panel below a button, with any content. */
export function openPanel(anchor, content, className, label) {
  hideTip();
  if (menuClosed.anchor === anchor && Date.now() - menuClosed.at < 200) return;
  const isOpen = menu?.anchor === anchor;
  closeMenu();
  menuClosed.at = 0;
  if (isOpen) return;
  const root = h('div', { class: `menu panel ${className}`, role: 'dialog', 'aria-label': label, popover: 'auto' }, content);
  openRoot(root, anchor);
  root.querySelector('button:not([hidden])')?.focus({ preventScroll: true });
}

function openRoot(root, anchor) {
  anchor.after(root);
  anchor.setAttribute('aria-expanded', 'true');
  menu = { root, anchor };
  root.addEventListener('toggle', ({ newState }) => { if (newState === 'closed' && menu?.root === root) closeMenu(); });
  root.showPopover?.();
  place(root, anchor, 'below');
}

const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const MOST_OPTIONS = 80; // in a longer list it is easier to type
let combos = 0;

/**
 * A text input with a list that gets shorter while typing. getOptions() returns [{ value, detail, name }]. What is not in
 * the list can be used too. "name" is another way to type a value, used when only one option has it. onchoose(value) runs when the value changes.
 */
export function comboInput({ onchoose, ...attributes }, getOptions) {
  combos += 1;
  const id = `combo-${combos}`;
  const input = h('input', { autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-controls': id, ...attributes });
  let list = null;
  let active = -1;
  let filtered = false;

  const close = () => {
    list?.remove();
    list = null;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    document.removeEventListener('scroll', follow, true);
  };
  const follow = ({ target }) => { if (target !== list) place(list, wrapper, 'below'); };
  const use = (value) => {
    const all = getOptions();
    const named = all.filter(({ name }) => name && plain(name) === plain(value));
    input.value = (all.find((option) => plain(option.value) === plain(value)) ?? (named.length === 1 ? named[0] : null))?.value ?? value.trim();
    close();
    onchoose?.(input.value);
  };
  const highlight = (index) => {
    const items = [...list.querySelectorAll('[role="option"]')];
    if (!items.length) return;
    active = (index + items.length) % items.length;
    items.forEach((item, position) => item.setAttribute('aria-selected', String(position === active)));
    input.setAttribute('aria-activedescendant', items[active].id);
    items[active].scrollIntoView?.({ block: 'nearest' });
  };
  const draw = () => {
    const words = filtered ? plain(input.value).split(/\s+/).filter(Boolean) : [];
    const all = getOptions();
    const found = all.filter(({ value, detail = '' }) => words.every((word) => plain(`${value} ${detail}`).includes(word)));
    const item = (value, content, index) => h('div', { role: 'option', id: `${id}-${index}`, 'aria-selected': 'false', 'data-value': value, onclick: () => { use(value); input.focus(); } }, content);
    const own = filtered && input.value.trim() && !all.some(({ value }) => plain(value) === plain(input.value));
    const shown = found.slice(0, MOST_OPTIONS);
    list.replaceChildren(...[
      shown.map(({ value, detail }, index) => item(value, [value, detail && h('span', { class: 'muted' }, ` · ${detail}`)].filter(Boolean), index)),
      found.length > shown.length && h('p', { class: 'muted' }, t('moreOptions', { count: found.length - shown.length })),
      own && item(input.value.trim(), t('useTyped', { text: input.value.trim() }), shown.length),
    ].flat().filter(Boolean));
    active = -1;
    list.hidden = list.children.length === 0;
    place(list, wrapper, 'below');
  };
  const open = () => {
    if (list || input.disabled) return;
    hideTip();
    list = h('div', { class: 'menu options', role: 'listbox', id, popover: 'manual', 'aria-label': t('chooseOption'), onmousedown: (event) => event.preventDefault(), onclick: (event) => event.preventDefault() });
    list.style.minWidth = `${wrapper.getBoundingClientRect().width}px`;
    wrapper.append(list);
    list.showPopover?.();
    input.setAttribute('aria-expanded', 'true');
    document.addEventListener('scroll', follow, true);
    draw();
  };

  input.addEventListener('click', () => { filtered = false; open(); });
  input.addEventListener('input', () => { filtered = true; if (list) draw(); else open(); });
  input.addEventListener('change', () => use(input.value));
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (step) {
      event.preventDefault();
      if (!list) { filtered = false; open(); }
      if (list) highlight(active < 0 && step < 0 ? -1 : active + step);
    } else if (event.key === 'Enter' && list && active >= 0) {
      event.preventDefault();
      use(list.querySelectorAll('[role="option"]')[active].dataset.value);
    } else if (event.key === 'Escape' && list) {
      event.stopPropagation();
      close();
    }
  });
  const wrapper = h('span', { class: 'picker' }, input,
    h('button', {
      type: 'button', tabindex: '-1', 'aria-label': t('chooseOption'), onmousedown: (event) => event.preventDefault(),
      onclick: () => {
        if (list) return close();
        filtered = false;
        input.focus();
        open();
      },
    }, '▾'));
  return wrapper;
}

const pad = (number) => String(number).padStart(2, '0');

function calendar(input, close) {
  const monthly = input.type === 'month';
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  let [year, month] = (input.value || today).split('-').map(Number);
  const root = h('div', { class: 'calendar', role: 'dialog', 'aria-label': t('openCalendar'), popover: 'auto', onclick: (event) => event.preventDefault() });

  const choose = (value) => {
    input.value = value;
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    close();
    input.focus();
  };
  const move = (step) => {
    const index = monthly ? year * 12 + month - 1 + step * 12 : year * 12 + month - 1 + step;
    [year, month] = [Math.floor(index / 12), (index % 12) + 1];
    draw();
  };
  const option = (value, text, current) => h('button', {
    type: 'button', class: value === current ? 'is-today' : null, 'data-value': value, 'aria-pressed': String(value === input.value), onclick: () => choose(value),
  }, text);

  function draw() {
    const start = `${year}-${pad(month)}`;
    const blanks = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7; // weeks start on Monday
    root.replaceChildren(
      h('div', { class: 'calendar-head' },
        h('button', { type: 'button', 'aria-label': t('before'), onclick: () => move(-1) }, '‹'),
        h('strong', { 'aria-live': 'polite' }, monthly ? year : formatMonth(start)),
        h('button', { type: 'button', 'aria-label': t('after'), onclick: () => move(1) }, '›')),
      monthly
        ? h('div', { class: 'calendar-months' }, Array.from({ length: 12 }, (_, index) =>
          option(`${year}-${pad(index + 1)}`, monthName(index), today.slice(0, 7))))
        : h('div', { class: 'calendar-days' },
          Array.from({ length: 7 }, (_, index) => h('span', {}, weekdayName(index))),
          Array.from({ length: blanks }, () => h('i')),
          Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, index) =>
            option(`${start}-${pad(index + 1)}`, index + 1, today))),
      h('div', { class: 'calendar-foot' },
        h('button', { type: 'button', class: 'link', onclick: () => choose(monthly ? today.slice(0, 7) : today) }, t(monthly ? 'thisMonth' : 'todayShort')),
        !input.required && h('button', { type: 'button', class: 'link', onclick: () => choose('') }, t('clear'))));
  }

  root.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: monthly ? -3 : -7, ArrowDown: monthly ? 3 : 7 }[event.key];
    const options = [...root.querySelectorAll('[data-value]')];
    const index = options.indexOf(document.activeElement);
    if (!step || index < 0) return;
    event.preventDefault();
    options[Math.max(0, Math.min(options.length - 1, index + step))].focus();
  });
  draw();
  return root;
}

/** An input of type "date" or "month" that opens the calendar of the application. */
export function dateInput(attributes) {
  const input = h('input', attributes);
  let popup = null;
  let closed = 0;
  const close = () => {
    if (popup) closed = Date.now();
    popup?.remove();
    popup = null;
  };
  const open = () => {
    // The click that closes the calendar by being outside of it must not open it again.
    if (popup || Date.now() - closed < 200) return close();
    popup = calendar(input, close);
    wrapper.append(popup);
    popup.addEventListener('toggle', ({ newState }) => { if (newState === 'closed') close(); });
    popup.showPopover?.();
    place(popup, wrapper, 'below');
    (popup.querySelector('[aria-pressed="true"]') ?? popup.querySelector('.is-today') ?? popup.querySelector('[data-value]')).focus();
  };
  const wrapper = h('span', { class: 'picker' }, input,
    h('button', { type: 'button', 'aria-label': t('openCalendar'), onclick: open },
      svg('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' },
        svg('path', { d: 'M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2v3M10.5 2v3', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4 }))));
  return wrapper;
}

/**
 * A window over the page: { dialog, close, open }. It closes with Escape, with a click outside, unless something is being
 * typed in it, and when the page changes. Its parts are added by the caller.
 */
export function createDialog(className, titleId) {
  const dialog = h('dialog', { class: `popup ${className}`, 'aria-labelledby': titleId });
  const close = () => dialog.close();
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', close);
    dialog.remove();
  });
  dialog.addEventListener('click', ({ target }) => { if (target === dialog && !dialog.querySelector('.entry-form.editing')) close(); });
  window.addEventListener('hashchange', close);
  return { dialog, close, open: () => { document.body.append(dialog); dialog.showModal(); } };
}
