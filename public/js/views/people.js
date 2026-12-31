// The members where something is about them: a circle with their picture or their initials, and who pays, alone or divided.
import { parseAmount, sum } from '../budget.js';
import { h } from '../dom.js';
import { formatCount, formatPlain, t } from '../i18n.js';
import { actionIcon, personIcon } from '../icons.js';
import { currentMembers, fullName, initialsOf } from '../members.js';
import { showProblem } from '../problems.js';
import { button, options, star } from './forms.js';
import { pictureOf } from './pictures.js';
import { openFrame } from './popup.js';

export const SEVERAL = 'several';
const percentText = (percent) => `${formatCount(percent)}%`;

/** The initials of a member or, when there is no name yet, a drawing. */
export const initials = (member, size) => (initialsOf(member) ? h('span', { class: 'initials' }, initialsOf(member)) : personIcon(size));

function personPicture(member, state, attributes = {}) {
  const address = pictureOf('members', member.id, state);
  return h('span', { ...attributes, class: 'person-picture' }, address ? h('img', { src: address, alt: '' }) : initials(member, 20));
}
/** A member in a line: the circle and the name. */
export const personLine = (member, state) => h('span', { class: 'person-shown' }, personPicture(member, state), h('span', {}, member.name));
/** The button of a person: the circle, with the name as a hint, and a mark that is seen when they are chosen. */
export const personButton = (member, state, onclick) => h('button', { type: 'button', class: 'person', 'data-person': member.id, 'aria-label': fullName(member), 'data-tip': fullName(member), onclick }, personPicture(member, state), h('span', { class: 'person-mark' }));
export function markPerson(person, percent) {
  person.setAttribute('aria-pressed', String(percent > 0));
  person.querySelector('.person-mark').textContent = percent > 0 && percent < 100 ? percentText(percent) : '✓';
  return person;
}
/** Who pays something, only to be seen: a circle for each one, with the name as a hint. */
export const peopleOf = (shares, state) => h('span', { class: 'people-shown' }, shares.map(({ memberId, percent }) => {
  const member = state.config.members.find(({ id }) => id === memberId) ?? { id: memberId, name: '?' };
  return h('span', { class: 'person-shown' }, personPicture(member, state, { 'data-tip': fullName(member), role: 'img', 'aria-label': fullName(member) }), percent < 100 && h('span', {}, percentText(percent)));
}));

/** The button that divides. It has a text, so that it is not taken for a person. */
export const divideButton = (onclick) => h('button', { type: 'button', class: 'divide', 'aria-haspopup': 'dialog', 'data-tip': t('divideBetween'), onclick }, actionIcon('percent', 16), t('divide'));

const equalShares = (ids) => ids.map((memberId, index) => {
  const part = Math.floor(10_000 / ids.length) / 100;
  return { memberId, percent: index ? part : sum([100, -part * (ids.length - 1)]) };
});
/** What a division starts with: the one there is or, with one person, half for them and half for someone else, first of the tax return. */
function firstShares(shares, members) {
  if (shares?.length > 1) return shares;
  const rank = ({ id, taxRole }) => (id === shares?.[0]?.memberId ? 0 : ['taxpayerA', 'taxpayerB'].includes(taxRole) ? 1 : 2);
  return equalShares(members.toSorted((a, b) => rank(a) - rank(b)).slice(0, 2).map(({ id }) => id));
}

/** The percentages in the fields of a form. */
export const typedShares = (elements, members) => members.filter(({ id }) => elements[`share-${id}`])
  .map(({ id }) => ({ memberId: id, percent: parseAmount(elements[`share-${id}`].value) })).filter(({ percent }) => percent);

/** A percentage for each person, with what is missing for 100. Between two, one gets what the other leaves. */
function shareRows(state, members, shares) {
  const inputs = members.map((member) => h('input', {
    name: `share-${member.id}`, inputmode: 'decimal', autocomplete: 'off', placeholder: '0', 'aria-label': t('percentOf', { name: member.name }), oninput: ({ target }) => typed(target),
  }));
  const valueOf = (input) => {
    try {
      return parseAmount(input.value) ?? 0;
    } catch {
      return null;
    }
  };
  const total = h('span', { role: 'status' });
  const update = () => {
    const values = inputs.map(valueOf);
    const left = values.includes(null) ? null : sum([100, ...values.map((value) => -value)]);
    total.textContent = left === null ? t('errors.invalidShares') : t(left > 0 ? 'percentLeft' : left < 0 ? 'percentOver' : 'percentTotal', { percent: percentText(Math.abs(left)) });
    total.className = left === 0 ? 'muted' : 'wrong';
  };
  const typed = (input) => {
    const value = valueOf(input);
    if (inputs.length === 2 && value !== null && value >= 0 && value <= 100) inputs.find((other) => other !== input).value = formatPlain(sum([100, -value]));
    update();
  };
  const fill = (next) => {
    inputs.forEach((input, index) => { input.value = formatPlain(next.find(({ memberId }) => memberId === members[index].id)?.percent ?? null); });
    update();
  };
  fill(shares);
  return h('div', { class: 'share-rows' },
    members.map((member, index) => h('label', { class: 'share-row' }, personPicture(member, state), h('span', { class: 'grow' }, member.name), inputs[index], '%')),
    h('div', { class: 'share-foot' }, total, button('equalParts', () => {
      const some = members.filter((_, index) => valueOf(inputs[index]) > 0);
      fill(equalShares((some.length > 1 ? some : members).map(({ id }) => id)));
    }, 'link')));
}

/** The small popup that divides something. use(shares) gets what was chosen, which is one person when they pay everything. */
function openDivision({ state, members, shares, use }) {
  const form = h('form', { class: 'share-form', novalidate: true, onsubmit: (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      const chosen = typedShares(form.elements, members);
      if (chosen.some(({ percent }) => percent < 0) || sum(chosen.map(({ percent }) => percent)) !== 100) throw new Error('invalidShares');
      close();
      use(chosen);
    } catch {
      showProblem(dialog, new Error('invalidShares'));
    }
  } }, shareRows(state, members, shares), h('div', { class: 'actions popup-foot' }, button('cancel', () => close()), h('button', { class: 'primary' }, t('apply'))));
  const { dialog, close } = openFrame({ id: 'division', title: t('divideBetween'), icon: actionIcon('percent', 22), size: 'small' }, form);
  form.querySelector('input').focus();
  form.querySelector('input').select();
}

/**
 * One member who pays everything, chosen by picture, or several, with a percentage each, in a small popup. "divided" shows
 * the percentages at once instead, in a form that is only for that.
 */
export function payerFields(state, shares, { label = 'whoPays', divided = false, required = true } = {}) {
  const members = currentMembers(state.config.members, shares?.map(({ memberId }) => memberId));
  // The list keeps what is chosen, and is not seen: the pictures and the popup change it.
  const payer = h('select', { name: 'payer', class: 'behind', required, tabindex: '-1', 'aria-hidden': 'true', onchange: () => update(), onfocus: () => people[0]?.focus() },
    h('option', { value: '' }, t('choose')), options(members.map(({ id }) => id), null, (id) => members.find((member) => member.id === id).name),
    members.length > 1 && h('option', { value: SEVERAL }, t('severalPay')));
  const wrap = (...content) => h('div', { class: 'field full payer-choice', role: 'group', 'aria-label': t(label) }, h('span', {}, t(label), required && star()), content);
  if (divided) {
    payer.value = SEVERAL;
    payer.onfocus = null;
    return { fields: [wrap(shareRows(state, members, firstShares(shares, members)), payer)], required, isEmpty: () => false };
  }

  const parts = members.map(({ id }) => h('input', { type: 'hidden', name: `share-${id}`, oninput: () => update() }));
  const percentOf = (index) => {
    if (payer.value !== SEVERAL) return payer.value === members[index].id ? 100 : 0;
    try {
      return parseAmount(parts[index].value) ?? 0;
    } catch {
      return 0;
    }
  };
  const sharesNow = () => members.map(({ id }, index) => ({ memberId: id, percent: percentOf(index) })).filter(({ percent }) => percent > 0);
  const set = (next) => {
    payer.value = next?.length > 1 ? SEVERAL : next?.[0]?.memberId ?? '';
    parts.forEach((input, index) => { input.value = formatPlain(next?.length > 1 ? next.find(({ memberId }) => memberId === members[index].id)?.percent ?? null : null); });
    update();
  };
  const choose = (next) => {
    set(next);
    payer.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const people = members.map((member) => personButton(member, state, () => choose(!required && payer.value === member.id ? null : [{ memberId: member.id, percent: 100 }])));
  const divide = members.length > 1 && divideButton(() => openDivision({ state, members, shares: firstShares(sharesNow(), members), use: (chosen) => { choose(chosen); divide.focus(); } }));
  const names = h('p', { class: 'chosen-people' });
  function update() {
    people.forEach((person, index) => markPerson(person, percentOf(index)));
    if (divide) divide.setAttribute('aria-pressed', String(payer.value === SEVERAL));
    names.textContent = sharesNow().map(({ memberId, percent }) => [members.find(({ id }) => id === memberId).name, percent < 100 && percentText(percent)].filter(Boolean).join(' ')).join(' · ');
  }
  set(shares);
  return {
    fields: [wrap(h('div', { class: 'in-charge' }, people, divide), names, payer, parts)],
    /** Shows other shares, such as those of another service. */
    set,
    isEmpty: () => payer.value === '',
    required,
  };
}
